// Drive the landing page with a trackpad-like flick or mouse-wheel notches and log the duck every frame.
// Usage: node evals/duck-trace.cjs <desk|tablet|phone> <trackpad|wheel|updown|gentle>  (TL=<ms> prints a timeline, DUMP=<ms> the frames around a time)
const { chromium } = require("playwright");
const { startDemo } = require("./demo-server.cjs");
const SIZES = { desk: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 } };
const [size = "desk", mode = "trackpad"] = process.argv.slice(2);
(async () => {
  const demo = await startDemo();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: SIZES[size] });
  await page.goto(new URL(demo.url).origin + "/landing.html");
  await page.waitForFunction(() => !!document.querySelector(".duck-layer")?.dataset.stops);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  await page.mouse.move(SIZES[size].width * 0.7, SIZES[size].height * 0.5);
  await page.evaluate(() => {
    window.__trace = [];
    const pos = document.querySelector(".duck-pos");
    const layer = document.querySelector(".duck-layer");
    const t0 = performance.now();
    const tick = () => {
      const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(pos.style.transform) || [0, 0, 0];
      window.__trace.push([Math.round(performance.now() - t0), Math.round(scrollY), +m[1], +m[2], layer.dataset.at]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const flick = async (dir, v0) => { // momentum: velocity decays, events every 16 ms
    for (let v = v0; v > 2; v *= 0.95) { await page.mouse.wheel(0, dir * v); await page.waitForTimeout(16); }
  };
  if (mode === "trackpad") { for (let i = 0; i < 6; i++) { await flick(1, 60); await page.waitForTimeout(700); } }
  else if (mode === "wheel") { for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(140); } await page.waitForTimeout(800); }
  else if (mode === "gentle") { for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 25); await page.waitForTimeout(60); } await page.waitForTimeout(2500); }
  else if (mode === "updown") { await flick(1, 70); await page.waitForTimeout(600); await flick(-1, 50); await page.waitForTimeout(600); await flick(1, 90); await page.waitForTimeout(1200); }
  const tr = await page.evaluate(() => window.__trace);
  if (process.env.DUMP) for (const r of tr.filter((r) => r[0] >= +process.env.DUMP - 120 && r[0] <= +process.env.DUMP + 60)) console.log(JSON.stringify(r));
  // A snap: in view in both frames, and moving fast against the page AND the screen (a duck pinned
  // to the screen while the page scrolls, or riding the page, is smooth).
  const H = SIZES[size].height;
  let worstAt = null, snaps = 0, worst = 0, flights = 0, flying = 0, longest = 0, cur = 0, prev = null, lines = [];
  const seen = (r) => r[3] - r[1] > -10 && r[3] - r[1] < H + 80;
  for (const r of tr) {
    if (prev) {
      const dt = Math.max(1, r[0] - prev[0]);
      const doc = Math.hypot(r[2] - prev[2], r[3] - prev[3]);
      const scr = Math.hypot(r[2] - prev[2], (r[3] - r[1]) - (prev[3] - prev[1]));
      const per = (Math.min(doc, scr) * 16.7) / Math.max(16.7, dt);
      if (seen(r) && seen(prev)) {
        if (per > worst) { worst = per; worstAt = [prev, r]; }
        if (per > 30) { snaps++; if (lines.length < 10) lines.push(`  t=${r[0]} scroll ${prev[1]}->${r[1]} moved ${Math.round(doc)} px on the page, ${Math.round(scr)} on screen (${prev[4]}->${r[4]})`); }
      }
      if (r[4] === "hop") { if (prev[4] !== "hop") { flights++; cur = 0; } cur += dt; flying += dt; longest = Math.max(longest, cur); }
    }
    prev = r;
  }
  const vis = tr.filter((r) => r[3] - r[1] > 40 && r[3] - r[1] < H + 20).length;
  console.log(`${size} ${mode}: ${tr.length} frames, ${snaps} snaps, worst ${Math.round(worst)} px/frame; ${flights} jumps, longest ${longest} ms in the air; in view ${Math.round((100 * vis) / tr.length)}% of frames`);
  if (lines.length) console.log(lines.join("\n"));
  if (worstAt) console.log('  worst:', JSON.stringify(worstAt));
  if (process.env.TL) { let next = 0; for (const r of tr) if (r[0] >= next) { next = r[0] + +process.env.TL; console.log(`  ${r[0]}ms scroll ${r[1]} ${r[4]} screen y ${Math.round(r[3]-r[1])} x ${Math.round(r[2])}`); } }
  await browser.close(); await demo.stop();
})();
