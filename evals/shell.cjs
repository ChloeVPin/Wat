// The README's hero: the web demo with `npm run dev` failed in the terminal and wat's panel open on
// the fix, light and dark, at 2x. Writes screenshots/demo-<theme>.png. And the demo's link preview,
// the same moment at 1200x630 (light; a 1333x700 page at 0.9, so the fix fits): apps/web-demo/public/og.png.
//   node evals/shell.cjs [hero] [og]   both by default; against a fresh build of the demo (or
//                                      WAT_DEMO_URL, e.g. pnpm demo)
const { chromium } = require("playwright");
const path = require("path");
const { startDemo } = require("./demo-server.cjs");
const want = process.argv.slice(2);
const wants = (k) => !want.length || want.includes(k);
(async () => {
  const demo = await startDemo({ quiet: true });
  const b = await chromium.launch();
  const shot = async ({ theme, width, height, scale, file }) => {
    const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await p.goto(`${demo.url}/?play=port&recorded&theme=${theme}`);
    await p.getByRole("button", { name: /Stop it and rerun/ }).waitFor({ timeout: 15000 });
    await p.waitForTimeout(2500); // the drawing and the strokes settle
    await p.screenshot({ path: file });
    await p.close();
  };
  try {
    if (wants("hero")) for (const theme of ["light", "dark"]) await shot({ theme, width: 1280, height: 800, scale: 2, file: `${__dirname}/screenshots/demo-${theme}.png` });
    if (wants("og")) await shot({ theme: "light", width: 1333, height: 700, scale: 0.9, file: path.join(__dirname, "../apps/web-demo/public/og.png") });
  } finally {
    await b.close();
    await demo.stop();
  }
})();
