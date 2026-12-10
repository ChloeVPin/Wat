import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createGuardedNodeTools, createNodeTools, listActions, undoLast } from "../src/node/index.ts";
import { commit, makeRepo, sandbox, sh, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
const head = (repo: string) => sh(repo, "git", "rev-parse", "HEAD");
const status = (repo: string) => sh(repo, "git", "status", "--porcelain");

beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });

/** repo with a bare "origin", main pushed and tracking */
function repoWithRemote(name: string): { repo: string; remote: string } {
  const repo = makeRepo(sb.root, name);
  const remote = path.join(sb.base, `${name}.git`);
  sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
  sh(repo, "git", "remote", "add", "origin", remote);
  sh(repo, "git", "push", "-q", "-u", "origin", "main");
  return { repo, remote };
}

describe("git_log", () => {
  it("reports files, pushed state and secret-looking files", async () => {
    const { repo } = repoWithRemote("log-repo");
    const pushed = commit(repo, "src/a.ts", "a", "add a");
    sh(repo, "git", "push", "-q");
    write(path.join(repo, ".env"), "TOKEN=x\n");
    write(path.join(repo, "src/a.ts"), "a2");
    sh(repo, "git", "rm", "-q", "README.md");
    sh(repo, "git", "add", "-A");
    sh(repo, "git", "commit", "-q", "-m", "oops: config");
    const unpushed = head(repo);

    const log = await tools.git_log({ repo, n: 5 });
    expect(log).toMatchObject({ repo, repoName: "log-repo", branch: "main", upstream: "origin/main" });
    expect(log.commits.map((c) => c.subject)).toEqual(["oops: config", "add a", "first"]);
    expect(log.commits.map((c) => c.pushed)).toEqual([false, true, true]);
    const [top, second] = log.commits;
    expect(top).toMatchObject({ sha: unpushed, short: unpushed.slice(0, top!.short.length), author: "Test User", hasSecrets: true });
    expect(Number.isNaN(Date.parse(top!.at))).toBe(false);
    expect([...top!.files].sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: ".env", status: "A", secret: true },
      { path: "README.md", status: "D", secret: false },
      { path: "src/a.ts", status: "M", secret: false },
    ]);
    expect(second).toMatchObject({ sha: pushed, hasSecrets: false, files: [{ path: "src/a.ts", status: "A", secret: false }] });

    expect((await tools.git_log({ repo, n: 1 })).commits).toHaveLength(1);
  });

  it("without an upstream nothing counts as pushed", async () => {
    const repo = makeRepo(sb.root, "local-only");
    const log = await tools.git_log({ repo, n: 5 });
    expect(log.upstream).toBe("");
    expect(log.commits).toHaveLength(1);
    expect(log.commits[0]!.pushed).toBe(false);
  });

  it("handles a repo with no commits and refuses repos outside the roots", async () => {
    const empty = path.join(sb.root, "empty-repo");
    mkdirSync(empty);
    sh(empty, "git", "init", "-q", "-b", "main");
    expect((await tools.git_log({ repo: empty, n: 5 })).commits).toEqual([]);

    const outside = makeRepo(path.join(sb.base, "elsewhere"), "x");
    await expect(tools.git_log({ repo: outside, n: 5 })).rejects.toThrow(/outside/);
    await expect(createGuardedNodeTools().git_log({ repo: outside })).rejects.toThrow(/outside/);
    await expect(createGuardedNodeTools().git_log({ repo: 5 })).rejects.toThrow(/invalid arguments/);
  });
});

describe("git_status", () => {
  it("lists staged, unstaged, untracked and ahead/behind", async () => {
    const { repo } = repoWithRemote("status-repo");
    expect(await tools.git_status({ repo })).toEqual({ repo, branch: "main", upstream: "origin/main", ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [], clean: true });
    commit(repo, "b.txt", "b", "local commit");
    write(path.join(repo, "staged file.txt"), "s");
    sh(repo, "git", "add", "staged file.txt");
    write(path.join(repo, "README.md"), "changed\n");
    write(path.join(repo, "new.txt"), "n");
    const st = await tools.git_status({ repo });
    expect(st).toMatchObject({ ahead: 1, behind: 0, staged: ["staged file.txt"], unstaged: ["README.md"], untracked: ["new.txt"], clean: false });
  });
});

describe("git_undo_commit", () => {
  it("soft keeps the changes staged, and undoLast restores the commit", async () => {
    const repo = makeRepo(sb.root, "undo-soft");
    const first = head(repo);
    const second = commit(repo, "a.txt", "a", "second");
    const res = await tools.git_undo_commit({ repo, mode: "soft" });
    expect(res).toMatchObject({ ok: true, mode: "soft", sha: first });
    expect(head(repo)).toBe(first);
    expect(status(repo)).toBe("A  a.txt");

    const last = (await listActions()).at(-1)!;
    expect(last).toMatchObject({ tool: "git_undo_commit", args: { repo, mode: "soft" }, undone: false });
    expect(last.inverse).toMatchObject({ kind: "git-ref", repo, mode: "soft" });
    const ref = (last.inverse as { ref: string }).ref;
    expect(ref).toMatch(/^refs\/wat\/backup\/\d+/);
    expect(sh(repo, "git", "rev-parse", ref)).toBe(second);

    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(status(repo)).toBe("");
    expect((await listActions()).at(-1)).toMatchObject({ id: last.id, undone: true });
  });

  it("mixed keeps the changes unstaged, and undoLast restores a clean commit", async () => {
    const repo = makeRepo(sb.root, "undo-mixed");
    const first = head(repo);
    write(path.join(repo, "README.md"), "# changed\n");
    const second = commit(repo, "a.txt", "a", "second");
    expect(await tools.git_undo_commit({ repo, mode: "mixed" })).toMatchObject({ ok: true, sha: first });
    expect(head(repo)).toBe(first);
    expect(status(repo).split("\n").sort()).toEqual([" M README.md", "?? a.txt"]);
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("a");

    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(status(repo)).toBe("");
  });

  it("undo refuses once something else was staged, naming the backup and the exact command", async () => {
    const repo = makeRepo(sb.root, "undo-mixed-staged");
    commit(repo, "a.txt", "a", "second");
    const first = sh(repo, "git", "rev-parse", "HEAD~1");
    await tools.git_undo_commit({ repo, mode: "mixed" });
    write(path.join(repo, "other.txt"), "o");
    sh(repo, "git", "add", "other.txt");
    const res = await undoLast();
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/staged in undo-mixed-staged has changed since/);
    expect(res.message).toMatch(/git reset --soft refs\/wat\/backup\/\d+/);
    expect(head(repo)).toBe(first); // nothing moved
    expect(status(repo)).toContain("A  other.txt"); // still staged, nothing lost
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("a");
  });

  it("amend-message rewrites only the message, without sweeping in staged changes", async () => {
    const repo = makeRepo(sb.root, "undo-amend");
    const second = commit(repo, "a.txt", "a", "tpyo");
    write(path.join(repo, "staged.txt"), "s");
    sh(repo, "git", "add", "staged.txt");
    expect(await tools.git_undo_commit({ repo, mode: "amend-message" })).toMatchObject({ ok: false });
    expect(await tools.git_undo_commit({ repo, mode: "amend-message", message: "   " })).toMatchObject({ ok: false });
    const res = await tools.git_undo_commit({ repo, mode: "amend-message", message: "typo fixed" });
    expect(res.ok).toBe(true);
    expect(res.sha).toBe(head(repo));
    expect(res.sha).not.toBe(second);
    expect(sh(repo, "git", "log", "-1", "--format=%s")).toBe("typo fixed");
    expect(sh(repo, "git", "show", "--name-only", "--format=", "HEAD")).toBe("a.txt");
    expect(status(repo)).toBe("A  staged.txt");

    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(status(repo)).toBe("A  staged.txt");
  });

  it("handles the root commit", async () => {
    const soft = makeRepo(sb.root, "undo-root-soft");
    const rootSha = head(soft);
    expect(await tools.git_undo_commit({ repo: soft, mode: "soft" })).toMatchObject({ ok: true, sha: "" });
    expect(sh(soft, "git", "status", "--porcelain")).toBe("A  README.md");
    expect(existsSync(path.join(soft, "README.md"))).toBe(true);
    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(soft)).toBe(rootSha);
    expect(status(soft)).toBe("");

    const mixed = makeRepo(sb.root, "undo-root-mixed");
    const rootSha2 = head(mixed);
    expect(await tools.git_undo_commit({ repo: mixed, mode: "mixed" })).toMatchObject({ ok: true, sha: "" });
    expect(sh(mixed, "git", "status", "--porcelain")).toBe("?? README.md");
    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(mixed)).toBe(rootSha2);
    expect(status(mixed)).toBe("");

    expect(await tools.git_undo_commit({ repo: soft, mode: "soft" })).toMatchObject({ ok: true });
    expect(await tools.git_undo_commit({ repo: soft, mode: "soft" })).toMatchObject({ ok: false, message: expect.stringMatching(/no commits/) });
  });

  it("undoLast refuses when the repo moved on, and says where the backup is", async () => {
    const repo = makeRepo(sb.root, "undo-moved");
    commit(repo, "a.txt", "a", "second");
    await tools.git_undo_commit({ repo, mode: "soft" });
    sh(repo, "git", "commit", "-q", "-m", "something else");
    const moved = head(repo);
    const res = await undoLast();
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/main has moved since/);
    expect(res.message).toMatch(/kept at refs\/wat\/backup\//);
    expect(res.message).toMatch(/git cherry-pick [0-9a-f]{7}/);
    expect(head(repo)).toBe(moved);
  });
});

describe("git_discard_last", () => {
  it("creates a backup ref first, and undoLast restores the commit", async () => {
    const repo = makeRepo(sb.root, "discard");
    const first = head(repo);
    const second = commit(repo, "a.txt", "precious", "second");
    write(path.join(repo, "untracked.txt"), "keep me");

    const res = await tools.git_discard_last({ repo });
    expect(res).toMatchObject({ ok: true, sha: first });
    expect(res.backupRef).toMatch(/^refs\/wat\/backup\/\d+/);
    expect(sh(repo, "git", "rev-parse", res.backupRef)).toBe(second);
    expect(head(repo)).toBe(first);
    expect(existsSync(path.join(repo, "a.txt"))).toBe(false);
    expect(readFileSync(path.join(repo, "untracked.txt"), "utf8")).toBe("keep me");

    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("precious");
    expect(readFileSync(path.join(repo, "untracked.txt"), "utf8")).toBe("keep me");
    expect(await undoLast()).not.toMatchObject({ ok: true, message: expect.stringMatching(/Restored commit/) }); // not undone twice
    expect(head(repo)).toBe(second);
  });

  it("refuses with uncommitted changes, on a root commit, and when a file would be overwritten", async () => {
    const repo = makeRepo(sb.root, "discard-dirty");
    expect(await tools.git_discard_last({ repo })).toMatchObject({ ok: false, backupRef: "", message: expect.stringMatching(/first commit/) });
    const second = commit(repo, "a.txt", "a", "second");
    write(path.join(repo, "a.txt"), "edited, not committed");
    expect(await tools.git_discard_last({ repo })).toMatchObject({ ok: false, backupRef: "", message: expect.stringMatching(/uncommitted/) });
    expect(head(repo)).toBe(second);
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("edited, not committed");
    sh(repo, "git", "checkout", "-q", "--", "a.txt");

    // the last commit deletes a file, then an untracked file appears at that path
    sh(repo, "git", "rm", "-q", "a.txt");
    sh(repo, "git", "commit", "-q", "-m", "remove a");
    write(path.join(repo, "a.txt"), "new untracked work");
    const res = await tools.git_discard_last({ repo });
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/overwrite/) });
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("new untracked work");
  });

  it("undoLast will not restore over uncommitted changes", async () => {
    const repo = makeRepo(sb.root, "discard-then-dirty");
    commit(repo, "a.txt", "a", "second");
    const res = await tools.git_discard_last({ repo });
    write(path.join(repo, "README.md"), "dirty\n");
    const undo = await undoLast();
    expect(undo.ok).toBe(false);
    expect(undo.message).toContain(res.backupRef);
    expect(readFileSync(path.join(repo, "README.md"), "utf8")).toBe("dirty\n");
  });

  it("--hard appears exactly once in the source", () => {
    const dir = path.join(__dirname, "../src/node");
    let hits = 0;
    for (const f of ["git.ts", "undo.ts", "disk.ts", "index.ts", "misc.ts", "ports.ts", "terminal.ts", "media.ts", "docker.ts", "toolchain.ts", "history.ts", "allowlist.ts", "exec.ts"]) {
      hits += readFileSync(path.join(dir, f), "utf8").split("\n").filter((l) => l.includes('"--hard"')).length;
    }
    expect(hits).toBe(1);
  });
});

describe("git_revert", () => {
  it("adds a reversing commit; undo drops it again", async () => {
    const repo = makeRepo(sb.root, "revert");
    const second = commit(repo, "a.txt", "a", "second");
    const res = await tools.git_revert({ repo, sha: second });
    expect(res.ok).toBe(true);
    expect(res.newSha).toBe(head(repo));
    expect(existsSync(path.join(repo, "a.txt"))).toBe(false);
    expect(sh(repo, "git", "log", "-1", "--format=%s")).toBe('Revert "second"');
    expect(await undoLast()).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
  });

  it("validates the sha and backs out of conflicts", async () => {
    const repo = makeRepo(sb.root, "revert-bad");
    expect(await tools.git_revert({ repo, sha: "HEAD" })).toMatchObject({ ok: false, message: expect.stringMatching(/valid/) });
    expect(await tools.git_revert({ repo, sha: "--help" })).toMatchObject({ ok: false });
    expect(await tools.git_revert({ repo, sha: "deadbeef" })).toMatchObject({ ok: false, message: expect.stringMatching(/not found/) });
    const a = commit(repo, "f.txt", "one\n", "one");
    const b = commit(repo, "f.txt", "two\n", "two");
    const res = await tools.git_revert({ repo, sha: a });
    expect(res.ok).toBe(false);
    expect(head(repo)).toBe(b);
    expect(status(repo)).toBe("");
  });
});

describe("gitignore_add and git_untrack", () => {
  it("appends once and keeps a trailing newline", async () => {
    const repo = makeRepo(sb.root, "ignore");
    expect(await tools.gitignore_add({ repo, pattern: ".env" })).toMatchObject({ ok: true, added: true });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe(".env\n");
    writeFileSync(path.join(repo, ".gitignore"), ".env\nnode_modules"); // no trailing newline
    expect(await tools.gitignore_add({ repo, pattern: "dist/" })).toMatchObject({ ok: true, added: true });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe(".env\nnode_modules\ndist/\n");
    expect(await tools.gitignore_add({ repo, pattern: ".env" })).toMatchObject({ ok: true, added: false });
    expect(await tools.gitignore_add({ repo, pattern: "node_modules/" })).toMatchObject({ added: false });
    expect(await tools.gitignore_add({ repo, pattern: " dist " })).toMatchObject({ added: false });
    expect(await tools.gitignore_add({ repo, pattern: "a\nb" })).toMatchObject({ ok: false, added: false });
    expect(await tools.gitignore_add({ repo, pattern: "  " })).toMatchObject({ ok: false });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe(".env\nnode_modules\ndist/\n");
  });

  it("untracks a file but leaves it on disk", async () => {
    const repo = makeRepo(sb.root, "untrack");
    commit(repo, ".env", "TOKEN=x\n", "oops");
    expect(await tools.git_untrack({ repo, path: ".env" })).toMatchObject({ ok: true });
    expect(readFileSync(path.join(repo, ".env"), "utf8")).toBe("TOKEN=x\n");
    expect(status(repo)).toBe("D  .env\n?? .env");
    expect(await tools.git_untrack({ repo, path: ".env" })).toMatchObject({ ok: false, message: expect.stringMatching(/not tracked/) });
    // absolute path inside the repo works too
    commit(repo, "sub/key.pem", "k", "oops 2");
    expect(await tools.git_untrack({ repo, path: path.join(repo, "sub/key.pem") })).toMatchObject({ ok: true });
  });

  it("refuses paths that leave the repo", async () => {
    const repo = makeRepo(sb.root, "untrack-escape");
    const other = makeRepo(sb.root, "untrack-other");
    for (const p of ["../untrack-other/README.md", path.join(other, "README.md"), "/etc/passwd", ".", "", ".git/config", "--help"]) {
      const res = await tools.git_untrack({ repo, path: p });
      expect(res.ok, p).toBe(false);
    }
    symlinkSync(other, path.join(repo, "link"));
    expect(await tools.git_untrack({ repo, path: "link/README.md" })).toMatchObject({ ok: false });
    expect(sh(other, "git", "ls-files")).toBe("README.md");
    expect(sh(repo, "git", "ls-files")).toBe("README.md");
  });
});

describe("branches", () => {
  it("git_branches reports merged, current, default and remote", async () => {
    const { repo } = repoWithRemote("branches");
    sh(repo, "git", "branch", "merged-one");
    sh(repo, "git", "checkout", "-q", "-b", "wip");
    commit(repo, "w.txt", "w", "wip work");
    sh(repo, "git", "push", "-q", "-u", "origin", "wip");
    const { branches } = await tools.git_branches({ repos: [repo] });
    const by = Object.fromEntries(branches.map((b) => [b.name, b]));
    expect(Object.keys(by).sort()).toEqual(["main", "merged-one", "wip"]);
    expect(by.main).toMatchObject({ repo, repoName: "branches", isDefault: true, merged: true, current: false, hasRemote: true, staleDays: 0 });
    expect(by["merged-one"]).toMatchObject({ isDefault: false, merged: true, current: false, hasRemote: false });
    expect(by.wip).toMatchObject({ merged: false, current: true, hasRemote: true });
    expect((await tools.git_branches({ repos: [repo], mergedOnly: true })).branches.map((b) => b.name)).toEqual(["merged-one"]);
    // without `repos`, every repo under the roots is scanned
    expect((await tools.git_branches({})).branches.some((b) => b.repo === repo && b.name === "wip")).toBe(true);
  });

  it("git_delete_branches only deletes merged, non-current, non-default branches", async () => {
    const repo = makeRepo(sb.root, "delete-branches");
    sh(repo, "git", "branch", "done");
    sh(repo, "git", "branch", "also-done");
    sh(repo, "git", "checkout", "-q", "-b", "unmerged");
    const unmergedSha = commit(repo, "u.txt", "u", "unmerged work");
    sh(repo, "git", "checkout", "-q", "main");
    sh(repo, "git", "checkout", "-q", "-b", "current");
    const doneSha = sh(repo, "git", "rev-parse", "done");

    const res = await tools.git_delete_branches({ repo, branches: ["done", "also-done", "unmerged", "current", "main", "ghost", "-D", "bad name", "done"] });
    expect(res.deleted).toEqual(["done", "also-done"]);
    expect(Object.fromEntries(res.skipped.map((s) => [s.name, s.reason]))).toEqual({
      unmerged: "not fully merged",
      current: "it is the branch you are on",
      main: "it is the default branch",
      ghost: "no such local branch",
      "-D": "not a valid branch name",
      "bad name": "not a valid branch name",
    });
    expect(sh(repo, "git", "branch", "--format=%(refname:short)").split("\n").sort()).toEqual(["current", "main", "unmerged"]);
    expect(sh(repo, "git", "rev-parse", "unmerged")).toBe(unmergedSha);

    expect(await undoLast()).toMatchObject({ ok: true, message: expect.stringMatching(/done/) });
    expect(sh(repo, "git", "rev-parse", "done")).toBe(doneSha);
    expect(sh(repo, "git", "rev-parse", "also-done")).toBe(doneSha);
  });

  it("remote:true deletes on origin and leaves local branches alone", async () => {
    const { repo, remote } = repoWithRemote("delete-remote");
    sh(repo, "git", "branch", "feature");
    sh(repo, "git", "push", "-q", "origin", "feature");
    const res = await tools.git_delete_branches({ repo, branches: ["feature", "main", "never-pushed"], remote: true });
    expect(res.deleted).toEqual(["feature"]);
    expect(res.skipped.map((s) => s.name).sort()).toEqual(["main", "never-pushed"]);
    expect(sh(remote, "git", "branch", "--format=%(refname:short)")).toBe("main");
    expect(sh(repo, "git", "branch", "--format=%(refname:short)").split("\n").sort()).toEqual(["feature", "main"]);
    expect((await undoLast()).message).toMatch(/git push origin [0-9a-f]{40}:refs\/heads\/feature/);
  });
});

describe("repos_scan and commits_since", () => {
  it("finds repos under the roots to depth 4, skipping node_modules, dot dirs and symlinks", async () => {
    const scanRoot = path.join(sb.root, "scan");
    const a = makeRepo(scanRoot, "a");
    const deep = makeRepo(path.join(scanRoot, "org/team/group"), "deep"); // depth 4 below the root passed in
    makeRepo(path.join(scanRoot, "one/two/three/four"), "too-deep");
    makeRepo(path.join(scanRoot, "node_modules"), "dep");
    makeRepo(path.join(scanRoot, ".hidden"), "h");
    symlinkSync(makeRepo(path.join(sb.base, "elsewhere2"), "linked-repo"), path.join(scanRoot, "linked-repo"));
    write(path.join(a, "dirty.txt"), "x");

    const { repos } = await tools.repos_scan({ roots: [scanRoot] });
    expect(repos.map((r) => r.path)).toEqual([a, deep]);
    expect(repos[0]).toMatchObject({ name: "a", branch: "main", dirty: true });
    expect(repos[1]).toMatchObject({ name: "deep", dirty: false });
    expect(Number.isNaN(Date.parse(repos[0]!.lastCommitAt))).toBe(false);

    // roots outside the allowlist are ignored
    expect((await tools.repos_scan({ roots: [sb.base] })).repos).toEqual([]);
    expect((await tools.repos_scan({})).repos.some((r) => r.path === a)).toBe(true);
  });

  it("groups the user's commits by repo with stats", async () => {
    const saved = process.env.WAT_ROOTS;
    const root = path.join(sb.home, "standup");
    mkdirSync(root);
    process.env.WAT_ROOTS = root;
    try {
      const mine = makeRepo(root, "mine");
      commit(mine, "a.txt", "1\n2\n3\n", "add a");
      write(path.join(mine, "a.txt"), "1\n3\nfour\n");
      sh(mine, "git", "commit", "-q", "-am", "edit a", "--date", "2020-01-01T00:00:00Z"); // author date is old, commit date is now
      sh(mine, "git", "-c", "user.email=someone@else.com", "commit", "-q", "--allow-empty", "-m", "not mine");
      makeRepo(root, "quiet"); // one commit by me too
      const other = makeRepo(root, "others");
      sh(other, "git", "config", "user.email", "team@example.com");

      const res = await tools.commits_since({ since: "yesterday" });
      expect(Date.parse(res.since)).toBeLessThan(Date.now());
      expect(Date.parse(res.since)).toBeGreaterThan(Date.now() - 3 * 86400_000);
      const byName = Object.fromEntries(res.repos.map((r) => [r.repoName, r]));
      expect(Object.keys(byName).sort()).toEqual(["mine", "quiet"]);
      expect(byName.mine!.commits.map((c) => c.subject).sort()).toEqual(["add a", "edit a", "first"]);
      expect(byName.mine!.commits.find((c) => c.subject === "add a")).toMatchObject({ filesChanged: 1, insertions: 3, deletions: 0 });
      expect(byName.mine!.commits.find((c) => c.subject === "edit a")).toMatchObject({ filesChanged: 1, insertions: 1, deletions: 1 });
      expect(res.total).toBe(4);

      const theirs = await tools.commits_since({ since: new Date(Date.now() - 3600_000).toISOString(), author: "someone@else.com" });
      expect(theirs.repos.map((r) => r.commits.map((c) => c.subject))).toEqual([["not mine"]]);
      expect((await tools.commits_since({ since: new Date(Date.now() + 86400_000).toISOString() })).total).toBe(0);
    } finally {
      process.env.WAT_ROOTS = saved;
    }
  });

  it("names the branch of each commit that isn't on the default branch yet", async () => {
    const saved = process.env.WAT_ROOTS;
    const root = path.join(sb.home, "standup-branches");
    mkdirSync(root);
    process.env.WAT_ROOTS = root;
    try {
      const repo = makeRepo(root, "app");
      sh(repo, "git", "switch", "-q", "-c", "feat/limits");
      commit(repo, "limits.ts", "x\n", "add rate limits");
      sh(repo, "git", "switch", "-q", "-c", "merged-one", "main");
      commit(repo, "fix.ts", "y\n", "fix the nav");
      sh(repo, "git", "switch", "-q", "main");
      sh(repo, "git", "merge", "-q", "--ff-only", "merged-one");
      commit(repo, "main.ts", "z\n", "on main");

      const res = await tools.commits_since({ since: "yesterday" });
      const commits = Object.fromEntries(res.repos[0]!.commits.map((c) => [c.subject, c]));
      expect(commits["add rate limits"]!.branch).toBe("feat/limits");
      for (const s of ["first", "fix the nav", "on main"]) expect(commits[s]!.branch).toBeUndefined();
    } finally {
      process.env.WAT_ROOTS = saved;
    }
  });
});
