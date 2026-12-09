import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { assertRepo, assertTrashable, getRoots, knownCacheDirs, loadConfig, watHome } from "../src/node/allowlist.ts";
import { makeRepo, sandbox, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let outside: string;

beforeAll(() => {
  sb = sandbox();
  outside = path.join(sb.base, "outside");
  mkdirSync(path.join(outside, "proj/node_modules"), { recursive: true });
  mkdirSync(path.join(sb.root, "app/node_modules/dep"), { recursive: true });
  mkdirSync(path.join(sb.root, "app/src"), { recursive: true });
  mkdirSync(path.join(sb.root, "app/.next"), { recursive: true });
  mkdirSync(path.join(sb.root, "py/.venv"), { recursive: true });
  write(path.join(sb.root, "app/package.json"), "{}");
});

describe("config", () => {
  it("WAT_HOME and WAT_ROOTS override the defaults", () => {
    expect(watHome()).toBe(sb.watHome);
    expect(getRoots()).toEqual([sb.root]);
  });

  it("reads roots from config.json, expanding ~ and dropping missing ones", () => {
    const saved = process.env.WAT_ROOTS;
    delete process.env.WAT_ROOTS;
    try {
      mkdirSync(path.join(sb.home, "work"), { recursive: true });
      expect(getRoots()).toEqual([sb.root, path.join(sb.home, "work")]); // defaults: existing ~/code and ~/work
      writeFileSync(path.join(sb.watHome, "config.json"), JSON.stringify({ roots: ["~/work", "/does/not/exist", "relative", "/"] }));
      expect(loadConfig().roots).toContain(path.join(sb.home, "work"));
      expect(getRoots()).toEqual([path.join(sb.home, "work")]);
    } finally {
      process.env.WAT_ROOTS = saved;
      writeFileSync(path.join(sb.watHome, "config.json"), "not json");
    }
    expect(getRoots()).toEqual([sb.root]);
  });

  it("knows the cache dirs for this OS, all under the home directory", () => {
    const dirs = knownCacheDirs();
    expect(dirs.length).toBeGreaterThan(2);
    for (const d of dirs) expect(d.startsWith(sb.home + path.sep)).toBe(true);
    expect(dirs).toContain(path.join(sb.home, ".npm/_cacache"));
  });
});

describe("assertTrashable", () => {
  it("accepts junk folders inside a root", async () => {
    expect(await assertTrashable(path.join(sb.root, "app/node_modules"))).toEqual({ path: path.join(sb.root, "app/node_modules"), kind: "node_modules" });
    expect((await assertTrashable(path.join(sb.root, "app/.next"))).kind).toBe("next");
    expect((await assertTrashable(path.join(sb.root, "py/.venv"))).kind).toBe("venv");
  });

  it("normalizes .. inside the root", async () => {
    expect((await assertTrashable(path.join(sb.root, "app/src/../node_modules"))).path).toBe(path.join(sb.root, "app/node_modules"));
  });

  it("refuses the root itself, the home directory and /", async () => {
    await expect(assertTrashable(sb.root)).rejects.toThrow(/root/);
    await expect(assertTrashable(sb.home)).rejects.toThrow(/home|root/);
    await expect(assertTrashable("/")).rejects.toThrow();
    await expect(assertTrashable(path.dirname(sb.home))).rejects.toThrow();
  });

  it("refuses non-junk folders and files", async () => {
    await expect(assertTrashable(path.join(sb.root, "app"))).rejects.toThrow(/not a known junk/);
    await expect(assertTrashable(path.join(sb.root, "app/src"))).rejects.toThrow(/not a known junk/);
    await expect(assertTrashable(path.join(sb.root, "app/package.json"))).rejects.toThrow(/not a directory/);
    await expect(assertTrashable(path.join(sb.root, "app/missing"))).rejects.toThrow(/does not exist/);
    await expect(assertTrashable("node_modules")).rejects.toThrow(/absolute/);
    await expect(assertTrashable("")).rejects.toThrow();
  });

  it("refuses paths outside the roots, including via ..", async () => {
    await expect(assertTrashable(path.join(outside, "proj/node_modules"))).rejects.toThrow(/outside/);
    await expect(assertTrashable(path.join(sb.root, "../../outside/proj/node_modules"))).rejects.toThrow(/outside/);
    await expect(assertTrashable(path.join(sb.root, "app/../../../outside/proj/node_modules"))).rejects.toThrow(/outside/);
  });

  it("refuses symlink escapes", async () => {
    // a junk-named symlink inside the root pointing outside
    symlinkSync(path.join(outside, "proj/node_modules"), path.join(sb.root, "app/dist"));
    await expect(assertTrashable(path.join(sb.root, "app/dist"))).rejects.toThrow(/symlink/);
    // a symlinked parent directory leading outside
    symlinkSync(path.join(outside, "proj"), path.join(sb.root, "linked"));
    await expect(assertTrashable(path.join(sb.root, "linked/node_modules"))).rejects.toThrow(/outside/);
    // a symlink to a junk folder that is inside the root is still not the real thing
    symlinkSync(path.join(sb.root, "app/node_modules"), path.join(sb.root, "app/build"));
    await expect(assertTrashable(path.join(sb.root, "app/build"))).rejects.toThrow(/symlink/);
  });

  it("refuses .git and anything that is or lives in a git dir", async () => {
    const repo = makeRepo(sb.root, "gitty");
    await expect(assertTrashable(path.join(repo, ".git"))).rejects.toThrow(/\.git/);
    mkdirSync(path.join(repo, ".git/node_modules"));
    await expect(assertTrashable(path.join(repo, ".git/node_modules"))).rejects.toThrow(/\.git/);
    // a repo that happens to be called "build"
    const odd = makeRepo(sb.root, "build");
    await expect(assertTrashable(odd)).rejects.toThrow(/git repository/);
  });

  it("accepts children of a known cache dir but not the cache dir itself", async () => {
    const cache = path.join(sb.home, ".npm/_cacache");
    mkdirSync(path.join(cache, "content-v2/sha512"), { recursive: true });
    expect((await assertTrashable(path.join(cache, "content-v2"))).kind).toBe("other");
    await expect(assertTrashable(cache)).rejects.toThrow(/cache directory itself/);
    await expect(assertTrashable(path.join(cache, "content-v2/sha512"))).rejects.toThrow(/outside/);
    await expect(assertTrashable(path.join(sb.home, ".npm"))).rejects.toThrow();
  });
});

describe("assertRepo", () => {
  it("accepts a work tree inside a root and returns its realpath", async () => {
    const repo = makeRepo(sb.root, "ok-repo");
    expect(await assertRepo(repo)).toBe(repo);
    expect(await assertRepo(path.join(sb.root, "app/../ok-repo"))).toBe(repo);
  });

  it("refuses non-repos, relative paths and repos outside the roots", async () => {
    await expect(assertRepo(path.join(sb.root, "app"))).rejects.toThrow(/not a git/);
    await expect(assertRepo("ok-repo")).rejects.toThrow(/absolute/);
    await expect(assertRepo(path.join(sb.root, "nope"))).rejects.toThrow(/does not exist/);
    const far = makeRepo(outside, "far-repo");
    await expect(assertRepo(far)).rejects.toThrow(/outside/);
    symlinkSync(far, path.join(sb.root, "sneaky"));
    await expect(assertRepo(path.join(sb.root, "sneaky"))).rejects.toThrow(/outside/);
  });
});
