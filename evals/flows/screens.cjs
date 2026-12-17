// The other screens: branches, ports, the media panel, standup, home and the field guide.
const { API, flow, beat, busyKeys } = require("./harness.cjs");

/* BranchCleaner */
const MERGED_API = ["fix/webhook-retry", "feat/rate-limit", "chore/drizzle-bump"];
flow("branches: delete merged branches locally, then on origin, each asked first", [["branches", /^Delete \d+ branch/], ["branches", /^Also delete \d+ merged branch/]], async (t, g) => {
  t.ok((await g.text()).includes("6 branches to tidy"), "6 branches to tidy");
  const api = g.screen.locator('section[aria-label="api"]');
  const b = api.getByRole("button", { name: /^Delete 3 branches/ });
  const h = await b.locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  t.ok(await g.sees("Delete 3 local branches?"), "asks, naming the count");
  t.ok(await g.sees("chore/drizzle-bump in api, on this machine only."), "and lists each branch and the repo");
  t.eq((await g.calls("git_delete_branches")).length, 0, "nothing deleted yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("git_delete_branches");
  t.has(call?.args, { repo: API }, "git_delete_branches repo");
  t.eq([...(call?.args.branches ?? [])].sort(), [...MERGED_API].sort(), "exactly the merged api branches");
  t.ok(!call?.args.remote, "local only");
  await g.waitPhase(h, "done");
  const left = (await g.machine()).branches.filter((x) => x.repo === API).map((x) => x.name);
  t.ok(MERGED_API.every((n) => !left.includes(n)) && left.includes("spike/edge-runtime") && left.includes("main"), `unmerged and current branches stay (${left.join(", ")})`);
  // The remote is a separate, explicit, asked-for step, offered only for branches origin has merged too.
  const r = await g.run(/Also delete 2 merged branches on origin/);
  await g.press(r);
  t.ok(await g.sees("Also delete 2 merged branches on origin?"), "the remote step asks first");
  t.ok(await g.sees("Deletes fix/webhook-retry and feat/rate-limit on GitHub for everyone, not only on this machine."), "it names each branch, where, and that it leaves this machine");
  t.eq((await g.calls("git_delete_branches")).length, 1, "nothing deleted on origin yet");
  await beat(g);
  await g.press(r);
  const remote = await g.settled("git_delete_branches", 2);
  t.has(remote?.args, { repo: API, remote: true }, "remote delete args");
  t.eq([...(remote?.args.branches ?? [])].sort(), ["feat/rate-limit", "fix/webhook-retry"], "only branches that were on origin");
  await g.waitPhase(r, "done");
  await g.page.waitForTimeout(1400);
  t.ok(await g.sees("Local branches tidy; 2 deleted on origin"), "the receipt says what happened here and on origin");
  t.ok(!(await g.sees("Also delete")), "the remote step is gone once done");
});
flow("branches: a branch origin hasn't merged is never offered for deleting on origin", [["branches", /^Delete \d+ branch/]], async (t, g) => {
  // new-app's fix/nav-overflow is merged here, but origin's copy got a fix after it merged.
  const app = g.screen.locator('section[aria-label="new-app"]');
  const h = await app.getByRole("button", { name: /^Delete 2 branches/ }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "done");
  await g.page.waitForTimeout(1400);
  t.ok(!(await app.getByRole("button", { name: /Also delete/ }).isVisible().catch(() => false)), "no step on origin is offered for new-app");
  t.eq((await g.calls("git_delete_branches")).filter((c) => c.args.remote).length, 0, "nothing deleted on origin");
});
flow("branches: origin refuses one branch; the receipt says what it kept and why", [], async (t, g) => {
  const api = g.screen.locator('section[aria-label="api"]');
  const h = await api.getByRole("button", { name: /^Delete 3 branches/ }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "done");
  const r = await g.run(/Also delete 2 merged branches on origin/);
  await g.press(r);
  await beat(g);
  await g.press(r);
  await g.waitPhase(r, "error");
  t.ok(await g.sees("origin's copy isn't merged into main"), "the tool's reason is on the button");
}).query = "&fail-tool=" + encodeURIComponent("git_delete_branches#2") + "&fail-as=result&fail-msg=" + encodeURIComponent("origin's copy isn't merged into main, so wat kept it.");
flow("branches: git refuses an unmerged branch, and the screen says so", [], async (t, g) => {
  const api = g.screen.locator('section[aria-label="api"]');
  for (const n of MERGED_API) await api.getByRole("checkbox", { name: `${n}, merged` }).click();
  await api.getByRole("checkbox", { name: "spike/edge-runtime, not merged" }).click();
  const h = await api.getByRole("button", { name: /^Delete 1 branch/ }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("spike/edge-runtime is not fully merged"), "git's reason is on the screen");
  t.ok((await g.machine()).branches.some((x) => x.name === "spike/edge-runtime"), "the branch is still there");
});
flow("branches: delete fails", [], async (t, g) => {
  const before = (await g.machine()).branches.length;
  const h = await g.screen.locator('section[aria-label="new-app"]').getByRole("button", { name: /^Delete 2 branches/ }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("git_delete_branches failed on the demo machine (simulated)."), "the message is on the screen");
  t.eq((await g.machine()).branches.length, before, "every branch is still there");
  t.ok(!(await g.sees("Also delete")), "no remote step is offered after a failure");
}).query = "&fail-tool=git_delete_branches";

/* PortMap */
flow("ports: Stop asks, then stops exactly that process", [["ports", "Stop"]], async (t, g) => {
  t.ok(await g.sees("servers running"), "the servers are listed");
  const row = g.screen.locator("li").filter({ hasText: "old-landing" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  const ask = row.getByRole("button", { name: /^Stop node\?/ });
  t.ok(await ask.isVisible(), "first click asks to stop node");
  t.ok(((await ask.innerText()) ?? "").includes("pid 48211"), "naming the pid it stops");
  t.ok(await row.getByText("old-landing", { exact: true }).isVisible(), "the project stays readable beside the question");
  t.eq((await g.calls("process_kill")).length, 0, "nothing stopped yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("process_kill");
  t.eq(call?.args, { pid: 48211 }, "process_kill args");
  await g.page.waitForFunction(() => /3 servers running/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  const m = await g.machine();
  t.ok(!m.ports.some((p) => p.pid === 48211) && m.ports.length === 3, "only old-landing stopped");
});
flow("ports: Open opens localhost", [["ports", /^Open localhost:\d+$/]], async (t, g) => {
  await g.screen.getByRole("button", { name: "Open localhost:5173" }).click();
  const c = await g.settled("open_url");
  t.eq(c?.args, { url: "http://localhost:5173" }, "open_url args");
});
flow("ports: Docker's port refuses a kill, and the screen says why", [], async (t, g) => {
  const row = g.screen.locator("li").filter({ hasText: "5432" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("That port belongs to Docker"), "the refusal is on the screen");
  t.ok((await g.machine()).ports.some((p) => p.pid === 1877), "postgres still runs");
  // The refusal reads under the row, full width: the name and Try again stay where they were.
  t.ok(await row.getByText("api", { exact: true }).isVisible(), "the project name is still shown");
  t.ok(await row.getByRole("button", { name: "Try again" }).isVisible(), "Try again is on screen");
  const width = await row.getByText("That port belongs to Docker").evaluate((el) => el.getBoundingClientRect().width);
  t.ok(width > 250, `the refusal has room to read (${Math.round(width)}px wide)`);
});
flow("ports: a stopped server's row says Stopped while it is rubbed out", [], async (t, g) => {
  const row = g.screen.locator("li").filter({ hasText: "old-landing" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  const leaving = await g.page
    .waitForFunction(() => [...document.querySelectorAll("main [data-current] li.wat-row-out")].map((li) => li.textContent).join("|"), null, { timeout: 10_000, polling: 16 })
    .then((v) => v.jsonValue());
  t.ok(/old-landing/.test(leaving) && /Stopped/.test(leaving) && !/Stop(?!ped)/.test(leaving), `the leaving row reads "Stopped" (${leaving})`);
  // the very button that was pressed, not a stand-in drawn for the rubbing out
  t.eq(await h.evaluate((el) => (el.isConnected && el.closest("li")?.classList.contains("wat-row-out") ? el.getAttribute("data-phase") : "replaced")), "done", "the pressed button leaves with its row, still done");
});
flow("ports: the last server stopped says Nothing running", [], async (t, g) => {
  await g.page.evaluate(() => window.__watGallery.machine.ports.splice(1));
  const row = g.screen.locator("li").filter({ hasText: "old-landing" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.page.waitForFunction(() => /Nothing running/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  t.ok(!(await g.sees("0 servers")), "never says 0 servers");
});
flow("ports: kill fails", [], async (t, g) => {
  const row = g.screen.locator("li").filter({ hasText: "old-landing" });
  const h = await row.getByRole("button", { name: "Stop" }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("process_kill failed on the demo machine (simulated)."), "the message is on the screen");
  t.ok((await g.machine()).ports.some((p) => p.pid === 48211), "old-landing still runs");
  t.ok(await g.sees("4 servers running"), "the list is unchanged");
}).query = "&fail-tool=process_kill";

/* MediaPanel */
flow("gif: Make GIF converts with settings that fit 10 MB", [["gif", "Make GIF"]], async (t, g) => {
  const probe = await g.settled("media_probe");
  t.eq(probe?.args, { path: "/Users/sam/Desktop/demo.mov" }, "media_probe args");
  const h = await g.run("Make GIF");
  await g.press(h);
  const c = await g.settled("media_convert", 1, 15_000);
  const a = c?.args ?? {};
  t.has(a, { input: "/Users/sam/Desktop/demo.mov", format: "gif", start: 0, end: 24.4 }, "media_convert args");
  t.ok(a.width >= 160 && a.width <= 1920 && a.fps >= 4 && a.fps <= 30, `width ${a.width}, fps ${a.fps} within the sliders`);
  t.ok(c?.result?.bytes > 0 && c.result.bytes <= 10_000_000, `the GIF fits 10 MB (${c?.result?.bytes} bytes)`);
  await g.waitPhase(h, "done", 15_000);
  t.ok(await g.sees("demo-wat.gif"), "the file it made is named");
});
flow("gif: convert fails", [], async (t, g) => {
  const h = await g.run("Make GIF");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("media_convert failed on the demo machine (simulated)."), "the message is on the screen");
  t.ok(!(await g.sees("demo-wat.gif")), "no file claimed");
}).query = "&fail-tool=media_convert";

/* Standup */
flow("standup: Copy standup copies the text as edited", [["standup", "Copy standup"]], async (t, g) => {
  t.ok(await g.sees("9 commits since yesterday"), "9 commits since yesterday");
  const box = g.screen.getByRole("textbox", { name: "Standup summary" });
  const draft = await box.inputValue();
  t.ok(draft.length > 20, "a draft is written");
  await box.fill(draft + "\nBlocked on nothing.");
  const h = await g.run("Copy standup");
  await g.press(h);
  const c = await g.settled("clipboard_copy");
  t.eq(c?.args, { text: draft + "\nBlocked on nothing." }, "clipboard_copy gets the edited text");
  await g.waitPhase(h, "done");
  t.eq((await g.machine()).clipboard, draft + "\nBlocked on nothing.", "clipboard");
});
flow("standup: copy fails", [], async (t, g) => {
  const h = await g.run("Copy standup");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("clipboard_copy failed on the demo machine (simulated)."), "the message is on the screen");
}).query = "&fail-tool=clipboard_copy";

/* Home and Chooser: their buttons ask wat the next question. */
const HOME = [["what's running", /servers running/], ["what's eating my disk", /of old junk/], ["which branches can I delete", /merged branches to tidy/], ["what did I do yesterday", /commits since yesterday/]];
flow("home: each row opens its screen", HOME.map(([, n]) => ["home", n]), async (t, g) => {
  for (const [, name] of HOME) await g.button(name).click();
  t.eq(await g.asks(), HOME.map(([q]) => q), "asks, in order");
  const text = (await g.text()).replace(/\s+/g, " ");
  for (const s of [/4 ?servers running/, /6 ?merged branches to tidy/, /9 ?commits since yesterday/, /41\.2 GB ?of old junk/]) t.ok(s.test(text), `shows ${s} in ${JSON.stringify(text.slice(0, 160))}`);
});
flow("home: the field guide row opens the field guide (it only reads)", [["home", /^Field guide/]], async (t, g) => {
  t.ok(await g.sees("empty so far"), "an empty guide says so");
  await g.button(/^Field guide/).click();
  t.eq(await g.asks(), ["open my field guide"], "asks for the field guide");
  t.eq(await g.mutations(), [], "nothing changed");
});

/* The field guide: pages, entries and the way back, from the clicks and from the keys. */
flow("guide-cover: a page card opens its page; Esc on a page goes back to the cover; arrows turn pages", [], async (t, g) => {
  const card = g.screen.locator("[data-wat-page=git]").first();
  t.ok(/^git: [1-9]\d* of \d+ commands met$/.test((await card.getAttribute("aria-label")) ?? ""), "the git card says how many are met, of how many");
  await card.click();
  t.ok(await g.screen.locator("[data-wat-guide=git]").waitFor({ timeout: 4000 }).then(() => true, () => false), "the git page shows");
  t.ok(await g.sees("git pull --rebase"), "with what wat ran there");
  await g.page.keyboard.press("ArrowRight");
  t.ok(await g.screen.locator("[data-wat-guide=ports]").waitFor({ timeout: 4000 }).then(() => true, () => false), "→ turns to the next page");
  await g.page.waitForTimeout(500);
  await busyKeys(g.page);
  await g.page.keyboard.press("ArrowLeft");
  t.ok(await g.screen.locator("[data-wat-guide=git]").waitFor({ timeout: 4000 }).then(() => true, () => false), "← turns back, on a busy machine too");
  await g.page.keyboard.press("Escape");
  t.ok(await g.screen.locator("[data-wat-guide=cover]").waitFor({ timeout: 4000 }).then(() => true, () => false), "Esc goes back to the cover");
  t.ok(await g.page.locator("main [data-current]").first().isVisible(), "and the panel stays open");
  t.eq(await g.asks(), [], "no new question was asked");
});
flow("guide-page: an entry unfolds its drawing and notes; ← field guide goes back", [], async (t, g) => {
  const entry = g.screen.locator("[data-wat-act][aria-expanded]").first();
  t.eq(await entry.getAttribute("aria-expanded"), "false", "folded at first");
  await entry.click();
  t.eq(await entry.getAttribute("aria-expanded"), "true", "a click unfolds it");
  t.ok(await g.sees("Undo"), "with what undoes it");
  await g.screen.locator("[data-wat-guide-back]").click();
  t.ok(await g.screen.locator("[data-wat-guide=cover]").waitFor({ timeout: 4000 }).then(() => true, () => false), "← field guide goes to the cover");
  t.eq(await g.mutations(), [], "nothing changed");
});
flow("guide-error: a field guide that isn't readable says so and what it did", [], async (t, g) => {
  t.ok(await g.sees("Couldn't open the field guide"), "it says it couldn't open it");
  t.ok(await g.sees("Set aside as field-guide.bad.json"), "and where the old one went");
  t.ok(await g.sees("Only wat's own notes are affected"), "and that nothing else is");
});

/* The demo page itself: a fix that runs draws a line in the field guide, and g opens it there. */
flow("port: a fix that ran is new in the field guide; g opens the page, Esc the cover", [], async (t, g) => {
  const back = g.page.url();
  await g.page.goto(`${new URL(back).origin}/?recorded`);
  await g.page.waitForTimeout(400);
  await g.page.keyboard.type("wat");
  await g.page.keyboard.press("Enter");
  const side = g.page.locator("#demo-side main [data-current]").first();
  await side.waitFor({ timeout: 8000 });
  const fix = side.getByRole("button", { name: /^Stop it and rerun/ }).first();
  await fix.waitFor({ timeout: 8000 });
  await g.page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 15_000 }).catch(() => {});
  t.eq(await g.page.evaluate(() => localStorage.getItem("wat.field-guide.v1")), null, "no field guide before a fix runs");
  await fix.click();
  await g.page.waitForTimeout(420);
  await side.locator("[data-phase=confirm] button").first().click();
  const line = side.locator("[data-wat-afterfix]");
  t.ok(await line.waitFor({ timeout: 10_000 }).then(() => true, () => false), "the after-fix line shows");
  const said = (await line.innerText().catch(() => "")).replace(/\s+/g, " ");
  t.ok(/New in your field guide: kill <pid>/.test(said), `it says what is new (${said})`);
  const stored = JSON.parse((await g.page.evaluate(() => localStorage.getItem("wat.field-guide.v1"))) ?? "null");
  const e = stored?.entries?.find((x) => x.id === "ports.kill");
  t.has(e, { runs: 1, typed: 0, lastIn: "new-app" }, "stored: one run, in the folder by name");
  t.ok(!JSON.stringify(stored ?? {}).includes("/Users/"), "no full paths are kept");
  await line.locator("[data-wat-guide-page]").focus();
  await g.page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 }).catch(() => {});
  await g.page.keyboard.press("g");
  const pageEl = g.page.locator("#demo-side main [data-current] [data-wat-guide=ports]");
  t.ok(await pageEl.waitFor({ timeout: 8000 }).then(() => true, () => false), "g opens the ports page");
  t.ok(await pageEl.getByText("kill <pid>").first().isVisible().catch(() => false), "with the command on it");
  t.ok(/From your field guide, no model/.test(await g.page.locator("#demo-side footer").innerText().catch(() => "")), "no model was asked");
  await g.page.keyboard.press("Escape");
  const cover = g.page.locator("#demo-side main [data-current] [data-wat-guide=cover]");
  t.ok(await cover.waitFor({ timeout: 4000 }).then(() => true, () => false), "Esc goes back to the cover");
  t.ok(/1 command met/.test(await cover.innerText()), "the cover counts it");
  await g.page.goto(back);
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
});
