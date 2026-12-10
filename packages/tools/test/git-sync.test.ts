/**
 * Catching up with origin and sending work to it: git_pull_rebase (a backup first, a conflict
 * aborted and said plainly, undo back to the backup), git_push (the count the button named, no
 * secrets, never --force) and deleting merged branches on origin (only what origin has merged).
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { remoteHost } from "../src/node/git.ts";
import { createNodeTools, listActions, undoLast } from "../src/node/index.ts";
import { commit, makeRepo, sandbox, sh, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
const head = (repo: string, ref = "HEAD") => sh(repo, "git", "rev-parse", ref);
const subjects = (repo: string, range: string) => sh(repo, "git", "log", "--format=%s", range).split("\n").filter(Boolean);

beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });

/** `repo` (yours) and `other` (a teammate's clone), both on main tracking a bare origin. */
function pair(name: string): { repo: string; other: string; remote: string } {
  const repo = makeRepo(sb.root, name);
  const remote = path.join(sb.base, `${name}.git`);
  sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
  sh(repo, "git", "remote", "add", "origin", remote);
  sh(repo, "git", "push", "-q", "-u", "origin", "main");
  const other = path.join(sb.base, `${name}-other`);
  sh(sb.base, "git", "clone", "-q", remote, other);
  return { repo, other, remote };
}

describe("git_pull_rebase", () => {
  it("backs up, pulls the new commits, replays yours on top; undo puts the branch back", async () => {
    const { repo, other } = pair("pull");
    for (const n of [1, 2, 3]) commit(other, `theirs${n}.txt`, `${n}`, `theirs ${n}`);
    sh(other, "git", "push", "-q");
    commit(repo, "mine1.txt", "1", "mine 1");
    const old = commit(repo, "mine2.txt", "2", "mine 2");

    const res = await tools.git_pull_rebase({ repo });
    expect(res).toMatchObject({ ok: true, pulled: 3, replayed: 2, message: expect.stringMatching(/^Pulled 3 new commits from origin\/main and replayed your 2 on top\. The old state is kept at refs\/wat\/backup\/\d+/) });
    expect(head(repo, res.backupRef)).toBe(old);
    expect(subjects(repo, "HEAD")).toEqual(["mine 2", "mine 1", "theirs 3", "theirs 2", "theirs 1", "first"]);
    expect(head(repo, "HEAD~2")).toBe(head(repo, "origin/main"));
    expect((await listActions()).at(-1)).toMatchObject({ tool: "git_pull_rebase", inverse: { kind: "git-ref", mode: "keep", ref: res.backupRef } });

    expect(await undoLast()).toMatchObject({ ok: true, message: expect.stringMatching(/as before the pull/) });
    expect(head(repo)).toBe(old);
    expect(sh(repo, "git", "status", "--porcelain")).toBe("");
  });

  it("a conflict is aborted: nothing changes, and it says so", async () => {
    const { repo, other } = pair("conflict");
    commit(other, "README.md", "theirs\n", "their readme");
    sh(other, "git", "push", "-q");
    const old = commit(repo, "README.md", "mine\n", "my readme");
    const res = await tools.git_pull_rebase({ repo });
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/change the same lines, so wat stopped the rebase and put everything back as it was\. Nothing changed/);
    expect(head(repo)).toBe(old);
    expect(sh(repo, "git", "status", "--porcelain")).toBe("");
    expect(() => sh(repo, "git", "rev-parse", "-q", "--verify", "REBASE_HEAD")).toThrow();
  });

  it("refuses a dirty tree, a branch with no upstream and a detached HEAD, before any backup", async () => {
    const { repo } = pair("refuse-pull");
    write(path.join(repo, "README.md"), "edited\n");
    const backups = () => sh(repo, "git", "for-each-ref", "refs/wat/backup").split("\n").filter(Boolean).length;
    expect(await tools.git_pull_rebase({ repo })).toMatchObject({ ok: false, message: expect.stringMatching(/uncommitted changes/) });
    sh(repo, "git", "checkout", "-q", "--", "README.md");
    sh(repo, "git", "checkout", "-q", "-b", "local-only");
    expect(await tools.git_pull_rebase({ repo })).toMatchObject({ ok: false, message: "local-only has no upstream branch on a remote, so there is nowhere to pull from or push to." });
    sh(repo, "git", "checkout", "-q", "--detach");
    expect(await tools.git_pull_rebase({ repo })).toMatchObject({ ok: false, message: expect.stringMatching(/detached HEAD/) });
    expect(backups()).toBe(0);
  });
});

describe("git_push", () => {
  it("pushes exactly the commits the button named, to the upstream", async () => {
    const { repo, remote } = pair("push");
    commit(repo, "a.txt", "a", "a");
    const top = commit(repo, "b.txt", "b", "b");
    expect(await tools.git_push({ repo, commits: 2 })).toEqual({ ok: true, remote: "origin", branch: "main", pushed: 2, message: "Pushed 2 commits to origin/main." });
    expect(sh(remote, "git", "rev-parse", "main")).toBe(top);
    expect((await listActions()).at(-1)).toMatchObject({ tool: "git_push", inverse: { kind: "guidance" } });
    expect(await tools.git_push({ repo, commits: 2 })).toMatchObject({ ok: false, message: "Nothing to push: main has no commits that origin/main doesn't." });
  });

  it("refuses a count that is no longer true, secret files, and says plainly when origin moved on", async () => {
    const { repo, other, remote } = pair("push-refuse");
    const before = sh(remote, "git", "rev-parse", "main");
    commit(repo, "a.txt", "a", "a");
    commit(repo, "c.txt", "c", "c");
    commit(repo, "d.txt", "d", "d");
    expect(await tools.git_push({ repo, commits: 2 })).toMatchObject({ ok: false, message: "There are 3 commits to push now, not 2. Nothing was pushed." });

    commit(repo, ".env", "TOKEN=x\n", "config");
    expect(await tools.git_push({ repo, commits: 4 })).toMatchObject({ ok: false, message: expect.stringMatching(/Your commits add \.env, and wat won't push secrets/) });
    sh(repo, "git", "reset", "-q", "HEAD~1");
    sh(repo, "git", "rm", "-q", "--cached", "--ignore-unmatch", ".env");

    commit(other, "theirs.txt", "t", "theirs");
    sh(other, "git", "push", "-q");
    const theirs = sh(remote, "git", "rev-parse", "main");
    expect(theirs).not.toBe(before);
    sh(repo, "git", "fetch", "-q");
    expect(await tools.git_push({ repo, commits: 3 })).toMatchObject({ ok: false, message: "origin/main has commits you don't have, so the push was refused. Nothing was pushed: pull first." });
    expect(sh(remote, "git", "rev-parse", "main")).toBe(theirs);

    // and the fix: pull, then the push goes through
    expect((await tools.git_pull_rebase({ repo })).ok).toBe(true);
    expect(await tools.git_push({ repo, commits: 3 })).toMatchObject({ ok: true, pushed: 3 });
  });
});

describe("merged branches on origin", () => {
  it("git_branches says which branches origin has merged, and where origin lives", async () => {
    const { repo } = pair("remote-merged");
    sh(repo, "git", "branch", "done");
    sh(repo, "git", "push", "-q", "origin", "done");
    sh(repo, "git", "checkout", "-q", "-b", "wip");
    commit(repo, "w.txt", "w", "wip");
    sh(repo, "git", "push", "-q", "-u", "origin", "wip");
    sh(repo, "git", "checkout", "-q", "main");
    const by = Object.fromEntries((await tools.git_branches({ repos: [repo] })).branches.map((b) => [b.name, b]));
    expect(by.done).toMatchObject({ merged: true, remoteMerged: true, hasRemote: true });
    expect(by.wip).toMatchObject({ merged: false, remoteMerged: false, hasRemote: true });
    expect(by.main).toMatchObject({ isDefault: true, remoteMerged: false });
    expect(by.main!.originHost).toBe(""); // a folder, not a host
  });

  it("deletes on origin only what origin has merged, never the default branch or HEAD", async () => {
    const { repo, remote } = pair("remote-delete");
    sh(repo, "git", "branch", "done");
    sh(repo, "git", "checkout", "-q", "-b", "unmerged");
    commit(repo, "u.txt", "u", "unmerged");
    sh(repo, "git", "checkout", "-q", "main");
    sh(repo, "git", "push", "-q", "origin", "done", "unmerged");
    sh(repo, "git", "remote", "set-head", "origin", "main");
    const res = await tools.git_delete_branches({ repo, branches: ["done", "unmerged", "main", "HEAD"], remote: true });
    expect(res.deleted).toEqual(["done"]);
    expect(Object.fromEntries(res.skipped.map((s) => [s.name, s.reason]))).toEqual({
      unmerged: "origin's copy isn't merged into main",
      main: "it is the branch you are on",
      HEAD: expect.stringMatching(/not a valid branch name|default branch/),
    });
    expect(sh(remote, "git", "branch", "--format=%(refname:short)").split("\n").sort()).toEqual(["main", "unmerged"]);
    expect(res.message).toBe("Deleted 1 branch on origin, skipped 3.");
  });

  it("names the host of origin, never a user or token", () => {
    expect(remoteHost("git@github.com:sam/api.git")).toBe("github.com");
    expect(remoteHost("https://sam:ghp_secret@github.com/sam/api.git")).toBe("github.com");
    expect(remoteHost("ssh://git@gitlab.example.com:2222/team/api.git")).toBe("gitlab.example.com");
    expect(remoteHost("/srv/git/api.git")).toBe("");
    expect(remoteHost("../api.git")).toBe("");
    mkdirSync(path.join(sb.base, "x"), { recursive: true });
  });
});
