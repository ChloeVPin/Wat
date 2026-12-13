/**
 * The drawing's history and its previews. The pure half is tested on hand-made graphs; then every
 * preview is held to real git: read a scratch repo, preview a command, run the command, read the
 * repo again, and the preview must match what git did (names, commits, parents, what origin has).
 */
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { gitOpOf, isNew, layout, opOfTool, previewCommand, resolveRev, rowsFor, simulate, type Graph, type GraphCommit, type GraphRef, type Preview } from "../src/gitgraph.ts";
import { readGraph, workOf } from "../src/node/gitgraph.ts";
import { createGuardedNodeTools, createNodeTools } from "../src/node/index.ts";
import { TOOLS } from "../src/specs.ts";
import { commit, makeRepo, sandbox, sh, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });

/* ---- hand-made graphs ---- */

const C = (sha: string, parents: string[], more: Partial<GraphCommit> = {}): GraphCommit => ({
  sha, short: sha.slice(0, 7), subject: `subject ${sha.slice(0, 4)}`, author: "Sam Doe", at: "2026-12-13T10:00:00Z", parents, onRemote: false, mine: true, files: 1, ...more,
});
const R = (name: string, kind: GraphRef["kind"], sha: string): GraphRef => ({ name, kind, sha });
const G = (commits: GraphCommit[], refs: GraphRef[], more: Partial<Graph> = {}): Graph => ({
  repo: "/code/api", repoName: "api", branch: "main", head: commits.find((c) => refs.some((r) => r.kind === "branch" && r.name === "main" && r.sha === c.sha))?.sha ?? commits[0]!.sha,
  upstream: "origin/main", ahead: 0, behind: 0, commits, refs, more: false,
  work: { staged: 0, unstaged: 0, untracked: 0, changed: 0, files: [] }, stashes: 0, operation: "", fetchedAt: "2026-12-13T09:55:00Z", ...more,
});

// base ← m1 ← m2 (main, HEAD); base ← r1 ← r2 (origin/main, Rae's)
const BASE = "bbbb0000", M1 = "aaaa1111", M2 = "aaaa2222", R1 = "cccc1111", R2 = "cccc2222";
const rae = { author: "Rae Lin", mine: false, onRemote: true };
const diverged = (more: Partial<Graph> = {}) => G(
  [C(R2, [R1], { ...rae, subject: "Add /healthz" }), C(R1, [BASE], { ...rae, subject: "Rename orders.total" }), C(M2, [M1], { subject: "Retry with backoff" }), C(M1, [BASE], { subject: "Add webhook retries" }), C(BASE, ["9999ffff"], { onRemote: true, subject: "base" })],
  [R("main", "branch", M2), R("origin/main", "remote", R2)],
  { ahead: 2, behind: 2, more: true, ...more },
);

describe("layout", () => {
  it("draws a straight history in one lane", () => {
    const l = layout([C("a1", ["a2"]), C("a2", ["a3"]), C("a3", ["a4"])], "a1");
    expect(l.rows.map((r) => r.col)).toEqual([0, 0, 0]);
    expect(l.lanes).toBe(1);
    expect(l.edges).toEqual([
      { from: 0, to: 1, fromCol: 0, lane: 0, toCol: 0, merge: false },
      { from: 1, to: 2, fromCol: 0, lane: 0, toCol: 0, merge: false },
      // a3's parent is older than the page: the line runs off the bottom
      { from: 2, to: null, fromCol: 0, lane: 0, toCol: 0, merge: false },
    ]);
  });

  it("keeps HEAD in lane 0 when origin's newer commits come first, and the lines meet at the fork", () => {
    const g = diverged();
    const l = layout(g.commits, g.head);
    expect(Object.fromEntries(l.rows.map((r) => [r.sha, r.col]))).toEqual({ [R2]: 1, [R1]: 1, [M2]: 0, [M1]: 0, [BASE]: 0 });
    expect(l.lanes).toBe(2);
    // Rae's line comes down lane 1 and bends into the fork's lane 0
    expect(l.edges.find((e) => e.from === 1)).toEqual({ from: 1, to: 4, fromCol: 1, lane: 1, toCol: 0, merge: false });
    expect(l.edges.find((e) => e.from === 3)).toEqual({ from: 3, to: 4, fromCol: 0, lane: 0, toCol: 0, merge: false });
  });

  it("never gives a new line a lane another line still runs down", () => {
    // x1 and y1 both come from base; z1 (a third tip) arrives between them
    const l = layout([C("a0", ["c1"]), C("b0", ["c1"]), C("e0", ["f0"]), C("c1", ["d0"]), C("f0", ["d0"]), C("d0", [])], "a0");
    const busy = (lane: number, row: number) => l.edges.some((e) => e.lane === lane && e.from < row && (e.to ?? Infinity) > row);
    for (const [row, r] of l.rows.entries()) expect(busy(r.col, row), `row ${row} sits on a line`).toBe(false);
  });

  it("opens a lane for a merge's other parent and closes it at that parent", () => {
    // m merges side (s1) into main (p1); both come from base
    const l = layout([C("aa00", ["bb00", "cc00"]), C("cc00", ["dd00"]), C("bb00", ["dd00"]), C("dd00", [])], "aa00");
    expect(l.rows.map((r) => r.col)).toEqual([0, 1, 0, 0]);
    expect(l.edges.filter((e) => e.merge)).toEqual([{ from: 0, to: 1, fromCol: 0, lane: 1, toCol: 1, merge: true }]);
    expect(l.lanes).toBe(2);
  });
});

describe("rowsFor", () => {
  const line = ["a1", "a2", "a3", "a4", "a5", "a6", "a7"].map((sha, i, all) => C(sha, all[i + 1] ? [all[i + 1]!] : []));
  it("draws down to the commit a changed one comes off, and one more", () => {
    // a2 matters; it comes off a3; one row of context: a1..a4
    expect(rowsFor(line, ["a2"])).toBe(4);
    expect(rowsFor(line, ["a2"], 0)).toBe(3);
    expect(rowsFor(line, ["a1", "a2"], 2)).toBe(5);
  });
  it("Rae's commits on origin: down to the fork where her line meets yours", () => {
    const g = diverged();
    // R1 comes off BASE (row 4), the last row already
    expect(rowsFor(g.commits, [R2, R1])).toBeNull();
    const longer = [...g.commits.slice(0, 4), C(BASE, ["b1"], { onRemote: true }), C("b1", ["b2"]), C("b2", ["b3"]), C("b3", [])];
    expect(rowsFor(longer, [R2, R1, M2])).toBe(6);
  });
  it("null when nothing in the drawing matters, or everything does", () => {
    expect(rowsFor(line, [])).toBeNull();
    expect(rowsFor(line, ["zz99"])).toBeNull();
    expect(rowsFor(line, ["a6"])).toBeNull();
  });
});

describe("resolveRev", () => {
  const g = diverged();
  it.each([
    ["HEAD", M2], ["@", M2], ["main", M2], ["refs/heads/main", M2], ["origin/main", R2], ["@{u}", R2], ["@{upstream}", R2],
    ["HEAD~1", M1], ["HEAD^", M1], ["HEAD~2", BASE], ["main^1^1", BASE], ["origin/main~2", BASE], ["aaaa2", M2], ["cccc1111", R1],
  ])("%s", (rev, sha) => expect(resolveRev(g, rev)).toBe(sha));
  it.each([["aaaa"], ["nope"], ["HEAD~3"], ["HEAD^2"], ["v1.0"]])("%s: the graph can't tell", (rev) => expect(resolveRev(g, rev)).toBeNull());
});

describe("gitOpOf", () => {
  it.each([
    ["git reset --hard HEAD~2", { op: "reset-hard", rev: "HEAD~2", stashFirst: false }],
    ["git reset --hard", { op: "reset-hard", rev: null, stashFirst: false }],
    ["git stash && git reset --hard origin/main", { op: "reset-hard", rev: "origin/main", stashFirst: true }],
    ["git reset --soft HEAD~1", { op: "reset", mode: "soft", rev: "HEAD~1" }],
    ["git reset HEAD~1", { op: "reset", mode: "mixed", rev: "HEAD~1" }],
    ["git commit --amend -m 'Fix the total'", { op: "amend", message: "Fix the total" }],
    ["git commit --amend --no-edit", { op: "amend", message: undefined }],
    ["git revert abc1234", { op: "revert", rev: "abc1234" }],
    ["git push --force", { op: "push", force: "force", remote: null, branch: null, keep: null }],
    ["git push -fu origin main", { op: "push", force: "force", remote: "origin", branch: "main", keep: null }],
    ["git push origin +main", { op: "push", force: "force", remote: "origin", branch: "main", keep: null }],
    ["git push --force-with-lease origin HEAD:refs/heads/main", { op: "push", force: "lease", remote: "origin", branch: "main", keep: null }],
    ["GIT_TRACE=1 sudo git -C /code/api -c core.x=y push -f", { op: "push", force: "force", remote: null, branch: null, keep: null }],
    ["git push", { op: "push", force: "no", remote: null, branch: null, keep: null }],
    ["git branch rae-keep origin/main && git push --force-with-lease", { op: "push", force: "lease", remote: null, branch: null, keep: { name: "rae-keep", at: "origin/main" } }],
    ["git pull --rebase", { op: "pull-rebase" }],
    ["git branch -D spike old", { op: "branch-delete", names: ["spike", "old"], force: true }],
    ["git branch -d done", { op: "branch-delete", names: ["done"], force: false }],
    ["git rebase main", { op: "rebase", onto: "main" }],
    ["git rebase", { op: "rebase", onto: "@{u}" }],
  ])("%s", (line, op) => expect(gitOpOf(line)?.op).toEqual(op));

  it.each([
    ["git status"], ["git log --oneline"], ["git fetch"], ["git reset"], ["git reset -- src/a.ts"], ["git reset HEAD src/a.ts"],
    ["git reset --hard -- x"], ["git rebase -i HEAD~3"], ["git rebase --onto main a b"], ["git rebase --continue"], ["git branch -r -d origin/x"],
    ["git push --delete origin x"], ["git push --tags"], ["git pull"], ["ls -la"], ["echo 'git push -f'"], ["git stash pop"],
  ])("%s moves nothing the drawing shows", (line) => expect(gitOpOf(line)).toBeNull());

  it("gives the segment that does it", () => {
    expect(gitOpOf("npm test && git push -f origin main; echo done")?.segment).toBe("git push -f origin main");
  });

  it("maps wat's own buttons", () => {
    expect(opOfTool("git_undo_commit", { repo: "/r", mode: "soft" })).toEqual({ op: "undo", mode: "soft", backup: true });
    expect(opOfTool("git_undo_commit", { repo: "/r", mode: "amend-message", message: "x" })).toEqual({ op: "amend", message: "x", only: true, backup: true });
    expect(opOfTool("git_discard_last", { repo: "/r" })).toEqual({ op: "discard" });
    expect(opOfTool("git_pull_rebase", { repo: "/r" })).toEqual({ op: "pull-rebase", backup: true });
    expect(opOfTool("ports_list", {})).toBeNull();
  });
});

describe("simulate", () => {
  it("a force push drops what only origin had, and says whose", () => {
    const p = previewCommand(diverged(), "git push --force")!;
    expect(p.ok).toBe(true);
    expect(p.fates).toEqual({ [R1]: "dropped", [R2]: "dropped" });
    expect(p.moves).toEqual([{ name: "origin/main", kind: "remote", from: R2, to: M2 }]);
    expect(p.after.commits.map((c) => c.sha)).toEqual([M2, M1, BASE]);
    expect(p.after.commits.every((c) => c.onRemote)).toBe(true);
    expect(p.summary).toEqual(["2 commits of yours would go up to origin/main.", "Rae's 2 commits would be gone from origin/main."]);
  });

  it("names one lost commit by its subject", () => {
    const g = diverged();
    g.commits = g.commits.filter((c) => c.sha !== R2);
    g.refs = [R("main", "branch", M2), R("origin/main", "remote", R1)];
    expect(previewCommand(g, "git push -f")!.summary[1]).toBe("Rae's commit “Rename orders.total” would be gone from origin/main.");
  });

  it("the lease lets it through when the clone has already fetched them", () => {
    const p = previewCommand(diverged(), "git push --force-with-lease")!;
    expect(p.fates).toEqual({ [R1]: "dropped", [R2]: "dropped" });
    expect(p.summary).toContain("--force-with-lease only stops the push if origin/main changed after your last fetch. Your clone has already fetched those commits, so the lease would let it through.");
  });

  it("keeping a branch first keeps them", () => {
    const p = previewCommand(diverged(), "git branch rae-keep origin/main && git push --force-with-lease")!;
    expect(p.fates).toEqual({});
    expect(p.after.refs).toContainEqual(R("rae-keep", "branch", R2));
    expect(p.summary).toEqual(["2 commits of yours would go up to origin/main.", "Rae's 2 commits would leave origin/main and stay here, on a new branch rae-keep."]);
    expect(previewCommand(diverged(), "git branch main origin/main && git push -f")!.refused).toBe(true);
  });

  it("a plain push that isn't a fast-forward is refused; one that is says what goes up", () => {
    expect(previewCommand(diverged(), "git push")).toMatchObject({ ok: false, refused: true, summary: ["origin/main has 2 commits this branch doesn't: git would refuse the push (not a fast-forward)."] });
    const g = diverged();
    g.commits = g.commits.filter((c) => c.sha !== R1 && c.sha !== R2);
    g.refs = [R("main", "branch", M2), R("origin/main", "remote", BASE)];
    const p = previewCommand(g, "git push")!;
    expect(p).toMatchObject({ ok: true, fates: {}, summary: ["2 commits of yours would go up to origin/main."] });
    expect(p.after).toMatchObject({ ahead: 0, behind: 0 });
    expect(previewCommand(p.after, "git push")!.summary).toEqual(["origin/main already has everything here: there is nothing to push."]);
  });

  it("reset --hard counts each changed file once and leaves untracked files", () => {
    const g = diverged({ work: { staged: 2, unstaged: 2, untracked: 1, changed: 3, files: ["a", "b", "c"] } });
    const p = previewCommand(g, "git reset --hard HEAD~2")!;
    expect(p.lostWork).toBe(3);
    expect(p.fates).toEqual({ [M1]: "dropped", [M2]: "dropped" });
    expect(p.after.work).toMatchObject({ staged: 0, unstaged: 0, changed: 0, untracked: 1 });
    expect(p.summary).toEqual([
      "main would go to “base”, taking 2 commits off it.",
      "2 commits would be on no branch any more: only git's reflog keeps them, for a while.",
      "Uncommitted changes in 3 files would be thrown away. git keeps no copy of those.",
      "1 untracked file would stay: reset doesn't touch them.",
    ]);
    const stashed = previewCommand(g, "git stash && git reset --hard HEAD~2")!;
    expect(stashed.lostWork).toBe(0);
    expect(stashed.after.stashes).toBe(1);
    expect(stashed.summary).toContain("Your uncommitted changes go into a stash first: git stash pop brings them back.");
  });

  it("undo keeps the changes; wat's undo and discard keep a backup ref", () => {
    const p = simulate(diverged(), { op: "undo", mode: "soft", backup: true });
    expect(p.after.head).toBe(M1);
    expect(p.fates).toEqual({});
    expect(p.after.refs).toContainEqual(R("wat backup", "backup", M2));
    expect(p.after.work).toMatchObject({ staged: 1, changed: 1, from: ["Retry with backoff"] });
    expect(simulate(diverged(), { op: "undo", mode: "mixed" }).fates).toEqual({ [M2]: "dropped" });
    expect(simulate(diverged({ work: { staged: 0, unstaged: 1, untracked: 0, changed: 1, files: ["x"] } }), { op: "discard" })).toMatchObject({ ok: false, refused: true });
  });

  it("amend replaces the commit; on origin already, it says a push needs --force", () => {
    const g = diverged();
    const p = previewCommand(g, "git commit --amend -m 'Retry webhooks with backoff'")!;
    expect(p.fates).toEqual({ [M2]: "replaced", new1: "new" });
    expect(p.after.commits[0]).toMatchObject({ sha: "new1", subject: "Retry webhooks with backoff", parents: [M1] });
    const pushed = G([C("aaaa3333", [BASE], { onRemote: true }), C(BASE, [], { onRemote: true })], [R("main", "branch", "aaaa3333"), R("origin/main", "remote", "aaaa3333")]);
    expect(previewCommand(pushed, "git commit --amend --no-edit")!.summary[1]).toBe("origin/main still has the old one: pushing then needs --force.");
  });

  it("pull --rebase and rebase replay yours on top with new ids", () => {
    for (const line of ["git pull --rebase", "git rebase origin/main", "git rebase"]) {
      const p = previewCommand(diverged(), line)!;
      expect(p.ok, line).toBe(true);
      expect(p.fates).toEqual({ [M1]: "replaced", [M2]: "replaced", new1: "new", new2: "new" });
      expect(p.after.commits.slice(0, 2).map((c) => [c.subject, c.parents])).toEqual([["Retry with backoff", ["new1"]], ["Add webhook retries", [R2]]]);
      expect(p.after).toMatchObject({ head: "new2", ahead: 2, behind: 0 });
    }
    expect(previewCommand(diverged({ work: { staged: 1, unstaged: 0, untracked: 0, changed: 1, files: ["x"] } }), "git pull --rebase")).toMatchObject({ ok: false, refused: true });
  });

  it("branch -d refuses an unmerged branch; -D says what is lost", () => {
    const g = diverged();
    g.refs.push(R("spike", "branch", R2));
    g.refs = g.refs.filter((r) => r.kind !== "remote");
    g.upstream = "";
    expect(previewCommand(g, "git branch -d spike")).toMatchObject({ ok: false, refused: true });
    const p = previewCommand(g, "git branch -D spike")!;
    expect(p.fates).toEqual({ [R1]: "dropped", [R2]: "dropped" });
    expect(p.summary).toEqual(["spike would go. Its commits stay wherever another branch has them.", "Rae's 2 commits would be on no branch any more: only git's reflog keeps them, for a while."]);
    expect(previewCommand(g, "git branch -d main")).toMatchObject({ ok: false, refused: true });
  });

  it("stops at what it can't see", () => {
    expect(previewCommand(diverged(), "git reset --hard v1.0")).toMatchObject({ ok: false, refused: false, summary: ["wat can't find v1.0 in the history it read."] });
    expect(previewCommand(diverged({ operation: "rebase" }), "git reset --hard HEAD~1")).toMatchObject({ ok: false, refused: true });
    const merge = G([C("eeee0000", [M2, R2]), ...diverged().commits], [R("main", "branch", "eeee0000")]);
    expect(previewCommand(merge, "git revert HEAD")).toMatchObject({ ok: false, refused: true });
    expect(previewCommand(diverged(), "git push --force other main")!.summary).toContain("This clone has no record of other/main, so wat can't see what is there now.");
  });

  it("never changes the graph it was given", () => {
    const g = diverged();
    const copy = JSON.parse(JSON.stringify(g));
    for (const line of ["git push -f", "git reset --hard HEAD~2", "git pull --rebase", "git commit --amend", "git branch x origin/main && git push -f"]) previewCommand(g, line);
    expect(g).toEqual(copy);
  });
});

/* ---- real git ---- */

/** repo with a bare origin, main pushed and tracking */
function repoWithRemote(name: string) {
  const repo = makeRepo(sb.root, name);
  const remote = path.join(sb.base, `${name}.git`);
  sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
  sh(repo, "git", "remote", "add", "origin", remote);
  sh(repo, "git", "push", "-q", "-u", "origin", "main");
  return { repo, remote };
}

/** Your 2 commits, and Rae's 2 that reached origin first (already fetched): the force-push story. */
function divergedRepo(name: string) {
  const { repo, remote } = repoWithRemote(name);
  commit(repo, "base.txt", "b", "base work");
  sh(repo, "git", "push", "-q");
  const other = path.join(sb.base, `${name}-rae`);
  sh(sb.base, "git", "clone", "-q", remote, other);
  sh(other, "git", "config", "user.name", "Rae Lin");
  sh(other, "git", "config", "user.email", "rae@example.com");
  commit(other, "r1.txt", "1", "Rename orders.total");
  commit(other, "r2.txt", "2", "Add /healthz");
  sh(other, "git", "push", "-q");
  commit(repo, "m1.txt", "1", "Add webhook retries");
  commit(repo, "m2.txt", "2", "Retry with backoff");
  sh(repo, "git", "fetch", "-q");
  return { repo, remote };
}

const bash = (repo: string, line: string) => sh(repo, "bash", "-c", line);

/** The preview's graph is the graph git leaves (new commits matched to git's by subject). */
function expectSame(before: Graph, p: Preview, real: Graph) {
  const fresh = real.commits.filter((c) => !before.commits.some((b) => b.sha === c.sha));
  const map = new Map<string, string>();
  for (const c of p.after.commits.filter((x) => isNew(x.sha))) {
    const hit = fresh.find((f) => f.subject === c.subject && ![...map.values()].includes(f.sha));
    expect(hit, `git made no commit like ${c.subject}`).toBeDefined();
    map.set(c.sha, hit!.sha);
  }
  const fix = (s: string) => map.get(s) ?? s;
  const refs = (g: GraphRef[], f = (s: string) => s) => g.map((r) => `${r.kind} ${r.name} ${f(r.sha)}`).sort();
  expect(fix(p.after.head)).toBe(real.head);
  expect(p.after.branch).toBe(real.branch);
  expect(refs(p.after.refs, fix)).toEqual(refs(real.refs));
  const shape = (cs: GraphCommit[], f = (s: string) => s) => cs.map((c) => `${f(c.sha)} ← ${c.parents.map(f).join(",")} ${c.onRemote ? "on origin" : "local"}`).sort();
  expect(shape(p.after.commits, fix)).toEqual(shape(real.commits));
  expect({ ahead: p.after.ahead, behind: p.after.behind }).toEqual({ ahead: real.ahead, behind: real.behind });
  // every commit the preview called dropped is gone from what git still reaches
  for (const [sha, fate] of Object.entries(p.fates)) if (fate === "dropped") expect(real.commits.some((c) => c.sha === sha)).toBe(false);
}

/** Preview `line`, run it for real, and hold the preview to what happened. */
async function check(repo: string, line: string): Promise<{ p: Preview; before: Graph; real: Graph }> {
  const before = await readGraph(repo, 40);
  const p = previewCommand(before, line)!;
  expect(p, line).not.toBeNull();
  expect(p.ok, p.summary.join(" ")).toBe(true);
  bash(repo, line);
  const real = await readGraph(repo, 40);
  expectSame(before, p, real);
  return { p, before, real };
}

describe("readGraph", () => {
  it("reads both sides of a fork, whose commits are whose, and what origin has", async () => {
    const { repo } = divergedRepo("gg-read");
    const g = await readGraph(repo);
    expect(g).toMatchObject({ repo, repoName: "gg-read", branch: "main", upstream: "origin/main", ahead: 2, behind: 2, more: false, stashes: 0, operation: "" });
    expect(g.head).toBe(sh(repo, "git", "rev-parse", "HEAD"));
    const by = Object.fromEntries(g.commits.map((c) => [c.subject, c]));
    expect(Object.keys(by).sort()).toEqual(["Add /healthz", "Add webhook retries", "Rename orders.total", "Retry with backoff", "base work", "first"]);
    expect(by["Add /healthz"]).toMatchObject({ author: "Rae Lin", mine: false, onRemote: true, files: 1 });
    expect(by["Retry with backoff"]).toMatchObject({ author: "Test User", mine: true, onRemote: false, parents: [by["Add webhook retries"]!.sha] });
    expect(by["base work"]!.onRemote).toBe(true);
    expect(g.refs.map((r) => `${r.kind} ${r.name}`).sort()).toEqual(["branch main", "remote origin/main"]);
    expect(Number.isNaN(Date.parse(g.fetchedAt))).toBe(false);
    // children before parents, the way layout needs them
    const row = new Map(g.commits.map((c, i) => [c.sha, i]));
    for (const c of g.commits) for (const p of c.parents) if (row.has(p)) expect(row.get(p)!).toBeGreaterThan(row.get(c.sha)!);
  });

  it("counts uncommitted work, a stash, a half-done merge, a detached HEAD and history off the page", async () => {
    const repo = makeRepo(sb.root, "gg-work");
    for (let i = 0; i < 4; i++) commit(repo, `f${i}.txt`, `${i}`, `c${i}`);
    write(path.join(repo, "f0.txt"), "staged");
    sh(repo, "git", "add", "f0.txt");
    write(path.join(repo, "f0.txt"), "and then changed again");
    write(path.join(repo, "f1.txt"), "changed");
    write(path.join(repo, "new.txt"), "untracked");
    let g = await readGraph(repo, 3);
    expect(g.work).toEqual({ staged: 1, unstaged: 2, untracked: 1, changed: 2, files: ["f0.txt", "f1.txt", "new.txt"] });
    expect(g.commits).toHaveLength(3);
    expect(g.more).toBe(true);
    expect(g.upstream).toBe("");
    sh(repo, "git", "stash", "-q");
    sh(repo, "git", "checkout", "-q", "-b", "side", "HEAD~1");
    commit(repo, "f3.txt", "side", "side work");
    sh(repo, "git", "checkout", "-q", "main");
    expect(() => sh(repo, "git", "merge", "-q", "side")).toThrow();
    g = await readGraph(repo);
    expect(g).toMatchObject({ stashes: 1, operation: "merge" });
    expect(previewCommand(g, "git reset --hard")).toMatchObject({ ok: false, refused: true });
    sh(repo, "git", "merge", "--abort");
    sh(repo, "git", "checkout", "-q", "--detach", "HEAD~1");
    g = await readGraph(repo);
    expect(g.branch).toBe("");
    expect(g.head).toBe(sh(repo, "git", "rev-parse", "HEAD"));
    // the branch you left is still drawn
    expect(g.refs.map((r) => r.name).sort()).toEqual(["main", "side"]);
  });

  it("an empty repo has no head and no commits", async () => {
    const repo = path.join(sb.root, "gg-empty");
    sh(sb.root, "git", "init", "-q", "-b", "main", repo);
    expect(await readGraph(repo)).toMatchObject({ head: "", commits: [], refs: [], branch: "main" });
  });

  it("is the git_graph tool, inside the code roots only, and fits its schema", async () => {
    const { repo } = divergedRepo("gg-tool");
    const g = await createGuardedNodeTools().git_graph!({ repo, n: 5 });
    expect(TOOLS.git_graph.output.safeParse(g).success).toBe(true);
    expect((g as Graph).commits).toHaveLength(5);
    await expect(tools.git_graph({ repo: sb.base, n: 5 })).rejects.toThrow();
  });

  it("parses porcelain status with renames", () => {
    expect(workOf("R  new.ts\0old.ts\0 M a.ts\0?? b.ts\0MM c.ts\0")).toEqual({ staged: 2, unstaged: 2, untracked: 1, changed: 3, files: ["new.ts", "a.ts", "b.ts", "c.ts"] });
  });
});

describe("previews match what git does", () => {
  it("git push --force", async () => {
    const { repo } = divergedRepo("gg-force");
    const { p } = await check(repo, "git push -q --force");
    expect(p.summary[1]).toBe("Rae's 2 commits would be gone from origin/main.");
  });

  it("git push --force-with-lease, which the fetch lets through", async () => {
    const { repo } = divergedRepo("gg-lease");
    const { p } = await check(repo, "git push -q --force-with-lease");
    expect(Object.values(p.fates)).toEqual(["dropped", "dropped"]);
  });

  it("keeping a branch, then the lease", async () => {
    const { repo } = divergedRepo("gg-keep");
    const { p, real } = await check(repo, "git branch rae-keep origin/main && git push -q --force-with-lease");
    expect(p.fates).toEqual({});
    expect(real.commits.filter((c) => !c.mine).map((c) => c.subject).sort()).toEqual(["Add /healthz", "Rename orders.total"]);
  });

  it("a plain push git refuses", async () => {
    const { repo } = divergedRepo("gg-plain");
    const g = await readGraph(repo);
    expect(previewCommand(g, "git push")).toMatchObject({ ok: false, refused: true });
    expect(() => bash(repo, "git push -q")).toThrow();
  });

  it("git pull --rebase and git rebase", async () => {
    await check(divergedRepo("gg-pull").repo, "git pull -q --rebase");
    await check(divergedRepo("gg-rebase").repo, "git rebase -q origin/main");
  });

  it("git reset --hard, and git stash first", async () => {
    const { repo } = divergedRepo("gg-hard");
    write(path.join(repo, "m1.txt"), "edited");
    sh(repo, "git", "add", "m1.txt");
    write(path.join(repo, "m1.txt"), "edited twice");
    write(path.join(repo, "scratch.txt"), "untracked");
    const { p, real } = await check(repo, "git reset -q --hard HEAD~1");
    expect(p.lostWork).toBe(1);
    expect(real.work).toMatchObject({ staged: 0, unstaged: 0, changed: 0, untracked: 1 });
    write(path.join(repo, "m1.txt"), "edited again");
    const s = await check(repo, "git stash -q && git reset -q --hard origin/main");
    expect(s.p.lostWork).toBe(0);
    expect(s.real.stashes).toBe(1);
    expect(s.p.after.stashes).toBe(1);
  });

  it("git reset --soft and mixed", async () => {
    const { repo } = divergedRepo("gg-soft");
    const { p, real } = await check(repo, "git reset -q --soft HEAD~2");
    expect(real.work.staged).toBe(2);
    expect(p.after.work.staged).toBe(2);
    await check(divergedRepo("gg-mixed").repo, "git reset -q HEAD~1");
  });

  it("git commit --amend and git revert", async () => {
    await check(divergedRepo("gg-amend").repo, "git commit -q --amend -m 'Retry webhooks with backoff'");
    await check(divergedRepo("gg-revert").repo, "git revert --no-edit HEAD~1 >/dev/null");
  });

  it("git branch -d and -D", async () => {
    const { repo } = divergedRepo("gg-branch");
    sh(repo, "git", "branch", "done", "HEAD~1");
    sh(repo, "git", "branch", "--no-track", "spike", "origin/main");
    // (made from origin/main, it tracks it: merged into its upstream is enough for git)
    sh(repo, "git", "branch", "--track", "tracked", "origin/main");
    await check(repo, "git branch -q -d done");
    const g = await readGraph(repo);
    expect(g.refs.find((r) => r.name === "tracked")?.upstream).toBe("origin/main");
    expect(previewCommand(g, "git branch -d spike")).toMatchObject({ ok: false, refused: true, summary: ["spike isn't merged into main: git branch -d would refuse (-D deletes it anyway)."] });
    expect(() => bash(repo, "git branch -d spike")).toThrow();
    await check(repo, "git branch -q -d tracked 2>/dev/null");
    sh(repo, "git", "remote", "remove", "origin");
    const { p } = await check(repo, "git branch -q -D spike");
    expect(Object.values(p.fates)).toEqual(["dropped", "dropped"]);
    expect(p.summary[1]).toBe("Rae's 2 commits would be on no branch any more: only git's reflog keeps them, for a while.");
  });

  it("wat's own undo and discard, backup refs included", async () => {
    const strip = (g: Graph) => ({ ...g, refs: g.refs.map(({ at: _, ...r }) => r) });
    for (const [tool, args] of [["git_undo_commit", { mode: "soft" }], ["git_undo_commit", { mode: "amend-message", message: "Better message" }], ["git_discard_last", {}]] as const) {
      const { repo } = divergedRepo(`gg-${tool}-${"mode" in args ? args.mode : "x"}`);
      const before = await readGraph(repo, 40);
      const p = simulate(before, opOfTool(tool, { repo, ...args })!);
      expect(p.ok).toBe(true);
      const out = await (tools[tool] as (a: unknown) => Promise<{ ok: boolean }>)({ repo, ...args });
      expect(out.ok).toBe(true);
      const real = strip(await readGraph(repo, 40));
      expectSame(before, p, real);
      expect(real.refs.some((r) => r.kind === "backup")).toBe(true);
    }
  });
});
