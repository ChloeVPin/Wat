/**
 * A repo's history the way wat draws it, and what a git command would do to it. Pure: the node
 * side (node/gitgraph.ts) reads git, read-only; this file turns what was read into rows and
 * lanes, and works out the graph after a command, so every case is tested without a repo and
 * the web demo's simulated machine draws the same thing.
 *
 * What a preview claims is only what the graph shows: commits that would stop being on any
 * branch, remote branch, tag or backup ref ("dropped"), commits a command makes ("new"), names
 * that move, and uncommitted changes a reset throws away. Anything it can't tell from the graph
 * (a target off the page, a remote it has no record of) makes the preview say so instead.
 */
import { parseLine, type Word } from "./risk.ts";

/* ---- The graph ------------------------------------------------------------------------------- */

export type RefKind = "branch" | "remote" | "tag" | "backup";
/** A name on a commit: `main` (branch), `origin/main` (remote), `v1.2` (tag), `wat backup` (one of wat's backup refs). */
export type GraphRef = {
  name: string;
  kind: RefKind;
  sha: string;
  /** when a wat backup was made */
  at?: string;
  /** a branch's upstream (`origin/main`), when it has one */
  upstream?: string;
};
export type GraphCommit = {
  sha: string;
  short: string;
  subject: string;
  author: string;
  /** ISO time it was authored */
  at: string;
  /** full shas, first parent first (a merge has two or more); may name commits outside the window */
  parents: string[];
  /** a remote-tracking branch holds it: origin had it at the last fetch */
  onRemote: boolean;
  /** authored by this clone's user.email */
  mine: boolean;
  /** files it changed */
  files: number;
};
export type GraphWork = {
  /** files with staged changes, files with unstaged ones (a file can be both), untracked files */
  staged: number;
  unstaged: number;
  untracked: number;
  /** tracked files with any uncommitted change, each counted once: what reset --hard throws away */
  changed: number;
  /** the first few of those names */
  files: string[];
  /** in a preview: commits whose changes would come back into your files (counts are then a guess) */
  from?: string[];
};
export type Graph = {
  repo: string;
  repoName: string;
  /** the checked-out branch; "" when HEAD is detached */
  branch: string;
  /** the commit HEAD is on; "" in a repo with no commits */
  head: string;
  /** the branch's upstream (`origin/main`); "" when it has none */
  upstream: string;
  ahead: number;
  behind: number;
  /** newest first, children before parents (git log --topo-order) */
  commits: GraphCommit[];
  refs: GraphRef[];
  /** history goes on below the oldest commit shown */
  more: boolean;
  work: GraphWork;
  stashes: number;
  /** a merge, rebase, cherry-pick, revert or bisect is half done ("" when not) */
  operation: string;
  /** when the remote was last fetched (ISO), "" when never */
  fetchedAt: string;
};

export const EMPTY_WORK: GraphWork = { staged: 0, unstaged: 0, untracked: 0, changed: 0, files: [] };

const SHA = /^[0-9a-f]{4,64}$/i;

/**
 * How many of `commits` (newest first) a drawing needs to show each commit in `matters`, the commit
 * each of those comes off (where its line meets the rest), and `context` rows below that; null
 * when that is all of them anyway, or nothing matters. The rest is "older commits".
 */
export function rowsFor(commits: Pick<GraphCommit, "sha" | "parents">[], matters: Iterable<string>, context = 1): number | null {
  const at = new Map(commits.map((c, i) => [c.sha, i]));
  let last = -1;
  for (const sha of matters) {
    const i = at.get(sha);
    if (i === undefined) continue;
    last = Math.max(last, i);
    for (const p of commits[i]!.parents) last = Math.max(last, at.get(p) ?? -1);
  }
  if (last < 0) return null;
  const keep = last + 1 + Math.max(0, context);
  return keep < commits.length ? keep : null;
}

/** Everything reachable from `tips` through parents, within the commits the graph has. */
export function reachable(g: Pick<Graph, "commits">, tips: Iterable<string>): Set<string> {
  const by = new Map(g.commits.map((c) => [c.sha, c]));
  const seen = new Set<string>();
  const stack = [...tips].filter(Boolean);
  while (stack.length) {
    const s = stack.pop()!;
    if (seen.has(s)) continue;
    seen.add(s);
    const c = by.get(s);
    if (c) stack.push(...c.parents);
  }
  return seen;
}

/** Every ref's tip and HEAD: what keeps a commit in the drawing. */
const tipsOf = (g: Graph) => [g.head, ...g.refs.map((r) => r.sha)];

/* ---- Rows and lanes ---------------------------------------------------------------------------- */

/**
 * One line from a commit to a parent. It leaves the commit in its own lane, travels down `lane`,
 * and goes into the parent's lane on the parent's row (or off the bottom of the page when the
 * parent is older than what is shown).
 */
export type Edge = { from: number; to: number | null; fromCol: number; lane: number; toCol: number; merge: boolean };
export type Layout = { rows: { sha: string; col: number }[]; edges: Edge[]; lanes: number };

/**
 * Lanes for a history drawn newest at the top, like `git log --graph`: each commit sits in the
 * lane its child left open for it, a merge's other parents open lanes of their own, and lanes
 * that meet at a commit close there. `first` (HEAD) gets lane 0 even when newer commits from
 * elsewhere (origin's, a branch's) come above it, so where you are never moves sideways.
 */
export function layout(commits: Pick<GraphCommit, "sha" | "parents">[], first?: string): Layout {
  const slots: (string | null)[] = first && commits.some((c) => c.sha === first) ? [first] : [];
  const rowOf = new Map<string, number>();
  const rows: { sha: string; col: number }[] = [];
  // where each commit sent each parent, so the edge travels down that lane
  const sent: { from: number; parent: string; lane: number; merge: boolean }[] = [];
  const free = (from = 0) => {
    for (let i = from; i < slots.length; i++) if (slots[i] === null) return i;
    for (let i = 0; i < Math.min(from, slots.length); i++) if (slots[i] === null) return i;
    return slots.length;
  };
  let lanes = slots.length;
  commits.forEach((c, r) => {
    let col = slots.indexOf(c.sha);
    if (col < 0) {
      col = free(first ? 1 : 0);
      if (col === slots.length) slots.push(null);
    }
    // other lanes waiting for this same commit end here
    for (let i = 0; i < slots.length; i++) if (i !== col && slots[i] === c.sha) slots[i] = null;
    rowOf.set(c.sha, r);
    rows.push({ sha: c.sha, col });
    const [p0, ...others] = c.parents;
    slots[col] = p0 && !rowOf.has(p0) ? p0 : null;
    // Each line keeps its lane down to the parent, even when another lane waits for the same
    // one: the parent then sits in the leftmost of them (so HEAD's lane never moves) and the
    // others bend into it there. A lane freed early could be handed to a new line still crossed
    // by the old one.
    if (p0) sent.push({ from: r, parent: p0, lane: col, merge: false });
    for (const p of others) {
      let lane = slots.indexOf(p);
      if (lane < 0) {
        lane = free(col + 1);
        if (lane === slots.length) slots.push(null);
        slots[lane] = p;
      }
      sent.push({ from: r, parent: p, lane, merge: true });
    }
    while (slots.length && slots[slots.length - 1] === null) slots.pop();
    lanes = Math.max(lanes, slots.length, col + 1);
  });
  const edges: Edge[] = sent.map((s) => {
    const to = rowOf.get(s.parent);
    return { from: s.from, to: to ?? null, fromCol: rows[s.from]!.col, lane: s.lane, toCol: to === undefined ? s.lane : rows[to]!.col, merge: s.merge };
  });
  return { rows, edges, lanes: Math.max(1, lanes) };
}

/* ---- Reading a revision ------------------------------------------------------------------------ */

/**
 * The commit a revision names, from what the graph has: a sha or its prefix, a branch, remote
 * branch or tag name, HEAD, @{u}, and `~n` / `^` / `^n` after any of them. null when the graph
 * can't tell (a name it doesn't have, a commit older than the window).
 */
export function resolveRev(g: Graph, rev: string): string | null {
  const m = /^(.*?)((?:[~^]\d*)*)$/.exec(rev.trim());
  if (!m) return null;
  let base = m[1]!;
  const steps = m[2]!;
  let sha: string | null = null;
  if (base === "" || base === "HEAD" || base === "@") sha = g.head || null;
  else if (/^@\{(?:u|upstream)\}$/i.test(base) || /^HEAD@\{(?:u|upstream)\}$/i.test(base)) sha = g.upstream ? (g.refs.find((r) => r.kind === "remote" && r.name === g.upstream)?.sha ?? null) : null;
  else {
    base = base.replace(/^refs\/(?:heads|remotes|tags)\//, "");
    const named = g.refs.find((r) => r.name === base && r.kind !== "backup") ?? g.refs.find((r) => r.kind === "remote" && r.name === `${base}`);
    if (named) sha = named.sha;
    else if (SHA.test(base)) {
      const hits = g.commits.filter((c) => c.sha.toLowerCase().startsWith(base.toLowerCase()));
      sha = hits.length === 1 ? hits[0]!.sha : null;
    }
  }
  if (!sha) return null;
  const by = new Map(g.commits.map((c) => [c.sha, c]));
  if (!by.has(sha)) return null;
  for (const s of steps.match(/[~^]\d*/g) ?? []) {
    const n = s.length > 1 ? Number(s.slice(1)) : 1;
    const c = by.get(sha);
    if (!c) return null;
    if (s[0] === "^") {
      if (n === 0) continue;
      sha = c.parents[n - 1] ?? null;
    } else {
      for (let i = 0; i < n && sha; i++) sha = by.get(sha)?.parents[0] ?? null;
    }
    if (!sha || !by.has(sha)) return null;
  }
  return sha;
}

/* ---- What a command would do ------------------------------------------------------------------- */

export type GitOp =
  /** reset --soft / --mixed HEAD~1: the last commit goes, its changes stay (staged or not); wat's own undo keeps a backup ref */
  | { op: "undo"; mode: "soft" | "mixed"; backup?: boolean }
  /** commit --amend: the last commit is replaced by one with the same parent; `only`: staged changes stay out of it (wat's message fix, which keeps a backup ref) */
  | { op: "amend"; message?: string; only?: boolean; backup?: boolean }
  /** wat's discard: a backup ref on the last commit, then the branch goes back one */
  | { op: "discard" }
  | { op: "revert"; rev: string }
  /** reset --hard <rev>: the branch goes to rev, uncommitted changes to tracked files are thrown away */
  | { op: "reset-hard"; rev: string | null; stashFirst?: boolean }
  | { op: "reset"; mode: "soft" | "mixed"; rev: string }
  /** push the current branch to `remote/branch` (its upstream by default); `keep` makes a branch at `at` first, so what the push drops stays somewhere */
  | { op: "push"; force: "no" | "force" | "lease"; remote?: string | null; branch?: string | null; keep?: { name: string; at: string } | null }
  | { op: "pull-rebase"; backup?: boolean }
  | { op: "branch-delete"; names: string[]; force: boolean }
  | { op: "rebase"; onto: string };

export type Fate = "dropped" | "new" | "replaced";
export type Preview = {
  /** false: git would refuse, or the graph can't tell what happens; `summary` says which */
  ok: boolean;
  /** git itself would stop (a push that isn't a fast-forward, a branch that isn't merged) */
  refused?: boolean;
  after: Graph;
  /** commits that leave the drawing (dropped), arrive (new), or are made again as new ones (replaced) */
  fates: Record<string, Fate>;
  /** names that move, are made or go */
  moves: { name: string; kind: RefKind | "head"; from: string | null; to: string | null }[];
  /** uncommitted changes to tracked files it throws away */
  lostWork: number;
  /** plain sentences, each true of this graph */
  summary: string[];
};

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : xs.length === 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const quote = (s: string) => `“${s.length > 48 ? `${s.slice(0, 47).trimEnd()}…` : s}”`;

function refuse(g: Graph, why: string, refused = false): Preview {
  return { ok: false, refused, after: g, fates: {}, moves: [], lostWork: 0, summary: [why] };
}
/** git would do nothing at all: said so, with the graph as it is. */
function noChange(g: Graph, why: string): Preview {
  return { ok: true, after: g, fates: {}, moves: [], lostWork: 0, summary: [why] };
}

/** A commit the command would make. Its sha is a placeholder (`new1`, `new2`, …): git picks the real one. */
function maker() {
  let k = 0;
  return (subject: string, parents: string[], like?: GraphCommit): GraphCommit => ({ sha: `new${++k}`, short: "new", subject, author: like?.author ?? "", at: "", parents, onRemote: false, mine: true, files: like?.files ?? 0 });
}
export const isNew = (sha: string) => sha.startsWith("new");

/** The graph after moving names around and adding commits: commits nothing reaches any more leave. */
function settle(before: Graph, next: Omit<Graph, "commits"> & { commits: GraphCommit[] }, extra: Record<string, Fate> = {}): { after: Graph; fates: Record<string, Fate> } {
  const keep = reachable(next, tipsOf(next as Graph));
  const fates: Record<string, Fate> = { ...extra };
  const commits = next.commits.filter((c) => keep.has(c.sha));
  for (const c of before.commits) if (!keep.has(c.sha) && !fates[c.sha]) fates[c.sha] = "dropped";
  for (const c of commits) if (isNew(c.sha)) fates[c.sha] = "new";
  // what origin has: whatever a remote-tracking ref reaches after the move
  const remote = reachable({ commits }, next.refs.filter((r) => r.kind === "remote").map((r) => r.sha));
  return { after: { ...next, commits: commits.map((c) => ({ ...c, onRemote: remote.has(c.sha) })) } as Graph, fates };
}

function moveRef(refs: GraphRef[], name: string, kind: RefKind, to: string | null): GraphRef[] {
  const out = refs.filter((r) => !(r.name === name && r.kind === kind));
  return to ? [...out, { name, kind, sha: to }] : out;
}
function refMoves(before: Graph, after: Graph): Preview["moves"] {
  const key = (r: GraphRef) => `${r.kind}\0${r.name}`;
  const was = new Map(before.refs.map((r) => [key(r), r]));
  const now = new Map(after.refs.map((r) => [key(r), r]));
  const out: Preview["moves"] = [];
  for (const [k, r] of now) if (was.get(k)?.sha !== r.sha) out.push({ name: r.name, kind: r.kind, from: was.get(k)?.sha ?? null, to: r.sha });
  for (const [k, r] of was) if (!now.has(k)) out.push({ name: r.name, kind: r.kind, from: r.sha, to: null });
  if (before.head !== after.head && !before.branch) out.push({ name: "HEAD", kind: "head", from: before.head || null, to: after.head || null });
  return out;
}

/** Ahead and behind, counted on the graph (exact while both sides are in the window). */
function counts(g: Graph): { ahead: number; behind: number } {
  const up = g.upstream ? g.refs.find((r) => r.kind === "remote" && r.name === g.upstream)?.sha : undefined;
  if (!up || !g.head) return { ahead: 0, behind: 0 };
  const mine = reachable(g, [g.head]);
  const theirs = reachable(g, [up]);
  return { ahead: [...mine].filter((s) => !theirs.has(s) && g.commits.some((c) => c.sha === s)).length, behind: [...theirs].filter((s) => !mine.has(s) && g.commits.some((c) => c.sha === s)).length };
}

/** Moves the checked-out branch (or a detached HEAD) to `to`. */
function moveHead(g: Graph, to: string): Pick<Graph, "head" | "refs"> {
  return { head: to, refs: g.branch ? moveRef(g.refs, g.branch, "branch", to) : g.refs };
}

/** "Sam's" when every one of these commits is by the same someone else; "" otherwise. */
function whose(cs: GraphCommit[]): string {
  const others = [...new Set(cs.filter((c) => !c.mine).map((c) => c.author.split(" ")[0]!).filter(Boolean))];
  return others.length === 1 && cs.every((c) => !c.mine) ? `${others[0]}'s ` : "";
}
const what = (cs: GraphCommit[]) => (cs.length === 1 ? quote(cs[0]!.subject) : n(cs.length, "commit"));
/** “Fix the total”, 2 commits, Rae's commit “Add /healthz”, Rae's 2 commits */
const whoseWhat = (cs: GraphCommit[]) => `${whose(cs)}${whose(cs) && cs.length === 1 ? "commit " : ""}${what(cs)}`;

/** One sentence for the commits a move leaves on no branch at all. */
function dropSummary(before: Graph, fates: Record<string, Fate>): string | null {
  const gone = before.commits.filter((c) => fates[c.sha] === "dropped");
  if (!gone.length) return null;
  return `${whoseWhat(gone)} would be on no branch any more: only git's reflog keeps ${gone.length === 1 ? "it" : "them"}, for a while.`;
}

/**
 * The graph after `op`, and what changed, said plainly. Works only from the graph: a revision it
 * can't place, or a remote it has no record of, comes back as not ok with the reason.
 */
export function simulate(g: Graph, op: GitOp): Preview {
  const top = g.commits.find((c) => c.sha === g.head);
  const newCommit = maker();
  const finish = (next: Graph, summary: (string | null)[], extra: Record<string, Fate> = {}, lostWork = 0): Preview => {
    const s = settle(g, next, extra);
    const after = { ...s.after, ...counts(s.after) };
    return { ok: true, after, fates: s.fates, moves: refMoves(g, after), lostWork, summary: summary.filter((x): x is string => !!x) };
  };
  if (!g.head) return refuse(g, "This repo has no commits yet.");
  if (g.operation && op.op !== "push") return refuse(g, `A ${g.operation} is half done here: git would stop until it is finished or aborted.`, true);

  switch (op.op) {
    case "undo":
    case "discard": {
      if (!top) return refuse(g, "The last commit isn't in the drawing.");
      const parent = top.parents[0];
      if (!parent) return refuse(g, "That is the first commit: there is no commit before it to go back to.", true);
      if (op.op === "discard" && g.work.changed) return refuse(g, "There are uncommitted changes: discarding would throw them away too, so wat won't until they are committed or stashed.", true);
      const backup = op.op === "discard" || op.backup ? [{ name: "wat backup", kind: "backup" as const, sha: top.sha }] : [];
      const moved = moveHead(g, parent);
      const next: Graph = { ...g, ...moved, refs: [...moved.refs, ...backup] };
      if (op.op === "undo") next.work = op.mode === "soft" ? { ...g.work, staged: g.work.staged + top.files, changed: g.work.changed + top.files, from: [top.subject] } : { ...g.work, staged: 0, unstaged: g.work.changed + top.files, changed: g.work.changed + top.files, from: [top.subject] };
      const stays = top.onRemote ? `It stays on ${g.upstream || "the remote"}, so the branch would be behind it.` : null;
      return finish(next, [
        `${g.branch || "HEAD"} would go back to ${quote(g.commits.find((c) => c.sha === parent)?.subject ?? parent.slice(0, 7))}.`,
        op.op === "discard" ? `${quote(top.subject)} and its changes leave your files; a backup ref keeps a copy.` : `The changes in ${quote(top.subject)} stay in your files${op.mode === "soft" ? ", staged" : ""}${backup.length ? ", and a backup ref keeps the commit" : ""}.`,
        stays,
      ]);
    }
    case "amend": {
      if (!top) return refuse(g, "The last commit isn't in the drawing.");
      const made = newCommit(op.message || top.subject, top.parents, top);
      const moved = moveHead(g, made.sha);
      const backup = op.backup ? [{ name: "wat backup", kind: "backup" as const, sha: top.sha }] : [];
      // (what was staged goes into the new commit, unless `only`)
      const work = op.only ? g.work : { ...g.work, staged: 0, changed: g.work.unstaged };
      const next: Graph = { ...g, ...moved, refs: [...moved.refs, ...backup], commits: [made, ...g.commits], work };
      return finish(next, [`${quote(top.subject)} would be replaced by a new commit with the same parent${op.message ? ` and the message ${quote(op.message)}` : ""}.`, top.onRemote ? `${g.upstream || "The remote"} still has the old one: pushing then needs --force.` : null], { [top.sha]: "replaced" });
    }
    case "revert": {
      const sha = resolveRev(g, op.rev);
      const target = sha ? g.commits.find((c) => c.sha === sha) : undefined;
      if (!target) return refuse(g, `wat can't find ${op.rev} in the history it read.`);
      if (target.parents.length > 1) return refuse(g, "That is a merge: git needs to be told which side to keep (-m).", true);
      const made = newCommit(`Revert "${target.subject}"`, [g.head], target);
      return finish({ ...g, ...moveHead(g, made.sha), commits: [made, ...g.commits] }, [`A new commit on top would undo ${quote(target.subject)}. Nothing is taken out of the history.`]);
    }
    case "reset":
    case "reset-hard": {
      const rev = op.op === "reset" ? op.rev : (op.rev ?? "HEAD");
      const sha = resolveRev(g, rev);
      if (!sha || !g.commits.some((c) => c.sha === sha)) return refuse(g, `wat can't find ${rev} in the history it read.`);
      const hard = op.op === "reset-hard";
      const stash = hard && !!op.stashFirst;
      const dirty = g.work.changed;
      const lost = hard && !stash ? dirty : 0;
      const kept = reachable(g, [sha]);
      const off = g.commits.filter((c) => reachable(g, [g.head]).has(c.sha) && !kept.has(c.sha));
      const back = off.length;
      const offFiles = off.reduce((t, c) => t + c.files, 0);
      const soft = op.op === "reset" && op.mode === "soft";
      // (file counts after a soft or mixed reset are an upper bound: two commits may touch the same file)
      const from = off.length ? { from: off.map((c) => c.subject) } : {};
      const work: GraphWork = hard ? { ...g.work, staged: 0, unstaged: 0, changed: 0, files: [] } : soft ? { ...g.work, staged: g.work.staged + offFiles, changed: dirty + offFiles, ...from } : { ...g.work, staged: 0, unstaged: dirty + offFiles, changed: dirty + offFiles, ...from };
      const next: Graph = { ...g, ...moveHead(g, sha), work, stashes: g.stashes + (stash && dirty ? 1 : 0) };
      const p = finish(next, [
        sha === g.head ? null : `${g.branch || "HEAD"} would go to ${quote(g.commits.find((c) => c.sha === sha)!.subject)}${back ? `, taking ${n(back, "commit")} off it` : ""}.`,
        hard ? (stash && dirty ? "Your uncommitted changes go into a stash first: git stash pop brings them back." : dirty ? `Uncommitted changes in ${n(dirty, "file")} would be thrown away. git keeps no copy of those.` : "There are no uncommitted changes to lose.") : back ? `The changes in ${back === 1 ? "that commit" : `those ${back} commits`} stay in your files${soft ? ", staged" : ""}.` : null,
        g.work.untracked && hard ? `${n(g.work.untracked, "untracked file")} would stay: reset doesn't touch them.` : null,
      ], {}, lost);
      const d = dropSummary(g, p.fates);
      if (d) p.summary.splice(1, 0, d);
      return p;
    }
    case "push": {
      const remoteName = op.remote ?? (g.upstream ? g.upstream.split("/")[0]! : "origin");
      const branch = op.branch ?? (g.upstream ? g.upstream.slice(remoteName.length + 1) : g.branch);
      if (!g.branch && !op.branch) return refuse(g, "HEAD isn't on a branch, so a push has to name where it goes.", true);
      const name = `${remoteName}/${branch}`;
      const there = g.refs.find((r) => r.kind === "remote" && r.name === name);
      const mine = reachable(g, [g.head]);
      const theirs = there ? reachable(g, [there.sha]) : new Set<string>();
      const only = there ? g.commits.filter((c) => theirs.has(c.sha) && !mine.has(c.sha)) : [];
      // (to a name the clone has no record of, what any remote branch has already isn't new up there)
      const going = g.commits.filter((c) => mine.has(c.sha) && !theirs.has(c.sha) && (there || !c.onRemote));
      if (op.force === "no" && only.length) return refuse(g, `${name} has ${n(only.length, "commit")} this branch doesn't: git would refuse the push (not a fast-forward).`, true);
      if (there && there.sha === g.head) return noChange(g, `${name} already has everything here: there is nothing to push.`);
      let refs = moveRef(g.refs, name, "remote", g.head);
      let kept = new Set<string>();
      if (op.keep) {
        const at = resolveRev(g, op.keep.at);
        if (!at) return refuse(g, `wat can't find ${op.keep.at} in the history it read.`);
        if (g.refs.some((r) => r.kind === "branch" && r.name === op.keep!.name)) return refuse(g, `There is already a branch called ${op.keep.name}: git branch would stop there.`, true);
        refs = moveRef(refs, op.keep.name, "branch", at);
        kept = reachable(g, [at]);
      }
      const saved = only.filter((c) => kept.has(c.sha));
      const next: Graph = { ...g, refs };
      const p = finish(next, [
        going.length ? `${n(going.length, "commit")}${going.every((c) => c.mine) ? " of yours" : ""} would go up to ${name}.` : there ? `${name} would be moved to this branch's commit.` : `${name} would be made, at this branch's commit.`,
        !there ? `This clone has no record of ${name}, so wat can't see what is there now.` : null,
        saved.length ? `${whoseWhat(saved)} would leave ${name} and stay here, on a new branch ${op.keep!.name}.` : null,
        op.force === "lease" && only.length > saved.length ? `--force-with-lease only stops the push if ${name} changed after your last fetch. Your clone has already fetched ${only.length - saved.length === 1 ? "that commit" : "those commits"}, so the lease would let it through.` : null,
      ]);
      const gone = only.filter((c) => !kept.has(c.sha));
      if (gone.length) {
        const held = gone.filter((c) => p.fates[c.sha] !== "dropped");
        p.summary.splice(1, 0, `${whoseWhat(gone)} would be gone from ${name}${held.length ? ` (${held.length === gone.length ? `a branch here still has ${gone.length === 1 ? "it" : "them"}` : `a branch here still has ${held.length}`})` : ""}.`);
      }
      return p;
    }
    case "pull-rebase": {
      const up = g.upstream ? g.refs.find((r) => r.kind === "remote" && r.name === g.upstream) : undefined;
      if (!up) return refuse(g, "This branch has no upstream to pull from.", true);
      const mine = reachable(g, [g.head]);
      const theirs = reachable(g, [up.sha]);
      const local = g.commits.filter((c) => mine.has(c.sha) && !theirs.has(c.sha)).reverse();
      const incoming = g.commits.filter((c) => theirs.has(c.sha) && !mine.has(c.sha));
      if (!incoming.length) return noChange(g, `Up to date with ${g.upstream} as of your last fetch. A pull fetches first, so it may still bring something in.`);
      if (g.work.changed) return refuse(g, "There are uncommitted changes: git pull --rebase would stop until they are committed or stashed.", true);
      let tip = up.sha;
      const made: GraphCommit[] = [];
      const fates: Record<string, Fate> = {};
      for (const c of local) {
        if (c.parents.length > 1) continue;
        const r = newCommit(c.subject, [tip], c);
        made.unshift(r);
        tip = r.sha;
        fates[c.sha] = "replaced";
      }
      const backup = op.backup && local.length ? [{ name: "wat backup", kind: "backup" as const, sha: g.head }] : [];
      const next: Graph = { ...g, ...moveHead(g, tip), refs: [...moveHead(g, tip).refs, ...backup], commits: [...made, ...g.commits] };
      return finish(next, [`${n(incoming.length, "commit")} from ${g.upstream} would come in.`, local.length ? `Your ${n(local.length, "commit")} would be made again on top of them, with new ids.` : "Your branch just moves forward: you have nothing of your own to replay.", backup.length ? "A backup ref keeps your commits as they were." : null], fates);
    }
    case "branch-delete": {
      let refs = g.refs;
      const said: string[] = [];
      for (const name of op.names) {
        const ref = g.refs.find((r) => r.kind === "branch" && r.name === name);
        if (!ref) return refuse(g, `There is no branch called ${name} in what wat read.`, true);
        if (name === g.branch) return refuse(g, `${name} is checked out: git won't delete the branch you are on.`, true);
        if (!op.force) {
          // git's rule: merged into the branch's upstream when it has one (and the clone has it), else into HEAD
          const up = ref.upstream ? g.refs.find((r) => r.kind === "remote" && r.name === ref.upstream) : undefined;
          if (!reachable(g, [up?.sha ?? g.head]).has(ref.sha)) return refuse(g, `${name} isn't merged into ${up ? up.name : g.branch || "HEAD"}: git branch -d would refuse (-D deletes it anyway).`, true);
        }
        refs = refs.filter((r) => r !== ref);
        said.push(name);
      }
      const p = finish({ ...g, refs }, [`${list(said)} would go. ${said.length === 1 ? "Its" : "Their"} commits stay wherever another branch has them.`]);
      const d = dropSummary(g, p.fates);
      if (d) p.summary.push(d);
      return p;
    }
    case "rebase": {
      const onto = resolveRev(g, op.onto);
      if (!onto) return refuse(g, `wat can't find ${op.onto} in the history it read.`);
      if (g.work.changed) return refuse(g, "There are uncommitted changes: git rebase would stop until they are committed or stashed.", true);
      const base = reachable(g, [onto]);
      const mine = g.commits.filter((c) => reachable(g, [g.head]).has(c.sha) && !base.has(c.sha)).reverse();
      if (!mine.length) return finish({ ...g, ...moveHead(g, onto) }, [`${g.branch || "HEAD"} has nothing ${op.onto} lacks: it would just move to ${op.onto}.`]);
      let tip = onto;
      const made: GraphCommit[] = [];
      const fates: Record<string, Fate> = {};
      for (const c of mine) {
        if (c.parents.length > 1) continue;
        const r = newCommit(c.subject, [tip], c);
        made.unshift(r);
        tip = r.sha;
        fates[c.sha] = "replaced";
      }
      const pushed = mine.filter((c) => c.onRemote);
      return finish({ ...g, ...moveHead(g, tip), commits: [...made, ...g.commits] }, [`Your ${n(mine.length, "commit")} would be made again on top of ${op.onto}, with new ids.`, pushed.length ? `${n(pushed.length, "of them is", "of them are")} already on ${g.upstream || "the remote"}: pushing afterwards needs --force.` : null], fates);
    }
  }
}

/* ---- From a command line to an op ------------------------------------------------------------- */

/** Flags and the words that aren't flags, for one git subcommand's arguments. */
function argsOf(words: Word[]) {
  const flags = new Set<string>();
  const pos: string[] = [];
  /** words after `--` (paths, for most commands) */
  const after: string[] = [];
  let dashdash = false;
  for (const w of words) {
    if (dashdash) after.push(w.value);
    else if (w.value === "--") dashdash = true;
    else if (/^--[\w-]+(=.*)?$/.test(w.value)) flags.add(w.value.split("=")[0]!);
    else if (/^-[A-Za-z]+$/.test(w.value)) for (const ch of w.value.slice(1)) flags.add(`-${ch}`);
    else pos.push(w.value);
  }
  return { flags, pos, after };
}

/**
 * The git command a line runs, as an op the simulator understands: the first git command in it
 * that changes history (`git reset --hard HEAD~2`, `git push -f origin main`, `git commit --amend`,
 * `git pull --rebase`, `git branch -d x`, `git rebase main`, `git revert abc123`). null for any
 * other line, or a git command that doesn't move commits or names (status, log, add, fetch...).
 */
export function gitOpOf(line: string): { op: GitOp; segment: string } | null {
  const { segments } = parseLine(line);
  let stashed = false;
  // `git branch keep origin/main && git push --force`: the push keeps what it drops on that branch
  let keep: { name: string; at: string } | null = null;
  for (const s of segments) {
    let words = s.words.filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w.raw));
    while (words[0] && ["sudo", "env", "command", "time", "nohup"].includes(words[0].value)) words = words.slice(1);
    if (words[0]?.value !== "git") continue;
    // git's own options before the subcommand (-C dir, -c key=value, --no-pager)
    let i = 1;
    while (i < words.length && words[i]!.value.startsWith("-")) i += words[i]!.value === "-C" || words[i]!.value === "-c" ? 2 : 1;
    const sub = words[i]?.value;
    const rest = words.slice(i + 1);
    const { flags, pos, after } = argsOf(rest);
    const segment = line.slice(s.start, s.end).trim();
    if (sub === "stash" && (!pos[0] || pos[0] === "push" || pos[0] === "save")) {
      stashed = true;
      continue;
    }
    if (sub === "reset") {
      // `git reset [<rev>] [--] <path>…` unstages files: it moves nothing
      if (after.length || pos.length > 1) return null;
      if (flags.has("--hard")) return { op: { op: "reset-hard", rev: pos[0] ?? null, stashFirst: stashed }, segment };
      if (flags.has("--keep") || flags.has("--merge") || flags.has("-p") || flags.has("--patch") || !pos[0]) return null;
      return { op: { op: "reset", mode: flags.has("--soft") ? "soft" : "mixed", rev: pos[0] }, segment };
    }
    if (sub === "commit" && flags.has("--amend")) {
      const mi = rest.findIndex((w) => w.value === "-m" || w.value === "--message");
      return { op: { op: "amend", message: mi >= 0 ? rest[mi + 1]?.value : undefined }, segment };
    }
    if (sub === "revert" && pos[0] && !flags.has("--abort") && !flags.has("--continue")) return { op: { op: "revert", rev: pos[0] }, segment };
    if (sub === "push") {
      if (flags.has("--delete") || flags.has("-d") || flags.has("--tags") || flags.has("--all") || flags.has("--mirror")) return null;
      const lease = [...flags].some((f) => f === "--force-with-lease");
      const force = flags.has("--force") || flags.has("-f") || pos.slice(1).some((p) => p.startsWith("+"));
      const spec = pos[1]?.replace(/^\+/, "");
      const dst = spec ? (spec.includes(":") ? spec.split(":")[1]! : spec) : null;
      return { op: { op: "push", force: force ? "force" : lease ? "lease" : "no", remote: pos[0] ?? null, branch: dst && dst !== "HEAD" ? dst.replace(/^refs\/heads\//, "") : null, keep }, segment };
    }
    if (sub === "pull" && (flags.has("--rebase") || flags.has("-r"))) return { op: { op: "pull-rebase" }, segment };
    if (sub === "branch") {
      // (-r: remote-tracking names, which only say what origin had)
      if (flags.has("-r") || flags.has("--remotes")) continue;
      if ((flags.has("-d") || flags.has("-D") || flags.has("--delete")) && pos.length) return { op: { op: "branch-delete", names: pos, force: flags.has("-D") || flags.has("--force") || flags.has("-f") }, segment };
      if (flags.size === 0 && pos.length === 2) keep = { name: pos[0]!, at: pos[1]! };
      continue;
    }
    if (sub === "rebase") {
      if (["--abort", "--continue", "--skip", "--quit", "-i", "--interactive", "--onto", "--root", "--edit-todo"].some((f) => flags.has(f)) || pos.length > 1) return null;
      return { op: { op: "rebase", onto: pos[0] ?? "@{u}" }, segment };
    }
  }
  return null;
}

/** What one of wat's own git buttons does, as an op (null for one that moves no commits). */
export function opOfTool(tool: string, args: Record<string, unknown>): GitOp | null {
  switch (tool) {
    case "git_undo_commit":
      return args.mode === "amend-message" ? { op: "amend", message: String(args.message ?? ""), only: true, backup: true } : { op: "undo", mode: args.mode === "soft" ? "soft" : "mixed", backup: true };
    case "git_discard_last": return { op: "discard" };
    case "git_revert": return typeof args.sha === "string" ? { op: "revert", rev: args.sha } : null;
    case "git_pull_rebase": return { op: "pull-rebase", backup: true };
    case "git_push": return { op: "push", force: "no" };
    default: return null;
  }
}

/** A preview for a command line on this graph, or null when the line moves no commits. */
export function previewCommand(g: Graph, line: string): (Preview & { op: GitOp; segment: string }) | null {
  const found = gitOpOf(line);
  return found ? { ...simulate(g, found.op), ...found } : null;
}
