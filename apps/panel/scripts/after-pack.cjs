// electron-builder afterPack (before signing): the app only ever loads app.asar (the
// onlyLoadAppFromAsar fuse), so Electron's own default_app.asar, which a local electronDist brings
// along, has no business in the package. And of the pty's binaries (build.mjs copies every one
// node-pty ships for this platform), each app keeps only its own architecture's.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(ctx) {
  const resources = ctx.electronPlatformName === "darwin" ? path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, "Contents", "Resources") : path.join(ctx.appOutDir, "resources");
  fs.rmSync(path.join(resources, "default_app.asar"), { force: true });
  const arch = { 1: "x64", 3: "arm64" }[ctx.arch];
  const shipped = path.join(resources, "app.asar.unpacked", "out", "native", "node-pty", "prebuilds");
  if (arch && fs.existsSync(shipped)) {
    for (const dir of fs.readdirSync(shipped)) {
      if (dir !== `${ctx.electronPlatformName}-${arch}`) fs.rmSync(path.join(shipped, dir), { recursive: true, force: true });
    }
    for (const dir of fs.readdirSync(shipped)) {
      const helper = path.join(shipped, dir, "spawn-helper");
      if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
    }
  }
};
