/** Required vs installed Node, package manager and version managers for a project folder. */
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ToolOutput } from "../specs.ts";
import { run, which } from "./exec.ts";

type V = [number, number, number];
const cmp = (a: V, b: V) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function parseVersion(v: string): V | null {
  const m = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(v);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

/** [lower, upperExclusive) for a partial like "20", "20.x", "20.1", "20.1.3", "*". null = unparseable. */
function partial(p: string): { lo: V; hi: V | null; parts: number } | null {
  const s = p.trim().replace(/^v/, "");
  if (s === "" || /^[xX*]$/.test(s)) return { lo: [0, 0, 0], hi: null, parts: 0 };
  const m = /^(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:[-+].*)?$/.exec(s);
  if (!m) return null;
  const num = (x: string | undefined) => (x !== undefined && /^\d+$/.test(x) ? Number(x) : null);
  const major = Number(m[1]);
  const minor = num(m[2]);
  const patch = minor === null ? null : num(m[3]);
  if (minor === null) return { lo: [major, 0, 0], hi: [major + 1, 0, 0], parts: 1 };
  if (patch === null) return { lo: [major, minor, 0], hi: [major, minor + 1, 0], parts: 2 };
  return { lo: [major, minor, patch], hi: [major, minor, patch + 1], parts: 3 };
}

function comparator(c: string, v: V): boolean | null {
  const m = /^(>=|<=|>|<|=|\^|~>?)?\s*(.*)$/.exec(c.trim());
  if (!m) return null;
  const op = m[1] ?? "";
  const p = partial(m[2]!);
  if (!p) return null;
  const ge = (x: V) => cmp(v, x) >= 0;
  const lt = (x: V | null) => x === null || cmp(v, x) < 0;
  switch (op) {
    case "": case "=": return ge(p.lo) && lt(p.hi);
    case ">=": return ge(p.lo);
    case ">": return p.hi === null ? false : p.parts === 3 ? cmp(v, p.lo) > 0 : ge(p.hi);
    case "<": return cmp(v, p.lo) < 0;
    case "<=": return p.parts === 3 ? cmp(v, p.lo) <= 0 : lt(p.hi);
    case "^": {
      if (p.parts === 0) return true;
      const [a, b, c2] = p.lo;
      const hi: V = a > 0 || p.parts === 1 ? [a + 1, 0, 0] : b > 0 || p.parts === 2 ? [0, b + 1, 0] : [0, 0, c2 + 1];
      return ge(p.lo) && lt(hi);
    }
    default: { // ~ : patch-level changes when a minor is given, minor-level otherwise
      if (p.parts === 0) return true;
      const hi: V = p.parts === 1 ? [p.lo[0] + 1, 0, 0] : [p.lo[0], p.lo[1] + 1, 0];
      return ge(p.lo) && lt(hi);
    }
  }
}

/**
 * Minimal semver range check for Node versions: `>=18`, `^20`, `~20.1`, `20.x`, `18 || 20`,
 * `>=18 <21`, `18 - 20`, plain `20`. Prerelease tags are ignored. An empty range is satisfied
 * by anything; a range that cannot be parsed returns false (unsure → not satisfied).
 */
export function satisfiesNode(range: string, version: string): boolean {
  const v = parseVersion(version);
  if (!v) return false;
  const r = range.trim();
  if (r === "") return true;
  return r.split("||").some((alt) => {
    const part = alt.trim();
    if (part === "") return true;
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(part);
    if (hyphen) {
      const lo = partial(hyphen[1]!), hi = partial(hyphen[2]!);
      if (!lo || !hi) return false;
      return cmp(v, lo.lo) >= 0 && (hi.parts === 3 ? cmp(v, hi.lo) <= 0 : hi.hi === null || cmp(v, hi.hi) < 0);
    }
    const comps = part.replace(/(>=|<=|>|<|=|\^|~>?)\s+/g, "$1").split(/\s+/).filter(Boolean);
    return comps.length > 0 && comps.every((c) => comparator(c, v) === true);
  });
}

async function readUp(start: string, names: string[], stop: string): Promise<{ file: string; text: string } | null> {
  let dir = start;
  for (let i = 0; i < 10; i++) {
    for (const n of names) {
      const file = path.join(dir, n);
      try { return { file, text: await fs.readFile(file, "utf8") }; } catch { /* next */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir || dir === stop) break;
    dir = parent;
  }
  return null;
}

export const LOCKFILES: Array<[string, string]> = [
  ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"],
  ["package-lock.json", "npm"], ["npm-shrinkwrap.json", "npm"],
];

export function detectVersionManagers(home: string): string[] {
  const has = (...p: string[]) => existsSync(path.join(home, ...p));
  const found: string[] = [];
  if (process.env.NVM_DIR ? existsSync(process.env.NVM_DIR) : has(".nvm")) found.push("nvm");
  if (which("fnm") || has(".fnm") || has(".local/share/fnm") || has("Library/Application Support/fnm")) found.push("fnm");
  if (which("volta") || has(".volta")) found.push("volta");
  if (which("asdf") || has(".asdf")) found.push("asdf");
  if (which("mise") || has(".local/share/mise") || has(".config/mise")) found.push("mise");
  return found;
}

export async function toolchain(args: { cwd: string }, home: string = os.homedir()): Promise<ToolOutput<"toolchain">> {
  if (!path.isAbsolute(args.cwd)) throw new Error("cwd must be an absolute path");
  const cwd = await fs.realpath(args.cwd).catch(() => "");
  if (!cwd || !(await fs.stat(cwd)).isDirectory()) throw new Error("cwd is not a directory");

  const pkgFile = await readUp(cwd, ["package.json"], home);
  let pkg: { engines?: { node?: unknown }; packageManager?: unknown; volta?: { node?: unknown } } = {};
  try { pkg = pkgFile ? JSON.parse(pkgFile.text) : {}; } catch { /* malformed package.json */ }
  const projectDir = pkgFile ? path.dirname(pkgFile.file) : cwd;

  const nvmrcFile = await readUp(cwd, [".nvmrc", ".node-version"], home);
  const nvmrc = (nvmrcFile?.text.split("\n")[0] ?? "").trim();
  const engines = typeof pkg.engines?.node === "string" ? pkg.engines.node.trim() : "";
  const required = engines || nvmrc;

  // run in the project folder so version-manager shims resolve the version this project gets
  const nodeV = await run("node", ["-v"], { cwd, timeout: 5_000 });
  const installed = nodeV.ok ? nodeV.stdout.trim().replace(/^v/, "") : "";
  const checkable = required !== "" && !/^(?:lts\/|node$|stable$|system$|latest$)/i.test(required);
  const satisfies = installed !== "" && (!checkable || satisfiesNode(required, installed));

  let name = "", lockfile = "", version = "";
  for (let dir = projectDir, i = 0; i < 6 && !name; i++) {
    for (const [file, pm] of LOCKFILES) if (existsSync(path.join(dir, file))) { name = pm; lockfile = file; break; }
    const parent = path.dirname(dir);
    if (parent === dir || dir === home) break;
    dir = parent; // workspaces keep the lockfile at the monorepo root
  }
  const declared = typeof pkg.packageManager === "string" ? /^([a-z]+)@(\d[^+\s]*)/.exec(pkg.packageManager) : null;
  if (declared && (!name || name === declared[1])) { name = declared[1]!; version = declared[2]!; }
  if (!name && pkgFile) name = "npm";
  if (name && !version && which(name)) {
    const r = await run(name, ["--version"], { cwd, timeout: 8_000 });
    if (r.ok) version = r.stdout.trim().split("\n").pop()!.replace(/^v/, "");
  }

  return {
    node: { required, installed, satisfies },
    packageManager: { name, version, lockfile },
    versionManagers: detectVersionManagers(home),
    nvmrc,
  };
}
