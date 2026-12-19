// Visual regression: every gallery state rendered with animation frozen (?gallery&still), compared
// pixel by pixel (pixelmatch) with the baselines committed in evals/visual-baseline/.
//
//   pnpm visual                       compare; exits 1 on any change, new state or render error
//   pnpm visual:update                take the current renders as the new baselines
//   node evals/visual.cjs port dark   only states whose name contains one of the words
//
//   WAT_DEMO_URL=http://127.0.0.1:5199   render against a running demo instead of a fresh build
//   WAT_VISUAL_JOBS=6                    pages rendered at once (default: 3 per core, at most 12)
//   WAT_VISUAL_MAX_DIFF=0                differing pixels a state may have and still pass
//
// States, each in light and dark: every example id × (settled screen, half-streamed, cut off,
// model failed, no key), the idle screen (it does not depend on the id), the screens a press leads
// to (undo, the keys sheet, "how?" under a button), the field guide's screens, the art sheet before and fixed, and the demo page itself as wat's terminal (its window on a desktop, the page on a phone). Output: evals/out/visual/ (current/, diff/, index.html side by side).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { PNG } = require("pngjs");
const { startDemo } = require("./demo-server.cjs");

const BASE_DIR = path.join(__dirname, "visual-baseline");
const OUT = path.join(__dirname, "out/visual");
const args = process.argv.slice(2);
const UPDATE = args.includes("--update");
const words = args.filter((a) => !a.startsWith("--"));
// Pages mostly wait on the demo machine's timers, so a few per core keep the CPU busy.
const JOBS = Math.max(1, Number(process.env.WAT_VISUAL_JOBS) || Math.min(12, os.cpus().length * 3));
const MAX_DIFF = Number(process.env.WAT_VISUAL_MAX_DIFF ?? 0);
// The examples are recorded on 2026-12-09 (context.today); the page lives on that morning too,
// so "since yesterday" and "3 days ago" never drift with the calendar.
const NOW = new Date("2026-12-09T10:00:00Z");
const VIEW = { width: 468, height: 880 };

// One set of baselines has to come out the same on every machine, so nothing the machine decides
// may reach the pixels. The browser is the one Playwright pins (a different Chromium rasterizes
// curves and text differently), and these switches take the OS's font settings (fontconfig's
// hinting and subpixel order differ between distros) and its color profile out of the picture.
const LAUNCH_ARGS = ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"];
// Some sandboxes put a wrapper in front of Playwright's headless shell that starts another build;
// this asks such a wrapper for the one Playwright downloaded. Anywhere else it does nothing.
const LAUNCH_ENV = { ...process.env, CHROMIUM_HEADLESS_SHELL: "playwright" };
function pinnedChromium() {
  const pw = path.dirname(require.resolve("playwright-core/package.json", { paths: [path.dirname(require.resolve("playwright"))] }));
  const browsers = JSON.parse(fs.readFileSync(path.join(pw, "browsers.json"), "utf8")).browsers;
  return browsers.find((b) => b.name === "chromium-headless-shell")?.browserVersion ?? browsers.find((b) => b.name === "chromium")?.browserVersion;
}

// The symbols the screens use (↵, ✓, ⌘, ≈ and the rest) are drawn in wat's own "wat marks" font,
// which comes first in every font stack. A symbol outside it (one a command's output or the model
// brings) would otherwise come from whatever the OS has, which differs between this machine and
// CI. For the comparison it comes from one pinned font instead (fonts-dejavu-core): the same
// family names with a unicode-range of just the symbol blocks, so they win only for characters
// neither the marks nor the bundled faces cover (the latin subset's ↑ ↓ stay Shantell's).
const SYMBOLS = "U+2190, U+2192, U+2194-21FF, U+2300-23FF, U+25A0-25FF, U+2700-27BF";
// (Same style and weight range as the bundled faces, or the browser would pick a face by weight
// before it looks at unicode-range.)
const PINNED_FALLBACK = [
  ["Shantell Sans Variable", "300 800", "DejaVu Sans"],
  ["Geist Mono Variable", "100 900", "DejaVu Sans Mono"],
  ["JetBrains Mono Variable", "100 800", "DejaVu Sans Mono"],
]
  .map(([family, weight, local]) => `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weight}; src: local("${local}"); unicode-range: ${SYMBOLS}; }`)
  .join("\n");

const VARIANTS = [
  ["screen", ""],
  ["stream", "&cut=0.5"],
  ["cut", "&error=cut"],
  ["fail", "&error=fail"],
  ["nokey", "&error=nokey"],
];

// States reached by pressing things on a screen first: the undo screens (what Ctrl+Z shows, what
// it says once done, how to undo what wat can't) and the keys sheet.
const panel = (page) => page.locator("main [data-current]");
const keysLive = (page) => page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 });
/** Press a run button; `confirm`: it asks first, so press it again once the double-click guard is past. */
/**
 * The pull names its backup by the second it ran (refs/wat/backup/<seconds>), and the page's clock
 * runs from NOW, so the name depended on how long the page took to get there. Write the same one.
 */
const sameBackupName = (page) =>
  page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (/refs\/wat\/backup\/\d+/.test(n.data)) n.data = n.data.replace(/(refs\/wat\/backup\/)\d+/g, "$11765274402");
  });
async function pressRun(page, name, confirm) {
  // (kept by element: its label changes as it asks)
  const run = await panel(page).getByRole("button", { name }).first().locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await (await run.$("button")).click();
  if (confirm) {
    await page.waitForTimeout(450);
    await (await run.$("button")).click();
  }
  await page.waitForFunction((el) => el.getAttribute("data-phase") === "done", run, { timeout: 10_000 });
}
async function ctrlZ(page, phase) {
  await keysLive(page);
  await page.keyboard.press("Control+z");
  await page.waitForSelector(`[data-wat-undo=${phase}]`, { timeout: 8000 });
}
/** Run a plan's open step (`confirm`: it asks first) and wait until that step is no longer open. */
async function planRun(page, confirm) {
  const plan = panel(page).locator("[data-wat-plan]");
  const at = await plan.locator("li[data-step]").evaluateAll((ls) => ls.findIndex((l) => l.getAttribute("aria-current") === "step"));
  const act = plan.locator("li[aria-current] [data-wat-act]").first();
  const was = await plan.locator("li[data-step]").nth(at).getAttribute("data-step");
  await act.click();
  if (confirm) {
    await page.waitForTimeout(450);
    await act.click();
  }
  await page.waitForFunction(([i, w]) => document.querySelectorAll("main [data-current] [data-wat-plan] li[data-step]")[i]?.getAttribute("data-step") !== w, [at, was], { timeout: 10_000 });
}
const planSkip = (page) => panel(page).locator("[data-wat-plan] [data-wat-skip]").click();
// "How wat knows" on (its footer button), and a part pinned by a click on the layer over the screen.
// When a read was made and what it brought back (a time the demo machine makes up) change from one
// run to the next, so those two lines are hidden; everything else is drawn as it is.
async function knowsOn(page) {
  await page.addStyleTag({ content: "[data-wat-receipt-when],[data-wat-receipt-back]{visibility:hidden!important}" });
  await page.locator("[data-wat-knows-toggle]").click();
  await panel(page).locator("[data-wat-knows-list]").waitFor({ timeout: 5000 });
}
async function knowsPin(page, part) {
  await knowsOn(page);
  const box = await part.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await panel(page).locator("[data-wat-knows-card]").waitFor({ timeout: 5000 });
  // (away from the screen, so no hover outline is drawn over the pinned one)
  await page.mouse.move(1, 1);
}
const ACTS = {
  "knows-list": (page) => knowsOn(page),
  "knows-read": (page) => knowsPin(page, panel(page).getByText("old-landing", { exact: true }).first()),
  "knows-written": (page) => knowsPin(page, panel(page).locator("h1").first()),
  // what runs here: the first card's reasons shown (why?), its Turn this off asking, and the undo after it
  "runs-shown": async (page) => {
    await panel(page).getByRole("button", { name: "why?" }).first().click();
    await panel(page).locator("[data-run-seen]").first().waitFor({ timeout: 5000 });
  },
  "runs-confirm": async (page) => {
    await panel(page).getByRole("button", { name: "Turn this off" }).first().click();
    await page.waitForTimeout(450);
  },
  "runs-undo": async (page) => {
    await pressRun(page, "Turn this off", true);
    await ctrlZ(page, "plan");
  },
  // a plan, one step at a time (light, dark): copy, ask, how, result, failed, skipped, done, keys, undo
  "plan-copied": (page) => planRun(page),
  "plan-confirm": async (page) => {
    await planRun(page);
    await planSkip(page);
    await panel(page).locator("[data-wat-plan] li[aria-current] [data-wat-act]").first().click();
    await page.waitForTimeout(450);
  },
  "plan-how": async (page) => {
    await panel(page).locator("[data-wat-plan] li[aria-current] [data-wat-how]").first().click();
    await panel(page).locator("[data-wat-howfold]").waitFor({ timeout: 5000 });
  },
  "plan-result": async (page) => (await planRun(page), await planSkip(page), await planRun(page, true)),
  "plan-failed": async (page) => (await planRun(page), await planSkip(page), await planRun(page, true)),
  "plan-skipped": async (page) => (await planRun(page), await planSkip(page), await planSkip(page)),
  "plan-done": async (page) => {
    await ACTS["plan-result"](page);
    await planRun(page, true);
    await planRun(page);
    await page.waitForSelector("main [data-current] [data-wat-afterfix]", { timeout: 8000 });
  },
  "plan-keys": async (page) => {
    await planRun(page);
    await keysLive(page);
    await page.keyboard.press("s");
    await page.waitForSelector("main [data-current] [data-wat-plan] li[data-step=marked]", { timeout: 5000 });
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector("[data-wat-loop]", { timeout: 5000 });
  },
  "plan-undo": async (page) => {
    await ACTS["plan-result"](page);
    // (Ctrl+Z waits out the key gate like any action key: a moment after the last press)
    await page.waitForTimeout(1200);
    await ctrlZ(page, "plan");
  },
  "undo-trash-ask": async (page) => (await pressRun(page, /^Free 41\.2 GB/, true), await ctrlZ(page, "plan")),
  "undo-trash-done": async (page) => (await ACTS["undo-trash-ask"](page), await ctrlZ(page, "done")),
  "undo-group-ask": async (page) => (await pressRun(page, "Undo commit, keep changes, ignore .env"), await ctrlZ(page, "plan")),
  "undo-how": async (page) => {
    await pressRun(page, "Stop it and rerun", true);
    await panel(page).getByText("Running on :3000").first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    await ctrlZ(page, "plan");
  },
  // "how?" under a button (its label): the drawn breakdown of its command, from wat's notes.
  ...Object.fromEntries(
    [
      ["how-open", "Pull and replay your 2 commits"],
      ["how-chain", "Stop it and rerun"],
      ["how-docker", "Start Docker and rerun"],
      ["how-nvm", "Copy the nvm commands"],
      ["how-venv", "Copy the setup commands"],
      ["how-sudo", "Copy the install command"],
      ["how-pipe", "Copy: list node processes"],
      ["how-list", "Copy: who listens on 3000"],
      ["how-unknown", "Copy the pip command"],
      ["how-none", "Copy: check who you are"],
      ["how-loading", "Stop it and rerun"],
      ["how-env", "Use 3001 instead"],
      ["how-chmod", "Make it executable and rerun"],
    ].map(([name, label]) => [name, async (page) => {
      const box = panel(page).locator("[data-wat-howbox]").filter({ has: page.getByRole("button", { name: label }) }).first();
      await box.locator("[data-wat-how]").first().click();
      await box.locator("[data-wat-howfold]").waitFor({ timeout: 5000 });
    }]),
  ),
  // h opens the focused button's (the keyboard's way in)
  "how-keys": async (page) => {
    await keysLive(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("h");
    await page.waitForSelector("main [data-current] [data-wat-howfold]", { timeout: 5000 });
  },
  // the field guide from the keys: ↓ puts the drawn focus on a page card
  "guide-keys": async (page) => {
    await keysLive(page);
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector("[data-wat-loop]", { timeout: 5000 });
  },
  // a fix that ran says what is new in the field guide, under the card
  "guide-afterfix": async (page) => {
    await pressRun(page, "Pull and replay your 2 commits", true);
    await page.waitForSelector("main [data-current] [data-wat-afterfix]", { timeout: 8000 });
    await sameBackupName(page);
  },
  // Your turn (scenarios.ts TURN_STATES): the offer under a fix that worked, the pledge, the card
  // waiting, written in, and what it says about a line the gallery types into the demo terminal.
  "turn-offer": async (page) => {
    await pressRun(page, "Pull and replay your 2 commits", true);
    await page.waitForSelector("main [data-current] [data-wat-offer]", { timeout: 8000 });
    await sameBackupName(page);
  },
  "turn-pledged": async (page) => {
    await ACTS["turn-offer"](page);
    await panel(page).locator("[data-wat-pledge]").click();
    await page.waitForSelector("main [data-current] [data-wat-pledged]", { timeout: 5000 });
    await sameBackupName(page);
  },
  "turn-card": (page) => page.waitForSelector('main [data-current] [data-wat-turn="waiting"]', { timeout: 8000 }),
  "turn-shown": async (page) => {
    await ACTS["turn-card"](page);
    await panel(page).locator("[data-wat-turn-show]").click();
    await page.waitForSelector('main [data-current] [data-wat-turn="shown"]', { timeout: 5000 });
  },
  "turn-missed": (page) => page.waitForSelector('main [data-current] [data-wat-turn="missed"]', { timeout: 8000 }),
  "turn-wrong": (page) => page.waitForSelector('main [data-current] [data-wat-turn="wrong"]', { timeout: 8000 }),
  "turn-failed": (page) => page.waitForSelector('main [data-current] [data-wat-turn="failed"]', { timeout: 8000 }),
  "turn-typed": (page) => page.waitForSelector('main [data-current] [data-wat-afterfix="typed"]', { timeout: 8000 }),
  "turn-again": async (page) => {
    await pressRun(page, "Stop it and rerun", true);
    await page.waitForSelector("main [data-current] [data-wat-offer]", { timeout: 8000 });
  },
  "turn-long": (page) => ACTS["turn-card"](page),
  "turn-keys": async (page) => {
    await ACTS["turn-card"](page);
    await keysLive(page);
    await page.keyboard.press("ArrowDown");
    await page.waitForSelector("[data-wat-loop]", { timeout: 5000 });
  },
  keys: async (page) => {
    await page.keyboard.press("?");
    await page.waitForSelector("[data-wat-key-rule]", { timeout: 5000 });
  },
};
const ACTED = [
  ["undo.trash-ask", "disk"],
  ["undo.trash-done", "disk"],
  ["undo.group-ask", "env"],
  ["undo.how", "port"],
  ["keys", "port"],
  ["knows.list", "port"],
  ["knows.read", "port"],
  ["knows.written", "port"],
  ["how.open", "push-rejected"],
  ["how.chain", "port"],
  ["how.docker", "docker"],
  ["how.keys", "missing-module"],
  ["how.nvm", "node-version"],
  ["how.venv", "how-venv"],
  ["how.sudo", "how-sudo"],
  ["how.pipe", "how-pipe"],
  ["how.list", "how-list"],
  ["how.unknown", "how-unknown"],
  ["how.none", "how-none"],
  ["how.loading", "port", "&hang-tool=port_owner"],
  ["how.env", "port"],
  ["how.chmod", "permission"],
  ["guide.keys", "guide-cover"],
  ["guide.afterfix", "push-rejected"],
  ...["offer", "pledged", "card", "shown", "missed", "wrong", "failed", "typed", "again", "long", "keys"].map((t) => [`turn.${t}`, `turn-${t}`]),
  ["runs.shown", "runs"],
  ["runs.confirm", "runs"],
  ["runs.undo", "runs"],
  ["plan.copied", "plan"],
  ["plan.confirm", "plan"],
  ["plan.how", "plan"],
  ["plan.result", "plan"],
  ["plan.failed", "plan", "&fail-tool=package_add&fail-as=result&fail-msg=" + encodeURIComponent("ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/dotenv: Not Found - 404")],
  ["plan.skipped", "plan"],
  ["plan.done", "plan"],
  ["plan.keys", "plan"],
  ["plan.undo", "plan"],
];
// The field guide's own screens (gallery-only ids: the guide is opened by wat, not asked of a
// model, so they have no streamed, cut or failed variants), each with the guide it shows.
const GUIDE = [
  ["guide-home"],
  ["guide-cover"],
  ["guide-page"],
  ["guide-entry"],
  ["guide-empty"],
  ["guide-empty-page"],
  ["guide-done"],
  ["guide-error"],
  ["guide-loading", "&hang-tool=field_guide"],
  ["guide-more"],
  // a plan's own states that need their own machine: six steps; a port already free
  ["plan-long"],
  ["plan-fine"],
];

// Screens the desktop app draws itself, with fixed data (apps/web-demo/src/hostScreens.tsx).
const HOST = ["guard-push", "guard-reset", "guard-rm", "guard-pipe", "guard-prune", "guard-safe", "guard-denied", "guard-allowed", "guard-timeout", "runthis-plan", "runthis-midrun", "runthis-failed", "runthis-done", "runthis-copy", "share-fixed", "share-typed", "share-saved", "away-needs", "away-quiet"];

// The demo page itself as wat 0.1.2's terminal (apps/web-demo/src/App.tsx): the window at a desktop
// width (the terminal, and the panel docked on its right), and the whole page at a phone's (the
// terminal on top, the panel a sheet under it). Each state is reached the way a visitor reaches
// it, by its scenario (one of the five under the window, or from All). None holds a clock that runs (a chip's "up 3s"): the run stops before the server.
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const { tryChip } = require("./demo-chips.cjs");
const duckReady = (page) => page.waitForFunction(() => document.querySelector(".demo-line .term-duck")?.dataset.state === "ready", null, { timeout: 5000 });
const DEMO = {
  idle: async (page) => duckReady(page),
  catch: async (page) => {
    await tryChip(page, "A dev server fails");
    await duckReady(page);
  },
  fix: async (page) => {
    await duckReady(page);
    await page.locator(".demo-line .term-duck").click();
    await page.locator("#demo-side").getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 5000 });
  },
  link: async (page) => {
    await tryChip(page, "Click a port in the output");
    await page.locator(".demo-link[data-link=port]").last().hover();
  },
  guard: async (page) => {
    await tryChip(page, "Claude Code force-pushes");
    await page.locator("#demo-side #wat-guard-title").waitFor({ timeout: 5000 });
  },
  runthis: async (page) => {
    await tryChip(page, "Run a fresh clone");
    const go = page.locator("#demo-side [data-wat-runthis-go]");
    await go.waitFor({ timeout: 6000 });
    for (const kind of ["install", "env"]) {
      await page.waitForTimeout(500);
      await go.click();
      await page.locator(`#demo-side li[data-step-kind=${kind}][data-step=done]`).waitFor({ timeout: 6000 });
    }
  },
  crash: async (page) => {
    await tryChip(page, "A service crashes");
    await page.locator('.demo-services .chip[data-status="crashed"]').waitFor({ timeout: 5000 });
  },
  share: async (page) => {
    await tryChip(page, "Share a fix");
    await page.locator("#demo-side [data-wat-share=ready]").waitFor({ timeout: 8000 });
  },
  // the palette (Ctrl+Shift+P here), over the terminal, with every command in it
  palette: async (page) => {
    await duckReady(page);
    await page.keyboard.press("Control+Shift+P");
    await page.locator(".demo-palette [role=combobox]").waitFor({ timeout: 3000 });
  },
  // a tab split in two: docs' dev server beside a new shell in its folder, with the keys
  split: async (page) => {
    await tryChip(page, "Split a tab");
    await page.locator(".demo-pane-was").waitFor({ timeout: 3000 });
  },
  // the first run's welcome beside the terminal, its first step, Nord picked: the terminal in its colours
  welcome: async (page) => {
    await tryChip(page, "wat's first run");
    await page.locator("#demo-side [data-welcome=look]").waitFor({ timeout: 4000 });
    await page.locator("#demo-side").getByRole("button", { name: /Nord/ }).click();
  },
  // agents tap you: Claude Code waits on you in the api tab, behind the one in front
  // every scenario, grouped, in the sheet over the page (the whole page: the sheet is bigger than the window)
  sheet: async (page) => {
    await duckReady(page);
    await page.getByRole("button", { name: /^All \d+/ }).click();
    await page.getByRole("dialog", { name: "Everything to try" }).waitFor({ timeout: 3000 });
    // (the pointer off the sheet, or the button under where All was would show its hover)
    await page.mouse.move(1, 1);
  },
  tap: async (page) => {
    await tryChip(page, "Claude Code has a question");
    await page.locator(".demo-tab[data-agent=blocked] .tap").waitFor({ timeout: 4000 });
    await page.waitForTimeout(700);
  },
};
const DEMO_PHONE = ["idle", "fix", "guard", "sheet"];
// (desk states of the whole page, not just the window)
const DEMO_PAGE = ["sheet"];

function statesFor(ids) {
  const out = [];
  for (const theme of ["light", "dark"]) {
    for (const id of ids) for (const [v, q] of VARIANTS) out.push({ name: `${id}.${v}.${theme}`, query: `?gallery&still&log&id=${id}&theme=${theme}${q}` });
    for (const [id, extra = ""] of GUIDE) out.push({ name: `${id}.${theme}`, query: `?gallery&still&log&id=${id}&theme=${theme}${extra}` });
    out.push({ name: `idle.${theme}`, query: `?gallery&still&idle&theme=${theme}` });
    for (const id of HOST) out.push({ name: `host.${id}.${theme}`, query: `?gallery&still&host=${id}&theme=${theme}`, host: id });
    for (const [name, id, extra = ""] of ACTED) out.push({ name: `${name}.${theme}`, query: `?gallery&still&log&id=${id}&theme=${theme}${extra}`, act: name.replace(".", "-") });
    for (const id of Object.keys(DEMO)) out.push({ name: `demo.${id}.desk.${theme}`, query: `?recorded&still&theme=${theme}`, demo: id, view: DESK, target: DEMO_PAGE.includes(id) ? "page" : ".demo-win" });
    for (const id of DEMO_PHONE) out.push({ name: `demo.${id}.phone.${theme}`, query: `?recorded&still&theme=${theme}`, demo: id, view: PHONE, target: "page" });
    out.push({ name: `art.before.${theme}`, query: `?gallery&still&art&theme=${theme}`, full: true });
    out.push({ name: `art.fixed.${theme}`, query: `?gallery&still&art&fixed&theme=${theme}`, full: true });
  }
  return out;
}

/**
 * A state's page, opened and pressed into as a visitor would, ready to be looked at (the a11y check
 * opens them the same way). `settle`: ms to wait after a press, for the duck that reacted.
 */
async function open(browser, url, s, settle = 4500) {
  const ctx = await browser.newContext({ viewport: s.view ?? VIEW, deviceScaleFactor: 1, colorScheme: s.name.endsWith(".dark") ? "dark" : "light", timezoneId: "UTC", locale: "en-US", reducedMotion: "no-preference" });
  await ctx.clock.install({ time: NOW });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
  // Console errors are reported, not failed on: some states are broken on purpose (a cut-off
  // program can run a Query with half-written arguments, and the screen has to cope).
  const warnings = [];
  page.on("console", (m) => m.type() === "error" && warnings.push(m.text().split("\n")[0].slice(0, 200)));
  try {
    await page.goto(url + s.query, { waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-still"), null, { timeout: 10_000 });
    await page.addStyleTag({ content: PINNED_FALLBACK });
    await page.evaluate(() => document.fonts.ready);
    // Every tool call the screen made has answered (&log records them), and the screen isn't
    // aria-busy any more. (A half-streamed screen stays busy: that is the state being drawn.)
    await page.waitForFunction(() => (window.__watGallery?.calls ?? []).every((c) => c.ok !== null), null, { timeout: 8000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('[data-current] [aria-busy="true"]'), null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
    if (s.act) {
      await ACTS[s.act](page);
      // (the duck in the corner reacts to a press for a moment, 4 s at most: it is back to plain by then)
      await page.waitForTimeout(settle);
    }
    if (s.demo) {
      await DEMO[s.demo](page);
      // (the window has grown, the screen has drawn, the duck that reacted is back to plain)
      await page.waitForTimeout(settle);
    }
  } catch (e) {
    await ctx.close();
    throw e;
  }
  return { ctx, page, errors, warnings };
}

async function render(browser, url, s) {
  const { ctx, page, errors, warnings } = await open(browser, url, s);
  try {
    const target = s.full || s.target === "page" ? page : page.locator(s.target ?? ".demo-panel");
    // Settled means two shots in a row agree. A state that never settles is a bug in itself:
    // something still moves with every animation frozen.
    let prev = null;
    for (let i = 0; i < 16; i++) {
      const shot = await target.screenshot({ animations: "disabled", caret: "hide", fullPage: s.full || undefined });
      if (prev && prev.equals(shot)) return { png: shot, errors, warnings };
      prev = shot;
      await page.waitForTimeout(250);
    }
    return { png: prev, errors, warnings, unstable: true };
  } finally {
    await ctx.close();
  }
}

function compare(pixelmatch, basePath, png) {
  const a = PNG.sync.read(fs.readFileSync(basePath));
  const b = PNG.sync.read(png);
  if (a.width !== b.width || a.height !== b.height) return { pixels: Infinity, why: `size ${a.width}x${a.height} -> ${b.width}x${b.height}` };
  const diff = new PNG({ width: a.width, height: a.height });
  const pixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1, alpha: 0.2, diffColor: [217, 65, 44], aaColor: [255, 207, 51] });
  return { pixels, diff: PNG.sync.write(diff) };
}

function report(rows) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const bad = rows.filter((r) => r.status !== "same");
  const warned = rows.filter((r) => r.warning);
  const img = (src, label) => `<figure><img src="${esc(src)}" loading="lazy"><figcaption>${label}</figcaption></figure>`;
  const cards = bad
    .map((r) => {
      const base = path.relative(OUT, path.join(BASE_DIR, `${r.name}.png`));
      const figs = [
        r.hadBase ? img(base, "baseline") : "",
        img(`current/${r.name}.png`, "now"),
        r.diffFile ? img(`diff/${r.name}.png`, "diff") : "",
      ].join("");
      return `<section><h2>${esc(r.name)} <small>${esc(r.status)}${r.detail ? `: ${esc(r.detail)}` : ""}</small></h2><div class="row">${figs}</div></section>`;
    })
    .join("\n");
  return `<!doctype html><meta charset="utf-8"><title>wat visual: ${bad.length} of ${rows.length} changed</title>
<style>body{font:14px system-ui;margin:24px;background:#f4f3ee;color:#262a33}h1{font-size:20px}h2{font-size:15px;margin:28px 0 8px}small{font-weight:400;color:#b3261e}
.row{display:flex;gap:12px;align-items:flex-start}figure{margin:0}img{width:300px;border:1px solid #d9d8d0;background:#fff}figcaption{font-size:12px;color:#717887}</style>
<h1>${bad.length ? `${bad.length} of ${rows.length} states differ` : `All ${rows.length} states match their baselines`}</h1>
${cards}
${warned.length ? `<h2>Console errors (not failed on)</h2><ul>${warned.map((r) => `<li><b>${esc(r.name)}</b>: ${esc(r.warning)}</li>`).join("")}</ul>` : ""}`;
}

module.exports = { statesFor, open, pinnedChromium, LAUNCH_ARGS, LAUNCH_ENV, PINNED_FALLBACK };
// (required by another check: the states and how to open them, nothing run)
if (require.main !== module) return;

(async () => {
  const t0 = Date.now();
  const pixelmatch = (await import("pixelmatch")).default;
  const demo = await startDemo();
  const browser = await chromium.launch({ args: LAUNCH_ARGS, env: LAUNCH_ENV });
  let failed = 0;
  try {
    const want = pinnedChromium();
    if (want && browser.version() !== want) {
      throw new Error(`the baselines are drawn by Chromium ${want}, the build this Playwright pins, but this is ${browser.version()}. Run \`pnpm --filter @wat/evals exec playwright install chromium\` (and unset PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH).`);
    }
    // The gallery says which examples exist, so a new one is covered (and flagged as new) at once.
    const probe = await browser.newPage();
    await probe.goto(`${demo.url}/?gallery&idle`);
    const ids = await probe.evaluate(() => window.__watGallery.ids);
    await probe.close();
    let states = statesFor(ids);
    if (words.length) states = states.filter((s) => words.some((w) => s.name.includes(w)));
    if (!states.length) throw new Error(`no state matches ${words.join(" ")}`);

    fs.rmSync(OUT, { recursive: true, force: true });
    for (const d of ["current", "diff"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });
    fs.mkdirSync(BASE_DIR, { recursive: true });
    console.log(`${UPDATE ? "updating" : "checking"} ${states.length} states (${ids.length} examples × ${VARIANTS.length} variants × 2 themes, idle, ${ACTED.length} pressed into, art), ${JOBS} at a time`);

    const rows = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(JOBS, states.length) }, async () => {
        while (next < states.length) {
          const s = states[next++];
          const basePath = path.join(BASE_DIR, `${s.name}.png`);
          const row = { name: s.name, status: "same", hadBase: fs.existsSync(basePath) };
          rows.push(row);
          let r;
          try {
            r = await render(browser, demo.url, s);
          } catch (e) {
            row.status = "error";
            row.detail = e.message.split("\n")[0];
            continue;
          }
          fs.writeFileSync(path.join(OUT, "current", `${s.name}.png`), r.png);
          if (r.warnings.length) row.warning = r.warnings[0];
          if (r.errors.length) {
            row.status = "error";
            row.detail = r.errors[0];
          } else if (r.unstable) {
            row.status = "unstable";
            row.detail = "never settled: something still moves with animation frozen";
          }
          if (row.status !== "same" && !UPDATE) continue;
          let c = row.hadBase ? compare(pixelmatch, basePath, r.png) : null;
          // A difference has to reproduce to count. Chromium can rasterize a corner it repainted
          // (a tick drawn on, then frozen) a pixel differently from a fresh paint, so a state that
          // differs is rendered once more from scratch, and that render decides.
          if (c && c.pixels > MAX_DIFF && row.status === "same") {
            const again = await render(browser, demo.url, s).catch(() => null);
            if (again && !again.errors.length && !again.unstable) {
              const c2 = compare(pixelmatch, basePath, again.png);
              if (c2.pixels <= MAX_DIFF) row.flaky = `${c.pixels} px on a first render that did not reproduce`;
              c = c2;
              r = again;
              fs.writeFileSync(path.join(OUT, "current", `${s.name}.png`), r.png);
            }
          }
          if (c?.diff && c.pixels > 0) {
            fs.writeFileSync(path.join(OUT, "diff", `${s.name}.png`), c.diff);
            row.diffFile = true;
          }
          if (UPDATE) {
            if (row.status !== "same") continue; // never bless a broken render
            if (!c || c.pixels > 0) {
              fs.writeFileSync(basePath, r.png);
              row.status = c ? "updated" : "added";
              row.detail = c ? (c.why ?? `${c.pixels} px`) : "";
            }
          } else if (!c) {
            row.status = "new";
            row.detail = "no baseline yet (pnpm visual:update)";
          } else if (c.pixels > MAX_DIFF) {
            row.status = "changed";
            row.detail = c.why ?? `${c.pixels} px differ`;
          }
        }
      }),
    );
    rows.sort((a, b) => a.name.localeCompare(b.name));

    // Baselines no state renders any more (a removed example) are stale.
    if (!words.length) {
      const live = new Set(states.map((s) => `${s.name}.png`));
      for (const f of fs.readdirSync(BASE_DIR).filter((f) => f.endsWith(".png") && !live.has(f))) {
        if (UPDATE) {
          fs.rmSync(path.join(BASE_DIR, f));
          rows.push({ name: f.replace(/\.png$/, ""), status: "removed", detail: "stale baseline deleted" });
        } else rows.push({ name: f.replace(/\.png$/, ""), status: "stale", detail: "baseline for a state that no longer exists (pnpm visual:update)" });
      }
    }

    fs.writeFileSync(path.join(OUT, "index.html"), report(rows));
    const by = (st) => rows.filter((r) => r.status === st);
    for (const r of rows.filter((r) => r.status !== "same")) console.log(`  ${r.status.padEnd(8)} ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
    for (const r of rows.filter((r) => r.flaky)) console.log(`  retried  ${r.name}  (${r.flaky})`);
    const warned = rows.filter((r) => r.warning);
    if (warned.length) {
      console.log(`  console errors (not failed on):`);
      for (const r of warned) console.log(`    ${r.name}: ${r.warning}`);
    }
    const bad = UPDATE ? [...by("error"), ...by("unstable")] : rows.filter((r) => r.status !== "same");
    failed = bad.length;
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (UPDATE) console.log(`\nvisual: ${by("added").length} added, ${by("updated").length} updated, ${by("removed").length} removed, ${rows.length - by("added").length - by("updated").length - by("removed").length - failed} unchanged${failed ? `, ${failed} not blessed (errors)` : ""} in ${secs}s`);
    else console.log(`\nvisual: ${rows.length - failed}/${rows.length} states match${failed ? `; ${failed} differ, see ${path.relative(process.cwd(), path.join(OUT, "index.html"))}` : ""} in ${secs}s`);
  } finally {
    await browser.close();
    await demo.stop();
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(`visual: ${e.stack || e.message}`);
  process.exit(2);
});
