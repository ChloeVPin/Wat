// End-to-end on a real machine: builds the demo playground in a temp dir, starts the real
// Electron panel with the real tools, drives it with the real `wat` CLI, clicks the buttons
// and checks the machine actually changed.
//
//   pnpm --filter @wat/panel build && xvfb-run -a node evals/electron-e2e.cjs
//
// Uses the local mock model unless WAT_BASE_URL/WAT_API_KEY/WAT_MODEL are already set.
// Everything (playground, WAT_HOME, HOME, Trash) lives under one temp dir and is removed after.
const { _electron } = require("playwright");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");

const ROOT = path.resolve(__dirname, "..");
const PANEL = path.join(ROOT, "apps/panel");
const CLI = path.join(ROOT, "packages/cli/bin/wat.mjs");
const SHOTS = path.join(__dirname, "screenshots");
const KEEP = process.argv.includes("--keep");

const freePort = () =>
  new Promise((res) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const portOpen = (port) =>
  new Promise((res) => {
    const c = net.connect(port, "127.0.0.1");
    c.on("connect", () => (c.destroy(), res(true)));
    c.on("error", () => res(false));
  });

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wat-e2e-"));
  const DEMO = path.join(tmp, "wat-demo");
  const HOME = path.join(tmp, "home");
  const WAT_HOME = path.join(tmp, "wathome");
  fs.mkdirSync(HOME, { recursive: true });
  const demoPort = await freePort();
  const mockPort = await freePort();
  const live = process.env.WAT_API_KEY && process.env.WAT_BASE_URL;
  const env = {
    ...process.env,
    WAT_HOME, WAT_ROOTS: DEMO, WAT_DEMO_DIR: DEMO, WAT_DEMO_PORT: String(demoPort),
    ...(live ? {} : { WAT_BASE_URL: `http://127.0.0.1:${mockPort}/v1`, WAT_API_KEY: "mock", WAT_MODEL: "mock" }),
    GIT_AUTHOR_NAME: "wat demo", GIT_AUTHOR_EMAIL: "demo@example.invalid", GIT_COMMITTER_NAME: "wat demo", GIT_COMMITTER_EMAIL: "demo@example.invalid",
  };
  // The panel and its tools run with a sandboxed HOME, so the Trash and caches are the temp dir's.
  const appEnv = { ...env, HOME, XDG_DATA_HOME: path.join(HOME, ".local/share") };

  let mock, app, tmuxSession;
  try {
    const setup = spawnSync("bash", [path.join(ROOT, "scripts/demo-setup.sh")], { env, encoding: "utf8" });
    check("demo playground builds", setup.status === 0, setup.status ? setup.stderr.slice(-300) : `port ${demoPort}`);
    check("old-landing squats on the port", await portOpen(demoPort));

    if (!live) {
      mock = spawn(path.join(ROOT, "evals/node_modules/.bin/tsx"), ["mock-model.ts"], { cwd: __dirname, env: { ...env, PORT: String(mockPort) }, stdio: ["ignore", "pipe", "pipe"] });
      for (let i = 0; i < 40 && !(await portOpen(mockPort)); i++) await sleep(250);
    }

    app = await _electron.launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox"], env: appEnv });
    if (process.env.WAT_DEBUG) app.process().stdout.on("data", (d) => process.stdout.write(String(d).split("\n").map((l) => (l ? `  main: ${l}` : l)).join("\n")));
    const win = await app.firstWindow();
    win.on("console", (m) => m.type() === "error" && console.log("  renderer:", m.text().replace(/\s+/g, " ").slice(0, 400)));
    const runtime = path.join(WAT_HOME, "runtime.json");
    for (let i = 0; i < 40 && !fs.existsSync(runtime); i++) await sleep(250);
    const mode = fs.existsSync(runtime) ? (fs.statSync(runtime).mode & 0o777).toString(8) : "missing";
    check("bridge writes runtime.json, mode 600", mode === "600", mode);

    // The failure nudge: a command fails in a real interactive bash with the real hook; the duck in
    // the menu bar notices it (by the history id the hook sent) and nothing opens or takes focus.
    const duck = () => app.evaluate(() => globalThis.__watTrayNotice ?? null);
    spawnSync("bash", ["--norc", "--noprofile", "-i"], {
      input: `eval "$('${process.execPath}' '${CLI}' init bash)"\nls /no/such/dir-for-the-duck\n`,
      env: { ...env, HOME }, encoding: "utf8", timeout: 15000,
    });
    let noticed = null;
    for (let i = 0; i < 20 && !(noticed = await duck()); i++) await sleep(150);
    const opened = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()));
    check("a failed command nudges the duck; the panel stays shut", noticed?.cmd === "ls /no/such/dir-for-the-duck" && noticed.exit === 2 && !opened, JSON.stringify(noticed));

    const wat = (args, cwd, extra = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, ...extra }, encoding: "utf8", timeout: 30000 });
    const shot = (name) => win.screenshot({ path: path.join(SHOTS, `electron-${name}.png`) });

    // 1. Port taken, typed in a real tmux pane: `npm run dev` fails, `wat` shows the fix, one
    //    click kills the squatter and types the command back into the same pane.
    const newApp = path.join(DEMO, "new-app");
    const session = `wat-e2e-${process.pid}`;
    tmuxSession = session;
    const tmux = (...a) => spawnSync("tmux", a, { env, encoding: "utf8" });
    tmux("new-session", "-d", "-s", session, "-x", "160", "-y", "48", "-c", newApp, "bash --norc --noprofile");
    const type = (line) => tmux("send-keys", "-t", session, "-l", "--", line).status === 0 && tmux("send-keys", "-t", session, "Enter");
    type(`export PORT=${demoPort}; wat() { "${process.execPath}" "${CLI}" "$@"; }; clear`);
    await sleep(400);
    type("wat run -- npm run dev");
    for (let i = 0; i < 40 && !/EADDRINUSE/.test(tmux("capture-pane", "-p", "-t", session).stdout); i++) await sleep(250);
    check("npm run dev fails in the pane", /EADDRINUSE/.test(tmux("capture-pane", "-p", "-t", session).stdout));
    type("wat");
    await sleep(1500);
    const paneText = () => tmux("capture-pane", "-p", "-t", session).stdout;
    check("wat reaches the panel", /panel/.test(paneText()), paneText().trim().split("\n").pop());
    check("opening the panel clears the duck's notice", (await duck()) === null);
    const kill = win.getByRole("button", { name: /Kill it and rerun/ });
    await kill.waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(1200);
    await shot("1-port");
    check("FixCard shows Kill it and rerun", await kill.isVisible().catch(() => false));
    const oldPid = Number(fs.readFileSync(path.join(DEMO, ".pids"), "utf8").split("\n").find((l) => l.includes("old-landing"))?.split("\t")[0] || 0);
    await kill.click().catch(() => {});
    await sleep(5000);
    await shot("2-port-fixed");
    let oldAlive = false;
    try { process.kill(oldPid, 0); oldAlive = true; } catch {}
    check("old-landing was stopped", oldPid > 0 && !oldAlive, `pid ${oldPid}`);
    let body = "";
    for (let i = 0; i < 20 && !/new-app/.test(body); i++) {
      body = await fetch(`http://127.0.0.1:${demoPort}/`).then((r) => r.text()).catch(() => "");
      if (!/new-app/.test(body)) await sleep(250);
    }
    check("npm run dev was typed back into the pane", /npm run dev[\s\S]*npm run dev/.test(paneText()));
    check("new-app now serves the port", /new-app/.test(body));

    // 2. Committed .env: undo, untrack, ignore.
    const api = path.join(DEMO, "api");
    wat(["undo my last commit"], api);
    const undo = win.getByRole("button", { name: /Undo commit, keep changes/ });
    await undo.waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(1200);
    await shot("3-env");
    await undo.click().catch(() => {});
    await sleep(3000);
    await shot("4-env-undone");
    const head = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: api, encoding: "utf8" }).stdout.trim();
    const tracked = spawnSync("git", ["ls-files", ".env"], { cwd: api, encoding: "utf8" }).stdout.trim();
    const ignore = fs.existsSync(path.join(api, ".gitignore")) ? fs.readFileSync(path.join(api, ".gitignore"), "utf8") : "";
    check("ship it commit is gone", head !== "ship it", head);
    check(".env untracked and ignored, file kept", !tracked && /^\.env$/m.test(ignore) && fs.existsSync(path.join(api, ".env")));

    // 3. Disk: two clicks move stale junk to the (sandboxed) Trash.
    wat(["what's eating my disk"], api);
    const free = win.getByRole("button", { name: /^Free / });
    await free.waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(1500);
    await shot("5-disk");
    await free.click().catch(() => {});
    await sleep(600);
    await shot("6-disk-confirm");
    await win.getByRole("button", { name: /to the Trash\?/ }).click().catch(() => {});
    await sleep(3500);
    await shot("7-disk-freed");
    const trash = path.join(HOME, ".local/share/Trash/files");
    const trashed = fs.existsSync(trash) ? fs.readdirSync(trash).length : 0;
    check("stale folders are in the Trash, nothing deleted", trashed > 0, `${trashed} in Trash`);

    // 4. Home: nothing failing.
    wat([], HOME);
    await win.getByText(/All quiet|servers? running/).first().waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(1500);
    await shot("8-home");

    // 5. Settings bridge: a key goes in and never comes back out; at rest it is encrypted, 0600.
    const KEY = `sk-e2e-${require("node:crypto").randomBytes(16).toString("hex")}`;
    const ai = await win.evaluate(async (key) => {
      const w = window.wat;
      const set = await w.setKey({ preset: "anthropic" }, key);
      const prov = await w.setProvider({ kind: "api", preset: "anthropic", model: "claude-e2e" });
      const bad = await w.setProvider({ kind: "acp", agent: "/bin/sh" });
      return { set, prov, bad, state: await w.getProviderState(), presets: await w.listPresets(), agents: await w.detectAgents(), keys: Object.keys(w) };
    }, KEY);
    check(
      "settings: a key goes in and never comes back to the renderer",
      ai.set.ok && ai.prov.ok && !ai.bad.ok && ai.presets.find((p) => p.id === "anthropic")?.keySet && !JSON.stringify(ai).includes(KEY.slice(7)) && !ai.keys.some((k) => /getkey|secret/i.test(k)),
      `${ai.presets.length} presets, ${ai.agents.length} agents known, source ${ai.state.source}`,
    );
    const secretsFile = path.join(WAT_HOME, "secrets.json");
    const secretsMode = fs.existsSync(secretsFile) ? (fs.statSync(secretsFile).mode & 0o777).toString(8) : "missing";
    check("secrets.json is 0600 and holds no plaintext key", secretsMode === "600" && !fs.readFileSync(secretsFile, "utf8").includes(KEY.slice(7)), secretsMode);

    // 6. An ACP agent instead of an API: the real app starts a (scripted) signed-in agent, which
    //    gets no fs/terminal capability, has its fs/terminal requests refused, and still draws the screen.
    await app.close().catch(() => {});
    const agentBin = path.join(tmp, "agent-bin");
    fs.mkdirSync(agentBin, { recursive: true });
    fs.writeFileSync(path.join(agentBin, "claude-agent-acp"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(PANEL, "src/main/ai/test/fake-acp-agent.mjs")}" "$@"\n`, { mode: 0o755 });
    const agentLog = path.join(tmp, "agent.jsonl");
    const chooser = [
      "root = Screen([pick])",
      'pick = Chooser("Clean up what?", [a, b])',
      'a = Choice("Disk space", "Find stale build output to move to the Trash.", "what\'s eating my disk")',
      'b = Choice("Old branches", "List branches already merged into main.", "which branches can I delete")',
    ].join("\n");
    const acpEnv = { ...appEnv, PATH: `${agentBin}${path.delimiter}${appEnv.PATH}`, FAKE_ACP_MODE: "fs", FAKE_ACP_LOG: agentLog, FAKE_ACP_PROGRAM: chooser };
    for (const k of ["WAT_BASE_URL", "WAT_API_KEY", "WAT_MODEL"]) delete acpEnv[k];
    app = await _electron.launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox"], env: acpEnv });
    const win2 = await app.firstWindow();
    for (let i = 0; i < 40 && !fs.existsSync(runtime); i++) await sleep(250);
    const chosen = await win2.evaluate(() => window.wat.setProvider({ kind: "acp", agent: "claude" }));
    wat(["clean up"], HOME, { WAT_BASE_URL: "", WAT_API_KEY: "", WAT_MODEL: "" });
    await win2.getByText("Clean up what?").waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(800);
    await win2.screenshot({ path: path.join(SHOTS, "electron-9-acp.png") });
    check("an ACP agent's screen renders in the real app", chosen.ok && (await win2.getByText("Clean up what?").isVisible().catch(() => false)), chosen.ok ? "" : chosen.message);
    const agentMsgs = fs.existsSync(agentLog) ? fs.readFileSync(agentLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    const init = agentMsgs.find((m) => m.received?.method === "initialize")?.received.params;
    const answers = ["fsAnswer", "fsWriteAnswer", "terminalAnswer"].map((k) => agentMsgs.find((m) => m[k])?.[k]);
    const newSession = agentMsgs.find((m) => m.received?.method === "session/new")?.received.params;
    check(
      "the agent got no fs/terminal access, an empty cwd and no MCP servers",
      !!init && init.clientCapabilities.fs.readTextFile === false && init.clientCapabilities.terminal === false &&
        answers.every((a) => a && a.error && a.result === undefined) && newSession?.mcpServers.length === 0 && /wat-acp-/.test(newSession?.cwd ?? ""),
      `${agentMsgs.length} messages logged`,
    );
  } catch (e) {
    check("no crash", false, e.stack?.split("\n").slice(0, 3).join(" | "));
  } finally {
    await app?.close().catch(() => {});
    if (tmuxSession) spawnSync("tmux", ["kill-session", "-t", tmuxSession]);
    mock?.kill();
    spawnSync("bash", [path.join(ROOT, "scripts/demo-reset.sh")], { env });
    if (!KEEP) fs.rmSync(tmp, { recursive: true, force: true });
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed${KEEP ? `, kept ${tmp}` : ""}`);
    process.exit(failed ? 1 : 0);
  }
})();
