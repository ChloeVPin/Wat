import { mkdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createGuardedNodeTools } from "../src/node/index.ts";
import { TOOLS } from "../src/specs.ts";
import { sandbox, sh, write, type Sandbox } from "./helpers.ts";

let box: Sandbox;
let repo: string;
let origin: string;
let tools: ReturnType<typeof createGuardedNodeTools>;

beforeAll(() => {
  box = sandbox();
  tools = createGuardedNodeTools({ home: box.home });
  origin = path.join(box.base, "wi-origin.git");
  mkdirSync(origin);
  sh(origin, "git", "init", "--bare", "-b", "main");
  repo = path.join(box.root, "wi");
  sh(box.root, "git", "clone", origin, repo);
  write(path.join(repo, "a.txt"), "a\n");
  sh(repo, "git", "add", "-A");
  sh(repo, "git", "commit", "-m", "base");
  sh(repo, "git", "push", "-u", "origin", "main");
  // a teammate pushes; this clone fetches it, then commits on top of the old base
  const other = path.join(box.base, "wi-other");
  sh(box.base, "git", "clone", origin, other);
  write(path.join(other, "t.txt"), "t\n");
  sh(other, "git", "add", "-A");
  sh(other, "git", "commit", "-m", "Add coupons");
  sh(other, "git", "push");
  sh(repo, "git", "fetch");
  write(path.join(repo, "m.txt"), "m\n");
  sh(repo, "git", "add", "-A");
  sh(repo, "git", "commit", "-m", "mine");
  write(path.join(repo, "a.txt"), "changed\n");
});

const ok = (out: unknown) => {
  const p = TOOLS.what_if.output.safeParse(out);
  expect(p.success, p.success ? "" : JSON.stringify(p.error.issues)).toBe(true);
  return out as ReturnType<typeof TOOLS.what_if.output.parse>;
};

describe("what_if", () => {
  it("a force push: the guard's facts, read from this clone, and the safe version that keeps what it would drop", async () => {
    const before = sh(repo, "git", "rev-parse", "origin/main");
    const w = ok(await tools.what_if({ command: "git push --force", cwd: repo }));
    expect(w).toMatchObject({ command: "git push --force", repo, stakes: "high" });
    expect(w.items).toHaveLength(1);
    expect(w.items[0]).toMatchObject({ kind: "git-force-push", title: "Force push to origin/main", would: "overwrite origin/main and drop 1 commit that is only there" });
    expect(w.items[0]!.list?.items.join(" ")).toContain("Add coupons");
    expect(w.safe?.command).toBe(`git branch kept/main-${before.slice(0, 7)} origin/main && git push --force-with-lease`);
    // nothing ran and nothing was fetched
    expect(sh(repo, "git", "rev-parse", "origin/main")).toBe(before);
    expect(sh(origin, "git", "rev-parse", "main")).toBe(before);
  });
  it("a reset --hard names the uncommitted file it would discard", async () => {
    const w = ok(await tools.what_if({ command: "git reset --hard HEAD~1", cwd: repo }));
    expect(w.items[0]).toMatchObject({ kind: "git-reset-hard" });
    expect(JSON.stringify(w.items[0])).toContain("a.txt");
    expect(w.safe?.command).toBe("git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1");
  });
  it("nothing risky: no items, stakes none, and the repo it is in", async () => {
    const w = ok(await tools.what_if({ command: "git status && ls", cwd: path.join(repo) }));
    expect(w).toMatchObject({ items: [], safe: null, stakes: "none", repo });
    const out = ok(await tools.what_if({ command: "ls", cwd: box.home }));
    expect(out.repo).toBe("");
  });
  it("a secret typed on the line is not in what it shows", async () => {
    const token = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
    const w = ok(await tools.what_if({ command: `GITHUB_TOKEN=${token} git push --force`, cwd: repo }));
    expect(JSON.stringify({ command: w.command, items: w.items, shown: w.safe?.command })).not.toContain(token);
    // Copy gives back the line exactly as it would be typed (what is set before git goes with both halves: GIT_DIR=… would)
    const tip = sh(repo, "git", "rev-parse", "origin/main").slice(0, 7);
    expect(w.safe?.run).toBe(`GITHUB_TOKEN=${token} git branch kept/main-${tip} origin/main && GITHUB_TOKEN=${token} git push --force-with-lease`);
  });
  it("refuses a folder that isn't there, and a relative one", async () => {
    await expect(tools.what_if({ command: "ls", cwd: path.join(box.root, "nope") })).rejects.toThrow(/isn't a folder/);
    await expect(tools.what_if({ command: "ls", cwd: "relative/dir" })).rejects.toThrow();
  });
});
