#!/usr/bin/env node
// The README's hero GIF (docs/demo.gif): the web demo's port fix and disk cleanup, recorded screens
// and real clicks, at 1100x760, 12 fps, under 3 MB. Needs ffmpeg, and Playwright's Chromium
// (pnpm --filter @wat/evals exec playwright install chromium).
//
//   pnpm demo:build && pnpm demo:serve        (no WAT_* set: the page replays recordings)
//   node apps/web-demo/scripts/record-gif.cjs [http://127.0.0.1:4173] [docs/demo.gif]
//
// Frames come from Chrome's screencast with their own timestamps, so the GIF runs in real time
// whatever the machine's speed. A drawn pointer shows where each click lands.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../evals")] }));

const base = (process.argv[2] || "http://127.0.0.1:4173").replace(/\/$/, "");
const target = path.resolve(process.argv[3] || path.resolve(__dirname, "../../../docs/demo.gif"));
const [W, H] = [1100, 760];
const out = fs.mkdtempSync(path.join(os.tmpdir(), "wat-gif-"));

const CURSOR = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="26" viewBox="0 0 22 26"><path d="M2 2 L2 20 L6.6 15.8 L9.6 23 L12.8 21.6 L9.8 14.6 L16 14.4 Z" fill="#fff" stroke="#1d1d1f" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.goto(base + "/");
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate((svg) => {
    const c = document.createElement("div");
    c.id = "fake-cursor";
    c.innerHTML = svg;
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", transform: "translate(560px, 420px)", transition: "transform 650ms cubic-bezier(.45,.05,.25,1)", filter: "drop-shadow(0 1px 1px rgba(0,0,0,.25))" });
    const ring = document.createElement("div");
    ring.id = "fake-ring";
    Object.assign(ring.style, { position: "fixed", left: "0", top: "0", width: "26px", height: "26px", marginLeft: "-13px", marginTop: "-13px", borderRadius: "50%", border: "2px solid rgba(29,29,31,.55)", zIndex: 2147483646, pointerEvents: "none", opacity: "0" });
    document.body.append(ring, c);
  }, CURSOR);
  await page.waitForTimeout(400);

  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async (f) => {
    const file = path.join(out, `f${String(frames.length).padStart(5, "0")}.png`);
    frames.push({ file, t: f.metadata.timestamp });
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  const t0 = Date.now();
  const mark = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);

  // Chips are pointed at on their words; the panel's wide buttons right of them, so no word is hidden.
  const moveTo = async (loc, at = 0.3) => {
    await loc.waitFor({ timeout: 15000 });
    const b = await loc.boundingBox();
    const x = Math.round(b.x + (at < 0.5 ? Math.min(b.width * at, 90) : b.width * at)), y = Math.round(b.y + b.height * 0.6);
    await page.evaluate(([x, y]) => (document.getElementById("fake-cursor").style.transform = `translate(${x}px, ${y}px)`), [x, y]);
    await page.mouse.move(x, y, { steps: 8 });
    await page.waitForTimeout(700);
    return { x, y };
  };
  const click = async ({ x, y }) => {
    await page.evaluate(([x, y]) => {
      const r = document.getElementById("fake-ring");
      r.style.transition = "none"; r.style.left = `${x}px`; r.style.top = `${y}px`; r.style.opacity = "1"; r.style.transform = "scale(.5)";
      requestAnimationFrame(() => requestAnimationFrame(() => { r.style.transition = "transform 380ms ease-out, opacity 380ms ease-out"; r.style.transform = "scale(1.4)"; r.style.opacity = "0"; }));
    }, [x, y]);
    await page.mouse.down(); await page.waitForTimeout(70); await page.mouse.up();
  };
  const side = page.locator("#demo-side");
  const chip = (name) => page.getByRole("button", { name, exact: true }).first();
  const btn = (name) => side.getByRole("button", { name }).first();
  const status = (re) => page.locator('[role="status"]').filter({ hasText: re }).first();

  await page.waitForTimeout(1300);
  mark("port chip");
  await click(await moveTo(chip("Port 3000 is taken")));
  await btn("Stop it and rerun").waitFor({ timeout: 20000 });
  await status(/^Recorded response/).waitFor({ timeout: 20000 });
  await page.waitForTimeout(1100);
  mark("stop it");
  const stop = await moveTo(btn("Stop it and rerun"), 0.78);
  await click(stop);
  await btn(/^Stop old-landing\?/).waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  const sure = await moveTo(btn(/^Stop old-landing\?/), 0.78);
  await page.waitForTimeout(600);
  mark("confirm stop");
  await click(sure);
  await status(/Stopped and rerunning/).waitFor({ timeout: 10000 });
  await page.waitForTimeout(2600);

  mark("disk chip");
  await click(await moveTo(chip("Disk is full")));
  await btn(/^Free 41\.2 GB/).waitFor({ timeout: 20000 });
  await status(/^Recorded response/).waitFor({ timeout: 20000 });
  await page.waitForTimeout(1300);
  mark("free");
  const free = await moveTo(btn(/^Free 41\.2 GB/), 0.78);
  await click(free);
  await side.getByText("Move 63 folders to the Trash?").first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);
  const move = await moveTo(btn(/^Move 63 folders to the Trash\?/), 0.9);
  await page.waitForTimeout(700);
  mark("confirm free");
  await click(move);
  await side.getByText("It's all in the Trash until you empty it.").first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => (document.getElementById("fake-cursor").style.transform = "translate(1040px, 700px)"));
  await page.waitForTimeout(2400);
  mark("end");
  await cdp.send("Page.stopScreencast");
  await page.waitForTimeout(300);
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? f.t + 0.5) - f.t).toFixed(4)}\n`).join("") + `file '${frames.at(-1).file}'\n`;
  fs.writeFileSync(path.join(out, "list.txt"), list);
  await browser.close();
  const ff = (args) => {
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`ffmpeg failed (${r.error?.message ?? r.status})`);
  };
  // Timed frames to a steady 15 fps, then a GIF: one palette for the whole film (stats from what
  // changes), no dithering (flat paper and ink), only changed rectangles stored per frame.
  const timed = path.join(out, "timed.mp4");
  ff(["-f", "concat", "-safe", "0", "-i", path.join(out, "list.txt"), "-vf", "fps=15", "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv444p", timed]);
  ff(["-i", timed, "-vf", "fps=12,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", "-loop", "0", target]);
  fs.rmSync(out, { recursive: true, force: true });
  const mb = fs.statSync(target).size / 1e6;
  console.log(`${path.relative(process.cwd(), target)}: ${mb.toFixed(2)} MB, ${frames.length} frames over ${(frames.at(-1).t - frames[0].t).toFixed(1)}s${mb > 3 ? "  (over 3 MB: trim a pause)" : ""}`);
})().catch((e) => {
  console.error(e);
  fs.rmSync(out, { recursive: true, force: true });
  process.exit(1);
});
