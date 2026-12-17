/**
 * What changed in a folder (what_changed), and putting one of those files back (file_put_back).
 *
 * Where the read starts from:
 *   agent   when wat's terminal saw an agent start in this folder (agentStarted, called by the app):
 *           the folder as it was then, HEAD and the text of every file that differed from HEAD
 *   branch  otherwise where this branch left the main one (origin's default branch)
 *   push    on the main branch itself, its last push
 *   commit  with neither, the last commit
 * The read only reads: git read-only (GIT_OPTIONAL_LOCKS=0, core.fsmonitor off, no external diff,
 * no textconv, never fetching) and the files themselves. ../changes.ts says what stands out.
 *
 * file_put_back, from a click that asks first, changes one file and nothing else:
 *   changed  its text as it was, written back (wat keeps a copy of the text it had)
 *   added    moved into wat's backups
 *   deleted  made again, with the text it had
 * It refuses when the file changed since the read. Ctrl+Z undoes it while the file is as wat left it.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { standsOut, type ChangedFile, type FileStatus } from "../changes.ts";
import type { ToolOutput } from "../specs.ts";
import { watHome } from "./allowlist.ts";
import { mapLimit } from "./exec.ts";
import { git as gitAny } from "./git.ts";
import { withInverse } from "./inverse.ts";
import { assertReadPath, isInside } from "./readscope.ts";

const ro = { readonly: true, timeout: 8_000 } as const;
const git = (dir: string, args: string[], opts: { readonly?: boolean; timeout?: number } = ro) => gitAny(dir, ["-c", "core.fsmonitor=false", ...args], opts);
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const tilde = (p: string, home: string) => (home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p);

/** A file bigger than this is passed over as text: its name still counts. */
const TEXT_MAX = 1 << 20;
/** Changed files read at most; past it the rest are counted, not read. */
const FILES_MAX = 400;
/** What a start keeps of the files that differed from HEAD then: how many, and how much text. */
const START_FILES = 300;
const START_BYTES = 16 << 20;
/** Starts kept, newest last. */
const STARTS_MAX = 20;

/* ── agent starts ────────────────────────────────────────────────────────────────────────────── */

type Kept = { text: string; mode: number } | null;
type Start = { id: string; top: string; head: string; at: number; who: string; files: Map<string, Kept>; unknown: Set<string> };
const starts: Start[] = [];

/** Text, or null: not a regular file, too big, or not text (a NUL in its first 8000 bytes). */
async function readText(abs: string): Promise<{ text: string; mode: number } | null> {
  const st = await fs.lstat(abs).catch(() => null);
  if (!st?.isFile() || st.size > TEXT_MAX) return null;
  const buf = await fs.readFile(abs).catch(() => null);
  if (!buf || buf.subarray(0, 8000).includes(0)) return null;
  return { text: buf.toString("utf8"), mode: st.mode & 0o777 };
}

async function topOf(dir: string): Promise<string | null> {
  const r = await git(dir, ["rev-parse", "--show-toplevel"]);
  const top = r.ok ? r.stdout.trim() : "";
  if (!top || !(top === dir || isInside(dir, top))) return null;
  return fs.realpath(top).catch(() => top);
}

const headOf = async (top: string) => {
  const r = await git(top, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  return r.ok ? r.stdout.trim() : "";
};

/**
 * wat's terminal saw an agent start in `dir`: keep how its folder is now, so what_changed can say
 * what the agent did and nothing else. Reads only. The start's id, or null outside git, or when
 * the folder can't be read in time.
 */
export async function agentStarted(dir: string, who: string): Promise<string | null> {
  const top = await topOf(dir).catch(() => null);
  if (!top) return null;
  const head = await headOf(top);
  const st = await git(top, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], { readonly: true, timeout: 4_000 });
  if (!st.ok) return null;
  const files = new Map<string, Kept>();
  const unknown = new Set<string>();
  let bytes = 0;
  const rels = st.stdout.split("\0").filter((e) => e.length > 3).map((e) => e.slice(3));
  for (const rel of rels) {
    if (files.size >= START_FILES || bytes > START_BYTES) {
      unknown.add(rel);
      continue;
    }
    const abs = path.join(top, rel);
    const there = await fs.lstat(abs).then(() => true, () => false);
    if (!there) {
      files.set(rel, null);
      continue;
    }
    const t = await readText(abs);
    if (!t) unknown.add(rel);
    else {
      files.set(rel, t);
      bytes += t.text.length;
    }
  }
  const id = randomBytes(5).toString("hex");
  starts.push({ id, top, head, at: Date.now(), who, files, unknown });
  if (starts.length > STARTS_MAX) starts.shift();
  return id;
}

/** For tests: forget every start. */
export function forgetStarts(): void {
  starts.length = 0;
}

/* ── where the read starts from ──────────────────────────────────────────────────────────────── */

type Since = { kind: "agent" | "branch" | "push" | "commit" | "none"; who: string; at: string; ref: string; name: string; key: string; start: Start | null };

async function isAncestor(top: string, a: string, b: string): Promise<boolean> {
  if (!a) return true;
  return (await git(top, ["merge-base", "--is-ancestor", a, b])).ok;
}

/** The main branch's name on origin (origin/HEAD), or main or master when one is there. */
async function mainBranch(top: string): Promise<string> {
  const r = await git(top, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
  if (r.ok && r.stdout.trim()) return r.stdout.trim();
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    if ((await git(top, ["rev-parse", "--verify", "-q", `${ref}^{commit}`])).ok) return ref;
  }
  return "";
}

async function sinceOf(top: string, head: string, o: { start?: string; since?: string }): Promise<Since> {
  // an exact place: a start wat kept, or a commit (file_put_back passes back what the read used)
  if (o.since?.startsWith("agent:")) {
    const s = starts.find((x) => x.id === o.since!.slice(6) && x.top === top);
    if (!s) throw new Error("wat no longer has how the folder was when the agent started (wat was restarted). Read it again.");
    return { kind: "agent", who: s.who, at: new Date(s.at).toISOString(), ref: s.head.slice(0, 7), name: "", key: `agent:${s.id}`, start: s };
  }
  if (o.since) {
    if (!/^[0-9a-f]{40,64}$/.test(o.since)) throw new Error("not a commit");
    return { kind: "commit", who: "", at: "", ref: o.since.slice(0, 7), name: "", key: o.since, start: null };
  }
  const mine = starts.filter((s) => s.top === top && (!o.start || s.id === o.start)).reverse();
  for (const s of mine) {
    if (head && (await isAncestor(top, s.head, head))) return { kind: "agent", who: s.who, at: new Date(s.at).toISOString(), ref: s.head.slice(0, 7), name: "", key: `agent:${s.id}`, start: s };
  }
  if (!head) return { kind: "none", who: "", at: "", ref: "", name: "", key: "", start: null };
  const main = await mainBranch(top);
  const branch = (await git(top, ["symbolic-ref", "-q", "--short", "HEAD"])).stdout.trim();
  const short = main.replace(/^origin\//, "");
  if (main && branch && branch !== short) {
    const mb = await git(top, ["merge-base", "HEAD", main]);
    if (mb.ok && mb.stdout.trim()) return { kind: "branch", who: "", at: "", ref: mb.stdout.trim().slice(0, 7), name: short, key: mb.stdout.trim(), start: null };
  }
  const up = await git(top, ["rev-parse", "--verify", "-q", "@{upstream}^{commit}"]);
  if (up.ok && up.stdout.trim() && up.stdout.trim() !== head && (await isAncestor(top, up.stdout.trim(), head))) {
    return { kind: "push", who: "", at: "", ref: up.stdout.trim().slice(0, 7), name: branch, key: up.stdout.trim(), start: null };
  }
  return { kind: "commit", who: "", at: "", ref: head.slice(0, 7), name: branch, key: head, start: null };
}

/* ── the changed files ───────────────────────────────────────────────────────────────────────── */

/** A changed file with what the read knows of it: its text before and now, or that it couldn't be read. */
type Entry = { path: string; from?: string; status: FileStatus; before: Kept | undefined; after: Kept | undefined; blob: string; mode: number };

/** The empty tree's id in this repo's hash (what an unborn branch is compared with). */
async function emptyTree(top: string): Promise<string> {
  const r = await git(top, ["hash-object", "-t", "tree", "/dev/null"]);
  return r.ok ? r.stdout.trim() : "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
}

async function blobText(top: string, blob: string): Promise<Kept | undefined> {
  if (!/^[0-9a-f]{40,64}$/.test(blob) || /^0+$/.test(blob)) return undefined;
  const r = await gitAny(top, ["cat-file", "blob", blob], { readonly: true, timeout: 8_000 });
  if (!r.ok || r.stdout.length > TEXT_MAX || r.stdout.slice(0, 8000).includes("\0")) return undefined;
  return { text: r.stdout, mode: 0o644 };
}

/** Every file that differs from `since`, its text then and now (undefined where it can't be read as text). */
async function changedFiles(top: string, since: Since): Promise<{ entries: Entry[]; unread: number }> {
  const base = since.start ? since.start.head || (await emptyTree(top)) : since.key || (await emptyTree(top));
  const raw = await git(top, ["diff", "--raw", "-z", "-M", "--no-abbrev", "--no-ext-diff", "--no-textconv", "--no-color", base, "--"], { readonly: true, timeout: 15_000 });
  if (!raw.ok) throw new Error((raw.stderr.trim() || "git couldn't compare the folder").split("\n")[0]);
  const found = new Map<string, Omit<Entry, "before" | "after">>();
  const parts = raw.stdout.split("\0");
  for (let i = 0; i < parts.length; ) {
    const head = parts[i++] ?? "";
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*$/.exec(head);
    if (!m) continue;
    const [, oldMode, newMode, oldBlob, , code] = m as unknown as [string, string, string, string, string, string];
    const first = parts[i++] ?? "";
    const second = code === "R" || code === "C" ? (parts[i++] ?? "") : "";
    // links and submodules: only their names count
    const odd = oldMode.startsWith("12") || oldMode.startsWith("16") || newMode.startsWith("12") || newMode.startsWith("16");
    const mode = oldMode === "100755" ? 0o755 : 0o644;
    if (code === "R") found.set(second, { path: second, from: first, status: "moved", blob: odd ? "" : oldBlob, mode });
    else if (code === "A" || code === "C") found.set(code === "C" ? second : first, { path: code === "C" ? second : first, status: "added", blob: "", mode });
    else if (code === "D") found.set(first, { path: first, status: "deleted", blob: odd ? "" : oldBlob, mode });
    else found.set(first, { path: first, status: "changed", blob: odd ? "" : oldBlob, mode });
  }
  const others = await git(top, ["ls-files", "--others", "--exclude-standard", "-z"], { readonly: true, timeout: 8_000 });
  if (others.ok) {
    for (const rel of others.stdout.split("\0")) {
      if (!rel) continue;
      const was = found.get(rel);
      // untracked now, but in the commit (git rm --cached): still there, changed or not
      if (was?.status === "deleted") found.set(rel, { ...was, status: "changed" });
      else if (!was) found.set(rel, { path: rel, status: "added", blob: "", mode: 0o644 });
    }
  }
  // a start: what differed from HEAD then is compared with how it was then, not with HEAD
  const s = since.start;
  if (s) {
    for (const [rel, kept] of s.files) {
      if (!found.has(rel)) found.set(rel, { path: rel, status: kept ? "changed" : "added", blob: "", mode: kept?.mode ?? 0o644 });
    }
  }
  const all = [...found.values()].filter((e) => !s?.unknown.has(e.path)).sort((a, b) => a.path.localeCompare(b.path));
  const unread = found.size - all.length + Math.max(0, all.length - FILES_MAX);
  const entries = await mapLimit(all.slice(0, FILES_MAX), 8, async (e): Promise<Entry | null> => {
    let before: Kept | undefined;
    if (s?.files.has(e.path)) before = s.files.get(e.path) ?? null;
    else if (e.status === "added") before = null;
    else before = await blobText(top, e.blob);
    const abs = path.join(top, e.path);
    const there = await fs.lstat(abs).catch(() => null);
    const after: Kept | undefined = !there ? null : await readText(abs).then((t) => t ?? undefined);
    // the same as when the agent started: not its change
    if (s?.files.has(e.path) && (before?.text ?? null) === (after === undefined ? undefined : (after?.text ?? null))) return null;
    if (before === null && after === null) return null;
    const status: FileStatus = e.status === "moved" ? "moved" : before === null ? "added" : after === null ? "deleted" : "changed";
    return { ...e, status, before, after, mode: before?.mode ?? e.mode };
  });
  return { entries: entries.filter((e): e is Entry => !!e), unread };
}

const fileId = (e: { path: string; status: FileStatus; after: Kept | undefined }) => sha(`${e.path}\0${e.status}\0${e.after === undefined ? "\0unread" : (e.after?.text ?? "\0gone")}`).slice(0, 16);

/** How file_put_back would put a file back, or "none" when it can't be done from here. */
function backOf(e: Entry): "text" | "aside" | "make" | "none" {
  if (e.status === "moved" || e.before === undefined || e.after === undefined) return "none";
  if (e.before === null) return "aside";
  if (e.after === null) return "make";
  return "text";
}

/* ── what_changed ────────────────────────────────────────────────────────────────────────────── */

async function folderOf(p: string, home: string): Promise<{ dir: string; top: string }> {
  const dir = await assertReadPath(p, home);
  const st = await fs.stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new Error("not a folder");
  const top = await topOf(dir);
  if (!top) return { dir, top: "" };
  // the read stays inside home, like every read
  const inHome = top === dir || (await assertReadPath(top, home).then(() => true, () => false));
  return { dir, top: inHome ? top : "" };
}

export async function whatChanged(args: { path: string; start?: string }, home: string = os.homedir()): Promise<ToolOutput<"what_changed">> {
  const { dir, top } = await folderOf(args.path, home);
  const none = { kind: "none" as const, who: "", at: "", ref: "", name: "", key: "" };
  if (!top) return { path: dir, top: dir, repo: false, since: none, files: 0, items: [], others: [], unread: 0, scannedAt: new Date().toISOString() };
  const head = await headOf(top);
  const since = await sinceOf(top, head, { start: args.start });
  const { entries, unread } = await changedFiles(top, since);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const files: ChangedFile[] = entries.map((e) => ({
    path: e.path, ...(e.from ? { from: e.from } : {}), status: e.status, before: e.before?.text ?? null, after: e.after?.text ?? null,
    ...(e.before === undefined || e.after === undefined ? { unread: true } : {}),
  }));
  const { items, others } = standsOut(files);
  const { start: _start, ...said } = since;
  return {
    path: dir, top, repo: true, since: said,
    files: entries.length,
    items: items.map((it) => {
      const e = byPath.get(it.path)!;
      return { id: fileId(e), path: it.path, from: it.from ?? "", status: it.status, kinds: it.kinds, says: it.says, lines: it.lines, back: backOf(e) };
    }),
    others: others.slice(0, 40),
    unread,
    scannedAt: new Date().toISOString(),
  };
}

/* ── file_put_back ───────────────────────────────────────────────────────────────────────────── */

const backups = (home: string) => path.join(watHome(home), "backups");
const backupName = (abs: string, home: string) => path.join(backups(home), `${Date.now()}-${randomBytes(3).toString("hex")}-${path.basename(abs)}`);

export async function filePutBack(args: { path: string; file: string; id: string; since: string }, home: string = os.homedir()): Promise<ToolOutput<"file_put_back">> {
  const { top } = await folderOf(args.path, home);
  if (!top) return { ok: false, message: "This folder isn't in git, so wat can't tell how the file was." };
  const rel = args.file;
  if (!rel || rel.startsWith("/") || rel.split("/").includes("..") || rel.includes("\0")) return { ok: false, message: "That isn't a file in this folder." };
  const since = await sinceOf(top, await headOf(top), { since: args.since }).catch((e: Error) => e);
  if (since instanceof Error) return { ok: false, message: since.message };
  const { entries } = await changedFiles(top, since);
  const e = entries.find((x) => x.path === rel);
  if (!e) return { ok: false, message: `${rel} is as it was already.` };
  if (fileId(e) !== args.id) return { ok: false, message: `${rel} changed since wat read it, so wat left it. Look again.` };
  const abs = path.join(top, rel);
  const shown = tilde(abs, home);
  // only the folder's own files: never one through a link out of it (the nearest folder there is, for a file made again)
  let near = path.dirname(abs);
  while (near !== top && near !== path.dirname(near) && !(await fs.lstat(near).then(() => true, () => false))) near = path.dirname(near);
  const real = await fs.realpath(near).catch(() => "");
  if (!real || (real !== top && !isInside(real, top))) return { ok: false, message: `${shown} isn't in this folder, so wat won't change it.` };
  const back = backOf(e);
  if (back === "none") return { ok: false, message: e.status === "moved" ? `wat doesn't move files back. git mv ${e.path} ${e.from ?? ""} puts it where it was.` : `wat can't read ${rel} as text, so it won't write it.` };
  try {
    await fs.mkdir(backups(home), { recursive: true, mode: 0o700 });
    if (back === "text") {
      const now = e.after!.text;
      const was = e.before!.text;
      const backup = backupName(abs, home);
      await fs.writeFile(backup, now, { mode: 0o600, flag: "wx" });
      const mode = (await fs.stat(abs)).mode & 0o777;
      const tmp = `${abs}.wat-${process.pid}-${randomBytes(4).toString("hex")}`;
      await fs.writeFile(tmp, was, { mode, flag: "wx" });
      if ((await fs.readFile(abs, "utf8").catch(() => null)) !== now) {
        await fs.rm(tmp, { force: true });
        return { ok: false, message: `${rel} changed while wat was putting it back, so wat changed nothing. Look again.` };
      }
      await fs.rename(tmp, abs);
      return withInverse({ ok: true, message: `${rel} is as it was. Ctrl+Z brings back the changed one.` }, { kind: "file-text", path: abs, backup, after: sha(was) });
    }
    if (back === "aside") {
      const bytes = await fs.readFile(abs);
      if (bytes.toString("utf8") !== e.after!.text) return { ok: false, message: `${rel} changed while wat was putting it back, so wat changed nothing. Look again.` };
      const mode = (await fs.stat(abs)).mode & 0o777;
      const backup = backupName(abs, home);
      await fs.writeFile(backup, bytes, { mode: 0o600, flag: "wx" });
      await fs.rm(abs);
      return withInverse({ ok: true, message: `Moved ${rel} into wat's backups. Ctrl+Z puts it back.` }, { kind: "file-aside", path: abs, backup, sum: sha(bytes), mode });
    }
    const text = e.before!.text;
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text, { mode: e.mode, flag: "wx" });
    await fs.chmod(abs, e.mode).catch(() => {});
    return withInverse({ ok: true, message: `${rel} is back. Ctrl+Z takes it away again.` }, { kind: "file-made", path: abs, sum: sha(text) });
  } catch (err) {
    return { ok: false, message: `Couldn't put ${shown} back, so it is as it was: ${(err as Error).message}` };
  }
}

/**
 * Undo of a file file_put_back made again: moved into wat's backups, only while it is still exactly
 * what wat wrote. `dry`: check only.
 */
export async function takeMadeAway(inv: { path: string; sum: string }, home: string = os.homedir(), dry = false): Promise<{ ok: boolean; message: string }> {
  if (typeof inv.path !== "string" || !/^[0-9a-f]{64}$/.test(String(inv.sum))) return { ok: false, message: "The record of what wat changed is broken." };
  const name = tilde(inv.path, home);
  const bytes = await fs.readFile(inv.path).catch(() => null);
  if (bytes === null) return { ok: false, message: `${name} is gone already.` };
  if (sha(bytes) !== inv.sum) return { ok: false, message: `${name} has changed since wat put it back, so wat left it.` };
  if (dry) return { ok: true, message: "" };
  try {
    await fs.mkdir(backups(home), { recursive: true, mode: 0o700 });
    await fs.writeFile(backupName(inv.path, home), bytes, { mode: 0o600, flag: "wx" });
    await fs.rm(inv.path);
  } catch (e) {
    return { ok: false, message: `Couldn't take ${name} away: ${(e as Error).message}` };
  }
  return { ok: true, message: `${name} is gone again. wat kept a copy in its backups.` };
}

