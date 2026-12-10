// electron-builder afterPack (before signing): the app only ever loads app.asar (the
// onlyLoadAppFromAsar fuse), so Electron's own default_app.asar, which a local electronDist brings
// along, has no business in the package.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(ctx) {
  const resources = ctx.electronPlatformName === "darwin" ? path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, "Contents", "Resources") : path.join(ctx.appOutDir, "resources");
  fs.rmSync(path.join(resources, "default_app.asar"), { force: true });
};
