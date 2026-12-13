/**
 * Reading a repo's history for the drawing: the commits around where you are, the names on them,
 * what origin had at the last fetch, and how much is uncommitted. Read-only: every git call runs
 * with GIT_OPTIONAL_LOCKS=0, nothing is fetched, and only names, counts and commit subjects are
 * read (never a file's contents).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { EMPTY_WORK, type Graph, type GraphCommit, type GraphRef, type GraphWork } from "../gitgraph.ts";
import { assertRepo } from "./allowlist.ts";
import { currentBranch, git, gitDir, headSha, operationInProgress, upstreamOf } from "./git.ts";

const SHA_RE = /^[0-9a-f]{7,64}$/;
const ro = { readonly: true, timeout: 8_000 } as const;
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** How many commits a drawing reads, at most. */
export const GRAPH_MAX = 40;

/** `git status --porcelain=v1 -z` → staged, unstaged and untracked counts, and the first few names. */
export function workOf(z: string): GraphWork {
  const parts = z.split("\0");
  let staged = 0, unstaged = 0, untracked = 0, changed = 0;
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4) continue;
    const x = p[0]!, y = p[1]!;
    if (x === "R" || x === "C") i++;
    if (x === "?" && y === "?") untracked++;
    else if (x === "!") continue;
    else {
      if (x !== " ") staged++;
      if (y !== " ") unstaged++;
      changed++;
    }
    if (files.length < 6) files.push(p.slice(3));
  }
  return { staged, unstaged, untracked, changed, files };
}

/** `for-each-ref` lines (object, peeled object, full name, upstream; git turns %1f into \x1f) → the names wat draws. Symbolic `origin/HEAD` is left out. */
export function refsOf(out: string): GraphRef[] {
  const refs: GraphRef[] = [];
  for (const l of out.split("\n")) {
    const [obj, peeled, full, upstream] = l.split("\x1f");
    if (!full || !obj) continue;
    const sha = peeled && SHA_RE.test(peeled) ? peeled : obj;
    if (!SHA_RE.test(sha)) continue;
    if (full.startsWith("refs/heads/")) refs.push({ name: full.slice(11), kind: "branch", sha, ...(upstream ? { upstream } : {}) });
    else if (full.startsWith("refs/remotes/")) {
      if (!full.endsWith("/HEAD")) refs.push({ name: full.slice(13), kind: "remote", sha });
    } else if (full.startsWith("refs/tags/")) refs.push({ name: full.slice(10), kind: "tag", sha });
    else if (full.startsWith("refs/wat/backup/")) {
      // made at the unix time in its name (the commit's own date says nothing about the backup)
      const ts = Number(full.slice(16).split("-")[0]);
      refs.push({ name: "wat backup", kind: "backup", sha, ...(ts > 0 ? { at: new Date(ts * 1000).toISOString() } : {}) });
    }
  }
  return refs;
}

/** `git log --format=… --shortstat` records → commits. */
export function commitsOf(out: string, me: string): GraphCommit[] {
  const commits: GraphCommit[] = [];
  for (const rec of out.split("\x1e")) {
    if (!rec.trim()) continue;
    const [head, ...rest] = rec.split("\n");
    const [sha, short, parents, author, email, at, subject] = head!.split("\x1f");
    if (!sha || !SHA_RE.test(sha)) continue;
    const stat = rest.join(" ").match(/(\d+) files? changed/);
    commits.push({
      sha,
      short: short || sha.slice(0, 7),
      subject: cut(subject ?? "", 120),
      author: cut(author ?? "", 60),
      at: at ?? "",
      parents: (parents ?? "").split(" ").filter((p) => SHA_RE.test(p)),
      onRemote: false,
      // (with no user.email set, nobody's commits are called someone else's)
      mine: !me || (email ?? "").toLowerCase() === me,
      files: stat ? Number(stat[1]) : 0,
    });
  }
  return commits;
}

/**
 * The drawing's history for `repo` (already checked to be a repo): at most `n` commits, newest
 * first, reached from HEAD, its upstream, the default branch on both sides, the branches
 * committed to most recently and wat's two newest backup refs.
 */
export async function readGraph(repo: string, n = 14): Promise<Graph> {
  const max = Math.max(2, Math.min(GRAPH_MAX, Math.floor(n)));
  const [branch, upstream, head, emailR, statusR, refsR, operation, dir] = await Promise.all([
    currentBranch(repo),
    upstreamOf(repo),
    headSha(repo),
    git(repo, ["config", "--get", "user.email"], ro),
    git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"], ro),
    git(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(objectname)%1f%(*objectname)%1f%(refname)%1f%(upstream:short)", "refs/heads", "refs/remotes", "refs/tags", "refs/wat/backup"], ro),
    operationInProgress(repo),
    gitDir(repo),
  ]);
  const me = emailR.ok ? emailR.stdout.trim().toLowerCase() : "";
  const allRefs = refsR.ok ? refsOf(refsR.stdout) : [];
  const work = statusR.ok ? workOf(statusR.stdout) : EMPTY_WORK;
  const base: Graph = { repo, repoName: path.basename(repo), branch, head, upstream, ahead: 0, behind: 0, commits: [], refs: [], more: false, work, stashes: 0, operation: operation ?? "", fetchedAt: "" };
  if (!head) return base;

  // where the drawing starts from
  const def = await git(repo, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], ro);
  const defRemote = def.ok ? def.stdout.trim() : "";
  const defLocal = defRemote.replace(/^[^/]+\//, "");
  const branches = allRefs.filter((r) => r.kind === "branch");
  const recent = branches.filter((r) => r.name !== branch).slice(0, 4);
  const backups = allRefs.filter((r) => r.kind === "backup").sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, 2);
  const tips = [...new Set(["HEAD", upstream && `refs/remotes/${upstream}`, defRemote && `refs/remotes/${defRemote}`, defLocal && branches.some((b) => b.name === defLocal) ? `refs/heads/${defLocal}` : "", ...recent.map((r) => `refs/heads/${r.name}`), ...backups.map((r) => r.sha)].filter(Boolean))] as string[];

  const [logR, localR, abR, stashR, fetchedAt] = await Promise.all([
    git(repo, ["log", "--topo-order", "-n", String(max), "--shortstat", "--format=%x1e%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s", ...tips, "--"], ro),
    allRefs.some((r) => r.kind === "remote") ? git(repo, ["rev-list", "-n", "2000", ...tips, "--not", "--remotes", "--"], ro) : Promise.resolve(null),
    upstream ? git(repo, ["rev-list", "--left-right", "--count", `HEAD...${upstream}`, "--"], ro) : Promise.resolve(null),
    git(repo, ["rev-list", "--walk-reflogs", "--count", "refs/stash", "--"], ro),
    lastFetch(dir, upstream),
  ]);
  if (!logR.ok) throw new Error(`git log failed: ${(logR.stderr || logR.stdout).trim().split("\n")[0]}`);
  const commits = commitsOf(logR.stdout, me);
  const inWindow = new Set(commits.map((c) => c.sha));
  // origin has a commit when a remote-tracking branch reaches it (none: this clone has no remote)
  const localOnly = localR?.ok ? new Set(lines(localR.stdout)) : null;
  for (const c of commits) c.onRemote = localOnly ? !localOnly.has(c.sha) : false;
  const [ahead, behind] = abR?.ok ? abR.stdout.trim().split(/\s+/).map(Number) : [0, 0];
  // the names on commits the drawing has (the newest backups only: older ones are clutter)
  const refs = allRefs.filter((r) => inWindow.has(r.sha) && (r.kind !== "backup" || backups.includes(r)));
  return {
    ...base,
    ahead: ahead || 0,
    behind: behind || 0,
    commits,
    refs,
    more: commits.some((c) => c.parents.some((p) => !inWindow.has(p))),
    stashes: stashR.ok ? Number(stashR.stdout.trim()) || 0 : 0,
    fetchedAt,
  };
}

/** When this clone last fetched: the upstream's own log, else FETCH_HEAD. "" when it never has. */
async function lastFetch(dir: string, upstream: string): Promise<string> {
  for (const f of [upstream ? path.join(dir, "logs", "refs", "remotes", upstream) : "", path.join(dir, "FETCH_HEAD")].filter(Boolean)) {
    const st = await fs.stat(f).catch(() => null);
    if (st) return new Date(st.mtimeMs).toISOString();
  }
  return "";
}

/** The git_graph tool: a repo inside the code roots. */
export async function gitGraph(args: { repo: string; n?: number }, home?: string): Promise<Graph> {
  const repo = await assertRepo(args.repo, home);
  return readGraph(repo, args.n ?? 14);
}
