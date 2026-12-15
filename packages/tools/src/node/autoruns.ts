/**
 * What a folder runs on its own (folder_autoruns), and turning one of those off (autorun_off).
 *
 * The read only reads: the folder's own files that agents, editors, npm, git and direnv take
 * commands from (../autoruns.ts says which and how), the scripts those commands run, and git
 * (read-only, GIT_OPTIONAL_LOCKS=0, never fetching, and none of the programs a folder's own
 * .git/config names) for who added each one. A file is read only when it is in the folder: a link
 * that leads out of it is passed over, not followed.
 *
 * autorun_off, from a click that asks first, changes one thing:
 *   entry  the entry taken out of its JSON file; every other byte of the file stays as it was
 *   file   the file moved into wat's backups (a Cursor rule, a git hook, .envrc)
 * A copy is kept in ~/.wat/backups, and Ctrl+Z puts it back while the file is as wat left it.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { withoutJsonAt } from "../agents.ts";
import {
  asksFirst, claudeStartsAllMcp, envrc, gitHook, RUN_FILES, runsInFile, scriptHead, scriptOf, scriptSigns, tookOf,
  workspaceMatch, workspacePatterns,
  type FoundRun,
} from "../autoruns.ts";
import type { ToolOutput } from "../specs.ts";
import { watHome } from "./allowlist.ts";
import { mapLimit } from "./exec.ts";
import { git as gitAny } from "./git.ts";
import { withInverse } from "./inverse.ts";
import { assertReadPath, isInside } from "./readscope.ts";

const ro = { readonly: true, timeout: 8_000 } as const;
/**
 * git in a folder that may be a stranger's: its own .git/config can name programs git runs on a read
 * (core.fsmonitor when the index is looked at, a textconv filter when log compares a file's text).
 * Neither runs here: fsmonitor is off for every call, and the log calls pass --no-textconv.
 */
const git = (dir: string, args: string[], opts: { readonly?: boolean; timeout?: number } = ro) =>
  gitAny(dir, ["-c", "core.fsmonitor=false", ...args], opts);
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const tilde = (p: string, home: string) => (home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p);
/** Settings and instruction files bigger than this aren't settings: passed over. */
const FILE_MAX = 1 << 20;
/** How much of a script is read to see what it does. */
const SCRIPT_MAX = 8 << 20;

export const autorunId = (file: string, at: string, raw: string) => sha(`${file}\0${at}\0${raw}`).slice(0, 16);

type Found = FoundRun & { id: string; abs: string };

/** A file in the folder, read as text, or null: missing, not a file, too big, or a link out of the folder. */
async function readInside(dir: string, rel: string, max = FILE_MAX): Promise<{ abs: string; text: string; bytes: number } | null> {
  const abs = path.join(dir, rel);
  const st = await fs.lstat(abs).catch(() => null);
  if (!st) return null;
  let real = abs;
  if (st.isSymbolicLink()) {
    real = await fs.realpath(abs).catch(() => "");
    if (!real || !isInside(real, dir)) return null;
  }
  const s = st.isSymbolicLink() ? await fs.stat(real).catch(() => null) : st;
  if (!s?.isFile() || s.size > max) return null;
  const text = await fs.readFile(real, "utf8").catch(() => null);
  return text === null ? null : { abs: real, text, bytes: s.size };
}

/** The names in a folder of the folder (`.github/hooks`), files only, sorted; [] when it isn't there. */
async function namesIn(dir: string, rel: string): Promise<string[]> {
  const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => e.name).sort();
}

/** Workspace packages read at most (an install at the top runs their install scripts too). */
const WORKSPACES_MAX = 200;
/** The folders in a folder of the folder, sorted: never a link, node_modules or a dot folder. */
async function dirsIn(top: string, rel: string): Promise<string[]> {
  const entries = await fs.readdir(path.join(top, rel), { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules").map((e) => e.name).sort();
}
/** The workspace package folders the patterns name, relative to the top, in order, at most WORKSPACES_MAX. */
async function workspaceDirs(top: string, ws: { include: string[]; exclude: string[] }): Promise<string[]> {
  const out = new Set<string>();
  let looked = 0;
  const walk = async (pats: string[], at: string): Promise<void> => {
    if (out.size >= WORKSPACES_MAX || ++looked > 4000) return;
    if (!pats.length) {
      if (at && !ws.exclude.some((x) => workspaceMatch(at, x))) out.add(at);
      return;
    }
    const [p, ...rest] = pats as [string, ...string[]];
    const join = (name: string) => (at ? `${at}/${name}` : name);
    if (p === "**") {
      await walk(rest, at);
      for (const name of await dirsIn(top, at)) await walk(pats, join(name));
    } else if (p.includes("*")) {
      for (const name of await dirsIn(top, at)) if (workspaceMatch(name, p)) await walk(rest, join(name));
    } else if ((await dirsIn(top, at)).includes(p)) await walk(rest, join(p));
  };
  for (const pattern of ws.include) await walk(pattern.split("/"), "");
  return [...out];
}

/** Where the folder's own files start: its git work tree, or the folder itself outside git. */
async function topOf(dir: string): Promise<{ top: string; repo: boolean }> {
  const r = await git(dir, ["rev-parse", "--show-toplevel"], ro);
  const top = r.ok ? r.stdout.trim() : "";
  if (top && (top === dir || isInside(dir, top))) return { top: await fs.realpath(top).catch(() => top), repo: true };
  return { top: dir, repo: false };
}

/** Every file the read looks at, as it is in this folder (globs expanded). */
async function filesOf(top: string): Promise<string[]> {
  const out: string[] = [];
  for (const f of RUN_FILES) {
    const star = f.indexOf("*");
    if (star < 0) {
      out.push(f);
      continue;
    }
    const dir = f.slice(0, f.lastIndexOf("/"));
    const re = new RegExp(`^${f.slice(dir.length + 1).replace(/[.]/g, "\\.").replace("*", "[^/]+")}$`);
    for (const name of await namesIn(top, dir)) if (re.test(name)) out.push(`${dir}/${name}`);
  }
  return out;
}

/** Everything the folder runs on its own, as found, and the files that were read. */
async function collect(top: string, repo: boolean): Promise<{ items: Found[]; checked: string[] }> {
  const items: Found[] = [];
  const checked: string[] = [];
  const add = (abs: string, list: FoundRun[]) => {
    for (const r of list) items.push({ ...r, id: autorunId(r.file, r.at, r.raw), abs });
  };
  const claude = await readInside(top, ".claude/settings.json");
  const allMcp = !!claude && claudeStartsAllMcp(claude.text);
  const pkg = await readInside(top, "package.json");
  const husky = !!pkg && /\bhusky\b/.test(pkg.text);
  for (const rel of await filesOf(top)) {
    const f = rel === "package.json" ? pkg : await readInside(top, rel);
    if (!f) continue;
    checked.push(rel);
    if (rel.startsWith(".husky/")) {
      if (!husky) continue;
      const h = gitHook(rel, rel.slice(".husky/".length), f.text, "husky");
      if (h) add(f.abs, [h]);
    } else if (rel === ".envrc") {
      const e = envrc(rel, f.text);
      if (e) add(f.abs, [e]);
    } else add(f.abs, runsInFile(rel, f.text, { claudeAllMcp: allMcp }));
  }
  // workspace packages: an install at the top runs their install scripts too
  const pnpmWs = await readInside(top, "pnpm-workspace.yaml");
  if (pnpmWs) checked.push("pnpm-workspace.yaml");
  for (const dir of await workspaceDirs(top, workspacePatterns(pkg?.text ?? null, pnpmWs?.text ?? null))) {
    const rel = `${dir}/package.json`;
    const f = await readInside(top, rel);
    if (!f) continue;
    checked.push(rel);
    add(f.abs, runsInFile(rel, f.text));
  }
  if (repo) {
    // a hooks folder this folder's git is pointed at (husky's own is read above)
    const hp = await git(top, ["config", "--get", "core.hooksPath"], ro);
    const hooksPath = hp.ok ? hp.stdout.trim() : "";
    if (hooksPath && !/^\.husky(?:\/_)?\/?$/.test(hooksPath)) {
      const abs = path.resolve(top, hooksPath);
      if (isInside(abs, top)) {
        const rel = path.relative(top, abs).split(path.sep).join("/");
        for (const name of await namesIn(top, rel)) {
          const f = await readInside(top, `${rel}/${name}`, FILE_MAX);
          if (!f) continue;
          checked.push(`${rel}/${name}`);
          const h = gitHook(`${rel}/${name}`, name, f.text, "hooksPath");
          if (h) add(f.abs, [h]);
        }
      }
    } else if (!hooksPath) {
      // hooks put straight into .git/hooks (by a script, not by the clone)
      const gp = await git(top, ["rev-parse", "--git-path", "hooks"], ro);
      const hooksDir = gp.ok ? path.resolve(top, gp.stdout.trim()) : "";
      if (hooksDir) {
        const entries = await fs.readdir(hooksDir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          if (!e.isFile() || e.name.endsWith(".sample")) continue;
          const abs = path.join(hooksDir, e.name);
          const st = await fs.stat(abs).catch(() => null);
          if (!st || st.size > FILE_MAX || !(st.mode & 0o111)) continue;
          const text = await fs.readFile(abs, "utf8").catch(() => null);
          if (text === null) continue;
          const rel = isInside(abs, top) ? path.relative(top, abs).split(path.sep).join("/") : `.git/hooks/${e.name}`;
          checked.push(rel);
          const h = gitHook(rel, e.name, text, "git");
          if (h) add(abs, [h]);
        }
      }
    }
  }
  return { items, checked };
}

type Script = NonNullable<ToolOutput<"folder_autoruns">["items"][number]["script"]>;

/** The script a command runs, read from the folder: its size, first lines and what it shows it does. */
async function scriptAt(top: string, rel: string): Promise<Script | null> {
  const f = await readInside(top, rel, SCRIPT_MAX);
  if (!f) {
    // a script too big to read whole: its size, and the first part
    const abs = path.join(top, rel);
    const real = await fs.realpath(abs).catch(() => "");
    if (!real || !isInside(real, top)) return null;
    const st = await fs.stat(real).catch(() => null);
    if (!st?.isFile()) return null;
    const fh = await fs.open(real, "r").catch(() => null);
    if (!fh) return null;
    try {
      const buf = Buffer.alloc(SCRIPT_MAX);
      const { bytesRead } = await fh.read(buf, 0, SCRIPT_MAX, 0);
      const text = buf.subarray(0, bytesRead).toString("utf8");
      const s = scriptSigns(text);
      return { path: rel, bytes: st.size, lines: -1, head: scriptHead(text), packed: s.packed, does: s.signs };
    } finally {
      await fh.close();
    }
  }
  const s = scriptSigns(f.text);
  const lines = f.text.split("\n").length - (f.text.endsWith("\n") ? 1 : 0);
  return { path: rel, bytes: f.bytes, lines, head: scriptHead(f.text), packed: s.packed, does: s.signs };
}

type Added = NonNullable<ToolOutput<"folder_autoruns">["items"][number]["added"]>;
const SEP = "\u001f";
const FORMAT = `--format=%h${SEP}%an${SEP}%aI${SEP}%s`;
function parseAdded(stdout: string, how: Added["how"]): Added | null {
  const [commit, author, date, subject] = stdout.trim().split("\n")[0]?.split(SEP) ?? [];
  return commit && /^[0-9a-f]{4,64}$/.test(commit) ? { commit, author: author ?? "", date: date ?? "", subject: (subject ?? "").slice(0, 120), how } : null;
}

/** The commit that put this entry in: the newest that changed how often its text is in the file, else the file's last change. */
async function addedBy(top: string, r: Found): Promise<Added | null> {
  const rel = r.file;
  if (r.trigger !== "hidden" && r.raw.length >= 6 && r.raw.length <= 400 && !r.raw.includes("\n")) {
    const s = await git(top, ["log", "-1", FORMAT, "--no-ext-diff", "--no-textconv", `-S${r.raw}`, "--", rel], { readonly: true, timeout: 6_000 });
    const a = s.ok ? parseAdded(s.stdout, "line") : null;
    if (a) return a;
  }
  const l = await git(top, ["log", "-1", FORMAT, "--no-ext-diff", "--no-textconv", "--", rel], ro);
  return l.ok ? parseAdded(l.stdout, "file") : null;
}

/** What the folder runs on its own. Read-only. */
export async function folderAutoruns(args: { path: string }, home: string = os.homedir()): Promise<ToolOutput<"folder_autoruns">> {
  const dir = await assertReadPath(args.path, home);
  const st = await fs.stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw new Error("not a folder");
  const { top, repo } = await topOf(dir);
  // the read stays inside home, like every read
  const inHome = top === dir || (await assertReadPath(top, home).then(() => true, () => false));
  const base = inHome ? top : dir;
  const { items, checked } = await collect(base, repo && inHome);
  const tracked = new Set<string>();
  if (repo && inHome && checked.length) {
    const ls = await git(base, ["ls-files", "-z", "--", ...new Set(items.map((i) => i.file))], ro);
    if (ls.ok) for (const f of ls.stdout.split("\0")) if (f) tracked.add(f);
  }
  const rows = await mapLimit(items, 4, async (r) => {
    // the file that runs: the script a command names, or the file itself when the whole file runs
    const own = r.trigger === "direnv" || r.trigger === "git-hook";
    const named = own || r.trigger === "hidden" ? null : scriptOf(r.raw);
    // a workspace package's install script runs in that package's folder
    const from = r.trigger === "install" && r.file.endsWith("/package.json") ? path.posix.dirname(r.file) : "";
    const rel = own ? r.file : named && from ? path.posix.join(from, named) : named;
    const script = rel ? await scriptAt(base, rel) : null;
    const isTracked = tracked.has(r.file);
    return {
      id: r.id, who: r.who, trigger: r.trigger, when: r.when, asks: asksFirst(r), file: r.file, at: r.at, command: r.shown, also: r.also ?? "",
      off: r.off, pinned: r.pinned, pkg: r.pkg ?? "", script,
      added: repo && inHome && isTracked ? await addedBy(base, r) : null,
      tracked: isTracked,
    };
  });
  return { path: dir, top: base, repo: repo && inHome, items: rows, checked, scannedAt: new Date().toISOString() };
}

/* ── autorun_off ── */

/** Write `next` over `abs` (whose text was `text`), keeping a copy of `text` in wat's backups first. */
async function rewrite(abs: string, text: string, next: string, home: string, shown: string): Promise<{ ok: true; backup: string } | { ok: false; message: string }> {
  const dir = path.join(watHome(home), "backups");
  const backup = path.join(dir, `${Date.now()}-${randomBytes(3).toString("hex")}-${path.basename(abs)}`);
  let tmp = "";
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(backup, text, { mode: 0o600, flag: "wx" });
    const mode = (await fs.stat(abs)).mode & 0o777;
    tmp = `${abs}.wat-${process.pid}-${randomBytes(4).toString("hex")}`;
    await fs.writeFile(tmp, next, { mode, flag: "wx" });
    // something may have written the file since wat read it: then nothing is replaced
    if ((await fs.readFile(abs, "utf8").catch(() => null)) !== text) {
      await fs.rm(tmp, { force: true });
      return { ok: false, message: `${shown} changed while wat was turning this off, so wat changed nothing. Look again.` };
    }
    await fs.rename(tmp, abs);
    return { ok: true, backup };
  } catch (e) {
    if (tmp) await fs.rm(tmp, { force: true }).catch(() => {});
    return { ok: false, message: `Couldn't write ${shown}, so it is as it was: ${(e as Error).message}` };
  }
}

/** Move `abs` into wat's backups (a copy, then the file taken away), so it can come back exactly. */
async function moveAside(abs: string, home: string, shown: string): Promise<{ ok: true; backup: string; sum: string; mode: number } | { ok: false; message: string }> {
  const dir = path.join(watHome(home), "backups");
  const backup = path.join(dir, `${Date.now()}-${randomBytes(3).toString("hex")}-${path.basename(abs)}`);
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const bytes = await fs.readFile(abs);
    const mode = (await fs.stat(abs)).mode & 0o777;
    await fs.writeFile(backup, bytes, { mode: 0o600, flag: "wx" });
    await fs.rm(abs);
    return { ok: true, backup, sum: sha(bytes), mode };
  } catch (e) {
    return { ok: false, message: `Couldn't move ${shown} aside, so it is where it was: ${(e as Error).message}` };
  }
}

/** Turn off one thing the folder runs (`id` from folder_autoruns). A copy is kept first; Ctrl+Z puts it back. */
export async function autorunOff(args: { path: string; id: string }, home: string = os.homedir()): Promise<ToolOutput<"autorun_off">> {
  const dir = await assertReadPath(args.path, home);
  const { top, repo } = await topOf(dir);
  const inHome = top === dir || (await assertReadPath(top, home).then(() => true, () => false));
  const base = inHome ? top : dir;
  const { items } = await collect(base, repo && inHome);
  const r = items.find((x) => x.id === args.id);
  if (!r) return { ok: false, message: "That isn't in this folder any more. Look again." };
  const shown = tilde(r.abs, home);
  // only the folder's own files: never one outside it (a hook in a .git folder elsewhere)
  const real = await fs.realpath(r.abs).catch(() => "");
  if (!real || !isInside(real, base)) return { ok: false, message: `${shown} isn't in this folder, so wat won't change it.` };
  if (r.off === "none") {
    return { ok: false, message: r.trigger === "instruction" || r.trigger === "hidden" ? `wat doesn't rewrite ${r.file}. Open it and take ${r.at} out yourself.` : `wat can't take this out of ${r.file} without changing anything else. Open it and take ${r.at} out yourself.` };
  }
  if (r.off === "entry") {
    const text = await fs.readFile(real, "utf8").catch(() => null);
    if (text === null) return { ok: false, message: `wat can't read ${shown}.` };
    const next = r.path ? withoutJsonAt(text, r.path) : null;
    if (next === null) return { ok: false, message: `wat couldn't take it out of ${shown} without changing anything else.` };
    const w = await rewrite(real, text, next, home, shown);
    if (!w.ok) return { ok: false, message: w.message };
    return withInverse(
      { ok: true, message: `Took it out of ${r.file}. ${r.who} won't run it${r.also ? ", and neither will the others that read the file" : ""}. Ctrl+Z puts it back.` },
      { kind: "file-text", path: real, backup: w.backup, after: sha(next), took: tookOf(r.shown) },
    );
  }
  const m = await moveAside(real, home, shown);
  if (!m.ok) return { ok: false, message: m.message };
  return withInverse(
    { ok: true, message: `Moved ${r.file} into wat's backups. Ctrl+Z puts it back.` },
    { kind: "file-aside", path: real, backup: m.backup, sum: m.sum, mode: m.mode },
  );
}

/**
 * Undo of a file autorun_off moved aside: back where it was, only while nothing is there again and
 * wat's copy is still what it took. `dry`: check only.
 */
export async function putAsideBack(inv: { path: string; backup: string; sum: string; mode: number }, home: string = os.homedir(), dry = false): Promise<{ ok: boolean; message: string }> {
  if (typeof inv.path !== "string" || typeof inv.backup !== "string" || !/^[0-9a-f]{64}$/.test(String(inv.sum))) return { ok: false, message: "The record of what wat changed is broken." };
  const name = tilde(inv.path, home);
  const backups = path.join(watHome(home), "backups");
  if (path.dirname(path.resolve(inv.backup)) !== backups) return { ok: false, message: "The copy wat kept isn't where wat keeps copies." };
  if (await fs.lstat(inv.path).then(() => true, () => false)) return { ok: false, message: `Something is at ${name} again, so wat left it.` };
  const bytes = await fs.readFile(inv.backup).catch(() => null);
  if (bytes === null) return { ok: false, message: "wat's copy of the file is gone." };
  if (sha(bytes) !== inv.sum) return { ok: false, message: "wat's copy of the file has changed, so wat left it." };
  if (!(await fs.stat(path.dirname(inv.path)).then((s) => s.isDirectory(), () => false))) return { ok: false, message: `The folder ${tilde(path.dirname(inv.path), home)} is gone.` };
  if (dry) return { ok: true, message: "" };
  try {
    await fs.writeFile(inv.path, bytes, { mode: Number.isInteger(inv.mode) ? inv.mode & 0o777 : 0o644, flag: "wx" });
    await fs.chmod(inv.path, Number.isInteger(inv.mode) ? inv.mode & 0o777 : 0o644).catch(() => {});
  } catch (e) {
    return { ok: false, message: `Couldn't put ${name} back: ${(e as Error).message}` };
  }
  return { ok: true, message: `${name} is back where it was.` };
}
