// Clicks through the three hero flows on the simulated machine and screenshots the end state.
const { chromium } = require("playwright");
const path = require("path");
const BASE = process.env.WAT_DEMO_URL || "http://127.0.0.1:5199";
const shot = (p, n) => p.screenshot({ path: path.join(__dirname, "screenshots", `flow-${n}.png`) });
(async () => {
  const b = await chromium.launch();
  const open = async (id, theme) => {
    const p = await b.newPage({ viewport: { width: 468, height: 880 }, deviceScaleFactor: 2 });
    p.on("console", (m) => m.text().startsWith("TOOL") && console.log(id, m.text()));
    p.on("pageerror", (e) => console.log(id, "pageerror", e.message.slice(0, 200)));
    await p.goto(`${BASE}/?gallery&id=${id}&theme=${theme}&log`);
    await p.waitForTimeout(1500);
    return p;
  };
  let p = await open("port", "dark");
  await p.getByRole("button", { name: /Kill it and rerun/ }).click();
  await p.waitForTimeout(700); await shot(p, "port-1-free");
  await p.waitForTimeout(4500); await shot(p, "port-2-done");
  p = await open("env", "light");
  await p.getByRole("button", { name: /Undo commit, keep/ }).click();
  await p.waitForTimeout(2500); await shot(p, "env-done");
  p = await open("disk", "light");
  await p.getByRole("button", { name: /Free 41.2 GB/ }).click();
  await p.waitForTimeout(600); await shot(p, "disk-1-confirm");
  await p.getByRole("button", { name: /Move 63 folders/ }).click();
  await p.waitForTimeout(2500); await shot(p, "disk-2-done");
  await b.close();
})();
