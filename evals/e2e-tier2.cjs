// End-to-end for the agent guard, the services strip, `wat run this` and share cards: the real
// Electron app with wat's terminal open, real shells, the real `wat` CLI. electron-e2e.cjs runs
// these after its own; alone (to work on one of them):
//
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a node evals/e2e-tier2.cjs [--only=guard,services,runthis,share,knows,agents]
//
// WAT_SHOTS_DIR=<dir> keeps the screenshots; WAT_E2E_SCALE=2 takes them at 2x (needs a screen
// twice as big: xvfb-run -s "-screen 0 2560x1600x24").
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");

const ROOT = path.resolve(__dirname, "..");
const PANEL = path.join(ROOT, "apps/panel");
const CLI = path.join(ROOT, "packages/cli/bin/wat.mjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000, every = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
};
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "wat demo", GIT_AUTHOR_EMAIL: "demo@example.invalid", GIT_COMMITTER_NAME: "wat demo", GIT_COMMITTER_EMAIL: "demo@example.invalid", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });

/** Run the real CLI; resolves with its exit code and output once it ends. `child` is there to wait on meanwhile. */
function cli(args, { env, cwd, input } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.end(input ?? "");
  const done = new Promise((res) => child.on("close", (code) => res({ code, stdout, stderr })));
  return { child, done, ended: () => child.exitCode !== null };
}

module.exports = async function tier2(ctx) {
  const { launch, check, tmp, env, mockPort, SHOTS, freePort, portOpen, lendKeychains, only = null } = ctx;
  const wants = (name) => !only || only.includes(name);
  const scale = Number(process.env.WAT_E2E_SCALE) || 1;
  const shot = async (page, name) => page?.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {});
  /** The whole terminal window: the terminal's page with the docked panel's page laid over it where it sits (each is a page of its own). */
  const shotWindow = async (h, name) => {
    try {
      const { PNG } = require("pngjs");
      const base = PNG.sync.read(await h.term.screenshot());
      const st = await h.state();
      const dock = st.dock.open && st.dock.bounds ? await h.dock() : null;
      if (dock) {
        const over = PNG.sync.read(await dock.screenshot());
        const k = base.width / st.dock.content.width;
        PNG.bitblt(over, base, 0, 0, Math.min(over.width, base.width - Math.round(st.dock.bounds.x * k)), Math.min(over.height, base.height), Math.round(st.dock.bounds.x * k), Math.round(st.dock.bounds.y * k));
      }
      fs.writeFileSync(path.join(SHOTS, `${name}.png`), PNG.sync.write(base));
    } catch {
      /* a picture, not a check */
    }
  };

  /** One app with wat's terminal open in `cwd`, and the handles the checks need. */
  async function open(name, { cwd, home, config = {}, extraEnv = {}, width = 760, height = 560 }) {
    const watHome = path.join(tmp, `${name}-wathome`), userData = path.join(tmp, `${name}-userdata`);
    fs.mkdirSync(watHome, { recursive: true });
    fs.writeFileSync(path.join(watHome, "terminal.json"), JSON.stringify({ bounds: { x: 20, y: 20, width, height }, cwd }));
    fs.writeFileSync(path.join(watHome, "config.json"), JSON.stringify({ terminal: { ...config } }));
    if (!fs.existsSync(path.join(home, ".bashrc"))) {
      fs.writeFileSync(path.join(home, ".bashrc"), "PS1='\\W $ '\n");
      fs.writeFileSync(path.join(home, ".bash_profile"), "[ -r ~/.bashrc ] && . ~/.bashrc\n");
    }
    const appEnv = { ...env, HOME: home, XDG_DATA_HOME: path.join(home, ".local/share"), XDG_CONFIG_HOME: path.join(home, ".config"), WAT_HOME: watHome, WAT_ROOTS: home, WAT_DOWNLOADS: path.join(home, "Downloads"), SHELL: "/bin/bash", WAT_NO_MOTION: "1", WAT_BASE_URL: `http://127.0.0.1:${mockPort}/v1`, WAT_API_KEY: "mock", WAT_MODEL: "mock", GIT_CONFIG_GLOBAL: "/dev/null", ...extraEnv };
    for (const k of ["TMUX", "TMUX_PANE", "VISUAL", "WAT_TERMINAL_SESSION", "CLAUDE_CONFIG_DIR"]) delete appEnv[k];
    const app = await launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox", "--terminal", `--user-data-dir=${userData}`, ...(scale !== 1 ? [`--force-device-scale-factor=${scale}`] : [])], env: appEnv });
    // WAT_DEBUG=1: the app's own log (each screen's outcome, each tool call) beside the checks.
    if (process.env.WAT_DEBUG) app.process().stdout?.on("data", (d) => process.stdout.write(String(d).split("\n").filter((l) => l.startsWith("[wat]")).map((l) => `  ${l.slice(0, 700)}\n`).join("")));
    const term = await until(() => app.windows().find((w) => w.url().endsWith("terminal.html")), 15000);
    if (!term) throw new Error("no terminal window");
    await term.waitForFunction(() => document.documentElement.dataset.watReady === "1", null, { timeout: 15000 });
    await term.waitForFunction(() => document.documentElement.dataset.watPrompt === "1", null, { timeout: 15000 }).catch(() => {});
    await until(() => fs.existsSync(path.join(watHome, "runtime.json")), 10000);
    const h = {
      app, term, watHome, appEnv,
      /** the env an agent in some other terminal has: this wat, none of its terminal's ids */
      outside: { ...appEnv },
      state: () => app.evaluate(() => ({ sessions: globalThis.__watTerminal.sessions(), dock: globalThis.__watTerminal.dock(), guard: globalThis.__watGuard?.() ?? null })),
      screen: () => term.evaluate(() => window.__watTerm.text()),
      key: async (line) => { await term.evaluate(() => window.__watTerm.term.focus()); await term.keyboard.type(line, { delay: 3 }); await term.keyboard.press("Enter"); },
      atPrompt: () => term.waitForFunction(() => document.documentElement.dataset.watPrompt === "1" && !document.documentElement.dataset.watRunning, null, { timeout: 15000 }).catch(() => {}),
      dock: () => until(async () => { for (const w of app.windows()) if (w.url().endsWith("index.html") && (await w.evaluate(() => !!window.wat?.docked).catch(() => false))) return w; return null; }, 8000),
      float: () => until(async () => { for (const w of app.windows()) if (w.url().endsWith("index.html") && (await w.evaluate(() => !!window.wat && !window.wat.docked).catch(() => false))) return w; return null; }, 8000),
      wins: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), top: w.isAlwaysOnTop(), focused: w.isFocused() }))),
      entry: (command) => until(async () => (await h.state()).sessions.flatMap((s) => s.entries).find((e) => e.command === command && e.exitCode !== null), 15000),
      closeDock: async () => { const d = await h.dock(); await d?.locator("[data-wat-close]").click().catch(() => {}); await until(async () => !(await h.state()).dock.open, 5000); await sleep(250); },
      close: () => app.close().catch(() => {}),
    };
    return h;
  }

  // ── 7a. The agent guard ────────────────────────────────────────────────────────────────────
  // A fake agent (the real `wat guard hook claude`, fed what Claude Code's PreToolUse hook sends)
  // wants a force push, a reset, an rm -rf. wat shows what each would do, from this repo; the
  // click is the answer the agent reads. No click, or no wat: "ask", never "allow".
  if (wants("guard")) {
    const home = path.join(tmp, "guard-home");
    const repo = path.join(home, "code", "shop");
    fs.mkdirSync(repo, { recursive: true });
    lendKeychains(home);
    // A clone whose remote has a commit this branch doesn't: the one a force push would drop.
    git(home, "init", "-q", "--bare", "-b", "main", path.join(home, "shop.git"));
    git(repo, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(repo, "cart.js"), "export const cart = [];\n");
    fs.writeFileSync(path.join(repo, "checkout.js"), "export const pay = () => 1;\n");
    fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules\ndist\n");
    git(repo, "add", "."); git(repo, "commit", "-qm", "Start the shop");
    git(repo, "remote", "add", "origin", path.join(home, "shop.git"));
    git(repo, "push", "-q", "-u", "origin", "main");
    fs.writeFileSync(path.join(repo, "coupons.js"), "export const coupons = {};\n");
    git(repo, "add", "."); git(repo, "commit", "-qm", "Add coupons (from a teammate)");
    git(repo, "push", "-q", "origin", "main");
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    fs.writeFileSync(path.join(repo, "cart.js"), "export const cart = [];\nexport const total = () => 0;\n");
    git(repo, "commit", "-qam", "Cart total");
    // uncommitted work, and the folders an agent likes to delete
    fs.writeFileSync(path.join(repo, "checkout.js"), "export const pay = () => 2;\n");
    fs.writeFileSync(path.join(repo, "cart.js"), "export const cart = [];\nexport const total = () => 42;\n");
    fs.writeFileSync(path.join(repo, "notes.md"), "ship friday\n");
    fs.mkdirSync(path.join(repo, "node_modules", "left-pad"), { recursive: true });
    fs.writeFileSync(path.join(repo, "node_modules", "left-pad", "index.js"), "module.exports = (s) => s;\n".repeat(400));
    fs.mkdirSync(path.join(repo, "dist"));
    fs.writeFileSync(path.join(repo, "dist", "app.js"), "x".repeat(20000));
    fs.mkdirSync(path.join(repo, "uploads"));
    fs.writeFileSync(path.join(repo, "uploads", "receipt-1.pdf"), "pdf".repeat(3000));
    fs.writeFileSync(path.join(repo, "uploads", "receipt-2.pdf"), "pdf".repeat(3000));
    const hookIn = (command) => JSON.stringify({ session_id: "agent-1", transcript_path: "/dev/null", cwd: repo, permission_mode: "default", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command, description: "from the e2e" }, tool_use_id: "toolu_1" });
    const decisionOf = (r) => { try { return JSON.parse(r.stdout).hookSpecificOutput; } catch { return null; } };
    const SECRET = "ghp_e2eGuardSecret0123456789abcdefghijkl";

    // wat not running: the hook hands the question back at once.
    {
      const none = path.join(tmp, "guard-no-wat");
      fs.mkdirSync(none, { recursive: true });
      const t0 = Date.now();
      const r = await cli(["guard", "hook", "claude"], { env: { ...env, HOME: home, WAT_HOME: none }, input: hookIn("git push --force origin main") }).done;
      const d = decisionOf(r);
      check("guard: with wat not running the hook answers ask, at once", r.code === 0 && d?.permissionDecision === "ask" && d.hookEventName === "PreToolUse" && Date.now() - t0 < 5000, `${d?.permissionDecision}: ${d?.permissionDecisionReason}`);
      const quiet = await cli(["guard", "hook", "claude"], { env: { ...env, HOME: home, WAT_HOME: none }, input: hookIn("git status && npm test") }).done;
      check("guard: a command that isn't risky gets no answer and no screen", quiet.code === 0 && quiet.stdout === "" && quiet.stderr === "", JSON.stringify(quiet));
    }

    // (the agents' own config folders are this HOME's, never the developer's)
    const h = await open("guard", { cwd: repo, home, config: { guardTimeoutSec: 5 }, extraEnv: { CLAUDE_CONFIG_DIR: "", CODEX_HOME: "", COPILOT_HOME: "", GEMINI_CLI_HOME: "" } });
    try {
      const headBefore = git(repo, "rev-parse", "HEAD").stdout.trim();
      const remoteBefore = git(path.join(home, "shop.git"), "rev-parse", "main").stdout.trim();

      // 1. An agent in some other terminal: the floating panel, without the keys. Deny.
      let run = cli(["guard", "hook", "claude"], { env: h.outside, input: hookIn(`GITHUB_TOKEN=${SECRET} git push --force origin main`) });
      const float = await h.float();
      await float.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      const text1 = await float.evaluate(() => document.querySelector("[data-wat-guard]")?.innerText ?? "");
      const w1 = await h.wins();
      check(
        "guard: a force push from an agent elsewhere opens the floating panel with what it would do, read from this clone",
        /Claude Code wants to run this/.test(text1) && /Force push to origin\/main/.test(text1) && /Add coupons \(from a teammate\)/.test(text1) && /wat did not fetch/.test(text1) && /--force-with-lease/.test(text1) && w1.some((w) => w.top && w.visible),
        text1.replace(/\s+/g, " ").slice(0, 200),
      );
      check("guard: the screen never shows a secret typed on the command line, and the agent is still waiting", !text1.includes(SECRET) && /GITHUB_TOKEN=/.test(text1) && !run.ended(), text1.match(/GITHUB_TOKEN=\S*/)?.[0] ?? "");
      check("guard: the question takes no keys: the panel is shown, not focused", !w1.find((w) => w.top)?.focused, JSON.stringify(w1));
      await sleep(500);
      await shot(float, "guard-force-push");
      await float.locator("[data-wat-guard-deny]").click();
      let r = await run.done;
      let d = decisionOf(r);
      check("guard: Deny answers deny, with a reason the agent can read", r.code === 0 && d?.permissionDecision === "deny" && /^The user denied this in wat: it would overwrite origin\/main and drop 1 commit/.test(d.permissionDecisionReason), d?.permissionDecisionReason);
      check("guard: nothing ran: the branch and the remote are where they were", git(repo, "rev-parse", "HEAD").stdout.trim() === headBefore && git(path.join(home, "shop.git"), "rev-parse", "main").stdout.trim() === remoteBefore);
      const told = await float.evaluate(() => document.querySelector("[data-wat-guard]")?.getAttribute("data-wat-guard"));
      check("guard: the panel says what it told the agent", told === "deny" && /Nothing ran/.test(await float.evaluate(() => document.body.innerText)));
      await float.locator("[data-wat-guard-done]").click().catch(() => {});

      // 2. No click: after the timeout (5 s here, 60 by default) the answer is ask.
      const t0 = Date.now();
      run = cli(["guard", "hook", "claude"], { env: h.outside, input: hookIn("git reset --hard HEAD~1") });
      await float.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      const text2 = await float.evaluate(() => document.querySelector("[data-wat-guard]")?.innerText ?? "");
      r = await run.done;
      d = decisionOf(r);
      const took = Date.now() - t0;
      check("guard: a reset shows the uncommitted files it would discard", /cart\.js/.test(text2) && /checkout\.js/.test(text2) && /Stash first/.test(text2), text2.replace(/\s+/g, " ").slice(0, 160));
      check("guard: no answer within the timeout is ask, never allow", d?.permissionDecision === "ask" && /no answer in 5 s/.test(d.permissionDecisionReason) && took >= 4500 && took < 15000, `${d?.permissionDecision} after ${took} ms`);
      await float.locator("[data-wat-guard=timeout]").waitFor({ timeout: 5000 }).catch(() => {});
      const late = await float.evaluate(() => window.wat.guard.answer("g_x", "allow")).catch(() => "threw");
      check("guard: the panel says it was handed back, and a late click allows nothing", (await float.locator("[data-wat-guard=timeout]").count()) === 1 && late === false, String(late));
      await float.locator("[data-wat-guard-done]").click().catch(() => {});
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isAlwaysOnTop())?.hide());

      // 3. The agent runs in wat's own terminal: the question docks in that window. The safe version.
      fs.writeFileSync(path.join(repo, ".ask.json"), hookIn("git push -f origin main"));
      await h.key("wat guard hook claude < .ask.json > .answer.json");
      const dock = await h.dock();
      await dock.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      const w3 = await h.wins();
      const st3 = await h.state();
      check("guard: asked from wat's terminal, the question docks in that window; the floating panel stays away", st3.dock.open && !!st3.guard?.dock && !st3.guard.float && !w3.some((w) => w.top && w.visible), JSON.stringify({ dock: st3.dock.open, wins: w3 }));
      const reach = { dock: await dock.evaluate(() => ({ pty: "watTerm" in window, guard: typeof window.wat?.guard?.answer })), term: await h.term.evaluate(() => ({ panel: "wat" in window, keys: Object.keys(window.watTerm).filter((k) => /guard/i.test(k)) })) };
      check("guard: only the panel's page can answer; the terminal's page has no guard API, the panel's none to the pty", !reach.dock.pty && reach.dock.guard === "function" && !reach.term.panel && reach.term.keys.length === 0, JSON.stringify(reach));
      await sleep(500); // (a click in the first 400 ms of a question answers nothing: it was on its way before the question was)
      await dock.locator("[data-wat-guard-safe]").click();
      await h.entry("wat guard hook claude < .ask.json > .answer.json");
      const safe = decisionOf({ stdout: fs.readFileSync(path.join(repo, ".answer.json"), "utf8") });
      check("guard: the safe version answers deny and tells the agent the exact command to run instead: the commit it would drop kept on a branch first", safe?.permissionDecision === "deny" && /run this instead: git branch kept\/main-[0-9a-f]{7} origin\/main && git push --force-with-lease origin main$/.test(safe.permissionDecisionReason), safe?.permissionDecisionReason);
      await dock.locator("[data-wat-guard=safe]").waitFor({ timeout: 5000 }).catch(() => {});
      await sleep(500);
      await shotWindow(h, "guard-safe-version-window");
      await shot(dock, "guard-safe-version");
      await dock.locator("[data-wat-guard-done]").click().catch(() => {});

      // 4. rm -rf through the generic command: what is in each folder, and which are low stakes. Allow.
      await h.key("wat guard -- rm -rf node_modules dist uploads; echo guard=$?");
      await dock.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      const text4 = await dock.evaluate(() => document.querySelector("[data-wat-guard]")?.innerText ?? "");
      check(
        "guard: rm -rf shows each folder: how much is in it, where it is, whether git ignores it; and offers the Trash",
        /node_modules[\s\S]*ignored by git/.test(text4) && /uploads[\s\S]*2 files[\s\S]*not tracked by git/.test(text4) && /Move to the Trash instead/.test(text4) && /An agent wants to run this/.test(text4),
        text4.replace(/\s+/g, " ").slice(0, 220),
      );
      await sleep(500);
      await shot(dock, "guard-rm-rf");
      await shotWindow(h, "guard-rm-rf-window");
      await dock.locator("[data-wat-guard-allow]").click();
      const ran4 = await h.entry("wat guard -- rm -rf node_modules dist uploads; echo guard=$?");
      check("guard: Allow lets that one command through (exit 0), and wat itself deleted nothing", /guard=0/.test(ran4?.output ?? "") && fs.existsSync(path.join(repo, "uploads", "receipt-1.pdf")) && fs.existsSync(path.join(repo, "node_modules")), ran4?.output);
      await dock.locator("[data-wat-guard-done]").click().catch(() => {});
      // …and the next one is asked about again: closing the panel is not an answer.
      await h.key("wat guard -- rm -rf uploads; echo guard=$?");
      await dock.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      await dock.locator("[data-wat-close]").click().catch(() => {});
      const ran5 = await h.entry("wat guard -- rm -rf uploads; echo guard=$?");
      check("guard: an earlier Allow allows nothing later, and closing the panel hands the question back (exit 3)", /guard=3/.test(ran5?.output ?? "") && /asked here instead/.test(ran5?.output ?? ""), ran5?.output);
      await h.key("wat guard -- sudo chmod -R 777 /; echo guard=$?");
      await dock.locator("[data-wat-guard=asking]").waitFor({ timeout: 10000 }).catch(() => {});
      const text5 = await dock.evaluate(() => document.querySelector("[data-wat-guard]")?.innerText ?? "");
      await sleep(500);
      await dock.locator("[data-wat-guard-deny]").click();
      const ran5b = await h.entry("wat guard -- sudo chmod -R 777 /; echo guard=$?");
      check("guard: a chmod -R of the whole disk has no safe version on offer; denied is exit 2 with the reason on stderr", /Deny/.test(text5) && !/instead/.test(text5.split("Deny")[0].split("\n").slice(-4).join(" ")) && /guard=2/.test(ran5b?.output ?? "") && /The user denied this in wat/.test(ran5b?.output ?? ""), ran5b?.output);
      await dock.locator("[data-wat-guard-done]").click().catch(() => {});

      // 5. The Trash instead of rm -rf: the safe command the agent is told to run really is safe.
      await h.key("wat trash -- uploads; echo trash=$?");
      const ran6 = await h.entry("wat trash -- uploads; echo trash=$?");
      const trashed = process.platform === "darwin" ? !fs.existsSync(path.join(repo, "uploads")) : fs.existsSync(path.join(home, ".local/share/Trash/files/uploads/receipt-1.pdf"));
      check("guard: `wat trash --`, the safe version of rm -rf, moves the folder to the Trash where it can be put back", /trash=0/.test(ran6?.output ?? "") && !fs.existsSync(path.join(repo, "uploads")) && trashed, ran6?.output);

      // What the agents screen will say the guard asked today: one line per question from an agent wat
      // can name (the generic `wat guard --` asks for "an agent", and isn't written), redacted, private.
      const logFile = path.join(h.watHome, "guard-log.jsonl");
      const logged = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
      const lines = logged.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
      check(
        "guard: each Claude Code question is written down for the agents screen: its folder, the command as the panel showed it, how it ended; never the secret",
        lines.map((l) => `${l.agent} ${l.end}`).join(", ") === "claude denied, claude handed-back, claude safe" &&
          lines.every((l) => l.cwd === fs.realpathSync(repo)) &&
          /^GITHUB_TOKEN=\[redacted:[a-z-]+\] git push --force origin main$/.test(lines[0]?.command ?? "") &&
          lines[2]?.command === "git push -f origin main" &&
          !logged.includes(SECRET) &&
          (fs.statSync(logFile).mode & 0o777) === 0o600,
        lines.map((l) => `${l.end}: ${l.command}`).join(" | "),
      );

      // 6. Settings: the hook goes into Claude Code's settings only after the file and the JSON were shown, and comes out exactly.
      const claude = path.join(home, ".claude", "settings.json");
      fs.mkdirSync(path.dirname(claude), { recursive: true });
      const before = JSON.stringify({ model: "sonnet", permissions: { allow: ["Bash(npm test:*)"] }, hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "npx prettier --check ." }] }] } }, null, 2) + "\n";
      fs.writeFileSync(claude, before);
      await dock.locator('button[aria-label^="Settings"]').click().catch(() => {});
      const setup = dock.locator('[data-guard-agent="claude"]');
      await setup.waitFor({ timeout: 8000 }).catch(() => {});
      await setup.scrollIntoViewIfNeeded().catch(() => {});
      const off = await setup.getAttribute("data-guard-setup").catch(() => null);
      await setup.locator("[data-guard-open]").click().catch(() => {});
      await setup.locator("[data-guard-snippet]").waitFor({ timeout: 5000 }).catch(() => {});
      const shown = await setup.innerText().catch(() => "");
      const snippet = await setup.locator("[data-guard-snippet]").innerText().catch(() => "");
      check(
        "guard setup: Settings names the file and shows the exact JSON before anything is written",
        off === "off" && /~\/\.claude\/settings\.json/.test(shown) && /"matcher": "Bash"/.test(snippet) && /wat\.mjs'? guard hook claude"/.test(snippet) && /"timeout": 330/.test(snippet) && fs.readFileSync(claude, "utf8") === before,
        snippet.replace(/\s+/g, " ").slice(0, 160),
      );
      await sleep(400);
      await shot(dock, "guard-settings-asking");
      await setup.locator("[data-guard-go]").click().catch(() => {});
      await dock.locator('[data-guard-agent="claude"][data-guard-setup=on]').waitFor({ timeout: 5000 }).catch(() => {});
      const added = JSON.parse(fs.readFileSync(claude, "utf8"));
      const ours = added.hooks.PreToolUse.filter((x) => x.hooks.some((k) => / guard hook claude$/.test(k.command)));
      check(
        "guard setup: the click adds one hook beside what was there, and the command in it is this wat's",
        added.model === "sonnet" && added.permissions.allow.length === 1 && added.hooks.PreToolUse.length === 2 && added.hooks.PreToolUse[0].hooks[0].command === "npx prettier --check ." && ours.length === 1 && ours[0].matcher === "Bash" && ours[0].hooks[0].timeout === 330,
        JSON.stringify(ours),
      );
      // The installed command works as Claude Code would run it: sh -c, the JSON on stdin.
      {
        const hook = ours[0]?.hooks[0]?.command ?? "false";
        const p = spawn("sh", ["-c", hook], { env: h.outside, cwd: repo, stdio: ["pipe", "pipe", "pipe"] });
        let out = "";
        p.stdout.on("data", (x) => (out += x));
        p.stdin.end(hookIn("ls -la"));
        const code = await new Promise((res) => p.on("close", res));
        check("guard setup: the installed hook command runs, and stays quiet for a safe command", code === 0 && out === "", `exit ${code} ${out}`);
      }
      await sleep(300);
      await shot(dock, "guard-settings-on");
      await setup.locator("[data-guard-remove]").click().catch(() => {});
      const asksRemove = await setup.locator("[data-guard-asking=remove]").innerText({ timeout: 3000 }).catch(() => "");
      const still = fs.readFileSync(claude, "utf8").includes("guard hook claude");
      await setup.locator("[data-guard-go]").click().catch(() => {});
      await dock.locator('[data-guard-agent="claude"][data-guard-setup=off]').waitFor({ timeout: 5000 }).catch(() => {});
      check("guard setup: Remove asks first, then takes out exactly what was added: the file is byte for byte what it was", /Nothing else in the file changes/.test(asksRemove) && still && fs.readFileSync(claude, "utf8") === before, asksRemove.replace(/\s+/g, " ").slice(0, 80));

      // 7. The other agents: a row each. Codex's says to trust the hook in /hooks; Copilot's is a file of wat's own, which Remove takes away again.
      const agents = await dock.locator("[data-guard-agent]").evaluateAll((els) => els.map((el) => el.getAttribute("data-guard-agent")));
      check("guard setup: one row per agent", agents.join(" ") === "claude codex copilot gemini cursor", agents.join(" "));
      const row = (id, state = "") => dock.locator(`[data-guard-agent="${id}"]${state}`);
      await row("codex").locator("[data-guard-open]").click().catch(() => {});
      await row("codex").locator("[data-guard-go]").click().catch(() => {});
      await row("codex", "[data-guard-setup=on]").waitFor({ timeout: 5000 }).catch(() => {});
      const codexSays = await row("codex").innerText().catch(() => "");
      const codexFile = path.join(home, ".codex", "hooks.json");
      const codexHook = fs.existsSync(codexFile) ? JSON.parse(fs.readFileSync(codexFile, "utf8")).hooks?.PreToolUse?.[0] : null;
      check("guard setup: Codex's hook goes in ~/.codex/hooks.json, and Settings says to trust it in /hooks", /~\/\.codex\/hooks\.json/.test(codexSays) && /open \/hooks in Codex/.test(codexSays) && codexHook?.matcher === "Bash" && / guard hook codex$/.test(codexHook?.hooks?.[0]?.command), codexSays.replace(/\s+/g, " ").slice(0, 160));
      const copilotFile = path.join(home, ".copilot", "hooks", "wat-guard.json");
      await row("copilot").locator("[data-guard-open]").click().catch(() => {});
      const copilotAsks = await row("copilot").locator("[data-guard-asking=add]").innerText({ timeout: 3000 }).catch(() => "");
      await row("copilot").locator("[data-guard-go]").click().catch(() => {});
      await row("copilot", "[data-guard-setup=on]").waitFor({ timeout: 5000 }).catch(() => {});
      const copilotHook = fs.existsSync(copilotFile) ? JSON.parse(fs.readFileSync(copilotFile, "utf8")) : null;
      await dock.locator('section[aria-label="Guard coding agents"]').evaluate((el) => el.scrollIntoView({ block: "end" })).catch(() => {});
      await sleep(300);
      await shot(dock, "guard-settings-agents");
      await row("copilot").locator("[data-guard-remove]").click().catch(() => {});
      const copilotRemove = await row("copilot").locator("[data-guard-asking=remove]").innerText({ timeout: 3000 }).catch(() => "");
      await row("copilot").locator("[data-guard-go]").click().catch(() => {});
      await row("copilot", "[data-guard-setup=off]").waitFor({ timeout: 5000 }).catch(() => {});
      check(
        "guard setup: Copilot's hook is a file of wat's own: shown, added, and removed whole",
        /~\/\.copilot\/hooks\/wat-guard\.json, a new file/.test(copilotAsks) && copilotHook?.version === 1 && / guard hook copilot$/.test(copilotHook?.hooks?.preToolUse?.[0]?.bash) && /Only wat's hook is in it/.test(copilotRemove) && !fs.existsSync(copilotFile),
        `${copilotAsks.replace(/\s+/g, " ").slice(0, 80)} | ${copilotRemove.replace(/\s+/g, " ").slice(0, 80)}`,
      );
    } finally {
      await h.close();
    }
  }

  // ── 7b. The services strip ─────────────────────────────────────────────────────────────────
  // Two servers started in two tabs become two chips with their ports. One crashes (its chip
  // says so, with the exit code and a duck); Restart types its command back after the click.
  // Stop goes through the panel's own confirm, which names the pid; then the chip says stopped.
  if (wants("services")) {
    const home = path.join(tmp, "services-home");
    const site = path.join(home, "code", "site"), api = path.join(home, "code", "api");
    fs.mkdirSync(site, { recursive: true });
    fs.mkdirSync(api, { recursive: true });
    lendKeychains(home);
    const p1 = await freePort(), p2 = await freePort();
    const server = (port) => `const http = require("node:http");\nhttp.createServer((q, r) => { if (q.url === "/crash") { r.end("bye"); console.error("Error: the database went away"); setTimeout(() => process.exit(3), 50); return; } r.end("ok"); }).listen(${port}, "127.0.0.1", () => console.log("listening on http://localhost:${port}"));\n`;
    fs.writeFileSync(path.join(site, "package.json"), JSON.stringify({ name: "site", private: true }));
    fs.writeFileSync(path.join(site, "server.js"), server(p1));
    fs.writeFileSync(path.join(api, "package.json"), JSON.stringify({ name: "api", private: true }));
    fs.writeFileSync(path.join(api, "server.js"), server(p2));
    const h = await open("services", { cwd: site, home, width: 900, height: 560 });
    const chips = () => h.term.evaluate(() => window.__watTerm.services());
    const chip = (name, f = () => true) => until(async () => (await chips()).find((c) => c.name === name && f(c)), 12000);
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const opened = await h.app.evaluate(({ shell }) => { try { globalThis.__opened = []; shell.openExternal = async (u) => void globalThis.__opened.push(u); return true; } catch { return false; } });
    try {
      const hiddenFirst = await h.term.evaluate(() => document.getElementById("services").hidden);
      const rows0 = await h.term.evaluate(() => window.__watTerm.term.rows);
      // (a plain `sleep` is no service: nothing listens, and its name says nothing)
      await h.key("sleep 2");
      await sleep(1500);
      const none = await chips();
      await h.atPrompt();
      await h.key("node server.js");
      const up1 = await chip("site", (c) => c.status === "up");
      const rows1 = await h.term.evaluate(() => window.__watTerm.term.rows);
      check("services: nothing running, no strip; a sleep is not a service", hiddenFirst && none.length === 0, JSON.stringify(none));
      check("services: a node server started in a tab shows as a chip with its port, up, by the folder's name", !!up1 && up1.port === p1 && /^site :\d+ up \d+s$/.test(up1.text) && up1.buttons.join() === "Open,Stop" && alive(up1.pid), JSON.stringify(up1 && { text: up1.text, buttons: up1.buttons, pid: up1.pid }));
      check("services: the terminal ends above the strip (it lost rows, nothing is covered)", rows1 < rows0, `${rows0} → ${rows1} rows`);
      // the second, in a second tab
      await h.term.keyboard.press(process.platform === "darwin" ? "Meta+t" : "Control+Shift+T");
      await until(async () => (await h.state()).sessions.length === 2, 8000);
      await h.term.waitForFunction(() => document.documentElement.dataset.watPrompt === "1", null, { timeout: 15000 }).catch(() => {});
      await h.key("cd ../api");
      await h.atPrompt();
      await h.key("node server.js");
      const up2 = await chip("api", (c) => c.status === "up");
      check("services: a second tab's server is a second chip", !!up2 && up2.port === p2 && (await chips()).length === 2, JSON.stringify((await chips()).map((c) => c.text)));
      const t0 = (await chips()).find((c) => c.name === "site").text;
      await sleep(2200);
      const t1 = (await chips()).find((c) => c.name === "site").text;
      check("services: the uptime counts on by itself", t0 !== t1 && /up \d+s/.test(t1), `${t0} → ${t1}`);
      // Open
      if (opened) {
        await h.term.locator('.chip[data-port="' + p1 + '"] .act.open').click();
        const urls = await until(async () => { const u = await h.app.evaluate(() => globalThis.__opened); return u.length ? u : null; }, 3000);
        check("services: Open opens http://localhost:<port> in the browser", JSON.stringify(urls) === JSON.stringify([`http://localhost:${p1}`]), JSON.stringify(urls));
      }
      // the page can name a chip and a button, nothing else
      const reach = { term: await h.term.evaluate(() => ({ panel: "wat" in window, service: typeof window.watTerm.service })), typedBefore: (await h.state()).sessions.flatMap((s) => s.entries).length };
      await h.term.evaluate(() => { window.watTerm.service("t_nope_1", "restart"); window.watTerm.service("rm -rf ~", "restart"); window.watTerm.service(window.__watTerm.services()[0].id, "restart"); window.watTerm.service(window.__watTerm.services()[0].id, "rm -rf ~"); });
      await sleep(600);
      check("services: the terminal's page has no panel API; a made-up chip, a made-up button, or Restart on a running one types nothing", !reach.term.panel && reach.term.service === "function" && (await h.state()).sessions.flatMap((s) => s.entries).length === reach.typedBefore && (await chips()).length === 2);
      // crash the api
      await fetch(`http://127.0.0.1:${p2}/crash`).catch(() => {});
      const crashed = await chip("api", (c) => c.status === "crashed");
      check("services: a crash shows on the chip with the exit code, a duck, and Restart", !!crashed && crashed.exitCode === 3 && /^api :\d+ crashed, exit 3$/.test(crashed.text) && crashed.duck && crashed.buttons.join() === "Restart,×" && (await chips()).find((c) => c.name === "site").status === "up", JSON.stringify(crashed && { text: crashed.text, buttons: crashed.buttons, duck: crashed.duck }));
      await sleep(400);
      await shot(h.term, "services-two-one-crashed");
      // the duck: the fix screen for that command
      await h.term.locator(".chip[data-status=crashed] .chip-duck").click();
      const dock = await h.dock();
      const fixOpen = await until(async () => (await h.state()).dock.open, 8000);
      await dock?.waitForFunction(() => document.body.innerText.length > 40, null, { timeout: 15000 }).catch(() => {});
      const noPty = await dock?.evaluate(() => !("watTerm" in window));
      check("services: the crashed chip's duck opens the panel on that command; the panel's page still has no pty API", !!fixOpen && noPty === true, (await dock?.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 90))) ?? "");
      await sleep(600);
      await shotWindow(h, "services-crashed-fix-window");
      await h.closeDock();
      // Restart: typed back into its tab, after the click
      const ranBefore = (await h.state()).sessions.flatMap((s) => s.entries).filter((e) => e.command === "node server.js").length;
      await h.term.locator(".chip[data-status=crashed] .act.restart").click();
      const again = await chip("api", (c) => c.status === "up");
      const st = await h.state();
      const ranAfter = st.sessions.flatMap((s) => s.entries).filter((e) => e.command === "node server.js").length;
      check("services: Restart types the same command back into that tab (once, visibly) and the chip is up again", !!again && again.port === p2 && ranAfter === ranBefore + 1 && (await chips()).length === 2 && /node server\.js[\s\S]*node server\.js/.test(await h.screen()), `${ranBefore} → ${ranAfter}`);
      // Stop: the panel asks first, naming the pid
      const site1 = (await chips()).find((c) => c.name === "site");
      await h.term.locator('.chip[data-port="' + p1 + '"] .act.stop').click();
      const dock2 = await h.dock();
      const stop = dock2.getByRole("button", { name: /Stop it/ }).first();
      await stop.waitFor({ timeout: 10000 }).catch(() => {});
      const screen = await dock2.evaluate(() => document.body.innerText);
      check("services: Stop opens the panel on who holds that port; nothing is stopped yet", new RegExp(`port ${p1}`).test(screen) && alive(site1.pid) && (await chips()).find((c) => c.name === "site").status === "up", screen.replace(/\s+/g, " ").slice(0, 100));
      await sleep(500);
      await stop.click().catch(() => {});
      const ask = dock2.getByRole("button", { name: /^Stop site/ });
      const askText = await ask.innerText({ timeout: 4000 }).catch(() => "");
      check("services: the confirm names the project and the pid, and still nothing is stopped", askText.includes(`pid ${site1.pid}`) && alive(site1.pid), askText.replace(/\s+/g, " "));
      await sleep(500);
      await shotWindow(h, "services-stop-confirm-window");
      await ask.click().catch(() => {});
      const stopped = await chip("site", (c) => c.status === "stopped");
      check("services: after the confirm the server is gone and its chip says stopped (not crashed), with Restart", !!stopped && !alive(site1.pid) && !(await portOpen(p1)) && stopped.buttons.join() === "Restart,×" && !stopped.duck, JSON.stringify({ chip: stopped && { text: stopped.text, buttons: stopped.buttons }, alive: alive(site1.pid), chips: (await chips()).map((c) => c.text), entries: (await h.state()).sessions.flatMap((x) => x.entries).map((e) => `${e.command}=${e.exitCode}`) }));
      await h.closeDock();
      await h.term.locator(".chip[data-status=stopped] .act.x").click();
      const left = await until(async () => { const c = await chips(); return c.length === 1 ? c : null; }, 5000);
      check("services: × dismisses a chip that ended", !!left && left[0].name === "api", JSON.stringify(left?.map((c) => c.text)));
      // Ctrl+C in the tab: you ended it yourself, the chip just goes, and so does the strip
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.press("Control+c");
      const gone = await until(async () => (await chips()).length === 0, 8000);
      check("services: a server you end with Ctrl+C leaves no chip, and the strip goes with the last one", !!gone && (await h.term.evaluate(() => document.getElementById("services").hidden && getComputedStyle(document.getElementById("stage")).getPropertyValue("--services").trim())) === "0px", JSON.stringify((await chips()).map((c) => c.text)));
    } finally {
      await h.close();
    }
  }

  // ── 7c. `wat run this` ─────────────────────────────────────────────────────────────────────
  // A repo with an .nvmrc, a package.json, an env example and a failing setup script. The plan is
  // read from those files alone; each step is typed into the terminal only after its click.
  if (wants("runthis")) {
    const home = path.join(tmp, "runthis-home");
    const repo = path.join(home, "code", "storefront");
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    lendKeychains(home);
    const SECRET = ["sk", "live", "e2eRunThisSecret0123456789abcd"].join("_");
    const port = await freePort();
    fs.writeFileSync(path.join(repo, ".nvmrc"), `${process.versions.node.split(".")[0]}\n`);
    fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "storefront", private: true, scripts: { setup: "node scripts/setup.js", dev: `node src/server.js ${port}` } }, null, 2));
    fs.writeFileSync(path.join(repo, "package-lock.json"), JSON.stringify({ name: "storefront", lockfileVersion: 3, requires: true, packages: { "": { name: "storefront" } } }));
    fs.writeFileSync(path.join(repo, ".env.example"), `DATABASE_URL=postgres://user:${SECRET}@localhost/shop\nSTRIPE_SECRET_KEY=${SECRET}\n`);
    fs.writeFileSync(path.join(repo, "notes.txt"), `not a manifest: ${SECRET}\n`);
    fs.mkdirSync(path.join(repo, "scripts"));
    fs.writeFileSync(path.join(repo, "scripts", "setup.js"), `console.error("Error: connect ECONNREFUSED 127.0.0.1:5432 (is the database up?)"); process.exit(1);\n`);
    fs.writeFileSync(path.join(repo, "src", "server.js"), `require("node:http").createServer((q, r) => r.end("ok")).listen(Number(process.argv[2]), "127.0.0.1", () => console.log("ready on http://localhost:" + process.argv[2]));\n`);
    const h = await open("runthis", { cwd: repo, home, width: 1180, height: 760 });
    const entries = async () => (await h.state()).sessions.flatMap((s) => s.entries);
    const stepsOf = (dock) => dock.evaluate(() => [...document.querySelectorAll("[data-wat-runthis-steps] > li")].map((li) => ({ id: li.dataset.stepId, kind: li.dataset.stepKind, state: li.dataset.step, current: li.getAttribute("aria-current") === "step", command: li.querySelector("[data-wat-runthis-command], code")?.textContent.replace(/^\$ /, "") ?? null })));
    const stepIs = (dock, kind, state) => until(async () => (await stepsOf(dock)).find((s) => s.kind === kind && s.state === state), 20000);
    try {
      const before = (await entries()).length;
      await h.key("wat run this");
      const dock = await h.dock();
      await dock.locator("[data-wat-runthis]").waitFor({ timeout: 15000 }).catch(() => {});
      await h.entry("wat run this");
      const text = await dock.evaluate(() => document.querySelector("[data-wat-runthis]")?.innerText ?? "");
      const steps = await stepsOf(dock);
      check(
        "run this: `wat run this` in a repo draws the plan from its manifest files: Node, install, env, setup, dev",
        /Run storefront/.test(text) && /Read from \.nvmrc, package\.json and \.env\.example in ~\/code\/storefront/.test(text) && steps.map((s) => s.kind).join() === "runtime,install,env,setup,dev" && steps.map((s) => s.command).join("|") === `nvm install|npm install|cp .env.example .env|npm run setup|npm run dev`.replace(/^nvm install/, steps[0].command ?? ""),
        JSON.stringify(steps.map((s) => `${s.kind}:${s.state}:${s.command}`)),
      );
      check("run this: the Node this machine already runs is ticked; the first open step is the install", steps[0].state === "fine" && steps[1].current && steps[1].state === "todo", JSON.stringify(steps.slice(0, 2)));
      const asked = await h.app.evaluate(() => globalThis.__watCatch?.().drawnAhead ?? 0);
      check("run this: nothing ran: the plan is on screen and the terminal has only the `wat run this` line", (await entries()).length === before + 1 && !fs.existsSync(path.join(repo, ".env")), `${(await entries()).length - before} command(s)`);
      const reach = { dock: await dock.evaluate(() => ({ pty: "watTerm" in window, run: typeof window.wat.runThis?.run })), term: await h.term.evaluate(() => ({ panel: "wat" in window, keys: Object.keys(window.watTerm).filter((k) => /run|plan/i.test(k)) })) };
      const bogus = await dock.evaluate(async () => [await window.wat.runThis.run("rt_1", "rm -rf ~"), await window.wat.runThis.run("rt_99", "s1"), await window.wat.runThis.run("rt_1", "s1; rm -rf ~")].map((r) => r.ok));
      await sleep(400);
      check("run this: the panel names a plan and a step, never a command: a made-up step types nothing; the terminal's page has no plan API", !reach.dock.pty && reach.dock.run === "function" && !reach.term.panel && reach.term.keys.length === 0 && bogus.every((ok) => ok === false) && (await entries()).length === before + 1, JSON.stringify({ reach, bogus }));
      await shot(dock, "runthis-plan");

      // one step, after its click, visibly in the tab
      await dock.locator("[data-wat-runthis-go]").click();
      const installed = await h.entry("npm install");
      await stepIs(dock, "install", "done");
      const screen1 = await h.screen();
      check("run this: a click on Install types `npm install` into the tab, where it shows; exit 0 ticks the step", installed?.exitCode === 0 && /\$ npm install/.test(screen1) && (await stepsOf(dock)).find((s) => s.kind === "install").state === "done" && (await entries()).filter((e) => e.command === "npm install").length === 1, screen1.split("\n").filter((l) => /npm install/.test(l)).join(" / "));
      // the env step: a file made by a command you clicked, with the example's own text
      await sleep(300);
      const envText = await dock.evaluate(() => document.querySelector("[data-wat-runthis]")?.innerText ?? "");
      check("run this: env files are read for their names only; no value and no other file's text reaches the panel", /2 names to fill in: DATABASE_URL and STRIPE_SECRET_KEY/.test(envText) && !(await dock.evaluate(() => document.documentElement.innerHTML)).includes(SECRET) && !envText.includes("postgres://"), envText.match(/\d names[^.]*/)?.[0] ?? "");
      await dock.locator("[data-wat-runthis-go]").click();
      await stepIs(dock, "env", "done");
      check("run this: the env step is the cp it shows; .env is the example, copied by the shell, not by wat", fs.existsSync(path.join(repo, ".env")) && fs.readFileSync(path.join(repo, ".env"), "utf8") === fs.readFileSync(path.join(repo, ".env.example"), "utf8") && !!(await h.entry("cp .env.example .env")));
      // a step that fails: the plan stops there and offers the fix screen
      await sleep(300);
      await dock.locator("[data-wat-runthis-go]").click();
      const failed = await stepIs(dock, "setup", "failed");
      const failText = await dock.locator("[data-wat-runthis-failed]").innerText({ timeout: 3000 }).catch(() => "");
      check("run this: a failed step is read from the terminal's log (exit 1); the plan stops there and nothing after it ran", !!failed && failed.current && /exit 1/.test(failText) && !(await entries()).some((e) => e.command === "npm run dev"), failText);
      await sleep(400);
      await shotWindow(h, "runthis-mid-run-window");
      await shot(dock, "runthis-failed-step");
      await dock.locator("[data-wat-runthis-fix]").click();
      await dock.locator("[data-wat-runthis]").waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await dock.waitForFunction(() => /npm run setup/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
      const fixText = await dock.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
      check("run this: \"see the fix\" opens the fix screen for that failed command", /npm run setup/.test(fixText) && !(await dock.locator("[data-wat-runthis]").count()) && (await h.app.evaluate(() => globalThis.__watCatch?.().drawnAhead ?? 0)) === asked, fixText.slice(0, 120));
      // asked again: what is done is ticked from the files; skip the failing step, start the dev server
      await h.closeDock();
      await h.atPrompt();
      await h.key("wat how do I run this");
      const dock2 = await h.dock();
      await dock2.locator("[data-wat-runthis]").waitFor({ timeout: 15000 }).catch(() => {});
      const steps2 = await stepsOf(dock2);
      check("run this: asked again (\"how do I run this\"), the .env that is now there is seen: that step starts ticked", steps2.find((s) => s.kind === "env").state === "fine" && steps2.find((s) => s.kind === "install").current, JSON.stringify(steps2.map((s) => `${s.kind}:${s.state}`)));
      await dock2.locator("[data-wat-runthis-skip]").click();
      await sleep(300);
      await dock2.locator("[data-wat-runthis-skip]").click();
      await sleep(300);
      await dock2.locator("[data-wat-runthis-go]").click();
      const running = await stepIs(dock2, "dev", "running");
      const chip = await until(async () => (await h.term.evaluate(() => window.__watTerm.services())).find((c) => c.port === port && c.status === "up"), 15000);
      check("run this: the dev step keeps running in the tab; its chip shows in the services strip with the port", !!running && !!chip && chip.name === "storefront" && (await portOpen(port)), JSON.stringify(chip && chip.text));
      await sleep(500);
      await shotWindow(h, "runthis-dev-running-window");
      // while it runs, another step's click types nothing
      await dock2.locator("li[data-step-kind=install] [data-wat-runthis-reopen]").click().catch(() => {});
      await sleep(300);
      const n1 = (await entries()).length;
      await dock2.locator("[data-wat-runthis-go]").click().catch(() => {});
      const busy = await dock2.locator("[data-wat-runthis-busy]").innerText({ timeout: 4000 }).catch(() => "");
      check("run this: while the tab runs something a click types nothing and says so", /running something/.test(busy) && (await entries()).length === n1, busy);
      await h.closeDock();
      await h.term.evaluate(() => window.__watTerm.term.focus());
      await h.term.keyboard.press("Control+c");
      await h.atPrompt();
      // the Ready screen's row
      await h.key("cd ../.. && wat run this");
      await h.entry("cd ../.. && wat run this");
      const dock3 = await h.dock();
      await sleep(1500);
      check("run this: in a folder with nothing wat knows how to run it is a question like any other (no plan screen)", (await dock3.locator("[data-wat-runthis]").count()) === 0);
    } finally {
      await h.close();
    }
  }

  // ── 7d. Share cards ────────────────────────────────────────────────────────────────────────
  // A port fix that worked offers "share card": the picture is shown first, then one click saves
  // a 1200×630 PNG to Downloads and copies it. What the card says is checked as data: no secret,
  // no home folder.
  if (wants("share")) {
    const home = path.join(tmp, "share-home");
    const repo = path.join(home, "code", "shop");
    fs.mkdirSync(repo, { recursive: true });
    lendKeychains(home);
    const SECRET = "ghp_e2eShareCardSecret0123456789abcdefgh";
    const port = await freePort();
    fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "shop", private: true }));
    fs.writeFileSync(path.join(repo, "server.js"), `require("node:http").createServer((q, r) => r.end("shop")).listen(${port}, "127.0.0.1", () => console.log("shop ready on http://localhost:${port}"));\n`);
    const oldDir = path.join(home, "code", "old-landing");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, "package.json"), JSON.stringify({ name: "old-landing" }));
    fs.writeFileSync(path.join(oldDir, "server.js"), `require("node:http").createServer((q, r) => r.end("old")).listen(${port}, "127.0.0.1");\n`);
    const holder = spawn(process.execPath, ["server.js"], { cwd: oldDir, stdio: "ignore" });
    for (let i = 0; i < 40 && !(await portOpen(port)); i++) await sleep(100);
    const h = await open("share", { cwd: repo, home, width: 1180, height: 760 });
    const serve = `API_TOKEN=${SECRET} node ${repo}/server.js`;
    const downloads = path.join(home, "Downloads");
    try {
      await h.key(serve);
      await h.entry(serve);
      await h.atPrompt();
      await h.key("wat");
      const dock = await h.dock();
      const stop = dock.getByRole("button", { name: /Stop it/ }).first();
      await stop.waitFor({ timeout: 20000 }).catch(() => {});
      check("share card: a screen that has fixed nothing offers no card", (await dock.locator("[data-wat-share-open]").count()) === 0);
      await sleep(600);
      await stop.click().catch(() => {});
      const ask = dock.getByRole("button", { name: /^Stop old-landing\?/ });
      await ask.waitFor({ timeout: 5000 }).catch(() => {});
      await sleep(600);
      await ask.click().catch(() => {});
      const link = dock.locator("[data-wat-share-open]");
      await link.waitFor({ timeout: 20000 }).catch(() => {});
      check("share card: once the fix worked, the screen offers \"share card\"", (await link.count()) === 1 && holder.signalCode !== null, `old-landing ${holder.signalCode ?? `alive: ${(await dock.evaluate(() => document.body.innerText).catch(() => "")).replace(/\s+/g, " ").slice(0, 400)}`}`);
      await sleep(1200);
      await link.click().catch(() => {});
      const preview = dock.locator("[data-wat-share=ready]");
      await preview.waitFor({ timeout: 15000 }).catch(() => {});
      const card = JSON.parse((await dock.locator("[data-wat-share-card]").getAttribute("data-wat-share-card").catch(() => null)) ?? "null");
      const said = card ? [card.label, card.problem, ...card.error, card.fixed, card.command, card.stamp ?? ""].join("\n") : "";
      const img = await dock.evaluate(() => { const i = document.querySelector("[data-wat-share-preview]"); return i ? { w: i.naturalWidth, h: i.naturalHeight } : null; });
      check("share card: the picture is shown before anything is saved, at 1200×630", !!card && img?.w === 1200 && img?.h === 630 && !fs.existsSync(downloads), JSON.stringify({ img, files: fs.existsSync(downloads) ? fs.readdirSync(downloads) : [] }));
      // The command must name the holder we started: a different pid would mean wat stopped the wrong
      // process. On failure, say who the named pid is.
      const cardPid = Number(/^kill (\d+) && /.exec(card?.command ?? "")?.[1]);
      const who = cardPid && cardPid !== holder.pid ? (spawnSync("ps", ["-o", "pid=,ppid=,command=", "-p", String(cardPid)], { encoding: "utf8" }).stdout || "gone").trim() : "";
      check("share card: it says what was wrong, what fixed it and the command", !!card && new RegExp(`Port ${port}`).test(card.problem) && card.error.join(" ").includes("EADDRINUSE") && card.fixed.length > 0 && card.command === `kill ${holder.pid} && API_TOKEN=… node ~/code/shop/server.js`, JSON.stringify({ card, holder: holder.pid, holderExit: holder.signalCode ?? holder.exitCode, named: who }));
      check("share card: no secret and no home folder in anything it says: the token is redacted", !!card && !said.includes(SECRET) && !said.includes(home) && !said.includes(os.userInfo().username + "/") && !/redacted/.test(card.command), card?.command);
      const where = await dock.locator("[data-wat-share-where]").innerText().catch(() => "");
      await sleep(500);
      await shot(dock, "share-card-preview");
      await shotWindow(h, "share-card-preview-window");
      const reach = { dock: await dock.evaluate(() => ({ pty: "watTerm" in window, save: typeof window.wat.share?.save })), term: await h.term.evaluate(() => ({ panel: "wat" in window, keys: Object.keys(window.watTerm).filter((k) => /share|save/i.test(k)) })) };
      const refused = await dock.evaluate(async () => [await window.wat.share.save(new TextEncoder().encode("#!/bin/sh\necho not a picture\n".repeat(4))), await window.wat.share.save("x")].map((r) => r.ok));
      check("share card: only the panel's page can save one, and only a card's PNG: anything else is refused and nothing is written", !reach.dock.pty && reach.dock.save === "function" && !reach.term.panel && reach.term.keys.length === 0 && refused.every((ok) => ok === false) && !fs.existsSync(downloads), JSON.stringify({ reach, refused }));
      await dock.locator("[data-wat-share-save]").click();
      await dock.locator("[data-wat-share=saved]").waitFor({ timeout: 10000 }).catch(() => {});
      const shownPath = await dock.locator("[data-wat-share-path]").innerText().catch(() => "");
      const files = fs.existsSync(downloads) ? fs.readdirSync(downloads) : [];
      const bytes = files.length === 1 ? fs.readFileSync(path.join(downloads, files[0])) : null;
      const { PNG } = require("pngjs");
      const png = bytes ? PNG.sync.read(bytes) : null;
      // (the paper is not blank: ink was drawn on it)
      let inked = 0;
      if (png) for (let i = 0; i < png.data.length; i += 4 * 97) if (png.data[i] < 90 && png.data[i + 1] < 90 && png.data[i + 2] < 100) inked++;
      check("share card: the click saves one PNG to Downloads, 1200×630, named for the time", /It is saved in ~\/Downloads/.test(where) && files.length === 1 && /^wat-card-\d{8}-\d{6}\.png$/.test(files[0]) && png?.width === 1200 && png?.height === 630 && inked > 200 && shownPath === `~/Downloads/${files[0]}`, JSON.stringify({ files, size: bytes?.length, inked, shownPath }));
      check("share card: the file holds none of the secret's bytes", !!bytes && !bytes.includes(SECRET) && !bytes.includes(home));
      const clip = await h.app.evaluate(({ clipboard }) => { const i = clipboard.readImage(); return i.isEmpty() ? null : i.getSize(); });
      check("share card: and the picture is on the clipboard", clip?.width === 1200 && clip?.height === 630, JSON.stringify(clip));
      if (bytes) fs.writeFileSync(path.join(SHOTS, "share-card.png"), bytes);
      await sleep(400);
      await shot(dock, "share-card-saved");
      // "ask where" (Settings): the save dialog decides
      fs.writeFileSync(path.join(h.watHome, "config.json"), JSON.stringify({ terminal: { shareAsk: true } }));
      const stubbed = await h.app.evaluate(({ dialog }, to) => { try { globalThis.__asked = []; dialog.showSaveDialog = async (...a) => (globalThis.__asked.push(a.at(-1).defaultPath), { canceled: false, filePath: to }); return true; } catch { return false; } }, path.join(home, "Desktop", "my fix"));
      if (stubbed) {
        await dock.locator("[data-wat-share-done]").click();
        await sleep(400);
        await dock.locator("[data-wat-share-open]").click();
        await dock.locator("[data-wat-share=ready]").waitFor({ timeout: 15000 }).catch(() => {});
        const where2 = await until(async () => { const t = await dock.locator("[data-wat-share-where]").innerText().catch(() => ""); return /asks where/.test(t) ? t : null; }, 4000);
        await dock.locator("[data-wat-share-save]").click();
        await dock.locator("[data-wat-share=saved]").waitFor({ timeout: 10000 }).catch(() => {});
        const asked = await h.app.evaluate(() => globalThis.__asked);
        check("share card: with \"ask where\" on, the save dialog opens on Downloads and the card goes where it says", !!where2 && asked.length === 1 && asked[0].startsWith(downloads) && fs.existsSync(path.join(home, "Desktop", "my fix.png")) && fs.readdirSync(downloads).length === 1, JSON.stringify(asked));
      }
      await dock.locator("[data-wat-share-done]").click().catch(() => {});
      check("share card: back on the fix's screen afterwards", (await dock.locator("[data-wat-share]").count()) === 0 && (await dock.locator("[data-wat-share-open]").count()) === 1);
      // Settings: the row
      await dock.locator('button[aria-label^="Settings"]').click().catch(() => {});
      const row = dock.locator("[data-terminal-prefs]");
      await row.waitFor({ timeout: 8000 }).catch(() => {});
      await row.scrollIntoViewIfNeeded().catch(() => {});
      const rowText = await row.innerText().catch(() => "");
      check("share card: Settings has the row that chooses between Downloads and asking", /Ask where to save share cards/.test(rowText), rowText.replace(/\s+/g, " ").slice(-140));
      await sleep(400);
      await shot(dock, "settings-rows");
      // A card left open is put away by the next thing asked: it never covers another screen.
      await dock.keyboard.press("Escape").catch(() => {});
      await dock.locator("[data-wat-share-open]").click().catch(() => {});
      await dock.locator("[data-wat-share=ready]").waitFor({ timeout: 15000 }).catch(() => {});
      const cardUp = await dock.locator("[data-wat-share]").count();
      await h.term.evaluate(() => window.__watTerm.term.focus()).catch(() => {});
      await h.term.keyboard.press("Control+c").catch(() => {});
      await h.atPrompt();
      await h.key("wat run this");
      await dock.locator("[data-wat-runthis]").waitFor({ timeout: 15000 }).catch(() => {});
      check("share card: a card left open gives way to the next screen asked for", cardUp === 1 && (await dock.locator("[data-wat-runthis]").count()) === 1 && (await dock.locator("[data-wat-share]").count()) === 0, `card ${cardUp}, then ${await dock.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 80)).catch(() => "")}`);
    } finally {
      holder.kill();
      await h.term.evaluate(() => window.__watTerm.term.focus()).catch(() => {});
      await h.term.keyboard.press("Control+c").catch(() => {});
      await h.close();
    }
  }

  // ── 7e. How wat knows, and a screen that changes by itself ────────────────────────────────
  // The port fix on a real port: How wat knows pins the read that found who holds it (made on this
  // machine, with the real pid), Read again reads it, nothing is stopped. Then the holder is killed
  // from outside the app: the screen says the port is free, with no click, and offers the rerun.
  if (wants("knows")) {
    const home = path.join(tmp, "knows-home");
    const repo = path.join(home, "code", "shop");
    fs.mkdirSync(repo, { recursive: true });
    lendKeychains(home);
    const port = await freePort();
    fs.writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "shop", private: true }));
    fs.writeFileSync(path.join(repo, "server.js"), `require("node:http").createServer((q, r) => r.end("shop")).listen(${port}, "127.0.0.1");\n`);
    const oldDir = path.join(home, "code", "old-landing");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, "package.json"), JSON.stringify({ name: "old-landing" }));
    fs.writeFileSync(path.join(oldDir, "server.js"), `require("node:http").createServer((q, r) => r.end("old")).listen(${port}, "127.0.0.1");\n`);
    const holder = spawn(process.execPath, ["server.js"], { cwd: oldDir, stdio: "ignore" });
    for (let i = 0; i < 40 && !(await portOpen(port)); i++) await sleep(100);
    const h = await open("knows", { cwd: repo, home, width: 1180, height: 760 });
    const serve = `node ${repo}/server.js`;
    try {
      await h.key(serve);
      await h.entry(serve);
      await h.atPrompt();
      await h.key("wat");
      const dock = await h.dock();
      await dock.getByRole("button", { name: /Stop it/ }).first().waitFor({ timeout: 20000 }).catch(() => {});
      await sleep(800);
      await dock.locator("[data-wat-knows-toggle]").click().catch(() => {});
      await dock.locator("[data-wat-knows-list]").waitFor({ timeout: 5000 }).catch(() => {});
      const who = await dock.getByText("old-landing", { exact: true }).first().boundingBox().catch(() => null);
      if (who) await dock.mouse.click(who.x + who.width / 2, who.y + who.height / 2);
      const card = dock.locator("[data-wat-knows-card]");
      await card.waitFor({ timeout: 5000 }).catch(() => {});
      const said = (await card.innerText().catch(() => "")).replace(/\s+/g, " ");
      check("knows: a click on who holds the port pins the read that found it, made on this machine", new RegExp(`= port_owner\\(port: ${port}\\)`).test(said) && /Read on this machine (just now|\d+ s ago), in \d+ ms\./.test(said) && new RegExp(`pid: ${holder.pid}\\b`).test(said), said.slice(0, 260));
      check("knows: and that it reads again by itself", /It reads again every 3 s by itself/.test(said));
      await card.locator("[data-wat-reread]").click().catch(() => {});
      const again = await until(async () => (/just now/.test(await card.locator("[data-wat-receipt-when]").innerText().catch(() => "")) ? true : null), 5000);
      check("knows: Read again reads it again", !!again);
      check("knows: nothing was stopped by any of it", holder.exitCode === null && holder.signalCode === null);
      await shot(dock, "knows-pinned");
      await dock.keyboard.press("Escape").catch(() => {});
      await dock.keyboard.press("Escape").catch(() => {});
      check("knows: Esc twice ends it", (await dock.locator("[data-wat-knows-layer]").count()) === 0);
      // stopped outside wat
      holder.kill();
      const freed = await until(async () => ((await dock.locator("[data-wat-freed]").count()) ? true : null), 12000);
      const title = (await dock.locator("main [data-current] [data-wat-freed]").first().innerText().catch(() => "")).trim();
      check("live: the server stopped outside wat, and the fix screen says the port is free, with no click", !!freed && title === `Port ${port} is free now`, title);
      const rest = (await dock.locator("[data-wat-freed-rest] button").first().innerText().catch(() => "")).replace(/\s+/g, " ").trim();
      check("live: the one button left is the rerun", /^Rerun node /.test(rest), rest);
      await sleep(1500);
      const now = (await dock.locator("main [data-current]").innerText().catch(() => "")).replace(/\s+/g, " ");
      check("live: it says what stopped, and that wat didn't; the stop is put away", /old-landing stopped, and not from here\./.test(now) && !(await dock.getByRole("button", { name: /^Stop it and rerun/ }).isVisible().catch(() => false)), now.slice(0, 200));
      await shot(dock, "knows-freed");
    } finally {
      holder.kill();
      await h.term.evaluate(() => window.__watTerm.term.focus()).catch(() => {});
      await h.term.keyboard.press("Control+c").catch(() => {});
      await h.close();
    }
  }

  // ── 7f. The coding agents at work ───────────────────────────────────────────────────────────
  // Two stand-in agents (node running a script named claude, and one named codex) in a repo and in
  // a worktree of it, both changing the same file; Claude Code's settings keep a key it saved. The
  // screen is drawn from this machine with no model; each button asks first, and the key comes
  // back with undo. Other agents on this machine may be on the screen too: the checks look at these.
  if (wants("agents")) {
    const home = path.join(tmp, "agents-home");
    const api = path.join(home, "code", "api");
    const wt = path.join(home, "code", "api-auth");
    fs.mkdirSync(path.join(api, "src/auth"), { recursive: true });
    lendKeychains(home);
    git(api, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(api, "src/auth/session.ts"), "export const ttl = 60;\n");
    fs.writeFileSync(path.join(api, "src/server.ts"), "import './auth/session';\n");
    git(api, "add", "-A");
    git(api, "commit", "-q", "-m", "First");
    git(api, "worktree", "add", "-q", "-b", "codex/session-refresh", wt);
    fs.writeFileSync(path.join(api, "src/auth/session.ts"), "export const ttl = 90;\n");
    fs.writeFileSync(path.join(wt, "src/auth/session.ts"), "export const ttl = 60; // retry on 401\n");
    fs.writeFileSync(path.join(wt, "src/auth/tokens.ts"), "export const refresh = () => {};\n");
    // what "Yes, don't ask again" on a curl with the key in it leaves in Claude Code's settings (built here: no literal key in the repo)
    const KEY = ["sk", "ant", "api03", "e2eQm2LpR9vT4nW8yZ1aB3cD5eF6gH"].join("-");
    const settings = path.join(api, ".claude/settings.local.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    const settingsText = JSON.stringify({ permissions: { allow: ["Bash(npm test)", `Bash(curl -H "x-api-key: ${KEY}" https://api.anthropic.com/v1/models)`] } }, null, 2) + "\n";
    fs.writeFileSync(settings, settingsText);
    // each started by a shell that exits at once, so nothing above it is an agent (this run may itself be under one)
    const bins = path.join(tmp, "agents-bin");
    const fake = (name, cwd) => {
      const bin = path.join(bins, name, name);
      fs.mkdirSync(path.dirname(bin), { recursive: true });
      fs.writeFileSync(bin, "setInterval(() => {}, 1000);\n");
      return Number(spawnSync("sh", ["-c", `"$0" "$1" >/dev/null 2>&1 </dev/null & echo $!`, process.execPath, bin], { cwd, encoding: "utf8" }).stdout.trim());
    };
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const claude = fake("claude", api);
    const codex = fake("codex", wt);
    // the guard asked about one of Claude Code's commands in api today, as the app writes it (guardlog.ts)
    fs.mkdirSync(path.join(tmp, "agents-wathome"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "agents-wathome", "guard-log.jsonl"), JSON.stringify({ at: new Date().toISOString(), agent: "claude", cwd: fs.realpathSync(path.join(api, "src")), command: "git push --force origin main", end: "denied" }) + "\n", { mode: 0o600 });
    const h = await open("agents", { cwd: api, home, width: 1180, height: 820 });
    try {
      // The panel opened with nothing asked: its Ready screen has a row for this screen, no model needed.
      await h.key("wat toggle");
      let dock = await h.dock();
      const row = dock?.locator("[data-wat-agents-row]");
      await row?.waitFor({ timeout: 10000 }).catch(() => {});
      check("agents: the panel's Ready screen offers `wat show me my agents`", !!row && (await row.isVisible().catch(() => false)) && /wat show me my agents/.test(await row.innerText().catch(() => "")));
      if (dock) { await sleep(400); await shot(dock, "agents-ready-row"); }
      await row?.click().catch(() => {});
      const cardOf = (pid) => dock.locator(`main [data-current] [data-agent='${pid}']`);
      await cardOf(codex).waitFor({ timeout: 20000 }).catch(() => {});
      await sleep(1200);
      const c1 = (await cardOf(claude).innerText().catch(() => "")).replace(/\s+/g, " ");
      const c2 = (await cardOf(codex).innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: both agents are drawn from this machine: who, which folder and branch, the worktree", /Claude Code/.test(c1) && /api · main/.test(c1) && /Codex/.test(c2) && /api-auth · codex\/session-refresh/.test(c2) && /worktree of api/.test(c2), `${c1.slice(0, 90)} | ${c2.slice(0, 90)}`);
      check("agents: each card names the file the other is changing too", /Codex changed src\/auth\/session\.ts too\./.test(c1) && /Claude Code changed src\/auth\/session\.ts too\./.test(c2));
      check("agents: the red line joins them", Number(await dock.locator("main [data-current] svg[data-links]").getAttribute("data-links").catch(() => "0")) >= 1);
      check("agents: the KEY SAVED stamp is on Claude Code's card", (await cardOf(claude).locator("[data-key-stamp]").count()) === 1 && (await cardOf(codex).locator("[data-key-stamp]").count()) === 0);
      const guardSaid = (await cardOf(claude).locator("[data-agent-guard]").innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: Claude Code's card says what the guard asked you about today, and how it ended; Codex's card says nothing of it", guardSaid === "Today the guard asked you about one of its commands, and you denied it: git push --force origin main" && (await cardOf(codex).locator("[data-agent-guard]").count()) === 0, guardSaid);
      const foot = (await dock.locator("footer").innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: no model was asked", /no model/.test(foot) && !/Live|Recorded/.test(foot), foot);
      const keyCard = dock.locator("main [data-current] [data-key]").filter({ hasText: "settings.local.json" });
      const keySaid = (await keyCard.innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: the key's card says whose it is and that git doesn't ignore the file; the key itself is never on the page", /An Anthropic API key/.test(keySaid) && /git doesn't ignore this file/.test(keySaid) && !(await dock.evaluate(() => document.documentElement.innerHTML)).includes(KEY), keySaid.slice(0, 160));
      await shotWindow(h, "agents-screen");

      // Save its work: asks, then a branch with Codex's changes; the worktree is as it was
      const statusBefore = git(wt, "status", "--porcelain").stdout;
      await cardOf(codex).getByRole("button", { name: "Save its work" }).click().catch(() => {});
      const ask1 = cardOf(codex).locator("[data-phase=confirm] button").first();
      await ask1.waitFor({ timeout: 4000 }).catch(() => {});
      const asked1 = (await ask1.innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: Save its work asks first, and nothing is copied yet", /Copy 2 uncommitted files to a new branch\?/.test(asked1) && !git(api, "branch", "--list", "wat/saved/*").stdout.trim(), asked1);
      await sleep(500);
      await ask1.click().catch(() => {});
      const branch = await until(() => git(api, "branch", "--list", "wat/saved/codex-*", "--format=%(refname:short)").stdout.trim() || null, 8000);
      check("agents: the second click copies Codex's work to a branch of its own; its worktree is as it was", !!branch && git(api, "show", `${branch}:src/auth/tokens.ts`).status === 0 && git(wt, "status", "--porcelain").stdout === statusBefore && alive(codex), branch || "(no branch)");

      // Take it out of the file: asks, then the one saved approval goes; undo puts the file back
      await keyCard.getByRole("button", { name: "Take it out of the file" }).click().catch(() => {});
      const ask2 = keyCard.locator("[data-phase=confirm] button").first();
      await ask2.waitFor({ timeout: 4000 }).catch(() => {});
      check("agents: Take it out of the file asks first; the file is as it was", fs.readFileSync(settings, "utf8") === settingsText, (await ask2.innerText().catch(() => "")).replace(/\s+/g, " "));
      await sleep(500);
      await ask2.click().catch(() => {});
      const out = await until(() => (!fs.readFileSync(settings, "utf8").includes(KEY) ? fs.readFileSync(settings, "utf8") : null), 8000);
      check("agents: then the key is out of the file, and the agent's other approvals stay", !!out && JSON.parse(out).permissions.allow.join("|") === "Bash(npm test)", out?.slice(0, 120));
      const backups = path.join(h.watHome, "backups");
      const kept = fs.existsSync(backups) ? fs.readdirSync(backups) : [];
      check("agents: a copy of the file as it was is kept, mode 600", kept.length === 1 && (fs.statSync(path.join(backups, kept[0])).mode & 0o777) === 0o600, kept.join(", "));
      await dock.locator("[data-wat-undo-entry]").click().catch(() => {});
      const plan = dock.locator("[data-wat-undo=plan]");
      await plan.waitFor({ timeout: 8000 }).catch(() => {});
      await sleep(500);
      const undoAsked = (await plan.innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: Undo names the file it would put back, and changes nothing yet", /Put settings\.local\.json back as it was\?/.test(undoAsked) && !fs.readFileSync(settings, "utf8").includes(KEY), undoAsked.slice(0, 120));
      await dock.locator("[data-wat-undo-run]").click().catch(() => {});
      await dock.locator("[data-wat-undo=done]").waitFor({ timeout: 10000 }).catch(() => {});
      check("agents: and then puts it back byte for byte", fs.readFileSync(settings, "utf8") === settingsText);
      await shotWindow(h, "agents-undone");

      // Stop: asks, naming the agent and its pid, then stops exactly it
      await h.key("wat show me my agents");
      dock = await h.dock();
      await until(async () => ((await cardOf(claude).count()) ? true : null), 20000);
      await sleep(1200);
      check("agents: a wat typed while undo's result is up is drawn in front of it", (await dock.locator("[data-wat-undo]").count()) === 0 && (await cardOf(claude).count()) === 1);
      await cardOf(claude).getByRole("button", { name: "Stop" }).click().catch(() => {});
      const ask3 = cardOf(claude).locator("[data-phase=confirm] button").first();
      await ask3.waitFor({ timeout: 4000 }).catch(() => {});
      const asked3 = (await ask3.innerText().catch(() => "")).replace(/\s+/g, " ");
      check("agents: Stop asks first, naming the agent, its folder and pid; nothing is stopped yet", /Stop Claude Code in api\?/.test(asked3) && asked3.includes(`pid ${claude}`) && alive(claude), asked3);
      await sleep(500);
      await ask3.click().catch(() => {});
      const stopped = await until(() => (!alive(claude) ? true : null), 8000);
      check("agents: then Claude Code's stand-in is stopped, and Codex's runs on", !!stopped && alive(codex));
      const gone = await until(async () => ((await dock.locator(`main [data-current] [data-agent='${claude}']:not(.wat-row-out)`).count()) === 0 ? true : null), 10000);
      check("agents: its card goes on the next read", !!gone);
    } finally {
      for (const pid of [claude, codex]) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
      await h.close();
    }
  }
};

if (require.main === module) {
  (async () => {
    const { _electron } = require("playwright");
    const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? null;
    const SHOTS = process.env.WAT_SHOTS_DIR || path.join(os.tmpdir(), "wat-e2e-shots");
    fs.mkdirSync(SHOTS, { recursive: true });
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wat-e2e2-")));
    const results = [];
    const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok }); console.log(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
    const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
    const portOpen = (port) => new Promise((res) => { const c = net.connect(port, "127.0.0.1"); c.on("connect", () => (c.destroy(), res(true))); c.on("error", () => res(false)); });
    const lendKeychains = (home) => {
      if (process.platform !== "darwin") return;
      fs.mkdirSync(path.join(home, "Library"), { recursive: true });
      fs.symlinkSync(path.join(os.homedir(), "Library/Keychains"), path.join(home, "Library/Keychains"));
    };
    const mockPort = await freePort();
    const env = { ...process.env, GIT_AUTHOR_NAME: "wat demo", GIT_AUTHOR_EMAIL: "demo@example.invalid", GIT_COMMITTER_NAME: "wat demo", GIT_COMMITTER_EMAIL: "demo@example.invalid" };
    const mock = spawn(path.join(ROOT, "evals/node_modules/.bin/tsx"), ["mock-model.ts"], { cwd: __dirname, env: { ...env, PORT: String(mockPort) }, stdio: ["ignore", "pipe", "pipe"] });
    for (let i = 0; i < 40 && !(await portOpen(mockPort)); i++) await sleep(250);
    const apps = [];
    const launch = async (opts) => { const a = await _electron.launch(opts); apps.push(a); return a; };
    setTimeout(() => { console.log("FAIL  timed out"); for (const a of apps) try { a.process().kill(); } catch {} mock.kill(); process.exit(1); }, 8 * 60_000).unref();
    try {
      await module.exports({ launch, check, tmp, env, mockPort, SHOTS, freePort, portOpen, lendKeychains, only });
    } catch (e) {
      check("no crash", false, e.stack?.split("\n").slice(0, 4).join(" | "));
    } finally {
      for (const a of apps) await a.close().catch(() => {});
      mock.kill();
      if (!process.argv.includes("--keep")) fs.rmSync(tmp, { recursive: true, force: true });
      const failed = results.filter((r) => !r.ok).length;
      console.log(`\n${results.length - failed}/${results.length} passed`);
      process.exit(failed ? 1 : 0);
    }
  })();
}
