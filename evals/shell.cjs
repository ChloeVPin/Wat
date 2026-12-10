// The README's hero: the web demo with `npm run dev` failed in the terminal and wat's panel open on
// the fix, light and dark, at 2x. Writes screenshots/demo-<theme>.png.
//   node evals/shell.cjs          against a fresh build of the demo (or WAT_DEMO_URL, e.g. pnpm demo)
const { chromium } = require("playwright");
const { startDemo } = require("./demo-server.cjs");
(async () => {
  const demo = await startDemo({ quiet: true });
  const b = await chromium.launch();
  try {
    for (const theme of ["light", "dark"]) {
      const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
      await p.goto(`${demo.url}/?play=port&recorded&theme=${theme}`);
      await p.getByRole("button", { name: /Kill it and rerun/ }).waitFor({ timeout: 15000 });
      await p.waitForTimeout(2500); // the drawing and the strokes settle
      await p.screenshot({ path: `${__dirname}/screenshots/demo-${theme}.png` });
      await p.close();
    }
  } finally {
    await b.close();
    await demo.stop();
  }
})();
