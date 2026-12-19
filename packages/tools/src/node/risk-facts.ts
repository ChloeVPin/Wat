/**
 * What a risky command would touch on this machine, for the agent guard's screen. Reads only:
 * git is asked with `--no-optional-locks` and never fetches, folders are counted (names and sizes,
 * never contents), Docker is asked what it has. Every question has a deadline, and one that can't
 * be answered in time leaves its fact out rather than hold the agent up.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { run } from "./exec.ts";
import { quietGit } from "./git-quiet.ts";
import type { PathArg, Risk } from "../risk.ts";
import type { PathFacts, RiskFacts, Where } from "../risk-view.ts";

const GIT_MS = 2500;
const git = async (cwd: string, args: string[], timeout = GIT_MS) => run("git", ["--no-optional-locks", ...(await quietGit(cwd)), ...args], { cwd, timeout, env: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } });
const lines = (s: string) => s.split("\n").map((l) => l.trimEnd()).filter(Boolean);

/** The folder a risky part runs in: the line's folder, moved by a `cd` or `-C` before it. */
export function riskDir(cwd: string, dir: string | null, home = os.homedir()): string {
  if (!dir) return cwd;
  const d = dir === "~" ? home : dir.startsWith("~/") ? path.join(home, dir.slice(2)) : dir;
  return path.resolve(cwd, d);
}

/** The top folder of the git repo `cwd` is in; null outside one. */
export async function repoRoot(cwd: string): Promise<string | null> {
  const r = await git(cwd, ["rev-parse", "--show-toplevel"]);
  return r.ok ? r.stdout.trim() || null : null;
}

const SYSTEM = /^\/(?:usr|bin|sbin|etc|var|lib|lib64|boot|opt|System|Library|Applications|private|dev|proc|sys|root)(?:\/|$)/;
const inside = (parent: string, p: string) => p === parent || p.startsWith(parent.replace(/\/+$/, "") + "/");

/** Count what is under a path: files and bytes, stopping at a number of entries or a deadline. */
export async function measure(p: string, o: { maxEntries?: number; deadline?: number } = {}): Promise<{ entries: number; bytes: number; partial: boolean }> {
  const max = o.maxEntries ?? 50_000;
  const deadline = o.deadline ?? Date.now() + 900;
  let entries = 0;
  let bytes = 0;
  const stack = [p];
  while (stack.length) {
    const d = stack.pop()!;
    let list: import("node:fs").Dirent[];
    try {
      list = await fs.readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of list) {
      if (entries >= max || Date.now() > deadline) return { entries, bytes, partial: true };
      const full = path.join(d, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) {
        stack.push(full);
        continue;
      }
      entries++;
      try {
        const st = await fs.lstat(full);
        bytes += st.blocks ? st.blocks * 512 : st.size;
      } catch {
        /* gone meanwhile */
      }
    }
  }
  return { entries, bytes, partial: false };
}

/** `*.log` against one folder's names: `*`, `?` and plain characters, on the last part of the path only. */
async function expandGlob(abs: string): Promise<string[] | null> {
  const dir = path.dirname(abs);
  const pattern = path.basename(abs);
  if (/[*?[]/.test(dir) || /[[{]/.test(pattern)) return null;
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
  try {
    const names = await fs.readdir(dir);
    // (a `*` doesn't match dot files, as in the shell)
    return names.filter((name) => re.test(name) && (pattern.startsWith(".") || !name.startsWith("."))).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function whereIs(p: string, repo: string | null, home: string): Where {
  if (p === "/") return "is-root";
  if (p === home) return "is-home";
  if (repo && p === repo) return "is-repo";
  if (repo && inside(repo, p)) return "repo";
  // (a folder that holds the repo, or the home folder, takes it along)
  if (inside(p, home)) return "system";
  if (repo && inside(p, repo)) return "is-repo";
  if (inside(home, p)) return "home";
  if (SYSTEM.test(p)) return "system";
  return "outside";
}

async function pathFacts(shown: string, abs: string, repo: string | null, home: string, deadline: number): Promise<PathFacts> {
  const where = whereIs(abs, repo, home);
  const st = await fs.lstat(abs).catch(() => null);
  if (!st) return { shown, path: abs, kind: "missing", entries: 0, bytes: 0, partial: false, where, tracked: 0, modified: 0, ignored: false };
  const kind = st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : "file";
  const size = kind === "dir" ? await measure(abs, { deadline }) : { entries: 1, bytes: st.blocks ? st.blocks * 512 : st.size, partial: false };
  let tracked = 0;
  let modified = 0;
  let ignored = false;
  if (repo && (where === "repo" || where === "is-repo")) {
    const rel = path.relative(repo, abs) || ".";
    const [ls, status, ign] = await Promise.all([
      git(repo, ["ls-files", "-z", "--", rel]),
      git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--", rel]),
      rel === "." ? Promise.resolve(null) : git(repo, ["check-ignore", "-q", "--", rel]),
    ]);
    tracked = ls.ok ? ls.stdout.split("\0").filter(Boolean).length : 0;
    modified = status.ok ? status.stdout.split("\0").filter((l) => l.length > 3).length : 0;
    ignored = !!ign && ign.code === 0;
  }
  return { shown, path: abs, kind, ...size, where, tracked, modified, ignored };
}

async function pathsFacts(args: PathArg[], cwd: string, home: string): Promise<{ repo: string | null; paths: PathFacts[]; more: number }> {
  const repo = await repoRoot(cwd);
  const deadline = Date.now() + 1200;
  const out: PathFacts[] = [];
  let more = 0;
  const MAX = 12;
  for (const a of args) {
    if (a.dynamic) {
      out.push({ shown: a.raw, path: null, kind: "unknown", entries: 0, bytes: 0, partial: false, where: "unknown", tracked: 0, modified: 0, ignored: false });
      continue;
    }
    const v = a.value === "~" ? home : a.value.startsWith("~/") ? path.join(home, a.value.slice(2)) : a.value;
    const abs = path.resolve(cwd, v);
    if (a.glob) {
      const hits = await expandGlob(abs);
      if (hits === null) {
        out.push({ shown: a.raw, path: null, kind: "unknown", entries: 0, bytes: 0, partial: false, where: "unknown", tracked: 0, modified: 0, ignored: false });
        continue;
      }
      if (!hits.length) out.push({ shown: a.raw, path: abs, kind: "missing", entries: 0, bytes: 0, partial: false, where: whereIs(path.dirname(abs), repo, home), tracked: 0, modified: 0, ignored: false });
      for (const h of hits) {
        if (out.length >= MAX) more++;
        else out.push(await pathFacts(path.relative(cwd, h) || h, h, repo, home, deadline));
      }
      continue;
    }
    if (out.length >= MAX) more++;
    else out.push(await pathFacts(a.raw, abs, repo, home, deadline));
  }
  return { repo, paths: out, more };
}

/** `git status --porcelain=v1 -z` → the paths whose tracked content would be lost, and how many are untracked. */
export function parseStatus(z: string): { changed: string[]; untracked: number } {
  const parts = z.split("\0");
  const changed: string[] = [];
  let untracked = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4) continue;
    const xy = p.slice(0, 2);
    const file = p.slice(3);
    // (a rename or a copy is followed by the path it came from)
    if (xy[0] === "R" || xy[0] === "C") i++;
    if (xy === "??") untracked++;
    else if (xy !== "!!") changed.push(file);
  }
  return { changed, untracked };
}

async function forcePush(r: Extract<Risk, { kind: "git-force-push" }>, cwd: string): Promise<RiskFacts> {
  const none = { kind: "git-force-push" as const, repo: null, branch: null, remote: r.remote, remoteBranch: null, tracking: false, lost: 0, lostSubjects: [], ahead: 0, fetchedAt: null };
  const repo = await repoRoot(cwd);
  if (!repo) return none;
  const head = await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const branch = head.ok ? head.stdout.trim() : null;
  // which remote and which branch there: as named on the line, else the branch's own upstream, else origin/<branch>
  const spec = r.refspecs[0]?.replace(/^\+/, "") ?? null;
  const [srcRaw, dstRaw] = spec ? (spec.includes(":") ? spec.split(":") : [spec, spec]) : [null, null];
  const src = !srcRaw || srcRaw === "HEAD" ? "HEAD" : srcRaw;
  let remote = r.remote;
  let remoteBranch = dstRaw && dstRaw !== "HEAD" ? dstRaw.replace(/^refs\/heads\//, "") : null;
  if (branch && (!remote || !remoteBranch)) {
    const [cr, cm] = await Promise.all([git(repo, ["config", "--get", `branch.${branch}.remote`]), git(repo, ["config", "--get", `branch.${branch}.merge`])]);
    remote ??= cr.ok && cr.stdout.trim() ? cr.stdout.trim() : "origin";
    remoteBranch ??= (!spec && cm.ok && cm.stdout.trim().replace(/^refs\/heads\//, "")) || branch;
  }
  remote ??= "origin";
  if (!remoteBranch) return { ...none, repo, branch, remote };
  const ref = `refs/remotes/${remote}/${remoteBranch}`;
  const has = await git(repo, ["rev-parse", "--verify", "--quiet", ref]);
  // (when it was last fetched: the remote-tracking ref's own log, else FETCH_HEAD's age)
  let fetchedAt: string | null = null;
  const gitDir = await git(repo, ["rev-parse", "--absolute-git-dir"]);
  if (gitDir.ok) {
    for (const f of [path.join(gitDir.stdout.trim(), "logs", ref), path.join(gitDir.stdout.trim(), "FETCH_HEAD"), path.join(gitDir.stdout.trim(), ref)]) {
      const st = await fs.stat(f).catch(() => null);
      if (st) {
        fetchedAt = new Date(st.mtimeMs).toISOString();
        break;
      }
    }
  }
  if (!has.ok) return { ...none, repo, branch, remote, remoteBranch, fetchedAt };
  const [lost, ahead, subjects] = await Promise.all([
    git(repo, ["rev-list", "--count", `${src}..${ref}`]),
    git(repo, ["rev-list", "--count", `${ref}..${src}`]),
    git(repo, ["log", "--format=%h %s", "-n", "20", `${src}..${ref}`]),
  ]);
  return { kind: "git-force-push", repo, branch, remote, remoteBranch, tracking: lost.ok, lost: Number(lost.stdout.trim()) || 0, lostSubjects: lines(subjects.stdout).map((l) => l.slice(0, 100)), ahead: Number(ahead.stdout.trim()) || 0, fetchedAt, remoteTip: has.stdout.trim().slice(0, 7) || null };
}

const DOCKER_MS = 2500;
async function docker(program: string, args: string[]): Promise<string[] | null> {
  const r = await run(program.replace(/-compose$/, ""), args, { timeout: DOCKER_MS });
  return r.ok ? lines(r.stdout) : null;
}

/** The facts for one risky part. Never throws; null when nothing could be read. */
export async function riskFacts(r: Risk, cwd: string, home = os.homedir()): Promise<RiskFacts | null> {
  try {
    const dir = riskDir(cwd, r.dir, home);
    switch (r.kind) {
      case "git-force-push":
        return await forcePush(r, dir);
      case "git-reset-hard": {
        const repo = await repoRoot(dir);
        if (!repo) return null;
        const target = r.target && !/^HEAD$/i.test(r.target) ? r.target : null;
        const [status, head, count, subjects] = await Promise.all([
          git(repo, ["status", "--porcelain=v1", "-z"]),
          git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
          target ? git(repo, ["rev-list", "--count", `${target}..HEAD`]) : Promise.resolve(null),
          target ? git(repo, ["log", "--format=%h %s", "-n", "20", `${target}..HEAD`]) : Promise.resolve(null),
        ]);
        if (!status.ok) return null;
        const s = parseStatus(status.stdout);
        return { kind: r.kind, repo, branch: head.ok ? head.stdout.trim() : null, files: s.changed.slice(0, 50), count: s.changed.length, untracked: s.untracked, commits: count?.ok ? Number(count.stdout.trim()) || 0 : 0, commitSubjects: subjects?.ok ? lines(subjects.stdout).map((l) => l.slice(0, 100)) : [] };
      }
      case "git-discard": {
        const repo = await repoRoot(dir);
        if (!repo) return null;
        const paths = r.everything || r.paths.some((p) => p.dynamic) ? [] : r.paths.map((p) => p.value);
        // (a checkout of paths replaces what is in the working tree; with a source or -f, what is staged too)
        const status = await git(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=no", ...(paths.length ? ["--", ...paths] : [])]);
        if (!status.ok) return null;
        const all = status.stdout.split("\0").filter((l) => l.length > 3);
        const whole = !!r.source || (r.everything && !r.paths.length);
        const hit = all.filter((l) => whole || l[1] !== " ").map((l) => l.slice(3));
        return { kind: r.kind, repo, files: hit.slice(0, 50), count: hit.length };
      }
      case "git-clean": {
        const repo = await repoRoot(dir);
        if (!repo) return null;
        const flags = `-n${r.dirs ? "d" : ""}${r.ignored === "also" ? "x" : r.ignored === "only" ? "X" : ""}`;
        const dry = await git(dir, ["clean", flags, ...(r.paths.some((p) => p.dynamic) ? [] : ["--", ...r.paths.map((p) => p.value)])]);
        if (!dry.ok) return null;
        const would = lines(dry.stdout).filter((l) => l.startsWith("Would remove ")).map((l) => l.slice(13));
        return { kind: r.kind, repo, would: would.slice(0, 50), count: would.length };
      }
      case "rm-recursive":
      case "chmod-recursive":
        return { kind: r.kind, ...(await pathsFacts(r.paths, dir, home)) };
      case "docker-prune": {
        const [containers, images, volumes, networks] = await Promise.all([
          r.scope === "system" || r.scope === "container" ? docker(r.program, ["ps", "-a", "--filter", "status=exited", "--filter", "status=created", "--filter", "status=dead", "--format", "{{.Names}}"]) : Promise.resolve([]),
          r.scope === "system" || r.scope === "image" ? docker(r.program, ["images", "-q", ...(r.all ? [] : ["--filter", "dangling=true"])]) : Promise.resolve([]),
          r.volumes ? docker(r.program, ["volume", "ls", "-q", "--filter", "dangling=true"]) : Promise.resolve([]),
          r.scope === "system" || r.scope === "network" ? Promise.resolve([]) : Promise.resolve([]),
        ]);
        const available = containers !== null && images !== null && volumes !== null;
        return { kind: r.kind, available, containers: containers ?? [], images: images?.length ?? 0, volumes: volumes ?? [], networks: networks?.length ?? 0 };
      }
      case "docker-volume-rm": {
        const all = await docker(r.program, ["volume", "ls", "-q"]);
        const volumes = await Promise.all(r.names.slice(0, 8).map(async (name) => ({ name, exists: !!all?.includes(name), usedBy: all?.includes(name) ? ((await docker(r.program, ["ps", "-a", "--filter", `volume=${name}`, "--format", "{{.Names}}"])) ?? []) : [] })));
        return { kind: r.kind, available: all !== null, volumes };
      }
      case "compose-down-volumes": {
        const compose = r.program.endsWith("-compose") ? [] : ["compose"];
        const bin = r.program.endsWith("-compose") ? r.program : r.program;
        const [vols, cons] = await Promise.all([run(bin, [...compose, "config", "--volumes"], { cwd: dir, timeout: DOCKER_MS }), run(bin, [...compose, "ps", "-a", "--format", "{{.Name}}"], { cwd: dir, timeout: DOCKER_MS })]);
        return { kind: r.kind, available: vols.ok, volumes: vols.ok ? lines(vols.stdout) : [], containers: cons.ok ? lines(cons.stdout) : [] };
      }
      default:
        return { kind: r.kind };
    }
  } catch {
    return null;
  }
}

/** Every risky part's facts, together, with one deadline for the lot. */
export async function allRiskFacts(risks: Risk[], cwd: string, home = os.homedir(), ms = 4000): Promise<(RiskFacts | null)[]> {
  const late = new Promise<null>((r) => setTimeout(() => r(null), ms).unref?.());
  return Promise.all(risks.map((r) => Promise.race([riskFacts(r, cwd, home), late])));
}
