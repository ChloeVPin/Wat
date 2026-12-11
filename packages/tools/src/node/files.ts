/** Read-only file and folder tools, plus the click-only file-manager reveal and Trash restore. */
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ToolOutput } from "../specs.ts";
import { assertTrashable, homeDir, JUNK_BASENAMES } from "./allowlist.ts";
import { putBack, putBackProblem, type TrashItem } from "./disk.ts";
import { mapLimit, run, which } from "./exec.ts";
import { assertReadPath, containsDeniedDescendant, inCodeRoot, isInside, readDenied, secretName, skipReadEntry } from "./readscope.ts";
import { withInverse } from "./inverse.ts";
import { listActions } from "./undo.ts";

/** A .trashinfo's text, read only when it is a small regular file: never through a link, a pipe or a device. */
async function readTrashInfo(file: string): Promise<string> {
  const st = await fs.lstat(file).catch(() => null);
  if (!st?.isFile() || st.size > 16 * 1024) return "";
  const fh = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK).catch(() => null);
  if (!fh) return "";
  try {
    if (!(await fh.stat()).isFile()) return "";
    return await fh.readFile("utf8");
  } catch { return ""; } finally { await fh.close().catch(() => {}); }
}

const iso = (ms: number) => (ms ? new Date(ms).toISOString() : "");
const uid = () => (typeof process.getuid === "function" ? process.getuid() : 0);
const exists = (p: string) => fs.lstat(p).then(() => true, () => false);
const permissionText = (e: unknown) => /EPERM|EACCES/.test(String((e as NodeJS.ErrnoException)?.code ?? (e as Error)?.message ?? ""))
  || /Operation not permitted|Permission denied/i.test((e as Error)?.message ?? "");

/** A read problem in words safe to show: never a raw errno or a piece of a file. */
const readProblem = (place: string, e: unknown) => `${place}: ${permissionText(e) ? "permission denied" : "wat could not read it"}`;

type TrashEntry = ToolOutput<"trash_list">["items"][number];

async function walkSizeBounded(root: string, deadline: number, home?: string): Promise<{ bytes: number; partial: boolean }> {
  let total = 0;
  const seen = new Set<string>();
  const rootDev = (await fs.lstat(root).catch(() => null))?.dev;
  const stack = [root];
  let partial = false;
  while (stack.length) {
    if (Date.now() > deadline) { partial = true; break; }
    const dir = stack.pop()!;
    let entries: Dirent[] = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { partial = true; continue; }
    for (const e of entries) {
      if (Date.now() > deadline) { partial = true; break; }
      const p = path.join(dir, e.name);
      // A size may never be a reason to look inside a private or secret-named place.
      if (secretName(e.name) || readDenied(p, home)) continue;
      const st = await fs.lstat(p).catch(() => null);
      if (!st) { partial = true; continue; }
      const key = `${st.dev}:${st.ino}`;
      if (!(st.nlink > 1 && seen.has(key))) {
        if (st.nlink > 1) seen.add(key);
        total += st.blocks ? st.blocks * 512 : st.size;
      }
      if (e.isDirectory() && !e.isSymbolicLink() && (rootDev === undefined || st.dev === rootDev)) stack.push(p);
    }
  }
  return { bytes: total, partial };
}

async function sizeBounded(p: string, timeout = 2_000, home?: string): Promise<{ bytes: number; partial: boolean }> {
  if (!containsDeniedDescendant(p, home)) {
    const r = await run("du", ["-skx", "--", p], { timeout });
    const m = /^(\d+)\s+/.exec(r.stdout);
    if (m && !r.missing) return { bytes: Number(m[1]) * 1024, partial: !r.ok || r.timedOut };
  }
  // A folder holding a denied place (or a system without du) still gets a bounded answer;
  // this walker never descends into denied names.
  try {
    const st = await fs.lstat(p);
    if (!st.isDirectory()) return { bytes: st.blocks ? st.blocks * 512 : st.size, partial: false };
    return await walkSizeBounded(p, Date.now() + timeout, home);
  } catch {
    return { bytes: 0, partial: true };
  }
}

function decodeTrashInfo(text: string): { originalPath: string; trashedAt: string } {
  const p = /^Path=(.+)$/m.exec(text)?.[1];
  const d = /^DeletionDate=(.+)$/m.exec(text)?.[1] ?? "";
  let originalPath = "";
  try { if (p) originalPath = p.split("/").map(decodeURIComponent).join("/"); } catch { originalPath = ""; }
  const date = d ? new Date(d.includes("T") ? d : d.replace(" ", "T")) : null;
  return { originalPath, trashedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : "" };
}

async function scanXdgTrash(trash: string, volume: string, deadline: number, home?: string): Promise<{ items: TrashEntry[]; truncated: boolean; error: string; denied?: boolean }> {
  const files = path.join(trash, "files");
  const infoDir = path.join(trash, "info");
  let entries: Dirent[];
  try { entries = await fs.readdir(files, { withFileTypes: true }); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { items: [], truncated: false, error: code === "ENOENT" ? "" : readProblem(files, e), denied: permissionText(e) };
  }
  let truncated = false;
  const items = await mapLimit(entries, 4, async (e): Promise<TrashEntry | null> => {
    if (Date.now() > deadline) { truncated = true; return null; }
    if (secretName(e.name)) return null;
    const at = path.join(files, e.name);
    try {
      const st = await fs.lstat(at);
      const infoFile = path.join(infoDir, `${e.name}.trashinfo`);
      const infoText = await readTrashInfo(infoFile);
      const meta = infoText ? decodeTrashInfo(infoText) : { originalPath: "", trashedAt: "" };
      const sized = e.isDirectory() ? await sizeBounded(at, Math.max(250, deadline - Date.now()), home) : { bytes: st.size, partial: false };
      truncated ||= sized.partial;
      return {
        name: e.name,
        kind: e.isDirectory() ? "folder" : "file",
        bytes: sized.bytes,
        trashedAt: meta.trashedAt,
        originalPath: (() => {
          const orig = meta.originalPath && !path.isAbsolute(meta.originalPath) ? path.join(path.dirname(trash), meta.originalPath) : meta.originalPath;
          return orig && readDenied(orig, home) ? "" : orig;
        })(),
        volume,
        path: at,
      };
    } catch { return null; }
  });
  return { items: items.filter((i): i is TrashEntry => !!i), truncated, error: "" };
}

async function scanMacTrashDir(dir: string, volume: string, deadline: number, home?: string): Promise<{ items: TrashEntry[]; truncated: boolean; error: string; denied?: boolean }> {
  let entries: Dirent[];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { items: [], truncated: false, error: code === "ENOENT" ? "" : readProblem(dir, e), denied: permissionText(e) };
  }
  let truncated = false;
  const items = await mapLimit(entries.filter((e) => !e.name.startsWith(".DS_Store")), 4, async (e): Promise<TrashEntry | null> => {
    if (Date.now() > deadline) { truncated = true; return null; }
    if (secretName(e.name)) return null;
    const at = path.join(dir, e.name);
    try {
      const st = await fs.lstat(at);
      const sized = e.isDirectory() ? await sizeBounded(at, Math.max(250, deadline - Date.now()), home) : { bytes: st.size, partial: false };
      truncated ||= sized.partial;
      return { name: e.name, kind: e.isDirectory() ? "folder" : "file", bytes: sized.bytes, trashedAt: "", originalPath: "", volume, path: at };
    } catch { return null; }
  });
  return { items: items.filter((i): i is TrashEntry => !!i), truncated, error: "" };
}

/** Direct children named like a per-user Trash below a mounted volume root, without descending into the volume itself. */
async function volumeTrashes(base: string, leaf: string): Promise<Array<{ dir: string; volume: string }>> {
  const out: Array<{ dir: string; volume: string }> = [];
  const roots = await fs.readdir(base, { withFileTypes: true }).catch(() => [] as Dirent[]);
  for (const r of roots) {
    if (!r.isDirectory() || r.isSymbolicLink()) continue;
    const root = path.join(base, r.name);
    const direct = path.join(root, leaf);
    if (await exists(direct)) out.push({ dir: direct, volume: root });
    // Linux often mounts at /media/<user>/<volume>: look one more level down.
    const nested = await fs.readdir(root, { withFileTypes: true }).catch(() => [] as Dirent[]);
    for (const n of nested) {
      if (!n.isDirectory() || n.isSymbolicLink()) continue;
      const vol = path.join(root, n.name);
      const dir = path.join(vol, leaf);
      if (await exists(dir)) out.push({ dir, volume: vol });
    }
  }
  return out;
}

async function finderTrash(home: string): Promise<{ items: TrashEntry[]; error: string }> {
  if (process.platform !== "darwin") return { items: [], error: "" };
  const script = `on run argv
set out to ""
set nul to character id 0
tell application "Finder"
  repeat with i in (get every item of trash)
    try
      set n to name of i as text
      try
        set z to (size of i) as text
      on error
        set z to "0"
      end try
      try
        set k to kind of i as text
      on error
        set k to ""
      end try
      try
        set pp to POSIX path of (i as alias)
      on error
        set pp to ""
      end try
      if pp is not "" then set out to out & n & nul & z & nul & k & nul & pp & nul
    end try
  end repeat
end tell
return out
end run`;
  const r = await run("osascript", ["-e", script], { timeout: 8_000, maxBuffer: 2 * 1024 * 1024 });
  if (!r.ok) return { items: [], error: "Finder could not read the Trash." };
  // NUL is the one byte a POSIX filename can never carry; fields stay safe even for
  // names with newlines or tabs. osascript adds one newline after the final delimiter.
  const parts = r.stdout.replace(/\r?\n$/, "").split("\0");
  const items: TrashEntry[] = [];
  for (let x = 0; x + 3 < parts.length; x += 4) {
    const [name, size, kind, at] = parts.slice(x, x + 4);
    if (!name || !at || secretName(name)) continue;
    items.push({ name, kind: /folder/i.test(kind ?? "") ? "folder" : "file", bytes: Number(size) || 0, trashedAt: "", originalPath: "", volume: path.join(home, ".Trash"), path: at });
  }
  return { items, error: "" };
}

export async function trashList(args: { sort: "size" | "date"; limit: number }, home?: string): Promise<ToolOutput<"trash_list">> {
  const h = homeDir(home);
  const deadline = Date.now() + 8_000;
  const scans: Array<{ dir: string; volume: string }> = [];
  if (process.platform === "darwin") {
    scans.push({ dir: path.join(h, ".Trash"), volume: path.join(h, ".Trash") });
    scans.push(...await volumeTrashes("/Volumes", path.join(".Trashes", String(uid()))));
  } else {
    const dataHome = process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME) && path.resolve(h) === path.resolve(os.homedir())
      ? process.env.XDG_DATA_HOME
      : path.join(h, ".local", "share");
    scans.push({ dir: path.join(dataHome, "Trash"), volume: path.join(dataHome, "Trash") });
    for (const base of ["/media", "/run/media"]) scans.push(...await volumeTrashes(base, `.Trash-${uid()}`));
  }

  const results = await mapLimit(scans, 3, async (s) => (
    process.platform === "darwin" ? scanMacTrashDir(s.dir, s.volume, deadline, h) : scanXdgTrash(s.dir, s.volume, deadline, h)
  ));
  let items = results.flatMap((r) => r.items);
  if (process.platform === "darwin") {
    // Finder records no public original location; wat's own action log does for folders it moved.
    const originals = await macOriginals(h);
    for (const i of items) i.originalPath ||= originals.get(i.path) ?? "";
  }
  let truncated = results.some((r) => r.truncated);
  let message = [...new Set(results.map((r) => r.error).filter(Boolean))].join("; ");

  // macOS privacy protection: if ~/.Trash itself cannot be read, ask Finder through the
  // Automation permission wat already uses. Never present an unreadable Trash as empty.
  // Finder can only read the signed-in user's real Trash, never a test/sandbox HOME's.
  const homeScanDenied = process.platform === "darwin" && results[0]?.denied && path.resolve(h) === path.resolve(os.userInfo().homedir);
  if (homeScanDenied) {
    const finder = await finderTrash(h);
    if (finder.items.length) {
      items = [...finder.items, ...items.filter((i) => i.volume !== path.join(h, ".Trash"))];
      message = [...new Set(results.slice(1).map((r) => r.error).filter(Boolean))].join("; ");
    } else {
      message = `macOS would not let wat read the Trash (${results[0]!.error}). Grant the panel Full Disk Access in System Settings → Privacy & Security → Full Disk Access, or allow it to control Finder when macOS asks.`;
    }
  }

  const count = items.length;
  items.sort(args.sort === "date"
    ? (a, b) => Date.parse(b.trashedAt || "0") - Date.parse(a.trashedAt || "0")
    : (a, b) => b.bytes - a.bytes);
  truncated ||= count > args.limit;
  const totalBytes = items.reduce((n, i) => n + i.bytes, 0);
  items = items.slice(0, args.limit);
  return { items, totalBytes, count, truncated, message };
}

const escSpotlight = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

async function statFolderMatch(p: string, withSize: boolean, home: string | undefined, deadline: number): Promise<ToolOutput<"folder_find">["matches"][number] | null> {
  try {
    const rp = await assertReadPath(p, home);
    const st = await fs.lstat(rp);
    if (!st.isDirectory()) return null;
    return {
      path: rp,
      name: path.basename(rp),
      modifiedAt: iso(st.mtimeMs),
      bytes: withSize ? (await sizeBounded(rp, Math.max(250, deadline - Date.now()), home)).bytes : 0,
      inCodeRoot: inCodeRoot(rp, home),
    };
  } catch { return null; }
}

async function walkFind(root: string, name: string, limit: number, deadline: number, home?: string): Promise<{ paths: string[]; truncated: boolean }> {
  const needle = name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "");
  const rootStat = await fs.stat(root).catch(() => null);
  if (!rootStat) return { paths: [], truncated: true };
  try { await fs.readdir(root); } catch (e) { throw new Error(readProblem(root, e)); }
  const queue: Array<{ dir: string; depth: number; dev: number }> = [{ dir: root, depth: 0, dev: rootStat.dev }];
  const paths: string[] = [];
  let truncated = false;
  let visited = 0;
  while (queue.length && paths.length < limit) {
    if (Date.now() > deadline || visited > 50_000) { truncated = true; break; }
    const cur = queue.shift()!;
    visited++;
    let entries: Dirent[] = [];
    try { entries = await fs.readdir(cur.dir, { withFileTypes: true }); } catch { truncated = true; continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || skipReadEntry(e.name)) continue;
      const p = path.join(cur.dir, e.name);
      if (readDenied(p, home)) continue;
      const normalized = e.name.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "");
      if (normalized.includes(needle)) paths.push(p);
      if (paths.length >= limit) { truncated = true; break; }
      if (cur.depth < 7) {
        const st = await fs.stat(p).catch(() => null);
        if (st && st.dev === cur.dev) queue.push({ dir: p, depth: cur.depth + 1, dev: cur.dev });
      }
    }
  }
  if (paths.length >= limit) truncated = true;
  return { paths, truncated };
}

export async function folderFind(args: { name: string; under?: string; withSize: boolean; limit: number }, home?: string): Promise<ToolOutput<"folder_find">> {
  const h = homeDir(home);
  const under = await assertReadPath(args.under ?? h, home);
  const st = await fs.lstat(under).catch(() => null);
  if (!st?.isDirectory()) throw new Error("under must be an existing folder inside your home folder");
  const deadline = Date.now() + 6_000;
  let paths: string[] = [];
  let truncated = false;
  let searched = [under];

  if (process.platform === "darwin") {
    const q = `kMDItemContentType == "public.folder" && kMDItemFSName == "*${escSpotlight(args.name)}*"cd`;
    const r = await run("mdfind", ["-onlyin", under, q], { timeout: 4_000, maxBuffer: 1024 * 1024 });
    if (r.ok) {
      paths = r.stdout.split("\n").filter(Boolean).slice(0, Math.max(50, args.limit * 5));
      truncated = r.stdout.split("\n").filter(Boolean).length > args.limit;
      searched = [`${under} (Spotlight; unindexed places can be missed)`];
    }
  } else {
    const locate = which("plocate") ?? which("locate");
    if (locate) {
      const r = await run(locate, ["-b", "--", args.name], { timeout: 3_000, maxBuffer: 1024 * 1024 });
      if (r.ok) {
        paths = r.stdout.split("\n").filter(Boolean).filter((p) => p === under || isInside(p, under)).slice(0, Math.max(50, args.limit * 5));
        truncated = r.stdout.split("\n").filter(Boolean).length > args.limit;
        searched = [`${under} (locate; results can be stale)`];
      }
    }
  }

  // The bounded walk is the fallback when the index is absent, and a correctness filter for it.
  if (!paths.length) {
    const walked = await walkFind(under, args.name, args.limit, deadline, home);
    paths = walked.paths;
    truncated = walked.truncated;
    searched = [under];
  }

  const matches = (await mapLimit(paths, 3, (p) => statFolderMatch(p, args.withSize, home, deadline)))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .filter((m) => m.name.toLowerCase().includes(args.name.toLowerCase()));
  matches.sort((a, b) => Date.parse(b.modifiedAt || "0") - Date.parse(a.modifiedAt || "0"));
  return { matches: matches.slice(0, args.limit), searched, truncated };
}

async function countFiles(root: string, deadline: number, home?: string): Promise<{ files: number; partial: boolean; secrets: boolean }> {
  let files = 0;
  let entriesSeen = 0;
  let secrets = false;
  const rootDev = (await fs.lstat(root).catch(() => null))?.dev;
  const stack = [root];
  while (stack.length) {
    if (Date.now() > deadline || entriesSeen > 20_000) return { files, partial: true, secrets };
    const dir = stack.pop()!;
    let entries: Dirent[] = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return { files, partial: true, secrets }; }
    for (const e of entries) {
      entriesSeen++;
      const p = path.join(dir, e.name);
      const secret = secretName(e.name);
      secrets ||= secret;
      if (readDenied(p, home) || secret) continue;
      if (e.isDirectory() && !e.isSymbolicLink()) {
        const st = await fs.lstat(p).catch(() => null);
        if (st && (rootDev === undefined || st.dev === rootDev)) stack.push(p);
      } else files++;
    }
  }
  return { files, partial: false, secrets };
}

/** `du -kx -d 1`: the folder's total and each direct child folder in one pass, cross-platform. */
async function duDepthOne(root: string, timeout: number): Promise<{ total: number; dirs: Map<string, number>; partial: boolean; usable: boolean }> {
  const r = await run("du", ["-kx", "-d", "1", "--", root], { timeout, maxBuffer: 4 * 1024 * 1024 });
  const dirs = new Map<string, number>();
  let total = 0;
  for (const line of r.stdout.split("\n")) {
    const m = /^(\d+)\t(.+)$/.exec(line);
    if (!m) continue;
    const bytes = Number(m[1]) * 1024;
    if (m[2] === root) total = bytes;
    else dirs.set(m[2]!, bytes);
  }
  return { total, dirs, partial: !r.ok || r.timedOut, usable: !r.missing && total > 0 };
}

async function measureFolder(root: string, deadline: number, home?: string): Promise<{ bytes: number; files: number; children: Array<{ name: string; bytes: number; kind: "file" | "folder" | "other" }>; partial: boolean }> {
  const children = new Map<string, { name: string; bytes: number; kind: "file" | "folder" | "other" }>();
  const seen = new Set<string>();
  let total = 0;
  let files = 0;
  let partial = false;
  const rootStat = await fs.lstat(root).catch(() => null);
  if (rootStat) total += rootStat.blocks ? rootStat.blocks * 512 : rootStat.size;
  const stack: Array<{ dir: string; child: string | null }> = [{ dir: root, child: null }];
  while (stack.length) {
    if (Date.now() > deadline) { partial = true; break; }
    const cur = stack.pop()!;
    let entries: Dirent[] = [];
    try { entries = await fs.readdir(cur.dir, { withFileTypes: true }); } catch { partial = true; continue; }
    for (const e of entries) {
      if (Date.now() > deadline) { partial = true; break; }
      const p = path.join(cur.dir, e.name);
      // A size may never be a reason to look inside a private or secret-named place.
      if (secretName(e.name) || readDenied(p, home)) continue;
      const st = await fs.lstat(p).catch(() => null);
      if (!st) { partial = true; continue; }
      const isDir = e.isDirectory() && !e.isSymbolicLink();
      const top = cur.child ?? e.name;
      if (!cur.child) {
        const kind = isDir ? "folder" as const : e.isFile() ? "file" as const : "other" as const;
        if (!children.has(top)) children.set(top, { name: top, bytes: 0, kind });
      }
      const key = `${st.dev}:${st.ino}`;
      let bytes = 0;
      if (!(st.nlink > 1 && seen.has(key))) {
        if (st.nlink > 1) seen.add(key);
        bytes = st.blocks ? st.blocks * 512 : st.size;
        total += bytes;
      }
      const child = children.get(top);
      if (child) child.bytes += bytes;
      if (!isDir) files++;
      else if (!rootStat || st.dev === rootStat.dev) stack.push({ dir: p, child: top });
    }
  }
  return { bytes: total, files, children: [...children.values()], partial };
}

export async function folderSize(args: { path: string; top: number }, home?: string): Promise<ToolOutput<"folder_size">> {
  const rp = await assertReadPath(args.path, home);
  const st = await fs.lstat(rp).catch(() => null);
  if (!st) throw new Error("path does not exist");
  if (!st.isDirectory()) throw new Error("path is not a folder");
  if (readDenied(rp, home)) throw new Error("inside a private folder wat never reads");
  const deadline = Date.now() + 8_000;
  // du is fast but cannot exclude secret-looking names. Only use it once a complete bounded
  // walk has shown there are none; otherwise the walker below answers without touching them.
  const [counted, entries] = await Promise.all([
    countFiles(rp, Math.min(deadline, Date.now() + 1_000), home),
    fs.readdir(rp, { withFileTypes: true }).catch(() => [] as Dirent[]),
  ]);
  const duSafe = !containsDeniedDescendant(rp, home) && !counted.partial && !counted.secrets;
  const du = duSafe ? await duDepthOne(rp, Math.min(6_000, Math.max(250, deadline - Date.now()))) : { total: 0, dirs: new Map<string, number>(), partial: false, usable: false };
  let bytes = du.total;
  let children: Array<{ name: string; bytes: number; kind: "file" | "folder" | "other" }> = [];
  let files = counted.files;
  let partial = du.partial || counted.partial;
  if (du.usable) {
    children = (await mapLimit(entries.filter((e) => !secretName(e.name) && !readDenied(path.join(rp, e.name), home)), 4, async (e) => {
      const p = path.join(rp, e.name);
      const kind = e.isDirectory() && !e.isSymbolicLink() ? "folder" as const : e.isFile() ? "file" as const : "other" as const;
      if (kind === "folder") return { name: e.name, bytes: du.dirs.get(p) ?? 0, kind };
      if (kind === "file") {
        const st = await fs.lstat(p).catch(() => null);
        return { name: e.name, bytes: st ? (st.blocks ? st.blocks * 512 : st.size) : 0, kind };
      }
      return { name: e.name, bytes: 0, kind };
    })).sort((a, b) => b.bytes - a.bytes).slice(0, args.top);
  } else {
    // Without a usable du, still answer within the same budget rather than failing the question.
    const measured = await measureFolder(rp, deadline, home);
    bytes = measured.bytes;
    files = measured.files;
    partial = measured.partial;
    children = measured.children.sort((a, b) => b.bytes - a.bytes).slice(0, args.top);
  }
  // A junk child never gets a delete button here: it points at the existing disk-cleanup flow.
  children = await mapLimit(children, 4, async (c) => {
    if (c.kind !== "folder" || !JUNK_BASENAMES[c.name as keyof typeof JUNK_BASENAMES]) return c;
    const reclaimable = await assertTrashable(path.join(rp, c.name), home).then(() => true, () => false);
    return reclaimable ? { ...c, reclaimable: true } : c;
  });
  return {
    path: rp,
    bytes,
    files,
    children,
    partial,
    message: partial ? "Some of this folder could not be measured inside the time budget, so the size is partial." : "",
  };
}

export async function revealPath(args: { path: string }, home?: string): Promise<ToolOutput<"reveal_path">> {
  const rp = await assertReadPath(args.path, home);
  const st = await fs.lstat(rp).catch(() => null);
  if (!st) return { ok: false, path: rp, message: "That path does not exist." };
  if (process.platform === "darwin") {
    const r = await run("open", ["-R", rp], { timeout: 5_000 });
    return r.ok
      ? { ok: true, path: rp, message: "Shown in Finder." }
      : { ok: false, path: rp, message: r.stderr.trim() || "Finder could not show it." };
  }
  if (process.platform === "linux") {
    const target = st.isDirectory() ? rp : path.dirname(rp);
    const r = await run("xdg-open", [target], { timeout: 5_000 });
    return r.ok
      ? { ok: true, path: rp, message: "Shown in Files." }
      : { ok: false, path: rp, message: r.stderr.trim() || "The file manager could not show it." };
  }
  return { ok: false, path: rp, message: "Revealing files is not supported on Windows yet." };
}

async function xdgInfoFor(trashPath: string): Promise<string | undefined> {
  const files = path.dirname(trashPath);
  if (path.basename(files) !== "files") return undefined;
  const info = path.join(path.dirname(files), "info", `${path.basename(trashPath)}.trashinfo`);
  return (await exists(info)) ? info : undefined;
}

async function macOriginals(home?: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const a of await listActions(home)) {
    if (a.undone) continue;
    const inv = a.inverse;
    if (!inv || !("kind" in inv) || inv.kind !== "trash") continue;
    for (const x of inv.items) if (x.at && x.from) out.set(x.at, x.from);
  }
  return out;
}

async function macOriginProven(it: TrashItem, home?: string): Promise<boolean> {
  return (await macOriginals(home)).get(it.at) === it.from;
}

/** True only when `current` is a direct item of this user's own Trash, never an arbitrary path shaped like one. */
async function inOwnTrash(current: string, h: string): Promise<boolean> {
  const files = path.dirname(current);
  if (process.platform === "darwin") return files === path.join(h, ".Trash") && path.basename(current) !== ".DS_Store";
  if (path.basename(files) !== "files") return false;
  const trash = path.dirname(files);
  const dataHome = process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME) && path.resolve(h) === path.resolve(os.homedir())
    ? process.env.XDG_DATA_HOME
    : path.join(h, ".local", "share");
  return trash === path.join(dataHome, "Trash") && !!(await xdgInfoFor(current));
}

export async function trashPutBack(args: { path: string; originalPath: string }, home?: string): Promise<ToolOutput<"trash_put_back">> {
  const h = homeDir(home);
  const hr = await fs.realpath(h).catch(() => h);
  const current = path.normalize(args.path);
  const original = path.normalize(args.originalPath);
  const info = process.platform === "darwin" ? undefined : await xdgInfoFor(current);
  const it: TrashItem = { from: original, at: current, ...(info ? { info } : {}) };
  const fail = (message: string) => ({ ok: false, path: current, originalPath: original, message });

  if (!path.isAbsolute(current) || !path.isAbsolute(original) || current.includes("\0") || original.includes("\0")) return fail("Both paths must be absolute.");
  if (!(await inOwnTrash(current, hr))) return fail("That is not an item in your own Trash.");
  if (process.platform === "darwin") {
    if (!(await macOriginProven(it, hr))) return fail("macOS does not record where Finder-trashed items came from. wat only puts back items it moved itself; use Finder → Put Back for this one.");
  } else {
    if (!info) return fail("This Trash has no metadata saying where the item came from.");
    const meta = decodeTrashInfo(await readTrashInfo(info));
    const recorded = meta.originalPath && !path.isAbsolute(meta.originalPath) ? path.join(path.dirname(path.dirname(path.dirname(info))), meta.originalPath) : meta.originalPath;
    if (recorded !== original) return fail("The Trash metadata names a different original place, so wat will not move it.");
  }
  const privateTarget = (p: string) => readDenied(p, hr) || secretName(path.basename(p)) || p.split(path.sep).some((part) => process.platform === "darwin" ? part.toLowerCase() === ".git" : part === ".git");
  const restore = { homeScope: true, privateTarget };
  const problem = await putBackProblem(it, hr, restore);
  if (problem) return fail(`${problem}.`);
  const moved = await putBack(it, hr, restore);
  if (moved) return fail(`${moved}.`);
  const sh = (x: string) => (/^[\w@%+=:,./~-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`);
  const result = { ok: true, path: current, originalPath: original, message: `Put ${path.basename(original)} back where it was.` };
  return withInverse(result, {
    kind: "guidance",
    message: `To move ${path.basename(original)} back to the Trash, use the file manager or this command:`,
    commands: [`mv ${sh(original)} ${sh(current)}`],
  });
}
