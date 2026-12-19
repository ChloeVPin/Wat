// Your turn on the demo page, the git graph, wat if, How wat knows, and a question with several answers.
const { API, flow, beat } = require("./harness.cjs");
const { pressFix } = require("./fixes.cjs");

/* Your turn on the demo page: the offer under a fix, left alone (counted), taken (t), the card the
 * next time, a wrong line typed in the demo terminal, the right one (stamped, counted, nothing run
 * by wat), and a command typed three times that stops being offered. The guide is the page's own
 * (localStorage), as the app's is a file. */
const GUIDE_KEY = "wat.field-guide.v1";
/** The demo page with its terminal beside the panel: `wat` typed, the port fix on screen. */
async function demoWat(g, origin) {
  await g.page.goto(`${origin}/?recorded`);
  await g.page.waitForTimeout(400);
  await g.page.locator("#demo-input").fill("wat");
  await g.page.locator("#demo-input").press("Enter");
  const side = g.page.locator("#demo-side main [data-current]").first();
  await side.waitFor({ timeout: 8000 });
  await side.getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 8000 });
  await g.page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 15_000 }).catch(() => {});
  return side;
}
const stored = async (g) => JSON.parse((await g.page.evaluate((k) => localStorage.getItem(k), GUIDE_KEY)) ?? "null");
async function typeInTerminal(g, line) {
  await g.page.locator("#demo-input").fill(line);
  await g.page.locator("#demo-input").press("Enter");
}
async function runPortFix(side, g) {
  await side.getByRole("button", { name: /^Stop it and rerun/ }).first().click();
  await g.page.waitForTimeout(420);
  await side.locator("[data-phase=confirm] button").first().click();
  return side.locator("[data-wat-afterfix]").waitFor({ timeout: 10_000 }).then(() => true, () => false);
}
/* Your git, drawn: the pull the drawing offers asks first, naming what it does, runs one change,
 * and the drawing is read again (origin's commits in, yours on top). */
flow("graph: Pull, then put your 2 on top", [["graph", "Pull, then put your 2 on top"]], async (t, g) => {
  const API_REPO = "/Users/sam/code/api";
  t.eq((await g.machine())?.repos?.[API_REPO]?.incoming?.length, 3, "origin has 3 commits you don't");
  const reads = (await g.calls("git_graph")).length;
  const h = await g.run("Pull, then put your 2 on top");
  await pressFix(t, g, h, ["Pull the 3 new commits from origin/main and put your 2 on top?"]);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["git_pull_rebase"], "one change: the pull");
  t.has(muts[0]?.args, { repo: API_REPO }, "in api");
  t.eq((await g.machine())?.repos?.[API_REPO]?.incoming?.length, 0, "origin's commits are in");
  t.ok((await g.calls("git_graph")).length > reads, "the drawing is read again after");
  t.ok(/Caught up with origin/.test(await g.text()), "the button says it caught up");
});

/* wat if: wat's version is only copied, never run, and what is copied is what the screen shows. */
flow("whatif-force: Copy wat's version", [["whatif-force", "Copy wat's version"]], async (t, g) => {
  const shown = ((await g.screen.locator("[data-wat-if-safe]").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");
  t.ok(/^Keep those commits on a branch, then push/.test(shown.trim()), `wat's version is offered under its own label (${shown.slice(0, 120)})`);
  const h = await g.run("Copy wat's version");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["clipboard_copy"], "only a copy: nothing is pushed");
  t.eq((await g.calls("git_push")).length, 0, "no push ran");
  const copied = String(muts[0]?.args?.text ?? "");
  t.ok(/git push --force-with-lease/.test(copied), `the lease version is copied (${copied})`);
  t.eq((await g.machine())?.clipboard, copied, "the clipboard holds it");
});

/* How wat knows: every part of a screen says where it came from. On the demo page: w turns it on,
 * a click on who holds the port pins its read (the call, when, every 3 s by itself, what came
 * back, Read again), the title is the model's words, the screen's buttons can't be pressed meanwhile,
 * and Esc puts the receipt away, then the mode. */
flow("knows: w, a read pinned, Read again, the model's words, nothing pressed, Esc twice", [], async (t, g) => {
  const back = g.page.url();
  const origin = new URL(back).origin;
  try {
    await g.page.setViewportSize({ width: 1280, height: 900 });
    const side = await demoWat(g, origin);
    await side.locator("h1").first().click();
    await g.page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 }).catch(() => {});
    await g.page.waitForTimeout(700);
    await g.page.keyboard.press("w");
    const list = side.locator("[data-wat-knows-list]");
    t.ok(await list.waitFor({ timeout: 4000 }).then(() => true, () => false), "w shows How wat knows");
    t.eq(await g.page.locator("#demo-side [data-wat-knows-toggle]").getAttribute("aria-pressed"), "true", "the footer button says it is on");
    t.ok(/owner = port_owner\(port: 3000\)/.test(await list.innerText()), "the list names the screen's read, as the program calls it");
    const pin = async (part) => {
      // the panel scrolls when the window is short: bring the part into view first, as a person would
      await part.scrollIntoViewIfNeeded();
      const b = await part.boundingBox();
      await g.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await g.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      const card = side.locator("[data-wat-knows-card]");
      await card.waitFor({ timeout: 4000 }).catch(() => {});
      return card;
    };
    // who holds the port: its read
    let card = await pin(side.getByText("old-landing", { exact: true }).first());
    let said = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
    t.ok(/owner = port_owner\(port: 3000\)/.test(said), `pinned: the read that found it (${said.slice(0, 160)})`);
    t.ok(/Read on the demo machine (just now|\d+ s ago), in \d+ ms\./.test(said), "when, and how long it took");
    t.ok(/It reads again every 3 s by itself/.test(said), "that it reads again by itself");
    t.ok(/came back: port: 3000, free: false, pid: 48211/.test(said), "what came back");
    t.ok(await side.locator('[data-wat-knows-outline="pinned"]').count(), "the part is outlined in ink");
    const before = await card.locator("[data-wat-receipt-when]").innerText();
    await card.locator("[data-wat-reread]").click();
    t.ok(await g.page.waitForFunction(() => /just now/.test(document.querySelector("#demo-side [data-wat-knows-card] [data-wat-receipt-when]")?.textContent ?? ""), null, { timeout: 4000 }).then(() => true, () => false), `Read again reads it again (was: ${before})`);
    // the title: no read, the model's words (a recording here)
    await g.page.keyboard.press("Escape");
    card = await pin(side.locator("h1").first());
    said = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
    t.ok(/“Port 3000 is taken”/.test(said) && /The model wrote these words once, for this recording\. Nothing was read for them\./.test(said), `the title is the model's words (${said.slice(0, 160)})`);
    // the button's command reads the port's owner: the program's own line says how
    await g.page.keyboard.press("Escape");
    card = await pin(side.getByRole("button", { name: /^Stop it and rerun/ }).first());
    said = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
    t.ok(/command: "kill " \+ owner\.pid \+ " && npm run dev"/.test(said), `the fix's command, as the program works it out (${said.slice(0, 200)})`);
    t.ok(/^“Stop it and rerun \$ kill 48211 && npm run dev”/.test(said), `it quotes the button and its command, not its "how?" (${said.slice(0, 80)})`);
    t.ok(!(await side.locator("[data-phase=confirm]").count()), "a click while wat shows its work presses nothing");
    // keys press nothing on the screen meanwhile
    await g.page.keyboard.press("Escape");
    await g.page.keyboard.press("1");
    await g.page.keyboard.press("Enter");
    await g.page.waitForTimeout(400);
    t.ok(!(await side.locator("[data-phase=confirm]").count()), "1 and Enter press nothing either");
    t.ok(/old-landing/.test(await side.innerText()), "and old-landing still holds the port");
    t.ok(!(await side.locator("[data-wat-knows-card]").count()) && (await list.count()) > 0, "Esc put the receipt away, the mode stays");
    await g.page.keyboard.press("Escape");
    t.ok(await list.waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "the next Esc ends it");
    t.ok(!(await side.locator("[data-wat-knows-layer]").count()), "and the screen can be used again");
    t.eq(await g.page.locator("#demo-side [data-wat-knows-toggle]").getAttribute("aria-pressed"), "false", "the footer button says so");
  } finally {
    await g.page.setViewportSize({ width: 468, height: 880 });
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});

/* A screen that reads again by itself: the port's server stopped in the terminal, not from the
 * card. The drawing finds the port free with no click, the card says so instead of the old problem
 * (wat didn't stop it), and offers only the rerun; that runs it, and the card follows. */
flow("port: stopped outside wat: the card says the port is free and offers only the rerun", [], async (t, g) => {
  const back = g.page.url();
  const origin = new URL(back).origin;
  try {
    await g.page.setViewportSize({ width: 1280, height: 900 });
    const side = await demoWat(g, origin);
    await g.page.waitForTimeout(600);
    await typeInTerminal(g, "kill 48211");
    t.ok(await side.getByText("Port 3000 is free", { exact: true }).waitFor({ timeout: 6000 }).then(() => true, () => false), "the drawing finds the port free, with no click");
    t.ok(await side.locator("[data-wat-freed]").waitFor({ timeout: 6000 }).then(() => true, () => false), "the title moves on from the problem");
    t.eq((await side.locator("h1").first().innerText()).trim(), "Port 3000 is free now", "Port 3000 is free now");
    t.ok(/old-landing stopped, and not from here\./.test(await side.innerText()), "it says who stopped, and that wat didn't");
    const rest = side.locator("[data-wat-freed-rest] button").first();
    t.eq((await rest.innerText().catch(() => "")).replace(/\s+/g, " ").trim(), "Rerun npm run dev", "what is left of the fix: the rerun");
    t.ok(!(await side.getByRole("button", { name: /^Stop it and rerun/ }).isVisible().catch(() => false)), "the stop is put away: there is nothing to stop");
    await rest.click();
    t.ok(await side.getByText(/^Running on :3000/).first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the rerun comes up on the port");
    const now = (await side.innerText()).replace(/\s+/g, " ");
    t.ok(!/Stopped old-landing/.test(now), "and wat doesn't say it stopped old-landing");
  } finally {
    await g.page.setViewportSize({ width: 468, height: 880 });
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  }
});

flow("port: Your turn: offer, left alone, taken; the card; a wrong pid, then the right one typed and stamped", [], async (t, g) => {
  const back = g.page.url();
  const origin = new URL(back).origin;
  await g.page.setViewportSize({ width: 1280, height: 900 });
  await g.page.goto(`${origin}/?recorded`);
  await g.page.evaluate((k) => localStorage.removeItem(k), GUIDE_KEY);

  // 1. wat runs the fix: the offer shows under it.
  let side = await demoWat(g, origin);
  t.ok(await runPortFix(side, g), "the after-fix line shows");
  t.ok(await side.locator("[data-wat-offer]").isVisible().catch(() => false), "with the offer: Next time, type it yourself?");
  // 2. Left alone: leaving the screen counts it once.
  await g.page.reload();
  await g.page.waitForTimeout(300);
  t.eq((await stored(g))?.passed?.["ports.kill"], 1, "an offer left alone is counted once");
  t.eq((await stored(g))?.pledges, [], "and nothing is pledged");

  // 3. Taken with t: the pledge is stored, and leaving now is no pass.
  side = await demoWat(g, origin);
  t.ok(await runPortFix(side, g), "the fix ran again");
  t.ok(/Second time wat ran kill <pid>/.test((await side.locator("[data-wat-afterfix]").innerText()).replace(/\s+/g, " ")), "it counts the second time");
  await side.locator("[data-wat-afterfix] [data-wat-guide-page]").focus();
  await g.page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 }).catch(() => {});
  await g.page.keyboard.press("t");
  t.ok(await side.locator("[data-wat-pledged]").waitFor({ timeout: 4000 }).then(() => true, () => false), "t takes the offer: wat waits for you next time");
  t.eq((await stored(g))?.pledges, ["ports.kill"], "the pledge is stored");
  await g.page.reload();
  await g.page.waitForTimeout(300);
  t.eq((await stored(g))?.passed?.["ports.kill"], 1, "an answered offer is not counted as passed");

  // 4. The next time: the card waits; the fix is drawn plain, its command not shown.
  side = await demoWat(g, origin);
  const card = side.locator("[data-wat-turn]");
  t.ok(await card.waitFor({ timeout: 6000 }).then(() => true, () => false), "the Your turn card waits");
  t.eq(await card.getAttribute("data-wat-turn"), "waiting", "waiting for the person");
  t.ok(!(await side.locator("[data-wat-primary]").count()), "no yellow button while it waits");
  t.ok(!/\$ kill 48211/.test(await side.innerText()), "the command isn't written under the fix");
  t.ok(/which one: its process id/.test(await card.innerText()), "the card is the drawing, with its words");
  // 5. A wrong pid typed in the terminal: the card says so, from what the hook recorded.
  await typeInTerminal(g, "kill 48121");
  t.ok(await side.locator('[data-wat-turn="wrong"]').waitFor({ timeout: 6000 }).then(() => true, () => false), "a wrong pid is heard");
  const said = (await card.innerText()).replace(/\s+/g, " ");
  t.ok(/You ran kill 48121\./.test(said) && /no such process/.test(said) && /Nothing stopped\. The pid on the port is 48211\./.test(said), `it says what happened (${said.slice(0, 240)})`);
  // 6. The right one: stamped, counted, the pledge kept no more, and wat ran nothing.
  await typeInTerminal(g, "kill 48211");
  const stamp = side.locator('[data-wat-afterfix="typed"]');
  t.ok(await stamp.waitFor({ timeout: 6000 }).then(() => true, () => false), "typed: the stamp shows");
  t.ok(/kill <pid>, by hand\./.test((await stamp.innerText()).replace(/\s+/g, " ")), "kill <pid>, by hand.");
  t.ok(/You typed it in your terminal, and it ended with exit 0\./.test(await side.innerText()), "the card is worked, typed by hand");
  const e = (await stored(g))?.entries?.find((x) => x.id === "ports.kill");
  t.has(e, { runs: 2, typed: 1, lastIn: "new-app" }, "stored: typed once, wat's runs as they were");
  t.eq((await stored(g))?.pledges, [], "the pledge is used up");

  // 7. Typed three times: no card, no offer, for good.
  await g.page.evaluate(([k]) => {
    const gd = JSON.parse(localStorage.getItem(k));
    gd.entries.find((x) => x.id === "ports.kill").typed = 3;
    gd.pledges = ["ports.kill"];
    localStorage.setItem(k, JSON.stringify(gd));
  }, [GUIDE_KEY]);
  side = await demoWat(g, origin);
  await g.page.waitForTimeout(800);
  t.ok(!(await side.locator("[data-wat-turn]").count()), "a command typed three times gets no card");
  t.ok(await runPortFix(side, g), "the fix runs as before");
  t.ok(!(await side.locator("[data-wat-offer], [data-wat-pledged]").count()), "and no offer");

  await g.page.evaluate((k) => localStorage.removeItem(k), GUIDE_KEY);
  await g.page.setViewportSize({ width: 468, height: 880 });
  await g.page.goto(back);
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
flow("turn-offer: the offer under a fix: pressing it pledges, pressing again takes it back", [], async (t, g) => {
  const run = await g.run("Pull and replay your 2 commits");
  await g.press(run);
  await beat(g);
  await g.press(run);
  t.ok(await g.screen.locator("[data-wat-offer]").waitFor({ timeout: 10_000 }).then(() => true, () => false), "the offer shows");
  await g.screen.locator("[data-wat-pledge]").click();
  t.ok(await g.screen.locator("[data-wat-pledged]").waitFor({ timeout: 4000 }).then(() => true, () => false), "pledged");
  await g.screen.locator("[data-wat-pledge]").click();
  t.ok(await g.screen.locator("[data-wat-offer]").waitFor({ timeout: 4000 }).then(() => true, () => false), "taken back: the offer again");
});
flow("env: commands wat won't ask you to type get no offer (git reset, git rm --cached, .gitignore)", [], async (t, g) => {
  const run = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(run);
  await g.waitPhase(run, "done");
  await g.page.waitForTimeout(800);
  t.eq(await g.screen.locator("[data-wat-offer], [data-wat-pledge], [data-wat-turn]").count(), 0, "no offer and no card");
});
flow("turn-card: h writes the command in; Esc puts the card away and the fix is the yellow one again", [], async (t, g) => {
  const card = g.screen.locator("[data-wat-turn]");
  await card.waitFor({ timeout: 6000 });
  t.eq(await g.screen.locator("[data-how-blank]").count() > 0, true, "the command's parts are blanks");
  await g.keysLive();
  await g.page.keyboard.press("h");
  t.ok(await g.screen.locator('[data-wat-turn="shown"]').waitFor({ timeout: 4000 }).then(() => true, () => false), "h writes it in");
  t.eq(await g.screen.locator("[data-how-blank]").count(), 0, "no blanks left");
  await g.page.keyboard.press("Escape");
  t.ok(await g.screen.locator('[data-wat-turn="away"]').waitFor({ timeout: 4000 }).then(() => true, () => false), "Esc: not now");
  t.ok(await g.screen.locator("[data-wat-primary]").count() > 0, "the fix is the yellow one again");
  t.eq((await g.mutations()).map((c) => c.tool), [], "nothing ran");
});
flow("turn-missed: a line with a part left out is coached, and nothing runs", [], async (t, g) => {
  t.ok(await g.screen.locator('[data-wat-turn="missed"]').waitFor({ timeout: 6000 }).then(() => true, () => false), "heard as missed");
  const said = (await g.screen.locator("[data-wat-turn-heard]").innerText()).replace(/\s+/g, " ");
  t.ok(/You ran git pull\./.test(said) && /Need to specify how to reconcile divergent branches/.test(said) && /Close\. The missing part is --rebase\./.test(said), `coached (${said})`);
  t.eq((await g.mutations()).map((c) => c.tool), [], "nothing ran");
});
flow("turn-failed: the right command failing for another reason is said so; not counted", [], async (t, g) => {
  t.ok(await g.screen.locator('[data-wat-turn="failed"]').waitFor({ timeout: 6000 }).then(() => true, () => false), "heard as failed");
  t.ok(/That was the right command\. It failed for another reason\./.test(await g.screen.innerText()), "said so");
  t.eq((await g.machine()).repos[API].incoming.length, 3, "git refused: nothing came in");
});
flow("turn-typed: typed by hand: the card moves on as if the fix ran, the stamp; wat ran no change", [], async (t, g) => {
  t.ok(await g.screen.locator('[data-wat-afterfix="typed"]').waitFor({ timeout: 6000 }).then(() => true, () => false), "stamped");
  t.ok(/Caught up with origin/.test(await g.screen.innerText()), "the worked title");
  t.eq((await g.mutations()).map((c) => c.tool), [], "no tool of wat's changed anything");
  const m = await g.machine();
  t.eq(m.repos[API].incoming.length, 0, "the pull the person typed brought the commits in");
  t.eq(m.repos[API].backups.length, 0, "and, typed by hand, no backup ref was made");
});
const CHOICES = [["Disk space", "what's eating my disk"], ["Old branches", "which branches can I delete"], ["Running servers", "what's running"]];
flow("ambiguous: each choice asks its question", CHOICES.map(([l]) => ["ambiguous", new RegExp(`^${l}`)]), async (t, g) => {
  for (const [label] of CHOICES) await g.button(new RegExp(`^${label}`)).click();
  t.eq(await g.asks(), CHOICES.map(([, q]) => q), "asks, in order");
});
