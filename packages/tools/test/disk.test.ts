import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { dirSize } from "../src/node/disk.ts";
import { createNodeTools, invalidateDiskCache, listActions, undoLast } from "../src/node/index.ts";
import { makeRepo, sandbox, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
const big = "x".repeat(64 * 1024);

beforeAll(() => {
  sb = sandbox();
  tools = createNodeTools();
  expect(os.homedir()).toBe(sb.home); // the real home (and its Trash) is out of reach
});

function trashDir(): string {
  return process.platform === "darwin" ? path.join(sb.home, ".Trash") : path.join(sb.home, ".local/share/Trash/files");
}

describe("disk_junk", () => {
  it("finds junk with sizes, project names and staleness, and avoids false positives", async () => {
    const root = sb.root;
    // a node project, last touched 40 days ago
    write(path.join(root, "web/package.json"), JSON.stringify({ name: "@acme/web" }));
    write(path.join(root, "web/node_modules/dep/index.js"), big);
    write(path.join(root, "web/node_modules/dep/node_modules/nested/index.js"), big); // not reported separately
    write(path.join(root, "web/.next/cache/data"), big);
    write(path.join(root, "web/dist/out.js"), big);
    write(path.join(root, "web/build/out.js"), big);
    const old = new Date(Date.now() - 40 * 86400_000);
    utimesSync(path.join(root, "web/package.json"), old, old);
    // rust + python
    write(path.join(root, "nested/deeper/crate/Cargo.toml"), "[package]");
    write(path.join(root, "nested/deeper/crate/target/debug/bin"), big);
    write(path.join(root, "py/.venv/pyvenv.cfg"), "home = /usr");
    write(path.join(root, "py/.venv/lib/site.py"), big);
    // things that must NOT be reported
    write(path.join(root, "notes/build/instructions.txt"), big); // "build" without a manifest
    write(path.join(root, "notes/dist/thing.txt"), big);
    write(path.join(root, "java/target/classes/A.class"), big); // target without Cargo.toml
    write(path.join(root, "tools/venv/README"), "not a virtualenv");
    write(path.join(root, ".hidden/node_modules/x/index.js"), big); // inside a dot dir
    mkdirSync(path.join(sb.base, "outside/node_modules"), { recursive: true });
    symlinkSync(path.join(sb.base, "outside"), path.join(root, "link")); // symlinks are not followed
    // a known cache
    write(path.join(sb.home, ".npm/_cacache/content-v2/blob"), big);

    invalidateDiskCache();
    const res = await tools.disk_junk({});
    const rel = (p: string) => path.relative(sb.home, p);
    expect(res.items.map((i) => `${i.kind} ${rel(i.path)}`).sort()).toEqual([
      "build code/web/build",
      "dist code/web/dist",
      "next code/web/.next",
      "node_modules code/web/node_modules",
      "other .npm/_cacache",
      "target code/nested/deeper/crate/target",
      "venv code/py/.venv",
    ]);
    const nm = res.items.find((i) => i.kind === "node_modules")!;
    expect(nm.project).toBe("@acme/web");
    expect(nm.bytes).toBeGreaterThanOrEqual(2 * 64 * 1024);
    expect(nm.staleDays).toBe(40);
    expect(Number.isNaN(Date.parse(nm.modifiedAt))).toBe(false);
    expect(res.items.find((i) => i.kind === "target")).toMatchObject({ project: "crate", staleDays: 0 });
    expect(res.items.find((i) => i.kind === "other")).toMatchObject({ project: "npm cache" });
    expect(res.totalBytes).toBe(res.items.reduce((n, i) => n + i.bytes, 0));
    expect([...res.items].sort((a, b) => b.bytes - a.bytes)).toEqual(res.items);
    expect(Number.isNaN(Date.parse(res.scannedAt))).toBe(false);

    // cached for 60s …
    write(path.join(root, "fresh/package.json"), "{}");
    write(path.join(root, "fresh/node_modules/a/index.js"), big);
    expect(await tools.disk_junk({})).toBe(res);
    // … until invalidated
    invalidateDiskCache();
    expect((await tools.disk_junk({})).items.some((i) => i.path === path.join(root, "fresh/node_modules"))).toBe(true);

    // narrowed roots: only inside the allowlist, and no caches
    const narrowed = await tools.disk_junk({ roots: [path.join(root, "py"), sb.base, "/"] });
    expect(narrowed.items.map((i) => rel(i.path))).toEqual(["code/py/.venv"]);
  });

  it("dirSize measures a tree", async () => {
    write(path.join(sb.base, "sized/a/one"), big);
    write(path.join(sb.base, "sized/b/two"), big);
    expect(await dirSize(path.join(sb.base, "sized"))).toBeGreaterThanOrEqual(2 * 64 * 1024);
  });
});

describe("trash_paths", () => {
  it("moves junk to the Trash, reports bytes, refuses everything else, and never deletes", async () => {
    const proj = path.join(sb.root, "trashme");
    write(path.join(proj, "package.json"), "{}");
    write(path.join(proj, "node_modules/dep/index.js"), big);
    write(path.join(proj, "dist/out.js"), big);
    write(path.join(proj, "src/index.ts"), "export {}");
    const repo = makeRepo(sb.root, "trash-repo");
    mkdirSync(path.join(sb.base, "elsewhere/node_modules"), { recursive: true });

    invalidateDiskCache();
    const before = await tools.disk_junk({});
    expect(before.items.some((i) => i.path === path.join(proj, "node_modules"))).toBe(true);

    const res = await tools.trash_paths({
      paths: [
        path.join(proj, "node_modules"),
        path.join(proj, "dist"),
        path.join(proj, "src"),              // not junk
        proj,                                 // a project
        sb.root,                              // the root itself
        sb.home,                              // home
        repo,                                 // a repo
        path.join(repo, ".git"),
        path.join(sb.base, "elsewhere/node_modules"), // outside the roots
        `${sb.root}/trashme/../../../elsewhere/node_modules`,
        path.join(proj, "missing/node_modules"),
        "relative/node_modules",
        "/",
      ],
    });
    expect(res.trashed).toEqual([path.join(proj, "node_modules"), path.join(proj, "dist")]);
    expect(res.refused).toHaveLength(11);
    expect(res.ok).toBe(false); // some were refused
    expect(res.bytesFreed).toBeGreaterThanOrEqual(2 * 64 * 1024);
    expect(res.message).toMatch(/Moved 2 folders to the Trash, refused 11/);

    // gone from the project, everything else untouched
    expect(existsSync(path.join(proj, "node_modules"))).toBe(false);
    expect(existsSync(path.join(proj, "dist"))).toBe(false);
    expect(existsSync(path.join(proj, "src/index.ts"))).toBe(true);
    expect(existsSync(path.join(repo, ".git"))).toBe(true);
    expect(existsSync(path.join(sb.base, "elsewhere/node_modules"))).toBe(true);

    // …and recoverable from the (sandboxed) Trash, content intact
    const names = readdirSync(trashDir());
    const nm = names.find((n) => n.startsWith("node_modules"))!;
    expect(nm).toBeTruthy();
    expect(names.some((n) => n.startsWith("dist"))).toBe(true);
    expect(readFileSync(path.join(trashDir(), nm, "dep/index.js"), "utf8")).toBe(big);
    if (process.platform === "linux") {
      const info = readFileSync(path.join(sb.home, ".local/share/Trash/info", `${nm}.trashinfo`), "utf8");
      expect(info).toMatch(/^\[Trash Info\]\nPath=.*\/code\/trashme\/node_modules\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
    }

    // the scan cache was invalidated
    expect((await tools.disk_junk({})).items.some((i) => i.path === path.join(proj, "node_modules"))).toBe(false);

    // logged with exactly where each went in the Trash; undo puts both back, content intact
    const last = (await listActions()).at(-1)!;
    expect(last).toMatchObject({ tool: "trash_paths", inverse: { kind: "trash", items: [{ from: path.join(proj, "node_modules"), at: path.join(trashDir(), nm) }, { from: path.join(proj, "dist") }] } });
    expect(await undoLast()).toEqual({ ok: true, message: "Put back 2 folders." });
    expect(readFileSync(path.join(proj, "node_modules/dep/index.js"), "utf8")).toBe(big);
    expect(readFileSync(path.join(proj, "dist/out.js"), "utf8")).toBe(big);
    expect(readdirSync(trashDir()).some((n) => n === nm)).toBe(false);
  });

  it("trashing the same name twice does not clobber the first", async () => {
    for (const p of ["one", "two"]) {
      write(path.join(sb.root, p, "node_modules/marker.txt"), p);
      expect((await tools.trash_paths({ paths: [path.join(sb.root, p, "node_modules")] })).ok).toBe(true);
    }
    const markers = readdirSync(trashDir())
      .filter((n) => n.startsWith("node_modules") && existsSync(path.join(trashDir(), n, "marker.txt")))
      .map((n) => readFileSync(path.join(trashDir(), n, "marker.txt"), "utf8"));
    expect(markers.sort()).toEqual(["one", "two"]);
  });

  it("a known cache dir means its contents; the folder itself stays", async () => {
    const cache = path.join(sb.home, ".npm/_cacache");
    write(path.join(cache, "index-v5/aa/entry"), big);
    write(path.join(cache, "tmp/file"), big);
    const res = await tools.trash_paths({ paths: [cache] });
    expect(res.trashed).toEqual([cache]);
    expect(res.bytesFreed).toBeGreaterThanOrEqual(2 * 64 * 1024);
    expect(existsSync(cache)).toBe(true);
    expect(readdirSync(cache).filter((n) => !n.startsWith("."))).toEqual([]);
    expect(await tools.trash_paths({ paths: [cache] })).toMatchObject({ ok: false, trashed: [], refused: [{ path: cache }] });
  });

  it("nothing to do is not logged", async () => {
    const n = (await listActions()).length;
    expect(await tools.trash_paths({ paths: [] })).toMatchObject({ ok: false, bytesFreed: 0, trashed: [], refused: [] });
    expect(await tools.trash_paths({ paths: [sb.home] })).toMatchObject({ ok: false, trashed: [] });
    expect((await listActions()).length).toBe(n);
  });
});
