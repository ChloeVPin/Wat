// How fast wat feels, in numbers. Runs the real Electron panel (built) with the local mock model
// and a sandboxed machine, and prints:
//   bundle     what the renderer and the main process load (raw and gzip)
//   cold start launch -> main ready (bridge up) -> renderer painted, hidden and warm
//   wat        `wat what's eating my disk` typed -> panel shown -> first screen painted -> done -> data
//              (and program complete -> data on screen; WAT_PREFETCH=0 measures it without the reads
//              wat starts while the model thinks)
//   stream     renderer main-thread time while a screen streams in, per program update
//   render     DiskMap with 70 folders: show all rows, select none, select everything
//   memory     every Electron process (working set), renderer JS heap, main heap
//
//   pnpm --filter @wat/panel build && xvfb-run -a -s "-screen 0 1280x900x24" node evals/perf.cjs [--runs 3] [--json out.json]
//
// It reads apps/panel/out, which the e2e run rebuilds: when both may run at once, take the same
// lock (flock <e2e.lock> sh -c '...build && ... node evals/perf.cjs').
// WAT_PERF_PANEL=<dir> measures another build of apps/panel (to compare before and after).
// With WAT_API_KEY, WAT_BASE_URL and WAT_MODEL set and --live, also times first paint from the
// live model (network and model time dominate; it is reported apart and never averaged in).
// Everything (WAT_HOME, HOME, the 70 junk folders) lives in one temp dir, removed afterwards.
const { _electron } = require("playwright");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..");
const PANEL = path.resolve(process.env.WAT_PERF_PANEL || path.join(ROOT, "apps/panel"));
const CLI = path.join(ROOT, "packages/cli/bin/wat.mjs");
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const RUNS = Number(arg("--runs", 3));
const JSON_OUT = arg("--json", null);
const LIVE = process.argv.includes("--live") && process.env.WAT_API_KEY && process.env.WAT_BASE_URL;
const JUNK = 70;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => {
  const v = xs.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
const kb = (n) => (n == null ? "-" : `${(n / 1024).toFixed(1)} kB`);
const ms = (n) => (n == null ? "-" : `${Math.round(n)} ms`);
const mb = (n) => (n == null ? "-" : `${(n / 1024 / 1024).toFixed(1)} MB`);
const freePort = () =>
  new Promise((res) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const portOpen = (port) =>
  new Promise((res) => {
    const c = net.connect(port, "127.0.0.1");
    c.on("connect", () => (c.destroy(), res(true)));
    c.on("error", () => res(false));
  });

// ── bundle ──
function bundle() {
  const out = path.join(PANEL, "out");
  const assets = path.join(out, "renderer/assets");
  const files = fs.readdirSync(assets).map((f) => {
    const buf = fs.readFileSync(path.join(assets, f));
    return { f, raw: buf.length, gz: /\.(js|css)$/.test(f) ? zlib.gzipSync(buf, { level: 9 }).length : buf.length };
  });
  const sum = (re) => files.filter((x) => re.test(x.f)).reduce((a, x) => ({ raw: a.raw + x.raw, gz: a.gz + x.gz, n: a.n + 1 }), { raw: 0, gz: 0, n: 0 });
  // What the panel loads before its first paint: index.html's own script and stylesheet (and their static imports).
  const html = fs.readFileSync(path.join(out, "renderer/index.html"), "utf8");
  const entry = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"]+)"/g)].map((m) => m[1]);
  const first = files.filter((x) => entry.includes(x.f)).reduce((a, x) => ({ raw: a.raw + x.raw, gz: a.gz + x.gz }), { raw: 0, gz: 0 });
  const main = fs.statSync(path.join(out, "main.cjs")).size;
  return { js: sum(/\.js$/), css: sum(/\.css$/), fonts: sum(/\.woff2?$/), entry: first, largestJs: Math.max(...files.filter((x) => /\.js$/.test(x.f)).map((x) => x.raw)), main, files };
}

// ── a machine with 70 projects whose node_modules nobody touched in months ──
function playground(tmp) {
  const code = path.join(tmp, "code");
  const old = Date.now() / 1000 - 200 * 86400;
  for (let i = 0; i < JUNK; i++) {
    const dir = path.join(code, `proj-${String(i).padStart(2, "0")}`);
    const nm = path.join(dir, i % 7 === 3 ? ".next" : "node_modules");
    fs.mkdirSync(nm, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: `project-${i}` }));
    // Sizes from 8 kB to ~1.5 MB, so the treemap has big and tiny tiles.
    fs.writeFileSync(path.join(nm, "blob"), Buffer.alloc(8192 * (1 + ((i * 37) % 97) * ((i % 5) + 1) / 3) | 0, 7));
    const t = i % 9 === 0 ? Date.now() / 1000 : old - i * 86400;
    fs.utimesSync(path.join(dir, "package.json"), t, t);
  }
  return code;
}

// Installed in the renderer: records when each stage of an ask shows up in the DOM (wall clock,
// so it lines up with the moment the CLI was started), and counts long tasks.
const PROBE = () => {
  if (window.__perf) return;
  const p = (window.__perf = { t: {}, longtasks: 0, longMs: 0, sel: null, prev: null, waiting: false, gaps: [] });
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => ((p.longtasks += 1), (p.longMs += e.duration)))).observe({ type: "longtask", buffered: false });
  } catch {}
  const at = (k) => p.t[k] ?? (p.t[k] = Date.now());
  const check = () => {
    if (!p.waiting) return;
    const cur = document.querySelector("[data-current]");
    if (!cur || cur === p.prev) return;
    at("slot");
    if (cur.querySelector(".wat-screen")) at("screen");
    if (p.sel && cur.querySelector(p.sel)) at("content");
    const writing = [...document.querySelectorAll("header [role=status]")].some((e) => /Writing/.test(e.textContent || ""));
    if (writing) at("streaming");
    else if (p.t.streaming) at("done");
    if (p.data && [...cur.querySelectorAll("button")].some((b) => p.data.test(b.textContent || ""))) at("data");
  };
  new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  // Frame pacing while the screen streams in and the eraser swaps screens: gaps between frames.
  const frame = (last) => (now) => {
    if (last) p.gaps.push(now - last);
    if (p.waiting && !(p.t.done && Date.now() - p.t.done > 800)) requestAnimationFrame(frame(now));
  };
  p.arm = (sel, data) => {
    p.gaps = [];
    requestAnimationFrame(frame(0));
    p.t = {};
    p.sel = sel;
    p.data = data ? new RegExp(data) : null;
    p.prev = document.querySelector("[data-current]");
    p.waiting = true;
    p.longtasks = 0;
    p.longMs = 0;
  };
};

async function metrics(cdp) {
  const { metrics: m } = await cdp.send("Performance.getMetrics");
  const o = Object.fromEntries(m.map((x) => [x.name, x.value]));
  return { script: o.ScriptDuration * 1000, layout: o.LayoutDuration * 1000, style: o.RecalcStyleDuration * 1000, task: o.TaskDuration * 1000, heap: o.JSHeapUsedSize };
}
const delta = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]));

async function waitFor(fn, timeout = 30000, every = 10) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(every);
  }
}

/** One launch: cold start, a disk ask, its render cost, a second ask, memory. */
async function once(n, live) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wat-perf-"));
  const HOME = path.join(tmp, "home");
  const WAT_HOME = path.join(tmp, "wathome");
  fs.mkdirSync(HOME, { recursive: true });
  const code = playground(tmp);
  const r = { run: n };
  let mock, app;
  try {
    const mockPort = await freePort();
    const env = {
      ...process.env, WAT_HOME, WAT_ROOTS: code, HOME, XDG_DATA_HOME: path.join(HOME, ".local/share"), WAT_MAKE_ROOM: "0",
      ...(live ? {} : { WAT_BASE_URL: `http://127.0.0.1:${mockPort}/v1`, WAT_API_KEY: "mock", WAT_MODEL: "mock" }),
    };
    if (!live) {
      mock = spawn(path.join(ROOT, "evals/node_modules/.bin/tsx"), ["mock-model.ts"], { cwd: __dirname, env: { ...env, PORT: String(mockPort) }, stdio: "ignore" });
      await waitFor(() => portOpen(mockPort), 15000, 50);
    }

    // ── cold start ──
    const t0 = Date.now();
    // WAT_DEBUG makes the main process print each screen's timings: model first token and first paint.
    app = await _electron.launch({ executablePath: require(path.join(PANEL, "node_modules/electron")), args: [PANEL, "--no-sandbox"], env: { ...env, WAT_DEBUG: "1" } });
    const screens = [];
    app.process().stdout.on("data", (d) => {
      for (const m of String(d).matchAll(/\[wat\] screen \w+ (\{[^}]*\})/g)) screens.push(JSON.parse(m[1]));
    });
    const runtime = path.join(WAT_HOME, "runtime.json");
    const win = await app.firstWindow();
    // Ready screen in the DOM (the window is hidden: warm, waiting for the first ask).
    await waitFor(() => win.evaluate(() => /Ready when you are/.test(document.body.innerText)), 30000, 5);
    r.readyMs = Date.now() - t0;
    await waitFor(async () => fs.existsSync(runtime), 30000, 5);
    r.bridgeMs = fs.statSync(runtime).mtimeMs - t0;
    const nav = await win.evaluate(() => ({ origin: performance.timeOrigin, dcl: performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd ?? null }));
    // performance.timeOrigin in the main process is when Electron's process started.
    r.processMs = (await app.evaluate(() => performance.timeOrigin)) - t0;
    r.navStartMs = nav.origin - t0;
    r.domReadyMs = nav.dcl != null ? nav.origin + nav.dcl - t0 : null;
    await sleep(500);
    const cdp = await win.context().newCDPSession(win);
    await cdp.send("Performance.enable");
    r.memIdle = await memory(app, cdp);

    // ── wat what's eating my disk ──
    await win.evaluate(PROBE);
    const ask = async (args, sel, data) => {
      await win.evaluate(([s, d]) => window.__perf.arm(s, d), [sel, data]);
      const m0 = await metrics(cdp);
      const logged = (await app.evaluate(() => globalThis.__watReads?.length ?? 0)) || 0;
      const start = Date.now();
      const cli = spawnSync(process.execPath, [CLI, ...args], { cwd: HOME, env, encoding: "utf8", timeout: 30000 });
      const cliMs = Date.now() - start;
      await waitFor(() => win.evaluate(() => window.__perf.t.done), live ? 180000 : 30000, 20);
      const m1 = await metrics(cdp);
      // The screen's live data (a disk scan) can land after the stream: wait for it too.
      if (data) await waitFor(() => win.evaluate(() => window.__perf.t.data), 30000, 20);
      await sleep(900);
      const { t, n, longMs, gaps } = await win.evaluate(() => ({ t: window.__perf.t, n: window.__perf.longtasks, longMs: window.__perf.longMs, gaps: window.__perf.gaps }));
      const rel = (k) => (t[k] ? t[k] - start : null);
      const h = screens.shift() ?? {};
      // Reads started while the model thought (prefetch.ts) that the screen took (hit) or made itself (miss).
      const log = ((await app.evaluate(() => globalThis.__watReads ?? []).catch(() => [])) || []).slice(logged);
      const reads = { prefetched: log.filter((e) => e.kind === "prefetch").length, hit: log.filter((e) => e.kind === "hit").length, miss: log.filter((e) => e.kind === "miss").length };
      const frames = { n: gaps.length, worst: gaps.length ? Math.max(...gaps) : null, dropped: gaps.filter((g) => g > 34).length };
      return { ok: cli.status === 0, cliMs, slot: rel("slot"), screen: rel("screen"), content: rel("content"), data: rel("data"), done: rel("done"), reads, cost: delta(m0, m1), longtasks: n, longMs, frames, model: { firstToken: h.firstToken ?? null, firstPaint: h.firstPaint ?? null } };
    };
    r.disk = await ask(["what's eating my disk"], '[aria-label="Folders by size"]', `Show all ${JUNK}`);
    await sleep(1000); // let the draw-on finish

    // ── render cost: DiskMap with 70 folders ──
    const press = async (label) => {
      const m0 = await metrics(cdp);
      const wall = await win.evaluate(async (re) => {
        const b = [...document.querySelectorAll("[data-current] button")].find((x) => new RegExp(re).test(x.textContent || ""));
        if (!b) return null;
        const t = performance.now();
        b.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return performance.now() - t;
      }, label);
      const m1 = await metrics(cdp);
      await sleep(900);
      const rows = await win.evaluate(() => document.querySelectorAll('[data-current] ul[aria-label="Reclaimable folders"] > *').length);
      return { wall, rows, ...delta(m0, m1) };
    };
    r.render = {
      showAll: await press(`^Show all ${JUNK}$`),
      none: await press("^Nothing$"),
      everything: await press("^Everything$"),
    };
    // scroll the 70 rows top to bottom: layout and paint while the list moves
    r.render.scroll = await win.evaluate(async () => {
      const main = document.querySelector("main");
      const t = performance.now();
      let frames = 0;
      for (let y = 0; y <= main.scrollHeight; y += 120) {
        main.scrollTop = y;
        await new Promise((r) => requestAnimationFrame(r));
        frames++;
      }
      main.scrollTop = 0;
      return { frames, perFrame: (performance.now() - t) / Math.max(1, frames) };
    });

    // ── a second ask in the same session: the eraser swap and a different screen ──
    r.home = await ask([], ".wat-screen", null);
    r.memAfter = await memory(app, cdp);
    if (live) r.live = true;
  } finally {
    await app?.close().catch(() => {});
    mock?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return r;
}

async function memory(app, cdp) {
  const procs = await app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => ({ type: p.type, kb: p.memory.workingSetSize })));
  const main = await app.evaluate(() => process.memoryUsage());
  const heap = await cdp.send("Runtime.getHeapUsage").catch(() => null);
  const byType = {};
  for (const p of procs) byType[p.type] = (byType[p.type] || 0) + p.kb * 1024;
  return { total: procs.reduce((a, p) => a + p.kb * 1024, 0), byType, rendererHeap: heap?.usedSize ?? null, mainHeap: main.heapUsed, mainRss: main.rss };
}

(async () => {
  const b = bundle();
  console.log(`wat perf  (panel: ${path.relative(process.cwd(), PANEL) || "."}, ${RUNS} runs, ${os.cpus().length} cpus)\n`);
  console.log("bundle");
  console.log(`  renderer js     ${kb(b.js.raw).padStart(10)}  gzip ${kb(b.js.gz).padStart(9)}  (${b.js.n} file${b.js.n === 1 ? "" : "s"}, largest ${kb(b.largestJs)})`);
  console.log(`  renderer css    ${kb(b.css.raw).padStart(10)}  gzip ${kb(b.css.gz).padStart(9)}`);
  console.log(`  fonts           ${kb(b.fonts.raw).padStart(10)}  (${b.fonts.n} files; only the subsets a page uses are read)`);
  console.log(`  loaded at start ${kb(b.entry.raw).padStart(10)}  gzip ${kb(b.entry.gz).padStart(9)}  (index.html's script and css)`);
  console.log(`  main process    ${kb(b.main).padStart(10)}`);

  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const r = await once(i + 1, false);
    runs.push(r);
    process.stderr.write(`  run ${i + 1}: ready ${ms(r.readyMs)}, disk first screen ${ms(r.disk.screen)}, done ${ms(r.disk.done)}\n`);
  }
  const med = (f) => median(runs.map(f));
  console.log("\ncold start (median)");
  console.log(`  (ms after launch was called; the panel is created hidden and stays warm)`);
  console.log(`  electron process started               ${ms(med((r) => r.processMs))}`);
  console.log(`  renderer page navigation starts        ${ms(med((r) => r.navStartMs))}`);
  console.log(`  main ready (bridge listening)          ${ms(med((r) => r.bridgeMs))}`);
  console.log(`  renderer DOM ready                     ${ms(med((r) => r.domReadyMs))}`);
  console.log(`  Ready screen in the DOM                ${ms(med((r) => r.readyMs))}`);

  const row = (label, k) =>
    console.log(`  ${label.padEnd(38)} ${ms(med((r) => r[k].cliMs)).padStart(7)} ${ms(med((r) => r[k].slot)).padStart(7)} ${ms(med((r) => r[k].screen)).padStart(7)} ${ms(med((r) => r[k].content)).padStart(7)} ${ms(med((r) => r[k].done)).padStart(7)} ${ms(med((r) => r[k].data)).padStart(7)}`);
  console.log("\nwat -> screen, mock model (median ms from the CLI starting)");
  console.log(`  cli = the wat command returned; slot = the panel shows the new screen's skeleton; screen = the first`);
  console.log(`  drawn screen; content = the screen's main drawing; done = stream finished; data = live data on screen`);
  console.log(`  ${"".padEnd(38)} ${"cli".padStart(7)} ${"slot".padStart(7)} ${"screen".padStart(7)} ${"content".padStart(7)} ${"done".padStart(7)} ${"data".padStart(7)}`);
  row("wat what's eating my disk (first ask)", "disk");
  row("wat (second ask, eraser swap)", "home");
  // The wait a prefetch can take away: the program is whole, the screen's read is still out.
  console.log(`  program complete -> data on screen (disk, ${JUNK} folders)  ${ms(med((r) => (r.disk.data != null && r.disk.done != null ? r.disk.data - r.disk.done : null)))}  (reads started early ${med((r) => r.disk.reads.prefetched)}, taken by the screen ${med((r) => r.disk.reads.hit)}, made by it ${med((r) => r.disk.reads.miss)}${process.env.WAT_PREFETCH === "0" ? "; WAT_PREFETCH=0" : ""})`);
  console.log(`  of which the model (main process, from the request): first token ${ms(med((r) => r.disk.model.firstToken))} / ${ms(med((r) => r.home.model.firstToken))}, first paint ${ms(med((r) => r.disk.model.firstPaint))} / ${ms(med((r) => r.home.model.firstPaint))}`);

  console.log("\nstreaming (renderer main thread from the ask until the stream ends, median; home includes the eraser swap)");
  for (const [label, k] of [["disk", "disk"], ["home", "home"]])
    console.log(`  ${label.padEnd(6)} script ${ms(med((r) => r[k].cost.script)).padStart(7)}  layout ${ms(med((r) => r[k].cost.layout)).padStart(6)}  style ${ms(med((r) => r[k].cost.style)).padStart(6)}  all tasks ${ms(med((r) => r[k].cost.task)).padStart(7)}  long tasks ${med((r) => r[k].longtasks)} (${ms(med((r) => r[k].longMs))})  frames ${med((r) => r[k].frames.n)}, worst gap ${ms(med((r) => r[k].frames.worst))}, >34ms ${med((r) => r[k].frames.dropped)}`);

  console.log(`\nrender: DiskMap with ${JUNK} folders and the treemap (median; wall = click to the frame after)`);
  for (const k of ["showAll", "none", "everything"])
    console.log(`  ${k.padEnd(11)} wall ${ms(med((r) => r.render[k].wall)).padStart(7)}  script ${ms(med((r) => r.render[k].script)).padStart(7)}  layout ${ms(med((r) => r.render[k].layout)).padStart(6)}  style ${ms(med((r) => r.render[k].style)).padStart(6)}  rows ${med((r) => r.render[k].rows)}`);
  console.log(`  scroll      ${ms(med((r) => r.render.scroll.perFrame))} per frame over ${med((r) => r.render.scroll.frames)} frames`);

  console.log("\nmemory (median)");
  for (const [label, k] of [["idle, warm", "memIdle"], ["after two screens", "memAfter"]]) {
    const types = [...new Set(runs.flatMap((r) => Object.keys(r[k].byType)))];
    console.log(`  ${label.padEnd(18)} all processes ${mb(med((r) => r[k].total))}  (${types.map((t) => `${t} ${mb(med((r) => r[k].byType[t]))}`).join(", ")})`);
    console.log(`  ${"".padEnd(18)} renderer heap ${mb(med((r) => r[k].rendererHeap))}, main heap ${mb(med((r) => r[k].mainHeap))}`);
  }

  let live = null;
  if (LIVE) {
    live = await once(0, true).catch((e) => ({ error: String(e) }));
    console.log("\nlive model (one run; network and model time)");
    if (live.error) console.log(`  failed: ${live.error}`);
    else console.log(`  disk: slot ${ms(live.disk.slot)}, first screen ${ms(live.disk.screen)}, content ${ms(live.disk.content)}, done ${ms(live.disk.done)}, data ${ms(live.disk.data)} (program complete -> data ${ms(live.disk.data != null && live.disk.done != null ? live.disk.data - live.disk.done : null)}; reads taken ${live.disk.reads.hit}, made ${live.disk.reads.miss}); home: first screen ${ms(live.home.screen)}, done ${ms(live.home.done)}`);
  }
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ panel: PANEL, bundle: { ...b, files: b.files }, runs, live }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
