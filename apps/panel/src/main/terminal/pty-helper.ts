/**
 * The pty's helper on macOS.
 *
 * On a Mac, node-pty starts every shell through a small program of its own, `spawn-helper`, which
 * sits next to its binary. The node-pty package ships that file without its execute bit, and a
 * helper that can't be run means no shell at all ("posix_spawnp failed"). The packaged app carries
 * it executable (build.mjs); this makes it so wherever node-pty is loaded from a plain install,
 * once, before the first shell.
 *
 * (Not needed, and not there, on Linux: node-pty forks the shell itself.)
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Where node-pty looks for its helper, in its own order (lib/utils.js): a build on this machine,
 * then the binary it ships for this platform. `root` is the package's folder. Inside a packaged
 * app the files are outside the archive, in app.asar.unpacked.
 */
export function helperPaths(root: string, platform: string = process.platform, arch: string = process.arch): string[] {
  if (platform !== "darwin") return [];
  const real = root.replace(/app\.asar(?!\.unpacked)/, "app.asar.unpacked");
  return ["build/Release", "build/Debug", `prebuilds/${platform}-${arch}`].map((d) => path.join(real, d, "spawn-helper"));
}

/** Give each helper that is there its execute bits. Returns the ones it changed; never throws. */
export function makeRunnable(files: string[]): string[] {
  const changed: string[] = [];
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      if (!st.isFile() || (st.mode & 0o111) === 0o111) continue;
      fs.chmodSync(f, (st.mode & 0o777) | 0o755);
      changed.push(f);
    } catch {
      /* not there, or not ours to change: node-pty says what is wrong when the shell starts */
    }
  }
  return changed;
}
