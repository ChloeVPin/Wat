// The panel: the first frame, data truth, the demo terminal's keys, and a second ask cutting the first off.
const { flow, beat } = require("./harness.cjs");
const { tryChip } = require("../demo-chips.cjs");

/* Panel states: every way out asks again; What wat sent shows what the model saw. */
for (const [error, label] of [["nokey", "Try again"], ["fail", "Try again"], ["cut", "Try again"]])
  flow(`env: ${error} screen, ${label} asks again`, [], async (t, g) => {
    await g.screen.getByRole("button", { name: label }).first().click();
    t.eq(await g.asks(), ["undo my last commit"], "the same question");
  }).query = `&error=${error}`;
flow("port: What wat sent shows the context, and never file contents", [], async (t, g) => {
  await g.page.getByRole("button", { name: "What wat sent" }).click();
  const region = g.page.getByRole("region", { name: "What wat sent to the model" });
  const text = await region.innerText();
  t.ok(text.includes("npm run dev") && text.includes("EADDRINUSE"), "the failed command and its output are shown");
  t.ok(text.includes("wat's own instructions"), "says wat's own instructions went too");
  t.ok(text.includes("File contents are never sent."), "says file contents are never sent");
  // It opens in the screen's own scroll, after the screen: nothing on the screen is covered.
  t.ok(await g.page.locator("main #wat-sent").count(), "it is part of the screen's scroll");
  await g.page.waitForTimeout(700);
  const box = await region.boundingBox();
  const main = await g.page.locator("main").first().boundingBox();
  t.ok(box && main && box.y < main.y + main.height, "and it is scrolled into view");
  const fix = await g.button("Stop it and rerun").first().boundingBox();
  t.ok(fix && box && fix.y + fix.height <= box.y, "below the fixes, not over them");
});

flow("port: a screen reader hears a screen's title once; the header's live line is emptied after", [], async (t, g) => {
  const said = () => g.page.locator("header [role=status]").first().textContent();
  await g.page.waitForFunction(() => document.querySelector("header [role=status]")?.textContent === "Port 3000 is taken", null, { timeout: 3000 }).catch(() => {});
  t.eq(await said(), "Port 3000 is taken", "the new screen is said by its title");
  // (long enough for a slow screen reader to have spoken it; then reading the header doesn't meet the title twice)
  await g.page.clock.fastForward(5000);
  t.eq(await said(), "Port 3000 is taken", "it is still there a few seconds on");
  await g.page.clock.fastForward(5500);
  await g.page.waitForFunction(() => document.querySelector("header [role=status]")?.textContent === "", null, { timeout: 2000 }).catch(() => {});
  t.eq(await said(), "", "then the line is empty again");
  t.ok(await g.screen.getByRole("heading", { name: "Port 3000 is taken" }).isVisible(), "the title itself stays");
});

flow("port: a model that thinks before it writes is timed in the footer, not left silent", [], async (t, g) => {
  const waited = g.page.locator("footer [data-wat-waited]");
  t.eq(await waited.textContent().catch(() => ""), "Reading the error", "first it says what it is doing, with nothing to count yet");
  // (a ticking count is motion, which the frozen gallery leaves out: unfreeze it for this one)
  await g.page.evaluate(() => document.documentElement.removeAttribute("data-still"));
  await g.page.waitForFunction(() => /^Working out a fix, \d+s$/.test(document.querySelector("footer [data-wat-waited]")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  const shown = /^Working out a fix, (\d+)s$/.exec((await waited.textContent().catch(() => "")) ?? "");
  t.ok(shown, `then it counts the wait, in whole seconds (${await waited.textContent().catch(() => "")})`);
  t.ok(shown && Number(shown[1]) >= 2, `once there is a wait to count (${shown?.[1]}s)`);
  t.eq(await waited.getAttribute("aria-hidden").catch(() => null), "true", "the ticking count stays out of the screen reader's live region");
  t.eq(await g.page.locator("header [role=status]").first().textContent(), "Reading the error", "a screen reader hears what it is doing, once");
}).query = "&cut=0";

/* The first frame: what the panel draws the moment it is asked, from what the model is sent, and
   nothing more. A failure's one telling line circled; a question in its own words over the shape
   of the screen it most likely gets; nothing about where the screen will come from. */
flow("port: the first frame circles the failed command's own line, from what the model was sent", [], async (t, g) => {
  const frame = g.screen.locator('[data-wat-first="failure"]');
  t.ok(await frame.isVisible(), "the failure's first frame is up");
  const line = ((await frame.locator("[data-wat-first-line]").textContent()) ?? "").replace(/\s+/g, " ").trim();
  t.eq(line, "Error: listen EADDRINUSE: address already in use :::3000", "the line wat would circle");
  t.eq(((await frame.locator("[data-wat-circled]").textContent()) ?? "").trim(), "EADDRINUSE", "circled: the code that names the failure");
  // nothing else in the frame is words: no title, no cause, no fix it hasn't been told
  t.eq(((await frame.textContent()) ?? "").replace(/\s+/g, " ").trim(), line, "the frame says nothing but that line");
  t.eq(await g.screen.getByRole("button").count(), 0, "and offers nothing to press");
  t.ok(/npm run dev\s*exit 1/.test(await g.page.locator("header").first().innerText()), "the header names the command and its exit");
  t.ok(await g.page.locator('header [data-wat-duck="reading"]').isVisible(), "the duck is reading");
  const footer = await g.page.locator("footer [role=status]").first().textContent();
  t.ok(!/Recorded|Live|Fallback/.test(footer ?? ""), `nothing about where the screen comes from before there is one (${footer})`);
  // every word of it is in what the model was sent
  await g.page.getByRole("button", { name: "What wat sent" }).click();
  const sent = await g.page.getByRole("region", { name: "What wat sent to the model" }).innerText();
  t.ok(sent.includes(line), "the line is in what wat sent");
}).query = "&cut=0";
for (const [id, shape, words] of [
  ["disk", "disk", "what's eating my disk"],
  ["ports", "ports", "what's running"],
  ["branches", "branches", "which branches can I delete"],
  ["ambiguous", "question", "clean up"],
])
  flow(`${id}: a question's first frame is the question, in its own words, over the shape of its screen`, [], async (t, g) => {
    const frame = g.screen.locator(`[data-wat-first="${shape}"]`);
    t.ok(await frame.isVisible(), `the first frame is shaped "${shape}"`);
    t.eq(((await frame.locator("[data-wat-first-question]").textContent()) ?? "").replace(/[“”]/g, "").trim(), words, "the question as asked");
    t.eq(((await frame.textContent()) ?? "").replace(/[“”\s]+/g, " ").trim(), words, "and nothing else said");
    t.eq(await g.page.locator("footer [data-wat-waited]").textContent(), "Reading the question", "the footer says what it is doing");
  }).query = "&cut=0";
flow("home: a bare wat's first frame is the shape of the machine today, without a word", [], async (t, g) => {
  t.ok(await g.screen.locator('[data-wat-first="home"]').isVisible(), "the home shape is up");
  t.eq(((await g.screen.innerText()) ?? "").trim(), "", "nothing said yet");
  t.eq(await g.page.locator("footer [data-wat-waited]").textContent(), "Taking a look", "the footer says what it is doing");
}).query = "&cut=0";

// The real thing, on the demo page: a model that thinks for 2 s (&slow=2000). The frame is up the
// moment the panel is; the footer reads "Reading the error", then counts; the screen takes over
// once its own words are drawn, with its title once, and only then does the footer say where it
// came from. "Then" is measured from the screen being on show (`seen`: a heading with words, out
// of the hidden layer it is written in behind the frame), not from the whole title being in the
// page: a title streams in pieces, and under load the rest of it can land well after the screen
// has taken over with the first piece, which is the screen being there all the same.
flow("port: the first frame holds while the model thinks, then the screen takes over, its title drawn once", [], async (t, g) => {
  const page = g.page;
  const back = page.url();
  await page.goto(`${new URL(back).origin}/?play=port&recorded&slow=2000&theme=light`);
  await page.evaluate(() => {
    const log = (window.__first = { frame: null, panel: null, title: null, line: null, seen: null, gone: null, titles: 0, footer: [] });
    const t0 = performance.now();
    const look = () => {
      const now = Math.round(performance.now() - t0);
      const aside = document.getElementById("demo-side");
      if (log.panel == null && aside?.querySelector("main")) log.panel = now;
      const frame = aside?.querySelector("[data-wat-first]");
      if (log.frame == null && frame) log.frame = now;
      if (log.frame != null && log.gone == null && !frame) log.gone = now;
      const titles = [...(aside?.querySelectorAll("h1, h2, [role=heading]") ?? [])].filter((h) => /Port 3000 is taken/.test(h.textContent ?? "") && h.closest("[data-current]"));
      if (log.title == null && titles.length) log.title = now;
      // the screen's own copy of the line the frame circled
      if (log.line == null && [...(aside?.querySelectorAll("[data-current] pre") ?? [])].some((p) => !p.closest("[data-wat-first]") && /EADDRINUSE/.test(p.textContent ?? ""))) log.line = now;
      const onShow = [...(aside?.querySelectorAll("[data-current] h1") ?? [])].some((h) => /\p{L}{2}/u.test(h.textContent ?? "") && !h.closest('.invisible, [aria-hidden="true"], [inert]'));
      if (log.seen == null && onShow) (log.seen = now), (log.seenText = aside.querySelector("[data-current] h1")?.textContent ?? "");
      log.titles = Math.max(log.titles, titles.length);
      const f = (aside?.querySelector("footer [role=status]")?.textContent ?? "").replace(/, \d+s$/, ", Ns");
      if (f !== (log.footer.at(-1)?.[1] ?? null)) log.footer.push([now, f]);
    };
    new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.waitForFunction(() => window.__first.gone != null && /Recorded/.test(window.__first.footer.at(-1)?.[1] ?? ""), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(600);
  const log = await page.evaluate(() => window.__first);
  t.ok(log.frame != null && log.panel != null && log.frame - log.panel <= 150, `the frame is up with the panel (${log.frame - log.panel} ms after)`);
  t.ok(log.seen != null && log.seen - log.frame >= 1800, `and holds while the model thinks (${log.seen - log.frame} ms)`);
  // The frame waits for the screen's copy of the line it circled (a screen writes its title a moment
  // before its output line: LINE_WAIT_MS at most), takes over as that line lands, and the line then
  // stays where it is while the rest crosses over (KEEP_LINE_MS). Bounds are loose for a loaded machine.
  t.ok(log.seen != null && log.title != null && log.seen >= log.title && log.seen - log.title <= 2900, `the screen takes over once its words are drawn (on show ${log.seen - log.title} ms after the title is written)`);
  t.ok(log.line != null && log.seen != null && log.seen - log.line <= 400, `as its copy of the circled line lands (on show ${log.seen - log.line} ms after it)`);
  t.ok(log.gone != null && log.gone >= log.seen && log.gone - log.seen <= 2400, `and the frame is gone once it has crossed over (${log.gone - log.seen} ms after)`);
  t.eq(log.titles, 1, "the title is drawn once");
  // (what it said, empty footers left out; a mutation seen before the panel had a footer logs one,
  // so times come from these entries, not from the log by the same index)
  const steps = log.footer.filter(([, f]) => f);
  const said = steps.map(([, f]) => f);
  const source = said.findIndex((f) => /Recorded|Live/.test(f));
  t.ok(said[0] === "Reading the error", `the footer starts with what wat is doing (${said.join(" → ")})`);
  t.ok(source > 0 && said.slice(source).every((f) => /Recorded/.test(f)), "and says where the screen came from once, at the end");
  t.ok(steps[source]?.[0] >= log.seen, `not before there is a screen (said at ${steps[source]?.[0]} ms, screen on show at ${log.seen} ms with "${log.seenText}", whole title at ${log.title} ms)`);
  t.ok(said.slice(0, source).every((f) => /^(Reading the error|Working out a fix(, Ns)?|Writing the screen(, Ns)?|Checking your machine(, Ns)?)$/.test(f)), "every step before it says what wat is doing, and elapsed time only");
  // back to the gallery page, for the checks every flow ends with
  await page.goto(back);
  await page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
// While the model thinks, wat reads what the fix will need (reads.ts planReads: who holds the port)
// and the frame says what it found, in pencil while the read is out and in ink once it is back.
// Facts only: every word is the machine's. The screen then takes the read over (its scene shows the
// holder while it is still being written) and the frame's lines go with the frame: nothing said twice.
flow("port: while the model thinks, the first frame says who wat found on the port; the screen picks it up, nothing said twice", [], async (t, g) => {
  const page = g.page;
  const back = page.url();
  await page.goto(`${new URL(back).origin}/?play=port&recorded&slow=4000&theme=light`);
  const side = page.locator("#demo-side");
  const rows = () => side.locator("[data-wat-found-row]").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-wat-found-row")}: ${(e.textContent ?? "").replace(/\s+/g, " ").trim()}`));
  t.ok(await side.locator("[data-wat-found]").first().waitFor({ timeout: 4000 }).then(() => true, () => false), "the frame has a place for what wat finds");
  t.eq(await rows(), ["pending: Who's on :3000…"], "a read still out says what it is looking at, in pencil");
  await page.waitForFunction(() => document.querySelector("#demo-side [data-wat-found-row]")?.getAttribute("data-wat-found-row") !== "pending", null, { timeout: 9000 }).catch(() => {});
  t.eq(await rows(), ["bad: old-landing (node · pid 48211) is on :3000"], "back, it says who the demo machine has on :3000, with its pid");
  t.ok(await side.locator('[data-wat-first="failure"] [data-wat-circled]').isVisible().catch(() => false), "under the line wat circled, which stays");
  // the screen takes over while it is still being written: its scene already names the holder
  await page.waitForFunction(() => [...document.querySelectorAll("#demo-side main [data-current] h1")].some((h) => /Port 3000/.test(h.textContent ?? "") && !h.closest('.invisible, [aria-hidden="true"], [inert]')), null, { timeout: 9000 }).catch(() => {});
  // (the scene is written after the title: watch until the stream ends for it to name the holder)
  const early = await page.waitForFunction(() => {
    const cur = document.querySelector("#demo-side main [data-current]");
    const live = !!cur?.querySelector("[data-streaming]");
    const said = [...(cur?.querySelectorAll("*") ?? [])].some((e) => !e.closest("[data-wat-first]") && /old-landing/.test(e.textContent ?? "") && !e.children.length);
    return said || !live ? { live, said } : null;
  }, null, { timeout: 9000, polling: 50 }).then((h) => h.jsonValue(), () => ({ live: false, said: false }));
  t.ok(early.live && early.said, `while still being written, the screen already names old-landing (still writing: ${early.live}, names it: ${early.said})`);
  await page.waitForFunction(() => !document.querySelector("#demo-side [data-wat-found]"), null, { timeout: 9000 }).catch(() => {});
  const screen = side.locator("main [data-current]").first();
  t.ok(/old-landing/.test((await screen.innerText().catch(() => "")) ?? ""), "the screen shows old-landing on the port");
  t.eq(await side.locator("[data-wat-found]").count(), 0, "and the frame's lines are gone with it: nothing said twice");
  t.eq(await screen.getByText("old-landing (node · pid 48211) is on :3000").count(), 0, "the frame's line is not left in the screen");
  await page.goto(back);
  await page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
// The screen being rubbed out is rubbed out as it was: its Queries keep answering underneath (it
// stays mounted, for going back), and a late answer ("Port 3000 is free") used to show up on it in
// the middle of the eraser's pass. Now the eraser goes over a still copy taken as it starts.
flow("port: the screen being erased stays as it was under the eraser; its live copy is out of sight", [], async (t, g) => {
  const page = g.page;
  const back = page.url();
  await page.goto(`${new URL(back).origin}/?play=port&recorded&slow=200`);
  const side = page.locator("#demo-side");
  await page.waitForFunction(() => [...document.querySelectorAll("#demo-side button")].some((b) => /Stop it and rerun/.test(b.innerText) && !b.disabled), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(700);
  await side.getByRole("button", { name: /Stop it and rerun/ }).click();
  await page.waitForTimeout(400);
  await side.getByRole("button", { name: /Stop old-landing/ }).click();
  await side.getByRole("heading", { name: "Running on :3000" }).waitFor({ timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const log = (window.__swap = []);
    const look = () => {
      const slot = document.querySelector("#demo-side main [data-screen].wat-leaving");
      if (!slot) return;
      const [still, live] = slot.children;
      log.push({ still: !!still?.firstElementChild?.inert, liveOut: !!live && getComputedStyle(live).display === "none", text: (slot.innerText ?? "").replace(/\s+/g, " ").trim() });
    };
    new MutationObserver(look).observe(document.querySelector("#demo-side main"), { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.keyboard.press("/");
  await page.waitForTimeout(300);
  await page.keyboard.type("what's running");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__swap.length > 0 && !document.querySelector("#demo-side main [data-screen].wat-leaving"), null, { timeout: 8000 }).catch(() => {});
  const log = await page.evaluate(() => window.__swap);
  t.ok(log.length > 0, "the port screen is erased as the next one comes");
  t.ok(log.every((s) => s.still && s.liveOut), "the eraser goes over a still copy; the live screen is out of sight the whole time");
  const texts = [...new Set(log.map((s) => s.text))];
  t.eq(texts.length, 1, `what is erased doesn't change under the eraser (${texts.map((x) => x.slice(0, 60)).join(" | ")})`);
  t.ok(/^Running on :3000/.test(texts[0] ?? ""), "it is the screen as it was");
  await page.goto(back);
  await page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
// A screen rubbed in with the eraser is there once the eraser has gone over it: the footer says
// where it came from then, not as the eraser starts (it used to, ~300 ms early).
flow("disk: a screen rubbed in over the first frame is said to be recorded only once the eraser is done", [], async (t, g) => {
  const page = g.page;
  const back = page.url();
  await page.goto(`${new URL(back).origin}/?play=disk&recorded&slow=2000&theme=light`);
  await page.evaluate(() => {
    const log = (window.__erase = []);
    let last = "";
    const look = () => {
      const a = document.getElementById("demo-side");
      if (!a) return;
      const f = a.querySelector("footer [role=status]")?.textContent ?? "";
      const now = { said: /Recorded/.test(f), first: !!a.querySelector("[data-wat-first]"), rubbing: !!a.querySelector("main .wat-leaving [data-wat-first]") };
      const k = JSON.stringify(now);
      if (k !== last) log.push(now), (last = k);
    };
    new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    look();
  });
  await page.waitForFunction(() => window.__erase.some((s) => s.said), null, { timeout: 15000 }).catch(() => {});
  const log = await page.evaluate(() => window.__erase);
  t.ok(log.some((s) => s.rubbing), `the first frame is rubbed out (${JSON.stringify(log)})`);
  t.ok(log.some((s) => s.said), "and then the footer says where the screen came from");
  t.ok(!log.some((s) => s.said && s.first), "never while any of the frame is still there");
  await page.goto(back);
  await page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
flow("disk: once the model has started, the footer says the screen is being written until a piece of it shows", [], async (t, g) => {
  await g.page.evaluate(() => document.documentElement.removeAttribute("data-still"));
  const waited = g.page.locator("footer [data-wat-waited]");
  await waited.waitFor({ timeout: 8000 }).catch(() => {});
  t.ok(/^Writing the screen(, \d+s)?$/.test((await waited.textContent().catch(() => "")) ?? ""), "it says what it is waiting for");
  // seconds only once there are some to count
  const counted = await g.page.waitForFunction(() => /^Writing the screen, \d+s$/.test(document.querySelector("footer [data-wat-waited]")?.textContent ?? ""), null, { timeout: 8000 }).then(() => true, () => false);
  t.ok(counted, "the count names what it is waiting for");
}).query = "&cut=0.5";

/* Data truth: a screen says nothing about the machine before its reads are back, says so when a
   read fails (with Try again, which reads again), and only a fix that changed something says "fixed". */
const READS = [
  // id, its main read, what it shows once the answer is in, what it must never say before that
  ["ports", "ports_list", /4 ?servers running/, ["Nothing running"]],
  ["disk", "disk_junk", /41\.2 GB/, ["Nothing to clean"]],
  ["branches", "git_branches", /branches to tidy/, ["Nothing to tidy"]],
  ["standup", "commits_since", /9 ?commits since/, ["No commits"]],
  ["env", "git_log", /Your last commit includes/, ["Nothing to undo"]],
  ["gif", "media_probe", /demo\.mov ?to GIF/, ["Can't find that file"]],
  ["home", "disk_junk", /41\.2 GB ?of old junk/, ["Nothing running", "Disk is clean", "Branches are tidy", "No commits since yesterday"]],
  ["port", "port_owner", /held by old-landing/, ["is free"]],
];
for (const [id, tool, answer, claims] of READS) {
  flow(`${id}: while ${tool} is still out (slow machine), the screen claims nothing`, [], async (t, g) => {
    // from the top, watching every frame-ish until the answer shows
    await g.page.reload();
    const seen = new Set();
    let answered = false;
    for (const end = Date.now() + 9000; Date.now() < end && !answered; ) {
      const text = ((await g.page.locator("main [data-current]").first().textContent({ timeout: 500 }).catch(() => "")) ?? "").replace(/\s+/g, " ");
      for (const c of claims) if (text.includes(c)) seen.add(c);
      answered = answer.test(text);
      if (!answered) await g.page.waitForTimeout(40);
    }
    t.ok(answered, `the answer shows in the end (${answer})`);
    t.eq([...seen], [], "claims made before the answer was in");
    t.ok((await g.calls(tool)).every((c) => c.ok), `${tool} answered`);
  }).query = "&slow=1500";

  flow(`${id}: ${tool} fails, the screen says so, and Try again reads it again`, [], async (t, g) => {
    await g.settled(tool);
    const failed = g.screen.locator("[data-wat-read-failed]").first();
    t.ok(await failed.waitFor({ timeout: 5000 }).then(() => true, () => false), "a drawn note says the read failed");
    const words = `${tool} failed on the demo machine (simulated).`;
    // (Home's rows are short: the row says it, and keeps the machine's words for the pointer)
    t.ok((await g.sees(words)) || (await failed.getAttribute("title")) === words, "in the machine's own words");
    const text = (await g.text()).replace(/\s+/g, " ");
    for (const c of claims) t.ok(!text.includes(c), `never "${c}"`);
    t.eq((await g.mutations()).length, 0, "nothing on the machine changed");
    // said once: the drawn note says it, so the footer doesn't say it again
    await g.page.waitForTimeout(300);
    const footer = await g.page.locator("footer").innerText();
    t.ok(!/live data/i.test(footer), `the footer doesn't repeat it: ${JSON.stringify(footer)}`);
    await g.screen.getByRole("button", { name: "Try again" }).first().click();
    await g.settled(tool, 2);
    t.ok(await g.page.waitForFunction(([src]) => new RegExp(src).test((document.querySelector("main [data-current]")?.textContent ?? "").replace(/\s+/g, " ")), [answer.source], { timeout: 6000 }).then(() => true, () => false), `the answer shows once it worked (${answer})`);
    t.eq(await g.screen.locator("[data-wat-read-failed]").count(), 0, "the note is gone");
  }).query = `&fail-read=${tool}`;
}
flow("port: port_owner fails, and Stop it and rerun can't be pressed (there is no pid to stop)", [], async (t, g) => {
  await g.settled("port_owner");
  await g.screen.locator("[data-wat-read-failed]").first().waitFor({ timeout: 5000 });
  t.ok(await g.button(/^Stop it and rerun/).first().isDisabled(), "disabled");
}).query = "&fail-tool=port_owner";
flow("home: a row whose read failed says so; the others fill in", [], async (t, g) => {
  await g.settled("disk_junk");
  await g.page.waitForTimeout(300);
  const text = (await g.text()).replace(/\s+/g, " ");
  t.ok(text.includes("Couldn't measure the disk"), "the disk row owns up");
  t.ok(!text.includes("Disk is clean"), "never \"Disk is clean\"");
  for (const s of [/4 ?servers running/, /6 ?merged branches to tidy/, /9 ?commits since yesterday/]) t.ok(s.test(text), `still shows ${s}`);
}).query = "&fail-tool=disk_junk";
flow("home: a program cut off inside a Query's arguments runs it as if they weren't given", [], async (t, g) => {
  const call = await g.settled("git_branches");
  t.ok(call.ok, `git_branches answered (${call.error ?? ""})`);
  t.eq(call.args.mergedOnly ?? null, null, "the half-written argument");
}).query = "&error=cut&cut=0.42"; // (cut inside git_branches' {mergedOnly: …})
flow("ports: a failed Stop is the button's to say; the footer doesn't blame the live data", [], async (t, g) => {
  const row = g.screen.locator("li").filter({ hasText: "old-landing" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  await g.page.waitForTimeout(300);
  const footer = await g.page.locator("footer").innerText();
  t.ok(!/live data/i.test(footer), `footer: ${JSON.stringify(footer)}`);
}).query = "&fail-tool=process_kill";
flow("standup: a button that's done takes no more room than it did", [], async (t, g) => {
  const h = await g.run("Copy standup");
  const before = await h.evaluate((el) => el.getBoundingClientRect().height);
  await g.press(h);
  await g.waitPhase(h, "done");
  t.eq(await h.evaluate((el) => el.getBoundingClientRect().height), before, "height in px");
});

/* The demo page itself: the terminal is what you type into, from the moment it loads. */
flow("port: the demo terminal has the keys on arrival, typing wat opens the panel, and the terminal keeps them", [], async (t, g) => {
  const back = g.page.url();
  await g.page.goto(`${new URL(back).origin}/?recorded`);
  await g.page.waitForTimeout(400);
  t.eq(await g.page.evaluate(() => document.activeElement?.id), "demo-input", "focus is in the terminal");
  await g.page.keyboard.type("wat");
  await g.page.keyboard.press("Enter");
  // and keeps typing, as if still in a terminal: Enter and 1 a moment later
  for (const k of ["Enter", "1", "Enter", " ", "1"]) await g.page.keyboard.press(k, { delay: 20 }).then(() => g.page.waitForTimeout(70));
  t.ok(await g.page.locator(".demo-side main [data-current]").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the panel opens with a screen");
  await g.page.waitForTimeout(800);
  t.eq(await g.page.evaluate(() => document.activeElement?.id), "demo-input", "the terminal keeps the keys once the panel shows");
  t.eq(await g.page.locator(".demo-side [data-phase=confirm], .demo-side [data-phase=running], .demo-side [data-phase=done]").count(), 0, "no button in the panel was pressed");
  // ⌥Space is the app's hotkey: on a panel showing without the keys it hands them over, and keeps it open
  const at = Date.now();
  await g.page.keyboard.press("Alt+Space");
  t.ok(await g.page.waitForFunction(() => !!document.activeElement?.closest("#demo-side"), null, { timeout: 3000 }).then(() => true, () => false), "Alt+Space hands the keys to the panel");
  t.ok(await g.page.locator("#demo-side main [data-current]").first().isVisible(), "and it stays open");
  // keys handed over wait a moment, as a window coming into focus does in the app (an Enter past
  // the hotkey's own run of keys, inside that moment)
  const screenNow = () => g.page.locator("#demo-side main [data-current]").first().getAttribute("data-screen");
  const was = await screenNow();
  await g.page.waitForTimeout(Math.max(0, at + 300 - Date.now()));
  await g.page.keyboard.press("Enter");
  await g.page.waitForTimeout(300);
  t.eq(await screenNow(), was, "an Enter right after the hand-over asks nothing (Home's first row would)");
  t.eq(await g.page.locator(".demo-side [data-phase=confirm], .demo-side [data-phase=running], .demo-side [data-phase=done]").count(), 0, "and presses nothing");
  // back to the gallery page, for the checks every flow ends with
  await g.page.goto(back);
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
flow("port: Alt+Space summons the panel with the keys in it, as the app's hotkey does; again puts it away", [], async (t, g) => {
  const back = g.page.url();
  await g.page.goto(`${new URL(back).origin}/?recorded`);
  await g.page.waitForTimeout(400);
  await g.page.keyboard.press("Alt+Space");
  t.ok(await g.page.locator("#demo-side main [data-current]").first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the panel opens with a screen");
  t.ok(await g.page.waitForFunction(() => document.activeElement?.closest("#demo-side main [data-current]") && document.activeElement.matches("button, a, input, [tabindex]"), null, { timeout: 6000 }).then(() => true, () => false), "focus is on the screen's first control");
  // summoned by a key, the keys are driving: where focus is, and the number keys, show at once
  t.ok(await g.page.locator("#demo-side [data-wat-loop]").first().waitFor({ timeout: 2000 }).then(() => true, () => false), "the drawn focus ring shows, with no other key pressed");
  t.ok((await g.page.locator("#demo-side [data-wat-badge]").count()) > 0, "and the number badges");
  // the keys are the panel's now, but not at once: the gate still waits after it shows
  await g.page.keyboard.press("Enter");
  await g.page.waitForTimeout(300);
  t.eq(await g.page.locator("#demo-side [data-phase=confirm], #demo-side [data-phase=running], #demo-side [data-phase=done]").count(), 0, "an Enter right away presses nothing");
  await g.page.keyboard.press("Alt+Space");
  t.ok(await g.page.waitForFunction(() => document.activeElement?.id === "demo-input", null, { timeout: 3000 }).then(() => true, () => false), "Alt+Space again puts it away, and the terminal has the keys");
  t.ok(await g.page.waitForFunction(() => document.getElementById("demo-side")?.getAttribute("aria-hidden") === "true", null, { timeout: 3000 }).then(() => true, () => false), "the panel is away");
  await g.page.goto(back);
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});

/* A second ask while the first is still being written cuts the first off: it must not wait on the
   back stack as a skeleton (the bug: Back showed "Writing the screen" forever). */
flow("app: an ask cut off by a second one is not kept to go back to; picking chips fast asks only the last", [], async (t, g) => {
  const back = g.page.url();
  // (the model takes 2.5 s to start: plenty of time to pick the second chip while the first is
  // still being written)
  await g.page.goto(`${new URL(back).origin}/?recorded&slow=2500&theme=light`);
  await g.page.waitForTimeout(300);
  const side = g.page.locator("#demo-side");
  const writing = () => side.locator("main [data-current] [data-streaming], main [data-current] [data-wat-first]").count();
  // fast: two chips inside the first one's pause, so only the second asks
  // (in the page: the second is in the sheet, and All, then the pick as soon as it is drawn, must
  // land inside the first one's pause even on a busy machine)
  await g.page.evaluate(() => new Promise((done) => {
    [...document.querySelectorAll(".demo-shelf .demo-chip")].find((b) => b.textContent.startsWith("Disk is full")).click();
    setTimeout(() => {
      document.querySelector(".demo-all").click();
      const pick = () => {
        const b = [...document.querySelectorAll("dialog .demo-chip")].find((x) => x.textContent.includes("Which branches"));
        return b ? (b.click(), done()) : requestAnimationFrame(pick);
      };
      pick();
    }, 80);
  }));
  const settle = () => g.page.waitForFunction(() => {
    const s = document.querySelector("#demo-side main [data-current]");
    return !!s && !s.querySelector("[data-streaming], [data-wat-first]");
  }, null, { timeout: 25_000 }).then(() => true, () => false);
  t.ok(await settle(), "a screen is written");
  // (a command's line starts with its prompt, the folder's name and a $, as in wat's terminal)
  const asked = await g.page.locator(".demo-line.is-cmd", { hasText: /\$ wat/ }).allTextContents();
  t.eq(asked.map((x) => x.replace(/^.*?\$\s*/, "")), ["wat which branches can I delete"], "only the last chip asked");
  t.eq(await side.locator('button[aria-label^="Back ("]').count(), 0, "nothing to go back to yet");
  // slow: the second ask comes while the first is being written (picked in the same frame its
  // words start to come, as a recorded screen takes only a second to write)
  await tryChip(g.page, "Disk is full");
  t.ok(await g.page.evaluate(() => new Promise((done) => {
    const until = performance.now() + 10_000;
    // (the second is in the sheet: All opens it, and it is picked as soon as it is drawn)
    const pick = () => {
      const b = [...document.querySelectorAll("dialog .demo-chip")].find((x) => x.textContent.includes("Which branches"));
      return b ? (b.click(), done(true)) : requestAnimationFrame(pick);
    };
    const tick = () => {
      if (document.querySelector("#demo-side main [data-current] [data-streaming]")) {
        document.querySelector(".demo-all").click();
        return pick();
      }
      if (performance.now() > until) return done(false);
      requestAnimationFrame(tick);
    };
    tick();
  })), "the next screen is being written when the second ask comes");
  t.ok(await settle(), "the last one is written");
  const backBtn = side.locator('button[aria-label^="Back ("]');
  t.eq(await backBtn.count(), 1, "Back is there (to the first finished screen)");
  await backBtn.click();
  await g.page.waitForTimeout(1500);
  t.eq(await writing(), 0, "Back shows a finished screen, not one still being written");
  t.ok(await side.locator("main [data-current]").first().isVisible(), "and it shows");
  t.eq(await side.locator('button[aria-label^="Back ("]').count(), 0, "the cut-off one is not on the stack");
  t.eq(await side.locator("main [data-screen] [data-wat-first]").count(), 0, "nor kept out of sight");
  await g.page.goto(back);
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
