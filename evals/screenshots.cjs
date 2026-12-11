// Screenshots of each recorded screen through the real Renderer in the web demo, light and dark,
// at 2x: screenshots/<id>-<theme>.png.
//   node screenshots.cjs [ids...]      env: WAT_DEMO_URL (default: a fresh build), WAT_SHOT_SCALE
const { chromium } = require("playwright");
const path = require("path");
const { startDemo } = require("./demo-server.cjs");
const SCALE = Number(process.env.WAT_SHOT_SCALE || 2);
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["port", "env", "disk", "trash", "folder-find", "folder-size", "home", "standup", "branches", "gif", "ports", "ambiguous", "node-version"];
(async () => {
  const demo = await startDemo({ quiet: true });
  const b = await chromium.launch();
  try {
    for (const theme of ["light", "dark"]) {
      for (const id of ids) {
        const p = await b.newPage({ viewport: { width: 468, height: 880 }, deviceScaleFactor: SCALE, colorScheme: theme });
        p.on("pageerror", (e) => console.log(id, theme, "pageerror:", e.message.slice(0, 200)));
        await p.goto(`${demo.url}/?gallery&id=${id}&theme=${theme}`);
        // its reads are back and it has stopped drawing
        await p.waitForFunction(() => !document.querySelector('[data-current] [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
        await p.waitForTimeout(1800);
        await p.screenshot({ path: path.join(__dirname, "screenshots", `${id}-${theme}.png`) });
        await p.close();
      }
    }
  } finally {
    await b.close();
    await demo.stop();
  }
  console.log(`wrote ${ids.length * 2} screenshots`);
})();
