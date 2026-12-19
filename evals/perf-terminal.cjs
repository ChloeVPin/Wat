// How light wat's terminal is, in numbers (perf.cjs times the panel). Runs the real Electron app
// (built) with wat's terminal open on a scratch home, bash at a plain prompt, and prints:
//   bundle     what the terminal page loads (raw and gzip), and its fonts
//   cold start launch -> electron process -> terminal page navigation -> DOM ready -> shell started
//              -> first prompt drawn (the frame after the prompt is in xterm's buffer)
//   memory     every Electron process, with 1 tab and with 5 tabs, by process and page: working set
//              (shared pages counted in each process), PSS (shared pages shared out; it also drops
//              while any other process maps the same files, another Electron app's say) and private
//              (each process's own pages, what quitting it gives back)
//   idle       CPU time and thread wakeups of every Electron process over 30 s, one tab at its
//              prompt and nothing running
//   package    with --package: builds the Linux package the way release.yml does (dir and tar.gz;
//              the AppImage and deb need tools electron-builder downloads), then its size, app.asar,
//              and the 20 biggest files in it (app.asar's own files listed one by one)
//
//   pnpm --filter @wat/panel build && xvfb-run -a -s "-screen 0 1280x900x24" node evals/perf-terminal.cjs [--runs 3] [--idle 30] [--package] [--json out.json]
//
// --package also needs the `wat` command built (pnpm --filter @wat/cli build: the package ships it).
// Without --package, a package already in apps/panel/dist is listed. Every number, the panel's too:
//   pnpm --filter @wat/cli build && pnpm --filter @wat/panel build && xvfb-run -a -s "-screen 0 1280x900x24" sh -c 'node evals/perf.cjs && node evals/perf-terminal.cjs --package'
//
// It reads apps/panel/out, which the e2e run rebuilds: when both may run at once, take the same
// lock (flock <e2e.lock> sh -c '...build && ... node evals/perf-terminal.cjs').
// WAT_PERF_PANEL=<dir> measures another build of apps/panel (to compare before and after).
// Everything (WAT_HOME, HOME, the user data folder) lives in one temp dir, removed afterwards.
const { _electron } = require("playwright");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..");
const PANEL = path.resolve(process.env.WAT_PERF_PANEL || path.join(ROOT, "apps/panel"));
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const RUNS = Number(arg("--runs", 3));
const IDLE_S = Number(arg("--idle", 30));
const TABS = 5;
const JSON_OUT = arg("--json", null);
const PACKAGE = process.argv.includes("--package");
const TICK = 1000 / Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout.trim() || 100);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
const kb = (n) => (n == null ? "-" : `${(n / 1024).toFixed(1)} kB`);
const ms = (n) => (n == null ? "-" : `${Math.round(n)} ms`);
const mb = (n) => (n == null ? "-" : `${(n / 1024 / 1024).toFixed(1)} MB`);
const until = async (f, timeout = 15000, every = 10) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v || Date.now() > end) return v;
    await sleep(every);
  }
};

// ── bundle: the terminal page's own script and stylesheet (and what they import), and its fonts ──
function bundle() {
  const out = path.join(PANEL, "out/renderer");
  const html = fs.readFileSync(path.join(out, "terminal.html"), "utf8");
  const entry = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"]+)"/g)].map((m) => m[1]);
  const size = (f) => {
    const buf = fs.readFileSync(path.join(out, "assets", f));
    return { f, raw: buf.length, gz: zlib.gzipSync(buf, { level: 9 }).length };
  };
  const files = entry.map(size);
  const sum = (re) => files.filter((x) => re.test(x.f)).reduce((a, x) => ({ raw: a.raw + x.raw, gz: a.gz + x.gz }), { raw: 0, gz: 0 });
  // (fonts: every subset the stylesheet names; a page reads only those its text needs)
  const css = files.filter((x) => x.f.endsWith(".css")).map((x) => fs.readFileSync(path.join(out, "assets", x.f), "utf8")).join("\n");
  const fonts = [...new Set([...css.matchAll(/url\(["']?\.?\/?(?:assets\/)?([^"')]+\.woff2?)/g)].map((m) => path.basename(m[1])))];
  const fontBytes = fonts.reduce((a, f) => a + (fs.existsSync(path.join(out, "assets", f)) ? fs.statSync(path.join(out, "assets", f)).size : 0), 0);
  return { js: sum(/\.js$/), css: sum(/\.css$/), files, fonts: { n: fonts.length, raw: fontBytes } };
}

// ── /proc: CPU time, wakeups and PSS of one process (Linux) ──
function cpuOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    let switches = 0;
    for (const t of fs.readdirSync(`/proc/${pid}/task`)) {
      try {
        const s = fs.readFileSync(`/proc/${pid}/task/${t}/status`, "utf8");
        switches += Number(/^voluntary_ctxt_switches:\s*(\d+)/m.exec(s)?.[1] ?? 0) + Number(/^nonvoluntary_ctxt_switches:\s*(\d+)/m.exec(s)?.[1] ?? 0);
      } catch {
        /* a thread that ended */
      }
    }
    return { ms: (Number(f[11]) + Number(f[12])) * TICK, switches };
  } catch {
    return null;
  }
}
function pagesOf(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    const field = (k) => Number(new RegExp(`^${k}:\\s*(\\d+) kB`, "m").exec(s)?.[1] ?? NaN) * 1024;
    return { pss: field("Pss"), own: field("Private_Clean") + field("Private_Dirty") };
  } catch {
    return { pss: null, own: null };
  }
}

/** Every Electron process, named by what it is: main, gpu, utility, and each page by what it shows. */
async function processes(app) {
  return app.evaluate(({ app: a, BrowserWindow, webContents }) => {
    const own = new Set(BrowserWindow.getAllWindows().map((w) => w.webContents));
    const page = new Map();
    for (const wc of webContents.getAllWebContents()) {
      const url = wc.getURL();
      const name = url.endsWith("terminal.html") ? "terminal page" : url.endsWith("index.html") ? (own.has(wc) ? "panel, floating" : "panel, docked") : url ? url.split("/").pop() : "blank";
      page.set(wc.getOSProcessId(), name);
    }
    return a.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: p.type === "Browser" ? "main" : p.type === "Tab" ? page.get(p.pid) ?? "page" : /NetworkService/.test(p.serviceName ?? "") ? "network service" : p.serviceName || p.name || p.type, ws: p.memory.workingSetSize * 1024 }));
  });
}
async function memory(app) {
  const procs = (await processes(app)).map((p) => ({ ...p, ...pagesOf(p.pid) }));
  const byName = {};
  for (const p of procs) {
    const b = (byName[p.name] ??= { ws: 0, pss: 0, own: 0, n: 0 });
    b.ws += p.ws;
    b.pss += p.pss ?? 0;
    b.own += p.own ?? 0;
    b.n += 1;
  }
  const sum = (k) => procs.reduce((a, p) => a + (p[k] ?? 0), 0);
  return { n: procs.length, ws: sum("ws"), pss: sum("pss"), own: sum("own"), byName };
}

// Runs in the terminal page from the moment it is found: frame by frame, when the shell has
// started (watReady) and when its first prompt is in xterm's buffer; the prompt is drawn by the
// next frame. Wall clock, so it lines up with the moment the launch was called.
const PROMPT = () =>
  new Promise((done) => {
    const at = { attached: Date.now(), already: document.documentElement.dataset.watPrompt === "1" };
    const shown = () => {
      const t = window.__watTerm?.term;
      if (!t || document.documentElement.dataset.watPrompt !== "1") return false;
      const b = t.buffer.active;
      return /\S/.test(b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? "");
    };
    const frame = () => {
      if (document.documentElement.dataset.watReady === "1") at.ready ??= Date.now();
      if (shown()) return requestAnimationFrame(() => done({ ...at, prompt: Date.now() }));
      requestAnimationFrame(frame);
    };
    frame();
  });

/** One launch: cold start to the first prompt, memory with one tab, idle CPU, memory with five tabs. */
async function once(n) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wat-perf-term-"));
  const home = path.join(tmp, "home");
  const watHome = path.join(tmp, "wathome");
  const userData = path.join(tmp, "userdata");
  for (const d of [home, watHome]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, ".bashrc"), "PS1='\\W $ '\n");
  fs.writeFileSync(path.join(home, ".bash_profile"), "[ -r ~/.bashrc ] && . ~/.bashrc\n");
  fs.writeFileSync(path.join(watHome, "terminal.json"), JSON.stringify({ bounds: { x: 20, y: 20, width: 900, height: 580 }, cwd: home }));
  // (no model is asked: a key that goes nowhere keeps the first-run settings away)
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, ".local/share"), XDG_CONFIG_HOME: path.join(home, ".config"), WAT_HOME: watHome, WAT_ROOTS: home, SHELL: "/bin/bash", WAT_BASE_URL: "http://127.0.0.1:9/v1", WAT_API_KEY: "mock", WAT_MODEL: "mock", GIT_CONFIG_GLOBAL: "/dev/null" };
  for (const k of ["TMUX", "TMUX_PANE", "WAT_TERMINAL_SESSION", "WAT_UPDATE_URL"]) delete env[k];
  const r = { run: n };
  let app;
  try {
    const t0 = Date.now();
    app = await _electron.launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox", "--terminal", `--user-data-dir=${userData}`], env });
    const term = await until(() => app.windows().find((w) => w.url().endsWith("terminal.html")), 15000, 5);
    if (!term) throw new Error("no terminal window");
    const seen = await term.evaluate(PROMPT);
    const nav = await term.evaluate(() => ({ origin: performance.timeOrigin, dcl: performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd ?? null, focused: document.hasFocus() }));
    r.processMs = (await app.evaluate(() => performance.timeOrigin)) - t0;
    r.navStartMs = nav.origin - t0;
    r.domReadyMs = nav.dcl != null ? nav.origin + nav.dcl - t0 : null;
    r.shellMs = seen.ready - t0;
    r.promptMs = seen.prompt - t0;
    r.attachedLate = seen.already;
    r.focused = nav.focused;

    // ── one tab, settled (the panel's warm-up runs half a second after it loads) ──
    await sleep(5000);
    r.mem1 = await memory(app);

    // ── idle: nothing typed, nothing running, nothing asked of the app ──
    const pids = (await processes(app)).map((p) => ({ pid: p.pid, name: p.name }));
    const before = pids.map((p) => cpuOf(p.pid));
    await sleep(IDLE_S * 1000);
    const after = pids.map((p) => cpuOf(p.pid));
    r.idle = { seconds: IDLE_S, ms: 0, switches: 0, byName: {} };
    pids.forEach((p, i) => {
      if (!before[i] || !after[i]) return;
      const d = { ms: after[i].ms - before[i].ms, switches: after[i].switches - before[i].switches };
      const b = (r.idle.byName[p.name] ??= { ms: 0, switches: 0 });
      b.ms += d.ms;
      b.switches += d.switches;
      r.idle.ms += d.ms;
      r.idle.switches += d.switches;
    });

    // ── five tabs, each at its prompt ──
    await term.evaluate(() => window.__watTerm.term.focus());
    for (let i = 1; i < TABS; i++) {
      await term.keyboard.press("Control+Shift+T");
      await until(() => term.evaluate((k) => window.__watTerm.tabs().length >= k && /\$/.test(window.__watTerm.textOf(k - 1)), i + 1), 15000, 50);
    }
    r.tabs = await term.evaluate(() => window.__watTerm.tabs().length);
    await sleep(5000);
    r.mem5 = await memory(app);
  } finally {
    await app?.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return r;
}

// ── the Linux package, as release.yml builds it (electron-builder.yml), and what is in it ──
function asarFiles(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    const pickle = Buffer.alloc(head.readUInt32LE(4));
    fs.readSync(fd, pickle, 0, pickle.length, 8);
    const json = JSON.parse(pickle.toString("utf8", 8, 8 + pickle.readUInt32LE(4)));
    const files = [];
    const walk = (node, at) => {
      for (const [name, v] of Object.entries(node.files ?? {})) v.files ? walk(v, `${at}/${name}`) : v.unpacked || files.push({ f: `${at}/${name}`, size: v.size });
    };
    walk(json, path.basename(file));
    return files;
  } finally {
    fs.closeSync(fd);
  }
}
function walkDir(dir, rel = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) return walkDir(p, r);
    if (!d.isFile()) return [];
    return [{ f: r, size: fs.statSync(p).size }];
  });
}
function packageSizes() {
  const dist = path.join(PANEL, "dist");
  if (PACKAGE) {
    fs.rmSync(dist, { recursive: true, force: true });
    // (only the targets that need nothing downloaded; the mirrors point nowhere, so a download fails rather than happens)
    const eb = spawnSync(path.join(PANEL, "node_modules/.bin/electron-builder"), ["--linux", "dir", "tar.gz", "--publish", "never", "-c.electronDist=node_modules/electron/dist"], {
      cwd: PANEL, encoding: "utf8", env: { ...process.env, ELECTRON_BUILDER_BINARIES_MIRROR: "http://127.0.0.1:9/", ELECTRON_MIRROR: "http://127.0.0.1:9/", CSC_IDENTITY_AUTO_DISCOVERY: "false" },
    });
    if (eb.status !== 0) throw new Error(`electron-builder failed:\n${eb.stdout}\n${eb.stderr}`);
  }
  const unpacked = path.join(dist, "linux-unpacked");
  if (!fs.existsSync(unpacked)) return null;
  const files = walkDir(unpacked);
  const asar = path.join(unpacked, "resources/app.asar");
  const inside = fs.existsSync(asar) ? asarFiles(asar).map((x) => ({ f: `resources/${x.f}`, size: x.size })) : [];
  const listed = [...files.filter((x) => x.f !== "resources/app.asar"), ...inside].sort((a, b) => b.size - a.size);
  const archives = fs.readdirSync(dist).filter((f) => /\.(tar\.gz|AppImage|deb)$/.test(f)).map((f) => ({ f, size: fs.statSync(path.join(dist, f)).size }));
  const under = (re) => files.filter((x) => re.test(x.f)).reduce((a, x) => a + x.size, 0);
  return {
    total: files.reduce((a, x) => a + x.size, 0),
    files: files.length,
    asar: fs.existsSync(asar) ? fs.statSync(asar).size : null,
    asarFiles: inside.length,
    unpackedNative: under(/^resources\/app\.asar\.unpacked\//),
    cli: under(/^resources\/cli\//),
    archives,
    biggest: listed.slice(0, 20),
  };
}

(async () => {
  const b = bundle();
  console.log(`wat perf: the terminal  (panel: ${path.relative(process.cwd(), PANEL) || "."}, ${RUNS} runs, ${os.cpus().length} cpus, node ${process.version})\n`);
  console.log("bundle (the terminal page)");
  console.log(`  js              ${kb(b.js.raw).padStart(10)}  gzip ${kb(b.js.gz).padStart(9)}  (${b.files.filter((x) => x.f.endsWith(".js")).map((x) => x.f).join(", ")})`);
  console.log(`  css             ${kb(b.css.raw).padStart(10)}  gzip ${kb(b.css.gz).padStart(9)}`);
  console.log(`  fonts           ${kb(b.fonts.raw).padStart(10)}  (${b.fonts.n} files named; only the subsets the text uses are read)`);

  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const r = await once(i + 1);
    runs.push(r);
    process.stderr.write(`  run ${i + 1}: prompt ${ms(r.promptMs)}, 1 tab ${mb(r.mem1.own)} private, idle ${ms(r.idle.ms)} cpu, ${r.tabs} tabs ${mb(r.mem5.own)} private${r.attachedLate ? " (prompt was in before the timer was: not counted)" : ""}\n`);
  }
  const med = (f) => median(runs.map(f));
  const timed = runs.filter((r) => !r.attachedLate);
  console.log("\ncold start (median, ms after launch was called; wat's terminal, bash at a plain prompt)");
  console.log(`  electron process started               ${ms(med((r) => r.processMs))}`);
  console.log(`  terminal page navigation starts        ${ms(med((r) => r.navStartMs))}`);
  console.log(`  terminal page DOM ready                ${ms(med((r) => r.domReadyMs))}`);
  console.log(`  shell started (page ready)             ${ms(median(timed.map((r) => r.shellMs)))}`);
  console.log(`  first prompt drawn                     ${ms(median(timed.map((r) => r.promptMs)))}  (${timed.map((r) => ms(r.promptMs)).join(", ")})`);

  console.log("\nmemory (median; working set counts shared pages in every process, PSS shares them out, private is each process's own)");
  for (const [label, k] of [["1 tab", "mem1"], [`${TABS} tabs`, "mem5"]]) {
    console.log(`  ${label.padEnd(7)} ${med((r) => r[k].n)} processes   working set ${mb(med((r) => r[k].ws))}   PSS ${mb(med((r) => r[k].pss))}   private ${mb(med((r) => r[k].own))}`);
    const names = [...new Set(runs.flatMap((r) => Object.keys(r[k].byName)))].sort();
    for (const nm of names) console.log(`          ${nm.padEnd(18)} ws ${mb(med((r) => r[k].byName[nm]?.ws)).padStart(9)}   pss ${mb(med((r) => r[k].byName[nm]?.pss)).padStart(9)}   private ${mb(med((r) => r[k].byName[nm]?.own)).padStart(9)}`);
  }

  console.log(`\nidle (median over ${IDLE_S} s: one tab at its prompt, nothing running)`);
  console.log(`  all processes   cpu ${ms(med((r) => r.idle.ms))} (${(med((r) => r.idle.ms) / (IDLE_S * 10)).toFixed(2)}% of one core)   wakeups ${(med((r) => r.idle.switches) / IDLE_S).toFixed(1)}/s`);
  const idleNames = [...new Set(runs.flatMap((r) => Object.keys(r.idle.byName)))].sort();
  for (const nm of idleNames) console.log(`    ${nm.padEnd(18)} cpu ${ms(med((r) => r.idle.byName[nm]?.ms)).padStart(7)}   wakeups ${(med((r) => r.idle.byName[nm]?.switches) / IDLE_S).toFixed(1).padStart(6)}/s`);

  const pkg = packageSizes();
  if (pkg) {
    console.log(`\npackage (Linux x64, ${path.relative(process.cwd(), path.join(PANEL, "dist"))})`);
    for (const a of pkg.archives) console.log(`  ${a.f.padEnd(40)} ${mb(a.size)}`);
    console.log(`  unpacked app                             ${mb(pkg.total)}  (${pkg.files} files)`);
    console.log(`  app.asar                                 ${mb(pkg.asar)}  (${pkg.asarFiles} files), unpacked beside it ${kb(pkg.unpackedNative)}, the wat command ${kb(pkg.cli)}`);
    console.log("  the 20 biggest files (app.asar's listed one by one)");
    for (const x of pkg.biggest) console.log(`    ${(x.size >= 1 << 20 ? mb(x.size) : kb(x.size)).padStart(9)}  ${x.f}`);
  }
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ panel: PANEL, cpus: os.cpus().length, node: process.version, bundle: b, runs, package: pkg }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
