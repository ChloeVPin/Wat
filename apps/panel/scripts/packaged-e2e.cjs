#!/usr/bin/env node
// The PACKAGED app, end to end, as someone who just downloaded it: no repo, no Node on PATH.
//
//   pnpm --filter @wat/panel package      (builds dist/*.tar.gz, *.AppImage, *.deb)
//   xvfb-run -a -s "-screen 0 2560x1800x24" node apps/panel/scripts/packaged-e2e.cjs [--from <tar.gz|AppImage|dir>] [--shots <dir>]
//
// A scratch HOME and PATH (/usr/bin:/bin: no node there), the app started by hand the way a launcher
// would, its first-run settings, "wat in your terminal" clicked (link + zsh hook), then a real port
// conflict in a real zsh in tmux and the packaged `wat` typed after it. Uses the mock model, or a
// live one when WAT_API_KEY/WAT_BASE_URL/WAT_MODEL are set. Prints sizes and timings.
//
// Runs as any user. As root (CI containers, this sandbox) Electron needs --no-sandbox, which a
// launcher started by hand passes here; the CLI starting the app itself can't, so that step only
// runs as a normal user.
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../../..");
const PANEL = path.join(ROOT, "apps/panel");
const { chromium } = require(require.resolve("playwright", { paths: [path.join(ROOT, "evals")] }));

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const live = !!(process.env.WAT_API_KEY && process.env.WAT_BASE_URL);
const SHOTS = arg("--shots") || fs.mkdtempSync(path.join(os.tmpdir(), "wat-packaged-shots-"));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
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
const duSync = (p) => Number(execFileSync("du", ["-sb", p], { encoding: "utf8" }).split("\t")[0]);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wat-packaged-"));
  const HOME = path.join(tmp, "home");
  fs.mkdirSync(HOME);
  const USER_PATH = "/usr/bin:/bin";
  let app, mock, squatter;
  const tmuxEnv = { HOME, PATH: USER_PATH, TERM: "xterm-256color", LANG: "C.UTF-8", TMUX_TMPDIR: tmp, SHELL: "/usr/bin/zsh" };
  const tmux = (...a) => spawnSync("tmux", ["-L", "wat-packaged", ...a], { env: tmuxEnv, encoding: "utf8" });
  const done = (code) => {
    // The app is its own process group (an AppImage's runtime starts the app as a child): stop the
    // whole group, and wait for it, so nothing writes into the scratch home once it is removed.
    const group = app?.pid;
    try { if (group) process.kill(-group, "SIGTERM"); } catch {}
    try { mock?.kill(); } catch {}
    try { squatter?.kill(); } catch {}
    tmux("kill-server");
    for (let i = 0; group && i < 50; i++) {
      try { process.kill(-group, 0); } catch { break; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${SHOTS}`);
    process.exit(code ?? (failed ? 1 : 0));
  };
  setTimeout(() => (check("finished within 6 minutes", false), done(1)), 6 * 60_000).unref();

  try {
    // ── The download, unpacked where a user would put it ──
    const dist = path.join(PANEL, "dist");
    const from = arg("--from") || fs.readdirSync(dist).filter((f) => f.endsWith(".tar.gz")).map((f) => path.join(dist, f))[0];
    if (!from || !fs.existsSync(from)) throw new Error("nothing to test: build it first (pnpm --filter @wat/panel package) or pass --from");
    let exe, appImage = null;
    if (from.endsWith(".tar.gz")) {
      fs.mkdirSync(path.join(tmp, "apps"));
      execFileSync("tar", ["-xzf", from, "-C", path.join(tmp, "apps")]);
      const dir = path.join(tmp, "apps", fs.readdirSync(path.join(tmp, "apps"))[0]);
      exe = path.join(dir, "wat-app");
      console.log(`download ${path.basename(from)}: ${mb(fs.statSync(from).size)}; unpacked ${mb(duSync(dir))}`);
    } else if (from.endsWith(".AppImage")) {
      appImage = path.join(tmp, "Apps", "wat.AppImage");
      fs.mkdirSync(path.dirname(appImage));
      fs.copyFileSync(from, appImage);
      fs.chmodSync(appImage, 0o755);
      exe = appImage;
      // Without FUSE (containers, CI) an AppImage can't mount: it unpacks itself each run instead.
      if (!fs.existsSync("/bin/fusermount") && !fs.existsSync("/usr/bin/fusermount") && !fs.existsSync("/usr/bin/fusermount3")) Object.assign(tmuxEnv, { APPIMAGE_EXTRACT_AND_RUN: "1", TMPDIR: tmp });
      console.log(`download ${path.basename(from)}: ${mb(fs.statSync(from).size)}`);
    } else {
      exe = path.join(from, "wat-app");
      console.log(`unpacked app ${from}: ${mb(duSync(from))}`);
    }
    check("no node on the user's PATH", spawnSync("sh", ["-c", "command -v node"], { env: { PATH: USER_PATH } }).status !== 0, USER_PATH);

    // ── A model: the offline mock, or a live one from the environment ──
    const model = live
      ? { WAT_API_KEY: process.env.WAT_API_KEY, WAT_BASE_URL: process.env.WAT_BASE_URL, WAT_MODEL: process.env.WAT_MODEL || "" }
      : await (async () => {
          const port = await freePort();
          mock = spawn(path.join(ROOT, "evals/node_modules/.bin/tsx"), ["mock-model.ts"], { cwd: path.join(ROOT, "evals"), env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
          await until(() => new Promise((r) => { const c = net.connect(port, "127.0.0.1"); c.on("connect", () => (c.destroy(), r(true))); c.on("error", () => r(false)); }), 15000);
          return { WAT_API_KEY: "mock", WAT_BASE_URL: `http://127.0.0.1:${port}/v1`, WAT_MODEL: "mock" };
        })();
    const MODEL_WAIT = live ? 120_000 : 20_000;

    // ── Opened by hand, the first time ──
    const cdp = await freePort();
    const appEnv = {
      HOME, PATH: USER_PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY || "", LANG: "C.UTF-8", SHELL: "/usr/bin/zsh",
      ...(appImage ? { APPIMAGE_EXTRACT_AND_RUN: "1", TMPDIR: tmp } : {}),
      // A live model needs this machine's network setup: a proxy and its CA, in sandboxes. Not
      // SSL_CERT_FILE: with it set, Electron's main process ignores NODE_EXTRA_CA_CERTS.
      ...(live ? Object.fromEntries(["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS"].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) : {}),
      ...model,
    };
    const scale = process.env.WAT_SHOT_SCALE || "2";
    const t0 = Date.now();
    app = spawn(exe, [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), `--remote-debugging-port=${cdp}`, `--force-device-scale-factor=${scale}`], { env: appEnv, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let appLog = "";
    app.stdout.on("data", (d) => (appLog += d));
    app.stderr.on("data", (d) => (appLog += d));
    const runtime = path.join(HOME, ".wat", "runtime.json");
    await until(() => fs.existsSync(runtime), 30000, 25);
    const bridgeMs = Date.now() - t0;
    check("the app starts and its bridge is up (runtime.json, mode 600)", fs.existsSync(runtime) && (fs.statSync(runtime).mode & 0o777) === 0o600, `${bridgeMs} ms`);
    const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`).catch(() => null), 20000, 100);
    const page = await until(() => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().endsWith("index.html")), 10000, 50);
    page.on("console", (m) => m.type() === "error" && console.log("  renderer:", m.text().slice(0, 300)));
    await page.getByText("Who draws your screens?").waitFor({ timeout: 20000 });
    const settingsMs = Date.now() - t0;
    check("first open shows settings", true, `drawn ${settingsMs} ms after launch`);
    const section = page.locator("[data-terminal-setup]");
    await section.waitFor({ timeout: 10000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(SHOTS, "packaged-1-first-run.png") });
    await section.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, "packaged-2-terminal-offer.png") });

    // ── "wat in your terminal": shown first, then made ──
    await section.getByRole("button", { name: "Set it up" }).click();
    await section.getByRole("button", { name: "zsh", exact: true }).click();
    await section.getByText(".zshrc").first().waitFor();
    await page.waitForTimeout(500);
    const asked = await section.innerText();
    check("it says what it will touch: ~/.local/bin/wat and the lines for ~/.zshrc", /~\/\.local\/bin\/wat/.test(asked) && /eval "\$\(wat init zsh\)"/.test(asked) && /~\/\.zshrc/.test(asked));
    check("nothing is touched before the click", !fs.existsSync(path.join(HOME, ".local/bin/wat")) && !fs.existsSync(path.join(HOME, ".zshrc")));
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, "packaged-3-terminal-ask.png") });
    await section.getByRole("button", { name: /Make these changes/ }).click();
    await page.locator('[data-terminal-setup="done"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, "packaged-4-terminal-done.png") });
    const link = path.join(HOME, ".local/bin/wat");
    const linked = appImage ? fs.readFileSync(link, "utf8").includes(appImage) : fs.readlinkSync(link).endsWith("/resources/cli/wat");
    check(appImage ? "~/.local/bin/wat runs this AppImage" : "~/.local/bin/wat links to the app's own wat", linked, appImage ? "script" : fs.readlinkSync(link));
    const rc = fs.readFileSync(path.join(HOME, ".zshrc"), "utf8");
    check("~/.zshrc gets the PATH line and the hook", rc.includes('export PATH="$HOME/.local/bin:$PATH"') && rc.includes('eval "$(wat init zsh)"'), rc.trim().split("\n").join(" | "));
    // Back out of settings: Esc.
    await page.keyboard.press("Escape");

    // ── A real failure in a real shell: a port someone else holds ──
    // The old dev server nobody stopped, in a project of its own.
    const old = path.join(HOME, "code", "old-landing");
    fs.mkdirSync(old, { recursive: true });
    squatter = spawn("python3", ["-m", "http.server", "3000", "--bind", "127.0.0.1"], { stdio: "ignore", cwd: old });
    await sleep(600);
    const project = path.join(HOME, "code", "site");
    fs.mkdirSync(project, { recursive: true });
    tmux("new-session", "-d", "-s", "proof", "-x", "150", "-y", "40", "-c", project, "zsh -i");
    const pane = () => tmux("capture-pane", "-p", "-t", "proof").stdout;
    const type = (line) => tmux("send-keys", "-t", "proof", "-l", "--", line).status === 0 && tmux("send-keys", "-t", "proof", "Enter");
    await until(() => /%|#|\$/.test(pane()), 8000);
    type("whence -p wat; command -v node || echo no node; echo hook=$WAT_SHELL_HOOK");
    await until(() => /hook=/.test(pane()), 8000);
    const shellSees = pane();
    check("a new zsh finds wat, no node, and loads the hook", shellSees.includes(`${HOME}/.local/bin/wat`) && /no node/.test(shellSees) && /hook=zsh/.test(shellSees));
    type("python3 -m http.server 3000 --bind 127.0.0.1");
    await until(() => /Address already in use/.test(pane()), 15000);
    check("the command fails in the pane", /Address already in use/.test(pane()));
    const t1 = Date.now();
    type("wat");
    await until(() => /wat → panel|can't reach/.test(pane()), 20000);
    const cliMs = Date.now() - t1;
    check("the packaged wat sends it to the panel", /wat → panel/.test(pane()), `${cliMs} ms until "wat → panel"`);
    // "Port 3000" on screen, then the model's screen saying who
    // holds the port: read from this machine, not from the failed command. If the panel says it
    // couldn't make a screen, there is no point waiting out the clock.
    const body = () => page.evaluate(() => document.body.innerText).catch(() => "");
    await page.getByText(/Port 3000|didn't come out/).first().waitFor({ timeout: MODEL_WAIT }).catch(() => {});
    const firstMs = Date.now() - t1;
    await until(async () => /old-landing|didn't come out/.test(await body()), MODEL_WAIT, 100);
    const screenMs = Date.now() - t1;
    const named = await body();
    check(`the panel shows the port fix (${live ? "live model" : "mock model"})`, /Port 3000/.test(named) && named.includes("old-landing"), `"Port 3000" ${firstMs} ms, the holder named ${screenMs} ms from typing wat`);
    await page.waitForTimeout(live ? 4000 : 1500); // the rest of the screen, and its drawing
    await page.screenshot({ path: path.join(SHOTS, `packaged-5-port-${live ? "live" : "mock"}.png`) });
    const text = await body();
    const killPid = /\bkill (\d+)/.exec(text)?.[1];
    check("it offers to stop that server, by its pid", killPid !== undefined && Number(killPid) === squatter.pid, `kill ${killPid ?? "(none shown)"}, squatter pid ${squatter.pid}`);
    fs.writeFileSync(path.join(SHOTS, "pane.txt"), pane());

    console.log(`\ntimings: bridge up ${bridgeMs} ms, settings drawn ${settingsMs} ms after launch; wat → panel ${cliMs} ms; "Port 3000" ${firstMs} ms, holder named ${screenMs} ms`);
    if (results.some((r) => !r.ok)) console.log("\napp log:\n" + appLog.split("\n").filter((l) => !/dbus/.test(l)).slice(-30).join("\n"));
    done();
  } catch (e) {
    check("ran to the end", false, e.stack || String(e));
    done(1);
  }
})();
