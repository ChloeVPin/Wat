#!/usr/bin/env node
// The README's hero: the web demo's port fix, then a question typed in its terminal and the disk
// cleanup, recorded screens and real clicks. Cropped to the terminal and the panel, at 2x, and it
// opens on the "Port 3000 is taken" screen already drawn. Writes docs/demo.webp and docs/demo.mp4
// at 2x, and docs/demo.gif (1x, under 3 MB) for anything that shows neither. Needs ffmpeg (with
// libwebp and libx264) and Playwright's Chromium (pnpm --filter @wat/evals exec playwright install chromium).
//
//   node apps/web-demo/scripts/record-gif.cjs [demo URL] [docs dir]
//
// With no URL it builds the demo fresh and serves it (evals/demo-server.cjs); either way the page
// replays recorded screens (?recorded). Frames come from Chrome's screencast with their own
// timestamps, so the film runs in real time whatever the machine's speed. A drawn pointer shows
// where each click lands.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const evals = path.resolve(__dirname, "../../../evals");
const { chromium } = require(require.resolve("playwright", { paths: [evals] }));
const { startDemo } = require(path.join(evals, "demo-server.cjs"));

const given = process.argv[2];
const docs = path.resolve(process.argv[3] || path.resolve(__dirname, "../../../docs"));
const [W, H, SCALE, FPS] = [1100, 760, 2, 20];
const out = fs.mkdtempSync(path.join(os.tmpdir(), "wat-hero-"));

const CURSOR = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="26" viewBox="0 0 22 26"><path d="M2 2 L2 20 L6.6 15.8 L9.6 23 L12.8 21.6 L9.8 14.6 L16 14.4 Z" fill="#fff" stroke="#1d1d1f" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

const ff = (args) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${r.error?.message ?? r.status})`);
};

(async () => {
  const demo = given ? { url: given.replace(/\/$/, ""), stop: async () => {} } : await startDemo({ quiet: true });
  // (the screencast sends frames at the window's own scale, so the window is made 2x, not just the page)
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${SCALE}`] });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
    await page.goto(demo.url + "/?recorded");
    await page.evaluate(() => document.fonts.ready);
    const side = page.locator("#demo-side");
    const btn = (name) => side.getByRole("button", { name }).first();
    const status = (re) => page.locator('[role="status"]').filter({ hasText: re }).first();

    // Off camera: the failure, and wat's screen for it, fully drawn. The film starts here.
    await page.waitForTimeout(600);
    await page.getByRole("button", { name: "Port 3000 is taken", exact: true }).first().click();
    await btn("Stop it and rerun").waitFor({ timeout: 20000 });
    await status(/^Recorded response/).waitFor({ timeout: 20000 });
    await page.mouse.move(W - 4, H - 4); // no hover left on the chip
    await page.waitForTimeout(2500); // the drawing and its strokes settle

    // What is filmed: the terminal and the panel, a little paper round them (less below: the chips
    // start just under them).
    const term = await page.locator(".demo-term").boundingBox();
    const panel = await side.boundingBox();
    const [pad, below] = [14, 6];
    const crop = { x: Math.max(0, Math.floor(term.x - pad)), y: Math.max(0, Math.floor(Math.min(term.y, panel.y) - pad)) };
    crop.w = Math.min(W, Math.ceil(panel.x + panel.width + pad)) - crop.x;
    crop.h = Math.min(H, Math.ceil(Math.max(term.y + term.height, panel.y + panel.height) + below)) - crop.y;
    const even = (n) => Math.floor((n * SCALE) / 2) * 2;
    const px = { x: crop.x * SCALE, y: crop.y * SCALE, w: even(crop.w), h: even(crop.h) };

    await page.evaluate(
      ([svg, x, y]) => {
        const c = document.createElement("div");
        c.id = "fake-cursor";
        c.innerHTML = svg;
        Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", transform: `translate(${x}px, ${y}px)`, transition: "transform 650ms cubic-bezier(.45,.05,.25,1), opacity 400ms", filter: "drop-shadow(0 1px 1px rgba(0,0,0,.25))" });
        const ring = document.createElement("div");
        ring.id = "fake-ring";
        Object.assign(ring.style, { position: "fixed", left: "0", top: "0", width: "26px", height: "26px", marginLeft: "-13px", marginTop: "-13px", borderRadius: "50%", border: "2px solid rgba(29,29,31,.55)", zIndex: 2147483646, pointerEvents: "none", opacity: "0" });
        document.body.append(ring, c);
      },
      [CURSOR, Math.round(panel.x + panel.width * 0.62), Math.round(panel.y + panel.height * 0.42)],
    );
    await page.waitForTimeout(200);

    const cdp = await page.context().newCDPSession(page);
    const frames = [];
    cdp.on("Page.screencastFrame", async (f) => {
      const file = path.join(out, `f${String(frames.length).padStart(5, "0")}.png`);
      frames.push({ file, t: f.metadata.timestamp });
      fs.writeFileSync(file, Buffer.from(f.data, "base64"));
      await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "png", maxWidth: W * SCALE, maxHeight: H * SCALE, everyNthFrame: 1 });
    const t0 = Date.now();
    const mark = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);

    // The panel's wide buttons are pointed at right of their words, so no word is hidden.
    const moveTo = async (loc, at = 0.78) => {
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

    await page.waitForTimeout(1600); // time to read the screen
    mark("stop it");
    await click(await moveTo(btn("Stop it and rerun")));
    await btn(/^Stop old-landing\?/).waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    const sure = await moveTo(btn(/^Stop old-landing\?/));
    await page.waitForTimeout(600);
    mark("confirm stop");
    await click(sure);
    await status(/Stopped and rerunning/).waitFor({ timeout: 10000 });
    await page.waitForTimeout(2600);

    // The next question is typed where questions go: the terminal.
    mark("type");
    const input = page.locator("#demo-input");
    await click(await moveTo(input, 0.3));
    await page.waitForTimeout(300);
    await page.keyboard.type("wat why is my disk full", { delay: 55 });
    await page.waitForTimeout(350);
    await page.keyboard.press("Enter");
    await btn(/^Free 41\.2 GB/).waitFor({ timeout: 20000 });
    await status(/^Recorded response/).waitFor({ timeout: 20000 });
    await page.waitForTimeout(1400);
    mark("free");
    await click(await moveTo(btn(/^Free 41\.2 GB/)));
    await side.getByText("Move 63 folders to the Trash?").first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(500);
    const move = await moveTo(btn(/^Move 63 folders to the Trash\?/), 0.9);
    await page.waitForTimeout(700);
    mark("confirm free");
    await click(move);
    await side.getByText("It's all in the Trash until you empty it.").first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(900);
    // the pointer leaves, so the last frame has nothing over its words
    await page.evaluate(() => (document.getElementById("fake-cursor").style.opacity = "0"));
    await page.waitForTimeout(2600);
    mark("end");
    await cdp.send("Page.stopScreencast");
    await page.waitForTimeout(300);
    if (!frames.length) throw new Error("no frames came from the screencast");

    const list = frames.map((f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? f.t + 0.5) - f.t).toFixed(4)}\n`).join("") + `file '${frames.at(-1).file}'\n`;
    fs.writeFileSync(path.join(out, "list.txt"), list);
    const size = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", frames[0].file], { encoding: "utf8" }).stdout.trim();
    console.log(`${frames.length} frames over ${(frames.at(-1).t - frames[0].t).toFixed(1)}s, each ${size}; crop ${px.w}x${px.h} at ${px.x},${px.y}`);

    // Timed frames to a steady rate, cropped, near-lossless; everything below is made from this.
    const master = path.join(out, "master.mp4");
    ff(["-f", "concat", "-safe", "0", "-i", path.join(out, "list.txt"), "-vf", `fps=${FPS},crop=${px.w}:${px.h}:${px.x}:${px.y}`, "-c:v", "libx264", "-crf", "8", "-preset", "fast", "-pix_fmt", "yuv444p", master]);
    fs.mkdirSync(docs, { recursive: true });
    const files = { mp4: path.join(docs, "demo.mp4"), webp: path.join(docs, "demo.webp"), gif: path.join(docs, "demo.gif") };
    // MP4: plays everywhere, starts before it has all loaded.
    ff(["-i", master, "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-tune", "animation", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", files.mp4]);
    // Animated WebP at 2x: what the README shows.
    ff(["-i", master, "-vf", "fps=12", "-c:v", "libwebp_anim", "-lossless", "0", "-quality", "85", "-compression_level", "6", "-loop", "0", "-an", files.webp]);
    // GIF at 1x: one palette for the whole film (stats from what changes), no dithering (flat
    // paper and ink), only changed rectangles stored per frame.
    ff(["-i", master, "-vf", `fps=10,scale=${px.w / SCALE}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, "-loop", "0", files.gif]);
    for (const [k, f] of Object.entries(files)) {
      const mb = fs.statSync(f).size / 1e6;
      console.log(`${path.relative(process.cwd(), f)}: ${mb.toFixed(2)} MB${k === "gif" && mb > 3 ? "  (over 3 MB: trim a pause)" : ""}`);
    }
  } finally {
    await browser.close();
    await demo.stop();
    fs.rmSync(out, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
