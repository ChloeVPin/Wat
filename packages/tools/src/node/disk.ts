/** Reclaimable developer junk, and moving it to the OS Trash (never deleting). */
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JunkItem, ToolOutput } from "../specs.ts";
import { assertTrashable, homeDir, JUNK_BASENAMES, knownCaches } from "./allowlist.ts";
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

async function trashDarwin(p: string, home: string): Promise<void> {
  const trash = path.join(home, ".Trash");
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
  try {
    await fs.mkdir(trash, { recursive: true });
    const name = await uniqueName(trash, `${path.basename(p)} ${stamp}`);
    await fs.rename(p, path.join(trash, name));
    return;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EXDEV" && code !== "EPERM" && code !== "EACCES") throw e;
  }
  // Another volume (or ~/.Trash is not writable without Full Disk Access): let Finder do it.
  const script = 'on run argv\n  tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run';
  const r = await run("osascript", ["-e", script, p], { timeout: 60_000 });
  if (!r.ok) throw new Error("Finder could not move it to the Trash: " + (r.stderr.trim() || "unknown error"));
}

/** freedesktop.org Trash spec: files/ + info/<name>.trashinfo. */
async function trashXdg(p: string, home: string, useXdgEnv: boolean): Promise<void> {
  const dataHome = useXdgEnv && process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME)
    ? process.env.XDG_DATA_HOME
    : path.join(home, ".local", "share");
  const d = new Date();
  const deletionDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const encode = (s: string) => s.split("/").map(encodeURIComponent).join("/");

  const moveInto = async (trash: string, recordedPath: string) => {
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
  };

  try {
    await moveInto(path.join(dataHome, "Trash"), p);
    return;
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
    await moveInto(path.join(top, `.Trash-${uid}`), path.relative(top, p));
  } catch (e) {
    throw new Error(`it is on another volume and no Trash could be created there (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
  }
}

/** Move one directory to the OS Trash. The caller has already vetted the path. */
async function moveToTrash(p: string, home: string, useXdgEnv: boolean): Promise<void> {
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
      await moveToTrash(ok.path, h, useXdgEnv);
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
      let moved = 0;
      let firstError = "";
      for (const e of dirs) {
        const err = await trashOne(path.join(rp, e.name));
        if (err) firstError ||= err; else moved++;
      }
      if (moved > 0) trashed.push(p);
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
  return withInverse(result, { kind: "guidance", message: "Items are in the Trash. Open the Trash and use Put Back (or drag them out) to restore them." });
}

