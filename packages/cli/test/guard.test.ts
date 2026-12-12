import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseGuardArgs, selfCommand } from "../src/guard.ts";
import { parseArgs } from "../src/main.ts";
import { freeName, refusal, trashInfo } from "../src/trash.ts";
import { CLI, cleanEnv, cleanupTmp, fakeApp, runCli, tmpDir, type FakeApp } from "./helpers.ts";

let app: FakeApp;
let home: string;
let env: Record<string, string>;

beforeEach(async () => {
  app = await fakeApp();
  home = tmpDir();
  app.writeRuntime(home);
  env = cleanEnv({ WAT_HOME: home, HOME: home });
});
afterEach(async () => {
  await app.close();
});
afterAll(cleanupTmp);

const hookIn = (command: string, tool = "Bash", cwd = "/tmp") =>
  JSON.stringify({ session_id: "s1", cwd, hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command, description: "x" } });
const guards = () => app.seen.filter((s) => s.url === "/guard");
const decision = (stdout: string) => (JSON.parse(stdout) as { hookSpecificOutput: Record<string, string> }).hookSpecificOutput;

describe("parsing", () => {
  it("guard is a subcommand only in its exact shapes; anything else is still a question", () => {
    expect(parseArgs(["guard", "--", "git", "push", "--force"])).toEqual({ kind: "guard", args: { kind: "check", command: "git push --force" } });
    expect(parseArgs(["guard", "hook", "claude"])).toEqual({ kind: "guard", args: { kind: "hook", agent: "claude" } });
    expect(parseArgs(["guard", "install", "claude"])).toEqual({ kind: "guard", args: { kind: "install", agent: "claude", scope: "user", yes: false } });
    expect(parseArgs(["guard", "uninstall", "claude", "--project", "--yes"])).toEqual({ kind: "guard", args: { kind: "uninstall", agent: "claude", scope: "project", yes: true } });
    expect(parseArgs(["guard", "my", "branch"]).kind).toBe("ask");
    expect(parseArgs(["guard"]).kind).toBe("ask");
  });

  it("one argument is a whole line; several are quoted back as a shell passed them", () => {
    expect(parseGuardArgs(["--", "rm -rf a && ls"])).toEqual({ kind: "check", command: "rm -rf a && ls" });
    expect(parseGuardArgs(["--", "rm", "-rf", "my dir", "it's"])).toEqual({ kind: "check", command: "rm -rf 'my dir' 'it'\\''s'" });
    expect(parseGuardArgs(["--"])).toBeNull();
    expect(parseGuardArgs(["install", "claude", "--force"])).toBeNull();
    expect(parseGuardArgs(["hook", "codex"])).toBeNull();
  });

  it("trash needs --, so a question that starts with the word stays a question", () => {
    expect(parseArgs(["trash", "--", "a", "b"])).toEqual({ kind: "trash", paths: ["a", "b"] });
    expect(parseArgs(["trash", "is", "full"]).kind).toBe("ask");
  });

  it("selfCommand: an override, the launcher beside run.mjs, the script, or the PATH link", () => {
    const d = tmpDir();
    expect(selfCommand(undefined, { WAT_GUARD_SELF: "/x/wat" }, d)).toBe("/x/wat");
    writeFileSync(join(d, "run.mjs"), "");
    writeFileSync(join(d, "wat"), "");
    expect(selfCommand(join(d, "run.mjs"), {}, d)).toContain(join(d, "wat").replace(/^\/private/, ""));
    expect(selfCommand(CLI, {}, d)).toContain("bin/wat.mjs");
    expect(selfCommand(undefined, {}, d)).toBeNull();
    mkdirSync(join(d, ".local", "bin"), { recursive: true });
    writeFileSync(join(d, ".local", "bin", "wat"), "");
    expect(selfCommand(undefined, {}, d)).toBe(join(d, ".local", "bin", "wat"));
  });
});

describe("wat guard hook claude", () => {
  it("says nothing, and asks nobody, for a command that isn't risky", async () => {
    const r = await runCli(["guard", "hook", "claude"], { env, input: hookIn("git status && ls -la") });
    expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(app.seen).toHaveLength(0);
  });

  it("says nothing for other tools and for input it can't read", async () => {
    for (const input of [hookIn("rm -rf /", "Write"), "not json", "", "{}"]) {
      const r = await runCli(["guard", "hook", "claude"], { env, input });
      expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
    }
    expect(app.seen).toHaveLength(0);
  });

  it("hands the question back (ask) when wat isn't running", async () => {
    await app.close();
    const r = await runCli(["guard", "hook", "claude"], { env, input: hookIn("git push --force") });
    expect(r.code).toBe(0);
    const d = decision(r.stdout);
    expect(d.hookEventName).toBe("PreToolUse");
    expect(d.permissionDecision).toBe("ask");
    expect(d.permissionDecisionReason).toMatch(/wat/);
  });

  it("hands the question back when there is no runtime file at all", async () => {
    const r = await runCli(["guard", "hook", "claude"], { env: cleanEnv({ WAT_HOME: tmpDir(), HOME: home }), input: hookIn("rm -rf build") });
    expect(decision(r.stdout).permissionDecision).toBe("ask");
    expect(app.seen).toHaveLength(0);
  });

  it("sends the command and the agent's folder, and passes the answer on", async () => {
    app.replies["POST /guard"] = { body: { ok: true, decision: "deny", reason: "The user denied this in wat: it would discard 3 uncommitted files." } };
    const r = await runCli(["guard", "hook", "claude"], { env, input: hookIn("git reset --hard", "Bash", "/work/app") });
    expect(decision(r.stdout)).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "The user denied this in wat: it would discard 3 uncommitted files.",
    });
    expect(guards()).toHaveLength(1);
    expect(guards()[0]!.body).toEqual({ command: "git reset --hard", cwd: "/work/app", agent: "Claude Code" });
    expect(guards()[0]!.auth).toBe(`Bearer ${app.token}`);
  });

  it("names wat's own tab when it runs in one", async () => {
    app.replies["POST /guard"] = { body: { ok: true, decision: "allow", reason: "The user allowed this one command in wat." } };
    const r = await runCli(["guard", "hook", "claude"], { env: { ...env, WAT_TERMINAL_SESSION: "abc123def456" }, input: hookIn("rm -rf dist") });
    expect(decision(r.stdout).permissionDecision).toBe("allow");
    expect((guards()[0]!.body as { session: string }).session).toBe("abc123def456");
  });

  it("anything unclear from the app is ask, never allow", async () => {
    for (const reply of [
      { status: 500, body: { ok: true, decision: "allow", reason: "x" } },
      { body: { ok: false, decision: "allow", reason: "x" } },
      { body: { ok: true, decision: "yes", reason: "x" } },
      { body: { ok: true, decision: "allow" } },
      { body: "allow" },
      { status: 404, body: { ok: false } },
    ]) {
      app.replies["POST /guard"] = reply;
      const r = await runCli(["guard", "hook", "claude"], { env, input: hookIn("git push -f") });
      expect(decision(r.stdout).permissionDecision).toBe("ask");
    }
  });

  it("gives up waiting and asks", async () => {
    app.replies["POST /guard"] = { body: { ok: true, decision: "allow", reason: "late" }, delayMs: 3000 };
    const r = await runCli(["guard", "hook", "claude"], { env: { ...env, WAT_GUARD_WAIT_MS: "300" }, input: hookIn("git push -f") });
    expect(decision(r.stdout).permissionDecision).toBe("ask");
  });
});

describe("wat guard -- <command>", () => {
  it("0 at once for what isn't risky", async () => {
    const r = await runCli(["guard", "--", "npm", "test"], { env });
    expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(app.seen).toHaveLength(0);
  });

  it("0 on allow, 2 on deny with the reason, 3 when wat couldn't ask", async () => {
    app.replies["POST /guard"] = { body: { ok: true, decision: "allow", reason: "ok" } };
    expect((await runCli(["guard", "--", "rm -rf build"], { env })).code).toBe(0);
    app.replies["POST /guard"] = { body: { ok: true, decision: "deny", reason: "The user denied this in wat: it would delete build." } };
    const no = await runCli(["guard", "--", "rm", "-rf", "build"], { env });
    expect(no.code).toBe(2);
    expect(no.stderr).toBe("wat: The user denied this in wat: it would delete build.\n");
    expect((guards()[1]!.body as { agent: string }).agent).toBe("an agent");
    await app.close();
    const off = await runCli(["guard", "--", "rm -rf build"], { env });
    expect(off.code).toBe(3);
    expect(off.stderr).toMatch(/^wat: /);
  });
});

describe("wat guard install / uninstall claude", () => {
  const file = () => join(home, ".claude", "settings.json");
  const self = { WAT_GUARD_SELF: "/opt/wat/resources/cli/wat" };

  it("shows the file and the JSON, and changes nothing without a yes", async () => {
    const r = await runCli(["guard", "install", "claude"], { env: { ...env, ...self } });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("~/.claude/settings.json (a new file)");
    expect(r.stdout).toContain('"command": "/opt/wat/resources/cli/wat guard hook claude"');
    expect(r.stdout).toContain("Nothing was changed. (To add it without being asked: --yes)");
    expect(existsSync(file())).toBe(false);
  });

  it("round trip: keeps what was there, is idempotent, and removal restores the file exactly", async () => {
    mkdirSync(join(home, ".claude"));
    const before = JSON.stringify({ model: "opus", hooks: { PreToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "lint" }] }] } }, null, 2) + "\n";
    writeFileSync(file(), before);
    const e = { ...env, ...self };
    const a = await runCli(["guard", "install", "claude", "--yes"], { env: e });
    expect(a.code).toBe(0);
    const s = JSON.parse(readFileSync(file(), "utf8")) as { model: string; hooks: { PreToolUse: { matcher: string; hooks: { command: string; timeout?: number }[] }[] } };
    expect(s.model).toBe("opus");
    expect(s.hooks.PreToolUse).toHaveLength(2);
    expect(s.hooks.PreToolUse[0]!.hooks[0]!.command).toBe("lint");
    expect(s.hooks.PreToolUse[1]).toEqual({ matcher: "Bash", hooks: [{ type: "command", command: "/opt/wat/resources/cli/wat guard hook claude", timeout: 330 }] });
    const once = readFileSync(file(), "utf8");
    const again = await runCli(["guard", "install", "claude", "--yes"], { env: e });
    expect(again.stdout).toBe("The guard is already in ~/.claude/settings.json.\n");
    expect(readFileSync(file(), "utf8")).toBe(once);
    const u = await runCli(["guard", "uninstall", "claude", "--yes"], { env: e });
    expect(u.code).toBe(0);
    expect(readFileSync(file(), "utf8")).toBe(before);
    const none = await runCli(["guard", "uninstall", "claude", "--yes"], { env: e });
    expect(none.stdout).toContain("Nothing to remove");
    expect(readdirSync(join(home, ".claude"))).toEqual(["settings.json"]);
  });

  it("--project writes .claude/settings.json in this folder", async () => {
    const cwd = tmpDir();
    const r = await runCli(["guard", "install", "claude", "--project", "--yes"], { env: { ...env, ...self }, cwd });
    expect(r.code).toBe(0);
    expect(readFileSync(join(cwd, ".claude", "settings.json"), "utf8")).toContain("guard hook claude");
    expect(existsSync(file())).toBe(false);
  });

  it("won't touch a settings file it can't read as JSON", async () => {
    mkdirSync(join(home, ".claude"));
    writeFileSync(file(), "{ not json");
    const r = await runCli(["guard", "install", "claude", "--yes"], { env: { ...env, ...self } });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^wat: /);
    expect(readFileSync(file(), "utf8")).toBe("{ not json");
  });

  it("the installed hook command really runs this wat", async () => {
    const r = await runCli(["guard", "install", "claude", "--yes"], { env });
    expect(r.code).toBe(0);
    const s = JSON.parse(readFileSync(file(), "utf8")) as { hooks: { PreToolUse: { hooks: { command: string }[] }[] } };
    expect(s.hooks.PreToolUse[0]!.hooks[0]!.command).toMatch(/bin\/wat\.mjs'? guard hook claude$/);
  });
});

describe("wat trash", () => {
  it("refuses the disk, home, and anything home is inside", () => {
    expect(refusal("/", "/home/me")).toMatch(/whole disk/);
    expect(refusal("/home/me/", "/home/me")).toMatch(/home folder/);
    expect(refusal("/home", "/home/me")).toMatch(/inside/);
    expect(refusal("/usr", "/home/me")).toMatch(/top-level/);
    expect(refusal("/home/me/app/dist", "/home/me")).toBeNull();
  });

  it("names and trashinfo", () => {
    expect(freeName("dist", () => false)).toBe("dist");
    expect(freeName("dist", (n) => n === "dist" || n === "dist.2")).toBe("dist.3");
    expect(trashInfo("/home/me/my app/a#b", new Date(2026, 0, 2, 3, 4, 5))).toBe("[Trash Info]\nPath=/home/me/my%20app/a%23b\nDeletionDate=2026-01-02T03:04:05\n");
  });

  it.skipIf(process.platform !== "linux")("moves things to the freedesktop Trash, where they can be put back", async () => {
    const work = join(home, "work");
    mkdirSync(join(work, "dist", "deep"), { recursive: true });
    writeFileSync(join(work, "dist", "deep", "a.js"), "x");
    writeFileSync(join(work, "notes.txt"), "n");
    const e = { ...env, WAT_TRASH_BY_HAND: "1", XDG_DATA_HOME: join(home, "data") };
    const r = await runCli(["trash", "--", "dist", "notes.txt", "gone"], { env: e, cwd: work });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("Moved 2 items to the Trash. Put them back from there if you need them.\n");
    expect(r.stderr).toContain("gone: not there");
    expect(existsSync(join(work, "dist"))).toBe(false);
    expect(readFileSync(join(home, "data", "Trash", "files", "dist", "deep", "a.js"), "utf8")).toBe("x");
    expect(readFileSync(join(home, "data", "Trash", "info", "dist.trashinfo"), "utf8")).toContain(`Path=${join(work, "dist")}`);
    const no = await runCli(["trash", "--", home], { env: e, cwd: work });
    expect(no.code).toBe(1);
    expect(no.stderr).toContain("home folder");
  });
});
