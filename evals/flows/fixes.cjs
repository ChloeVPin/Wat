// FixCard: every fix of every failure, the push that was rejected, tools that refuse, the keys, and
// commit undo.
const { API, flow, beat } = require("./harness.cjs");

/* FixCard: one flow per fix, then the same fix failing. */
const FIXES = [
  // id, button, [tool, args] in order, done title, machine check
  // Stopping a process asks first, naming it: the second press runs the fix.
  ["port", "Stop it and rerun", [["process_kill", { pid: 48211 }], ["command_rerun", { historyId: "h_1765300000000_a1" }]], "Stopped and rerunning", (t, m) => t.ok(!m.ports.some((p) => p.pid === 48211), "old-landing (pid 48211) was stopped"), { asks: ["Stop old-landing?", "node · pid 48211"], up: [3000, /^Stopped old-landing\. .+ has the port now \(pid \d+\)\.$/] }],
  // One port named in a question ("kill whatever is on 5173"): a stop for that port alone.
  ["stop-port", "Stop it", [["process_kill", { pid: 61904 }]], "Stopped", (t, m) => t.ok(!m.ports.some((p) => p.pid === 61904), "docs (pid 61904) was stopped"), { asks: ["Stop docs?", "node · pid 61904"] }],
  // A fix that only types the command back is sent, not done: the problem stays the title until
  // wat sees it work (the port comes up) or fail again (the shell hook records a new exit code).
  ["port", "Use 3001 instead", [["command_rerun", { historyId: "h_1765300000000_a1", env: { PORT: "3001" } }]], "Running on :3001", (t, m) => t.ok(m.ports.some((p) => p.pid === 48211), "old-landing still running"), { sent: "up" }],
  // Opening the page on the port only looks, and a copy only hands the fix over (nothing has run
  // yet): the button says what it did, and the card keeps the problem and its fixes. Only a fix
  // that changed the machine turns the page "fixed".
  ["port", "Open what's on 3000", [["open_url", { url: "http://localhost:3000" }]], "Opened", null, { looks: true }],
  ["node-version", "Copy the nvm commands", [["clipboard_copy", { text: "nvm install 22 && nvm use 22 && npm install" }]], "Copied, paste it in your terminal", (t, m) => t.eq(m.clipboard, "nvm install 22 && nvm use 22 && npm install", "clipboard"), { looks: true }],
  // The fixes that used to be a command to paste now do it, and ask first, naming what they touch.
  // The tool's own words are the news once it worked ("Added dotenv 16.4.7 to api with pnpm.").
  ["missing-module", "Add dotenv and rerun", [["package_add", { cwd: API, names: ["dotenv"] }], ["command_rerun", { historyId: "h_1765301100000_f6" }]], "Added dotenv", (t, m) => t.eq(m.projects[API].deps.dotenv, "^16.4.7", "dotenv is in api's package.json"), { asks: ["Add dotenv to api with pnpm?"], told: "Added dotenv 16.4.7 to api with pnpm." }],
  ["permission", "Make it executable and rerun", [["chmod_exec", { path: `${API}/scripts/deploy.sh` }], ["command_rerun", { historyId: "h_1765301200000_g7" }]], "deploy.sh can run", (t, m) => t.eq(m.modes[`${API}/scripts/deploy.sh`], 0o744, "deploy.sh is u+x now, nothing else"), { asks: ["Make deploy.sh executable for you (u+x) and run it again?"], told: "~/code/api/scripts/deploy.sh can run now (mode 644 → 744)." }],
  ["docker", "Start Docker and rerun", [["docker_start", {}], ["command_rerun", { historyId: "h_1765301400000_i9" }]], "Docker is running", (t, m) => t.eq(m.docker, true, "the Docker daemon is up"), { asks: ["Start Docker Desktop, then run docker compose up -d again?"], told: "Docker is running. Docker Desktop took 3 s to start." }],
  ["other", "Copy: start from the example", [["clipboard_copy", { text: "cp .env.example .env.local" }]], "Copied, paste it in your terminal", null, { looks: true }],
];
/** Press a fix; one that asks first is checked to ask what it says, run nothing, and then confirmed. */
async function pressFix(t, g, h, asks) {
  await g.press(h);
  if (!asks) return;
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = (await h.$eval("button", (b) => b.innerText)).replace(/\s+/g, " ");
  for (const a of asks) t.ok(said.includes(a), `it asks "${a}" (${said})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
}
for (const [id, label, steps, done, machine, opts = {}] of FIXES) {
  flow(`${id}: ${label}`, [[id, label]], async (t, g) => {
    // the failure's drawing (FixCard's scene), by what it says it shows
    const scene = () => g.screen.locator("svg.wat-scene").first().getAttribute("aria-label", { timeout: 1000 }).catch(() => null);
    const drawn = await scene();
    const h = await g.run(label);
    await pressFix(t, g, h, opts.asks);
    await g.waitPhase(h, "done");
    const muts = await g.mutations();
    t.eq(muts.map((c) => c.tool), steps.map((s) => s[0]), "mutations, in order");
    steps.forEach(([tool, args], i) => muts[i] && t.has(muts[i].args, args, `${tool} args`));
    t.ok(muts.every((c) => c.ok), `every step worked: ${muts.filter((c) => !c.ok).map((c) => c.error).join("; ")}`);
    const others = FIXES.filter((f) => f[0] === id && f[1] !== label).map((f) => f[1]);
    const tone = () => g.screen.locator("article").first().getAttribute("data-tone");
    const exit = () => g.page.locator("header [data-wat-exit]").first().getAttribute("data-wat-exit");
    if (opts.sent) {
      // Sent: the problem is still the title, the exit code still red, every fix still offered,
      // and the card says only what it did.
      t.eq(await tone(), "bad", "sent is not fixed: the problem is still the title");
      t.eq(await exit(), "", "the exit code is still red");
      t.ok(await g.sees("Typed into your terminal"), "the card says it typed the command");
      for (const o of others) t.ok(await g.button(o).isVisible().catch(() => false), `"${o}" is still offered`);
      if (opts.sent === "up") {
        await g.screen.locator('[data-wat-running="3001"]').waitFor({ timeout: 8000 }).catch(() => {});
        t.ok(await g.screen.getByRole("heading", { name: done }).isVisible().catch(() => false), `once a read finds it listening the title is "${done}"`);
        t.eq(await tone(), "ok", "and the page turns ok");
        await g.page.waitForFunction(() => document.querySelector("header [data-wat-exit]")?.getAttribute("data-wat-exit") === "fixed", null, { timeout: 3000 }).catch(() => {});
        t.eq(await exit(), "fixed", "the exit code is struck out only now");
      } else {
        // The demo machine's rerun fails the same way: the card says so, with the line, and offers to ask again.
        await g.screen.locator('[data-wat-rerun="failed"]').waitFor({ timeout: 6000 }).catch(() => {});
        t.ok(await g.screen.getByRole("heading", { name: "Still failing" }).isVisible().catch(() => false), "the title says it is still failing");
        t.ok(await g.sees(done), `with the line that says how (${done})`);
        t.eq(await tone(), "bad", "the page is not ok");
        t.eq(await exit(), "", "the exit code is still red");
        t.eq(await scene(), drawn, "the drawing still shows the problem");
        t.ok(await g.button(label).isVisible().catch(() => false), `"${label}" can be pressed again`);
        await g.button("Ask wat about this one").click();
        await g.page.waitForTimeout(200);
        t.eq(await g.asks(), [""], "Ask wat about this one asks a bare wat");
      }
    } else if (opts.looks) {
      t.ok(await g.button(done).first().isVisible(), `the button says "${done}"`);
      // give a "fixed" a chance to (wrongly) play before checking it didn't
      await g.page.waitForTimeout(500);
      t.eq(await g.screen.locator("article").first().getAttribute("data-tone"), "bad", "the problem is still the title");
      t.eq(await scene(), drawn, "the drawing still shows the problem");
      for (const o of others) t.ok(await g.button(o).isVisible().catch(() => false), `"${o}" is still offered`);
    } else {
      t.ok(await g.screen.getByRole("status").filter({ hasText: done }).first().isVisible(), `the screen says "${done}"`);
      if (opts.told) t.ok(await g.sees(opts.told), `and what the tool did, in its own words: "${opts.told}"`);
      t.eq(await g.screen.locator("article").first().getAttribute("data-tone"), "ok", "the page turns ok");
      if (opts.up) {
        // Once the rerun is seen listening, the title is what is true now, and what the fix did is the lede.
        const [port, lede] = opts.up;
        await g.screen.locator(`[data-wat-running="${port}"]`).waitFor({ timeout: 8000 }).catch(() => {});
        t.ok(await g.screen.getByRole("heading", { name: `Running on :${port}` }).isVisible().catch(() => false), `then the title is "Running on :${port}"`);
        t.ok(!(await g.screen.getByRole("heading", { name: done }).isVisible().catch(() => false)), `and no longer "${done}"`);
        const said = (await g.screen.locator(`[data-wat-running="${port}"] [role=status]`).first().innerText().catch(() => "")).replace(/\s+/g, " ").trim();
        t.ok(lede.test(said), `with what the fix did in the lede (${said})`);
      }
      // The fixes that weren't used are put away.
      for (const o of others) t.ok(!(await g.button(o).isVisible().catch(() => false)), `"${o}" is put away`);
    }
    if (machine) machine(t, await g.machine());
  });
  // The same fix failing at its first mutation: the button says so in the tool's own words, the
  // rest of the chain doesn't run, the problem is still the title, the machine is as it was.
  const [tool] = steps[0];
  flow(`${id}: ${label}, ${tool} fails`, [], async (t, g) => {
    const before = await g.machine();
    const h = await g.run(label);
    await pressFix(t, g, h, opts.asks);
    await g.waitPhase(h, "error");
    const muts = await g.mutations();
    t.eq(muts.map((c) => c.tool), [tool], "the chain stops at the failure");
    t.ok(await g.sees(`${tool} failed on the demo machine (simulated).`), "the tool's message is on the screen");
    t.ok(await g.button("Try again").first().isVisible(), "the button offers Try again");
    t.eq(await g.screen.locator("article").first().getAttribute("data-tone"), "bad", "the page still says something is wrong");
    const after = await g.machine();
    t.eq(after.ports, before.ports, "ports untouched");
    t.eq(after.clipboard, before.clipboard, "clipboard untouched");
  }).query = `&fail-tool=${tool}`;
}

/* Push rejected: catch up first (its own question), and only then is the push offered (its own question too: it leaves the machine). */
flow("push-rejected: pull first; only then is the push offered, asking how many commits go where", [["push-rejected", "Pull and replay your 2 commits"]], async (t, g) => {
  const scene = await g.screen.locator("svg.wat-scene").first().getAttribute("aria-label").catch(() => null);
  t.ok(!(await g.button(/^Push your/).isVisible().catch(() => false)), "the push isn't offered before the pull");
  const h = await g.run("Pull and replay your 2 commits");
  await pressFix(t, g, h, ["Pull the new commits from origin/main and replay your 2 on top? wat keeps a backup first."]);
  await g.waitPhase(h, "done");
  t.has((await g.settled("git_pull_rebase"))?.args, { repo: API }, "git_pull_rebase args");
  await g.screen.getByRole("heading", { name: "Caught up with origin" }).waitFor({ timeout: 4000 }).catch(() => {});
  t.ok(await g.screen.getByRole("heading", { name: "Caught up with origin" }).isVisible().catch(() => false), "the title says it caught up");
  t.ok(await g.sees("Pulled 3 new commits from origin/main and replayed your 2 on top. The old state is kept at refs/wat/backup/"), "in the tool's own words, with the backup");
  let m = await g.machine();
  t.eq(m.repos[API].incoming.length, 0, "origin's 3 commits are in");
  t.eq(m.repos[API].commits.filter((c) => !c.pushed).length, 2, "yours are still 2, not pushed");
  t.ok(scene !== null, "the push picture was drawn");
  // Now the push, asked on its own.
  const p = await g.run("Push your 2 commits");
  await g.press(p);
  t.eq(await g.phase(p), "confirm", "the push asks first");
  const said = (await p.$eval("button", (b) => b.innerText)).replace(/\s+/g, " ");
  t.ok(said.includes("Push 2 commits to origin/main? They leave this machine."), `it says how many go where (${said})`);
  t.eq((await g.calls("git_push")).length, 0, "nothing pushed yet");
  await beat(g);
  g.confirmed++;
  await (await p.$("button")).click();
  await g.waitPhase(p, "done").catch(() => {});
  t.has((await g.settled("git_push"))?.args, { repo: API, commits: 2 }, "git_push args");
  await g.screen.getByRole("heading", { name: "Pushed" }).waitFor({ timeout: 4000 }).catch(() => {});
  t.ok(await g.sees("Pushed 2 commits to origin/main."), "the card says what went where");
  m = await g.machine();
  t.eq(m.repos[API].commits.filter((c) => !c.pushed).length, 0, "both commits are on origin");
});
flow("push-rejected: the pull fails; nothing is pushed or offered to push", [], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Pull and replay your 2 commits");
  await pressFix(t, g, h, ["Pull the new commits"]);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("Your commits and the new ones on origin/main change the same lines, so wat stopped the rebase"), "the tool's words are on the button");
  t.ok(!(await g.button(/^Push your/).isVisible().catch(() => false)), "no push is offered");
  t.eq((await g.calls("git_push")).length, 0, "nothing pushed");
  t.eq((await g.machine()).repos[API], before.repos[API], "the repo is as it was");
}).query = "&fail-tool=git_pull_rebase&fail-as=result&fail-msg=" + encodeURIComponent("Your commits and the new ones on origin/main change the same lines, so wat stopped the rebase and put everything back as it was. Nothing changed; to merge them by hand: git pull --rebase");
flow("push-rejected: the push is refused after the pull; the pull stays done and the push says why", [], async (t, g) => {
  const h = await g.run("Pull and replay your 2 commits");
  await pressFix(t, g, h, ["Pull the new commits"]);
  await g.waitPhase(h, "done");
  const p = await g.run("Push your 2 commits");
  await g.press(p);
  await beat(g);
  g.confirmed++;
  await (await p.$("button")).click();
  await g.waitPhase(p, "error");
  t.ok(await g.sees("There are 3 commits to push now, not 2. Nothing was pushed."), "the refusal is on the push button");
  t.ok(await g.screen.getByRole("heading", { name: "Caught up with origin" }).isVisible().catch(() => false), "the pull is still done");
  t.eq((await g.machine()).repos[API].commits.filter((c) => !c.pushed).length, 2, "nothing was pushed");
}).query = "&fail-tool=git_push&fail-as=result&fail-msg=" + encodeURIComponent("There are 3 commits to push now, not 2. Nothing was pushed.");

/* Refusals: the tool says no in its own words, nothing after it runs, the problem stays the title. */
for (const [id, label, tool, msg] of [
  ["missing-module", "Add dotenv and rerun", "package_add", "dotenv is already in api's package.json. Run pnpm install instead."],
  ["permission", "Make it executable and rerun", "chmod_exec", "~/code/api/scripts/deploy.sh is a symlink, so wat won't change it."],
  ["docker", "Start Docker and rerun", "docker_start", "Starting Docker needs your password, and wat never asks for it. Run: sudo systemctl start docker"],
]) {
  flow(`${id}: ${tool} refuses; it says why and nothing else runs`, [], async (t, g) => {
    const before = await g.machine();
    const h = await g.run(label);
    await pressFix(t, g, h, [""]);
    await g.waitPhase(h, "error");
    t.ok(await g.sees(msg), "the refusal is on the screen in the tool's words");
    t.eq((await g.mutations()).map((c) => c.tool), [tool], "the rerun never ran");
    t.eq(await g.screen.locator("article").first().getAttribute("data-tone"), "bad", "the problem is still the title");
    const after = await g.machine();
    t.eq([after.projects, after.modes, after.docker], [before.projects, before.modes, before.docker], "the machine is as it was");
  }).query = `&fail-tool=${tool}&fail-as=result&fail-msg=${encodeURIComponent(msg)}`;
}

// After a rerun, where the app runs now: what wat did (typed it) until a read of the port finds it
// listening, then "Running on :3001" and a real open_url to it.
flow("port: after Use 3001 instead, the panel says where the app runs, once a read says so, and Open opens it", [], async (t, g) => {
  const h = await g.run("Use 3001 instead");
  await g.press(h);
  await g.waitPhase(h, "done");
  const line = g.screen.locator("[data-wat-running], p:has-text('Watching :3001')").first();
  const before = ((await line.textContent({ timeout: 2000 }).catch(() => "")) ?? "").replace(/\s+/g, " ");
  const listening = (await g.machine()).ports.some((p) => p.port === 3001);
  t.ok(/Typed into your terminal\. Watching :3001/.test(before) && !listening, `before anything listens on 3001 it says only what it did (${before})`);
  const running = g.screen.locator('[data-wat-running="3001"]');
  await running.waitFor({ timeout: 8000 }).catch(() => {});
  const said = ((await running.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ");
  const owner = (await g.machine()).ports.find((p) => p.port === 3001);
  t.ok(owner && said.includes("Running on :3001") && said.includes(`new-app has the port now (pid ${owner.pid})`), `then where it runs, as the read found it (${said})`);
  t.ok((await g.calls("port_owner")).some((c) => c.args?.port === 3001), "found by reading port 3001");
  await g.button("Open localhost:3001").click();
  await g.page.waitForTimeout(300);
  const opened = (await g.mutations()).filter((c) => c.tool === "open_url");
  t.eq(opened.map((c) => c.args), [{ url: "http://localhost:3001" }], "Open opens it, with a real open_url");
  t.eq((await g.mutations()).map((c) => c.tool), ["command_rerun", "open_url"], "and nothing else ran");
});

// Once a fix that changed the machine worked, the header's red exit code is history: struck, grey.
// A look (open, copy) leaves it red: nothing is fixed yet.
flow("port: once fixed, the header's exit 1 is struck out; a look leaves it red", [], async (t, g) => {
  const exit = g.page.locator("header [data-wat-exit]").first();
  t.eq(await exit.getAttribute("data-wat-exit"), "", "red before anything ran");
  const look = await g.run("Open what's on 3000");
  await g.press(look);
  await g.waitPhase(look, "done");
  await g.page.waitForTimeout(400);
  t.eq(await exit.getAttribute("data-wat-exit"), "", "still red after only looking");
  const h = await g.run("Stop it and rerun");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the stop asks first");
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "done");
  await g.page.waitForFunction(() => document.querySelector("header [data-wat-exit]")?.getAttribute("data-wat-exit") === "fixed", null, { timeout: 5000 }).catch(() => {});
  t.eq(await exit.getAttribute("data-wat-exit"), "fixed", "struck out once fixed");
  t.ok(/exit 1.*fixed since/s.test(await exit.textContent()), "and a screen reader hears that it was fixed since");
});

// A failure reported as {ok: false, message} (how the real tools answer) reads the same.
flow("port: Use 3001 instead, command_rerun answers ok:false", [], async (t, g) => {
  const h = await g.run("Use 3001 instead");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("Rerun refused: no terminal to type into."), "its message is on the screen");
  t.ok(!(await g.sees("Rerunning on 3001")), "never claims it worked");
}).query = "&fail-tool=command_rerun&fail-as=result&fail-msg=" + encodeURIComponent("Rerun refused: no terminal to type into.");

flow("port: the hero fix asks first, naming the process it stops; Cancel stops nothing", [], async (t, g) => {
  t.ok(await g.sees("Port 3000 is held by old-landing, pid 48211"), "the process is named beside the button");
  const h = await g.run("Stop it and rerun");
  await g.press(h);
  const ask = g.screen.getByRole("button", { name: /^Stop old-landing\?/ });
  t.ok(await ask.isVisible(), "the button now asks to stop old-landing");
  t.ok(((await ask.innerText()) ?? "").includes("node · pid 48211"), "and names the program and pid underneath");
  // a double click doesn't sail through the question
  await (await h.$("button")).click();
  t.eq(await g.phase(h), "confirm", "a second click straight away still asks");
  await g.screen.getByRole("button", { name: "Cancel" }).click();
  t.eq(await g.phase(h), "idle", "Cancel takes the question back");
  t.ok(await g.button("Stop it and rerun").isVisible(), "the label is back");
  t.eq((await g.mutations()).length, 0, "nothing ran");
  t.ok((await g.machine()).ports.some((p) => p.pid === 48211), "old-landing still runs");
});

flow("node-version: Enter presses the primary fix (a copy needs no second press)", [], async (t, g) => {
  await g.key("Enter");
  const c = await g.settled("clipboard_copy");
  t.has(c?.args, { text: "nvm install 22 && nvm use 22 && npm install" }, "clipboard_copy args");
});

/* Keys meant for the terminal never act: Enter, Space and 1-9 wait until the panel has been up a
 * moment and typing has stopped; a key that would change something arms first. */
flow("port: a burst typed on from the terminal as the panel appears presses nothing and stops nothing", [], async (t, g) => {
  const { page } = g;
  // The user hit ⏎ on `wat` and kept typing: Enter and digits among the letters, 70 ms apart,
  // from before the screen was drawn until well after it is.
  let typing = true;
  let drawn = false;
  const sent = [];
  const keys = [..."git st", "Enter", "1", ..."ls", "Enter", " ", "1", "2", "Enter"];
  const burst = (async () => {
    for (let i = 0; typing; i++) {
      const k = keys[i % keys.length];
      if ((await page.keyboard.press(k).then(() => true, () => false)) && drawn) sent.push(k);
      await new Promise((r) => setTimeout(r, 70));
    }
  })();
  await page.reload();
  await g.button("Stop it and rerun").first().waitFor({ timeout: 8000 });
  drawn = true;
  await page.waitForTimeout(1500);
  typing = false;
  await burst;
  const count = (k) => sent.filter((x) => x === k).length;
  t.ok(count("Enter") >= 2 && count("1") >= 2, `with the fix on screen, Enter ${count("Enter")}x and 1 ${count("1")}x were typed at the panel (${sent.length} keys)`);
  t.eq(await g.screen.locator("[data-phase=confirm]").count(), 0, "no button is even asking");
  t.eq((await g.mutations()).map((c) => c.tool), [], "nothing ran");
  t.ok((await g.machine()).ports.some((p) => p.pid === 48211), "old-landing still runs");
  // Typing stops; a deliberate Enter now asks (it would stop a process), and only a second one stops it.
  const h = await g.run("Stop it and rerun");
  await g.key("Enter");
  t.eq(await g.phase(h), "confirm", "a deliberate Enter arms the fix");
  t.ok(await g.screen.getByRole("button", { name: /^Stop old-landing\?/ }).isVisible(), "naming what it stops");
  t.eq((await g.mutations()).length, 0, "and runs nothing");
  await beat(g);
  g.confirmed++;
  await g.key("Enter");
  const kill = await g.settled("process_kill");
  t.eq(kill?.args, { pid: 48211 }, "the second Enter stops old-landing");
});

flow("port: from the keys, a fix that changes something arms first (press again); a second press runs it", [], async (t, g) => {
  const h = await g.run("Use 3001 instead");
  await g.key("2");
  t.eq(await g.phase(h), "confirm", "2 arms Use 3001 instead");
  const said = await h.$eval("button", (b) => b.innerText);
  t.ok(/^Use 3001 instead/.test(said) && said.includes("press again"), `keeping its label, it says press again (${said.replace(/\s+/g, " ")})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.key("2");
  const c = await g.settled("command_rerun");
  t.has(c?.args, { env: { PORT: "3001" } }, "the second press reruns on 3001");
});

flow("port: a letter typed at the panel by mistake holds Enter back for a second", [], async (t, g) => {
  const { page } = g;
  await g.keysLive();
  await page.keyboard.press("l");
  await page.waitForTimeout(300);
  await page.keyboard.press("s");
  await page.waitForTimeout(300);
  t.eq(await page.locator("[data-wat-keys]").getAttribute("data-wat-keys"), "wait", "the panel holds keys back");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  t.eq(await g.screen.locator("[data-phase=confirm]").count(), 0, "Enter pressed nothing");
  await g.key("Enter");
  t.eq(await g.screen.locator("[data-phase=confirm]").count(), 1, "a second later, Enter arms the fix");
  t.eq((await g.mutations()).length, 0, "nothing ran");
});

flow("port: moving and the ? sheet are live at once, and the sheet says the key rule in a line", [], async (t, g) => {
  // straight after the screen appears: ? isn't held back
  await g.page.keyboard.press("?");
  const rule = g.page.locator("[data-wat-key-rule]");
  t.ok(await rule.waitFor({ timeout: 3000 }).then(() => true, () => false), "? opens the keys sheet");
  t.ok(/stopped typing/.test(await rule.innerText().catch(() => "")) && /two presses/.test(await rule.innerText().catch(() => "")), "it says keys wait for typing to stop, and anything but a copy takes two presses");
  await g.page.keyboard.press("Escape");
  t.ok(await rule.waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false), "Esc closes it");
  // The sheet coming and going is not a new screen: keys that were live stay live throughout.
  await g.keysLive();
  await g.page.evaluate(() => {
    const el = document.querySelector("[data-wat-keys]");
    window.__keysWaited = 0;
    new MutationObserver(() => el.getAttribute("data-wat-keys") === "wait" && window.__keysWaited++).observe(el, { attributes: true, attributeFilter: ["data-wat-keys"] });
  });
  await g.page.keyboard.press("?");
  await rule.waitFor({ timeout: 3000 }).catch(() => {});
  await g.page.waitForTimeout(100);
  await g.page.keyboard.press("Escape");
  await rule.waitFor({ state: "hidden", timeout: 3000 }).catch(() => {});
  await g.page.waitForTimeout(500);
  t.eq(await g.page.evaluate(() => window.__keysWaited), 0, "opening and closing the sheet never holds keys back");
});

/* CommitUndo */
flow("env: Undo commit, keep changes, ignore .env", [["env", "Undo commit, keep changes, ignore .env"]], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["git_undo_commit", "git_untrack", "gitignore_add"], "mutations, in order");
  t.has(muts[0]?.args, { repo: API, mode: "soft" }, "git_undo_commit args");
  t.has(muts[1]?.args, { repo: API, path: ".env" }, "git_untrack args");
  t.has(muts[2]?.args, { repo: API, pattern: ".env" }, "gitignore_add args");
  t.ok((await g.calls("git_log")).length >= 2, "the log is read again after");
  const m = (await g.machine()).repos[API];
  t.ok(m.commits[0].subject !== "ship it", "ship it is no longer the last commit");
  t.ok(m.ignore.includes(".env"), ".env is ignored");
  t.ok(!m.staged.includes(".env"), ".env is no longer staged");
  t.ok(m.backups.length === 0 || m.backups.every((b) => b.ref.startsWith("refs/wat/backup/")), "any backup is a wat ref");
  t.ok(await g.sees("Undone, .env ignored"), "the screen says it is undone");
  // Every sentence is true for what ran: .env was untracked, so it is not "still staged".
  // (once the log read after the undo is back)
  await g.screen.getByText("The rest is still staged.", { exact: false }).first().waitFor({ timeout: 5000 }).catch(() => {});
  t.ok(await g.sees(".env stays on disk, untracked and ignored. The rest is still staged."), "the lede says where .env is and where the rest is");
  t.ok(!(await g.sees("Every change is still here, staged.")), "never says every change is staged");
});
flow("env: Undo and unstage everything", [["env", "Undo and unstage everything"]], async (t, g) => {
  const h = await g.run("Undo and unstage everything");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["git_undo_commit"], "mutations");
  t.has(muts[0]?.args, { repo: API, mode: "mixed" }, "git_undo_commit args");
  const m = (await g.machine()).repos[API];
  t.ok(m.unstaged.includes(".env") && m.commits[0].subject !== "ship it", "the commit's files are back in the working tree");
});
flow("env: undo fails at the first step", [], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.eq((await g.mutations()).map((c) => c.tool), ["git_undo_commit"], "nothing after the failed step runs");
  t.ok(await g.sees("git_undo_commit failed on the demo machine (simulated)."), "the message is on the screen");
  t.eq((await g.machine()).repos[API].commits[0].subject, "ship it", "the commit is still there");
  t.ok(!(await g.sees("Undone, .env ignored")), "never claims it worked");
}).query = "&fail-tool=git_undo_commit";
flow("env: undo fails half way (untrack)", [], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.eq((await g.mutations()).map((c) => c.tool), ["git_undo_commit", "git_untrack"], "gitignore_add never runs after the failure");
  t.ok(await g.sees("git_untrack failed on the demo machine (simulated)."), "the failing step's message is on the screen");
  t.ok(!(await g.sees("Undone, .env ignored")), "never claims it worked");
  // The undo worked before untrack failed: running the chain again would undo a second commit.
  const subject = (await g.machine()).repos[API].commits[0]?.subject;
  const stuck = g.button(/^Stopped part way/).first();
  t.ok(await stuck.isVisible(), "it says it stopped part way, and offers no Try again");
  const undone = g.page.getByText("The commit is undone, but a later step failed", { exact: false }).first();
  t.ok(await undone.waitFor({ timeout: 4000 }).then(() => true, () => false), "once the log is read again, the screen says the commit is already undone");
  t.ok(!(await g.button(/Undo and unstage everything/).count()), "no other undo is offered (it would undo the commit before)");
  await stuck.click({ force: true, timeout: 2000 }).catch(() => {}); // (aria-disabled: force the press)
  await g.page.waitForTimeout(500);
  t.eq((await g.mutations()).map((c) => c.tool), ["git_undo_commit", "git_untrack"], "pressing it runs nothing again");
  t.eq((await g.machine()).repos[API].commits[0]?.subject, subject, "no second commit is undone");
  // What's left is offered on its own, and runs only what's left (here it fails again: untrack still fails).
  const rest = await g.run(/^Untrack \.env and ignore/);
  await g.press(rest);
  await g.waitPhase(rest, "error");
  t.eq((await g.mutations()).map((c) => c.tool), ["git_undo_commit", "git_untrack", "git_untrack"], "finishing runs untrack again, never the undo");
  t.ok(await g.button("Try again").first().isVisible(), "and, having changed nothing, offers Try again");
  t.eq((await g.machine()).repos[API].commits[0]?.subject, subject, "still no second commit undone");
}).query = "&fail-tool=git_untrack";
flow("env: an undo that stopped part way finishes with only what's left: Untrack .env and ignore it", [], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.button(/^Stopped part way/).first().isVisible(), "it stopped part way");
  const offered = g.screen.locator("[data-wat-rest] [data-wat-act]").first();
  t.eq(((await offered.innerText().catch(() => "")) ?? "").split("\n")[0], "Untrack .env and ignore it", "what's left, named for what it does");
  t.eq(await offered.getAttribute("title"), "git rm --cached .env && echo .env >> .gitignore", "its command is only what's left of the option's");
  t.ok(await g.sees("The first step ran, so this button does only what's left."), "it says why only that is offered");
  t.eq(await g.page.evaluate(() => document.activeElement?.closest("[data-wat-rest]") != null), true, "focus moves to it");
  const rest = await g.run(/^Untrack \.env and ignore it/);
  await g.press(rest);
  // (not destructive: a click runs it; the screen takes it from there)
  await g.page.waitForFunction(() => /Undone, \.env ignored/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
  const muts = await g.mutations();
  t.eq(muts.map((c) => [c.tool, c.ok]), [["git_undo_commit", true], ["git_untrack", false], ["git_untrack", true], ["gitignore_add", true]], "the undo ran once; untrack, then ignore, ran to finish it");
  t.has(muts[2]?.args, { repo: API, path: ".env" }, "git_untrack args");
  t.has(muts[3]?.args, { repo: API, pattern: ".env" }, "gitignore_add args");
  const m = (await g.machine()).repos[API];
  t.eq(m.commits[0]?.subject, "Add rate limiter to public routes", "exactly one commit undone");
  t.ok(m.ignore.includes(".env") && !m.staged.includes(".env"), ".env is ignored and no longer staged");
  t.ok(await g.sees("Undone, .env ignored"), "the screen says the undo is done");
  await g.screen.getByText("The rest is still staged.", { exact: false }).first().waitFor({ timeout: 5000 }).catch(() => {});
  t.ok(await g.sees(".env stays on disk, untracked and ignored. The rest is still staged."), "and where .env and the rest are");
  t.eq(await g.screen.locator("article").first().getAttribute("data-tone"), "ok", "the page turns ok");
}).query = "&fail-first=git_untrack";

/* A screen reader presses a button with no key the page sees and no pointer: that is a click.
   Keys (1-9, Enter on a focused button) still only arm. */
flow("port: a screen reader's press is a click (Use 3001 runs at once); the stop still asks first", [], async (t, g) => {
  await g.keysLive();
  // (an activation with no key and no pointer: what VoiceOver, NVDA's browse mode or TalkBack send)
  const ax = (h) => h.$eval("button", (b) => b.click());
  const kill = await g.run("Stop it and rerun");
  await ax(kill);
  t.eq(await g.phase(kill), "confirm", "a destructive fix still asks first, naming the process");
  t.ok(await g.screen.getByRole("button", { name: /^Stop old-landing\?/ }).isVisible(), "Stop old-landing?");
  t.eq((await g.calls("process_kill")).length, 0, "nothing stopped yet");
  await g.screen.getByRole("button", { name: "Cancel" }).click();
  const use = await g.run("Use 3001 instead");
  await ax(use);
  const c = await g.settled("command_rerun");
  t.has(c?.args, { env: { PORT: "3001" } }, "Use 3001 instead ran on the first press, like a click");
  await g.waitPhase(use, "done");
  t.eq((await g.calls("process_kill")).length, 0, "and nothing was stopped");
});
flow("port: Enter on a focused fix arms it (press again); the second Enter runs it", [], async (t, g) => {
  const h = await g.run("Use 3001 instead");
  await g.button("Use 3001 instead").first().focus();
  await g.key("Enter");
  t.eq(await g.phase(h), "confirm", "Enter arms Use 3001 instead");
  t.ok((await h.$eval("button", (b) => b.innerText)).includes("press again"), "it says press again");
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.key("Enter");
  const c = await g.settled("command_rerun");
  t.has(c?.args, { env: { PORT: "3001" } }, "the second Enter reruns on 3001");
});

/* FixCard: a stop-then-rerun that stopped after the stop offers only the rerun. */
flow("port: Stop it and rerun fails after the stop; Rerun npm run dev runs only the rerun", [], async (t, g) => {
  const h = await g.run("Stop it and rerun");
  await pressFix(t, g, h, ["Stop old-landing?"]);
  await g.waitPhase(h, "error");
  t.ok(await g.button(/^Stopped part way/).first().isVisible(), "it stopped part way");
  t.eq((await g.mutations()).map((c) => [c.tool, c.ok]), [["process_kill", true], ["command_rerun", false]], "the kill ran, the rerun failed");
  t.ok(await g.screen.getByRole("heading", { name: "It stopped part way" }).isVisible(), "the title no longer says the port is taken");
  for (const o of ["Use 3001 instead", "Open what's on 3000"]) t.ok(!(await g.button(o).isVisible().catch(() => false)), `"${o}" is put away (it was for the port being taken)`);
  const rest = await g.run(/^Rerun npm run dev/);
  t.eq(await (await rest.$("button")).getAttribute("title"), "npm run dev", "its command is only the rerun");
  await g.press(rest);
  t.ok((await g.phase(rest)) !== "confirm", "a rerun asks nothing: it stops nothing");
  await g.page.waitForFunction(() => document.querySelector("main [data-current] article")?.getAttribute("data-tone") === "ok", null, { timeout: 8000 }).catch(() => {});
  const muts = await g.mutations();
  t.eq(muts.map((c) => [c.tool, c.ok]), [["process_kill", true], ["command_rerun", false], ["command_rerun", true]], "never a second kill: only the rerun ran again");
  t.has(muts[2]?.args, { historyId: "h_1765300000000_a1" }, "command_rerun args");
  t.ok(await g.screen.getByRole("status").filter({ hasText: "Stopped and rerunning" }).first().isVisible(), "the card says the fix is done");
}).query = "&fail-first=command_rerun";

module.exports = { pressFix };
