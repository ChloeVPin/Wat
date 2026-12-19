/**
 * Git tools. Every command is `git -C <repo> ...` through execFile with an argument
 * array; shas and branch names are validated and paths always come after `--`.
 * `--hard` appears exactly once in this package: in gitDiscardLast, after a backup ref.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { looksSecretFile } from "../redact.ts";
import type { Branch, Commit, ToolOutput } from "../specs.ts";
import { assertRepo, getRoots, isInside } from "./allowlist.ts";
import { mapLimit, run, type RunResult } from "./exec.ts";
import { quietGit } from "./git-quiet.ts";
import { withInverse } from "./inverse.ts";

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const SHA_RE = /^[0-9a-f]{7,40}$/;
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", GIT_EDITOR: "true" };

/** Every git call: with the repo's own programs kept from running (git-quiet.ts). */
export async function git(repo: string, args: string[], opts: { timeout?: number; readonly?: boolean } = {}): Promise<RunResult> {
  return run("git", ["-C", repo, ...(await quietGit(repo)), "-c", "core.quotepath=off", "-c", "color.ui=false", ...args], {
    timeout: opts.timeout ?? 15_000,
    env: opts.readonly ? { ...GIT_ENV, GIT_OPTIONAL_LOCKS: "0" } : GIT_ENV,
  });
}
const out = (r: RunResult) => r.stdout.trim();
const errText = (r: RunResult) => (r.stderr.trim() || r.stdout.trim() || "git failed").split("\n").slice(0, 3).join(" ");
const daysSince = (iso: string) => (iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)) : 0);

export async function headSha(repo: string): Promise<string> {
  const r = await git(repo, ["rev-parse", "--verify", "-q", "HEAD^{commit}"], { readonly: true });
  return r.ok ? out(r) : "";
}

export async function currentBranch(repo: string): Promise<string> {
  const r = await git(repo, ["symbolic-ref", "--short", "-q", "HEAD"], { readonly: true });
  return r.ok ? out(r) : ""; // "" = detached HEAD
}

export async function upstreamOf(repo: string): Promise<string> {
  const r = await git(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { readonly: true });
  return r.ok ? out(r) : "";
}

/** The tree the index holds right now (`git write-tree`), or "" when it can't be written (a conflict). */
export async function indexTree(repo: string): Promise<string> {
  const r = await git(repo, ["write-tree"], { readonly: true });
  return r.ok && /^[0-9a-f]{40,64}$/.test(out(r)) ? out(r) : "";
}

/** True when nothing is staged, modified or (optionally) untracked. */
export async function isClean(repo: string, includeUntracked = false): Promise<boolean> {
  const r = await git(repo, ["status", "--porcelain", includeUntracked ? "--untracked-files=normal" : "--untracked-files=no"], { readonly: true });
  return r.ok && out(r) === "";
}

export async function gitDir(repo: string): Promise<string> {
  const r = await git(repo, ["rev-parse", "--absolute-git-dir"], { readonly: true });
  return r.ok ? out(r) : path.join(repo, ".git");
}

/** A merge, rebase, cherry-pick, revert or bisect is in progress. */
export async function operationInProgress(repo: string): Promise<string | null> {
  const dir = await gitDir(repo);
  const marks: Array<[string, string]> = [
    ["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"],
    ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["BISECT_LOG", "bisect"],
  ];
  for (const [f, name] of marks) if (existsSync(path.join(dir, f))) return name;
  return null;
}

/** Create `refs/wat/backup/<unix-ts>` pointing at `sha`. Never overwrites an existing ref. */
export async function createBackupRef(repo: string, sha: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 50; i++) {
    const ref = `refs/wat/backup/${ts}${i ? `-${i}` : ""}`;
    const exists = await git(repo, ["rev-parse", "--verify", "-q", ref], { readonly: true });
    if (exists.ok) continue;
    // the all-zero old value makes update-ref fail instead of overwrite if we lose a race
    const r = await git(repo, ["update-ref", "-m", "wat backup", ref, sha, "0".repeat(40)]);
    if (r.ok) return ref;
  }
  throw new Error("could not create a backup ref");
}

// ───────────────────────── queries ─────────────────────────

const STATUS_MAP: Record<string, "A" | "M" | "D" | "R"> = { A: "A", C: "A", M: "M", T: "M", U: "M", D: "D", R: "R" };

export async function gitLog(args: { repo: string; n: number }, home?: string): Promise<ToolOutput<"git_log">> {
  const repo = await assertRepo(args.repo, home);
  const n = Math.max(1, Math.min(30, Math.floor(args.n ?? 5)));
  const [branch, upstream] = await Promise.all([currentBranch(repo), upstreamOf(repo)]);
  const base = { repo, repoName: path.basename(repo), branch: branch || "HEAD", upstream };
  if (!(await headSha(repo))) return { ...base, commits: [] };

  const log = await git(repo, ["log", "-n", String(n), "--name-status", "--format=%x1e%H%x1f%h%x1f%s%x1f%an%x1f%aI"], { readonly: true });
  if (!log.ok) throw new Error("git log failed: " + errText(log));

  let unpushed: Set<string> | null = null; // null → no upstream → nothing is pushed
  if (upstream) {
    const r = await git(repo, ["rev-list", "-n", "500", `${upstream}..HEAD`], { readonly: true });
    unpushed = new Set(r.ok ? r.stdout.split("\n").filter(Boolean) : []);
    if (!r.ok) unpushed = null;
  }

  const commits: Commit[] = [];
  for (const rec of log.stdout.split("\x1e")) {
    if (!rec.trim()) continue;
    const [head, ...rest] = rec.split("\n");
    const [sha, short, subject, author, at] = head!.split("\x1f");
    if (!sha || !SHA_RE.test(sha)) continue;
    const files: Commit["files"] = [];
    for (const line of rest) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const status = STATUS_MAP[parts[0]![0] ?? ""];
      const p = parts[parts.length - 1];
      if (!status || !p || parts.length < 2) continue;
      files.push({ path: p, status, secret: looksSecretFile(p) && status !== "D" });
    }
    commits.push({
      sha, short: short ?? sha.slice(0, 7), subject: subject ?? "", author: author ?? "", at: at ?? "",
      pushed: unpushed ? !unpushed.has(sha) : false,
      files,
      hasSecrets: files.some((f) => f.secret),
    });
  }
  return { ...base, commits };
}

export async function gitStatus(args: { repo: string }, home?: string): Promise<ToolOutput<"git_status">> {
  const repo = await assertRepo(args.repo, home);
  const r = await git(repo, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"], { readonly: true });
  if (!r.ok) throw new Error("git status failed: " + errText(r));
  let branch = "", upstream = "", ahead = 0, behind = 0;
  const staged: string[] = [], unstaged: string[] = [], untracked: string[] = [];
  const rest = (line: string, fields: number) => line.split(" ").slice(fields).join(" ");
  for (const line of r.stdout.split("\n")) {
    if (!line) continue;
    if (line.startsWith("# branch.head ")) branch = line.slice(14);
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
    } else if (line[0] === "1" || line[0] === "2") {
      const xy = line.slice(2, 4);
      const p = line[0] === "1" ? rest(line, 8) : rest(line, 9).split("\t")[0]!;
      if (xy[0] !== ".") staged.push(p);
      if (xy[1] !== ".") unstaged.push(p);
    } else if (line[0] === "u") unstaged.push(rest(line, 10));
    else if (line[0] === "?") untracked.push(line.slice(2));
  }
  if (branch === "(detached)") branch = "HEAD";
  return { repo, branch, upstream, ahead, behind, staged, unstaged, untracked, clean: !staged.length && !unstaged.length && !untracked.length };
}

export async function defaultBranch(repo: string): Promise<string> {
  const r = await git(repo, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], { readonly: true });
  if (r.ok && out(r).startsWith("origin/")) {
    const name = out(r).slice("origin/".length);
    if ((await git(repo, ["show-ref", "--verify", "-q", `refs/heads/${name}`], { readonly: true })).ok) return name;
  }
  for (const name of ["main", "master", "trunk", "develop"]) {
    if ((await git(repo, ["show-ref", "--verify", "-q", `refs/heads/${name}`], { readonly: true })).ok) return name;
  }
  return "";
}

/** Where a remote URL lives: `git@github.com:sam/api.git` and `https://github.com/sam/api` → github.com. Never the user or a token. */
export function remoteHost(url: string): string {
  const u = url.trim();
  const scp = /^(?:[^@/\s]+@)?([A-Za-z0-9.-]+):(?!\/\/)/.exec(u);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return scp[1]!.toLowerCase();
  try {
    const host = new URL(u).hostname.toLowerCase();
    return host && !host.includes("/") ? host : "";
  } catch {
    return "";
  }
}

/** Branches on origin whose every commit is in the default branch (as this repo or origin has it): `git branch -r --merged`. */
export async function remoteMergedSet(repo: string, def: string): Promise<Set<string>> {
  const set = new Set<string>();
  if (!def) return set;
  const bases = [def];
  if ((await git(repo, ["rev-parse", "--verify", "-q", `refs/remotes/origin/${def}`], { readonly: true })).ok) bases.push(`origin/${def}`);
  for (const base of bases) {
    const r = await git(repo, ["branch", "-r", "--merged", base, "--format=%(refname:short)"], { readonly: true });
    if (!r.ok) continue;
    for (const line of r.stdout.split("\n")) {
      const name = line.trim();
      if (name.startsWith("origin/") && name !== "origin/HEAD") set.add(name.slice("origin/".length));
    }
  }
  return set;
}

async function branchesOf(repo: string): Promise<Branch[]> {
  const def = await defaultBranch(repo);
  const [refs, merged, remotes, remoteMerged, origin] = await Promise.all([
    git(repo, ["for-each-ref", "refs/heads", "--format=%(refname:short)%1f%(committerdate:iso-strict)%1f%(upstream:short)%1f%(HEAD)"], { readonly: true }),
    def ? git(repo, ["branch", "--merged", def, "--format=%(refname:short)"], { readonly: true }) : Promise.resolve(null),
    git(repo, ["for-each-ref", "refs/remotes", "--format=%(refname:short)"], { readonly: true }),
    remoteMergedSet(repo, def),
    git(repo, ["remote", "get-url", "origin"], { readonly: true }),
  ]);
  if (!refs.ok) return [];
  const originHost = origin.ok ? remoteHost(out(origin)) : "";
  const mergedSet = new Set(merged?.ok ? merged.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : []);
  const remoteSet = new Set(remotes.ok ? remotes.stdout.split("\n").map((s) => s.trim().replace(/^[^/]+\//, "")).filter(Boolean) : []);
  const list: Branch[] = [];
  for (const line of refs.stdout.split("\n")) {
    if (!line.trim()) continue;
    const [name, at, up, head] = line.split("\x1f");
    if (!name) continue;
    list.push({
      repo, repoName: path.basename(repo), name,
      merged: mergedSet.has(name),
      current: head === "*",
      isDefault: name === def,
      hasRemote: !!up || remoteSet.has(name),
      remoteMerged: name !== def && remoteMerged.has(name),
      originHost,
      lastCommitAt: at ?? "",
      staleDays: daysSince(at ?? ""),
    });
  }
  return list;
}

export async function gitBranches(args: { repos?: string[]; mergedOnly?: boolean }, home?: string): Promise<ToolOutput<"git_branches">> {
  const repos = args.repos?.length
    ? await Promise.all(args.repos.map((r) => assertRepo(r, home)))
    : (await findRepos(getRoots(home))).slice(0, 200);
  let branches = (await mapLimit(repos, 6, branchesOf)).flat();
  if (args.mergedOnly) branches = branches.filter((b) => b.merged && !b.isDefault);
  return { branches };
}

const SKIP_DIRS = new Set(["node_modules", "vendor", "target", "dist", "build", "Pods"]);

/** Git work trees under `roots`, at most `maxDepth` levels down. Does not look inside a repo for more repos. */
export async function findRepos(roots: string[], maxDepth = 4): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (existsSync(path.join(dir, ".git"))) { found.push(dir); return; }
    if (depth >= maxDepth) return;
    let entries: import("node:fs").Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    const subs = entries.filter((e) => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name));
    await mapLimit(subs, 8, (e) => walk(path.join(dir, e.name), depth + 1));
  };
  await mapLimit(roots, 4, (r) => walk(r, 0));
  return [...new Set(found)].sort();
}

/** Limit caller-supplied roots to directories inside (or equal to) the configured ones. */
export async function resolveRoots(requested: string[] | undefined, home?: string): Promise<string[]> {
  const roots = getRoots(home);
  if (!requested?.length) return roots;
  const okRoots: string[] = [];
  for (const r of requested) {
    if (!path.isAbsolute(r)) continue;
    const rp = await fs.realpath(r).catch(() => "");
    if (rp && roots.some((root) => root === rp || isInside(rp, root))) okRoots.push(rp);
  }
  return [...new Set(okRoots)];
}

export async function reposScan(args: { roots?: string[] }, home?: string): Promise<ToolOutput<"repos_scan">> {
  const paths = await findRepos(await resolveRoots(args.roots, home));
  const repos = await mapLimit(paths, 6, async (p) => {
    const [branch, status, last] = await Promise.all([
      currentBranch(p),
      git(p, ["status", "--porcelain", "--untracked-files=normal"], { readonly: true }),
      git(p, ["log", "-1", "--format=%cI"], { readonly: true }),
    ]);
    return { path: p, name: path.basename(p), branch: branch || "HEAD", dirty: status.ok && out(status) !== "", lastCommitAt: last.ok ? out(last) : "" };
  });
  return { repos };
}

async function resolveSince(since: string): Promise<string> {
  const s = since.trim();
  // A bare date is that day from local midnight (Date.parse would read it as midnight UTC, the day
  // before for anyone west of Greenwich).
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toISOString();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  // let git interpret "yesterday", "last friday", "2 weeks ago"
  const r = await run("git", ["rev-parse", `--since=${s}`], { timeout: 5_000 });
  const m = /--max-age=(\d+)/.exec(r.stdout);
  if (m) return new Date(Number(m[1]) * 1000).toISOString();
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t).toISOString();
  throw new Error(`could not understand the date "${since}"`);
}

export async function commitsSince(args: { since: string; author?: string }, home?: string): Promise<ToolOutput<"commits_since">> {
  const since = await resolveSince(args.since);
  const paths = await findRepos(getRoots(home));
  const perRepo = await mapLimit(paths, 6, async (repo) => {
    let author = args.author?.trim() ?? "";
    if (!author) author = out(await git(repo, ["config", "user.email"], { readonly: true }));
    if (!author) return null;
    const r = await git(repo, [
      "log", "--branches", "--no-merges", `--since=${since}`, `--author=${author}`, "--fixed-strings", "--shortstat",
      "--format=%x1e%H%x1f%h%x1f%s%x1f%aI",
    ], { readonly: true, timeout: 20_000 });
    if (!r.ok) return null;
    const commits: ToolOutput<"commits_since">["repos"][number]["commits"] = [];
    for (const rec of r.stdout.split("\x1e")) {
      if (!rec.trim()) continue;
      const [head, ...rest] = rec.split("\n");
      const [sha, short, subject, at] = head!.split("\x1f");
      if (!sha || !SHA_RE.test(sha)) continue;
      const stat = rest.join(" ");
      const num = (re: RegExp) => Number(re.exec(stat)?.[1] ?? 0);
      commits.push({
        sha, short: short ?? "", subject: subject ?? "", at: at ?? "",
        filesChanged: num(/(\d+) files? changed/), insertions: num(/(\d+) insertions?\(\+\)/), deletions: num(/(\d+) deletions?\(-\)/),
      });
    }
    if (!commits.length) return null;
    // Commits not on the default branch yet, and the branch each is on (the first that reaches it).
    const def = await defaultBranch(repo);
    if (def) {
      const u = await git(repo, [
        "log", "--branches", "--source", "--not", `refs/heads/${def}`, "--no-merges", `--since=${since}`, `--author=${author}`, "--fixed-strings",
        "--format=%H%x1f%S",
      ], { readonly: true, timeout: 20_000 });
      const on = new Map<string, string>();
      for (const line of u.ok ? u.stdout.split("\n") : []) {
        const [sha, ref] = line.split("\x1f");
        if (sha && ref) on.set(sha, ref.replace(/^refs\/heads\//, ""));
      }
      for (const c of commits) if (on.has(c.sha)) c.branch = on.get(c.sha);
    }
    return { repo, repoName: path.basename(repo), commits };
  });
  const repos = perRepo.filter((r): r is NonNullable<typeof r> => r !== null);
  return { since, total: repos.reduce((n, r) => n + r.commits.length, 0), repos };
}

// ───────────────────────── mutations ─────────────────────────

export async function gitUndoCommit(
  args: { repo: string; mode: "soft" | "mixed" | "amend-message"; message?: string },
  home?: string,
): Promise<ToolOutput<"git_undo_commit">> {
  const repo = await assertRepo(args.repo, home);
  const { mode } = args;
  const no = (message: string, sha = "") => ({ ok: false, mode, sha, message });
  const old = await headSha(repo);
  if (!old) return no("This repo has no commits yet.");
  const busy = await operationInProgress(repo);
  if (busy) return no(`A ${busy} is in progress; finish or abort it first.`, old);

  if (mode === "amend-message") {
    const message = args.message?.trim();
    if (!message) return no("A new commit message is required.", old);
    const backup = await createBackupRef(repo, old);
    // --only with no paths: rewrite the message without sweeping staged changes into the commit
    const r = await git(repo, ["commit", "--amend", "--only", "-m", message]);
    if (!r.ok) return no("Could not rewrite the message: " + errText(r), old);
    const sha = await headSha(repo);
    return withInverse({ ok: true, mode, sha, message: "Commit message rewritten." }, { kind: "git-ref", repo, ref: backup, mode: "soft", expectHead: sha, expectIndex: await indexTree(repo) });
  }

  const backup = await createBackupRef(repo, old);
  const hasParent = (await git(repo, ["rev-parse", "--verify", "-q", "HEAD~1^{commit}"], { readonly: true })).ok;
  let r: RunResult;
  if (hasParent) {
    r = await git(repo, ["reset", "-q", mode === "soft" ? "--soft" : "--mixed", "HEAD~1"]);
  } else {
    // Root commit: there is no HEAD~1 to reset to. Deleting the branch ref leaves the index
    // (and files) untouched, which is exactly "soft"; for "mixed" the index is emptied too.
    r = await git(repo, ["update-ref", "-d", "HEAD", old]);
    if (r.ok && mode === "mixed") r = await git(repo, ["rm", "-r", "-q", "--cached", "--", "."]);
  }
  if (!r.ok) return no("Could not undo the commit: " + errText(r), old);
  const sha = await headSha(repo);
  return withInverse(
    { ok: true, mode, sha, message: mode === "soft" ? "Commit undone. Your changes are still staged." : "Commit undone. Your changes are in the working tree, unstaged." },
    { kind: "git-ref", repo, ref: backup, mode, expectHead: sha, expectIndex: await indexTree(repo) },
  );
}

export async function gitDiscardLast(args: { repo: string }, home?: string): Promise<ToolOutput<"git_discard_last">> {
  const repo = await assertRepo(args.repo, home);
  const no = (message: string, sha = "") => ({ ok: false, backupRef: "", sha, message });
  const old = await headSha(repo);
  if (!old) return no("This repo has no commits yet.");
  const busy = await operationInProgress(repo);
  if (busy) return no(`A ${busy} is in progress; finish or abort it first.`, old);
  if (!(await git(repo, ["rev-parse", "--verify", "-q", "HEAD~1^{commit}"], { readonly: true })).ok) {
    return no("This is the first commit of the repo; there is nothing to go back to.", old);
  }
  // Uncommitted changes to tracked files would be destroyed and are not covered by the backup ref.
  if (!(await isClean(repo))) return no("You have uncommitted changes. Commit or stash them first; discarding would lose them.", old);

  // Files the last commit deleted come back on a hard reset and would overwrite an untracked
  // or ignored file that has since been created at the same path.
  const resurrected = await git(repo, ["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", "HEAD~1", "HEAD"], { readonly: true });
  if (!resurrected.ok) return no("Could not inspect the last commit; nothing was changed.", old);
  for (const rel of resurrected.stdout.split("\0").filter(Boolean)) {
    if (await fs.lstat(path.join(repo, rel)).then(() => true, () => false)) {
      return no(`${rel} exists on disk but is not tracked; discarding would overwrite it. Move it away first.`, old);
    }
  }

  const backupRef = await createBackupRef(repo, old);
  const check = await git(repo, ["rev-parse", "--verify", "-q", `${backupRef}^{commit}`], { readonly: true });
  if (!check.ok || out(check) !== old) return no("Could not create the backup ref; nothing was changed.", old);

  // The one and only hard reset in wat. The dropped commit stays reachable from backupRef.
  const r = await git(repo, ["reset", "-q", "--hard", "HEAD~1"]);
  if (!r.ok) return { ok: false, backupRef, sha: old, message: "Could not drop the commit: " + errText(r) };
  const sha = await headSha(repo);
  return withInverse(
    { ok: true, backupRef, sha, message: `Dropped ${old.slice(0, 7)}. A backup is kept at ${backupRef}.` },
    { kind: "git-ref", repo, ref: backupRef, mode: "ff", expectHead: sha, expectIndex: await indexTree(repo) },
  );
}

export async function gitRevert(args: { repo: string; sha: string }, home?: string): Promise<ToolOutput<"git_revert">> {
  const repo = await assertRepo(args.repo, home);
  const no = (message: string) => ({ ok: false, newSha: "", message });
  if (!SHA_RE.test(args.sha)) return no("Not a valid commit id.");
  const busy = await operationInProgress(repo);
  if (busy) return no(`A ${busy} is in progress; finish or abort it first.`);
  if (!(await git(repo, ["cat-file", "-e", `${args.sha}^{commit}`], { readonly: true })).ok) return no(`Commit ${args.sha.slice(0, 7)} was not found in this repo.`);
  if (!(await isClean(repo))) return no("You have uncommitted changes. Commit or stash them before reverting.");
  const r = await git(repo, ["revert", "--no-edit", args.sha], { timeout: 30_000 });
  if (!r.ok) {
    // leave the repo as we found it rather than mid-revert with conflict markers
    if ((await operationInProgress(repo)) === "revert") await git(repo, ["revert", "--abort"]);
    return no("Could not revert cleanly (conflicts?). Nothing was changed. " + errText(r));
  }
  const newSha = await headSha(repo);
  return withInverse(
    { ok: true, newSha, message: `Created ${newSha.slice(0, 7)}, which reverses ${args.sha.slice(0, 7)}.` },
    { tool: "git_discard_last", args: { repo }, expectHead: newSha },
  );
}

/** Repo-relative, normalized path that stays inside the repo (lexically and through symlinked parents). */
async function repoRelative(repo: string, p: string): Promise<string | null> {
  if (!p || p.includes("\0")) return null;
  const abs = path.resolve(repo, p);
  if (!isInside(abs, repo)) return null;
  const rel = path.relative(repo, abs);
  if (rel.split(path.sep).includes(".git")) return null;
  const parentReal = await fs.realpath(path.dirname(abs)).catch(() => path.dirname(abs));
  if (parentReal !== repo && !isInside(parentReal, repo)) return null;
  return rel.split(path.sep).join("/");
}

export async function gitUntrack(args: { repo: string; path: string }, home?: string): Promise<ToolOutput<"git_untrack">> {
  const repo = await assertRepo(args.repo, home);
  const rel = await repoRelative(repo, args.path);
  if (!rel) return { ok: false, message: "The path must be inside the repo." };
  const tracked = await git(repo, ["ls-files", "--error-unmatch", "--", `:(literal)${rel}`], { readonly: true });
  if (!tracked.ok) return { ok: false, message: `${rel} is not tracked.` };
  // Its index entry as it is now ("100644 <blob> 0\t.env"): what undo puts back.
  const entry = /^(\d{6}) ([0-9a-f]{40,64}) 0\t/.exec(out(await git(repo, ["ls-files", "-s", "--", `:(literal)${rel}`], { readonly: true })));
  const r = await git(repo, ["rm", "--cached", "-q", "--", `:(literal)${rel}`]);
  if (!r.ok) return { ok: false, message: "Could not untrack: " + errText(r) };
  return withInverse(
    { ok: true, message: `${rel} is no longer tracked. The file is still on disk; commit to make it stick.` },
    entry
      ? { kind: "git-index", repo, path: rel, mode: entry[1]!, blob: entry[2]! }
      : { kind: "guidance", message: `To track ${rel} again, run this in ${path.basename(repo)}:`, commands: [`git add -- ${rel}`] },
  );
}

const tildeOf = (p: string, home?: string) => {
  const h = home ?? os.homedir();
  return h && (p === h || p.startsWith(h + path.sep)) ? "~" + p.slice(h.length) : p;
};
export type Back = { ok: true; message: string } | { ok: false; message: string; commands?: string[] };

/**
 * Undo of git_untrack: the index entry back exactly as it was, only while the path is still
 * untracked and its blob is still in the repo. `dry`: check only.
 */
export async function retrack(inv: { repo: string; path: string; mode: string; blob: string }, home?: string, dry = false): Promise<Back> {
  const repo = await assertRepo(inv.repo, home);
  const rel = await repoRelative(repo, inv.path);
  const by = (why: string): Back => ({ ok: false, message: `${why} To track it again by hand:`, commands: [`git add -- ${inv.path}`] });
  if (!rel || rel !== inv.path || !/^\d{6}$/.test(inv.mode) || !/^[0-9a-f]{40,64}$/.test(inv.blob)) return { ok: false, message: "The record of what was tracked is broken." };
  if (out(await git(repo, ["ls-files", "--", `:(literal)${rel}`], { readonly: true }))) return { ok: false, message: `git tracks ${rel} again already.` };
  if (!(await git(repo, ["cat-file", "-e", `${inv.blob}^{blob}`], { readonly: true })).ok) return by(`The version of ${rel} git had is gone.`);
  if (await operationInProgress(repo)) return by("A merge or rebase is in progress, so wat left it.");
  if (dry) return { ok: true, message: "" };
  const r = await git(repo, ["update-index", "--add", "--cacheinfo", `${inv.mode},${inv.blob},${rel}`]);
  if (!r.ok) return by(`git refused: ${errText(r)}.`);
  return { ok: true, message: `git tracks ${rel} again.` };
}

/**
 * Undo of gitignore_add: the line it appended taken out, only while .gitignore is exactly as wat
 * left it. A .gitignore wat created goes again (emptied instead if it has been added to git since).
 */
export async function unignoreLine(inv: { repo: string; file: string; line: string; before: number; after: string }, home?: string, dry = false): Promise<Back> {
  const repo = await assertRepo(inv.repo, home);
  const file = path.join(repo, ".gitignore");
  const name = tildeOf(file, home);
  const by = (why: string): Back => ({ ok: false, message: `${why} To undo it by hand, delete the line ${inv.line} from ${name}.` });
  if (inv.file !== file || typeof inv.line !== "string" || !Number.isInteger(inv.before) || inv.before < -1 || !/^[0-9a-f]{64}$/.test(inv.after)) return { ok: false, message: "The record of the line wat added is broken." };
  const st = await fs.lstat(file).catch(() => null);
  if (!st) return { ok: false, message: `${name} is gone, and the line with it.` };
  if (!st.isFile()) return by(".gitignore isn't a plain file any more, so wat left it.");
  const now = await fs.readFile(file);
  if (createHash("sha256").update(now).digest("hex") !== inv.after || inv.before >= now.length) return by("You've changed .gitignore since, so wat left it.");
  if (dry) return { ok: true, message: "" };
  if (inv.before === -1) {
    const tracked = (await git(repo, ["ls-files", "--error-unmatch", "--", ".gitignore"], { readonly: true })).ok;
    if (tracked) await fs.writeFile(file, "");
    else await fs.unlink(file);
  } else {
    await fs.truncate(file, inv.before);
  }
  return { ok: true, message: `Removed ${inv.line} from .gitignore.` };
}

export async function gitignoreAdd(args: { repo: string; pattern: string }, home?: string): Promise<ToolOutput<"gitignore_add">> {
  const repo = await assertRepo(args.repo, home);
  const pattern = args.pattern.trim();
  if (!pattern || /[\r\n\0]/.test(pattern) || pattern.length > 300) return { ok: false, added: false, message: "Not a valid ignore pattern." };
  const file = path.join(repo, ".gitignore");
  const st = await fs.lstat(file).catch(() => null);
  if (st && !st.isFile()) return { ok: false, added: false, message: ".gitignore is not a regular file." };
  const current = st ? await fs.readFile(file, "utf8") : "";
  const norm = (s: string) => s.trim().replace(/^\//, "").replace(/\/$/, "");
  if (current.split(/\r?\n/).some((l) => l.trim() === pattern || (norm(l) !== "" && !l.trim().startsWith("#") && norm(l) === norm(pattern)))) {
    return { ok: true, added: false, message: `${pattern} is already ignored.` };
  }
  const prefix = current === "" || current.endsWith("\n") ? "" : "\n";
  const before = st ? (await fs.stat(file)).size : -1;
  await fs.appendFile(file, `${prefix}${pattern}\n`);
  const after = createHash("sha256").update(await fs.readFile(file)).digest("hex");
  return withInverse(
    { ok: true, added: true, message: `Added ${pattern} to .gitignore.` },
    { kind: "gitignore-line", repo, file, line: pattern, before, after },
  );
}

async function validBranchName(repo: string, name: string): Promise<boolean> {
  if (!name || name.startsWith("-") || /[\s\0]/.test(name)) return false;
  return (await git(repo, ["check-ref-format", "--branch", name], { readonly: true })).ok;
}

export async function gitDeleteBranches(
  args: { repo: string; branches: string[]; remote?: boolean },
  home?: string,
): Promise<ToolOutput<"git_delete_branches">> {
  const repo = await assertRepo(args.repo, home);
  const [current, def] = await Promise.all([currentBranch(repo), defaultBranch(repo)]);
  const deleted: string[] = [];
  const restored: Array<{ name: string; sha: string }> = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const protectedNames = new Set(["main", "master", "HEAD", def].filter(Boolean));
  // On origin: only what `git branch -r --merged <default>` lists, and never origin's own HEAD branch.
  const mergedOnOrigin = args.remote ? await remoteMergedSet(repo, def) : new Set<string>();
  if (args.remote) {
    const head = out(await git(repo, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], { readonly: true }));
    if (head.startsWith("origin/")) protectedNames.add(head.slice("origin/".length));
  }

  for (const name of [...new Set(args.branches)]) {
    if (!(await validBranchName(repo, name))) { skipped.push({ name, reason: "not a valid branch name" }); continue; }
    if (name === current) { skipped.push({ name, reason: "it is the branch you are on" }); continue; }
    if (protectedNames.has(name)) { skipped.push({ name, reason: "it is the default branch" }); continue; }

    if (args.remote) {
      const remoteSha = out(await git(repo, ["rev-parse", "--verify", "-q", `refs/remotes/origin/${name}`], { readonly: true }));
      if (!remoteSha) { skipped.push({ name, reason: "no such branch on origin" }); continue; }
      if (!def) { skipped.push({ name, reason: "there is no default branch to check it against" }); continue; }
      if (!mergedOnOrigin.has(name)) { skipped.push({ name, reason: `origin's copy isn't merged into ${def}` }); continue; }
      const r = await git(repo, ["push", "origin", "--delete", `refs/heads/${name}`], { timeout: 45_000 });
      if (r.ok) { deleted.push(name); restored.push({ name, sha: remoteSha }); }
      else skipped.push({ name, reason: errText(r) });
      continue;
    }

    const sha = out(await git(repo, ["rev-parse", "--verify", "-q", `refs/heads/${name}`], { readonly: true }));
    if (!sha) { skipped.push({ name, reason: "no such local branch" }); continue; }
    // -d (never -D): git itself refuses branches that are not fully merged
    const r = await git(repo, ["branch", "-d", "--", name]);
    if (r.ok) { deleted.push(name); restored.push({ name, sha }); }
    else skipped.push({ name, reason: /not fully merged/.test(r.stderr) ? "not fully merged" : errText(r) });
  }

  const where = args.remote ? " on origin" : "";
  const result = {
    ok: deleted.length > 0 || skipped.length === 0,
    deleted, skipped,
    message: `Deleted ${deleted.length} branch${deleted.length === 1 ? "" : "es"}${where}${skipped.length ? `, skipped ${skipped.length}` : ""}.`,
  };
  if (!deleted.length) return result;
  return withInverse(result, args.remote
    ? {
        kind: "guidance",
        message: `Putting ${restored.length === 1 ? "a branch" : "branches"} back on origin is a push, so wat leaves it to you. In ${path.basename(repo)}, run:`,
        commands: restored.map((b) => `git push origin ${b.sha}:refs/heads/${b.name}`),
      }
    : { kind: "git-branches", repo, branches: restored });
}

// ───────────────────────── behind or ahead of origin ─────────────────────────

/** The branch, its upstream and the remote and ref that upstream is, or why there is none. */
async function tracking(repo: string): Promise<{ branch: string; upstream: string; remote: string; merge: string } | { error: string }> {
  const branch = await currentBranch(repo);
  if (!branch) return { error: "You're not on a branch (detached HEAD). Check one out first." };
  const upstream = await upstreamOf(repo);
  const [remote, merge] = await Promise.all([
    git(repo, ["config", "--get", `branch.${branch}.remote`], { readonly: true }),
    git(repo, ["config", "--get", `branch.${branch}.merge`], { readonly: true }),
  ]);
  if (!upstream || !out(remote) || !out(merge).startsWith("refs/heads/")) return { error: `${branch} has no upstream branch on a remote, so there is nowhere to pull from or push to.` };
  if (out(remote) === ".") return { error: `${branch} follows another local branch, not a remote one.` };
  return { branch, upstream, remote: out(remote), merge: out(merge) };
}

const count = async (repo: string, range: string): Promise<number> => {
  const r = await git(repo, ["rev-list", "--count", range], { readonly: true });
  return r.ok ? Number(out(r)) || 0 : 0;
};

export async function gitPullRebase(args: { repo: string }, home?: string): Promise<ToolOutput<"git_pull_rebase">> {
  const repo = await assertRepo(args.repo, home);
  const no = (message: string, backupRef = "") => ({ ok: false, backupRef, pulled: 0, replayed: 0, message });
  const old = await headSha(repo);
  if (!old) return no("This repo has no commits yet.");
  const busy = await operationInProgress(repo);
  if (busy) return no(`A ${busy} is in progress; finish or abort it first.`);
  const t = await tracking(repo);
  if ("error" in t) return no(t.error);
  if (!(await isClean(repo))) return no("You have uncommitted changes. Commit or stash them first: wat only rebases a clean tree.");

  const backupRef = await createBackupRef(repo, old);
  // Never --force, never --autostash: a pull that would need either stops instead.
  const r = await git(repo, ["pull", "--rebase", "--no-autostash"], { timeout: 120_000 });
  if (!r.ok) {
    if ((await operationInProgress(repo)) === "rebase") {
      await git(repo, ["rebase", "--abort"], { timeout: 30_000 });
      const back = (await headSha(repo)) === old;
      return no(
        back
          ? `Your commits and the new ones on ${t.upstream} change the same lines, so wat stopped the rebase and put everything back as it was. Nothing changed; to merge them by hand: git pull --rebase`
          : `The rebase hit a conflict and was stopped. Your commits are kept at ${backupRef}.`,
        backupRef,
      );
    }
    const moved = (await headSha(repo)) !== old;
    return no(`Couldn't pull from ${t.remote}: ${errText(r)}${moved ? ` Your commits are kept at ${backupRef}.` : " Nothing changed."}`, backupRef);
  }
  const now = await headSha(repo);
  const pulled = await count(repo, `${old}..${t.upstream}`);
  const replayed = await count(repo, `${t.upstream}..HEAD`);
  if (now === old) return { ok: true, backupRef, pulled: 0, replayed, message: `${t.branch} was already up to date with ${t.upstream}.` };
  const yours = replayed ? ` and replayed your ${replayed} on top` : "";
  return withInverse(
    { ok: true, backupRef, pulled, replayed, message: `Pulled ${plural(pulled, "new commit")} from ${t.upstream}${yours}. The old state is kept at ${backupRef}.` },
    { kind: "git-ref", repo, ref: backupRef, mode: "keep", expectHead: now, expectIndex: await indexTree(repo) },
  );
}

export async function gitPush(args: { repo: string; commits: number }, home?: string): Promise<ToolOutput<"git_push">> {
  const repo = await assertRepo(args.repo, home);
  const no = (message: string, remote = "", branch = "") => ({ ok: false, remote, branch, pushed: 0, message });
  if (!(await headSha(repo))) return no("This repo has no commits yet.");
  const busy = await operationInProgress(repo);
  if (busy) return no(`A ${busy} is in progress; finish or abort it first.`);
  const t = await tracking(repo);
  if ("error" in t) return no(t.error);
  const branch = t.merge.slice("refs/heads/".length);
  const ahead = await count(repo, `${t.upstream}..HEAD`);
  if (!ahead) return no(`Nothing to push: ${t.branch} has no commits that ${t.upstream} doesn't.`, t.remote, branch);
  // The button said how many: if that is no longer true, it isn't what the user agreed to.
  if (ahead !== args.commits) return no(`There ${ahead === 1 ? "is 1 commit" : `are ${ahead} commits`} to push now, not ${args.commits}. Nothing was pushed.`, t.remote, branch);
  const files = await git(repo, ["diff", "--name-only", "--no-renames", "--diff-filter=AM", "-z", t.upstream, "HEAD"], { readonly: true });
  const secrets = (files.ok ? files.stdout.split("\0") : []).filter((f) => f && looksSecretFile(f));
  if (secrets.length) return no(`Your commits add ${secrets.slice(0, 3).join(", ")}, and wat won't push secrets. Take ${secrets.length === 1 ? "it" : "them"} out of the commits first (wat undo my last commit).`, t.remote, branch);
  const [was, pushedHead] = [out(await git(repo, ["rev-parse", "--verify", "-q", `${t.upstream}^{commit}`], { readonly: true })), await headSha(repo)];
  const r = await git(repo, ["push", "--porcelain", t.remote, `refs/heads/${t.branch}:${t.merge}`], { timeout: 120_000 });
  if (!r.ok) {
    const rejected = /\[rejected\]|non-fast-forward|fetch first|\[remote rejected\]/.test(`${r.stdout}\n${r.stderr}`);
    return no(rejected ? `${t.upstream} has commits you don't have, so the push was refused. Nothing was pushed: pull first.` : `Couldn't push to ${t.remote}: ${errText(r)}`, t.remote, branch);
  }
  return withInverse(
    { ok: true, remote: t.remote, branch, pushed: ahead, message: `Pushed ${plural(ahead, "commit")} to ${t.upstream}.` },
    {
      kind: "guidance",
      message: `A push can't be taken back: others may already have ${ahead === 1 ? "the commit" : "the commits"}. To undo what ${ahead === 1 ? "it" : "they"} changed, revert and push again, in ${path.basename(repo)}:`,
      commands: [`git revert --no-edit ${was.slice(0, 7)}..${pushedHead.slice(0, 7)}`, "git push"],
    },
  );
}
