/**
 * The coding agents running on this machine (agents_list) and the keys their settings files hold
 * (agent_keys). Both only read: the process list, git (read-only, GIT_OPTIONAL_LOCKS=0, never
 * fetching), file names and times, and the agents' own settings files. Which processes are agents,
 * what overlaps and which settings hold a key is decided in ../agents.ts.
 *
 * A key never leaves this module: what is returned names its kind and shows the setting with the
 * key replaced. The setting as saved stays here, to find it again (to take it out) and to look for
 * it in git's history; the screen asks for it by an id made from it.
 *
 * The changes the screen offers, each from a click that asks first:
 *   work_save          the agent's uncommitted work, copied to a new branch; its folder, staging
 *                      area and branch are left exactly as they are
 *   agent_key_remove   one saved approval holding a key, taken out of the settings file (backed
 *                      up first; Ctrl+Z puts it back)
 *   key_page_open      the page where that kind of key is replaced (a fixed list of sites)
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  agentLabel, agentName, findAgents, guardToday, HOME_FILES, homeFilePath, KEY_WORDS, keyGitWords, keysInFile, overlapsOf, pageFor, pageOfSite, parseProcs, PROJECT_FILES, PROJECT_GLOBS, savedBranchName, withoutApproval,
  type AgentId, type FoundKey, type KeyGit,
} from "../agents.ts";
import { redactCommand } from "../redact.ts";
import type { ToolOutput } from "../specs.ts";
import { assertRepo, getRoots, watHome } from "./allowlist.ts";
import { mapLimit, run } from "./exec.ts";
import { currentBranch, defaultBranch, findRepos, git, headSha, upstreamOf } from "./git.ts";
import { quietGit } from "./git-quiet.ts";
import { withInverse } from "./inverse.ts";
import { parseLsof, processCwd } from "./ports.ts";
import { workOf } from "./gitgraph.ts";
import { readGuardLog } from "./guardlog.ts";

const ro = { readonly: true, timeout: 8_000 } as const;
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const tilde = (p: string, home: string) => (home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p);
const myUid = () => (typeof process.getuid === "function" ? process.getuid() : -1);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** How many changed file names an agent's row carries. */
const FILES_MAX = 40;

/* ---- agents_list -------------------------------------------------------------------------------- */

/** What git says about one working folder: where its work tree starts, the project, and the work in it. */
export type FolderWork = {
  folder: string;
  project: string;
  repoName: string;
  linked: boolean;
  branch: string;
  base: string;
  ahead: number;
  unpushed: number;
  upstream: string;
  uncommitted: number;
  uncommittedFiles: string[];
  changed: string[];
  changedCount: number;
  lastWriteAt: string;
};

/** `git@github.com:Sam/api.git`, `https://user:tok@github.com/sam/api` → `github.com/sam/api`: the same project, without who or how. */
export function projectOfUrl(url: string): string {
  const u = url.trim();
  if (!u) return "";
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(u);
  let host = "", rest = "";
  if (scp) [host, rest] = [scp[1]!, scp[2]!];
  else {
    try {
      const p = new URL(u);
      if (p.protocol === "file:") return "";
      [host, rest] = [p.hostname, p.pathname];
    } catch {
      return "";
    }
  }
  return `${host.toLowerCase()}/${rest.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").toLowerCase()}`;
}

/** The work in the git folder that holds `cwd`; null outside git. */
export async function folderWork(cwd: string): Promise<FolderWork | null> {
  const where = await git(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"], ro);
  if (!where.ok) return null;
  const [top, gitDirAbs, common] = lines(where.stdout);
  if (!top || !gitDirAbs || !common) return null;
  const folder = await fs.realpath(top).catch(() => top);
  const [branch, upstream, head, originR, statusR] = await Promise.all([
    currentBranch(folder),
    upstreamOf(folder),
    headSha(folder),
    git(folder, ["config", "--get", "remote.origin.url"], ro),
    git(folder, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], ro),
  ]);
  const def = await defaultBranch(folder);
  // Changes are counted from where this branch left the base: the default branch, or (working on
  // the default branch itself) its upstream. With neither, only what isn't committed.
  const baseRef = def && branch !== def ? def : upstream;
  const [mbR, aheadR, unpushedR] = await Promise.all([
    head && baseRef ? git(folder, ["merge-base", "HEAD", baseRef], ro) : Promise.resolve(null),
    head && baseRef ? git(folder, ["rev-list", "--count", `${baseRef}..HEAD`, "--"], ro) : Promise.resolve(null),
    head && upstream ? git(folder, ["rev-list", "--count", `${upstream}..HEAD`, "--"], ro) : Promise.resolve(null),
  ]);
  const mb = mbR?.ok ? mbR.stdout.trim() : "";
  const [diffR, untrackedR] = await Promise.all([
    git(folder, mb ? ["diff", "--name-only", "--no-renames", mb, "--"] : head ? ["diff", "--name-only", "--no-renames", "HEAD", "--"] : ["ls-files", "--cached"], ro),
    git(folder, ["ls-files", "--others", "--exclude-standard"], ro),
  ]);
  const work = statusR.ok ? workOf(statusR.stdout) : null;
  const uncommittedFiles = statusR.ok ? statusFiles(statusR.stdout) : [];
  const changedSet = new Set([...(diffR.ok ? lines(diffR.stdout) : []), ...(untrackedR.ok ? lines(untrackedR.stdout) : [])]);
  const changed = [...changedSet].sort();
  const lastWriteAt = await newestWrite(folder, uncommittedFiles);
  const project = projectOfUrl(originR.ok ? originR.stdout : "") || (await fs.realpath(common).catch(() => common));
  return {
    folder,
    project,
    repoName: path.basename(project.replace(/\/\.git$/, "")) || path.basename(folder),
    linked: path.resolve(gitDirAbs) !== path.resolve(common),
    branch,
    base: baseRef,
    ahead: aheadR?.ok ? Number(aheadR.stdout.trim()) || 0 : 0,
    unpushed: unpushedR?.ok ? Number(unpushedR.stdout.trim()) || 0 : 0,
    upstream,
    uncommitted: work ? work.changed + work.untracked : 0,
    uncommittedFiles: uncommittedFiles.slice(0, FILES_MAX),
    changed: changed.slice(0, 400),
    changedCount: changed.length,
    lastWriteAt,
  };
}

/** Every path `git status --porcelain=v1 -z` names (a rename's new name), in its order. */
export function statusFiles(z: string): string[] {
  const parts = z.split("\0");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4 || p[0] === "!") continue;
    out.push(p.slice(3));
    if (p[0] === "R" || p[0] === "C") i++;
  }
  return out;
}

/**
 * Every path `git status -z` names, a rename's old path too: what Save its work stages, and nothing
 * else (a file git status hides on purpose, skip-worktree or assume-unchanged, stays out of the copy).
 */
export function statusPaths(z: string): string[] {
  const parts = z.split("\0");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4 || p[0] === "!") continue;
    out.push(p.slice(3));
    if (p[0] === "R" || p[0] === "C") {
      const from = parts[++i];
      if (from) out.push(from);
    }
  }
  return [...new Set(out)];
}

/** When the newest of these files (repo-relative) last changed; "" when none can be read. */
async function newestWrite(folder: string, files: string[]): Promise<string> {
  let newest = 0;
  await mapLimit(files.slice(0, 200), 16, async (f) => {
    const st = await fs.lstat(path.join(folder, f)).catch(() => null);
    if (st && st.mtimeMs > newest) newest = st.mtimeMs;
  });
  return newest ? new Date(newest).toISOString() : "";
}

/** Processes wat runs itself (`own` and what it started, without what runs in its terminal's shells). */
function ownSet(rows: Array<{ pid: number; ppid: number }>, own: number | undefined, guests: readonly number[]): Set<number> {
  // without the app's own pid (a test, the CLI) only this process is wat's (as ports.ts does)
  if (!own) return new Set([process.pid]);
  const self = own;
  const kids = new Map<number, number[]>();
  for (const r of rows) if (r.pid !== r.ppid) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid]);
  const under = (root: number) => {
    const out = new Set<number>([root]);
    const stack = [root];
    while (stack.length) for (const c of kids.get(stack.pop()!) ?? []) if (!out.has(c)) (out.add(c), stack.push(c));
    return out;
  };
  const mine = under(self);
  for (const g of guests) if (mine.has(g)) for (const p of under(g)) if (p !== g) mine.delete(p);
  return mine;
}

export async function agentsList(home: string = os.homedir(), own?: number, guests: readonly number[] = []): Promise<ToolOutput<"agents_list">> {
  const ps = await run("ps", ["-axo", "pid=,ppid=,uid=,rss=,etime=,command="], { timeout: 6_000 });
  if (!ps.ok) throw new Error("ps failed, so wat can't see what is running");
  const rows = parseProcs(ps.stdout);
  const found = findAgents(rows, ownSet(rows, own, guests), myUid());
  const scannedAt = new Date().toISOString();
  if (!found.length) return { agents: [], overlaps: [], scannedAt };

  const lsof = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcnuL"], { timeout: 6_000 });
  const listeners = lsof.ok ? parseLsof(lsof.stdout) : [];
  const cwds = await mapLimit(found, 6, (a) => processCwd(a.pid).catch(() => ""));
  // one git read per folder, however many agents work in it
  const folders = [...new Set(cwds.filter(Boolean))];
  const works = new Map(await mapLimit(folders, 4, async (f) => [f, await folderWork(f).catch(() => null)] as const));
  const commandOf = new Map(rows.map((r) => [r.pid, r.command]));
  const now = Date.now();
  // what the guard asked about today, which the app's main process writes down (guardlog.ts)
  const guarded = await readGuardLog(home, now).catch(() => []);

  const agents = found.map((a, i) => {
    const cwd = cwds[i] ?? "";
    const w = cwd ? works.get(cwd) ?? null : null;
    const tree = new Set(a.tree);
    const ports = listeners
      .filter((l) => tree.has(l.pid))
      .map((l) => ({ port: l.port, pid: l.pid, program: path.basename((commandOf.get(l.pid) ?? l.command).trim().split(/\s+/)[0] ?? "") }))
      .filter((p, j, all) => all.findIndex((q) => q.port === p.port) === j)
      .sort((x, y) => x.port - y.port);
    const startedAt = new Date(now - a.ageSec * 1000).toISOString();
    return {
      id: String(a.pid),
      kind: a.kind,
      name: agentLabel(a.kind, a.command),
      pid: a.pid,
      command: redactCommand(a.command).text.slice(0, 300),
      cwd,
      folder: cwd ? tilde(cwd, home) : "",
      startedAt,
      uptimeSec: a.ageSec,
      rssBytes: a.rssKb * 1024,
      processes: a.tree.length,
      ports,
      startedBy: a.startedBy ? { name: agentLabel(a.startedBy.kind, commandOf.get(a.startedBy.pid) ?? ""), pid: a.startedBy.pid } : null,
      repo: w?.folder ?? "",
      repoName: w ? (w.linked ? path.basename(w.folder) : w.repoName) : "",
      project: w?.repoName ?? "",
      linked: w?.linked ?? false,
      branch: w?.branch ?? "",
      base: w?.base ?? "",
      ahead: w?.ahead ?? 0,
      unpushed: w?.unpushed ?? 0,
      uncommitted: w?.uncommitted ?? 0,
      uncommittedFiles: w?.uncommittedFiles ?? [],
      changed: (w?.changed ?? []).slice(0, FILES_MAX),
      changedCount: w?.changedCount ?? 0,
      lastWriteAt: w?.lastWriteAt ?? "",
      guard: cwd ? guardToday(guarded, { kind: a.kind, cwd, repo: w?.folder ?? "" }, now) : null,
    };
  });
  const overlaps = overlapsOf(agents.map((a, i) => {
    const w = works.get(cwds[i] ?? "") ?? null;
    return { id: a.id, folder: w?.folder ?? "", project: w?.project ?? "", changed: w?.changed ?? [] };
  })).map((o) => ({
    kind: o.kind,
    agents: o.agents,
    files: o.files.slice(0, 20),
    count: o.files.length,
    where: o.kind === "same-folder" ? tilde(o.folder, home) : agents.find((a) => a.id === o.agents[0])?.project ?? "",
  }));
  return { agents, overlaps, scannedAt };
}

/* ---- agent_keys ----------------------------------------------------------------------------------- */

/** `main`: the repo a worktree was listed from (itself for a main checkout): a tracked file is in each, and listed once. */
type KeyFile = { agent: AgentId; name?: string; file: string; repo: string; rel: string; home: boolean; main?: string };

/** Every agent settings file there is: in each repo (and worktree) under the code roots, and in the home folder. */
async function keyFiles(home: string, env: Record<string, string | undefined>): Promise<KeyFile[]> {
  const repos = await findRepos(getRoots(home));
  // worktrees of those repos too (`git worktree add`, Claude Code's --worktree): each has its own untracked files
  const wts = await mapLimit(repos, 6, async (r) => {
    const wt = await git(r, ["worktree", "list", "--porcelain"], ro);
    return wt.ok ? lines(wt.stdout).filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)) : [];
  });
  const folders = [...new Set([...repos, ...wts.flat()])];
  // one project however many checkouts it has (a worktree beside its repo is found as a repo too):
  // git's common folder says which, and the main checkout is the one around it
  const mainOf = new Map(await mapLimit(folders, 8, async (f) => {
    const c = await git(f, ["rev-parse", "--path-format=absolute", "--git-common-dir"], ro);
    const common = c.ok ? c.stdout.trim() : "";
    return [f, common ? common.replace(/\/\.git\/?$/, "") : f] as const;
  }));
  const out: KeyFile[] = [];
  await mapLimit(folders, 8, async (repo) => {
    const main = mainOf.get(repo) ?? repo;
    const seen = new Set<string>();
    for (const f of PROJECT_FILES) {
      const file = path.join(repo, f.rel);
      const st = await fs.lstat(file).catch(() => null);
      if (st?.isFile()) {
        seen.add(f.rel);
        out.push({ agent: f.agent, name: f.name, file, repo, rel: f.rel, home: false, main });
      }
    }
    // the same files deeper in the repo, where git would see them (tracked, or not ignored)
    const deep = await git(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...PROJECT_GLOBS.map((g) => `:(glob)${g.glob}`)], ro);
    for (const rel of deep.ok ? deep.stdout.split("\0").filter(Boolean).slice(0, 200) : []) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      const g = PROJECT_GLOBS.find((x) => x.re.test(rel));
      const st = await fs.lstat(path.join(repo, rel)).catch(() => null);
      if (g && st?.isFile()) out.push({ agent: g.agent, file: path.join(repo, rel), repo, rel, home: false, main });
    }
  });
  for (const f of HOME_FILES) {
    const file = homeFilePath(f, home, env);
    const st = await fs.lstat(file).catch(() => null);
    if (st?.isFile()) out.push({ agent: f.agent, name: f.name, file, repo: "", rel: f.rel, home: true });
  }
  // Grok Build's "Always allow", one file per repo it was used in: ~/.grok/sessions/<repo>/permission*.toml
  const grok = env.GROK_HOME && path.isAbsolute(env.GROK_HOME) ? env.GROK_HOME : path.join(home, ".grok");
  for (const d of (await fs.readdir(path.join(grok, "sessions"), { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).slice(0, 200)) {
    const dir = path.join(grok, "sessions", d.name);
    for (const n of (await fs.readdir(dir).catch(() => [] as string[])).filter((x) => /^permission(?:_[\w-]+)?\.toml$/.test(x))) {
      const file = path.join(dir, n);
      if ((await fs.lstat(file).catch(() => null))?.isFile()) out.push({ agent: "cursor", name: "Grok Build", file, repo: "", rel: path.relative(home, file).split(path.sep).join("/"), home: true });
    }
  }
  return out;
}

/** The git repo a home file is tracked in (a dotfiles repo), with its path there; null when none tracks it. */
async function trackedIn(file: string): Promise<{ repo: string; rel: string } | null> {
  const top = await git(path.dirname(file), ["rev-parse", "--show-toplevel"], ro);
  if (!top.ok) return null;
  const repo = top.stdout.trim();
  const rel = path.relative(repo, file).split(path.sep).join("/");
  const t = await git(repo, ["ls-files", "--error-unmatch", "--", `:(literal)${rel}`], ro);
  return t.ok ? { repo, rel } : null;
}

/** The raw settings found in the versions of `rel` that commits hold: which are on a remote, which only local. */
async function keysInHistory(repo: string, rel: string): Promise<{ pushed: Map<string, { commit: string; remote: string }>; local: Map<string, string> }> {
  const pushed = new Map<string, { commit: string; remote: string }>();
  const local = new Map<string, string>();
  const [remoteR, localR] = await Promise.all([
    git(repo, ["rev-list", "-n", "20", "--remotes", "--", rel], ro),
    git(repo, ["rev-list", "-n", "20", "--branches", "--tags", "--not", "--remotes", "--", rel], ro),
  ]);
  const read = async (commit: string) => {
    const r = await git(repo, ["show", `${commit}:${rel}`], ro);
    return r.ok ? keysInFile(rel, r.stdout).map((k) => k.raw) : [];
  };
  for (const c of remoteR.ok ? lines(remoteR.stdout) : []) {
    const raws = await read(c);
    if (!raws.length) continue;
    const on = await git(repo, ["branch", "-r", "--contains", c, "--format=%(refname:short)"], ro);
    const remote = on.ok ? lines(on.stdout).find((n) => !n.endsWith("/HEAD")) ?? "" : "";
    for (const raw of raws) if (!pushed.has(raw)) pushed.set(raw, { commit: c.slice(0, 7), remote });
  }
  for (const c of localR.ok ? lines(localR.stdout) : []) for (const raw of await read(c)) if (!local.has(raw)) local.set(raw, c.slice(0, 7));
  return { pushed, local };
}

/** A key's id: which file, where in it, and the setting as saved (so a changed setting is a different key). */
export const keyId = (file: string, at: string, raw: string) => sha(`${file}\0${at}\0${raw}`).slice(0, 16);

export async function agentKeys(home: string = os.homedir(), env: Record<string, string | undefined> = process.env): Promise<ToolOutput<"agent_keys">> {
  const files = await keyFiles(home, env);
  const keys: ToolOutput<"agent_keys">["keys"] = [];
  /** each key's setting as saved, by id: never shown, only to tell copies of one key apart */
  const rawOf = new Map<string, string>();
  let onlyHere = 0;
  await mapLimit(files, 6, async (f) => {
    const text = await fs.readFile(f.file, "utf8").catch(() => null);
    if (text === null || text.length > 4 * 1024 * 1024) return;
    const found = keysInFile(f.rel, text);
    if (!found.length) return;
    // where git has it: a project file in its repo; a home file only if a dotfiles repo tracks it
    const inGit = f.home ? await trackedIn(f.file) : { repo: f.repo, rel: f.rel };
    if (!inGit) {
      // A key in your own settings is a key in plain text, but it never goes anywhere by itself.
      onlyHere += found.length;
      return;
    }
    const [trackedR, ignoredR, history] = await Promise.all([
      git(inGit.repo, ["ls-files", "--error-unmatch", "--", `:(literal)${inGit.rel}`], ro),
      git(inGit.repo, ["check-ignore", "-q", "--", inGit.rel], ro),
      keysInHistory(inGit.repo, inGit.rel),
    ]);
    for (const k of found) {
      const row = keyRow(f, inGit, k, trackedR.ok, ignoredR.ok, history, home);
      rawOf.set(row.id, k.raw);
      keys.push(row);
    }
  });
  const rank: Record<KeyGit, number> = { pushed: 0, committed: 1, tracked: 2, unignored: 3, ignored: 4, none: 5 };
  keys.sort((a, b) => rank[a.git] - rank[b.git] || a.file.localeCompare(b.file) || a.at.localeCompare(b.at));
  // A tracked file is in every worktree of its repo: the same key, once (the main checkout's copy).
  const once = new Map<string, (typeof keys)[number]>();
  for (const k of keys) {
    const f = files.find((x) => x.file === k.file);
    const same = `${f?.main ?? k.repo}\0${k.rel}\0${k.at}\0${rawOf.get(k.id) ?? k.id}`;
    const had = once.get(same);
    if (!had || (f?.main === k.repo && had.repo !== k.repo)) once.set(same, k);
  }
  const kept = keys.filter((k) => [...once.values()].includes(k));
  return { keys: kept, elsewhere: onlyHere, scannedAt: new Date().toISOString() };
}

function keyRow(f: KeyFile, inGit: { repo: string; rel: string }, k: FoundKey, tracked: boolean, ignored: boolean, history: Awaited<ReturnType<typeof keysInHistory>>, home: string): ToolOutput<"agent_keys">["keys"][number] {
  const p = history.pushed.get(k.raw);
  const l = history.local.get(k.raw);
  const state: KeyGit = p ? "pushed" : l ? "committed" : tracked ? "tracked" : ignored ? "ignored" : "unignored";
  const kind = k.kinds[0]!;
  const page = pageFor(kind, k.raw);
  return {
    id: keyId(f.file, k.at, k.raw),
    agent: f.agent,
    name: f.name ?? agentName(f.agent),
    file: f.file,
    shown: tilde(f.file, home),
    repo: inGit.repo,
    repoName: path.basename(inGit.repo),
    rel: inGit.rel,
    at: k.at,
    where: k.where,
    kind,
    what: KEY_WORDS[kind] ?? "a secret value",
    setting: k.shown,
    git: state,
    gitWords: keyGitWords(state, { remote: p?.remote, commit: p?.commit ?? l }),
    commit: p?.commit ?? l ?? "",
    remote: p?.remote ?? "",
    site: page?.site ?? "",
    // only an approval in a JSON file, found by its exact path: wat takes out that one entry
    removable: k.where === "approval" && !!k.path,
    tracked,
  };
}

/* ---- the changes ---------------------------------------------------------------------------------- */

/** `wat/saved/claude-code-20261215-1432`: a branch name that says whose work and when. */
export { savedBranchName };

/**
 * Copy the uncommitted work in `path`'s work tree (changed files and new ones git doesn't ignore)
 * into a commit on a new branch. Nothing the agent sees changes: the copy is made through a
 * staging area of wat's own (GIT_INDEX_FILE), so the folder, its staging area, HEAD and its branch
 * stay exactly as they were. The branch name is new; an existing one is never moved.
 */
export async function workSave(args: { path: string; agent?: string }, home?: string): Promise<ToolOutput<"work_save">> {
  const repo = await assertRepo(args.path, home);
  const head = await headSha(repo);
  if (!head) return { ok: false, branch: "", sha: "", files: 0, message: "This repo has no commits yet, so there is nothing to put a branch on." };
  const status = await git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], ro);
  const files = status.ok ? statusFiles(status.stdout).length : 0;
  if (!files) return { ok: false, branch: "", sha: "", files: 0, message: "Nothing here is uncommitted: all of its work is in commits already." };
  const tmp = path.join(os.tmpdir(), `wat-index-${process.pid}-${randomBytes(6).toString("hex")}`);
  const list = `${tmp}.paths`;
  const quiet = await quietGit(repo);
  const withIndex = (a: string[]) => run("git", ["-C", repo, ...quiet, ...a], { timeout: 60_000, env: { GIT_INDEX_FILE: tmp, GIT_LITERAL_PATHSPECS: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" } });
  try {
    // wat's staging area starts as HEAD's tree, then takes exactly the files git status listed (a
    // fresh index forgets skip-worktree and assume-unchanged, so "add everything" would take more)
    await fs.writeFile(list, statusPaths(status.stdout).join("\0"), { mode: 0o600 });
    let r = await withIndex(["read-tree", head]);
    if (r.ok) r = await withIndex(["add", "-A", `--pathspec-from-file=${list}`, "--pathspec-file-nul"]);
    const tree = r.ok ? await withIndex(["write-tree"]) : r;
    if (!tree.ok || !/^[0-9a-f]{40,64}$/.test(tree.stdout.trim())) return { ok: false, branch: "", sha: "", files, message: `git couldn't copy the work: ${(tree.stderr || r.stderr).trim().split("\n")[0] || "unknown error"}` };
    const who = args.agent?.trim() || "the agent";
    const msg = `Work in progress, saved by wat\n\n${who}'s uncommitted work in ${path.basename(repo)}, copied as it was. Nothing in the folder was changed.`;
    const commit = await run("git", ["-C", repo, ...quiet, "commit-tree", tree.stdout.trim(), "-p", head, "-m", msg], { timeout: 15_000, env: { GIT_TERMINAL_PROMPT: "0" } });
    const sha = commit.stdout.trim();
    if (!commit.ok || !/^[0-9a-f]{40,64}$/.test(sha)) return { ok: false, branch: "", sha: "", files, message: `git couldn't make the commit: ${commit.stderr.trim().split("\n")[0] || "unknown error"}` };
    let branch = savedBranchName(who);
    for (let i = 2; (await git(repo, ["show-ref", "--verify", "-q", `refs/heads/${branch}`], ro)).ok && i < 50; i++) branch = `${savedBranchName(who)}-${i}`;
    // the all-zero old value: create only, never move a branch that is there
    const made = await git(repo, ["update-ref", "-m", "wat: saved work", `refs/heads/${branch}`, sha, "0".repeat(40)]);
    if (!made.ok) return { ok: false, branch: "", sha: "", files, message: `git couldn't make the branch: ${made.stderr.trim().split("\n")[0]}` };
    return withInverse(
      { ok: true, branch, sha: sha.slice(0, 7), files, message: `Saved ${files === 1 ? "1 file" : `${files} files`} to ${branch}. The agent's folder is as it was.` },
      { kind: "guidance", message: `Nothing in the folder changed; the copy is on the branch ${branch}. To delete it, run this in ${path.basename(repo)}:`, commands: [`git branch -D ${branch}`] },
    );
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
    await fs.rm(list, { force: true }).catch(() => {});
  }
}

/** The settings files agent_keys reads: a key can only be taken out of one of those. */
async function isKeyFile(file: string, home: string, env: Record<string, string | undefined>): Promise<KeyFile | null> {
  const real = await fs.realpath(file).catch(() => "");
  if (!real) return null;
  for (const f of await keyFiles(home, env)) if ((await fs.realpath(f.file).catch(() => "")) === real) return f;
  return null;
}

/** Take one saved approval that holds a key out of its settings file (`id` from agent_keys). A copy of the file is kept first. */
export async function agentKeyRemove(args: { file: string; id: string }, home: string = os.homedir(), env: Record<string, string | undefined> = process.env): Promise<ToolOutput<"agent_key_remove">> {
  const f = await isKeyFile(args.file, home, env);
  const shown = tilde(args.file, home);
  if (!f) return { ok: false, message: `${shown} isn't an agent settings file wat reads.` };
  const text = await fs.readFile(f.file, "utf8").catch(() => null);
  if (text === null) return { ok: false, message: `wat can't read ${shown}.` };
  const k = keysInFile(f.rel, text).find((x) => keyId(f.file, x.at, x.raw) === args.id);
  if (!k) return { ok: false, message: `That setting isn't in ${shown} any more. Look again.` };
  if (k.where !== "approval") return { ok: false, message: "Only a saved approval can be taken out; this key is part of a setting the agent needs." };
  const next = withoutApproval(text, k.at, k.raw, k.path);
  if (next === null) return { ok: false, message: `wat couldn't take it out of ${shown} without changing anything else.` };
  // a copy of the file as it was, in wat's own folder, readable only by you
  const dir = path.join(watHome(home), "backups");
  const backup = path.join(dir, `${Date.now()}-${randomBytes(3).toString("hex")}-${path.basename(f.file)}`);
  let tmp = "";
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(backup, text, { mode: 0o600, flag: "wx" });
    const target = await fs.realpath(f.file);
    const mode = (await fs.stat(target)).mode & 0o777;
    tmp = `${target}.wat-${process.pid}-${randomBytes(4).toString("hex")}`;
    await fs.writeFile(tmp, next, { mode, flag: "wx" });
    // the agent may have saved an approval since wat read the file: then nothing is replaced
    if ((await fs.readFile(target, "utf8").catch(() => null)) !== text) {
      await fs.rm(tmp, { force: true });
      return { ok: false, message: `${shown} changed while wat was taking the key out, so wat changed nothing. Look again.` };
    }
    await fs.rename(tmp, target);
    return withInverse(
      { ok: true, message: `Took it out of ${shown}. The agent will ask before running that command again.` },
      { kind: "file-text", path: target, backup, after: sha(next) },
    );
  } catch (e) {
    if (tmp) await fs.rm(tmp, { force: true }).catch(() => {});
    return { ok: false, message: `Couldn't write ${shown}, so it is as it was: ${(e as Error).message}` };
  }
}

/**
 * Undo of agent_key_remove: the file back from wat's copy, only while it is still exactly what wat
 * wrote (anything since, the agent saving a new approval included, and wat leaves it). `dry`: check only.
 */
export async function restoreText(inv: { path: string; backup: string; after: string }, home: string = os.homedir(), dry = false): Promise<{ ok: boolean; message: string }> {
  if (typeof inv.path !== "string" || typeof inv.backup !== "string" || !/^[0-9a-f]{64}$/.test(String(inv.after))) return { ok: false, message: "The record of what wat changed is broken." };
  const name = tilde(inv.path, home);
  const backups = path.join(watHome(home), "backups");
  if (path.dirname(path.resolve(inv.backup)) !== backups) return { ok: false, message: "The copy wat kept isn't where wat keeps copies." };
  const now = await fs.readFile(inv.path, "utf8").catch(() => null);
  if (now === null) return { ok: false, message: `${name} is gone.` };
  if (sha(now) !== inv.after) return { ok: false, message: `${name} has changed since wat changed it, so wat left it.` };
  const was = await fs.readFile(inv.backup, "utf8").catch(() => null);
  if (was === null) return { ok: false, message: "wat's copy of the file is gone." };
  if (dry) return { ok: true, message: "" };
  const mode = (await fs.stat(inv.path)).mode & 0o777;
  const tmp = `${inv.path}.wat-${process.pid}-${randomBytes(4).toString("hex")}`;
  await fs.writeFile(tmp, was, { mode, flag: "wx" });
  try {
    await fs.rename(tmp, inv.path);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    return { ok: false, message: `Couldn't write ${name}: ${(e as Error).message}` };
  }
  return { ok: true, message: `${name} is back as it was.` };
}

/** Open the page where this kind of key is replaced. Only the sites in KEY_PAGES (and OpenAI's). */
export async function keyPageOpen(args: { site: string }): Promise<ToolOutput<"key_page_open">> {
  const page = pageOfSite(args.site);
  if (!page) return { ok: false, url: "", message: `wat doesn't know where ${args.site} keys are replaced.` };
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "" : "xdg-open";
  if (!opener) return { ok: false, url: page.url, message: "No way to open a browser on this machine." };
  const r = await run(opener, [page.url], { timeout: 8_000 });
  return r.ok ? { ok: true, url: page.url, message: `Opened ${page.site}'s keys page.` } : { ok: false, url: page.url, message: "Could not open the browser." };
}

