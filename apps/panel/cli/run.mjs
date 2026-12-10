// The packaged `wat` command's entry: the wat CLI on the app's own runtime. Started by ./wat, or,
// for an AppImage, by the script Settings writes (`-e` loads this file from inside the AppImage).
import module from "node:module";

// The CLI starts programs (your command in `wat run -- cmd`, the wat app itself): none of them may
// inherit Node mode, or an Electron app among them would start as plain Node.
delete process.env.ELECTRON_RUN_AS_NODE;

// Through an AppImage, its AppRun put the AppImage's own mount first on these paths. Take it off
// again, so what `wat run -- cmd` runs sees your environment, not the AppImage's.
if (process.env.WAT_APPIMAGE_CLI === "1") {
  const mount = process.env.APPDIR;
  if (mount) {
    for (const k of ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
      const v = process.env[k];
      if (v === undefined) continue;
      const kept = v.split(":").filter((p) => p !== "" && p !== mount && !p.startsWith(mount + "/"));
      if (kept.length) process.env[k] = kept.join(":");
      else delete process.env[k];
    }
  }
  // AppRun is given `--no-sandbox` (so it adds no flag of its own); it lands in argv[1].
  if (process.argv[1] === "--no-sandbox") process.argv.splice(1, 1, "wat");
  for (const k of ["WAT_APPIMAGE_CLI", "APPDIR", "APPIMAGE", "ARGV0", "OWD"]) delete process.env[k];
}

try {
  module.enableCompileCache?.();
} catch {
  // best effort: only makes the next start faster
}

const { main } = await import("./wat.mjs");
process.exitCode = await main(process.argv.slice(2));
