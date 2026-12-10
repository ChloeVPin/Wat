/**
 * Where wat is allowed to act. Mutating tools only touch paths that pass one of the
 * assert* functions here; everything is compared after realpath so symlinks and `..`
 * cannot walk out of a root.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { run } from "./exec.ts";

export type WatConfig = { roots: string[] };
export type CacheKind = "derived-data" | "brew-cache" | "pnpm-store" | "other";
export type CacheDir = { path: string; kind: CacheKind; label: string };

const DEFAULT_ROOT_NAMES = ["code", "Code", "dev", "Developer", "projects", "Projects", "src", "work", "wat-demo"];

/** Folder names that are always regenerable build/dependency output. */
export const JUNK_BASENAMES: Record<string, "node_modules" | "next" | "dist" | "build" | "target" | "venv"> = {
  node_modules: "node_modules",
  ".next": "next",
  dist: "dist",
  build: "build",
  target: "target",
  ".venv": "venv",
  venv: "venv",
};

export function homeDir(home?: string): string {
  return home ?? os.homedir();
}

/** `$WAT_HOME`, else `~/.wat`. */
export function watHome(home?: string): string {
  const env = process.env.WAT_HOME;
  return env && path.isAbsolute(env) ? env : path.join(homeDir(home), ".wat");
}

function expand(p: string, home: string): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return path.join(home, p.slice(2));
  return p;
}

function real(p: string): string | null {
  try { return realpathSync(p); } catch { return null; }
}

export function loadConfig(home?: string): WatConfig {
  const h = homeDir(home);
  try {
    const raw = JSON.parse(readFileSync(path.join(watHome(h), "config.json"), "utf8")) as { roots?: unknown };
    if (Array.isArray(raw.roots)) {
      return { roots: raw.roots.filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => expand(r.trim(), h)) };
    }
  } catch { /* no config: defaults */ }
  return { roots: DEFAULT_ROOT_NAMES.map((n) => path.join(h, n)).filter((p) => existsSync(p)) };
}

/**
 * Configured code roots as existing, realpath'd, de-duplicated absolute directories.
 * `WAT_ROOTS` (colon-separated) wins over the config file. `/` is never a root.
 */
export function getRoots(home?: string): string[] {
  const h = homeDir(home);
  const env = process.env.WAT_ROOTS;
  const list = env !== undefined ? env.split(path.delimiter).filter(Boolean).map((r) => expand(r, h)) : loadConfig(h).roots;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (!path.isAbsolute(r)) continue;
    const rp = real(r);
    if (!rp || rp === path.parse(rp).root) continue;
    // One directory once, by identity: on macOS's case-insensitive disks ~/code and ~/Code are the
    // same directory, and realpath keeps the case it was given.
    let id = rp;
    try {
      const st = statSync(rp);
      id = `${st.dev}:${st.ino}`;
    } catch {
      /* gone since: the path stands for itself */
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(rp);
    }
  }
  return out;
}

/** Known package/build caches for this OS (whether or not they exist). */
export function knownCaches(home?: string): CacheDir[] {
  const h = homeDir(home);
  if (process.platform === "darwin") {
    return [
      { path: path.join(h, "Library/Developer/Xcode/DerivedData"), kind: "derived-data", label: "Xcode DerivedData" },
      { path: path.join(h, "Library/Caches/Homebrew"), kind: "brew-cache", label: "Homebrew cache" },
      { path: path.join(h, "Library/pnpm/store"), kind: "pnpm-store", label: "pnpm store" },
      { path: path.join(h, ".npm/_cacache"), kind: "other", label: "npm cache" },
    ];
  }
  return [
    { path: path.join(h, ".cache/Homebrew"), kind: "brew-cache", label: "Homebrew cache" },
    { path: path.join(h, ".local/share/pnpm/store"), kind: "pnpm-store", label: "pnpm store" },
    { path: path.join(h, ".cache/pnpm"), kind: "pnpm-store", label: "pnpm cache" },
    { path: path.join(h, ".npm/_cacache"), kind: "other", label: "npm cache" },
    { path: path.join(h, ".cache/yarn"), kind: "other", label: "Yarn cache" },
    { path: path.join(h, ".cache/pip"), kind: "other", label: "pip cache" },
  ];
}

/** Paths of `knownCaches()`. */
export function knownCacheDirs(home?: string): string[] {
  return knownCaches(home).map((c) => c.path);
}

/** True when `child` is strictly below `parent` (both already normalized). */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

export class AllowlistError extends Error {
  constructor(message: string) { super(message); this.name = "AllowlistError"; }
}
const refuse = (msg: string): never => { throw new AllowlistError(msg); };

export type Trashable = { path: string; kind: "node_modules" | "next" | "dist" | "build" | "target" | "venv" | CacheKind };

/**
 * Throws unless `p` is a real directory that is safe to move to the Trash:
 * strictly inside a code root with a junk basename, or a direct child of a known
 * cache dir. Returns the realpath and the junk kind.
 */
export async function assertTrashable(p: string, home?: string): Promise<Trashable> {
  if (typeof p !== "string" || p === "" || p.includes("\0")) refuse("not a path");
  if (!path.isAbsolute(p)) refuse("path must be absolute");
  const h = real(homeDir(home)) ?? homeDir(home);
  const lexical = path.resolve(p);
  let rp: string;
  try { rp = await fs.realpath(lexical); } catch { return refuse("path does not exist"); }

  // The target itself must not be a symlink: we would be moving something that lives elsewhere.
  const parentReal = await fs.realpath(path.dirname(lexical)).catch(() => "");
  if (path.join(parentReal, path.basename(lexical)) !== rp) refuse("path is a symlink");
  const st = await fs.lstat(rp);
  if (!st.isDirectory()) refuse("not a directory");

  if (rp === path.parse(rp).root) refuse("refusing the filesystem root");
  if (rp === h) refuse("refusing the home directory");
  if (isInside(h, rp)) refuse("refusing a parent of the home directory");

  const roots = getRoots(home);
  if (roots.includes(rp)) refuse("refusing a code root itself");
  if (roots.some((r) => isInside(r, rp))) refuse("refusing a folder that contains a code root");

  const base = path.basename(rp);
  if (base === ".git") refuse("refusing a .git directory");
  if (existsSync(path.join(rp, ".git"))) refuse("refusing a folder that is a git repository");

  for (const c of knownCaches(home)) {
    const cp = real(c.path);
    if (!cp) continue;
    if (rp === cp) refuse("refusing a cache directory itself (only its contents)");
    if (path.dirname(rp) === cp) return { path: rp, kind: c.kind };
  }

  const root = roots.find((r) => isInside(rp, r));
  if (!root) return refuse("outside the configured code roots and known caches");
  if (path.relative(root, rp).split(path.sep).includes(".git")) refuse("refusing anything inside a .git directory");
  const kind = JUNK_BASENAMES[base];
  if (!kind) return refuse(`"${base}" is not a known junk folder (node_modules, .next, dist, build, target, .venv, venv)`);
  return { path: rp, kind };
}

/** Throws unless `p` is a git work tree root located in (or equal to) a code root. Returns its realpath. */
export async function assertRepo(p: string, home?: string): Promise<string> {
  if (typeof p !== "string" || p === "" || p.includes("\0")) refuse("not a path");
  if (!path.isAbsolute(p)) refuse("repo path must be absolute");
  let rp: string;
  try { rp = await fs.realpath(path.resolve(p)); } catch { return refuse("repo path does not exist"); }
  const roots = getRoots(home);
  if (!roots.some((r) => r === rp || isInside(rp, r))) refuse("repo is outside the configured code roots");
  if (!existsSync(path.join(rp, ".git"))) refuse("not a git repository");
  const r = await run("git", ["-C", rp, "rev-parse", "--is-inside-work-tree"], { timeout: 5_000 });
  if (!r.ok || r.stdout.trim() !== "true") refuse("not a git work tree");
  return rp;
}
