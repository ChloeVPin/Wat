// The demo page as wat 0.1.2: a terminal window, and what it does.
const { flow, busyKeys } = require("./harness.cjs");
const { tryChip, shelfChips, sheetGroups, shelf, sheet } = require("../demo-chips.cjs");

/* ───────────── the demo page as wat 0.1.2: a terminal window, and what it does ─────────────
 * All of it simulated on the page (apps/web-demo/src/features.ts): nothing here runs a command. */
/** The demo page (recorded screens), then back to the gallery page for the checks every flow ends with. */
async function onDemo(g, fn, size = { width: 1440, height: 900 }, query = "?recorded&theme=light") {
  const back = g.page.url();
  await g.page.setViewportSize(size);
  await g.page.goto(`${new URL(back).origin}/${query}`);
  await g.page.waitForSelector(".demo-win .demo-tab-pick");
  await g.page.waitForTimeout(300);
  try {
    await fn(g.page, g.page.locator("#demo-side"));
  } finally {
    await g.page.setViewportSize({ width: 468, height: 880 });
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
}
const termText = (page) => page.locator("#demo-term-body").innerText();
const chips = (page) => page.locator(".demo-services .chip").evaluateAll((els) => els.map((e) => ({ id: e.dataset.id, status: e.dataset.status, says: e.getAttribute("aria-label"), buttons: [...e.querySelectorAll(".act")].map((b) => b.textContent), duck: !!e.querySelector(".term-duck") })));
const tabsNow = (page) => page.locator(".demo-tab").evaluateAll((els) => els.map((e) => ({ name: e.querySelector(".name").textContent, state: e.dataset.state, front: e.querySelector("[role=tab]").getAttribute("aria-selected") === "true" })));
const errorsShown = async (page) => ((await termText(page)).match(/EADDRINUSE: address already in use/g) ?? []).length;
const tryIt = tryChip;
// 0.1.3's chips: RELEASE_0_1_3 is on (apps/web-demo/src/landing/release.ts); ?next, the preview before it was, still shows them
const onNext = (g, fn, size) => onDemo(g, fn, size, "?next&recorded&theme=light");
const tryNew = tryChip;
const settled = (page, re, ms = 6000) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById("demo-term-body").innerText), re.source, { timeout: ms }).then(() => true, () => false);

flow("demo: wat's terminal on arrival has tabs, a services chip and a caught failure; the duck opens the fix already drawn, and so does Ctrl+.", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    t.eq(await tabsNow(page), [{ name: "new-app", state: "failed", front: true }, { name: "docs", state: "running", front: false }], "two tabs: the one in front failed, a server runs in the other");
    const c = await chips(page);
    t.eq(c.map((x) => [x.id, x.status, x.buttons]), [["docs", "up", ["Open", "Stop"]]], "the docs server has a chip with Open and Stop");
    t.ok(/^docs :5173 up \d+h/.test(c[0]?.says ?? ""), `the chip says its port and how long it has been up (${c[0]?.says})`);
    t.eq(await page.locator(".demo-line.wat-failed").count(), 1, "the failed command has its stroke of red pen");
    const duck = page.locator(".demo-line .term-duck");
    t.ok(await page.waitForFunction(() => document.querySelector(".demo-line .term-duck")?.dataset.state === "ready", null, { timeout: 4000 }).then(() => true, () => false), "its duck is ready (the fix is drawn ahead)");
    const closed = (await page.locator(".demo-win").boundingBox()).width;
    const term = (await page.locator(".demo-term").boundingBox()).width;
    await duck.click();
    t.ok(await side.getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 1500 }).then(() => true, () => false), "a click on the duck shows the fix at once");
    t.eq(await page.locator(".demo-line.is-cmd", { hasText: /\$ wat/ }).count(), 0, "nothing was typed for it");
    await page.waitForTimeout(700);
    const grown = (await page.locator(".demo-win").boundingBox()).width;
    t.ok(grown - closed >= 380 && Math.abs((await page.locator(".demo-term").boundingBox()).width - term) < 1, `the window grew by the panel and the terminal kept its width (${closed} -> ${grown})`);
    t.ok(await side.locator('button[aria-label="Close"], button[aria-label^="Close"]').first().isVisible().catch(() => false), "the docked panel has its close cross");
    await page.keyboard.press("Alt+Space");
    await page.keyboard.press("Escape");
    t.ok(await page.waitForFunction(() => document.getElementById("demo-side")?.getAttribute("aria-hidden") === "true", null, { timeout: 3000 }).then(() => true, () => false), "Esc puts the panel away");
    await page.keyboard.press("Control+.");
    t.ok(await page.waitForFunction(() => !!document.activeElement?.closest("#demo-side"), null, { timeout: 3000 }).then(() => true, () => false), "Ctrl+. opens it again, with the keys");
    t.eq(await side.locator('button[aria-label^="Back ("]').count(), 0, "on the same screen: it was not asked for twice");
    // the tabs are a tablist the arrow keys move through
    await page.locator("#demo-tab-t1").focus();
    await page.keyboard.press("ArrowRight");
    t.eq((await tabsNow(page)).map((x) => x.front), [false, true], "ArrowRight brings the next tab forward");
    t.ok(/VITE/.test(await termText(page)) && (await page.locator("#demo-input").count()) === 0, "it shows that tab's own lines, and no prompt while its server runs");
    await page.getByRole("button", { name: "New tab" }).click();
    t.eq((await tabsNow(page)).map((x) => x.name), ["new-app", "docs", "code"], "the + opens a new tab");
    await page.locator('.demo-tab .x[title="Close tab code"]').click();
    t.eq((await tabsNow(page)).length, 2, "and its cross closes it");
    await page.getByRole("button", { name: "New tab" }).click();
    // End must see the new tab: pressed before it renders, End lands on docs, whose server makes Delete ask instead
    await page.waitForFunction(() => document.querySelectorAll(".demo-tab").length === 3, null, { timeout: 3000 }).catch(() => {});
    await page.locator("#demo-tab-t1").focus();
    await page.keyboard.press("End");
    t.ok(await page.waitForFunction(() => document.activeElement?.textContent === "code", null, { timeout: 3000 }).then(() => true, () => false), "End moves to the last tab");
    await page.keyboard.press("Delete");
    await page.waitForFunction(() => document.querySelectorAll(".demo-tab").length === 2, null, { timeout: 3000 }).catch(() => {});
    t.eq((await tabsNow(page)).map((x) => x.name), ["new-app", "docs"], "from the keys, Delete on the tab closes it");
    t.ok(await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab", null, { timeout: 3000 }).then(() => true, () => false), "and the keys stay in the tabs");
  });
});

flow("demo: a port, a pid and a file:line in the output are links; the port opens who holds it, and Stop there asks first", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryIt(page, "Click a port in the output");
    const port = page.locator(".demo-link[data-link=port]").last();
    await port.hover();
    t.ok(/port 5173: click to see who holds it/.test(await port.locator(".tip").innerText()), "the port says what a click does");
    await page.locator(".demo-link[data-link=path]").last().click();
    t.ok(/would open src\/app\/page\.tsx at line 12 in your editor/.test(await termText(page)), "the file:line says it would open in the editor (nothing opens here)");
    await page.locator(".demo-link[data-link=pid]").last().click();
    t.ok(await side.getByRole("heading", { name: "Process 61904" }).waitFor({ timeout: 5000 }).then(() => true, () => false), "the pid opens what that process is");
    await port.click();
    t.ok(await side.getByRole("heading", { name: "What's on port 5173" }).waitFor({ timeout: 5000 }).then(() => true, () => false), "the port opens who holds it");
    t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
    const stop = side.locator("main [data-current]").first().getByRole("button", { name: /^Stop it/ }).first();
    await stop.waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    await stop.click();
    t.eq((await chips(page)).length, 1, "one click stops nothing");
    await page.waitForTimeout(450);
    await side.locator("[data-phase=confirm] button").first().click();
    t.ok(await page.waitForFunction(() => !document.querySelector(".demo-services .chip"), null, { timeout: 5000 }).then(() => true, () => false), "the second does: the docs chip is gone");
    t.eq((await tabsNow(page))[1], { name: "docs", state: "idle", front: false }, "and its tab is at a prompt again");
    t.eq(await page.locator('.term-duck[data-state="fixed"]').count(), 0, "and the duck beside the caught failure doesn't hop: the port's Stop wasn't its fix");
  });
});

flow("demo: Claude Code's force push is asked about in the panel; wat's version, Deny and Allow once each tell the agent", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    for (const [pick, title, said] of [
      ["[data-wat-guard-safe]", "wat's version, then", /git branch kept\/main-9f3c2ab origin\/main && git push --force-with-lease origin main[\s\S]*forced update[\s\S]*on a branch here, kept\/main-9f3c2ab/],
      ["[data-wat-guard-deny]", null, /Denied by wat[\s\S]*I won't force-push/],
      ["[data-wat-guard-allow]", null, /forced update[\s\S]*allowed once/],
    ]) {
      await tryIt(page, "Claude Code force-pushes");
      t.ok(await side.getByRole("heading", { name: /Claude Code\s+wants to run this/ }).waitFor({ timeout: 5000 }).then(() => true, () => false), "the question shows in the docked panel");
      t.eq((await tabsNow(page)).at(-1), { name: "shop", state: "running", front: true }, "the agent runs in a tab of its own");
      t.ok(/git push --force origin main/.test(await side.locator("[data-wat-guard-command]").innerText()), "with the command");
      t.ok(/Commits there it would drop\s*2/.test((await side.locator("main").innerText()).replace(/\n/g, " ")), "and what it would drop");
      t.ok(!/forced update|Denied|kept\/main/.test(await termText(page)), "nothing has run while it asks");
      // (the facts are taller than the docked panel: the three choices stay in view all the same)
      for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(200);
        const box = await side.boundingBox();
        const seen = await Promise.all(["[data-wat-guard-safe]", "[data-wat-guard-deny]", "[data-wat-guard-allow]"].map(async (q) => {
          const b = await side.locator(q).first().boundingBox();
          return !!b && b.y >= box.y && b.y + b.height <= box.y + box.height;
        }));
        t.eq(seen, [true, true, true], `at ${size.width}×${size.height} wat's version, Deny and Allow once are all in view without scrolling`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(500);
      const b = side.locator(pick).first();
      t.ok((await b.count()) === 1, `${pick} is offered`);
      await b.click();
      t.ok(await page.waitForFunction((re) => new RegExp(re).test(document.getElementById("demo-term-body").innerText), said.source, { timeout: 4000 }).then(() => true, () => false), `the agent's tab shows how ${pick} ended`);
      if (title) t.ok(await side.getByRole("heading", { name: title }).isVisible().catch(() => false), "the panel says what it told the agent");
      t.eq((await tabsNow(page)).at(-1).state === "running", false, "the agent is done");
      await side.locator("[data-wat-guard-done]").click();
    }
  });
});

flow("demo: wat run this in a fresh clone lists the steps; each runs in the terminal on its click, and the dev server gets a chip", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryIt(page, "Run a fresh clone");
    const plan = side.locator("[data-wat-runthis]");
    t.ok(await plan.waitFor({ timeout: 6000 }).then(() => true, () => false), "the plan shows");
    t.ok(/storefront \$ wat run this/.test(await termText(page)), "after wat run this is typed in the clone's tab");
    const steps = () => plan.locator("li[data-step-kind]").evaluateAll((ls) => ls.map((l) => `${l.dataset.stepKind}:${l.dataset.step}`));
    t.eq(await steps(), ["runtime:fine", "install:todo", "env:todo", "setup:todo", "dev:todo"], "five steps, Node already fine");
    t.ok(!/pnpm install/.test((await termText(page)).replace(/wat run this/g, "")), "nothing ran before a click");
    const go = side.locator("[data-wat-runthis-go]");
    for (const [kind, printed] of [["install", /storefront \$ pnpm install[\s\S]*Done in 4\.1s/], ["env", /storefront \$ cp \.env\.example \.env/], ["setup", /storefront \$ pnpm run setup[\s\S]*Seeded 24 products/]]) {
      await page.waitForTimeout(500);
      await go.click();
      t.ok(await plan.locator(`li[data-step-kind=${kind}][data-step=done]`).waitFor({ timeout: 6000 }).then(() => true, () => false), `${kind} ticks once it has run`);
      t.ok(printed.test(await termText(page)), `${kind} was typed into the terminal, with what it printed`);
    }
    await page.waitForTimeout(500);
    await go.click();
    t.ok(await page.waitForFunction(() => document.querySelector('.demo-services .chip[data-id="storefront"]')?.dataset.status === "up", null, { timeout: 6000 }).then(() => true, () => false), "the dev server's chip joins the strip");
    t.eq((await steps()).at(-1), "dev:running", "its step says it keeps running");
    t.ok(/storefront :3001 up/.test((await chips(page)).find((c) => c.id === "storefront")?.says ?? ""), "on 3001, as 3000 is taken on the demo machine");
  });
});

flow("demo: a crashed service turns its chip red with a duck; the fix, then Restart, brings it back up", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryIt(page, "A service crashes");
    const api = async () => (await chips(page)).find((c) => c.id === "api");
    t.has(await api(), { status: "crashed", says: "api :8787 crashed, exit 1", buttons: ["Restart", "×"], duck: true }, "the crashed chip");
    t.eq((await tabsNow(page)).at(-1), { name: "api", state: "failed", front: true }, "its tab's dot says it failed");
    await page.getByRole("button", { name: "Restart api" }).click();
    t.eq((await api())?.status, "crashed", "Restart before the fix crashes the same way");
    await page.getByRole("button", { name: /^Fix api: crashed/ }).click();
    const fix = side.getByRole("button", { name: /^Add ioredis/ }).first();
    t.ok(await fix.waitFor({ timeout: 6000 }).then(() => true, () => false), "the chip's duck opens the fix for that crash");
    await page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    await fix.click();
    await page.waitForTimeout(450);
    await side.locator("[data-phase=confirm] button").first().click();
    t.ok(await side.locator("[data-phase=done]").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the package is added after the second click");
    await page.getByRole("button", { name: "Restart api" }).click();
    t.has(await api(), { status: "up", buttons: ["Open", "Stop"], duck: false }, "Restart now brings it up: Open and Stop, no duck");
    t.eq((await tabsNow(page)).at(-1).state, "running", "and its tab runs it");
    await page.getByRole("button", { name: "Open api" }).click();
    t.ok(/would open http:\/\/localhost:8787/.test(await termText(page)), "Open says what it would open (nothing opens here)");
  });
});

flow("demo: the share card of a stop names the pid it stopped, after the new server took the port", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await page.locator(".demo-line .term-duck").click();
    const fix = side.getByRole("button", { name: /^Stop it and rerun/ }).first();
    await fix.waitFor({ timeout: 4000 });
    await page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    await fix.click();
    await page.waitForTimeout(450);
    await side.locator("[data-phase=confirm] button").first().click();
    t.ok(await side.locator("[data-phase=done]").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "old-landing is stopped and npm run dev typed");
    // the fix's own command follows the port: once the new server holds it, it names that pid
    const moved = await page.waitForFunction(() => /\$ kill (?!48211\b)\d+ && npm run dev/.test(document.querySelector("#demo-side main [data-current]")?.textContent ?? ""), null, { timeout: 15000 }).then(() => true, () => false);
    const open = side.locator("[data-wat-share-open]").first();
    await open.waitFor({ timeout: 8000 });
    await open.click();
    const card = JSON.parse((await side.locator("[data-wat-share-card]").first().getAttribute("data-wat-share-card", { timeout: 8000 })) ?? "null");
    t.eq(card?.command, "kill 48211 && npm run dev", `the card names the process that was stopped${moved ? ", not the port's holder now" : ""}`);
  });
});

flow("demo: Share a fix previews the real card, and saving downloads one 1200×630 PNG", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await tryIt(page, "Share a fix");
    t.ok(await side.locator("[data-wat-share=ready]").waitFor({ timeout: 8000 }).then(() => true, () => false), "the preview is drawn");
    const size = await side.locator("[data-wat-share-preview]").evaluate((img) => [img.naturalWidth, img.naturalHeight]);
    t.eq(size, [1200, 630], "the picture is 1200 × 630");
    await page.waitForTimeout(500);
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }).catch(() => null), side.locator("[data-wat-share-save]").click()]);
    t.ok(/^wat-card-.*\.png$/.test(file?.suggestedFilename() ?? ""), `a PNG is downloaded (${file?.suggestedFilename()})`);
    t.ok(await side.locator("[data-wat-share=saved]").waitFor({ timeout: 5000 }).then(() => true, () => false), "and the screen says so");
  });
});

flow("demo: the failure on arrival is written once, at any width, after a resize, a theme switch, and its own chip", [], async (t, g) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await onDemo(g, async (page) => {
      const at = `at ${size.width} wide`;
      t.eq(await errorsShown(page), 1, `${at}: the error is in the terminal once`);
      await page.waitForTimeout(1200);
      t.eq(await errorsShown(page), 1, `${at}: and still once a moment later`);
      await page.getByRole("button", { name: /dark mode/ }).click();
      await page.waitForTimeout(300);
      t.eq(await errorsShown(page), 1, `${at}: once after switching to dark`);
      for (const w of [700, 1200, 390, size.width]) {
        await page.setViewportSize({ width: w, height: size.height });
        await page.waitForTimeout(250);
      }
      t.eq(await errorsShown(page), 1, `${at}: once after resizing across the phone breakpoint and back`);
      await tryIt(page, "A dev server fails");
      await page.waitForTimeout(500);
      t.eq(await errorsShown(page), 1, `${at}: the chip for that same failure shows it once, not again under itself`);
      t.eq(await page.locator(".demo-line.wat-failed").count(), 1, `${at}: one failed command, with one duck`);
      t.eq(await page.locator(".demo-line .term-duck").count(), 1, `${at}: (the duck)`);
      await tryChip(page, "Port 3000 is taken");
      await page.waitForTimeout(1500);
      t.eq(await errorsShown(page), 1, `${at}: and so does the Port 3000 chip`);
    }, size);
  }
});

flow("demo: on a phone the terminal is on top and the panel is a sheet under it; the scenarios wrap inside the screen", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await page.locator(".demo-line .term-duck").click();
    await side.getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);
    const term = await page.locator(".demo-term").boundingBox();
    const sheet = await side.boundingBox();
    t.ok(sheet.y >= term.y + term.height && sheet.height > term.height && Math.abs(sheet.width - term.width) < 2, `the sheet is under the terminal, as wide, and taller (${JSON.stringify([term, sheet])})`);
    t.ok(term.height >= 130, "the terminal keeps its tabs and last lines");
    t.eq(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "nothing overflows the page sideways");
    t.eq(await shelf(page).locator("button").evaluateAll((bs) => bs.every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), true, "the five and All wrap inside the screen");
    await tryChip(page, "Which branches can I delete");
    t.eq(await page.getByRole("dialog").count(), 0, "a scenario picked in the sheet closes it");
  }, { width: 390, height: 844 });
});

flow("demo: under the window, five to start and All N; the sheet holds every scenario once, grouped; Esc closes it, and the landing page lists 0.1.3", [], async (t, g) => {
  await onDemo(g, async (page) => {
    t.eq((await shelfChips(page)).map((c) => c.name), ["A dev server fails", "Claude Code force-pushes", "Back from a break", "Draw my git", "Disk is full"], "the five: an error, an agent, the newest release's, git, the disk");
    t.eq((await shelfChips(page)).filter((c) => c.isNew).map((c) => c.name), ["Back from a break"], "only 0.1.8's first is tagged new");
    const all = await shelf(page).getByRole("button", { name: /^All \d+/ }).innerText();
    const groups = await sheetGroups(page);
    const names = groups.flatMap((x) => x.chips.map((c) => c.name));
    t.eq(groups.map((x) => x.title), ["Your coding agents", "Git", "Something broke", "Your machine", "The terminal"], "five groups, by what's happening");
    t.eq(`All ${names.length} →`, all, "the sheet holds as many as All says (a scenario in no group would be missing)");
    t.eq(new Set(names).size, names.length, "each of them once");
    t.ok(["Draw my git", "wat if git push --force", "Codex resets your work", "How wat knows", "A screen that updates itself"].every((n) => names.includes(n)), "0.1.3's five are there");
    t.ok(["Back from a break", "Hand it to Claude Code", "A dev server keeps crashing", "Ask about what you selected", "Claude Code finishes a job", "Split a tab", "wat's first run", "Clone a stranger's repo"].every((n) => names.includes(n)), "0.1.8's three are there now, and 0.1.7's, 0.1.6's and 0.1.5's stay");
    t.eq(await page.evaluate(() => document.activeElement?.textContent), `${all}`, "Esc gives the keys back to All");
    await page.getByRole("button", { name: /^All \d+/ }).click();
    await page.mouse.click(4, 4);
    t.eq(await sheet(page).count(), 0, "a click outside the sheet closes it");
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("#new-0-1-3 li").count(), 5, "the landing page lists 0.1.3's five");
  } finally {
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});

flow("demo: Draw my git: git status says diverged, the graph is drawn for it, and the pull puts your 2 on top; asked again, the drawing alone", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNew(page, "Draw my git");
    t.ok(await side.getByRole("heading", { name: "main in api" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "the graph screen");
    t.ok(/api \$ git status[\s\S]*have 2 and 3 different commits each[\s\S]*api \$ wat show me my git/.test(await termText(page)), "after git status, wat show me my git in the api tab");
    t.ok(/2 commits of yours aren't on origin\/main, and it has 3 you don't\./.test(await side.locator("main").innerText()), "the screen says how far apart they are");
    const pull = side.getByRole("button", { name: /^Pull, then put your 2 on top/ });
    await pull.waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    await pull.click();
    const confirm = side.locator("[data-phase=confirm] button").first();
    if (await confirm.waitFor({ timeout: 2500 }).then(() => true, () => false)) {
      await page.waitForTimeout(450);
      await confirm.click();
    }
    t.ok(await side.getByText("Caught up with origin").first().waitFor({ timeout: 6000 }).then(() => true, () => false), "the pull ran");
    // the recording's words would be wrong now: asked again, only the drawing, of the repo as it is
    await page.locator("#demo-input").fill("wat show me my git");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2500);
    const main = await side.locator("main").innerText();
    t.ok(!/Pull, then put your 2 on top/.test(main), "no pull button the second time");
    t.ok(/Add webhook retries/.test(main) && /Rename orders\.total to orders\.amount/.test(main), "both sides' commits are drawn, now in one line");
  });
});

flow("demo: wat if git push --force is drawn with no model; it names Rae's 3 commits and copies wat's version", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNew(page, "wat if git push --force");
    t.ok(await side.locator("[data-wat-if]").waitFor({ timeout: 6000 }).then(() => true, () => false), "the WhatIf screen");
    t.ok(/api \$ wat if git push --force/.test(await termText(page)), "typed in the api tab");
    t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
    const main = (await side.locator("main").innerText()).replace(/\s+/g, " ");
    t.ok(/Rae's 3 commits would be gone from origin\/main/.test(main), "it says whose commits would go");
    const copy = side.getByRole("button", { name: /^Copy wat's version/ });
    t.ok((await copy.count()) === 1, "one button: copy wat's version");
    t.ok(/kept\/main-\w+ origin\/main && git push --force-with-lease/.test(main), "keeping origin's commits first, then the lease");
  });
});

flow("demo: Codex's hard reset is asked about in the panel; Stash first, Deny and Allow once each tell Codex, and another chip hands a waiting question back", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    for (const [pick, said] of [
      ["[data-wat-guard-safe]", /wat: not that one\. Run git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1 instead[\s\S]*git stash pop brings them back/],
      ["[data-wat-guard-deny]", /Denied by wat: the person said no to git reset --hard HEAD~1[\s\S]*I won't reset/],
      ["[data-wat-guard-allow]", /Codex's own approval settings decide[\s\S]*allowed once/],
    ]) {
      await tryNew(page, "Codex resets your work");
      t.ok(await side.getByRole("heading", { name: /Codex\s+wants to run this/ }).waitFor({ timeout: 5000 }).then(() => true, () => false), "Codex's question shows in the docked panel");
      t.eq((await tabsNow(page)).at(-1), { name: "shop", state: "running", front: true }, "Codex runs in a tab of its own");
      t.ok(/git reset --hard HEAD~1/.test(await side.locator("[data-wat-guard-command]").innerText()), "with the command");
      t.ok(/Stash first, then reset\s*\$ git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1/.test(await side.locator("main").innerText()), "wat's version stashes first, as the agent's tab will say");
      await page.waitForTimeout(500);
      await side.locator(pick).first().click();
      t.ok(await settled(page, said, 4000), `Codex's tab shows how ${pick} ended`);
      if (pick === "[data-wat-guard-allow]") t.ok(/still goes by its own approval settings/.test(await side.locator("main").innerText()), "after Allow once the panel says Codex's own approval still applies");
      await side.locator("[data-wat-guard-done]").click();
    }
    await tryNew(page, "Codex resets your work");
    await side.getByRole("heading", { name: /Codex\s+wants to run this/ }).waitFor({ timeout: 5000 });
    await tryNew(page, "How wat knows");
    t.ok(await side.getByRole("heading", { name: "Port 3000 is taken" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "the next chip's screen is in front");
    await page.locator(".demo-tab").filter({ hasText: "shop" }).locator("[role=tab]").click();
    t.ok(/Codex stopped waiting, and nothing ran/.test(await termText(page)), "and Codex's tab says it stopped waiting, with nothing run");
    t.eq((await tabsNow(page)).find((x) => x.name === "shop")?.state, "idle", "its tab is at a prompt");
  });
});

flow("demo: How wat knows on the port fix: w, then the pid's receipt names the read that found it", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNew(page, "How wat knows");
    await side.getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 6000 });
    t.ok(/^Click How wat knows, under the screen/.test(await page.locator(".demo-hint").innerText()), "the hint says how");
    await side.locator("[data-wat-knows-toggle]").click();
    t.ok(await side.locator("[data-wat-knows-list]").waitFor({ timeout: 4000 }).then(() => true, () => false), "How wat knows is on");
    const part = side.getByText("old-landing", { exact: true }).first();
    const b = await part.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    const card = side.locator("[data-wat-knows-card]");
    t.ok(await card.waitFor({ timeout: 4000 }).then(() => true, () => false), "a receipt is pinned");
    const said = (await card.innerText()).replace(/\s+/g, " ");
    t.ok(/owner = port_owner\(port: 3000\)/.test(said) && /pid: 48211/.test(said), `naming the read and what came back (${said.slice(0, 160)})`);
  });
});

flow("demo: a screen that updates itself: old-landing is stopped in its own tab, and the card says Port 3000 is free now with no click; Rerun brings new-app up", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNew(page, "A screen that updates itself");
    t.ok(await side.getByRole("heading", { name: "Port 3000 is taken" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "first, the fix for the taken port");
    t.eq((await tabsNow(page)).find((x) => x.name === "old-landing")?.state, "running", "old-landing runs in a tab of its own");
    t.ok(await settled(page, /old-landing \$ npm run dev[\s\S]*Ready in 1\.9s\n\^C/, 12_000), "then it is stopped there");
    t.ok(!(await side.locator("[data-phase=confirm]").count()), "nothing was pressed in the panel");
    const t0 = Date.now();
    t.ok(await side.locator("[data-wat-freed]").waitFor({ timeout: 8000 }).then(() => true, () => false), "the card changes by itself");
    t.ok(Date.now() - t0 < 6000, `within a read and a moment (${Date.now() - t0} ms)`);
    t.ok(await side.getByRole("heading", { name: "Port 3000 is free now" }).isVisible(), "Port 3000 is free now");
    t.ok(/old-landing stopped, and not from here/.test(await side.locator("main").innerText()), "and says what stopped, and that wat didn't");
    const rerun = side.locator("[data-wat-freed-rest]");
    await rerun.click();
    t.ok(await side.getByText(/new-app has the port now/).first().waitFor({ timeout: 8000 }).then(() => true, () => false), "Rerun brings new-app up on 3000");
  });
});

// 0.1.4's chips: RELEASE_0_1_4 is on (apps/web-demo/src/landing/release.ts); ?next, the preview before it was, still shows them
const tryNext = tryChip;

flow("demo: 0.1.4 stays: its two are with the agents in the sheet, and the landing page lists it fifth", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const agents = (await sheetGroups(page)).find((x) => x.title === "Your coding agents").chips.map((c) => c.name);
    t.ok(["Show me my agents", "A key in an agent's settings"].every((n) => agents.includes(n)), `under Your coding agents (${agents})`);
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("main.col > section").evaluateAll((ns) => ns.map((n) => n.id)).then((ids) => ids.slice(0, 7)), ["new-0-1-8", "new-0-1-7", "new-0-1-6", "new-0-1-5", "new-0-1-4", "new-0-1-3", "new"], "New in 0.1.4 comes fifth, under 0.1.8's, 0.1.7's, 0.1.6's and 0.1.5's and above 0.1.3's and 0.1.2's");
    t.ok((await g.page.locator("#new-0-1-4 li").count()) >= 3, "and lists what it adds");
    // The scroll duck: one layer that never takes a click, sitting in the icon at the top, with a stop at each part of the page.
    await g.page.waitForFunction(() => !!document.querySelector(".duck-layer")?.dataset.stops, null, { timeout: 5000 });
    const duck = await g.page.locator(".duck-layer").evaluate((n) => ({ stops: n.dataset.stops.split(" "), at: n.dataset.at, events: getComputedStyle(n).pointerEvents }));
    t.ok(["home", "film", "download", "new-0-1-8", "new-0-1-7", "new-0-1-6", "new-0-1-5", "new-0-1-4", "new-0-1-3", "how", "safety", "closing", "footer"].every((s) => duck.stops.includes(s)), `the duck has a stop at each part of the page (${duck.stops.join(" ")})`);
    t.eq([duck.at, duck.events], ["home", "none"], "it sits in the icon at the top and never takes a click");
  } finally {
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});

flow("demo: Show me my agents: three agents in tabs of their own, one screen with the red line; Stop Codex and its tab says so", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNext(page, "Show me my agents");
    t.ok(await side.getByRole("heading", { name: "3 agents at work" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "the agents screen");
    const tabs = await tabsNow(page);
    for (const name of ["api", "api-auth", "landing"]) t.eq(tabs.find((x) => x.name === name)?.state, "running", `an agent runs in the ${name} tab`);
    t.ok(/code \$ wat show me my agents/.test(await termText(page)), "wat show me my agents, typed in ~/code");
    t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
    t.eq(await side.locator("svg[data-links]").getAttribute("data-links"), "1", "one red line");
    t.eq(await side.locator("[data-key-stamp]").count(), 0, "no KEY SAVED stamp");
    t.eq(await side.locator("[data-key-link]").count(), 1, "one card points to the keys below");
    const card = side.locator("[data-agent='58830']");
    await page.waitForTimeout(500);
    await card.getByRole("button", { name: "Stop" }).click();
    const confirm = card.locator("[data-phase=confirm] button").first();
    await confirm.waitFor({ timeout: 2500 });
    await page.waitForTimeout(450);
    await confirm.click();
    t.ok(await page.waitForFunction(() => [...document.querySelectorAll(".demo-tab")].some((e) => e.querySelector(".name")?.textContent === "api-auth" && e.dataset.state !== "running"), null, { timeout: 5000 }).then(() => true, () => false), "Codex's tab is at a prompt");
    await page.locator(".demo-tab").filter({ hasText: "api-auth" }).locator("[role=tab]").click();
    t.ok(/Writing test\/auth\.test\.ts\s*Terminated\s*\(stopped from wat's panel\)/.test(await termText(page)), "and says it was stopped from wat's panel");
    t.eq((await tabsNow(page)).filter((x) => ["api", "landing"].includes(x.name)).map((x) => x.state), ["running", "running"], "the other two run on");
    t.ok(await side.getByRole("heading", { name: "2 agents at work" }).waitFor({ timeout: 8000 }).then(() => true, () => false), "the screen counts two");
  });
});

flow("demo: A key in an agent's settings: the same screen, scrolled to the keys, nothing changed", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNext(page, "Show me my agents");
    await side.getByRole("heading", { name: "3 agents at work" }).waitFor({ timeout: 6000 });
    await tryNext(page, "A key in an agent's settings");
    const keys = side.locator("main [data-current] [data-agent-keys]");
    const inView = async () => {
      const [k, m] = [await keys.boundingBox(), await side.locator("main").first().boundingBox()];
      return !!k && !!m && k.y >= m.y - 2 && k.y < m.y + m.height / 2;
    };
    let seen = false;
    for (let i = 0; i < 30 && !seen; i++) { await page.waitForTimeout(250); seen = (await keys.count()) === 1 && (await inView()); }
    t.ok(seen, "the keys come into view in the panel");
    t.eq(await page.evaluate(() => scrollY), 0, "the page itself didn't scroll");
    t.ok(/^Claude Code saved two keys in api\./.test(await page.locator(".demo-hint").innerText()), "the hint names them");
    t.ok(/(⌘Z|Ctrl\+Z) puts it back/.test(await page.locator(".demo-hint").innerText()), "with this machine's undo key");
    t.eq(await side.locator("main [data-current] [data-key-link]").getAttribute("href"), `#${await keys.getAttribute("id")}`, "the card's See below links to this screen's keys, not an older screen's");
    t.eq(await side.locator("main [data-current] [data-key]").count(), 2, "both keys are drawn, and nothing was pressed");
    t.eq(await side.locator("[data-phase=confirm]").count(), 0, "(no button is asking)");
  });
});

flow("demo: How wat knows on the agents screen: each agent's card is the agents read's, read again every 5 s; each key's card the keys read's", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNext(page, "Show me my agents");
    await side.getByRole("heading", { name: "3 agents at work" }).waitFor({ timeout: 6000 });
    // (the screen's first frame hands over to the screen itself: point at parts once it has)
    await side.locator("main [data-current] [data-wat-first-frame]").waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
    await side.locator("main [data-current] [data-key]").nth(1).waitFor({ timeout: 6000 });
    await page.waitForTimeout(600);
    await side.locator("[data-wat-knows-toggle]").click();
    t.ok(await side.locator("[data-wat-knows-list]").waitFor({ timeout: 4000 }).then(() => true, () => false), "How wat knows is on");
    const pin = async (part) => {
      await part.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      const b = await part.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      const card = side.locator("[data-wat-knows-card]");
      await card.waitFor({ timeout: 4000 }).catch(() => {});
      return (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
    };
    let said = await pin(side.locator("main [data-current] [data-agent='58830'] [data-writing]"));
    t.ok(/^“Codex /.test(said) && /agents = agents_list\(nothing\)/.test(said) && !/agent_keys/.test(said), `Codex's card: the agents read, and only it (${said.slice(0, 120)})`);
    t.ok(/It reads again every 5 s by itself/.test(said) && /came back: agents: 3 items, overlaps: 1 item/.test(said), "read again every 5 s; what came back");
    await page.keyboard.press("Escape");
    t.ok(await side.locator("[data-wat-knows-card]").waitFor({ state: "detached", timeout: 4000 }).then(() => true, () => false) && (await side.locator("[data-wat-knows-list]").count()) === 1, "Esc puts the receipt away, and How wat knows stays on");
    said = await pin(side.locator("main [data-current] [data-key]").first());
    t.ok(/^“A GitHub token, saved by Claude Code/.test(said) && /keys = agent_keys\(nothing\)/.test(said) && !/agents_list/.test(said), `a key's card: the keys read, and only it (${said.slice(0, 120)})`);
    t.ok(!/reads again every/.test(said), "read once: the keys don't change by themselves");
    t.eq(await side.locator("[data-phase=confirm]").count(), 0, "(nothing was pressed)");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });
});

flow("demo: a key that redraws the panel on its way still does its job: Esc puts a receipt away, not the panel; ? after the duck dozed off opens the keys", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNext(page, "Show me my agents");
    await side.getByRole("heading", { name: "3 agents at work" }).waitFor({ timeout: 6000 });
    await side.locator("main [data-current] [data-wat-first-frame]").waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
    await side.locator("main [data-current] [data-key]").nth(1).waitFor({ timeout: 6000 });
    await page.waitForTimeout(600);
    await side.locator("[data-wat-knows-toggle]").click();
    await side.locator("[data-wat-knows-list]").waitFor({ timeout: 4000 });
    const part = side.locator("main [data-current] [data-agent='58830'] [data-writing]");
    await part.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const b = await part.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    t.ok(await side.locator("[data-wat-knows-card]").waitFor({ timeout: 4000 }).then(() => true, () => false), "a receipt is pinned");
    await page.waitForTimeout(600);
    await busyKeys(page);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    t.eq(await side.locator("[data-wat-knows-card]").count(), 0, "Esc on a busy machine puts the receipt away");
    t.eq(await side.locator("[data-wat-knows-list]").count(), 1, "How wat knows stays on");
    t.ok((await side.boundingBox())?.width > 300 && (await side.locator("main [data-current]").first().isVisible()), "and the panel stays open");
    await busyKeys(page);
    await page.keyboard.press("Escape");
    t.ok(await side.locator("[data-wat-knows-list]").waitFor({ state: "detached", timeout: 4000 }).then(() => true, () => false), "the next Esc turns How wat knows off");
    t.ok(await side.locator("main [data-current]").first().isVisible(), "(the panel is still open)");
    // Nothing pressed or pointed at for 45 s: the duck dozes off. The first key wakes it, and does its job too.
    await page.clock.fastForward(46_000);
    await page.waitForTimeout(300);
    t.eq(await side.locator(".wat-duck[data-state]").first().getAttribute("data-state", { timeout: 4000 }), "asleep", "the duck dozed off");
    await page.keyboard.press("?");
    t.ok(await side.locator('main [data-current][data-screen="keys"]').waitFor({ timeout: 2000 }).then(() => true, () => false), "the first key after it, ?, opens the keys sheet");
    await page.keyboard.press("Escape");
  });
});

module.exports = { onDemo, settled };
