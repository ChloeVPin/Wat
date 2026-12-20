// The film's browser: the pre-installed Playwright Chromium, started so that it draws a frame only when it is told to
// (--enable-begin-frame-control). The page asks for each real frame it needs (window.__filmFrame, used by
// public/clock.js), so the browser draws at the same points of the film on every run and on every worker, and never
// in between. That, with the film clock, is what makes a frame the same picture whoever renders it.
//   --run-all-compositor-stages-before-draw   a frame is not shown until everything in it has been drawn
//   --disable-partial-raster                  a tile is drawn whole every time (redrawing only the changed part leaves
//                                             edge pixels that depend on what was drawn before)
const { chromium } = require("playwright");
async function open({ width, height, scale = 1 }) {
  const browser = await chromium.launch({ args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--disable-lcd-text",
    "--enable-begin-frame-control", "--run-all-compositor-stages-before-draw", "--disable-partial-raster",
    ...(process.env.FILM_CHROMIUM_ARGS || "").split(" ").filter(Boolean)] });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const cdp = await page.context().newCDPSession(page);
  let queue = Promise.resolve();
  // one frame at a time, in the order asked
  const frame = () => (queue = queue.then(() => cdp.send("HeadlessExperimental.beginFrame", {})).catch(() => {}));
  await page.exposeFunction("__filmFrame", async () => { await frame(); });
  page.on("pageerror", (e) => { console.error("PAGE ERROR", e.message); process.exitCode = 2; });
  page.on("console", (m) => { if (m.type() === "error") console.error("console:", m.text().slice(0, 300)); });
  /** A PNG of the page (a Buffer), `scale` device pixels to a CSS pixel. The capture needs frames: they are given until it is done. */
  async function shot(scale, extra = {}) {
    let done = false;
    const cap = cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale }, ...extra });
    cap.then(() => (done = true), () => (done = true));
    while (!done) { await frame(); await new Promise((r) => setImmediate(r)); }
    return Buffer.from((await cap).data, "base64");
  }
  /** Loads the film page and waits until it is ready. */
  async function load(url) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    while (!(await page.evaluate(() => !!window.film))) await new Promise((r) => setTimeout(r, 50)); // (the page has no timers of its own to poll with)
    await page.evaluate(() => window.film.ready);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  }
  return { browser, page, cdp, shot, load };
}
module.exports = { open };
