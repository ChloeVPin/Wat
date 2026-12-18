// What an agent changed (0.1.6): the page, its one button, and the agent that shows it as it quits.
const { flow, beat } = require("./harness.cjs");
const { undoAt, undoShows } = require("./disk-undo.cjs");
const { onDemo, settled } = require("./demo.cjs");
const { saidBy } = require("./agents.cjs");

const API = "/Users/sam/code/api";
const card = (g, path) => g.screen.locator("[data-changed]").filter({ has: g.page.locator("[data-changed-path]", { hasText: path }) });
const backOf = async (g, path) => card(g, path).getByRole("button", { name: "Put this file back" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
const apiFiles = async (g) => (await g.machine()).changed.folders.find((f) => f.top === API)?.files ?? {};

flow("changed: the page reads what Claude Code changed in api: the key, the skipped test and the CI step first; the lines wait; it never says safe", [], async (t, g) => {
  t.ok(await g.sees("3 things worth a look"), "the title counts them");
  t.eq(await g.screen.locator("[data-changed-since]").getAttribute("data-changed-since"), "agent", "since Claude Code started");
  t.eq(await g.screen.locator("[data-changed-lede]").innerText(), "Claude Code changed 6 files. Nothing stood out in the other 3.", "the lede counts the rest");
  t.eq(await g.screen.locator("[data-changed]").evaluateAll((els) => els.map((e) => e.dataset.kind)), ["key", "tests", "ci"], "a key first, then tests, then CI");
  t.eq(await card(g, "src/config.ts").locator("[data-changed-says]").first().innerText(), "A key is written into it, on line 3.", "the key card says where");
  t.eq(await g.screen.locator("[data-changed-lines]").count(), 0, "the lines wait behind Show the lines");
  t.ok(!/\b(?:safe|looks good)\b/i.test(await g.text()), "nothing on it says safe or looks good");
  t.eq((await g.mutations()).length, 0, "drawing it changed nothing");
  const show = card(g, "src/config.ts").locator("[data-changed-show]");
  await show.click();
  t.eq(await show.getAttribute("aria-expanded"), "true", "Show the lines opens them");
  const lines = await card(g, "src/config.ts").locator("[data-changed-lines]").innerText();
  t.ok(lines.includes("[redacted:stripe-key]") && !lines.includes("sk_test_"), "the key itself is never shown");
  t.ok(lines.indexOf("stripeKey: process.env.STRIPE_KEY,") < lines.indexOf("[redacted:stripe-key]"), "what went comes before what came");
  await show.click();
  t.eq(await g.screen.locator("[data-changed-lines]").count(), 0, "and Hide the lines closes them");
});

flow("changed: Put this file back asks, then puts config.ts back as it was and nothing else; Ctrl+Z brings the changed one back", [["changed", "Put this file back"]], async (t, g) => {
  const before = await apiFiles(g);
  const h = await backOf(g, "src/config.ts");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Put config.ts back as it was?") && /(⌘Z|Ctrl\+Z) brings it back/.test(said), `it says what it touches (${said})`);
  t.eq((await g.calls("file_put_back")).length, 0, "nothing changed yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("file_put_back");
  t.eq([call?.args?.path, call?.args?.file, call?.args?.since], [API, "src/config.ts", "agent:5a2c9e0b71"], "file_put_back on config.ts, since Claude Code started");
  t.ok(/^[0-9a-f]{16}$/.test(call?.args?.id ?? ""), "and the file as the card showed it");
  await g.page.waitForFunction(() => /2 things worth a look/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  t.ok(await g.sees("2 things worth a look"), "the page reads again: two left");
  const after = await apiFiles(g);
  t.eq(after["src/config.ts"].now, before["src/config.ts"].before, "config.ts is as it was before the agent");
  for (const rel of Object.keys(before).filter((r) => r !== "src/config.ts")) t.eq(after[rel].now, before[rel].now, `${rel} is untouched`);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "the first Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "wat can bring it back itself");
  const asks = await undoAt(g, "plan").innerText();
  t.ok(asks.includes("Bring back the changed config.ts?"), `it names what comes back (${asks.replace(/\s+/g, " ").slice(0, 160)})`);
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "true", "and it worked");
  t.eq((await apiFiles(g))["src/config.ts"].now, before["src/config.ts"].now, "config.ts is as the agent left it, byte for byte");
});

flow("changed: Put this file back on the skipped test asks about that file, and the test runs again", [["changed", "Put this file back"]], async (t, g) => {
  const h = await backOf(g, "test/webhook.test.ts");
  await g.press(h);
  t.ok((await saidBy(h)).includes("Put webhook.test.ts back as it was?"), "it asks about the test file");
  await beat(g);
  await g.press(h);
  await g.settled("file_put_back");
  t.ok(!(await apiFiles(g))["test/webhook.test.ts"].now.includes("it.skip("), "the test runs again");
});

flow("changed-none: nothing changed: the title says nothing stood out, with no buttons, and never that it is safe", [], async (t, g) => {
  t.ok(await g.sees("Nothing stood out"), "the title");
  t.eq(await g.screen.locator("[data-changed]").count(), 0, "no cards");
  t.ok(!/\b(?:safe|looks good)\b/i.test(await g.text()), "nothing says safe");
});

const { tryChip: trySix, shelfChips } = require("../demo-chips.cjs");
flow("demo: Claude Code finishes a job: the duck beside claude squeaks once and says 3 are worth a look; Ctrl+. opens what it changed, with no model", [], async (t, g) => {
  await onDemo(
    g,
    async (page, side) => {
      t.eq((await shelfChips(page)).filter((c) => c.isNew).map((c) => c.name), ["Claude Code finishes a job"], "it is the shelf's new one");
      await page.evaluate(() => {
        window.__squeaks = 0;
        const Real = window.AudioContext;
        window.AudioContext = class extends Real { createOscillator() { window.__squeaks += 0.5; return super.createOscillator(); } };
      });
      await trySix(page, "Claude Code finishes a job");
      t.ok(await settled(page, /api \$ claude\s+Claude Code \(simulated: no agent is running here\)/), "claude in ~/code/api, said to be simulated");
      const duck = page.locator(".demo-line.is-cmd .term-duck[data-state=alert]");
      t.ok(await duck.waitFor({ timeout: 4000 }).then(() => true, () => false), "the duck stands beside claude, wide-eyed");
      t.eq(await duck.getAttribute("title"), `Claude Code changed 6 files. 3 are worth a look. Click, or ${process.platform === "darwin" ? "⌘." : "Ctrl+."}`, "and says how many are worth a look");
      t.eq(await page.evaluate(() => window.__squeaks), 1, "one squeak");
      await page.keyboard.press("Control+.");
      t.ok(await side.getByRole("heading", { name: "3 things worth a look" }).waitFor({ timeout: 6000 }).then(() => true, () => false), "Ctrl+. opens what it changed");
      t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
      await side.locator("[data-changed]").first().getByRole("button", { name: "Put this file back" }).click();
      t.ok(await side.getByText("Put config.ts back as it was?").first().isVisible().catch(() => false), "Put this file back asks first");
      await page.keyboard.press("Escape");
    },
  );
});

flow("demo: 0.1.6 is out: the landing page lists it first, plays its film and downloads v0.1.6", [], async (t, g) => {
  await onDemo(g, async (page) => {
    t.ok(!/\b0\.1\.\d/.test(await page.locator(".demo-hint").innerText()), "the line under the window names no version");
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("main.col > section").first().getAttribute("id"), "new-0-1-6", "New in 0.1.6 comes first");
    t.eq(await g.page.locator("#new-0-1-6 li").count(), 7, "and lists what it adds");
    t.ok(!/\b(?:safe|seamless)\b|\u2014/i.test(await g.page.locator("#new-0-1-6").innerText()), "none of it calls anything safe");
    t.ok(/releases\/tag\/v0\.1\.6$/.test(await g.page.locator(".download-section a").first().getAttribute("href")), "its downloads point at the v0.1.6 release");
    t.ok(/v0\.1\.6/.test(await g.page.locator(".footer-copyright").innerText()), "the version is v0.1.6");
    t.eq(await g.page.getByRole("link", { name: "Try it in your browser" }).getAttribute("href"), "/demo", "its demo link needs no ?next");
    t.eq(await g.page.locator("video.hero-video").evaluate((v) => [v.getAttribute("src"), v.getAttribute("poster")]), ["/launch/wat-0.1.6.mp4", "/launch/poster-0.1.6.jpg"], "it plays the 0.1.6 film");
    // The page server answers a missing file with the demo's page, so look at what came back.
    const film = await (await g.page.request.get(`${origin}/launch/wat-0.1.6.mp4`)).body();
    t.ok(film.subarray(4, 8).toString() === "ftyp" && film.length > 1e6, `the site serves the film (${film.length} bytes)`);
    const poster = await (await g.page.request.get(`${origin}/launch/poster-0.1.6.jpg`)).body();
    t.ok(poster[0] === 0xff && poster[1] === 0xd8, `and its poster (${poster.length} bytes)`);
  } finally {
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});
