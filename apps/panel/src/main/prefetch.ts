/**
 * Reads wat starts while the model thinks: the plan and the cache are shared with the web demo
 * (packages/library/src/host/reads.ts). Here, the looks only the desktop app can make on the disk
 * itself, for the first frame: whether a package a failure couldn't find is in node_modules, and a
 * script's mode. Names and modes only: no file is read but package.json, and nothing of either goes
 * to the model.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Look } from "../../../../packages/library/src/host/firstFacts";

export { cachedTools, plannedLooks, planReads, readKey, ReadCache, TTL_MS, type Planned, type Read, type ReadLog } from "../../../../packages/library/src/host/reads";

/** Whether node_modules has `name`, from `cwd` up (as Node resolves it), and whether the nearest package.json names it. */
export function lookModule(name: string, cwd: string, home = os.homedir()): Look | null {
  if (!path.isAbsolute(cwd) || name.includes("..") || path.isAbsolute(name)) return null;
  let installed = false;
  let listed: boolean | null = null;
  let dir = cwd;
  for (let i = 0; i < 12; i++) {
    if (!installed && fs.existsSync(path.join(dir, "node_modules", name, "package.json"))) installed = true;
    if (listed === null) {
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as Record<string, unknown>;
        listed = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].some((k) => {
          const deps = pkg[k];
          return !!deps && typeof deps === "object" && Object.prototype.hasOwnProperty.call(deps, name);
        });
      } catch {
        /* no package.json here: look further up */
      }
    }
    const up = path.dirname(dir);
    if (up === dir || dir === home) break;
    dir = up;
  }
  return { kind: "module", name, installed, listed };
}

/** A script's permission bits: only a regular file inside the folder it was run in (deniedScript made the path). */
export function lookMode(file: string, cwd: string): Look | null {
  const rel = path.relative(cwd, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  try {
    const st = fs.lstatSync(file);
    return st.isFile() ? { kind: "mode", path: file, mode: st.mode & 0o7777 } : null;
  } catch {
    return null;
  }
}
