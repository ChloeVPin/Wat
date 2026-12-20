// Films one shot of the web demo (served at http://localhost:4199), on the film clock, frame by frame.
//
//   node rig/rig.cjs shots/<name>.cjs [--preview] [--every N] [--from s] [--to s]
//
// A shot module exports { name, url, seconds, pre, setup, cfg, cues, warp, probes } (see shots/*.cjs).
// The page is laid out at 1440x810 CSS px and drawn at 2x (2880x1620), then scaled down to 1920x1080 (lanczos).
// The camera, pointer, captions and marks are drawn by rig/layer.js, a pure function of the shot's time; the
// typing, key presses and clicks are real input (CDP), at the pointer's tip, so the page reacts as to a person.
// Output: work/shots/<name>.mp4 (1080p60) and work/shots/<name>.json (sound cues, probe times).
// --preview: 1x, every 6th frame as JPEGs in work/preview/<name>/, and a contact sheet.
const path = require("path"), fs = require("fs"), cp = require("child_process");
const { open } = require("./browser.cjs");

const ROOT = path.join(__dirname, "..");
const FPS = 60, W = 1440, H = 810;
const args = process.argv.slice(2);
const shotFile = path.resolve(args[0]);
const flag = (k) => args.includes(k);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const PREVIEW = flag("--preview");
const DPR = opt("--dpr", PREVIEW ? 1 : 2);
const EVERY = opt("--every", PREVIEW ? 6 : 1);

const shot = require(shotFile);
const N = Math.round(shot.seconds * FPS);
const FROM = Math.round(opt("--from", 0) * FPS), TO = Math.min(N, Math.round(opt("--to", shot.seconds) * FPS));

// a run that stops making frames (a lost CDP reply) is ended, so a wrapper can run it again
let lastProgress = Date.now();
const watchdog = setInterval(() => { if (Date.now() - lastProgress > 90000) { console.error("stalled"); process.exit(3); } }, 5000);
(async () => {
  const { browser, page, cdp } = await open({ width: W, height: H, scale: DPR });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
  await page.addInitScript({ path: path.join(__dirname, "clock.js") });

  let pump = true;
  const frame = () => cdp.send("HeadlessExperimental.beginFrame", {}).catch(() => {});
  const loading = (async () => { while (pump) { await frame(); await new Promise((r) => setTimeout(r, 16)); } })();
  const url = shot.page || `http://localhost:4199/?next&${shot.url}`;
  await page.goto(url, { waitUntil: "load" });
  if (shot.page) {
    await page.waitForFunction(() => window.F && window.F.ready, null, { timeout: 30000, polling: 100 });
    await page.evaluate(() => window.F.ready);
    await page.evaluate(() => document.fonts.ready);
  } else {
    await page.waitForFunction(() => document.querySelector(".demo-win") && document.fonts.status === "loaded", null, { timeout: 30000, polling: 100 });
    await page.evaluate(() => document.fonts.ready);
    await page.addStyleTag({ path: path.join(__dirname, "film.css") });
    await page.addScriptTag({ path: path.join(__dirname, "layer.js") });
  }
  await new Promise((r) => setTimeout(r, 300));
  pump = false; await loading;

  async function until(p) { let ok = false; p.then(() => (ok = true), () => (ok = true)); while (!ok) { await frame(); await new Promise((r) => setImmediate(r)); } return p; }
  const mouse = (type, x, y, extra = {}) => until(cdp.send("Input.dispatchMouseEvent", { type, x, y, button: extra.button ?? "none", buttons: extra.buttons ?? 0, clickCount: extra.clickCount ?? 0, pointerType: "mouse" }));

  // the page clock: shot time -> page ms, with slow or fast stretches (warp) and a pre-roll before frame 0
  const base = await page.evaluate(() => window.filmClock.now());
  const PRE = shot.pre || 0;
  const warp = shot.warp || [];
  function pageMs(t) {
    // integral of the rate from -PRE to t
    let ms = 0, a = -PRE;
    const edges = [...new Set([a, t, ...warp.flatMap((w) => [w.t0, w.t1])])].filter((x) => x >= a && x <= t).sort((p, q) => p - q);
    for (let i = 0; i + 1 < edges.length; i++) {
      const m = (edges[i] + edges[i + 1]) / 2, w = warp.find((w) => m >= w.t0 && m < w.t1);
      ms += (edges[i + 1] - edges[i]) * 1000 * (w ? w.rate : 1);
    }
    return base + ms;
  }

  if (shot.setup) await shot.setup({ page, cdp, until, mouse, frame });
  const cfg = { ...shot.cfg, clicks: (shot.cues || []).filter((c) => c.click).map((c) => c.t) };
  const win = await until(page.evaluate((c) => window.F.init(c), cfg));
  console.log(shot.name, "window", JSON.stringify(win));

  // cues: typing, keys, clicks, page scripts; each typed key is also a sound
  const sounds = [];
  const queue = [];
  for (const c of shot.cues || []) {
    if (c.type != null) {
      const cps = c.cps || 16;
      [...c.type].forEach((ch, i) => queue.push({ t: c.t + i / cps + (c.jitter ? ((i * 7919) % 13) / 13 / cps * 0.5 : 0), ch }));
    } else queue.push(c);
  }
  queue.sort((a, b) => a.t - b.t);
  let qi = 0, tip = null, lastTip = null, held = false;
  async function runCue(c) {
    if (c.ch != null) {
      if (c.ch === "\n") { await until(page.keyboard.press("Enter")); sounds.push({ t: c.t, sfx: "enter" }); }
      else { await until(page.keyboard.type(c.ch)); sounds.push({ t: c.t, sfx: c.ch === " " ? "space" : "key" }); }
    } else if (c.key) { await until(page.keyboard.press(c.key)); sounds.push({ t: c.t, sfx: c.keySfx || "key" }); }
    else if (c.click) {
      const p = tip || lastTip;
      await mouse("mouseMoved", p.x, p.y);
      await mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 1 });
      held = true;
      sounds.push({ t: c.t, sfx: c.clickSfx || "click" });
      queue.splice(qi, 0, { t: c.t + 0.085, release: true }); queue.sort((a, b) => a.t - b.t);
    } else if (c.release) { const p = tip || lastTip; await mouse("mouseReleased", p.x, p.y, { button: "left", buttons: 0, clickCount: 1 }); held = false; }
    else if (c.js) { const v = await until(page.evaluate(c.js)); if (c.log) console.log("log", c.t, JSON.stringify(v)); }
    if (c.sfx) sounds.push({ t: c.t, sfx: c.sfx, gain: c.gain });
  }

  // the encoder
  const outDir = path.join(ROOT, "work", PREVIEW ? "preview" : "shots");
  fs.mkdirSync(outDir, { recursive: true });
  const prevDir = path.join(outDir, shot.name);
  let enc = null;
  if (PREVIEW) { fs.rmSync(prevDir, { recursive: true, force: true }); fs.mkdirSync(prevDir, { recursive: true }); }
  else {
    enc = cp.spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-vf", "scale=1920:1080:flags=lanczos,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "11",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-r", String(FPS), path.join(outDir, shot.name + ".mp4")], { stdio: ["pipe", "inherit", "inherit"] });
  }
  const write = (buf) => new Promise((r) => (enc.stdin.write(buf) ? r() : enc.stdin.once("drain", r)));
  async function capture() {
    let ok = false;
    const cap = cdp.send("Page.captureScreenshot", { format: "jpeg", quality: PREVIEW ? 82 : 95, clip: { x: 0, y: 0, width: W, height: H, scale: 1 }, optimizeForSpeed: false });
    cap.then(() => (ok = true), () => (ok = true));
    while (!ok) { await frame(); await new Promise((r) => setImmediate(r)); }
    return Buffer.from((await cap).data, "base64");
  }
  const probes = Object.entries(shot.probes || {}), seen = {};
  async function step(t) {
    const r = await page.evaluate(async ({ ms, t, probes }) => {
      const c = window.filmClock;
      await c.advance(ms);
      for (let i = 0; i < 4; i++) { await c.frames(2); const n = c.flush(); await c.advance(ms); if (!n) break; }
      const tip = window.F.render(t);
      await c.painted();
      return { tip, probes: probes.map(([, js]) => window.F.probe(js)) };
    }, { ms: pageMs(t), t, probes: probes.filter(([k]) => seen[k] == null) });
    let j = 0;
    for (const [k] of probes) if (seen[k] == null) { if (r.probes[j]) seen[k] = +t.toFixed(3); j++; }
    return r.tip;
  }

  // pre-roll (no pictures): the page runs from -PRE to 0
  const t0 = Date.now();
  const startK = -Math.round(PRE * FPS);
  for (let k = startK; k < TO; k++) {
    const t = k / FPS;
    while (qi < queue.length && queue[qi].t <= t + 1e-9) { const c = queue[qi++]; await runCue(c); }
    tip = await step(t);
    lastProgress = Date.now();
    if (tip && (!lastTip || Math.abs(tip.x - lastTip.x) > 0.3 || Math.abs(tip.y - lastTip.y) > 0.3)) {
      await mouse("mouseMoved", tip.x, tip.y, held ? { button: "left", buttons: 1 } : {});
      lastTip = tip;
    }
    if (k < FROM) continue;
    if ((k - FROM) % EVERY !== 0) continue;
    const img = await capture();
    if (PREVIEW) fs.writeFileSync(path.join(prevDir, String(k).padStart(5, "0") + ".jpg"), img);
    else await write(img);
    if ((k + 1) % 120 === 0) console.log(`${shot.name}: ${(k + 1) / FPS}s / ${shot.seconds}s  (${((Date.now() - t0) / Math.max(1, k - startK + 1)).toFixed(0)} ms a frame)`);
  }
  clearInterval(watchdog);
  await browser.close();
  if (enc) { enc.stdin.end(); await new Promise((r) => enc.on("close", r)); }
  fs.writeFileSync(path.join(outDir, shot.name + ".json"), JSON.stringify({ name: shot.name, seconds: shot.seconds, sounds, probes: seen }, null, 1));
  console.log(shot.name, "done in", ((Date.now() - t0) / 1000).toFixed(0), "s; probes", JSON.stringify(seen));
  if (PREVIEW) {
    // contact sheet: every frame written, 6 across
    const files = fs.readdirSync(prevDir).filter((f) => f.endsWith(".jpg")).sort();
    const step = Math.max(1, Math.ceil(files.length / 30));
    const pick = files.filter((_, i) => i % step === 0);
    const list = path.join(prevDir, "list.txt");
    fs.writeFileSync(list, pick.map((f) => `file '${path.join(prevDir, f)}'`).join("\n"));
    cp.execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-vf", `scale=480:270,drawtext=text='%{eif\\:n*${step * EVERY}\\:d}':x=6:y=6:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.5,tile=6x${Math.ceil(pick.length / 6)}`, "-frames:v", "1", path.join(outDir, shot.name + "-sheet.jpg")]);
    console.log("sheet", path.join(outDir, shot.name + "-sheet.jpg"));
  }
})().catch((e) => { console.error(e); process.exit(1); });
