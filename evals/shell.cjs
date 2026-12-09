const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  for (const theme of ["light", "dark"]) {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    await p.goto(`http://127.0.0.1:5199/?play=port&recorded&theme=${theme}`);
    await p.waitForTimeout(4000);
    await p.screenshot({ path: `${__dirname}/screenshots/demo-${theme}.png` });
  }
  await b.close();
})();
