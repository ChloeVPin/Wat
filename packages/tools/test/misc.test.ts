import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { which } from "../src/node/exec.ts";
import { createGuardedNodeTools, createNodeTools, listActions, undoLast } from "../src/node/index.ts";
import { TOOL_NAMES } from "../src/specs.ts";
import { TOOLS } from "../src/specs.ts";
import { makeRepo, commit, sandbox, sh, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
const hasFfmpeg = !!which("ffmpeg") && !!which("ffprobe");

beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });

describe("createNodeTools", () => {
  it("implements every tool in the contract", () => {
    expect(Object.keys(tools).sort()).toEqual([...TOOL_NAMES].sort());
    for (const name of TOOL_NAMES) expect(typeof tools[name]).toBe("function");
    expect(Object.keys(createGuardedNodeTools()).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("query outputs satisfy the output schemas", async () => {
    const repo = makeRepo(sb.root, "schema-repo");
    commit(repo, ".env", "A=1", "add env");
    write(path.join(repo, "package.json"), JSON.stringify({ name: "schema-repo", engines: { node: ">=18" } }));
    write(path.join(repo, "node_modules/x/index.js"), "x");
    const g = createGuardedNodeTools();
    const calls: Array<[keyof typeof TOOLS, Record<string, unknown>]> = [
      ["last_context", {}], ["ports_list", {}], ["process_top", {}], ["git_log", { repo }], ["git_status", { repo }], ["git_graph", { repo }],
      ["git_branches", {}], ["repos_scan", {}], ["disk_junk", {}], ["docker_summary", {}], ["media_probe", { path: "/nope.mov" }],
      ["commits_since", { since: "last friday" }], ["toolchain", { cwd: repo }], ["port_owner", { port: 1 }],
      ["what_if", { command: "git reset --hard && rm -rf node_modules", cwd: repo }], ["what_if", { command: "ls", cwd: repo }],
    ];
    for (const [name, args] of calls) {
      const out = await g[name]!(args);
      const parsed = TOOLS[name].output.safeParse(out);
      expect(parsed.success, `${name}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues)}`).toBe(true);
    }
  });
});

describe("toolchain", () => {
  it("reads engines, .nvmrc, the lockfile and the installed node", async () => {
    const dir = path.join(sb.root, "tc/packages/app");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(sb.root, "tc/pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    writeFileSync(path.join(sb.root, "tc/.nvmrc"), "v20.11.1\n");
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "app", engines: { node: ">=4" }, packageManager: "pnpm@9.1.0+sha512.abc" }));
    mkdirSync(path.join(sb.home, ".nvm"));
    mkdirSync(path.join(sb.home, ".volta"));
    const saved = process.env.NVM_DIR;
    delete process.env.NVM_DIR;
    try {
      const res = await tools.toolchain({ cwd: dir });
      expect(res.node).toEqual({ required: ">=4", installed: process.version.slice(1), satisfies: true });
      expect(res.packageManager).toEqual({ name: "pnpm", version: "9.1.0", lockfile: "pnpm-lock.yaml" });
      expect(res.nvmrc).toBe("v20.11.1");
      expect(res.versionManagers).toEqual(expect.arrayContaining(["nvm", "volta"]));
    } finally {
      if (saved !== undefined) process.env.NVM_DIR = saved;
    }

    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "app", engines: { node: "^1" } }));
    expect((await tools.toolchain({ cwd: dir })).node).toMatchObject({ required: "^1", satisfies: false });

    const bare = path.join(sb.root, "bare");
    mkdirSync(bare);
    expect(await tools.toolchain({ cwd: bare })).toMatchObject({ node: { required: "", satisfies: true }, packageManager: { name: "", version: "", lockfile: "" }, nvmrc: "" });
    await expect(tools.toolchain({ cwd: path.join(sb.root, "missing") })).rejects.toThrow(/not a directory/);
    await expect(tools.toolchain({ cwd: "relative" })).rejects.toThrow(/absolute/);
  });
});

describe("open_url and clipboard_copy", () => {
  it("refuses anything that is not localhost", async () => {
    for (const url of ["https://example.com", "file:///etc/passwd", "http://localhost.evil.com/", "javascript:alert(1)", "not a url"]) {
      expect(await tools.open_url({ url }), url).toMatchObject({ ok: false });
    }
  });

  it("clipboard_copy reports honestly and never logs the text", async () => {
    const text = "API_TOKEN=supersecretvalue123";
    const res = await tools.clipboard_copy({ text });
    expect(typeof res.ok).toBe("boolean");
    const log = existsSync(path.join(sb.watHome, "actions.jsonl")) ? readFileSync(path.join(sb.watHome, "actions.jsonl"), "utf8") : "";
    expect(log).not.toContain("supersecretvalue123");
    if (res.ok) expect((await listActions()).at(-1)).toMatchObject({ tool: "clipboard_copy", args: { chars: text.length } });
  });
});

describe("action log", () => {
  it("records mutations with redacted args, skips failures, and undoLast passes over no-op actions", async () => {
    const repo = makeRepo(sb.root, "log-actions");
    const second = commit(repo, "a.txt", "a", "second");
    const before = (await listActions()).length;

    expect((await tools.gitignore_add({ repo, pattern: "API_TOKEN=abc123def456" })).added).toBe(true);
    expect((await tools.gitignore_add({ repo, pattern: "API_TOKEN=abc123def456" })).added).toBe(false); // nothing changed: not logged
    expect((await tools.git_untrack({ repo, path: "nope.txt" })).ok).toBe(false); // failure: not logged
    await tools.git_status({ repo }); // query: not logged

    const actions = (await listActions()).slice(before);
    expect(actions.map((a) => a.tool)).toEqual(["gitignore_add"]);
    expect(actions[0]).toMatchObject({ args: { repo, pattern: "API_TOKEN=[redacted:env]" }, inverse: { kind: "gitignore-line" }, undone: false });
    expect(actions[0]!.id).toMatch(/^a_/);
    expect(Number.isNaN(Date.parse(actions[0]!.at))).toBe(false);
    expect(statSync(path.join(sb.watHome, "actions.jsonl")).mode & 0o077).toBe(0);

    // the most recent real change is undone first: the .gitignore wat made for that line goes again …
    expect(await undoLast()).toMatchObject({ ok: true, message: expect.stringMatching(/from \.gitignore/) });
    expect(existsSync(path.join(repo, ".gitignore"))).toBe(false);

    // … while a no-op action after a git action is passed over
    await tools.git_undo_commit({ repo, mode: "soft" });
    const { logAction } = await import("../src/node/undo.ts");
    await logAction("open_url", { url: "http://localhost:3000" }, { kind: "guidance", message: "x", skip: true });
    expect(await undoLast()).toMatchObject({ ok: true });
    expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(second);
  });

  it("undoLast with an empty log", async () => {
    const saved = process.env.WAT_HOME;
    process.env.WAT_HOME = path.join(sb.base, "fresh-wat-home");
    try {
      expect(await listActions()).toEqual([]);
      expect(await undoLast()).toEqual({ ok: false, message: "Nothing to undo." });
    } finally {
      process.env.WAT_HOME = saved;
    }
  });

  it("a tampered log cannot point undo at arbitrary refs or repos", async () => {
    const repo = makeRepo(sb.root, "tamper");
    const headBefore = sh(repo, "git", "rev-parse", "HEAD");
    const { logAction } = await import("../src/node/undo.ts");
    await logAction("git_discard_last", { repo }, { kind: "git-ref", repo, ref: "refs/heads/main; rm -rf /", mode: "ff" });
    expect(await undoLast()).toMatchObject({ ok: false, message: expect.stringMatching(/isn't one of wat's/) });
    const outside = makeRepo(path.join(sb.base, "elsewhere3"), "x");
    await logAction("git_discard_last", { repo: outside }, { kind: "git-ref", repo: outside, ref: "refs/wat/backup/1", mode: "ff" });
    expect(await undoLast()).toMatchObject({ ok: false, message: expect.stringMatching(/outside/) });
    expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(headBefore);
  });
});

describe.skipIf(!hasFfmpeg)("media", () => {
  it("probes and converts into a new file without overwriting", async () => {
    const dir = path.join(sb.home, "clips");
    mkdirSync(dir);
    const input = path.join(dir, "demo clip.mp4");
    sh(dir, "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=30", "-pix_fmt", "yuv420p", input);

    const probe = await tools.media_probe({ path: input });
    expect(probe).toMatchObject({ path: input, exists: true, width: 320, height: 240, fps: 30, codec: "h264" });
    expect(probe.durationSec).toBeCloseTo(2, 0);
    expect(probe.bytes).toBe(statSync(input).size);
    expect(await tools.media_probe({ path: path.join(dir, "missing.mp4") })).toMatchObject({ exists: false, durationSec: 0, bytes: 0 });
    expect(await tools.media_probe({ path: dir })).toMatchObject({ exists: false });

    const progress: number[] = [];
    const first = await tools.media_convert({ input, width: 160, fps: 10, start: 0, end: 1, format: "gif" }, (f) => progress.push(f));
    expect(first).toMatchObject({ ok: true, output: path.join(dir, "demo clip-wat.gif") });
    expect(first.bytes).toBe(statSync(first.output).size);
    expect(readFileSync(first.output).subarray(0, 4).toString()).toBe("GIF8");
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((f) => f >= 0 && f <= 1)).toBe(true);
    expect(await tools.media_probe({ path: first.output })).toMatchObject({ width: 160, height: 120 });

    const second = await tools.media_convert({ input, width: 160, fps: 10, start: 0, end: 1, format: "gif" });
    expect(second.output).toBe(path.join(dir, "demo clip-wat-2.gif"));
    const third = await tools.media_convert({ input, width: 160, fps: 10, start: 0.5, end: 0, format: "mp4" });
    expect(third).toMatchObject({ ok: true, output: path.join(dir, "demo clip-wat.mp4") });

    // explicit outputs: never overwrite, right extension, sane location
    const firstBytes = readFileSync(first.output);
    expect(await tools.media_convert({ input, output: first.output, width: 160, fps: 10, start: 0, end: 1, format: "gif" })).toMatchObject({ ok: false, message: expect.stringMatching(/never overwrites/) });
    expect(readFileSync(first.output).equals(firstBytes)).toBe(true);
    expect(await tools.media_convert({ input, output: input, width: 160, fps: 10, start: 0, end: 1, format: "mp4" })).toMatchObject({ ok: false });
    expect(await tools.media_convert({ input, output: path.join(dir, "x.sh"), width: 160, fps: 10, start: 0, end: 1, format: "gif" })).toMatchObject({ ok: false });
    expect(await tools.media_convert({ input, output: path.join(sb.base, "out.gif"), width: 160, fps: 10, start: 0, end: 1, format: "gif" })).toMatchObject({ ok: false, message: expect.stringMatching(/home folder/) });
    const named = await tools.media_convert({ input, output: path.join(sb.home, "named.webm"), width: 160, fps: 10, start: 0, end: 1, format: "webm" });
    expect(named).toMatchObject({ ok: true, output: path.join(sb.home, "named.webm") });

    // bad input
    expect(await tools.media_convert({ input: dir, width: 160, fps: 10, start: 0, end: 1, format: "gif" })).toMatchObject({ ok: false });
    expect(await tools.media_convert({ input: "demo.mp4", width: 160, fps: 10, start: 0, end: 1, format: "gif" })).toMatchObject({ ok: false });
    expect(await tools.media_convert({ input, width: 160, fps: 10, start: 2, end: 1, format: "gif" })).toMatchObject({ ok: false, message: expect.stringMatching(/end time/) });
    const text = path.join(dir, "notes.txt");
    writeFileSync(text, "not a video");
    const bad = await tools.media_convert({ input: text, width: 160, fps: 10, start: 0, end: 1, format: "gif" });
    expect(bad.ok).toBe(false);
    expect(existsSync(path.join(dir, "notes-wat.gif"))).toBe(false); // no partial file left behind

    expect((await listActions()).filter((a) => a.tool === "media_convert")).toHaveLength(4);
  });
});

describe("command_rerun in the host's own terminal", () => {
  const typed: [string, string][] = [];
  const own = {
    find: (id: string) => (id === "t_abc_3" ? { cmd: "cd api && npm run dev" } : null),
    send: async (id: string, command: string) => (typed.push([id, command]), { ok: true, method: "terminal" as const, message: "Typed into wat's terminal." }),
  };

  it("a command that terminal logged is typed back into it, exactly, and nowhere else", async () => {
    const t = createGuardedNodeTools({ terminal: own, clipboard: () => { throw new Error("not the clipboard"); } });
    expect(await t.command_rerun({ historyId: "t_abc_3" })).toMatchObject({ ok: true, method: "terminal", command: "cd api && npm run dev" });
    expect(await t.command_rerun({ historyId: "t_abc_3", env: { PORT: "3001" } })).toMatchObject({ ok: true, command: "cd api && PORT=3001 npm run dev" });
    expect(typed).toEqual([["t_abc_3", "cd api && npm run dev"], ["t_abc_3", "cd api && PORT=3001 npm run dev"]]);
  });

  it("the same rules as any rerun: no variables that load code, and an id it doesn't know is looked up in the history", async () => {
    const t = createGuardedNodeTools({ terminal: own, clipboard: () => true });
    const before = typed.length;
    expect(await t.command_rerun({ historyId: "t_abc_3", env: { NODE_OPTIONS: "--require ./x.js" } })).toMatchObject({ ok: false });
    expect(await t.command_rerun({ historyId: "t_other_1" })).toMatchObject({ ok: false, message: expect.stringMatching(/no longer in the history/) });
    expect(typed.length).toBe(before);
  });

  it("a logged line that spans lines is refused, not typed", async () => {
    const t = createNodeTools({ terminal: { ...own, find: () => ({ cmd: "echo a\necho b" }) } });
    const before = typed.length;
    expect(await t.command_rerun({ historyId: "t_abc_9" })).toMatchObject({ ok: false });
    expect(typed.length).toBe(before);
  });
});
