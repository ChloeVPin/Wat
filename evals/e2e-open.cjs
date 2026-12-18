// The real app with wat's terminal open on a scratch home of its own, for the e2e files after
// electron-e2e.cjs's own steps (e2e-tier2.cjs, e2e-tier3.cjs).
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const PANEL = path.join(ROOT, "apps/panel");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000, every = 100) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
};

function opener({ launch, tmp, env, mockPort, scale = 1, lendKeychains = null }) {
  /** One app with wat's terminal open in `cwd`, and the handles the checks need. */
  return async function open(name, { cwd, home, config = {}, extraEnv = {}, width = 760, height = 560, args = [] }) {
    const watHome = path.join(tmp, `${name}-wathome`), userData = path.join(tmp, `${name}-userdata`);
    // (macOS: a home of its own has no keychains, and the app would wait on them; the runner's are lent, once)
    if (lendKeychains && !fs.existsSync(path.join(home, "Library/Keychains"))) lendKeychains(home);
    fs.mkdirSync(watHome, { recursive: true });
    fs.writeFileSync(path.join(watHome, "terminal.json"), JSON.stringify({ bounds: { x: 20, y: 20, width, height }, cwd }));
    fs.writeFileSync(path.join(watHome, "config.json"), JSON.stringify({ terminal: { ...config } }));
    if (!fs.existsSync(path.join(home, ".bashrc"))) {
      fs.writeFileSync(path.join(home, ".bashrc"), "PS1='\\W $ '\n");
      fs.writeFileSync(path.join(home, ".bash_profile"), "[ -r ~/.bashrc ] && . ~/.bashrc\n");
    }
    const appEnv = { ...env, HOME: home, XDG_DATA_HOME: path.join(home, ".local/share"), XDG_CONFIG_HOME: path.join(home, ".config"), WAT_HOME: watHome, WAT_ROOTS: home, WAT_DOWNLOADS: path.join(home, "Downloads"), SHELL: "/bin/bash", WAT_NO_MOTION: "1", WAT_BASE_URL: `http://127.0.0.1:${mockPort}/v1`, WAT_API_KEY: "mock", WAT_MODEL: "mock", GIT_CONFIG_GLOBAL: "/dev/null", ...extraEnv };
    for (const k of ["TMUX", "TMUX_PANE", "VISUAL", "WAT_TERMINAL_SESSION", "CLAUDE_CONFIG_DIR"]) delete appEnv[k];
    const app = await launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox", "--terminal", ...args, `--user-data-dir=${userData}`, ...(scale !== 1 ? [`--force-device-scale-factor=${scale}`] : [])], env: appEnv });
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
  };
}

module.exports = { opener, until, sleep, PANEL, ROOT };
