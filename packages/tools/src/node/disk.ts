/** Reclaimable developer junk, and moving it to the OS Trash (never deleting). */
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JunkItem, ToolOutput } from "../specs.ts";
import { trashPutBackHowTo } from "../format.ts";
import { assertTrashable, getRoots, homeDir, isInside, JUNK_BASENAMES, knownCaches } from "./allowlist.ts";
import { mapLimit, run } from "./exec.ts";
import { resolveRoots } from "./git.ts";
import { withInverse } from "./inverse.ts";

const MAX_DEPTH = 6;
const PROJECT_MARKERS = [
  "package.json", "Cargo.toml", "pyproject.toml", "setup.py", "setup.cfg", "build.gradle", "build.gradle.kts",
  "pom.xml", "go.mod", "CMakeLists.txt", "Makefile", "tsconfig.json", "deno.json", "Package.swift",
];

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

/** Size on disk in bytes. `du -sk` when available, otherwise a JS walk. Symlinks are not followed. */
export async function dirSize(dir: string): Promise<number> {
  const r = await run("du", ["-sk", "--", dir], { timeout: 120_000 });
  const m = /^(\d+)/.exec(r.stdout); // du exits non-zero on unreadable children but still prints a total
  if (m && !r.missing && !r.timedOut) return Number(m[1]) * 1024;
  return walkSize(dir);
}

async function walkSize(dir: string): Promise<number> {
  let total = 0;
  const seen = new Set<string>();
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries: Dirent[];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) { stack.push(p); continue; }
      try {
        const st = await fs.lstat(p);
        const key = `${st.dev}:${st.ino}`;
        if (st.nlink > 1) { if (seen.has(key)) continue; seen.add(key); }
        total += st.blocks ? st.blocks * 512 : st.size;
      } catch { /* vanished */ }
    }
  }
  return total;
}

async function packageName(dir: string): Promise<string> {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as { name?: unknown };
    if (typeof pkg.name === "string" && pkg.name.trim()) return pkg.name.trim();
  } catch { /* no package.json */ }
  return path.basename(dir);
}

/** Newest mtime among a project's own top-level files (junk folders and dot-dirs do not count). */
async function projectTouchedAt(dir: string, entries: Dirent[]): Promise<number> {
  let newest = 0;
  await mapLimit(entries.filter((e) => e.isFile()), 8, async (e) => {
    try { newest = Math.max(newest, (await fs.stat(path.join(dir, e.name))).mtimeMs); } catch { /* vanished */ }
  });
  if (!newest) newest = await fs.stat(dir).then((s) => s.mtimeMs, () => 0);
  return newest;
}

type Found = { path: string; kind: JunkItem["kind"]; projectDir: string; entries: Dirent[] };

async function classify(dir: string, name: string, names: Set<string>): Promise<JunkItem["kind"] | null> {
  const kind = JUNK_BASENAMES[name];
  if (!kind) return null;
  const hasMarker = () => PROJECT_MARKERS.some((m) => names.has(m));
  switch (kind) {
    case "node_modules": return kind;
    case "next": return kind;
    // "dist" and "build" are ordinary words: only count them next to a project manifest
    case "dist": case "build": return hasMarker() ? kind : null;
    case "target": return names.has("Cargo.toml") ? kind : null;
    case "venv": return (await exists(path.join(dir, name, "pyvenv.cfg"))) ? kind : null;
  }
}

async function scanRoots(roots: string[]): Promise<Found[]> {
  const found: Found[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    const names = new Set(entries.map((e) => e.name));
    const descend: string[] = [];
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      const kind = await classify(dir, e.name, names);
      if (kind) { found.push({ path: path.join(dir, e.name), kind, projectDir: dir, entries }); continue; }
      if (e.name.startsWith(".") || e.name in JUNK_BASENAMES) continue;
      descend.push(path.join(dir, e.name));
    }
    if (depth < MAX_DEPTH) await mapLimit(descend, 4, (d) => walk(d, depth + 1));
  };
  await mapLimit(roots, 4, (r) => walk(r, 1));
  return found;
}

let cache: { key: string; at: number; value: ToolOutput<"disk_junk"> } | null = null;
const CACHE_MS = 60_000;

export function invalidateDiskCache(): void {
  cache = null;
}

const days = (ms: number) => (ms ? Math.max(0, Math.floor((Date.now() - ms) / 86_400_000)) : 0);
const iso = (ms: number) => (ms ? new Date(ms).toISOString() : "");

export async function diskJunk(args: { roots?: string[] }, home?: string): Promise<ToolOutput<"disk_junk">> {
  const roots = await resolveRoots(args.roots, home);
  const key = `${homeDir(home)}\n${roots.join("\n")}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.value;

  const found = await scanRoots(roots);
  const touched = new Map<string, Promise<number>>();
  const names = new Map<string, Promise<string>>();
  const items: JunkItem[] = await mapLimit(found, 4, async (f) => {
    if (!touched.has(f.projectDir)) touched.set(f.projectDir, projectTouchedAt(f.projectDir, f.entries));
    if (!names.has(f.projectDir)) names.set(f.projectDir, packageName(f.projectDir));
    const [bytes, st, projectAt, project] = await Promise.all([
      dirSize(f.path), fs.stat(f.path).catch(() => null), touched.get(f.projectDir)!, names.get(f.projectDir)!,
    ]);
    return { path: f.path, kind: f.kind, project, bytes, modifiedAt: iso(st?.mtimeMs ?? 0), staleDays: days(projectAt) };
  });

  // Caches are only reported for a full scan, not when the caller narrowed the roots.
  if (!args.roots?.length) {
    const caches = await mapLimit(knownCaches(home), 4, async (c): Promise<JunkItem | null> => {
      const st = await fs.lstat(c.path).catch(() => null);
      if (!st?.isDirectory()) return null;
      const bytes = await dirSize(c.path);
      if (bytes <= 0) return null;
      return { path: c.path, kind: c.kind, project: c.label, bytes, modifiedAt: iso(st.mtimeMs), staleDays: days(st.mtimeMs) };
    });
    for (const c of caches) if (c && !items.some((i) => i.path === c.path)) items.push(c);
  }

  items.sort((a, b) => b.bytes - a.bytes);
  const value = { totalBytes: items.reduce((n, i) => n + i.bytes, 0), items, scannedAt: new Date().toISOString() };
  cache = { key, at: Date.now(), value };
  return value;
}

// ───────────────────────── trash ─────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

async function uniqueName(dir: string, base: string, alsoIn?: (name: string) => string): Promise<string> {
  for (let i = 0; i < 1000; i++) {
    const name = i === 0 ? base : `${base} ${i + 1}`;
    if (!(await exists(path.join(dir, name))) && !(alsoIn && (await exists(alsoIn(name))))) return name;
  }
  throw new Error("could not find a free name in the Trash");
}

/** Where an item went in the Trash: `at` "" when Finder moved it (wat doesn't know where). */
type Placed = { at: string; info?: string };

async function trashDarwin(p: string, home: string): Promise<Placed> {
  const trash = path.join(home, ".Trash");
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  try {
    await fs.mkdir(trash, { recursive: true });
    const name = await uniqueName(trash, `${path.basename(p)} ${stamp}`);
    const at = path.join(trash, name);
    await fs.rename(p, at);
    return { at };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EXDEV" && code !== "EPERM" && code !== "EACCES") throw e;
  }
  // Another volume (or ~/.Trash is not writable without Full Disk Access): let Finder do it.
  const script = 'on run argv\n  tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run';
  const r = await run("osascript", ["-e", script, p], { timeout: 60_000 });
  if (!r.ok) throw new Error("Finder could not move it to the Trash: " + (r.stderr.trim() || "unknown error"));
  return { at: "" };
}

/** freedesktop.org Trash spec: files/ + info/<name>.trashinfo. */
/** The freedesktop home Trash: $XDG_DATA_HOME/Trash (only for the real user's home), else ~/.local/share/Trash. */
export function xdgTrash(home: string, useXdgEnv: boolean): string {
  const dataHome = useXdgEnv && process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME)
    ? process.env.XDG_DATA_HOME
    : path.join(home, ".local", "share");
  return path.join(dataHome, "Trash");
}

async function trashXdg(p: string, home: string, useXdgEnv: boolean): Promise<Placed> {
  const d = new Date();
  const deletionDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const encode = (s: string) => s.split("/").map(encodeURIComponent).join("/");

  const moveInto = async (trash: string, recordedPath: string): Promise<Placed> => {
    const files = path.join(trash, "files");
    const info = path.join(trash, "info");
    await fs.mkdir(files, { recursive: true, mode: 0o700 });
    await fs.mkdir(info, { recursive: true, mode: 0o700 });
    const name = await uniqueName(files, path.basename(p), (n) => path.join(info, `${n}.trashinfo`));
    const infoFile = path.join(info, `${name}.trashinfo`);
    await fs.writeFile(infoFile, `[Trash Info]\nPath=${encode(recordedPath)}\nDeletionDate=${deletionDate}\n`, { flag: "wx" });
    try {
      await fs.rename(p, path.join(files, name));
    } catch (e) {
      await fs.unlink(infoFile).catch(() => {}); // our own metadata file, just written
      throw e;
    }
    return { at: path.join(files, name), info: infoFile };
  };

  try {
    return await moveInto(xdgTrash(home, useXdgEnv), p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
  }
  // Different filesystem: use $topdir/.Trash-$uid on the volume the folder lives on.
  const dev = (await fs.stat(p)).dev;
  let top = path.dirname(p);
  for (;;) {
    const parent = path.dirname(top);
    if (parent === top) break;
    const st = await fs.stat(parent).catch(() => null);
    if (!st || st.dev !== dev) break;
    top = parent;
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  try {
    return await moveInto(path.join(top, `.Trash-${uid}`), path.relative(top, p));
  } catch (e) {
    throw new Error(`it is on another volume and no Trash could be created there (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
  }
}

/** Move one directory to the OS Trash. The caller has already vetted the path. Says where it went. */
async function moveToTrash(p: string, home: string, useXdgEnv: boolean): Promise<Placed> {
  if (process.platform === "darwin") return trashDarwin(p, home);
  if (process.platform === "win32") throw new Error("the Trash is not supported on Windows yet");
  return trashXdg(p, home, useXdgEnv);
}

export async function trashPaths(args: { paths: string[] }, home?: string): Promise<ToolOutput<"trash_paths">> {
  const h = homeDir(home);
  // $XDG_DATA_HOME describes the real user's setup; with an explicit other home it does not apply.
  const useXdgEnv = path.resolve(h) === path.resolve(os.homedir());
  const trashed: string[] = [];
  const refused: Array<{ path: string; reason: string }> = [];
  /** each folder moved, and exactly where it went: what undo puts back */
  const moved: Array<{ from: string; at: string; info?: string }> = [];
  let bytesFreed = 0;

  // A known cache directory stands for "everything in it": the folder itself stays.
  const caches = new Map<string, string>();
  for (const c of knownCaches(home)) {
    const rp = await fs.realpath(c.path).catch(() => "");
    if (rp) caches.set(rp, c.path);
  }

  const trashOne = async (p: string): Promise<string | null> => {
    try {
      const ok = await assertTrashable(p, home);
      const size = await dirSize(ok.path);
      const placed = await moveToTrash(ok.path, h, useXdgEnv);
      moved.push({ from: ok.path, ...placed });
      bytesFreed += size;
      return null;
    } catch (e) {
      return (e as Error).message || "could not be moved";
    }
  };

  for (const p of [...new Set(args.paths)]) {
    const rp = typeof p === "string" && path.isAbsolute(p) ? await fs.realpath(p).catch(() => "") : "";
    if (rp && caches.has(rp)) {
      let entries: Dirent[] = [];
      try { entries = await fs.readdir(rp, { withFileTypes: true }); } catch { /* unreadable */ }
      const dirs = entries.filter((e) => e.isDirectory() && !e.isSymbolicLink());
      let count = 0;
      let firstError = "";
      for (const e of dirs) {
        const err = await trashOne(path.join(rp, e.name));
        if (err) firstError ||= err; else count++;
      }
      if (count > 0) trashed.push(p);
      else refused.push({ path: p, reason: firstError || "the cache is already empty" });
      continue;
    }
    const err = await trashOne(p);
    if (err) refused.push({ path: String(p), reason: err }); else trashed.push(p);
  }

  invalidateDiskCache();
  const n = trashed.length;
  const result = {
    ok: n > 0 && refused.length === 0,
    bytesFreed, trashed, refused,
    message: n === 0
      ? `Nothing was moved${refused.length ? `: ${refused[0]!.reason}` : ""}.`
      : `Moved ${n} folder${n === 1 ? "" : "s"} to the Trash${refused.length ? `, refused ${refused.length}` : ""}.`,
  };
  if (n === 0) return result;
  return withInverse(result, { kind: "trash", items: moved });
}


// ───────────────────────── putting it back (undo of trash_paths) ─────────────────────────

export type TrashItem = { from: string; at: string; info?: string };

const tildeOf = (p: string, home: string) => (home && (p === home || p.startsWith(home + path.sep)) ? "~" + p.slice(home.length) : p);

/** How to get something back from the Trash by hand, in the words of the file manager on this OS. */
export function trashHowTo(many: boolean, platform: NodeJS.Platform = process.platform): string {
  return trashPutBackHowTo(many, platform === "darwin");
}

/** What `.trashinfo` says the item's original path was ("" when it can't be read). */
async function trashInfoPath(info: string, trashDir: string): Promise<string> {
  const text = await fs.readFile(info, "utf8").catch(() => "");
  const m = /^Path=(.+)$/m.exec(text);
  if (!m) return "";
  let p: string;
  try { p = m[1]!.split("/").map(decodeURIComponent).join("/"); } catch { return ""; }
  // In a $topdir/.Trash-$uid the path is relative to $topdir.
  return path.isAbsolute(p) ? p : path.join(path.dirname(trashDir), p);
}

/** A folder wat may put back here: where trash_paths takes folders from (junk in a code root, or a cache's child). */
async function mayGoBackTo(from: string, home?: string): Promise<boolean> {
  const parent = await fs.realpath(path.dirname(from)).catch(() => "");
  if (!parent || path.join(parent, path.basename(from)) !== from) return false;
  for (const c of knownCaches(home)) {
    const cp = await fs.realpath(c.path).catch(() => "");
    if (cp && parent === cp) return true;
  }
  const base = path.basename(from);
  if (!JUNK_BASENAMES[base]) return false;
  const roots = await Promise.all(getRoots(home).map((r) => fs.realpath(r).catch(() => r)));
  const root = roots.find((r) => isInside(from, r));
  return !!root && !path.relative(root, from).split(path.sep).includes(".git");
}

export type PutBackOptions = {
  /** allow files as well as folders, and allow any free place inside home rather than only junk/cache places */
  homeScope?: boolean;
  /** names a target (or its real parent) that wat must never restore over/into */
  privateTarget?: (p: string) => boolean;
};

/**
 * Why this recorded item can't go back from the Trash right now, or null when it can: it must
 * still be in the Trash exactly where wat put it, its old place must be free, and that place
 * must be one wat takes folders from in the first place (or, with homeScope, a safe place in home).
 */
export async function putBackProblem(it: TrashItem, home?: string, opts: PutBackOptions = {}): Promise<string | null> {
  const h = homeDir(home);
  const abs = (p: unknown) => typeof p === "string" && path.isAbsolute(p) && !p.includes("\0") && path.normalize(p) === p;
  if (!abs(it.from)) return "wat's record of where it was is broken";
  if (it.at === "") return "Finder moved it, so wat doesn't know which one in the Trash it is";
  if (!abs(it.at)) return "wat's record of where it is in the Trash is broken";
  // It must be in a Trash: ~/.Trash on a Mac; files/ of a freedesktop Trash (with its .trashinfo) elsewhere.
  const files = path.dirname(it.at);
  const trashDir = path.dirname(files);
  const macTrash = files === path.join(h, ".Trash") && it.info === undefined;
  const xdg =
    path.basename(files) === "files" &&
    (trashDir === xdgTrash(h, path.resolve(h) === path.resolve(os.homedir())) || /^\.Trash-\d+$/.test(path.basename(trashDir))) &&
    it.info === path.join(trashDir, "info", `${path.basename(it.at)}.trashinfo`);
  if (!macTrash && !xdg) return "wat's record of where it is in the Trash is broken";
  const parent = await fs.stat(path.dirname(it.from)).catch(() => null);
  if (!parent?.isDirectory()) return `its folder ${tildeOf(path.dirname(it.from), h)} is gone`;
  if (opts.homeScope) {
    const hr = await fs.realpath(h).catch(() => h);
    const parentReal = await fs.realpath(path.dirname(it.from)).catch(() => "");
    if (!parentReal || (parentReal !== hr && !isInside(parentReal, hr))) return "its original folder is outside the places wat may touch";
    if (it.from === hr || !isInside(it.from, hr) || opts.privateTarget?.(it.from) || opts.privateTarget?.(parentReal)) return "the original place is private";
  } else if (!(await mayGoBackTo(it.from, home))) return "it wasn't somewhere wat moves folders from";
  const st = await fs.lstat(it.at).catch(() => null);
  if (!st) return "it's no longer in the Trash";
  if (!st.isDirectory() && !opts.homeScope) return "what's in the Trash under that name isn't the folder wat moved";
  if (xdg && (await trashInfoPath(it.info!, trashDir)) !== it.from) return "the Trash's note on where it came from has changed";
  if (await exists(it.from)) return "something is in its place again";
  return null;
}

/**
 * Put one folder back from the Trash where it was, after checking again (putBackProblem). Its
 * .trashinfo goes too, as a file manager's Restore does. Returns the problem, or null when it is back.
 */
export async function putBack(it: TrashItem, home?: string, opts: PutBackOptions = {}): Promise<string | null> {
  const problem = await putBackProblem(it, home, opts);
  if (problem) return problem;
  try {
    // (rename refuses a folder that isn't empty; the check above makes a race with a new empty one unlikely)
    const st = await fs.lstat(it.at);
    if (st.isDirectory()) await fs.rename(it.at, it.from);
    else {
      // rename would replace a file that appeared since the check; a hard link never replaces anything.
      try { await fs.link(it.at, it.from); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") throw e;
        await fs.copyFile(it.at, it.from, fs.constants.COPYFILE_EXCL);
      }
      await fs.unlink(it.at);
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === "ENOTEMPTY" || code === "EEXIST" ? "something is in its place again" : "it couldn't be moved";
  }
  if (it.info) await fs.unlink(it.info).catch(() => {});
  invalidateDiskCache();
  return null;
}
