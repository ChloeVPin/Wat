// Visual check: renders each recorded screen through the real Renderer in the web demo
// (must be running: pnpm demo) and writes a contact sheet per theme.
//   node screenshots.cjs [ids...]      env: WAT_DEMO_URL, WAT_SHOT_SCALE
const { chromium } = require("playwright");
const path = require("path");
const BASE = process.env.WAT_DEMO_URL || "http://127.0.0.1:5199";
const SCALE = Number(process.env.WAT_SHOT_SCALE || 2);
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["port", "env", "disk", "home", "standup", "branches", "gif", "ports", "ambiguous", "node-version"];
(async () => {
  const b = await chromium.launch();
  for (const theme of ["light", "dark"]) {
    for (const id of ids) {
      const p = await b.newPage({ viewport: { width: 468, height: 880 }, deviceScaleFactor: SCALE, colorScheme: theme });
      p.on("pageerror", (e) => console.log(id, theme, "pageerror:", e.message.slice(0, 200)));
      await p.goto(`${BASE}/?gallery&id=${id}&theme=${theme}`);
      await p.waitForTimeout(1800);
      await p.screenshot({ path: path.join(__dirname, "screenshots", `${id}-${theme}.png`) });
      await p.close();
    }
  }
  await b.close();
  console.log(`wrote ${ids.length * 2} screenshots`);
})();
