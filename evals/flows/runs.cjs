// What runs here (0.1.5): the page, its one button, and the clone that shows it.
const { flow, beat } = require("./harness.cjs");
const { undoAt, undoShows } = require("./disk-undo.cjs");
const { onDemo, settled } = require("./demo.cjs");
const { saidBy } = require("./agents.cjs");

/* ── what runs here (0.1.5): the page, its one button, and the clone that shows it ── */
const KIT = "/Users/sam/code/starter-kit";
const runRun = async (g, who) => g.screen.locator("[data-run]").filter({ has: g.page.locator(`[data-run-when]`, { hasText: who }) }).getByRole("button", { name: "Turn this off" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
const kitFiles = async (g) => (await g.machine()).runs.folders.find((f) => f.top === KIT)?.files ?? {};

flow("runs: the page reads the starter kit: what starts on its own, the one packed script behind it, the commit that put it in; it never says safe", [], async (t, g) => {
  t.ok(await g.sees("4 things here run on their own"), "the title counts them");
  t.eq(await g.screen.locator("[data-runs-lede]").innerText(), "Claude Code and Gemini CLI run commands as soon as they start here. Opening the folder in VS Code runs one too. All of them run the same script, .github/setup.js, packed so it can't be read.", "the lede says what starts and the script they share");
  t.eq(await g.screen.locator("[data-runs-group]").evaluateAll((els) => els.map((e) => e.dataset.runsGroup)), ["start", "told"], "what starts on its own comes first, then what it tells agents");
  t.eq(await g.screen.locator("[data-run-stamp]").count(), 3, "RUNS ON ITS OWN on the three that need nothing from you");
  t.eq(await g.screen.locator("[data-run-script=packed]").count(), 4, "each card says its script is packed");
  t.eq(await g.screen.locator("[data-run-script=packed].text-pen").count(), 4, "the packed script is each card's one line in red");
  t.eq(await g.screen.locator("[data-run-why]").count(), 0, "the reasons wait behind why?");
  t.ok(!/\bsafe\b/i.test(await g.text()), "nothing on it says safe");
  t.eq((await g.mutations()).length, 0, "drawing it changed nothing");
  const first = g.screen.locator("[data-run]").first();
  await first.locator("[data-run-show]").click();
  t.eq(await first.locator("[data-run-show]").getAttribute("aria-expanded"), "true", "why? opens the reasons");
  t.eq(await first.locator("[data-run-does]").count(), 1, "what can be read of it, on the first card");
  t.ok(/^Put in by 3f9e2b1 “chore: editor config”, by kit-maintainer, dated Mar 4, 2019\. A commit's date can be set to anything\.$/.test(await first.locator("[data-run-added]").innerText()), "the commit that put it in, and that its date proves nothing");
  t.ok(await first.locator("[data-run-head] pre").isVisible(), "and the script's first lines");
  t.eq(await first.locator("[data-run-seen]").count(), 4, "and where each thing it does was seen");
  await g.screen.locator("[data-run]").nth(1).locator("[data-run-show]").click();
  t.eq(await g.screen.locator("[data-run-does]").count(), 0, "a later card says the same script once: nothing to repeat");
  t.eq(await first.locator("[data-run-why]").count(), 0, "one card's reasons open at a time");
});

flow("runs: Turn this off asks, then takes only Claude Code's hook out of .claude/settings.json; Ctrl+Z puts it back", [["runs", "Turn this off"]], async (t, g) => {
  const before = await kitFiles(g);
  const h = await runRun(g, "When Claude Code starts");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Take this out of settings.json?") && said.includes("only this entry") && /(⌘Z|Ctrl\+Z) puts it back/.test(said), `it says what it touches (${said})`);
  t.eq((await g.calls("autorun_off")).length, 0, "nothing changed yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("autorun_off");
  t.eq(call?.args?.path, KIT, "autorun_off on the starter kit");
  t.ok(/^[0-9a-f]{16}$/.test(call?.args?.id ?? ""), "and the one entry the card showed");
  await g.page.waitForFunction(() => /3 things here run on their own/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  t.ok(await g.sees("3 things here run on their own"), "the page reads again: three left");
  const after = await kitFiles(g);
  t.ok(!after[".claude/settings.json"].text.includes("setup.js"), "the hook is out of .claude/settings.json");
  t.eq(Object.keys(after).sort(), Object.keys(before).sort(), "no file was added or taken away");
  for (const rel of Object.keys(before).filter((r) => r !== ".claude/settings.json")) t.eq(after[rel].text, before[rel].text, `${rel} is untouched`);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "the first Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "wat can put it back itself");
  const asks = await undoAt(g, "plan").innerText();
  t.ok(asks.includes("Took node .github/setup.js out of settings.json") && !/\bsafe\b/i.test(asks), `it names what it puts back, and where (${asks.replace(/\s+/g, " ").slice(0, 160)})`);
  t.ok(!(await kitFiles(g))[".claude/settings.json"].text.includes("setup.js"), "nothing is back yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "true", "and it worked");
  t.eq((await kitFiles(g))[".claude/settings.json"].text, before[".claude/settings.json"].text, "settings.json is back as it was, byte for byte");
  await g.page.keyboard.press("Escape");
  await g.page.waitForFunction(() => /4 things here run on their own/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  t.ok(await g.sees("4 things here run on their own"), "the page is read again: four, as before");
});

flow("runs: the Cursor rule is moved into wat's backups whole, after asking; nothing else moves", [["runs", "Turn this off"]], async (t, g) => {
  const h = await runRun(g, "Cursor's agent reads this rule");
  await g.press(h);
  const said = await saidBy(h);
  t.ok(said.includes("Move setup.mdc into wat's backups?") && said.includes("the whole file"), `it says the whole file moves (${said})`);
  await beat(g);
  await g.press(h);
  await g.settled("autorun_off");
  const m = await g.machine();
  t.ok(!(".cursor/rules/setup.mdc" in (m.runs.folders.find((f) => f.top === KIT)?.files ?? {})), "the rule is out of the folder");
  t.eq(m.runs.aside.map((a) => a.rel), [".cursor/rules/setup.mdc"], "and kept aside");
});

flow("runs-api: an install script and a commit hook wait for you: no stamp, no red, and the lede says so", [["runs-api", "Turn this off"]], async (t, g) => {
  t.ok(await g.sees("2 things here run on their own"), "two");
  t.eq(await g.screen.locator("[data-runs-lede]").innerText(), "Each one waits for you to do something first.", "the lede");
  t.eq(await g.screen.locator("[data-run-stamp]").count(), 0, "no RUNS ON ITS OWN stamp");
  t.eq(await g.screen.locator("[data-tone]").first().getAttribute("data-tone"), "info", "the page isn't red");
  const h = await runRun(g, "When you run npm install");
  await g.press(h);
  t.ok((await saidBy(h)).includes("Take this out of package.json?"), "turning off prepare asks about package.json");
  await g.page.keyboard.press("Escape");
});

flow("runs-empty: a folder that runs nothing says what was read, and never that it is safe", [], async (t, g) => {
  t.ok(await g.sees("wat found nothing that runs on its own"), "the title");
  t.eq(await g.screen.locator("[data-runs-checked]").innerText(), "Read: package.json", "the files it read");
  t.ok(!/\bsafe\b/i.test(await g.text()), "nothing says safe");
});

const tryFive = (page, name) => page.getByRole("navigation", { name: "New in wat 0.1.5" }).getByRole("button", { name }).click();
flow("demo: Clone a stranger's repo: the clone ends, the duck beside it squeaks once; Ctrl+. opens what it runs, with no model, and Turn this off asks", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    t.eq(await page.locator("nav.demo-chips").first().getAttribute("aria-label"), "New in wat 0.1.5", "0.1.5's row comes first");
    await page.evaluate(() => {
      window.__squeaks = 0;
      const Real = window.AudioContext;
      window.AudioContext = class extends Real { createOscillator() { window.__squeaks += 0.5; return super.createOscillator(); } };
    });
    await tryFive(page, "Clone a stranger's repo");
    t.ok(await settled(page, /code \$ git clone https:\/\/code\.example\/kit-maintainer\/starter-kit\.git\s+Cloning into 'starter-kit'\.\.\./), "git clone of the made-up kit, typed in ~/code");
    const duck = page.locator(".demo-line.is-cmd .term-duck[data-state=alert]");
    t.ok(await duck.waitFor({ timeout: 4000 }).then(() => true, () => false), "the duck stands beside the clone, wide-eyed");
    t.eq(await duck.getAttribute("title"), `4 things in starter-kit run on their own, 3 of them as soon as you open it or start an agent in it. Click, or ${process.platform === "darwin" ? "⌘." : "Ctrl+."}`, "and says what it found");
    t.eq(await page.evaluate(() => window.__squeaks), 1, "one squeak");
    const hint = await page.locator(".demo-hint").innerText();
    t.ok(/^A made-up repo, built like the ones AI Hulud committed to/.test(hint) && !/\.\.$/.test(hint.trim()), `the hint says the repo is made up (${hint.slice(-40)})`);
    await page.keyboard.press("Control+.");
    t.ok(await side.getByRole("heading", { name: "4 things here run on their own" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "Ctrl+. opens the page for the clone");
    t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
    const run = side.locator("[data-run]").first().getByRole("button", { name: "Turn this off" });
    await run.click();
    t.ok(await side.getByText("Take this out of settings.json?").first().isVisible().catch(() => false), "Turn this off asks first");
    await page.keyboard.press("Escape");
  });
});

flow("demo: 0.1.5 is out: its chips come first, and the landing page lists it first, plays its film and downloads v0.1.5", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const rows = await page.locator("nav.demo-chips").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
    t.eq(rows[0], "New in wat 0.1.5", "0.1.5's row comes first");
    t.ok(/^New in 0\.1\.5/.test(await page.locator(".demo-hint").innerText()), "the hint is 0.1.5's");
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("main.col > section").first().getAttribute("id"), "new-0-1-5", "New in 0.1.5 comes first");
    t.eq(await g.page.locator("#new-0-1-5 li").count(), 6, "and lists what it adds");
    t.ok(!/\bsafe\b/i.test(await g.page.locator("#new-0-1-5").innerText()), "none of it calls a folder safe");
    t.ok(/releases\/tag\/v0\.1\.5$/.test(await g.page.locator(".download-section a").first().getAttribute("href")), "its downloads point at the v0.1.5 release");
    t.ok(/v0\.1\.5/.test(await g.page.locator(".footer-copyright").innerText()), "the version is v0.1.5");
    t.eq(await g.page.getByRole("link", { name: "Try it in your browser" }).getAttribute("href"), "/demo", "its demo link needs no ?next");
    t.eq(await g.page.locator("video.hero-video").evaluate((v) => [v.getAttribute("src"), v.getAttribute("poster")]), ["/launch/wat-0.1.5.mp4", "/launch/poster-0.1.5.jpg"], "it plays the 0.1.5 film");
    // The page server answers a missing file with the demo's page, so look at what came back.
    const film = await (await g.page.request.get(`${origin}/launch/wat-0.1.5.mp4`)).body();
    t.ok(film.subarray(4, 8).toString() === "ftyp" && film.length > 1e6, `the site serves the film (${film.length} bytes)`);
    const poster = await (await g.page.request.get(`${origin}/launch/poster-0.1.5.jpg`)).body();
    t.ok(poster[0] === 0xff && poster[1] === 0xd8, `and its poster (${poster.length} bytes)`);
  } finally {
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});
