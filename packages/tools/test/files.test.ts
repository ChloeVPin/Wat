import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/specs.ts";
import { createNodeTools, listActions } from "../src/node/index.ts";
import { sandbox, write, type Sandbox } from "./helpers.ts";

const make = () => {
  const sb = sandbox();
  return { sb, tools: createNodeTools() };
};

function trashRoot(sb: Sandbox): string {
  return process.platform === "darwin" ? path.join(sb.home, ".Trash") : path.join(sb.home, ".local/share/Trash");
}

function trashFile(sb: Sandbox, name: string, bytes: string, originalPath = ""): string {
  const root = trashRoot(sb);
  const at = process.platform === "darwin" ? path.join(root, name) : path.join(root, "files", name);
  write(at, bytes);
  if (process.platform !== "darwin") {
    const encoded = originalPath.split("/").map(encodeURIComponent).join("/");
    write(path.join(root, "info", `${name}.trashinfo`), `[Trash Info]\nPath=${encoded}\nDeletionDate=2026-12-09T10:11:12\n`);
  }
  return at;
}

describe("trash_list", () => {
  it("reports an empty Trash as empty, not as an error", async () => {
    const { tools } = make();
    const res = await tools.trash_list({ sort: "size", limit: 50 });
    expect(res.items).toEqual([]);
    expect(res.count).toBe(0);
    expect(res.totalBytes).toBe(0);
    expect(res.message).toBe("");
  });

  it("lists names, kinds, sizes and current Trash paths, sorts and caps without hiding the total", async () => {
    const { sb, tools } = make();
    trashFile(sb, "small.txt", "x".repeat(10), path.join(sb.home, "Downloads/small.txt"));
    trashFile(sb, "large.txt", "x".repeat(5000), path.join(sb.home, "Downloads/large.txt"));
    const res = await tools.trash_list({ sort: "size", limit: 1 });
    expect(res.count).toBe(2);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ name: "large.txt", kind: "file" });
    expect(res.items[0]!.bytes).toBeGreaterThanOrEqual(5000);
    expect(res.items[0]!.path).toContain("large.txt");
    expect(res.totalBytes).toBeGreaterThanOrEqual(5010);
    expect(res.truncated).toBe(true);
    if (process.platform !== "darwin") {
      expect(res.items[0]!.originalPath).toBe(path.join(sb.home, "Downloads/large.txt"));
      expect(res.items[0]!.trashedAt).toBe("2026-12-09T10:11:12.000Z");
    }
  });

  it("says when the Trash cannot be read instead of presenting it as empty", async () => {
    const { sb, tools } = make();
    const unreadable = process.platform === "darwin" ? trashRoot(sb) : path.join(trashRoot(sb), "files");
    mkdirSync(unreadable, { recursive: true });
    chmodSync(unreadable, 0o000);
    const pathEnv = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const res = await tools.trash_list({ sort: "size", limit: 50 });
      expect(res.items).toEqual([]);
      expect(res.message).toMatch(/macOS would not let wat read the Trash|EACCES|EPERM|Permission/i);
    } finally {
      process.env.PATH = pathEnv;
      chmodSync(unreadable, 0o700);
    }
  });

  it("marks a trashed folder partial when part of it cannot be measured", async () => {
    const { sb, tools } = make();
    const at = process.platform === "darwin" ? path.join(trashRoot(sb), "folder") : path.join(trashRoot(sb), "files/folder");
    write(path.join(at, "locked/x"), "x".repeat(100));
    chmodSync(path.join(at, "locked"), 0o000);
    try {
      const res = await tools.trash_list({ sort: "size", limit: 50 });
      expect(res.truncated).toBe(true);
    } finally {
      chmodSync(path.join(at, "locked"), 0o755);
    }
  });

  it("skips entries whose names look secret", async () => {
    const { sb, tools } = make();
    trashFile(sb, ".env", "SECRET=1", path.join(sb.home, ".env"));
    trashFile(sb, "ordinary.txt", "hello", path.join(sb.home, "ordinary.txt"));
    const res = await tools.trash_list({ sort: "size", limit: 50 });
    expect(res.items.map((i) => i.name)).toEqual(["ordinary.txt"]);
  });
});

describe("folder_find", () => {
  it("finds folders case-insensitively inside home and skips denied or secret places", async () => {
    const { sb, tools } = make();
    mkdirSync(path.join(sb.home, "Documents/Invoices"), { recursive: true });
    mkdirSync(path.join(sb.home, "Documents/invoices backup"), { recursive: true });
    mkdirSync(path.join(sb.home, ".ssh/invoices"), { recursive: true });
    mkdirSync(path.join(sb.home, "Library/Application Support/Google/Chrome/invoices"), { recursive: true });
    mkdirSync(path.join(sb.home, "code/app/node_modules/invoices"), { recursive: true });
    write(path.join(sb.home, "Documents/invoices.txt"), "a file is not a match");
    const res = await tools.folder_find({ name: "invoice", withSize: false, limit: 10 });
    expect(res.matches.map((m) => path.relative(sb.home, m.path)).sort()).toEqual(["Documents/Invoices", "Documents/invoices backup"]);
    expect(res.matches.every((m) => !m.path.includes(".ssh") && !m.path.includes("Chrome") && !m.path.includes("node_modules"))).toBe(true);
    expect(res.searched[0]).toContain(sb.home);
  });

  it("reports no matches as empty within the time budget", async () => {
    const { sb, tools } = make();
    mkdirSync(path.join(sb.home, "Documents/Invoices"), { recursive: true });
    const res = await tools.folder_find({ name: "no-such-folder-name", withSize: false, limit: 10 });
    expect(res.matches).toEqual([]);
    expect(res.truncated).toBe(false);
  });

  it("fails rather than silently answering empty when the folder being searched cannot be read", async () => {
    const { sb, tools } = make();
    const dir = path.join(sb.home, "locked-search");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o000);
    try {
      await expect(tools.folder_find({ name: "invoice", under: dir, withSize: false, limit: 10 })).rejects.toThrow(/EACCES|EPERM|permission/i);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it("refuses a search outside the read scope", async () => {
    const { sb, tools } = make();
    await expect(tools.folder_find({ name: "x", under: sb.base, withSize: false, limit: 10 })).rejects.toThrow(/outside your home|under must/);
    await expect(tools.folder_find({ name: "x", under: path.join(sb.home, ".ssh"), withSize: false, limit: 10 })).rejects.toThrow(/private folder/);
    if (process.platform === "darwin") {
      await expect(tools.folder_find({ name: "x", under: path.join(sb.home, ".SSH"), withSize: false, limit: 10 })).rejects.toThrow(/private folder/);
      await expect(tools.folder_find({ name: "x", under: path.join(sb.home, "library/keychains"), withSize: false, limit: 10 })).rejects.toThrow(/private folder/);
    }
  });
});

describe("folder_size", () => {
  it("measures an empty folder as zero files with no children", async () => {
    const { sb, tools } = make();
    const dir = path.join(sb.home, "empty-folder");
    mkdirSync(dir, { recursive: true });
    const res = await tools.folder_size({ path: dir, top: 8 });
    expect(res.files).toBe(0);
    expect(res.children).toEqual([]);
    expect(res.partial).toBe(false);
  });

  it("measures a folder and lists its biggest direct children without secret names", async () => {
    const { sb, tools } = make();
    const dir = path.join(sb.home, "Downloads");
    write(path.join(dir, "big.bin"), "x".repeat(4096));
    write(path.join(dir, "small.txt"), "x");
    write(path.join(dir, ".env"), "x".repeat(100_000));
    mkdirSync(path.join(dir, "folder/nested"), { recursive: true });
    write(path.join(dir, "folder/nested/x.bin"), "x".repeat(2048));
    const res = await tools.folder_size({ path: dir, top: 3 });
    expect(res.path).toBe(await import("node:fs/promises").then((fs) => fs.realpath(dir)));
    expect(res.bytes).toBeGreaterThan(0);
    expect(res.files).toBe(3);
    expect(res.bytes).toBeLessThan(50_000);
    expect(res.children.map((c) => c.name)).not.toContain(".env");
    expect(res.children[0]!.bytes).toBeGreaterThanOrEqual(res.children.at(-1)!.bytes);
    expect(res.children.map((c) => c.kind)).toContain("folder");
  });

  it("marks direct developer-junk children the existing disk cleanup flow can reclaim", async () => {
    const { sb, tools } = make();
    const proj = path.join(sb.root, "app");
    write(path.join(proj, "package.json"), "{}");
    write(path.join(proj, "node_modules/dep/index.js"), "x".repeat(2048));
    const res = await tools.folder_size({ path: proj, top: 8 });
    expect(res.children.find((c) => c.name === "node_modules")).toMatchObject({ kind: "folder", reclaimable: true });
  });

  it("does not list or descend into denylisted children when measuring home", async () => {
    const { sb, tools } = make();
    write(path.join(sb.home, ".ssh/id_rsa"), "x".repeat(100_000));
    write(path.join(sb.home, "ordinary.txt"), "x");
    const res = await tools.folder_size({ path: sb.home, top: 12 });
    expect(res.children.map((c) => c.name)).not.toContain(".ssh");
    expect(res.children.map((c) => c.name)).toContain("ordinary.txt");
    expect(res.bytes).toBeLessThan(50_000);
  });

  it("refuses out-of-scope, missing, file and denylisted paths", async () => {
    const { sb, tools } = make();
    write(path.join(sb.home, "file.txt"), "x");
    mkdirSync(path.join(sb.home, ".ssh/keys"), { recursive: true });
    await expect(tools.folder_size({ path: "/etc", top: 8 })).rejects.toThrow(/outside your home/);
    await expect(tools.folder_size({ path: path.join(sb.home, "missing"), top: 8 })).rejects.toThrow(/does not exist/);
    await expect(tools.folder_size({ path: path.join(sb.home, "file.txt"), top: 8 })).rejects.toThrow(/not a folder/);
    await expect(tools.folder_size({ path: path.join(sb.home, ".ssh"), top: 8 })).rejects.toThrow(/private folder/);
  });

  it("reports unreadable folders as partial rather than hanging or pretending to be exact", async () => {
    const { sb, tools } = make();
    const dir = path.join(sb.home, "locked");
    write(path.join(dir, "child/x"), "x".repeat(100));
    chmodSync(path.join(dir, "child"), 0o000);
    try {
      const res = await tools.folder_size({ path: dir, top: 8 });
      expect(res.partial).toBe(true);
      expect(res.message).toMatch(/partial|could not be measured/i);
    } finally {
      chmodSync(path.join(dir, "child"), 0o755);
    }
  });
});

describe("reveal_path", () => {
  it("uses the platform reveal command with fixed arguments, only for an existing scoped path", async () => {
    const { sb, tools } = make();
    const target = path.join(sb.home, "Documents/report.txt");
    write(target, "x");
    const bin = path.join(sb.base, "bin");
    const log = path.join(sb.base, "reveal-args");
    const command = process.platform === "darwin" ? "open" : "xdg-open";
    write(path.join(bin, command), `#!/bin/sh
printf '%s\n' "$@" > ${JSON.stringify(log).slice(1, -1)}
`);
    chmodSync(path.join(bin, command), 0o755);
    const pathEnv = process.env.PATH;
    process.env.PATH = bin;
    try {
      const res = await tools.reveal_path({ path: target });
      expect(res.ok).toBe(true);
      const real = realpathSync(target);
      const args = readFileSync(log, "utf8").trim().split("\n");
      expect(args).toEqual(process.platform === "darwin" ? ["-R", real] : [path.dirname(real)]);
    } finally {
      process.env.PATH = pathEnv;
    }
    await expect(tools.reveal_path({ path: path.join(sb.base, "outside") })).rejects.toThrow(/outside your home|not a path/);
  });
});

describe("zod input validation", () => {
  it("rejects relative paths, dot-dot segments, NUL bytes and overlong folder names before implementations run", () => {
    for (const input of [{ path: "Downloads", top: 8 }, { path: "/tmp/../etc", top: 8 }, { path: "/tmp/\0x", top: 8 }]) {
      expect(TOOLS.folder_size.input.safeParse(input).success).toBe(false);
    }
    expect(TOOLS.reveal_path.input.safeParse({ path: "../x" }).success).toBe(false);
    expect(TOOLS.trash_put_back.input.safeParse({ path: "/tmp/x", originalPath: "/tmp/../x" }).success).toBe(false);
    expect(TOOLS.folder_find.input.safeParse({ name: "a/b", withSize: false, limit: 10 }).success).toBe(false);
  });
});

describe("trash_put_back", () => {
  it("puts back something wat itself moved to the Trash", async () => {
    const { sb, tools } = make();
    const proj = path.join(sb.root, "app");
    write(path.join(proj, "package.json"), "{}");
    write(path.join(proj, "node_modules/dep/index.js"), "x".repeat(100));
    const original = path.join(proj, "node_modules");
    const moved = await tools.trash_paths({ paths: [original] });
    expect(moved.trashed).toHaveLength(1);
    const dir = process.platform === "darwin" ? trashRoot(sb) : path.join(trashRoot(sb), "files");
    const at = path.join(dir, readdirSync(dir).find((n) => n.startsWith("node_modules"))!);
    if (process.platform === "darwin") {
      const listed = await tools.trash_list({ sort: "size", limit: 50 });
      expect(listed.items.find((i) => i.path === at)?.originalPath).toBe(original);
    }
    const res = await tools.trash_put_back({ path: at, originalPath: original });
    expect(res).toMatchObject({ ok: true });
    expect(existsSync(original)).toBe(true);
    expect(existsSync(at)).toBe(false);
    const logged = (await listActions(sb.home)).at(-1);
    expect(logged?.tool).toBe("trash_put_back");
    expect(logged?.inverse && "kind" in logged.inverse && logged.inverse.kind === "guidance" ? logged.inverse.commands?.[0] : "").toContain("mv ");
  });

  it("refuses an occupied destination, a non-Trash source and a mismatched original path", async () => {
    const { sb, tools } = make();
    const proj = path.join(sb.root, "app");
    write(path.join(proj, "package.json"), "{}");
    write(path.join(proj, "node_modules/dep/index.js"), "x");
    const original = path.join(proj, "node_modules");
    await tools.trash_paths({ paths: [original] });
    mkdirSync(original, { recursive: true });
    const dir = process.platform === "darwin" ? trashRoot(sb) : path.join(trashRoot(sb), "files");
    const at = path.join(dir, readdirSync(dir).find((n) => n.startsWith("node_modules"))!);
    expect((await tools.trash_put_back({ path: at, originalPath: original })).ok).toBe(false);
    expect((await tools.trash_put_back({ path: path.join(sb.home, "not-trash"), originalPath: path.join(sb.home, "x") })).ok).toBe(false);
    expect((await tools.trash_put_back({ path: at, originalPath: path.join(sb.home, "somewhere-else") })).ok).toBe(false);
  });

  it.skipIf(process.platform === "darwin")("restores a file using freedesktop metadata, and removes only that item's trashinfo", async () => {
    const { sb, tools } = make();
    const original = path.join(sb.home, "Documents/invoices-old.zip");
    mkdirSync(path.dirname(original), { recursive: true });
    const at = trashFile(sb, "invoices-old.zip", "zipbytes", original);
    const info = path.join(trashRoot(sb), "info", "invoices-old.zip.trashinfo");
    const res = await tools.trash_put_back({ path: at, originalPath: original });
    expect(res.ok).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(existsSync(at)).toBe(false);
    expect(existsSync(info)).toBe(false);
  });
});
