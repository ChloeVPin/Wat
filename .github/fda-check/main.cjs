const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const { startFdaHelper } = require("./fda-helper.cjs");
const home = process.env.H;
app.whenReady().then(() => {
  startFdaHelper({ home, watHome: home + "/.wat", outDir: process.env.OUT, askAgain: () => console.log("EVENT askAgain") });
  setTimeout(async () => {
    const w = BrowserWindow.getAllWindows()[0];
    const r = await w.webContents.executeJavaScript(`JSON.stringify(Object.fromEntries(["reopen","not-now"].map(id=>{const b=document.getElementById(id).getBoundingClientRect();return [id,{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}]})))`);
    console.log("RECTS " + JSON.stringify({ bounds: w.getBounds(), buttons: JSON.parse(r) }));
    const img = await w.webContents.capturePage();
    fs.writeFileSync(process.env.SHOT, img.toPNG());
  }, 2500);
  setInterval(() => { const w = BrowserWindow.getAllWindows()[0]; console.log("WINDOWS " + BrowserWindow.getAllWindows().length + (w ? " " + JSON.stringify(w.getBounds()) : "")); }, 1000);
});
app.on("window-all-closed", () => { console.log("EVENT closed"); setTimeout(() => app.quit(), 300); });
