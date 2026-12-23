// The project's pictures, all from the web demo as it is built now:
//   readme   docs/wat.png                    wat's window with npm run dev failed and the fix beside it, at 2x
//   fix      apps/web-demo/public/fix.png    the fix alone, on the landing page until the live one is there, at 2x
//            apps/web-demo/public/fix-phone.png   the same, as narrow as a phone
//   film     apps/web-demo/public/launch/type-wat.jpg   the failed command with wat typed under it, the film's still
//   share    apps/web-demo/public/og.jpg     the top of the landing page, for links to the site
//            docs/social-preview.png         the same for GitHub (Settings, Social preview: uploaded by hand)
//   node evals/shell.cjs [readme] [fix] [film] [share]   all by default; against a fresh build (or WAT_DEMO_URL)
const { chromium } = require("playwright");
const path = require("path");
const { startDemo } = require("./demo-server.cjs");
const ROOT = path.join(__dirname, "..");
const want = process.argv.slice(2);
const wants = (k) => !want.length || want.includes(k);
(async () => {
  const demo = await startDemo({ quiet: true });
  const b = await chromium.launch();
  const open = async (query, width, height, scale = 2) => {
    const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await p.goto(`${demo.url}/?${query}`);
    if (!query.includes("catch")) await p.getByRole("button", { name: /Stop it and rerun/ }).waitFor({ timeout: 15000 });
    await p.waitForTimeout(2500); // the drawing and the strokes settle
    return p;
  };
  try {
    if (wants("fix")) {
      for (const [name, width] of [["fix", 440], ["fix-phone", 350]]) {
        await (await open("gallery&bare&id=port", width, 652)).screenshot({ path: path.join(ROOT, `apps/web-demo/public/${name}.png`) });
      }
    }
    if (wants("readme")) {
      const p = await open("play=port&recorded&theme=light", 1280, 920);
      await p.locator(".demo-win").screenshot({ path: path.join(ROOT, "docs/wat.png"), omitBackground: true });
    }
    if (wants("share")) {
      for (const [file, width, height, format] of [["apps/web-demo/public/og.jpg", 1200, 630, { type: "jpeg", quality: 92 }], ["docs/social-preview.png", 1280, 640, {}]]) {
        const p = await b.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
        await p.goto(`${demo.url}/landing.html`);
        await p.addStyleTag({ content: `
          main, footer, .actions, .hero .small { display: none !important; }
          .hero { height: 100vh; justify-content: center; padding: 0 !important; }
          .app-icon-tile { width: 132px; height: 132px; }
          .hero h1 { font-size: 216px; margin-top: 16px; }
          .lead { font-size: 34px; max-width: none; margin-top: 36px; }` });
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(800);
        await p.screenshot({ path: path.join(ROOT, file), ...format });
      }
    }
    if (wants("film")) {
      const p = await open("play=catch&theme=light", 1280, 860, 3.4);
      // from the failed command down: the line before it would be cut in half
      await p.addStyleTag({ content: ".demo-line:has(~ .wat-failed) { visibility: hidden; }" });
      await p.keyboard.type("wat", { delay: 60 });
      await p.waitForTimeout(60); // the cursor is on just after a key
      const win = await p.locator(".demo-win").boundingBox();
      const failed = await p.locator(".wat-failed").first().boundingBox();
      const clip = { x: win.x + 1, y: failed.y - 20, width: 704, height: 396 };
      await p.screenshot({ path: path.join(ROOT, "apps/web-demo/public/launch/type-wat.jpg"), type: "jpeg", quality: 82, clip, caret: "initial" });
    }
  } finally {
    await b.close();
    await demo.stop();
  }
})();
