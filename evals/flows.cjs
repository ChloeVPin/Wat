// Every action on every screen, clicked through on the demo machine (?gallery&log), with
// assertions: the right tool runs with the right arguments, nothing changes the machine before a
// click, destructive tools ask first and name what they touch, a fix that worked says so, and a
// tool that fails (?gallery&fail-tool=<name>) is owned up to on the screen with the machine left
// as it was.
//
//   pnpm flows                     all flows
//   node evals/flows.cjs disk port only flows whose name contains one of the words
//   WAT_DEMO_URL=…                 against a running demo instead of a fresh build
//   WAT_FLOW_JOBS=4                flows at once (default: 2 per core, at most 8)
//
// A failed flow leaves a screenshot in evals/out/flows/.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { startDemo } = require("./demo-server.cjs");

const OUT = path.join(__dirname, "out/flows");
const words = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const JOBS = Math.max(1, Number(process.env.WAT_FLOW_JOBS) || Math.min(8, os.cpus().length * 2));
const NOW = new Date("2026-12-09T10:00:00Z");
const API = "/Users/sam/code/api";

/* ───────────── a tiny harness ───────────── */

const FLOWS = [];
/** covers: [example id, button label] pairs this flow presses (checked against what screens show). */
const flow = (name, covers, fn) => {
  const f = { name, covers, fn };
  FLOWS.push(f);
  return f;
};

class Check {
  constructor() {
    this.fails = [];
    this.count = 0;
  }
  ok(cond, msg) {
    this.count++;
    if (!cond) this.fails.push(msg);
    return !!cond;
  }
  eq(got, want, msg) {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    return this.ok(a === b, `${msg}: got ${a?.slice(0, 300)}, want ${b?.slice(0, 300)}`);
  }
  /** `got` has every key of `want` with an equal value. */
  has(got, want, msg) {
    const bad = Object.entries(want).filter(([k, v]) => JSON.stringify(got?.[k]) !== JSON.stringify(v));
    return this.ok(!bad.length, `${msg}: ${bad.map(([k, v]) => `${k} is ${JSON.stringify(got?.[k])}, want ${JSON.stringify(v)}`).join("; ")}`);
  }
}

/** One gallery page, with the demo machine's tool log and state in reach. */
async function open(browser, url, id, query = "") {
  const ctx = await browser.newContext({ viewport: { width: 468, height: 880 }, timezoneId: "UTC", locale: "en-US" });
  await ctx.clock.install({ time: NOW });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url }).catch(() => {});
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
  await page.goto(`${url}/?gallery&log&still&id=${id}${query}`);
  await page.waitForFunction(() => !!window.__watGallery?.calls || !!window.__watGallery?.machine, null, { timeout: 10_000 });
  const screen = page.locator("main [data-current]");
  // Settled: the screen's queries have answered.
  await page.waitForFunction(() => !document.querySelector('main [data-current] [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
  const g = {
    page,
    screen,
    errors,
    close: () => ctx.close(),
    probe: () => page.evaluate(() => JSON.parse(JSON.stringify({ calls: window.__watGallery.calls ?? [], asks: window.__watGallery.asks ?? [], machine: window.__watGallery.machine ?? null, tools: window.__watGallery.tools }))),
    async calls(tool) {
      const { calls } = await g.probe();
      return tool ? calls.filter((c) => c.tool === tool) : calls;
    },
    async mutations() {
      const { calls, tools } = await g.probe();
      const m = new Set(tools.filter((t) => t.mutation).map((t) => t.name));
      return calls.filter((c) => m.has(c.tool));
    },
    async machine() {
      return (await g.probe()).machine;
    },
    async asks() {
      return (await g.probe()).asks;
    },
    /** Wait until `tool` has been called `n` times and the last of those calls has finished. */
    async settled(tool, n = 1, timeout = 10_000) {
      await page.waitForFunction(
        ([t, k]) => {
          const cs = (window.__watGallery.calls ?? []).filter((c) => c.tool === t);
          return cs.length >= k && cs[k - 1].ok !== null;
        },
        [tool, n],
        { timeout },
      );
      return (await g.calls(tool))[n - 1];
    },
    button: (name) => screen.getByRole("button", { name }),
    /** The RunButton holding the button called `name`, kept by element so it can be followed through its states. */
    async run(name) {
      const b = g.button(name).first();
      await b.waitFor({ timeout: 5000 });
      return b.locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
    },
    phase: (h) => h.getAttribute("data-phase"),
    waitPhase: (h, phase, timeout = 10_000) => page.waitForFunction(([el, p]) => el.getAttribute("data-phase") === p, [h, phase], { timeout }),
    /** Click the button inside a RunButton (its label changes as it goes, the element doesn't). */
    async press(h) {
      if ((await h.getAttribute("data-phase")) === "confirm") g.confirmed++;
      await (await h.$("button")).click();
    },
    /** Presses made on a button that was asking "are you sure?". */
    confirmed: 0,
    /** Keys that press (Enter, Space, 1-9) wait until the panel has been up a moment and typing has stopped: wait for that. */
    keysLive: () => page.waitForSelector("[data-wat-keys=live]", { timeout: 5000 }),
    /** An action key pressed on purpose: once keys are live, on its own (not in a run of keys). */
    async key(k) {
      await g.keysLive();
      await page.keyboard.press(k);
      await page.waitForTimeout(300);
    },
    text: async () => screen.innerText(),
    sees: (text) => screen.getByText(text, { exact: false }).first().isVisible().catch(() => false),
  };
  return g;
}

/** The confirm step stops a click: wait out the double-click guard before the second one. */
const beat = (g) => g.page.waitForTimeout(420);

/* ───────────── the flows ───────────── */

// Nothing on any screen runs a mutation by being drawn: only a click does. One flow per example
// the gallery has (added once its ids are known, so a new example is covered at once).
const drawFlows = (ids) =>
  ids.map((id) => ({
    name: `${id}: drawing the screen changes nothing`,
    id,
    covers: [],
    fn: async (t, g) => {
      await g.page.waitForTimeout(600);
      t.eq((await g.mutations()).map((c) => c.tool), [], "mutations before any click");
    },
  }));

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

/* DiskMap */
const STALE = (m) => m.junk.filter((i) => i.staleDays >= 90).map((i) => i.path).sort();
flow("disk: Free 41.2 GB asks first, names the count, then trashes exactly the old folders", [["disk", "Free 41.2 GB"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run(/^Free 41\.2 GB/);
  // the demo machine is a Mac, so its Trash (Linux says ~/.local/share/Trash/files/)
  t.eq(await (await h.$("[title]")).getAttribute("title"), "mv <63 folders> ~/.Trash/", "the command names where they go");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "first click only asks");
  t.ok(await g.sees("Move 63 folders to the Trash?"), "the question names how many folders");
  t.ok(/Nothing is deleted: (?:Ctrl\+Z|⌘Z) puts it all back where it was\./.test(await g.screen.innerText().catch(() => "")), "and says nothing is deleted, and how to get it back");
  t.eq((await g.calls("trash_paths")).length, 0, "no trash_paths yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq([...(call?.args.paths ?? [])].sort(), STALE(before), "trash_paths gets exactly the 63 folders untouched for 3 months");
  await g.page.waitForFunction(() => /freed/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  t.ok(await g.sees("It's all in the Trash until you empty it."), "the screen says where it went");
  const after = await g.machine();
  t.eq(after.junk.length, before.junk.length - 63, "63 folders left the list");
  t.ok(Math.abs(after.trashed - 41.2e9) < 0.06e9, `about 41.2 GB went to the Trash (${(after.trashed / 1e9).toFixed(2)} GB)`);
  t.ok((await g.calls("disk_junk")).length >= 2, "the disk is measured again after");
});
flow("disk: Cancel on the confirm step runs nothing", [], async (t, g) => {
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await g.screen.getByRole("button", { name: "Cancel" }).click();
  t.eq(await g.phase(h), "idle", "back to idle");
  await g.page.waitForTimeout(500);
  t.eq((await g.mutations()).length, 0, "nothing ran");
});
flow("disk: a double click doesn't sail through the confirm", [], async (t, g) => {
  const h = await g.run(/^Free 41\.2 GB/);
  await (await h.$("button")).dblclick();
  await g.page.waitForTimeout(500);
  t.eq(await g.phase(h), "confirm", "still asking");
  t.eq((await g.mutations()).length, 0, "nothing ran");
});
flow("disk: pick one folder by hand", [], async (t, g) => {
  await g.button("Nothing").click();
  t.ok(await g.button("Pick something to free").isDisabled(), "nothing picked: the button is off");
  await g.screen.getByRole("checkbox", { name: "pnpm store, 6.4 GB" }).click();
  const h = await g.run(/^Free 6\.4 GB/);
  await g.press(h);
  t.ok(await g.sees("Move 1 folder to the Trash?"), "the question names one folder");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq(call?.args.paths, ["/Users/sam/Library/pnpm/store"], "only that folder");
});
flow("disk: with 8 or fewer picked, the confirm names every folder, and sits under the list instead of over it", [], async (t, g) => {
  await g.button("Nothing").click();
  const boxes = g.screen.getByRole("checkbox");
  for (const i of [0, 1, 2]) await boxes.nth(i).click();
  const h = await g.run(/^Free /);
  await g.press(h);
  t.ok(await g.sees("Move 3 folders to the Trash?"), "the question names how many");
  const listed = await g.screen.locator("[data-wat-moving] li").allTextContents();
  t.eq(listed.length, 3, "and lists each one");
  t.ok(listed.every((x) => x.startsWith("~/")), `by its path (${listed.join(", ")})`);
  const dock = g.screen.locator(".wat-disk-dock");
  t.eq(await dock.evaluate((el) => getComputedStyle(el).position), "relative", "asking, the dock no longer floats over the list");
  await beat(g);
  await g.press(h);
  const call = await g.settled("trash_paths");
  t.eq((call?.args.paths ?? []).map((p) => p.replace(/^\/Users\/sam/, "~")).sort(), [...listed].sort(), "exactly the folders it named");
});
flow("disk: trash fails", [], async (t, g) => {
  const before = await g.machine();
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("trash_paths failed on the demo machine (simulated)."), "the message is on the screen");
  t.ok(!(await g.sees("freed")), "never claims space was freed");
  t.eq((await g.machine()).junk.length, before.junk.length, "every folder is still there");
}).query = "&fail-tool=trash_paths";
flow("disk: from the keys alone: k/j move between rows, Space flips a tick, 1 only arms, Esc disarms, Enter twice frees the pick", [], async (t, g) => {
  const before = await g.machine();
  const key = async (k) => (await g.page.keyboard.press(k), g.page.waitForTimeout(200));
  const at = () => g.page.evaluate(() => ({ name: document.activeElement?.getAttribute("aria-label") ?? "", checked: document.activeElement?.checked ?? null }));
  const free = g.screen.locator("[data-wat-primary]");
  await g.keysLive();
  // The first key only shows where focus is (the yellow button); the next ones move it.
  await key("k");
  await key("k");
  const a = await at();
  await key("k");
  const b = await at();
  await key("j");
  t.ok(/, [\d.]+ [KMG]B$/.test(a.name) && b.name !== a.name && (await at()).name === a.name, `k and j move between folder rows and back (${a.name} / ${b.name})`);
  await key(" ");
  t.eq((await at()).checked, !a.checked, "Space flips the focused row's tick");
  t.ok(!/41\.2 GB/.test((await free.textContent()) ?? ""), "the yellow button's amount follows the tick");
  const h = await free.locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
  await key("1");
  t.eq(await g.phase(h), "confirm", "1 presses the numbered button, which only asks");
  await key("Escape");
  t.eq(await g.phase(h), "idle", "Esc takes the question back");
  t.eq((await g.mutations()).length, 0, "nothing ran on the way");
  await key("Enter");
  t.eq(await g.phase(h), "confirm", "Enter asks again");
  await beat(g);
  if ((await g.phase(h)) === "confirm") g.confirmed++; // a confirm given from the keyboard counts like a click
  await key("Enter");
  const call = await g.settled("trash_paths");
  const sent = [...(call?.args.paths ?? [])].sort();
  const stale = STALE(before);
  // The row's label starts with its folder's project ("tauri-notes target, 2.4 GB").
  const row = (p) => before.junk.find((j) => j.path === p);
  if (a.checked) {
    const left = stale.filter((p) => !sent.includes(p));
    t.ok(sent.every((p) => stale.includes(p)) && left.length === 1 && a.name.startsWith(row(left[0])?.project ?? "\0"), `exactly the old folders but the unticked one go (kept: ${left.join(", ")})`);
  } else {
    const added = sent.filter((p) => !stale.includes(p));
    t.ok(stale.every((p) => sent.includes(p)) && added.length === 1 && a.name.startsWith(row(added[0])?.project ?? "\0"), `the old folders and the ticked one go (added: ${added.join(", ")})`);
  }
});

/* File screens: looking is free, reveal runs only on a click, and Put Back asks first naming what moves. */
flow("trash: Show in Finder reveals the selected item without changing the Trash", [["trash", "Show in Finder"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/.Trash/node_modules 2026-12-06 14.32.10", "the preselected Trash item is revealed");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length, "nothing left the Trash");
});
flow("trash: Put Back asks first, names the item and destination, then moves exactly it and rereads the Trash", [["trash", "Put it back"]], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Put it back");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "first click only asks");
  t.ok(await g.sees("Put node_modules 2026-12-06 14.32.10 back where it was?"), "the question names the item");
  t.ok(await g.sees("~/code/old-landing/node_modules"), "and its exact destination");
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["trash_put_back"], "only the restore ran");
  t.has(muts[0]?.args ?? {}, { path: "/Users/sam/.Trash/node_modules 2026-12-06 14.32.10", originalPath: "/Users/sam/code/old-landing/node_modules" }, "restore args");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length - 1, "exactly one item left the Trash");
  t.ok((await g.calls("trash_list")).length >= 2, "the Trash is read again after");
});
flow("folder-find: Show in Finder reveals the selected match", [["folder-find", "Show in Finder"]], async (t, g) => {
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/Documents/invoices", "the first match is revealed");
});
flow("folder-size: Show in Finder reveals the measured folder", [["folder-size", "Show in Finder"]], async (t, g) => {
  const h = await g.run("Show in Finder");
  await g.press(h);
  await g.waitPhase(h, "done");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["reveal_path"], "only reveal_path ran");
  t.eq(muts[0]?.args.path, "/Users/sam/Downloads", "the measured folder is revealed");
});
flow("trash: Put Back failing is owned up to and moves nothing", [], async (t, g) => {
  const before = await g.machine();
  const h = await g.run("Put it back");
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("trash_put_back failed on the demo machine (simulated)."), "the failure is on the screen");
  t.eq((await g.machine()).trashItems.length, before.trashItems.length, "the Trash is unchanged");
}).query = "&fail-tool=trash_put_back";

/* Undo: Ctrl+Z (or the footer's Undo) first shows what wat would put back, naming each thing, and
   changes nothing; Ctrl+Z again (or the big button) does it, and the screen says what is back.
   Where wat can't put it back itself, the screen says how, step by step. */
const undoAt = (g, phase) => g.page.locator(`main [data-wat-undo=${phase}]`);
const undoShows = (g, phase, timeout = 5000) => undoAt(g, phase).waitFor({ timeout }).then(() => true, () => false);
/** Free the 63 old folders (the confirm, then the press that runs it), and wait for the freed screen. */
async function freeOld(g) {
  const h = await g.run(/^Free 41\.2 GB/);
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.settled("trash_paths");
  await g.page.waitForFunction(() => /freed/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
}
const paths = (m) => m.junk.map((i) => i.path).sort();
flow("disk: Ctrl+Z after Free names every folder it would put back and moves nothing; Ctrl+Z again puts each back, and the screen under it is read again", [], async (t, g) => {
  const before = await g.machine();
  await freeOld(g);
  const freed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "the first Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "wat can put it back itself");
  t.ok(await g.sees("Put 63 folders back from the Trash?"), "it asks, naming how many");
  t.ok(await g.sees("Moved 63 folders to the Trash, just now."), "and says what wat did, and when");
  const named = await undoAt(g, "plan").locator("[data-wat-undo-items] li").allTextContents();
  t.eq(named.map((p) => p.trim().replace(/^~/, "/Users/sam")).sort(), STALE(before), "it names each folder, by its path");
  t.eq(paths(await g.machine()), paths(freed), "nothing has moved yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "true", "and it worked");
  t.ok(await g.sees("63 folders are back"), "the screen says what is back");
  const after = await g.machine();
  t.eq(paths(after), paths(before), "every folder is back where it was");
  t.eq(after.trashed, before.trashed, "and none is left in the Trash");
  await g.page.keyboard.press("Escape");
  t.ok(await undoAt(g, "done").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Esc closes the undo screen");
  t.ok(await g.screen.getByRole("button", { name: /^Free 41\.2 GB/ }).first().waitFor({ timeout: 8000 }).then(() => true, () => false), "the disk screen is read again: 41.2 GB to free, as before");
  await g.key("Control+z");
  t.ok(await g.page.getByText("Nothing to undo").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "Ctrl+Z once more: nothing left to undo");
});
flow("disk: Esc and Cancel on the undo question put nothing back", [], async (t, g) => {
  await freeOld(g);
  const freed = await g.machine();
  await g.key("Control+z");
  await undoShows(g, "plan");
  await g.page.keyboard.press("Escape");
  t.ok(await undoAt(g, "plan").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Esc closes it");
  await g.page.locator("[data-wat-undo-entry]").click();
  t.ok(await undoShows(g, "plan"), "the footer's Undo shows it again");
  await g.page.locator("main [data-wat-undo] [data-wat-cancel]").click();
  t.ok(await undoAt(g, "plan").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Cancel closes it");
  await g.page.waitForTimeout(800);
  t.eq(paths(await g.machine()), paths(freed), "nothing came back from the Trash");
});
flow("disk: a fast double Ctrl+Z, or holding it down, only shows what undo would do", [], async (t, g) => {
  await freeOld(g);
  const freed = await g.machine();
  await g.keysLive();
  await g.page.keyboard.press("Control+z");
  await g.page.waitForTimeout(120);
  await g.page.keyboard.press("Control+z");
  await g.page.waitForTimeout(1000);
  t.ok(await undoAt(g, "plan").isVisible(), "still asking");
  t.eq(paths(await g.machine()), paths(freed), "nothing came back");
  await g.page.keyboard.press("Escape");
  await g.keysLive();
  // held down: the key repeats
  await g.page.keyboard.down("Control");
  for (let i = 0; i < 8; i++) (await g.page.keyboard.down("z"), await g.page.waitForTimeout(60));
  await g.page.keyboard.up("z");
  await g.page.keyboard.up("Control");
  await g.page.waitForTimeout(1000);
  t.ok(await undoAt(g, "plan").isVisible(), "held down, it shows the question once and goes no further");
  t.eq(paths(await g.machine()), paths(freed), "nothing came back");
});
flow("disk: the footer's Undo: a click shows what comes back, a click on its button puts it back", [], async (t, g) => {
  const before = await g.machine();
  t.eq(await g.page.locator("[data-wat-undo-entry]").count(), 0, "no Undo before wat has changed anything");
  await freeOld(g);
  await g.page.locator("[data-wat-undo-entry]").click();
  t.ok(await undoShows(g, "plan"), "a click shows the undo screen");
  const run = undoAt(g, "plan").locator("[data-wat-undo-run]");
  t.ok(/Put them back/.test(await run.innerText()), "its button says what it does");
  await g.page.waitForTimeout(450);
  await run.click();
  t.ok(await undoShows(g, "done"), "the click does it");
  t.eq(paths(await g.machine()), paths(before), "every folder is back");
  await undoAt(g, "done").locator("[data-wat-undo-close]").click();
  t.ok(await undoAt(g, "done").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false), "Back to the screen closes it");
  t.eq(await g.page.locator("[data-wat-undo-entry]").count(), 0, "and the footer has nothing left to undo");
});
flow("disk: when the list has changed since, undo puts nothing back and says how, in Finder's words", [], async (t, g) => {
  await freeOld(g);
  // something else changed the folders after wat did
  await g.page.evaluate(() => window.__watGallery.machine.junk.pop());
  const changed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "how", "wat won't put it back itself");
  t.ok(await g.sees("How to get them back"), "it says how instead");
  t.ok(/Finder.*File → Put Back/.test(await undoAt(g, "plan").locator("[data-wat-undo-steps]").innerText()), "the steps are Finder's (the demo machine is a Mac)");
  t.eq(await undoAt(g, "plan").locator("[data-wat-undo-run]").count(), 0, "there is no button that runs anything");
  await g.key("Control+z");
  t.eq(paths(await g.machine()), paths(changed), "Ctrl+Z again changes nothing");
});
flow("disk: when the list changes between the question and the press, undo refuses and says how", [], async (t, g) => {
  await freeOld(g);
  await g.key("Control+z");
  await undoShows(g, "plan");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "it offers to put them back");
  await g.page.evaluate(() => window.__watGallery.machine.junk.pop());
  const changed = await g.machine();
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "the press gets an answer");
  t.eq(await undoAt(g, "done").getAttribute("data-ok"), "false", "a refusal, not a success");
  t.ok(/File → Put Back/.test(await undoAt(g, "done").innerText()), "with how to do it by hand");
  t.eq(paths(await g.machine()), paths(changed), "and nothing was put back");
});
flow("env: Ctrl+Z after Undo commit, keep changes, ignore .env takes all three back together, newest first", [], async (t, g) => {
  const before = (await g.machine()).repos[API];
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "done");
  t.ok(/(?:Ctrl\+Z|⌘Z) puts it all back as it was\./.test(await g.screen.locator("[data-wat-undo-hint]").innerText().catch(() => "")), "the done screen says the undo key puts it back");
  const undone = (await g.machine()).repos[API];
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Undo all 3 of those changes?"), "the three changes of that press go back together");
  t.eq((await undoAt(g, "plan").locator("[data-wat-undo-items] li").allTextContents()).map((s) => s.trim()), ["Take .env out of .gitignore", "Track .env again", 'Bring back "ship it"'], "each named, newest first");
  t.ok(await g.sees("Undid the last commit, then stopped tracking .env and added .env to .gitignore, just now."), "it says what wat did, in order");
  t.eq((await g.machine()).repos[API], undone, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.ok(await g.sees("All 3 undone"), "the screen says all three are undone");
  const fields = (r) => ({ commits: r.commits, staged: r.staged, unstaged: r.unstaged, ignore: r.ignore });
  t.eq(fields((await g.machine()).repos[API]), fields(before), "commits, index and .gitignore are exactly as before the press (the backup ref stays)");
});
flow("env: a commit made after wat's undo: that undo stays (undo says how, naming the backup); the rest of the press still goes back", [], async (t, g) => {
  const h = await g.run("Undo commit, keep changes, ignore .env");
  await g.press(h);
  await g.waitPhase(h, "done");
  // the user commits on top, outside wat
  await g.page.evaluate((api) => {
    const r = window.__watGallery.machine.repos[api];
    r.commits.unshift({ ...r.commits[0], sha: "f00dfeed".repeat(5), short: "f00dfee", subject: "my own commit" });
  }, API);
  const changed = (await g.machine()).repos[API];
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can"), "run", "the .gitignore line can still go back");
  t.ok(await g.sees("Undo 2 of those 3 changes?"), "it offers only what is still as wat left it");
  t.ok(/Undid the last commit/.test(await undoAt(g, "plan").locator("[data-wat-undo-blocked]").innerText().catch(() => "")), "the commit stays as it is, and it says so");
  const steps = await undoAt(g, "plan").locator("[data-wat-undo-steps]").innerText();
  t.ok(/refs\/wat\/backup\//.test(steps) && /git cherry-pick/.test(steps), `the steps name the backup and how to bring "ship it" back (${steps.replace(/\s+/g, " ").slice(0, 160)})`);
  t.eq((await g.machine()).repos[API], changed, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does what it can");
  t.ok(await g.sees("2 of 3 undone"), "and says how much");
  const after = (await g.machine()).repos[API];
  t.eq(after.commits, changed.commits, "the commits are untouched: my own commit is still on top");
  t.ok(after.staged.includes(".env") && !after.ignore.includes(".env"), ".env is tracked again and out of .gitignore");
});
flow("port: stopping a process can't be undone: undo says so, with the command that starts it again; Leave it moves on", [], async (t, g) => {
  const h = await g.run("Stop it and rerun");
  await pressFix(t, g, h, ["Stop old-landing?"]);
  await g.waitPhase(h, "done");
  // (once the rerun is up and the card has said so: a key pressed as the screen changes waits)
  await g.screen.getByText("Running on :3000").first().waitFor({ timeout: 8000 }).catch(() => {});
  await g.page.waitForTimeout(500);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.eq(await undoAt(g, "plan").getAttribute("data-can", { timeout: 2000 }), "how", "nothing to run");
  t.ok(await g.sees("Stopping old-landing can't be undone"), "it says a stop can't be undone");
  const cmd = await undoAt(g, "plan").locator("[data-wat-undo-cmd]").first().innerText().catch(() => "");
  t.ok(/^\$?\s*cd ~\/code\/old-landing && .*next dev$/.test(cmd.trim()), `it offers the command that started it, where it ran (${cmd})`);
  t.eq(await undoAt(g, "plan").locator("[data-wat-undo-run]").count(), 0, "no button runs anything");
  await g.page.waitForTimeout(400);
  await undoAt(g, "plan").locator("[data-wat-undo-pass]").click();
  t.ok(await g.page.getByText("Nothing to undo").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "Leave it: undo looks further back (here there is nothing more)");
  t.ok(!(await g.machine()).ports.some((p) => p.pid === 48211), "old-landing stays stopped");
});
flow("permission: Ctrl+Z, Ctrl+Z passes over the typed rerun and takes the run bit back off", [], async (t, g) => {
  const h = await g.run("Make it executable and rerun");
  await pressFix(t, g, h, ["Make deploy.sh executable"]);
  await g.waitPhase(h, "done");
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Take the run bit off deploy.sh?"), "it names the file");
  t.eq((await g.machine()).modes[`${API}/scripts/deploy.sh`], 0o744, "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.ok(await g.sees("deploy.sh is back to 644"), "the screen says the mode it is back to");
  t.eq((await g.machine()).modes[`${API}/scripts/deploy.sh`], 0o644, "deploy.sh is 644 again");
});
flow("missing-module: Ctrl+Z, Ctrl+Z removes the package it added", [], async (t, g) => {
  const h = await g.run("Add dotenv and rerun");
  await pressFix(t, g, h, ["Add dotenv to api with pnpm?"]);
  await g.waitPhase(h, "done");
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows the undo screen");
  t.ok(await g.sees("Remove dotenv from api?"), "it names the package and the project");
  t.eq((await g.machine()).projects[API].deps.dotenv, "^16.4.7", "nothing changed yet");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq((await g.machine()).projects[API].deps.dotenv, undefined, "dotenv is out of api's package.json");
});
flow("port: the ? sheet says exactly what Ctrl+Z does", [], async (t, g) => {
  await g.page.keyboard.press("?");
  await g.page.locator("[data-wat-key-rule]").waitFor({ timeout: 3000 }).catch(() => {});
  t.ok(await g.page.getByText("undo wat's last change: shows what comes back, again does it").first().isVisible().catch(() => false), "Ctrl+Z: undo wat's last change, shown first, done on the second press");
});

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

/* wat if: the safer version is only copied, never run, and what is copied is what the screen shows. */
flow("whatif-force: Copy the safe version", [["whatif-force", "Copy the safe version"]], async (t, g) => {
  const shown = ((await g.screen.locator("[data-wat-if-safe]").innerText().catch(() => "")) ?? "").replace(/\s+/g, " ");
  t.ok(/Safer:/.test(shown), `a safer version is offered (${shown.slice(0, 120)})`);
  const h = await g.run("Copy the safe version");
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
  await g.page.getByRole("button", { name: "Disk is full" }).click();
  await g.page.waitForTimeout(80);
  await g.page.getByRole("button", { name: "Which branches can I delete" }).click();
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
  await g.page.getByRole("button", { name: "Disk is full" }).click();
  t.ok(await g.page.evaluate(() => new Promise((done) => {
    const until = performance.now() + 10_000;
    const tick = () => {
      if (document.querySelector("#demo-side main [data-current] [data-streaming]")) {
        [...document.querySelectorAll(".demo-chip")].find((b) => b.textContent.includes("Which branches"))?.click();
        return done(true);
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

/* ───────────── plans: several causes, one step at a time ───────────── */

const PLAN_HID = "h_1765302000000_p1";
const planOf = (g) => g.screen.locator("[data-wat-plan]");
const stepsOf = (g) => planOf(g).locator("li[data-step]").evaluateAll((ls) => ls.map((l) => l.getAttribute("data-step")));
const openStep = (g) => planOf(g).locator("li[aria-current]");
/** Wait until step `i` is no longer `was`. */
const stepMoves = (g, i, was, timeout = 10_000) =>
  g.page.waitForFunction(([k, w]) => document.querySelectorAll("main [data-current] [data-wat-plan] li[data-step]")[k]?.getAttribute("data-step") !== w, [i, was], { timeout }).then(() => true, () => false);
/** Press the open step's button; `asks`: it asks first (the question is checked), then the second press runs it. */
async function planPress(t, g, i, asks) {
  const h = await openStep(g).locator("[data-phase]").first().elementHandle();
  const was = (await stepsOf(g))[i];
  const before = (await g.mutations()).length;
  await g.press(h);
  if (asks) {
    await g.waitPhase(h, "confirm", 3000).catch(() => {});
    const q = (await (await h.$("button")).innerText()).trim();
    t.ok(asks.test(q), `step ${i + 1} asks first: "${q}"`);
    t.eq((await g.mutations()).length, before, `step ${i + 1}: asking changes nothing`);
    await beat(g);
    await g.press(h);
  }
  t.ok(await stepMoves(g, i, was), `step ${i + 1} moves on from ${was}`);
}
const saidAt = async (g, i) => (await planOf(g).locator("li[data-step]").nth(i).innerText()).replace(/\s+/g, " ");

flow(
  "plan: by click, one step open at a time; the copy waits for the person; each change asks and shows its result; done says so and what the field guide kept",
  [["plan", "Copy: switch to Node 22"], ["plan", "Add dotenv"], ["plan", "Stop what holds 8787"], ["plan", "Run pnpm dev again"]],
  async (t, g) => {
    t.eq(await stepsOf(g), ["todo", "todo", "todo", "todo"], "four steps, none run");
    t.eq(await planOf(g).locator("[data-wat-act]").count(), 1, "only the first step has a button");
    t.eq(await g.mutations(), [], "drawing the plan changes nothing");
    // 1. the copy: on the clipboard, and the step waits for the person (wat can't see their shell)
    await planPress(t, g, 0);
    t.eq((await g.machine()).clipboard, "nvm use 22", "the copy step copied exactly its command");
    t.eq((await stepsOf(g))[0], "copied", "it waits for the person, it isn't ticked");
    t.ok(await g.sees("Press s when it's done."), "and says how to tell wat");
    t.eq((await stepsOf(g))[1], "todo", "the next step is not open yet");
    await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
    t.eq((await stepsOf(g)).slice(0, 2), ["marked", "todo"], "done, next step: ticked as theirs, step 2 opens");
    t.ok((await saidAt(g, 0)).includes("Done by you, in your terminal."), "the tick says who did it");
    // 2. a change: asks, runs, says what it did
    await planPress(t, g, 1, /^Add dotenv to api with pnpm\?/);
    t.eq((await g.calls("package_add")).map((c) => c.args), [{ cwd: API, names: ["dotenv"] }], "package_add ran once, for dotenv in api");
    t.eq((await g.machine()).projects[API].deps.dotenv, "^16.4.7", "dotenv is in api's package.json");
    t.ok((await saidAt(g, 1)).includes("Added dotenv 16.4.7 to api with pnpm."), "the step says what the tool said");
    t.eq(await g.calls("process_kill"), [], "the stop has not run: it waits for its own press");
    // 3. the stop names its pid
    await planPress(t, g, 2, /60233/);
    t.eq((await g.calls("process_kill")).map((c) => c.args), [{ pid: 60233 }], "process_kill ran once, on 60233");
    t.ok(!(await g.machine()).ports.some((x) => x.pid === 60233), "the worker is stopped");
    const stop = await saidAt(g, 2);
    t.ok(stop.includes("Stopped pid 60233.") && stop.includes("kill 60233"), `the step keeps the pid it stopped (${stop})`);
    // 4. the rerun
    await planPress(t, g, 3);
    t.eq((await g.calls("command_rerun")).map((c) => c.args.historyId), [PLAN_HID], "the rerun typed pnpm dev back");
    t.eq((await g.mutations()).map((c) => c.tool).filter((x) => x !== "clipboard_copy"), ["package_add", "process_kill", "command_rerun"], "the changes, in order, one per press");
    t.ok(await g.screen.getByRole("heading", { name: "Nothing left in the way" }).isVisible().catch(() => false), "the title says it is through");
    t.ok(await g.sees("3 steps run, 1 done by you."), "and counts what ran and what the person did");
    const after = planOf(g).locator("[data-wat-afterfix]");
    t.ok(await after.waitFor({ timeout: 8000 }).then(() => true, () => false), "a line about the field guide shows");
    t.ok(/2 commands from this plan are in your field guide/.test(await after.innerText().catch(() => "")), "naming how many it kept");
    await after.locator("button").click();
    t.eq((await g.asks()).slice(-1), ["open my field guide"], "and it opens the field guide");
  },
);

flow("plan: from the keys: Enter copies, s says it's done, Enter arms a change and Enter runs it, h explains, s skips", [], async (t, g) => {
  await g.key("Enter");
  t.eq((await stepsOf(g))[0], "copied", "Enter copies (a copy needs no second press)");
  await g.key("s");
  t.eq((await stepsOf(g)).slice(0, 2), ["marked", "todo"], "s: the person says it's done; step 2 opens");
  await g.key("Enter");
  t.eq(await g.calls("package_add"), [], "the first Enter on a change arms it and runs nothing");
  await beat(g);
  g.confirmed++;
  await g.key("Enter");
  await g.settled("package_add");
  t.ok(await stepMoves(g, 1, "todo"), "the second Enter runs it");
  t.eq((await stepsOf(g))[1], "done", "step 2 is done");
  await g.page.waitForTimeout(900);
  await g.key("ArrowDown");
  await g.key("h");
  t.ok(await openStep(g).locator("[data-wat-howfold]").waitFor({ timeout: 5000 }).then(() => true, () => false), "h explains the open step's command");
  await g.key("s");
  t.eq((await stepsOf(g)).slice(2), ["skipped", "todo"], "s skips the stop");
  t.eq(await g.calls("process_kill"), [], "nothing was stopped");
  await g.page.waitForTimeout(900);
  await g.key("Enter");
  t.eq(await g.calls("command_rerun"), [], "from the keys the rerun arms first too");
  await beat(g);
  await g.key("Enter");
  await g.settled("command_rerun");
  t.ok(await stepMoves(g, 3, "todo"), "the second Enter types it back");
  t.ok(await g.sees("2 steps run, 1 done by you, 1 skipped."), "the end counts the skip");
});

flow(
  "plan: a step that fails stays open, says what the machine said, and nothing after it runs; ask wat again carries the error; skip moves on",
  [],
  async (t, g) => {
    await planPress(t, g, 0);
    await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
    await planPress(t, g, 1, /^Add dotenv/);
    t.eq((await stepsOf(g)).slice(1), ["failed", "todo", "todo"], "step 2 failed; the rest wait");
    t.ok(await g.sees("ERR_PNPM_FETCH_404"), "the error is on screen, as the tool said it");
    t.ok(await openStep(g).getByRole("button", { name: /^Try again/ }).isVisible().catch(() => false), "it can be tried again");
    t.ok((await g.page.locator("main [data-current] [role=alert]").allTextContents()).some((x) => x.includes("The plan stopped at step 2.")), "a screen reader hears where it stopped");
    t.eq(await g.calls("process_kill"), [], "nothing after it ran");
    await openStep(g).locator("[data-wat-replan]").click();
    const asked = (await g.asks()).slice(-1)[0] ?? "";
    t.ok(asked.startsWith('Step 2 of "Three things stop pnpm dev", Add dotenv (pnpm add dotenv), failed: ') && asked.includes("ERR_PNPM_FETCH_404"), `ask wat again names the step and the error (${asked.slice(0, 120)})`);
    await planOf(g).locator("[data-wat-skip]").click();
    t.eq((await stepsOf(g)).slice(1, 3), ["skipped", "todo"], "skip passes over the failed step and opens the next");
    t.ok(await openStep(g).getByRole("button", { name: "Stop what holds 8787" }).isVisible().catch(() => false), "the stop is open now");
  },
).query = "&fail-tool=package_add&fail-as=result&fail-msg=" + encodeURIComponent("ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/dotenv: Not Found - 404");

flow("plan: a skipped step opens again from its label; skipping all of it runs nothing and says so", [], async (t, g) => {
  await planOf(g).locator("[data-wat-skip]").click();
  t.eq((await stepsOf(g)).slice(0, 2), ["skipped", "todo"], "skip: step 1 is passed over");
  await planOf(g).locator("[data-wat-reopen]").click();
  t.eq((await stepsOf(g))[0], "todo", "its label opens it again");
  for (let i = 0; i < 4; i++) await planOf(g).locator("[data-wat-skip]").click();
  t.eq(await stepsOf(g), ["skipped", "skipped", "skipped", "skipped"], "every step skipped");
  t.ok(await g.screen.getByRole("heading", { name: "Nothing was run" }).isVisible().catch(() => false), "the title says nothing was run");
  t.ok(await g.sees("Every step was skipped, so nothing on this machine changed."), "and that the machine is as it was");
  t.eq(await g.mutations(), [], "nothing ran");
});

flow("plan: Ctrl+Z after a step takes that step back and opens it again", [], async (t, g) => {
  await planPress(t, g, 0);
  await planOf(g).getByRole("button", { name: /^done, next step/ }).click();
  await planPress(t, g, 1, /^Add dotenv/);
  await g.page.waitForTimeout(900);
  await g.key("Control+z");
  t.ok(await undoShows(g, "plan"), "Ctrl+Z shows what it would undo");
  t.ok(await g.sees("Remove dotenv from api?"), "the step's own change");
  await g.key("Control+z");
  t.ok(await undoShows(g, "done"), "Ctrl+Z again does it");
  t.eq((await g.machine()).projects[API].deps.dotenv, undefined, "dotenv is out of api again");
  await g.page.keyboard.press("Escape");
  await planOf(g).waitFor({ timeout: 8000 });
  t.eq(await stepsOf(g), ["marked", "todo", "todo", "todo"], "the plan keeps the copy step and opens step 2 again");
});

flow("plan: a port that is already free ticks its step without running anything", [], async (t, g) => {
  await g.page.goto(g.page.url().replace("id=plan", "id=plan-fine"));
  await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  await planOf(g).waitFor({ timeout: 8000 });
  await g.page.waitForTimeout(800);
  t.eq((await stepsOf(g))[2], "fine", "Stop what holds 8787 is already fine");
  await planOf(g).locator("[data-wat-skip]").click();
  await planOf(g).locator("[data-wat-skip]").click();
  t.eq((await stepsOf(g)).slice(2), ["fine", "todo"], "the rerun opens after it, the stop is passed");
  t.eq(await g.calls("process_kill"), [], "nothing was stopped");
});

/* The demo page: the plan scenarios on the demo machine, every step run, and pnpm dev starts. */
for (const [play, asks, n] of [
  ["plan", [false, true, true, false], 3],
  ["plan-long", [false, true, true, true, true, false], 5],
]) {
  flow(`plan: on the demo machine (${play}), each step runs on its own press; the rerun then starts every service`, [], async (t, g) => {
    const back = g.page.url();
    await g.page.goto(`${new URL(back).origin}/?play=${play}&recorded`);
    const plan = g.page.locator("#demo-side main [data-current] [data-wat-plan]").first();
    t.ok(await plan.waitFor({ timeout: 15_000 }).then(() => true, () => false), `pnpm dev's ${n} failures are a plan`);
    await g.page.waitForFunction(() => !document.querySelector("#demo-side main [data-current] [data-streaming]"), null, { timeout: 15_000 }).catch(() => {});
    const steps = () => plan.locator("li[data-step]").evaluateAll((ls) => ls.map((l) => l.getAttribute("data-step")));
    t.eq((await steps()).length, asks.length, `${asks.length} steps`);
    for (const [i, ask] of asks.entries()) {
      const h = await plan.locator("li[aria-current] [data-phase]").first().elementHandle();
      const was = (await steps())[i];
      await (await h.$("button")).click();
      if (ask) {
        await g.page.waitForTimeout(450);
        g.confirmed++;
        await (await h.$("button")).click();
      }
      await g.page.waitForFunction(([k, w]) => document.querySelectorAll("#demo-side main [data-current] [data-wat-plan] li[data-step]")[k]?.getAttribute("data-step") !== w, [i, was], { timeout: 15_000 }).catch(() => {});
      if (i === 0) await plan.locator("[data-wat-skip]").click();
    }
    t.eq(await steps(), ["marked", ...asks.slice(1).map(() => "done")], "the copy is marked by the person; every change ran");
    const ready = await g.page.waitForFunction(() => /\[server\] ready/.test(document.body.innerText) && /\[worker\] ready/.test(document.body.innerText), null, { timeout: 15_000 }).then(() => true, () => false);
    t.ok(ready, "pnpm dev runs again in the terminal and both services start");
    await g.page.goto(back);
    await g.page.waitForFunction(() => !!window.__watGallery?.calls, null, { timeout: 10_000 });
  });
}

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
const tryIt = (page, name) => page.getByRole("navigation", { name: "New in wat 0.1.2" }).getByRole("button", { name }).click();
// 0.1.3's chips: RELEASE_0_1_3 is on (apps/web-demo/src/landing/release.ts); ?next, the preview before it was, still shows them
const onNext = (g, fn, size) => onDemo(g, fn, size, "?next&recorded&theme=light");
const tryNew = (page, name) => page.getByRole("navigation", { name: "New in wat 0.1.3" }).getByRole("button", { name }).click();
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
  });
});

flow("demo: Claude Code's force push is asked about in the panel; the safe version, Deny and Allow once each tell the agent", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    for (const [pick, title, said] of [
      ["[data-wat-guard-safe]", "The safe version, then", /git branch kept\/main-9f3c2ab origin\/main && git push --force-with-lease origin main[\s\S]*forced update[\s\S]*on a branch here, kept\/main-9f3c2ab/],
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
        t.eq(seen, [true, true, true], `at ${size.width}×${size.height} the safe version, Deny and Allow once are all in view without scrolling`);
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
      await page.getByRole("navigation", { name: "Bad moments to try" }).getByRole("button", { name: "Port 3000 is taken" }).click();
      await page.waitForTimeout(1500);
      t.eq(await errorsShown(page), 1, `${at}: and so does the Port 3000 chip`);
    }, size);
  }
});

flow("demo: on a phone the terminal is on top and the panel is a sheet under it; the chips scroll sideways", [], async (t, g) => {
  await onDemo(g, async (page, side) => {
    await page.locator(".demo-line .term-duck").click();
    await side.getByRole("button", { name: /^Stop it and rerun/ }).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);
    const term = await page.locator(".demo-term").boundingBox();
    const sheet = await side.boundingBox();
    t.ok(sheet.y >= term.y + term.height && sheet.height > term.height && Math.abs(sheet.width - term.width) < 2, `the sheet is under the terminal, as wide, and taller (${JSON.stringify([term, sheet])})`);
    t.ok(term.height >= 130, "the terminal keeps its tabs and last lines");
    t.eq(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "nothing overflows the page sideways");
    t.eq(await page.locator(".demo-chips").evaluateAll((ns) => ns.every((n) => getComputedStyle(n).overflowX === "auto")), true, "each row of chips is one row that can scroll");
    t.eq(await page.getByRole("navigation", { name: "New in wat 0.1.3" }).evaluate((n) => n.scrollWidth > n.clientWidth), true, "and a row too long for the phone does (0.1.3's five)");
  }, { width: 390, height: 844 });
});

flow("demo: 0.1.3 stays: its chips are the third row, and the landing page lists it", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const rows = await page.locator("nav.demo-chips").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
    t.eq(rows, ["New in wat 0.1.5", "New in wat 0.1.4", "New in wat 0.1.3", "New in wat 0.1.2", "Bad moments to try"], "0.1.3's row comes after 0.1.5's and 0.1.4's, and the others stay");
    t.eq(await page.getByRole("navigation", { name: "New in wat 0.1.3" }).getByRole("button").allInnerTexts(), ["Draw my git", "wat if git push --force", "Codex resets your work", "How wat knows", "A screen that updates itself"], "five chips");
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

flow("demo: wat if git push --force is drawn with no model; it names Rae's 3 commits and copies the safe version", [], async (t, g) => {
  await onNext(g, async (page, side) => {
    await tryNew(page, "wat if git push --force");
    t.ok(await side.locator("[data-wat-if]").waitFor({ timeout: 6000 }).then(() => true, () => false), "the WhatIf screen");
    t.ok(/api \$ wat if git push --force/.test(await termText(page)), "typed in the api tab");
    t.ok(!/Recorded response|Live/.test(await side.locator("footer").innerText()), "no model was asked for it");
    const main = (await side.locator("main").innerText()).replace(/\s+/g, " ");
    t.ok(/Rae's 3 commits would be gone from origin\/main/.test(main), "it says whose commits would go");
    const copy = side.getByRole("button", { name: /^Copy the safe version/ });
    t.ok((await copy.count()) === 1, "one button: copy the safe version");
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
      t.ok(/Stash first, then reset\s*\$ git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1/.test(await side.locator("main").innerText()), "the safe version stashes first, as the agent's tab will say");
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
const tryNext = (page, name) => page.getByRole("navigation", { name: "New in wat 0.1.4" }).getByRole("button", { name }).click();
/** A busy machine, on purpose: the window takes focus (the panel's keys wait 400 ms), then the page
 *  is busy past that wait, and the next key arrives before the wait's own timer runs. That key finds
 *  the wait over and redraws the panel on its way through the listeners (useWindowKey, keys.ts). */
async function busyKeys(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < 700);
    }, 0);
  });
  await page.waitForTimeout(100);
}

flow("demo: 0.1.4 stays: its chips are the second row, and the landing page lists it second", [], async (t, g) => {
  await onDemo(g, async (page) => {
    const rows = await page.locator("nav.demo-chips").evaluateAll((ns) => ns.map((n) => n.getAttribute("aria-label")));
    t.eq(rows, ["New in wat 0.1.5", "New in wat 0.1.4", "New in wat 0.1.3", "New in wat 0.1.2", "Bad moments to try"], "0.1.4's row comes after 0.1.5's and the others stay");
    t.eq(await page.getByRole("navigation", { name: "New in wat 0.1.4" }).getByRole("button").allInnerTexts(), ["Show me my agents", "A key in an agent's settings"], "two chips");
  });
  const back = g.page.url();
  try {
    const origin = new URL(back).origin;
    await g.page.goto(`${origin}/landing.html`);
    await g.page.waitForSelector("#how");
    t.eq(await g.page.locator("main.col > section").evaluateAll((ns) => ns.map((n) => n.id)).then((ids) => ids.slice(0, 4)), ["new-0-1-5", "new-0-1-4", "new-0-1-3", "new"], "New in 0.1.4 comes second, under 0.1.5's and above 0.1.3's and 0.1.2's");
    t.ok((await g.page.locator("#new-0-1-4 li").count()) >= 3, "and lists what it adds");
    // The scroll duck: one layer that never takes a click, sitting in the icon at the top, with a stop at each part of the page.
    await g.page.waitForFunction(() => !!document.querySelector(".duck-layer")?.dataset.stops, null, { timeout: 5000 });
    const duck = await g.page.locator(".duck-layer").evaluate((n) => ({ stops: n.dataset.stops.split(" "), at: n.dataset.at, events: getComputedStyle(n).pointerEvents }));
    t.ok(["home", "film", "download", "new-0-1-5", "new-0-1-4", "new-0-1-3", "how", "safety", "closing", "footer"].every((s) => duck.stops.includes(s)), `the duck has a stop at each part of the page (${duck.stops.join(" ")})`);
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
    t.eq(await side.locator("[data-key-stamp]").count(), 1, "one KEY SAVED stamp");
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
    t.eq(await side.locator("main [data-current] [data-key-stamp]").getAttribute("href"), `#${await keys.getAttribute("id")}`, "the stamp links to this screen's keys, not an older screen's");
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

/* AgentsMap: wat show me my agents */
const AGENTS_API_AUTH = "/Users/sam/code/api-auth";
/** The RunButton called `name` on one agent's card (by pid) or one key's card (by data-key id). */
const agentRun = async (g, where, name) => g.screen.locator(where).getByRole("button", { name }).locator("xpath=ancestor::*[@data-phase][1]").elementHandle();
const saidBy = async (h) => (await h.$eval("button", (b) => b.innerText)).replace(/\s+/g, " ");
const keyIdOf = async (g, rel) => (await g.machine()).crew.keys.find((k) => k.rel === rel)?.id;

flow("agents: the screen reads what runs and draws one red line, between the two agents that changed the same file", [], async (t, g) => {
  t.ok(await g.sees("3 agents at work"), "the title counts them");
  t.ok(await g.sees("Claude Code and Codex both changed src/auth/session.ts."), "the lede names the clash");
  t.eq(await g.screen.locator("svg[data-links]").getAttribute("data-links"), "1", "one line in the margin");
  t.eq(await g.screen.locator("[data-agent-clash]").allInnerTexts(), ["Codex changed src/auth/session.ts too.", "Claude Code changed src/auth/session.ts too."], "each card of the two says so, naming the other");
  t.eq(await g.screen.locator("[data-agent='61377'] [data-agent-clash]").count(), 0, "Gemini CLI's card has no clash");
  t.eq(await g.screen.locator("[data-key-stamp]").count(), 1, "one KEY SAVED stamp, on the card whose folder has the keys");
  t.eq(await g.screen.locator("[data-agent='52114'] [data-key-stamp]").count(), 1, "on Claude Code's card (api)");
  t.ok(await g.screen.locator("[data-agent='58830'] [data-writing]").isVisible(), "Codex is writing files now");
  const guard = g.screen.locator("[data-agent='52114'] [data-agent-guard]");
  t.eq((await guard.innerText()).replace(/\s+/g, " "), "Today the guard asked you about one of its commands, and you gave it the safe version instead: git push --force origin feat/checkout", "Claude Code's card says what the guard asked about today");
  t.eq(await guard.getAttribute("data-agent-guard"), "safe", "(and how it ended)");
  t.eq(await g.screen.locator("[data-agent-guard]").count(), 1, "the guard asked the others nothing, and their cards say nothing about it");
  const reads = (await g.calls()).map((c) => c.tool);
  t.ok(reads.includes("agents_list") && reads.includes("agent_keys"), `it read agents_list and agent_keys (${reads.join(", ")})`);
  t.eq((await g.mutations()).length, 0, "nothing changed");
});

flow("agents: Save its work asks, then copies that agent's uncommitted files to a new branch; its folder is untouched", [["agents", "Save its work"]], async (t, g) => {
  const h = await agentRun(g, "[data-agent='58830']", "Save its work");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Copy 3 uncommitted files to a new branch?"), `it asks what it copies (${said})`);
  t.ok(said.includes("Codex keeps working; its folder isn't touched"), `and says the agent isn't disturbed (${said})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("work_save");
  t.eq(call?.args, { path: AGENTS_API_AUTH, agent: "Codex" }, "work_save copies Codex's folder, by Codex's name");
  await g.waitPhase(h, "done");
  const label = await saidBy(h);
  t.ok(/^Saved to wat\/saved\/codex-\d{8}-\d{6}$/.test(label.trim()), `the button names the branch (${label})`);
  const m = await g.machine();
  t.eq(m.crew.agents.find((a) => a.pid === 58830)?.uncommittedFiles.length, 3, "Codex's 3 files are still uncommitted in its folder");
  t.eq(m.crew.saved.length, 1, "one branch was made");
  t.eq(m.crew.agents.length, 3, "every agent still runs");
});

flow("agents: Stop asks, naming the agent and its pid, then stops exactly it; its card and the red line go", [["agents", "Stop"]], async (t, g) => {
  const h = await agentRun(g, "[data-agent='58830']", "Stop");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Stop Codex in api-auth?") && said.includes("pid 58830"), `it names the agent, its folder and pid (${said})`);
  t.eq((await g.calls("process_kill")).length, 0, "nothing stopped yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("process_kill");
  t.eq(call?.args, { pid: 58830 }, "process_kill stops Codex's pid");
  await g.page.waitForFunction(() => /2 agents at work/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  const m = await g.machine();
  t.eq(m.crew.agents.map((a) => a.pid), [52114, 61377], "only Codex stopped");
  t.eq(m.ports.map((p) => p.pid), [48211, 61904, 60233, 1877], "no server was touched");
  await g.page.waitForFunction(() => !document.querySelector("main [data-current] svg[data-links]"), null, { timeout: 6000 }).catch(() => {});
  t.eq(await g.screen.locator("svg[data-links]").count(), 0, "the red line is gone with it");
  t.eq(await g.screen.locator("[data-agent-clash]").count(), 0, "and no card says there's a clash");
});

flow("agents: Take it out of the file asks, then takes out only that saved approval; the key's card goes", [["agents", "Take it out of the file"]], async (t, g) => {
  const id = await keyIdOf(g, ".claude/settings.local.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Take it out of the file");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Take this approval out of settings.local.json?"), `it names the file (${said})`);
  t.ok(said.includes("wat keeps a copy"), `and says wat keeps a copy (${said})`);
  t.eq((await g.mutations()).length, 0, "nothing ran yet");
  await beat(g);
  await g.press(h);
  const call = await g.settled("agent_key_remove");
  t.eq(call?.args, { file: "/Users/sam/code/api/.claude/settings.local.json", id }, "agent_key_remove takes out that key, in that file");
  t.ok(call?.ok, "it worked");
  await g.page.waitForFunction((k) => !document.querySelector(`main [data-current] [data-key='${k}']:not(.wat-row-out)`), id, { timeout: 10_000 });
  t.eq((await g.machine()).crew.keys.map((k) => k.rel), [".mcp.json"], "only that key is out");
  t.ok(await g.sees("1 key saved in agent settings."), "the lede counts one key now");
});

flow("agents: Stop tracking the file asks, then untracks and ignores it; the pushed key still says it has left the machine", [["agents", "Stop tracking the file"]], async (t, g) => {
  const id = await keyIdOf(g, ".mcp.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Stop tracking the file");
  await g.press(h);
  t.eq(await g.phase(h), "confirm", "the first press only asks");
  const said = await saidBy(h);
  t.ok(said.includes("Stop tracking .mcp.json and ignore it?") && said.includes("the file stays on disk"), `it says what changes (${said})`);
  await beat(g);
  await g.press(h);
  await g.settled("gitignore_add");
  const muts = await g.mutations();
  t.eq(muts.map((c) => c.tool), ["git_untrack", "gitignore_add"], "untrack, then ignore");
  t.has(muts[0]?.args, { repo: API, path: ".mcp.json" }, "git_untrack args");
  t.has(muts[1]?.args, { repo: API, pattern: ".mcp.json" }, "gitignore_add args");
  await g.waitPhase(h, "done").catch(() => {});
  const m = await g.machine();
  t.ok(m.repos[API].ignore.includes(".mcp.json"), ".mcp.json is in api's .gitignore");
  t.eq(m.crew.keys.find((k) => k.rel === ".mcp.json")?.git, "pushed", "the key is still in a pushed commit");
  await g.page.waitForFunction(() => !/Stop tracking the file/.test(document.querySelector("main [data-current] [data-git=pushed]")?.textContent ?? "x"), null, { timeout: 8000 }).catch(() => {});
  t.ok(await g.screen.locator(`[data-key='${id}']`).getByText("it has left this machine. Replace it.", { exact: false }).isVisible(), "the card still says to replace it");
  t.eq(await g.screen.locator(`[data-key='${id}']`).getByRole("button", { name: "Stop tracking the file" }).count(), 0, "and no longer offers to stop tracking it");
});

flow("agents: Add it to .gitignore adds that one file, and the key's card says git ignores it now", [["agents", "Add it to .gitignore"]], async (t, g) => {
  const id = await keyIdOf(g, ".claude/settings.local.json");
  const h = await agentRun(g, `[data-key='${id}']`, "Add it to .gitignore");
  await g.press(h);
  const call = await g.settled("gitignore_add");
  t.eq(call?.args, { repo: API, pattern: ".claude/settings.local.json" }, "gitignore_add adds exactly that file");
  t.eq((await g.mutations()).length, 1, "nothing else ran");
  await g.page.waitForFunction((k) => /git ignores this file/.test(document.querySelector(`main [data-current] [data-key='${k}']`)?.textContent ?? ""), id, { timeout: 8000 }).catch(() => {});
  t.ok(await g.screen.locator(`[data-key='${id}']`).getByText("git ignores this file, so it stays on this machine.").isVisible(), "the card says git ignores it now");
  t.ok(await g.sees("1 key saved in agent settings."), "an ignored key isn't counted in the lede");
});

flow("agents: Replace it at opens that site's keys page, asks nothing, changes nothing", [["agents", /^Replace it at /]], async (t, g) => {
  await g.screen.getByRole("button", { name: "Replace it at GitHub" }).click();
  const c = await g.settled("key_page_open");
  t.eq(c?.args, { site: "GitHub" }, "key_page_open args");
  t.eq(c?.result?.url ?? (await g.calls("key_page_open"))[0]?.result?.url, "https://github.com/settings/tokens", "GitHub's tokens page");
  await g.screen.getByRole("button", { name: "Replace it at Anthropic" }).click();
  const a = await g.settled("key_page_open", 2);
  t.eq(a?.args, { site: "Anthropic" }, "the other key's own site");
  t.eq((await g.mutations()).map((m) => m.tool), ["key_page_open", "key_page_open"], "nothing else ran");
});

flow("agents: Save its work fails, the card says why and offers Try again; nothing was copied", [], async (t, g) => {
  const h = await agentRun(g, "[data-agent='61377']", "Save its work");
  await g.press(h);
  await beat(g);
  await g.press(h);
  await g.waitPhase(h, "error");
  t.ok(await g.sees("work_save failed on the demo machine (simulated)."), "the failure is on the screen");
  t.ok(await g.screen.locator("[data-agent='61377']").getByRole("button", { name: "Try again" }).isVisible(), "Try again, on that card");
  t.ok(await g.screen.locator("[data-agent='61377']").getByText("Gemini CLI", { exact: true }).isVisible(), "the card still says whose it is");
  t.eq((await g.machine()).crew.saved.length, 0, "no branch was made");
}).query = "&fail-tool=work_save";

flow("agents: an agent that ends by itself leaves its card on the next read; the others stay", [], async (t, g) => {
  await g.page.evaluate(() => {
    const crew = window.__watGallery.machine.crew;
    crew.agents = crew.agents.filter((a) => a.pid !== 61377);
  });
  await g.page.clock.runFor(6000);
  await g.page.waitForFunction(() => /2 agents at work/.test(document.querySelector("main [data-current]")?.textContent ?? ""), null, { timeout: 10_000 });
  t.eq(await g.screen.locator("[data-agent]:not(.wat-row-out)").count(), 2, "two cards");
  t.eq((await g.mutations()).length, 0, "wat changed nothing");
});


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

/* ───────────── run ───────────── */

(async () => {
  const t0 = Date.now();
  const demo = await startDemo();
  const browser = await chromium.launch();
  const results = [];
  try {
    // The gallery says which examples exist.
    const probe = await browser.newPage();
    await probe.goto(`${demo.url}/?gallery&idle`);
    const IDS = await probe.evaluate(() => window.__watGallery.ids);
    await probe.close();
    // A flow is on the screen its name starts with ("disk: …").
    for (const f of FLOWS) f.id ??= f.name.split(":")[0];
    let list = [...drawFlows(IDS), ...FLOWS];
    if (words.length) list = list.filter((f) => words.some((w) => f.name.includes(w)));
    if (!list.length) throw new Error(`no flow matches ${words.join(" ")}`);
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });

    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(JOBS, list.length) }, async () => {
        while (next < list.length) {
          const f = list[next++];
          const t = new Check();
          const started = Date.now();
          let g;
          try {
            g = await open(browser, demo.url, f.id, f.query ?? "");
            await f.fn(t, g);
            if (g.errors.length) t.ok(false, `page error: ${g.errors[0]}`);
            // Every flow, whatever it is about: no destructive tool ran without a press on a
            // confirm step. No exceptions: stopping a process asks too.
            const { calls, tools } = await g.probe();
            const destructive = new Set(tools.filter((x) => x.destructive).map((x) => x.name));
            const ran = calls.filter((c) => destructive.has(c.tool));
            t.ok(ran.length <= g.confirmed, `${ran.map((c) => c.tool).join(", ")} ran ${ran.length} time(s) after ${g.confirmed} confirmed press(es)`);
          } catch (e) {
            t.fails.push(`threw: ${e.message.split("\n")[0]}`);
          }
          if (t.fails.length && g) await g.page.screenshot({ path: path.join(OUT, `${f.name.replace(/[^\w.-]+/g, "_").slice(0, 90)}.png`) }).catch(() => {});
          await g?.close().catch(() => {});
          results.push({ name: f.name, fails: t.fails, count: t.count, ms: Date.now() - started });
          console.log(`${t.fails.length ? "FAIL" : "pass"}  ${f.name}  (${t.count} checks, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
          for (const m of t.fails) console.log(`        - ${m}`);
        }
      }),
    );

    // Coverage: every action button any screen shows is pressed by some flow above.
    if (!words.length) {
      const covered = FLOWS.flatMap((f) => f.covers);
      const missing = [];
      let seen = 0;
      await Promise.all(
        IDS.map(async (id) => {
          const g = await open(browser, demo.url, id);
          // Drawn buttons (InkBox: run buttons, Home rows, choices) and PortMap's Open links.
          const labels = await g.screen.locator("button.isolate, button[aria-label^='Open localhost']").evaluateAll((els) =>
            els.filter((e) => e.offsetParent !== null).map((e) => e.getAttribute("aria-label") || e.textContent.replace("↵", "").trim()),
          );
          // (the field guide only reads: its pages have entries to unfold, no action buttons; so does a
          // `wat if` with nothing safer to offer, and what runs here in a folder that runs nothing)
          const reading = (await g.screen.locator("[data-wat-guide]").count()) > 0 || ((await g.screen.locator("[data-wat-if]").count()) > 0 && !(await g.screen.locator("[data-wat-if-safe]").count())) || ((await g.screen.locator("[data-runs-here]").count()) > 0 && !(await g.screen.locator("[data-run]").count()));
          await g.close();
          seen += new Set(labels).size;
          if (!labels.length && !reading) missing.push(`${id}: no action buttons found at all (has the markup changed?)`);
          for (const l of new Set(labels)) if (!covered.some(([cid, want]) => cid === id && (want instanceof RegExp ? want.test(l) : l.startsWith(want)))) missing.push(`${id}: "${l}"`);
        }),
      );
      missing.sort();
      const name = `coverage: all ${seen} distinct action buttons on ${IDS.length} screens have a flow`;
      results.push({ name, fails: missing.map((m) => `no flow presses ${m}`), count: 1 });
      console.log(`${missing.length ? "FAIL" : "pass"}  ${name}`);
      for (const m of missing) console.log(`        - no flow presses ${m}`);
    }
  } finally {
    await browser.close();
    await demo.stop();
  }
  const failed = results.filter((r) => r.fails.length);
  const checks = results.reduce((s, r) => s + r.count, 0);
  console.log(`\nflows: ${results.length - failed.length}/${results.length} pass (${checks} checks) in ${((Date.now() - t0) / 1000).toFixed(1)}s${failed.length ? `; screenshots of failures in ${path.relative(process.cwd(), OUT)}` : ""}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(`flows: ${e.stack || e.message}`);
  process.exit(2);
});
