#!/usr/bin/env node
// The PACKAGED app, end to end, as someone who just downloaded it: no repo, no Node on PATH.
//
//   Linux:  pnpm --filter @wat/panel package      (dist/*.tar.gz, *.AppImage, *.deb)
//           xvfb-run -a -s "-screen 0 2560x1800x24" node apps/panel/scripts/packaged-e2e.cjs [--from <tar.gz|AppImage|dir>] [--shots <dir>]
//   macOS:  pnpm --filter @wat/panel package:mac  (dist/mac-arm64/wat.app, *.zip, *.dmg)
//           node apps/panel/scripts/packaged-e2e.cjs --from <wat.app|zip> [--shots <dir>]
//
// A scratch HOME and PATH (/usr/bin:/bin: no node there), the app started by hand the way a launcher
// would: its terminal, with the first-run welcome and then settings beside it, "wat in your terminal" clicked (link +
// zsh hook), then a real port conflict in a real zsh in tmux and the packaged `wat` typed after it:
// the screen the floating panel draws, in light and dark. Then the same in wat's own terminal: its
// shell answers, the failed command is logged with its exit code, and `wat` typed there opens the
// panel in that window. Then the app is quit and `wat` typed again: the packaged command starts the app itself
// (WAT_APP) and hands it the ask. Last, the command is made out of date (an AppImage replaced in
// place, an app that moved) and the app, opened by hand, offers to replace it. Uses the mock model, or
// a live one when WAT_API_KEY/WAT_BASE_URL/WAT_MODEL are set. Prints sizes and timings.
//
// Runs as any user. As root (CI containers, this sandbox) Electron needs --no-sandbox, which a
// launcher started by hand passes here; the CLI starting the app itself can't, so that step only
// runs as a normal user. Everything else runs with Chromium's sandbox on, as a user's would.
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
const PANEL = path.join(ROOT, "apps/panel");
const { chromium } = require(require.resolve("playwright", { paths: [path.join(ROOT, "evals")] }));
const MAC = process.platform === "darwin";
const ROOT_USER = process.getuid?.() === 0;

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const live = !!(process.env.WAT_API_KEY && process.env.WAT_BASE_URL);
const SHOTS = path.resolve(arg("--shots") || fs.mkdtempSync(path.join(os.tmpdir(), "wat-packaged-shots-")));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * macOS finds the login keychain through HOME (~/Library/Keychains). Electron's safe storage (the
 * saved API key) and a packaged app's cookie encryption use it; a fresh temp HOME has none, and
 * macOS then asks for one in a dialog nobody answers on a runner. The temp HOME borrows the user's
 * keychains, as a real HOME has them. (Removing the temp dir removes the link, not the keychains.)
 */
const lendKeychains = (home) => {
  if (process.platform !== "darwin") return;
  fs.mkdirSync(path.join(home, "Library"), { recursive: true });
  fs.symlinkSync(path.join(os.homedir(), "Library/Keychains"), path.join(home, "Library/Keychains"));
};
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const note = (s) => console.log(`note  ${s}`);
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (f, ms, step = 150) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v || Date.now() > end) return v;
    await sleep(step);
  }
};
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
const duSync = (p) => Number(execFileSync("du", ["-sk", p], { encoding: "utf8" }).split("\t")[0]) * 1024;
const which = (bin) => spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" }).stdout.trim();
const noFuse = !["/bin/fusermount", "/usr/bin/fusermount", "/usr/bin/fusermount3"].some((f) => fs.existsSync(f)) || !fs.existsSync("/dev/fuse");
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// The tools the scratch PATH doesn't have, by their full path: tmux (Homebrew's on a Mac) and zsh.
const TMUX = which("tmux") || "tmux";
const ZSH = MAC ? "/bin/zsh" : which("zsh") || "/usr/bin/zsh";
const PYTHON = MAC ? "/usr/bin/python3" : "python3";

(async () => {
  // Real paths: on macOS the temp dir is under /var, a link to /private/var.
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wat-packaged-")));
  // tmux's socket path has a length limit that a macOS temp dir nearly uses up on its own.
  const tmuxDir = fs.mkdtempSync("/tmp/wpk-");
  const HOME = path.join(tmp, "home");
  fs.mkdirSync(HOME);
  lendKeychains(HOME);
  // A user's PATH without node. On macOS that is what an app opened from the Finder gets (lsof is
  // in /usr/sbin there), and tmux comes from Homebrew, whose bin also holds a node on some
  // machines: a dir of its own puts tmux, and only tmux, on the PATH.
  const userBin = path.join(tmp, "bin");
  fs.mkdirSync(userBin);
  if (MAC) fs.symlinkSync(fs.realpathSync(TMUX), path.join(userBin, "tmux"));
  const USER_PATH = `${MAC ? "/usr/bin:/bin:/usr/sbin:/sbin" : "/usr/bin:/bin"}:${userBin}`;
  let app, mock, squatter, cold = null, darkMode = false;
  let appLog = "";
  // The packaged app would ask GitHub for its newest version (src/main/update.ts); a check never
  // does. Every app started here is told so, and one started where that can't reach it (Launch
  // Services, on a Mac, passes WAT_HOME alone) finds it asked a moment ago.
  fs.mkdirSync(path.join(HOME, ".wat"), { mode: 0o700 });
  fs.writeFileSync(path.join(HOME, ".wat", "update.json"), JSON.stringify({ asked: Date.now(), latest: null, dismissed: null }), { mode: 0o600 });
  const tmuxEnv = {
    HOME, PATH: USER_PATH, TERM: "xterm-256color", LANG: "C.UTF-8", TMUX_TMPDIR: tmuxDir, SHELL: ZSH, WAT_UPDATE_CHECK: "0",
    // A desktop session's terminal: the app the packaged `wat` starts needs the display.
    ...(MAC ? {} : { DISPLAY: process.env.DISPLAY || "", XAUTHORITY: process.env.XAUTHORITY || "" }),
  };
  const tmux = (...a) => spawnSync(TMUX, ["-L", "wat-packaged", ...a], { env: tmuxEnv, encoding: "utf8" });
  const setDark = (on) => spawnSync("osascript", ["-e", `tell application "System Events" to tell appearance preferences to set dark mode to ${on}`], { encoding: "utf8", timeout: 15000 });
  // Quit as a user's quit would: SIGTERM to the app, which closes its own helpers. Then whatever is
  // left of its process group (an AppImage's runtime starts the app as a child), so nothing writes
  // into the scratch home once it is removed. The waits are real sleeps: the app is this script's
  // child, and node only reaps it (so it stops answering signal 0) while the event loop runs.
  const gone = (pid) => { if (alive(pid)) return false; try { process.kill(-pid, 0); return false; } catch { return true; } };
  const stop = async (pid) => {
    if (!pid) return;
    try { process.kill(pid, "SIGTERM"); } catch {}
    for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
    try { process.kill(-pid, "SIGTERM"); } catch {}
    for (let i = 0; i < 30 && !gone(pid); i++) await sleep(100);
  };
  const done = async (code) => {
    await stop(app?.pid);
    await stop(cold);
    try { mock?.kill(); } catch {}
    try { squatter?.kill(); } catch {}
    tmux("kill-server");
    if (darkMode) setDark(false);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(tmuxDir, { recursive: true, force: true });
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${SHOTS}`);
    process.exit(code ?? (failed ? 1 : 0));
  };
  setTimeout(() => (check("finished within 10 minutes", false), void done(1)), 10 * 60_000).unref();

  try {
    // ── The download, unpacked where a user would put it ──
    const dist = path.join(PANEL, "dist");
    const from = path.resolve(arg("--from") || fs.readdirSync(dist).filter((f) => f.endsWith(".tar.gz")).map((f) => path.join(dist, f))[0] || "");
    if (!arg("--from") && !fs.existsSync(from)) throw new Error("nothing to test: build it first (pnpm --filter @wat/panel package) or pass --from");
    if (!fs.existsSync(from)) throw new Error(`not found: ${from}`);
    let exe, appImage = null, appDir;
    if (from.endsWith(".tar.gz")) {
      fs.mkdirSync(path.join(tmp, "apps"));
      execFileSync("tar", ["-xzf", from, "-C", path.join(tmp, "apps")]);
      appDir = path.join(tmp, "apps", fs.readdirSync(path.join(tmp, "apps"))[0]);
      exe = path.join(appDir, "wat-app");
      console.log(`download ${path.basename(from)}: ${mb(fs.statSync(from).size)}; unpacked ${mb(duSync(appDir))}`);
    } else if (from.endsWith(".AppImage")) {
      appImage = path.join(tmp, "Apps", "wat.AppImage");
      fs.mkdirSync(path.dirname(appImage));
      fs.copyFileSync(from, appImage);
      fs.chmodSync(appImage, 0o755);
      exe = appImage;
      // Without FUSE (containers) an AppImage can't mount: it unpacks itself each run instead.
      if (noFuse) Object.assign(tmuxEnv, { APPIMAGE_EXTRACT_AND_RUN: "1", TMPDIR: tmp });
      console.log(`download ${path.basename(from)}: ${mb(fs.statSync(from).size)}`);
    } else if (from.endsWith(".zip")) {
      // The macOS zip, as Finder unpacks it (ditto keeps the signature's extended attributes).
      fs.mkdirSync(path.join(tmp, "Applications"));
      execFileSync("ditto", ["-x", "-k", from, path.join(tmp, "Applications")]);
      appDir = path.join(tmp, "Applications", "wat.app");
      exe = path.join(appDir, "Contents/MacOS/wat");
      console.log(`download ${path.basename(from)}: ${mb(fs.statSync(from).size)}; unpacked ${mb(duSync(appDir))}`);
    } else if (from.endsWith(".app")) {
      appDir = from;
      exe = path.join(from, "Contents/MacOS/wat");
      console.log(`app ${from}: ${mb(duSync(from))}`);
    } else {
      appDir = from;
      exe = path.join(from, "wat-app");
      console.log(`installed app ${from}: ${mb(duSync(from))}`);
    }
    check("no node on the user's PATH", spawnSync("sh", ["-c", "command -v node"], { env: { PATH: USER_PATH } }).status !== 0, USER_PATH);

    // ── A model: the offline mock (saved in settings, as a user would), or a live one from the environment ──
    let mockUrl = null;
    if (!live) {
      const port = await freePort();
      mock = spawn(path.join(ROOT, "evals/node_modules/.bin/tsx"), ["mock-model.ts"], { cwd: path.join(ROOT, "evals"), env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
      await until(() => new Promise((r) => { const c = net.connect(port, "127.0.0.1"); c.on("connect", () => (c.destroy(), r(true))); c.on("error", () => r(false)); }), 15000);
      mockUrl = `http://127.0.0.1:${port}/v1`;
    }
    const model = live ? { WAT_API_KEY: process.env.WAT_API_KEY, WAT_BASE_URL: process.env.WAT_BASE_URL, WAT_MODEL: process.env.WAT_MODEL || "" } : {};
    const MODEL_WAIT = live ? 120_000 : 20_000;

    // ── Opened by hand, the first time ──
    const appEnv = {
      HOME, PATH: USER_PATH, LANG: "C.UTF-8", SHELL: ZSH, EDITOR: "code", WAT_UPDATE_CHECK: "0",
      // (macOS names the signed-in user's Downloads whatever $HOME says: share cards go to the scratch one)
      WAT_DOWNLOADS: path.join(HOME, "Downloads"),
      ...(MAC ? { USER: os.userInfo().username, TMPDIR: os.tmpdir() } : { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY || "" }),
      ...(appImage && noFuse ? { APPIMAGE_EXTRACT_AND_RUN: "1", TMPDIR: tmp } : {}),
      // A live model needs this machine's network setup: a proxy and its CA, in sandboxes. Not
      // SSL_CERT_FILE: with it set, Electron's main process ignores NODE_EXTRA_CA_CERTS.
      ...(live ? Object.fromEntries(["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS"].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) : {}),
      ...model,
    };
    const scale = process.env.WAT_SHOT_SCALE || "2";
    // The app's own data (the tabs it reopens) in the scratch too: a Mac keeps it outside $HOME.
    const userData = path.join(tmp, "user-data");
    // The person's editor, by name in $EDITOR: a stand-in that writes down what it was asked to open.
    const editorSaid = path.join(tmp, "editor-args.txt");
    fs.writeFileSync(path.join(userBin, "code"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${editorSaid}'\n`, { mode: 0o755 });
    const runtime = path.join(HOME, ".wat", "runtime.json");
    /**
     * The app's pages: wat's terminal ("terminal"), the panel inside that window ("dock"), and the
     * floating panel other terminals get ("float").
     */
    const findPage = (browser, kind, ms = 10000) => until(async () => {
      for (const p of browser.contexts().flatMap((c) => c.pages())) {
        if (kind === "terminal") { if (p.url().endsWith("terminal.html")) return p; continue; }
        if (!p.url().endsWith("index.html")) continue;
        const docked = await p.evaluate(() => (window.wat ? !!window.wat.docked : null)).catch(() => null);
        if (docked === (kind === "dock")) return p;
      }
      return null;
    }, ms, 100);
    /** Starts the app the way a launcher would, with a debugging port for this check to look in. */
    const openByHand = async () => {
      const cdp = await freePort();
      const t0 = Date.now();
      fs.rmSync(runtime, { force: true });
      app = spawn(exe, [...(ROOT_USER ? ["--no-sandbox"] : []), `--remote-debugging-port=${cdp}`, `--user-data-dir=${userData}`, ...(MAC ? [] : [`--force-device-scale-factor=${scale}`])], { env: appEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
      app.stdout.on("data", (d) => (appLog += d));
      app.stderr.on("data", (d) => (appLog += d));
      await until(() => fs.existsSync(runtime), 30000, 25);
      const bridgeMs = Date.now() - t0;
      if (!fs.existsSync(runtime)) throw new Error(`no bridge (runtime.json) 30 s after launch; app ${app.exitCode === null ? "still running" : `exited ${app.exitCode}`}\n${appLog.slice(-3000)}`);
      const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`).catch(() => null), 20000, 100);
      // Opened by hand, Settings is in the terminal window's own panel (the docked page).
      const page = browser && (await findPage(browser, "dock", 15000));
      page?.on("console", (m) => m.type() === "error" && console.log("  renderer:", m.text().slice(0, 300)));
      return { page, browser, bridgeMs, t0 };
    };
    const first = await openByHand();
    let page = first.page;
    check("the app starts and its bridge is up (runtime.json, mode 600)", fs.existsSync(runtime) && (fs.statSync(runtime).mode & 0o777) === 0o600, `${first.bridgeMs} ms${ROOT_USER ? ", as root: --no-sandbox" : ", Chromium sandbox on"}`);
    if (!page) throw new Error(`no panel page to look at\n${appLog.slice(-2000)}`);
    // The first run's welcome (Welcome.tsx) comes first: its look step at least, then Settings.
    await page.locator("[data-welcome]").waitFor({ timeout: 20000 });
    const welcomeMs = Date.now() - first.t0;
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(SHOTS, "packaged-0-welcome.png") });
    const welcomeSteps = await page.locator('ol[aria-label="Steps"] li').allInnerTexts().catch(() => []);
    check("first open shows the welcome beside the terminal", (await page.locator('[data-welcome="look"]').count()) === 1, `drawn ${welcomeMs} ms after launch; steps ${JSON.stringify(welcomeSteps)}`);
    for (let i = 0; i < 4 && (await page.locator("[data-welcome]").count()); i++) {
      const skip = page.locator("[data-welcome-skip]");
      await ((await skip.count()) ? skip : page.locator("[data-welcome-next]")).click();
      await page.waitForTimeout(300);
    }
    await page.getByText("Who draws your screens?").waitFor({ timeout: 20000 });
    const settingsMs = Date.now() - first.t0;
    check("and then settings", true, `drawn ${settingsMs} ms after launch`);
    const term = await findPage(first.browser, "terminal");
    const termData = (k) => term.evaluate((key) => document.documentElement.dataset[key] ?? "", k).catch(() => "");
    const termText = () => term.evaluate(() => window.__watTerm.text()).catch(() => "");
    // How much of the terminal's window its panel has: the window grows by that much when it opens,
    // or, on a screen with no room, the terminal gives it up.
    const panelPx = () => term.evaluate(() => innerWidth - document.getElementById("terminal").clientWidth).catch(() => -1);
    const panelState = async () => `${await termData("watPanel")}, ${await panelPx()} of ${await term.evaluate(() => innerWidth).catch(() => 0)} px`;
    const termReady = !!term && !!(await until(async () => (await termData("watReady")) === "1", 15000));
    check("and wat's terminal, running the user's shell", termReady && (await termData("watShell")) === "zsh", term ? `shell ${await termData("watShell")}, ready ${Date.now() - first.t0} ms after launch` : "no terminal page");
    const shot = async (name) => page.screenshot({ path: path.join(SHOTS, `packaged-${name}.png`) });
    // The whole screen, as a person sees it: the panel docked at the edge, the menu-bar duck, vibrancy.
    const screenShot = (name) => {
      const file = path.join(SHOTS, `packaged-${name}-screen.png`);
      const r = MAC ? spawnSync("screencapture", ["-x", "-t", "png", file], { timeout: 15000 }) : spawnSync("sh", ["-c", `command -v import >/dev/null && import -window root '${file}'`], { timeout: 15000 });
      if (r.status !== 0) note(`no screen capture for ${name}${MAC ? " (screencapture failed)" : " (needs ImageMagick's import)"}`);
    };
    const section = page.locator("[data-terminal-setup]");
    await section.waitFor({ timeout: 10000 });
    await page.waitForTimeout(700);
    await shot("1-first-run");
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot("2-terminal-offer");

    // ── "wat in your terminal": shown first, then made ──
    await section.getByRole("button", { name: "Set it up" }).click();
    await section.getByRole("button", { name: "zsh", exact: true }).click();
    await section.getByText(".zshrc").first().waitFor();
    await page.waitForTimeout(500);
    const asked = await section.innerText();
    check("it says what it will touch: ~/.local/bin/wat and the lines for ~/.zshrc", /~\/\.local\/bin\/wat/.test(asked) && /eval "\$\(wat init zsh\)"/.test(asked) && /~\/\.zshrc/.test(asked));
    check("nothing is touched before the click", !fs.existsSync(path.join(HOME, ".local/bin/wat")) && !fs.existsSync(path.join(HOME, ".zshrc")));
    await section.scrollIntoViewIfNeeded();
    await shot("3-terminal-ask");
    await section.getByRole("button", { name: /Make these changes/ }).click();
    await page.locator('[data-terminal-setup="done"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    await shot("4-terminal-done");
    const link = path.join(HOME, ".local/bin/wat");
    const linked = appImage ? fs.readFileSync(link, "utf8").includes(appImage) : /\/[Rr]esources\/cli\/wat$/.test(fs.readlinkSync(link));
    check(appImage ? "~/.local/bin/wat runs this AppImage" : "~/.local/bin/wat links to the app's own wat", linked, appImage ? "script" : fs.readlinkSync(link));
    const rc = fs.readFileSync(path.join(HOME, ".zshrc"), "utf8");
    check("~/.zshrc gets the PATH line and the hook", rc.includes('export PATH="$HOME/.local/bin:$PATH"') && rc.includes('eval "$(wat init zsh)"'), rc.trim().split("\n").join(" | "));
    if (mockUrl) {
      // The mock, chosen as a user would in this screen (a server on this machine; no key), so the
      // app the packaged `wat` starts later finds it in its own settings.
      const set = await page.evaluate((baseUrl) => window.wat.setProvider({ kind: "api", preset: "custom", baseUrl, model: "mock" }), mockUrl);
      check("the model is saved in settings", set.ok, set.ok ? mockUrl : set.message);
    }
    // Back out of settings: Esc, and Esc again puts the terminal's panel away.
    const withSettings = term ? await panelState() : "";
    await page.keyboard.press("Escape");
    if (term) {
      await sleep(400);
      await page.keyboard.press("Escape").catch(() => {});
      const closed = await until(async () => (await panelPx()) === 0 && (await termData("watPanel")) === "closed", 5000);
      check("Settings was in the terminal's panel, and Esc puts the panel away", /^open, (3[4-9]|4)\d\d /.test(withSettings) && !!closed, `${withSettings} -> ${await panelState()}`);
    }
    // From here to the terminal's own check: the floating panel, which other terminals get.
    page = await findPage(first.browser, "float");
    if (!page) throw new Error("no floating panel page");

    // ── A real failure in a real shell: a port someone else holds ──
    // The old dev server nobody stopped, in a project of its own.
    const old = path.join(HOME, "code", "old-landing");
    fs.mkdirSync(old, { recursive: true });
    squatter = spawn(PYTHON, ["-m", "http.server", "3000", "--bind", "127.0.0.1"], { stdio: ["ignore", "ignore", "pipe"], cwd: old });
    let squatLog = "";
    squatter.stderr.on("data", (d) => (squatLog = (squatLog + d).slice(-2000)));
    const portHeld = () => new Promise((r) => { const c = net.connect(3000, "127.0.0.1"); c.on("connect", () => (c.destroy(), r(true))); c.on("error", () => r(false)); });
    const held = await until(portHeld, 15000, 200);
    check("old-landing holds port 3000", !!held && alive(squatter.pid), held ? `pid ${squatter.pid}` : `exit ${squatter.exitCode}: ${squatLog.trim().slice(-300)}`);
    const project = path.join(HOME, "code", "site");
    fs.mkdirSync(project, { recursive: true });
    tmux("new-session", "-d", "-s", "proof", "-x", "150", "-y", "40", "-c", project, `${ZSH} -i`);
    const pane = () => tmux("capture-pane", "-p", "-S", "-200", "-t", "proof").stdout;
    const type = (line) => tmux("send-keys", "-t", "proof", "-l", "--", line).status === 0 && tmux("send-keys", "-t", "proof", "Enter");
    const count = (re) => (pane().match(re) ?? []).length;
    const lastLine = () => pane().trimEnd().split("\n").pop() ?? "";
    await until(() => /[%#$]$|\[n\]\?$/.test(lastLine()), 8000);
    if (/insecure directories/.test(pane())) {
      // Ubuntu's /etc/zsh/zshrc runs compinit, which asks when a completion directory isn't owned by
      // root or the user (as on GitHub's runner). Not wat's question: answered as its user would.
      note("this machine's zsh asked about insecure completion directories (its own compinit, not wat's): answered y");
      type("y");
      await until(() => /[%#$]$/.test(lastLine()), 8000);
    }
    type("whence -p wat; command -v node || echo no node; echo hook=$WAT_SHELL_HOOK");
    await until(() => /hook=/.test(pane()), 8000);
    const shellSees = pane();
    check("a new zsh finds wat, no node, and loads the hook", shellSees.includes(`${HOME}/.local/bin/wat`) && /no node/.test(shellSees) && /hook=zsh/.test(shellSees), shellSees.trim().split("\n").slice(-3).join(" / "));
    const serve = `${PYTHON} -m http.server 3000 --bind 127.0.0.1`;
    type(serve);
    await until(() => /Address already in use|Serving HTTP/.test(pane()), 15000);
    const refused = /Address already in use/.test(pane());
    check("the command fails in the pane", refused, refused ? "" : `old-landing ${alive(squatter.pid) ? "alive" : `gone (exit ${squatter.exitCode})`}: ${pane().trim().split("\n").slice(-2).join(" / ")} ${squatLog.trim().slice(-300)}`);
    if (!refused) (tmux("send-keys", "-t", "proof", "C-c"), await sleep(500)); // the rest is typed to the shell, not to a server
    const t1 = Date.now();
    type("wat");
    await until(() => /wat → panel|can't reach/.test(pane()), 20000);
    const cliMs = Date.now() - t1;
    check("the packaged wat sends it to the panel", /wat → panel/.test(pane()), `${cliMs} ms until "wat → panel"`);
    // "Port 3000" on screen, then the model's screen saying who holds the port: read from this
    // machine, not from the failed command. If the panel says it couldn't make a screen, there is no
    // point waiting out the clock.
    const body = () => page.evaluate(() => document.body.innerText).catch(() => "");
    await page.getByText(/Port 3000|didn't come out/).first().waitFor({ timeout: MODEL_WAIT }).catch(() => {});
    const firstMs = Date.now() - t1;
    await until(async () => /old-landing|didn't come out/.test(await body()), MODEL_WAIT, 100);
    const screenMs = Date.now() - t1;
    const named = await body();
    check(`the panel shows the port fix (${live ? "live model" : "mock model"})`, /Port 3000/.test(named) && named.includes("old-landing"), `"Port 3000" ${firstMs} ms, the holder named ${screenMs} ms from typing wat`);
    if (!/Port 3000/.test(named)) {
      // Why: "What wat sent" holds the context the model saw and, after a failed check, the reasons.
      await page.getByText("What wat sent").first().click().catch(() => {});
      await page.waitForTimeout(800);
      console.log(`what wat sent:\n${(await body()).slice(0, 4000)}\n`);
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(live ? 4000 : 1500); // the rest of the screen, and its drawing
    await shot(`5-port-${live ? "live" : "mock"}-light`);
    screenShot("5-port-light");
    // The status line shows the command of the button that is pointed at or focused. Which button
    // a screen leaves focus on is the panel's business, so the check points at Stop itself.
    const focused = await page.evaluate(() => {
      const a = document.activeElement;
      return a instanceof HTMLElement && a.closest("[data-screen]") ? `${a.hasAttribute("data-wat-primary") ? "the primary" : "not the primary"}: ${a.innerText.trim().split("\n")[0]}` : "";
    });
    if (focused && !focused.startsWith("the primary")) note(`focus was on ${focused}`);
    await page.getByRole("button", { name: /Stop it/ }).first().hover({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    const text = await body();
    const killPid = /\bkill (\d+)/.exec(text)?.[1];
    check("it offers to stop that server, by its pid", killPid !== undefined && Number(killPid) === squatter.pid, `kill ${killPid ?? "(none shown)"}, squatter pid ${squatter.pid}`);
    // Docked: the right edge of the work area, a 12 px margin, the full height less the margins.
    const geo = await page.evaluate(() => ({ x: screenX, y: screenY, w: outerWidth, h: outerHeight, aw: screen.availWidth, ah: screen.availHeight, al: screen.availLeft, at: screen.availTop }));
    const gap = geo.al + geo.aw - (geo.x + geo.w);
    check("the panel is docked to the right edge, full height", gap >= 6 && gap <= 18 && geo.w >= 380 && geo.w <= 640 && geo.h >= geo.ah - 40, JSON.stringify(geo));
    // Dark: the OS's own setting where this check may change it (macOS), else the page's.
    const pageDark = () => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches).catch(() => false);
    if (MAC && setDark(true).status === 0) {
      darkMode = !!(await until(pageDark, 6000, 200));
      if (!darkMode) (setDark(false), note("macOS's dark mode didn't switch here (System Events): the page's prefers-color-scheme instead"));
    }
    if (!darkMode) await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(1200);
    const isDark = await pageDark();
    check(`dark: the panel follows ${darkMode ? "the system's dark mode" : "prefers-color-scheme"}`, isDark);
    await shot(`6-port-${live ? "live" : "mock"}-dark`);
    screenShot("6-port-dark");
    if (darkMode) (setDark(false), (darkMode = false));
    else await page.emulateMedia({ colorScheme: null });
    fs.writeFileSync(path.join(SHOTS, "pane.txt"), pane());

    // ── wat's own terminal: its shell, a failed command in its log, and `wat` typed there ──
    if (termReady) {
      await page.keyboard.press("Escape").catch(() => {}); // the floating panel, out of the way
      await sleep(600);
      const focusTerm = () => term.evaluate(() => window.__watTerm.term.focus());
      const key = async (line) => {
        await focusTerm();
        await term.keyboard.type(line, { delay: 4 });
        await term.keyboard.press("Enter");
      };
      const termTabs = () => term.evaluate(() => window.__watTerm.tabs()).catch(() => []);
      const KEYS = { fix: MAC ? "Meta+." : "Control+.", newTab: MAC ? "Meta+t" : "Control+Shift+T" };
      const dockOf = () => findPage(first.browser, "dock", 10000);
      const dockSays = async () => { const d = await dockOf(); return d ? d.evaluate(() => document.body.innerText).catch(() => "") : ""; };
      const putAway = async () => {
        const d = await dockOf();
        await d?.locator("[data-wat-close]").click().catch(() => {});
        await until(async () => (await termData("watPanel")) !== "open", 5000);
        await sleep(400);
      };
      // Typed only once the shell is at its first prompt: until then its startup files are running,
      // and one of them may be asking something. Ubuntu's /etc/zsh/zshrc runs compinit, which asks
      // about completion directories others can write to (as on GitHub's runner) and takes the next
      // key as its answer; that is the system's question, answered as its user would.
      const termLast = async () => (await termText()).trimEnd().split("\n").pop() ?? "";
      let compinitNoted = false;
      const shellReady = async () => {
        await until(async () => (await termData("watPrompt")) === "1" || /\[n\]\?\s*$/.test(await termLast()), 15000);
        if (/\[n\]\?\s*$/.test(await termLast())) {
          if (!compinitNoted) note("this machine's zsh asked about insecure completion directories in wat's terminal too (its own compinit, not wat's): answered y");
          compinitNoted = true;
          await focusTerm();
          await term.keyboard.type("y");
        }
        return until(async () => (await termData("watPrompt")) === "1", 15000);
      };
      const atPrompt = await shellReady();
      check("wat's terminal is at the shell's first prompt before anything is typed", !!atPrompt, atPrompt ? "" : (await termText()).trim().split("\n").slice(-3).join(" / "));
      await key("cd ~/code/site && echo shell-$((6 * 7))");
      const answered = await until(async () => /shell-42/.test(await termText()), 10000);
      check("the terminal's shell runs what is typed", !!answered, (await termText()).trim().split("\n").slice(-2).join(" / "));
      const ran = Number(await termData("watCommands")) || 0;
      await key(serve);
      await until(async () => /Address already in use/.test(await termText()), 15000);
      await until(async () => (Number(await termData("watCommands")) || 0) > ran && !(await termData("watRunning")), 10000);
      const logged = { command: await termData("watLastCommand"), exit: await termData("watLastExit") };
      check("the failed command is in the terminal's log with its exit code", logged.command === serve && logged.exit === "1", JSON.stringify(logged));
      // The failure is caught: a duck beside it, its fix drawn behind the terminal, and one key to open it.
      const duck = await until(async () => (await termTabs())[0]?.ducks.find((d) => d.state === "ready" && d.shown), MODEL_WAIT, 100);
      check("the failed command gets a duck, its fix drawn behind the terminal with the panel still shut", !!duck && (await termData("watPanel")) !== "open" && !/wat → panel/.test((await termText()).split(serve).pop() ?? ""), `${JSON.stringify(duck)}, panel ${await panelState()}`);
      await sleep(400);
      await term.screenshot({ path: path.join(SHOTS, "packaged-10-terminal-failed.png") }).catch(() => {});
      await focusTerm();
      const tKey = Date.now();
      await term.keyboard.press(KEYS.fix);
      const fromKey = await until(async () => /old-landing/.test(await dockSays()) && (await termData("watPanel")) === "open", MODEL_WAIT, 50);
      check(`${MAC ? "Cmd+." : "Ctrl+."} opens the panel on that screen`, !!fromKey && /Port 3000/.test(await dockSays()), `${Date.now() - tKey} ms from the key`);
      await putAway();
      // Without FUSE an AppImage unpacks itself for each run and removes that copy when the run
      // ends: the `wat` typed in tmux above took the running app's files with it. A mounted AppImage
      // (a desktop, the release workflow) keeps them for as long as the app runs.
      if (appImage && noFuse) note("no FUSE here: the AppImage's unpacked copy is gone once any run of it ends, so `wat` in its own terminal is checked only where it mounts");
      else {
        const before = await panelState();
        const t3 = Date.now();
        await key("wat");
        const said = await until(async () => /wat → panel/.test(await termText()), 20000);
        const dock = await findPage(first.browser, "dock", 10000);
        const dockBody = () => (dock ? dock.evaluate(() => document.body.innerText).catch(() => "") : "");
        await until(async () => /old-landing|didn't come out/.test(await dockBody()), MODEL_WAIT, 100);
        const inMs = Date.now() - t3;
        const open = await until(async () => (await panelPx()) >= 340 && (await termData("watPanel")) === "open", 5000);
        const drawn = await dockBody();
        check("wat typed in wat's terminal opens the panel in that window", !!said && before.startsWith("closed, 0 ") && !!open, `${before} -> ${await panelState()}`);
        check(`and it shows the port fix from the terminal's own log (${live ? "live model" : "mock model"})`, /Port 3000/.test(drawn) && drawn.includes("old-landing"), `${inMs} ms from typing wat`);
        await sleep(live ? 4000 : 1500);
        await term.screenshot({ path: path.join(SHOTS, "packaged-11-terminal-wat.png") }).catch(() => {});
        await dock?.screenshot({ path: path.join(SHOTS, "packaged-11-terminal-panel.png") }).catch(() => {});
        screenShot("11-terminal-wat");
        await putAway();
      }

      // ── Links in the output: a file with a line opens in the editor, a port opens who holds it ──
      fs.mkdirSync(path.join(project, "src"), { recursive: true });
      fs.writeFileSync(path.join(project, "src", "app.ts"), "export const port: number = 'no';\n");
      const at = (needle) => term.evaluate((needle) => {
        const t = window.__watTerm.term, b = t.buffer.active;
        for (let r = b.length - 1; r >= 0; r--) {
          const line = b.getLine(r)?.translateToString(true) ?? "";
          const i = line.indexOf(needle);
          if (i < 0 || line.includes("echo")) continue;
          const el = t.element.querySelector(".xterm-screen").getBoundingClientRect();
          return { x: el.left + (i + needle.length / 2) * (el.width / t.cols), y: el.top + (r - b.viewportY + 0.5) * (el.height / t.rows) };
        }
        return null;
      }, needle);
      const tip = () => term.evaluate(() => document.querySelector(".wat-link .tip")?.textContent ?? null).catch(() => null);
      const said0 = Number(await termData("watCommands")) || 0;
      await key('echo "src/app.ts:1:14 - error TS2322; up on localhost:3000 since 12:30:45"');
      await until(async () => (Number(await termData("watCommands")) || 0) > said0 && !(await termData("watRunning")), 8000);
      await sleep(500);
      const fileAt = await at("src/app.ts:1:14");
      if (fileAt) { await term.mouse.move(fileAt.x, fileAt.y); await sleep(500); }
      const fileTip = await tip();
      await term.screenshot({ path: path.join(SHOTS, "packaged-12-terminal-link.png") }).catch(() => {});
      if (fileAt) await term.mouse.click(fileAt.x, fileAt.y);
      const given = await until(() => (fs.existsSync(editorSaid) ? fs.readFileSync(editorSaid, "utf8").trim().split("\n") : null), 6000);
      check("a file with a line in the output is a link, and a click opens the editor there", !!fileTip && Array.isArray(given) && given.join(" ") === `--goto ${path.join(project, "src", "app.ts")}:1:14`, `tip ${JSON.stringify(fileTip)}, $EDITOR got ${JSON.stringify(given)}`);
      const timeAt = await at("12:30:45");
      if (timeAt) { await term.mouse.move(timeAt.x, timeAt.y); await sleep(400); }
      const timeTip = await tip();
      const portAt = await at("localhost:3000");
      if (portAt) { await term.mouse.move(portAt.x, portAt.y); await sleep(400); }
      const portTip = await tip();
      if (portAt) await term.mouse.click(portAt.x, portAt.y);
      const whoHolds = await until(async () => { const t = await dockSays(); return /old-landing/.test(t) && /Read from this machine/.test(t) ? t : null; }, 10000, 100);
      check("a port in the output is a link (a time of day is not): a click opens who holds it, read from this machine", !!portTip && timeTip === null && !!whoHolds && alive(squatter.pid), `tip ${JSON.stringify(portTip)}: ${(whoHolds || (await dockSays())).replace(/\s+/g, " ").slice(0, 100)}`);
      await sleep(600);
      await term.screenshot({ path: path.join(SHOTS, "packaged-13-terminal-port.png") }).catch(() => {});
      await putAway();

      // ── A second tab: a long command in the first ends while it is behind, and is announced;
      //    the second has its own shell and log, and the fix there is about its own failure ──
      const apiDir = path.join(HOME, "code", "api");
      fs.mkdirSync(apiDir, { recursive: true });
      fs.writeFileSync(path.join(apiDir, "deploy.sh"), "#!/bin/sh\necho deployed\n", { mode: 0o644 });
      await key("sleep 11");
      await sleep(300);
      await term.keyboard.press(KEYS.newTab);
      const two = await until(async () => (await termData("watTabs")) === "2", 8000);
      await shellReady();
      await key("cd ~/code/api");
      await until(async () => (await termTabs())[1]?.title === "api", 8000);
      await key("./deploy.sh");
      await until(async () => (await termData("watLastExit")) === "126", 10000);
      const told = await until(async () => /sleep 11/.test(await termData("watLastAlert")), 20000);
      check("a command that ran over 10 s and ended in the tab behind is announced, once", !!two && !!told && (await termData("watAlerts")) === "1" && /^✓ sleep 11 finished in 1\ds$/.test(await termData("watLastAlert")), `${await termData("watAlerts")} sent: ${await termData("watLastAlert")}`);
      await until(async () => (await termTabs())[1]?.ducks.some((d) => d.state === "ready"), MODEL_WAIT, 100);
      // (typed where the packaged `wat` can run; else the duck's key, which needs no command)
      if (appImage && noFuse) { await focusTerm(); await term.keyboard.press(KEYS.fix); } else await key("wat");
      const own = (await until(async () => { const t = await dockSays(); return /deploy\.sh/.test(t) && (await termData("watPanel")) === "open" ? t : null; }, MODEL_WAIT, 100)) || (await dockSays());
      const strip = await termTabs();
      check("the second tab has its own shell and log: the fix there is about its own failure", strip.length === 2 && strip[0].title === "site" && strip[1].title === "api" && strip[1].active && (live ? /deploy\.sh/.test(own) : /deploy\.sh isn't executable/.test(own)) && !/old-landing/.test(own), `${strip.map((t) => `${t.title} (${t.state})`).join(", ")}; panel: ${own.replace(/\s+/g, " ").slice(0, 70)}`);
      await sleep(live ? 4000 : 1200);
      await term.screenshot({ path: path.join(SHOTS, "packaged-14-terminal-tabs.png") }).catch(() => {});
      await putAway();

      // ── What came with 0.1.2, in the packaged app: what a tab has running, the steps to run a
      //    project, a fix's share card, and the guard a coding agent's hook asks ──
      const chips = () => term.evaluate(() => window.__watTerm.services()).catch(() => []);
      const ranLine = async (line, ms = 15000) => until(async () => (await termData("watLastCommand")) === line && !(await termData("watRunning")), ms);
      const sPort = await freePort();
      const sLine = `${PYTHON} -m http.server ${sPort} --bind 127.0.0.1`;
      await key(sLine);
      const chip = await until(async () => (await chips()).find((c) => c.port === sPort && c.status === "up"), 20000, 200);
      check("a server started in a tab shows in the strip under the terminal, with its port", !!chip && chip.name === "api" && chip.buttons.join() === "Open,Stop" && alive(chip.pid), JSON.stringify((await chips()).map((c) => c.text)));
      await sleep(500);
      await term.screenshot({ path: path.join(SHOTS, "packaged-20-services.png") }).catch(() => {});
      await focusTerm();
      await term.keyboard.press("Control+c");
      const cleared = await until(async () => !(await chips()).some((c) => c.name === "api") && !(await termData("watRunning")), 10000, 200);
      check("ended with Ctrl+C, it leaves the strip", !!cleared, JSON.stringify((await chips()).map((c) => c.text)));

      // A share card: the port old-landing holds, the fix run from its screen, then the picture.
      const downloads = path.join(HOME, "Downloads");
      const landing = squatter;
      try {
        const had = (await termTabs())[1]?.ducks.length ?? 0;
        await key(serve);
        await ranLine(serve);
        await until(async () => { const d = (await termTabs())[1]?.ducks ?? []; return d.length > had && d.every((x) => x.state === "ready"); }, MODEL_WAIT, 100);
        await focusTerm();
        await term.keyboard.press(KEYS.fix);
        const dock = await dockOf();
        const stopIt = dock.getByRole("button", { name: /Stop it/ }).first();
        await stopIt.waitFor({ timeout: MODEL_WAIT }).catch(() => {});
        await sleep(600);
        await stopIt.click().catch(() => {});
        const sure = dock.getByRole("button", { name: /^Stop old-landing\?/ });
        await sure.waitFor({ timeout: 8000 }).catch(() => {});
        await sleep(600);
        await sure.click().catch(() => {});
        const offer = dock.locator("[data-wat-share-open]");
        await offer.waitFor({ timeout: MODEL_WAIT }).catch(() => {});
        await until(() => landing.exitCode !== null || landing.signalCode !== null, 5000);
        check("a fix that worked offers a share card", (await offer.count()) === 1 && landing.signalCode !== null, `old-landing ${landing.signalCode ?? "alive"}`);
        await sleep(1200);
        await offer.click().catch(() => {});
        await dock.locator("[data-wat-share=ready]").waitFor({ timeout: 15000 }).catch(() => {});
        const before = fs.existsSync(downloads) ? fs.readdirSync(downloads).length : 0;
        await sleep(500);
        await dock.screenshot({ path: path.join(SHOTS, "packaged-21-share-card.png") }).catch(() => {});
        await dock.locator("[data-wat-share-save]").click().catch(() => {});
        await dock.locator("[data-wat-share=saved]").waitFor({ timeout: 10000 }).catch(() => {});
        const cards = fs.existsSync(downloads) ? fs.readdirSync(downloads).filter((f) => /^wat-card-\d{8}-\d{6}\.png$/.test(f)) : [];
        const bytes = cards.length === 1 ? fs.readFileSync(path.join(downloads, cards[0])) : null;
        // (a PNG says its size in its first chunk: width and height at bytes 16 and 20)
        const size = bytes && bytes.subarray(1, 4).toString() === "PNG" ? { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) } : null;
        const savedAs = await dock.locator("[data-wat-share-path]").innerText().catch(() => "");
        const state = await dock.locator("[data-wat-share]").getAttribute("data-wat-share").catch(() => null);
        check("the card is saved to Downloads as one PNG, 1200×630, with no home folder in its bytes", before === 0 && cards.length === 1 && size?.w === 1200 && size?.h === 630 && bytes.length > 20000 && !bytes.includes(HOME), JSON.stringify({ cards, size, bytes: bytes?.length, state, savedAs, folder: downloads, there: fs.existsSync(downloads) ? fs.readdirSync(downloads) : null }));
        if (bytes) fs.copyFileSync(path.join(downloads, cards[0]), path.join(SHOTS, "packaged-21-share-card-file.png"));
      } finally {
        await putAway();
        // The fix stopped old-landing and ran the command again, as its button said: the tab now
        // serves port 3000. Ended there, and old-landing is put back for what comes after.
        if (landing.signalCode !== null || landing.exitCode !== null) {
          const reran = await until(async () => (await chips()).find((c) => c.name === "api" && c.port === 3000 && c.status === "up"), 10000, 200);
          check("the fix's command ran again in the tab, and shows in the strip on the port it now holds", !!reran, JSON.stringify((await chips()).map((c) => c.text)));
          await focusTerm();
          await term.keyboard.press("Control+c");
          await until(async () => !(await termData("watRunning")) && !(await portHeld()), 10000, 200);
          squatter = spawn(PYTHON, ["-m", "http.server", "3000", "--bind", "127.0.0.1"], { stdio: "ignore", cwd: old });
          await until(portHeld, 10000, 200);
        }
      }

      if (appImage && noFuse) note("no FUSE here: `wat run this` and the agent guard need the packaged `wat`, checked only where the AppImage mounts");
      else {
        // The steps to run a project, read from its files; one of them typed into the tab by a click.
        const KEY = ["sk", "live", "packagedRunThis0123456789abcdef"].join("_");
        const shop = path.join(HOME, "code", "shop");
        fs.mkdirSync(path.join(shop, "uploads"), { recursive: true });
        fs.writeFileSync(path.join(shop, "Makefile"), ".PHONY: setup dev\n\nsetup:\n\t@echo set up\n\ndev:\n\t@echo dev\n");
        fs.writeFileSync(path.join(shop, ".env.example"), `DATABASE_URL=postgres://user:${KEY}@localhost/shop\nSTRIPE_SECRET_KEY=${KEY}\n`);
        for (const n of [1, 2]) fs.writeFileSync(path.join(shop, "uploads", `receipt-${n}.pdf`), "pdf".repeat(3000));
        await key("cd ~/code/shop");
        await ranLine("cd ~/code/shop");
        await key("wat run this");
        const dock = await dockOf();
        await dock.locator("[data-wat-runthis]").waitFor({ timeout: 20000 }).catch(() => {});
        await ranLine("wat run this");
        const stepsOf = () => dock.evaluate(() => [...document.querySelectorAll("[data-wat-runthis-steps] > li")].map((li) => ({ kind: li.dataset.stepKind, state: li.dataset.step, current: li.getAttribute("aria-current") === "step" }))).catch(() => []);
        const plan = await dock.evaluate(() => document.querySelector("[data-wat-runthis]")?.innerText ?? "").catch(() => "");
        const steps = await stepsOf();
        check("wat run this lists the steps from the folder's own files, and runs none of them", steps.map((s) => s.kind).join() === "env,setup,dev" && steps[0].current && /cp \.env\.example \.env/.test(plan) && /make setup/.test(plan) && !fs.existsSync(path.join(shop, ".env")), steps.length ? JSON.stringify(steps) : (await dockSays()).replace(/\s+/g, " ").slice(0, 300));
        check("the env file is read for its names only: no value reaches the panel", /DATABASE_URL and STRIPE_SECRET_KEY/.test(plan) && !(await dock.evaluate(() => document.documentElement.outerHTML).catch(() => KEY)).includes(KEY), plan.replace(/\s+/g, " ").slice(0, 140));
        await sleep(500);
        await term.screenshot({ path: path.join(SHOTS, "packaged-22-run-this.png") }).catch(() => {});
        await dock.locator("[data-wat-runthis-go]").click().catch(() => {});
        const copied = await ranLine("cp .env.example .env");
        const ticked = await until(async () => (await stepsOf()).find((s) => s.kind === "env" && s.state === "done"), 15000);
        // (a long prompt wraps the line in a narrow terminal: read without the line ends)
        const onScreen = /cp \.env\.example \.env/.test((await termText()).replace(/\n/g, ""));
        const made = fs.existsSync(path.join(shop, ".env"));
        const tabNow = (await termTabs()).find((t) => t.active);
        check("a click on a step types its command into the tab, where it runs and shows", !!copied && !!ticked && onScreen && made, JSON.stringify({
          logged: !!copied, ticked: !!ticked, onScreen, made, steps: await stepsOf(),
          tab: { title: tabNow?.title, state: tabNow?.state, running: await termData("watRunning"), atPrompt: await termData("watPrompt"), lastCommand: await termData("watLastCommand"), lastExit: await termData("watLastExit"), cols: await term.evaluate(() => window.__watTerm.term.cols).catch(() => null) },
          said: (await dockSays()).replace(/\s+/g, " ").slice(-160), screen: (await termText()).trimEnd().split("\n").slice(-4),
        }));
        await putAway();

        // A coding agent's hook, as Claude Code runs it from some other terminal: the facts on the
        // floating panel, and the answer the click gives it.
        const hookIn = (command) => JSON.stringify({ session_id: "agent-1", transcript_path: "/dev/null", cwd: shop, permission_mode: "default", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, tool_use_id: "toolu_1" });
        const hook = (command, env = tmuxEnv) => {
          const p = spawn(path.join(HOME, ".local/bin/wat"), ["guard", "hook", "claude"], { env, cwd: shop, stdio: ["pipe", "pipe", "pipe"] });
          let out = "";
          p.stdout.on("data", (d) => (out += d));
          p.stdin.end(command === null ? "" : hookIn(command));
          return new Promise((res) => p.on("close", (code) => { let d = null; try { d = JSON.parse(out).hookSpecificOutput; } catch {} res({ code, out, d }); }));
        };
        const quiet = await hook("ls -la && make setup");
        check("the agent guard's hook says nothing about a command that isn't risky", quiet.code === 0 && quiet.out === "", JSON.stringify(quiet));
        const asking = hook(`STRIPE_SECRET_KEY=${KEY} rm -rf uploads`);
        const float = await findPage(first.browser, "float");
        await float?.locator("[data-wat-guard=asking]").waitFor({ timeout: 15000 }).catch(() => {});
        const facts = (await float?.evaluate(() => document.querySelector("[data-wat-guard]")?.innerText ?? "").catch(() => "")) ?? "";
        check("a risky command from an agent's hook is shown first, with what it would do read from this machine", /wants to run this/.test(facts) && /uploads[\s\S]*2 files/.test(facts) && /Deny/.test(facts) && !facts.includes(KEY), facts.replace(/\s+/g, " ").slice(0, 200));
        await sleep(600);
        await float?.screenshot({ path: path.join(SHOTS, "packaged-23-guard.png") }).catch(() => {});
        await float?.locator("[data-wat-guard-deny]").click().catch(() => {});
        const denied = await Promise.race([asking, sleep(15000).then(() => ({ code: null, out: "(no answer in 15 s)", d: null }))]);
        check("Deny answers the hook with deny and a reason, and nothing was deleted", denied.code === 0 && denied.d?.hookEventName === "PreToolUse" && denied.d.permissionDecision === "deny" && /^The user denied this in wat/.test(denied.d.permissionDecisionReason) && fs.existsSync(path.join(shop, "uploads", "receipt-1.pdf")), denied.out.slice(0, 260));
        await float?.keyboard.press("Escape").catch(() => {});
        // With no wat to ask (a home with no runtime.json), the hook hands the question back at once.
        const nowhere = path.join(tmp, "no-wat-home");
        fs.mkdirSync(nowhere, { recursive: true });
        const t0 = Date.now();
        const alone = await hook("rm -rf uploads", { ...tmuxEnv, WAT_HOME: nowhere, WAT_APP: "" });
        check("with wat not running the hook answers ask, at once, and starts nothing", alone.code === 0 && alone.d?.permissionDecision === "ask" && Date.now() - t0 < 8000, `${alone.d?.permissionDecision}: ${alone.d?.permissionDecisionReason} (${Date.now() - t0} ms)`);
        // (back where the tab was, for the tabs wat reopens)
        await key("cd ~/code/api");
        await until(async () => (await termTabs())[1]?.title === "api", 8000);
      }
    }
    console.log(`\ntimings: bridge up ${first.bridgeMs} ms, settings drawn ${settingsMs} ms after launch; wat → panel ${cliMs} ms; "Port 3000" ${firstMs} ms, holder named ${screenMs} ms\n`);

    // ── The app isn't running: the packaged `wat` starts it (WAT_APP) ──
    await first.browser.close().catch(() => {});
    await stop(app.pid);
    // With its shells still open: each is ended before the app's own teardown, so the pty's native
    // side has nothing left to report into a runtime that is going away (which aborts the process).
    const crashed = /Napi::Error|terminate called/.test(appLog);
    const quitCode = app.exitCode;
    check("the app quits, cleanly, with its terminal's shells open", !alive(app.pid) && !crashed && (appImage || quitCode === 0), `exit ${quitCode ?? app.signalCode ?? "?"}${crashed ? `: ${appLog.split("\n").filter((l) => /Napi|terminate/.test(l)).join(" / ")}` : ""}`);
    app = null;
    if (ROOT_USER && !MAC) note("as root, the app can't start without --no-sandbox, which only a launcher by hand passes: skipping the cold start");
    else {
      // (the app's runtime.json can outlive it: only one written after this is the new app's)
      fs.rmSync(runtime, { force: true });
      // (counted, not matched: `clear` leaves tmux's scrollback on macOS, where the last run's
      // lines would answer at once)
      type("clear");
      await until(() => (tmux("clear-history", "-t", "proof"), !/Address already in use|wat → panel/.test(pane())), 5000);
      const busy = count(/Address already in use/g), handed = count(/wat → panel|can't reach/g);
      type(serve);
      await until(() => count(/Address already in use/g) > busy, 15000);
      const t2 = Date.now();
      type("wat");
      await until(() => count(/wat → panel|can't reach/g) > handed, 30000);
      const coldMs = Date.now() - t2;
      const said = pane().split(serve).pop() ?? ""; // what this `wat` said
      const rt = await until(() => { try { const r = JSON.parse(fs.readFileSync(runtime, "utf8")); return alive(r.pid) ? r : null; } catch { return null; } }, 10000);
      cold = rt?.pid ?? null;
      check("with the app not running, the packaged wat starts it and hands it the ask", /wat → panel/.test(said) && !!cold && alive(cold), `${coldMs} ms until "${/wat → panel/.test(said) ? "wat → panel" : said.trim().split("\n").slice(-4).join(" / ")}"`);
      if (cold && !MAC) {
        // Started the way a user's would be: no --no-sandbox, unless the AppImage's own launcher adds
        // it (it does where the kernel keeps user namespaces from unprivileged apps, Ubuntu 24.04).
        const argv = fs.readFileSync(`/proc/${cold}/cmdline`, "utf8").split("\0").filter(Boolean);
        const unsandboxed = argv.includes("--no-sandbox");
        if (appImage) note(`the AppImage's launcher ${unsandboxed ? "added --no-sandbox (user namespaces are blocked here)" : "kept the sandbox"}`);
        else check("it runs with Chromium's sandbox on", !unsandboxed && argv.includes("--from-cli"), argv.slice(0, 3).join(" "));
      }
      await sleep(live ? 30000 : 4000);
      screenShot("7-cold-start");
      if (cold) await stop(cold);
      check("and quits again", !cold || !alive(cold));
      cold = null;
    }

    // ── Out of date: an AppImage replaced in place keeps the old hooks in its script; an app that
    //    moved leaves a link to where it was. Opened by hand, the app offers to replace it. ──
    if (appImage) fs.writeFileSync(link, fs.readFileSync(link, "utf8").replace(/__wat_precmd/, "__wat_precmd_old"), { mode: 0o755 });
    else {
      fs.rmSync(link);
      fs.symlinkSync(path.join(tmp, "old-copy", MAC ? "wat.app/Contents/Resources" : "resources", "cli", "wat"), link);
    }
    const again = await openByHand();
    const p2 = again.page;
    let offered = "";
    if (p2) {
      const sec = p2.locator("[data-terminal-setup]");
      await sec.getByText(/from an older copy of wat/).waitFor({ timeout: 15000 }).catch(() => {});
      offered = ((await sec.innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      await p2.waitForTimeout(2500); // the section is kept in view while the page above it settles
      await p2.screenshot({ path: path.join(SHOTS, "packaged-8-stale-offer.png") });
    }
    if (termReady) {
      const term2 = await findPage(again.browser, "terminal");
      const back = term2 && (await until(async () => { const t = await term2.evaluate(() => window.__watTerm.tabs()).catch(() => []); return t.length === 2 && t.every((x) => x.cwd) ? t : null; }, 15000));
      check("opened again, the terminal has the tabs it had, each in its folder", !!back && back[0].cwd === path.join(HOME, "code", "site") && back[1].cwd === path.join(HOME, "code", "api") && back[1].active, JSON.stringify((back || []).map((t) => [t.title, t.cwd.replace(HOME, "~"), t.active])));
      const kept = path.join(userData, "terminal-tabs.json");
      const read = () => (fs.existsSync(kept) ? fs.readFileSync(kept, "utf8") : "");
      const apiDir = path.join(HOME, "code", "api");
      // (the file is written 300 ms after the tabs change, so the one just reopened is waited for)
      const keptText = (await until(() => (read().includes(apiDir) ? read() : null), 8000)) || read();
      const word = keptText.match(/deploy|http\.server|sleep|echo/);
      const mode = fs.existsSync(kept) ? fs.statSync(kept).mode & 0o777 : 0;
      check(
        "what was kept for that is folders and titles only",
        keptText.includes(apiDir) && !word && (mode & 0o077) === 0,
        `${JSON.stringify({ api: keptText.includes(apiDir), word: word && keptText.slice(Math.max(0, word.index - 60), word.index + 40), mode: mode.toString(8) })} ${keptText.replaceAll(HOME, "~").slice(0, 300)}`,
      );
      await term2?.screenshot({ path: path.join(SHOTS, "packaged-15-terminal-restored.png") }).catch(() => {});
    }
    check("an out-of-date wat command: opened by hand, the app offers to replace it", /from an older copy of wat/.test(offered) && /Replace it/.test(offered), offered.slice(0, 120));
    if (p2) {
      const sec = p2.locator("[data-terminal-setup]");
      const state = () => (appImage ? fs.readFileSync(link, "utf8") : fs.readlinkSync(link));
      const before = state();
      await sec.getByRole("button", { name: "Replace it" }).click().catch(() => {});
      await p2.waitForTimeout(1200);
      const shown = ((await sec.innerText().catch(() => "")) || "").replace(/\s+/g, " ");
      const untouched = state() === before;
      await p2.screenshot({ path: path.join(SHOTS, "packaged-9-stale-ask.png") });
      await sec.getByRole("button", { name: /Make these changes/ }).click().catch(() => {});
      await p2.locator('[data-terminal-setup="done"]').waitFor({ timeout: 10000 }).catch(() => {});
      const fixed = appImage ? !state().includes("__wat_precmd_old") && state().includes(appImage) : /\/[Rr]esources\/cli\/wat$/.test(state()) && fs.existsSync(state());
      check("Replace names the file, changes nothing until clicked, then puts this app's wat back", /Replace ~\/\.local\/bin\/wat/.test(shown) && untouched && fixed, shown.slice(0, 140));
      await again.browser.close().catch(() => {});
    }

    if (results.some((r) => !r.ok)) console.log("\napp log:\n" + appLog.split("\n").filter((l) => !/dbus/.test(l)).slice(-30).join("\n"));
    await done();
  } catch (e) {
    check("ran to the end", false, e.stack || String(e));
    if (appLog) console.log("\napp log:\n" + appLog.split("\n").filter((l) => !/dbus/.test(l)).slice(-30).join("\n"));
    await done(1);
  }
})();
