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
    expect(parseGuardArgs(["hook", "aider"])).toBeNull();
    expect(parseGuardArgs(["install", "Claude"])).toBeNull();
  });

  it("every agent wat has a hook for", () => {
    for (const agent of ["claude", "codex", "copilot", "gemini", "cursor"]) {
      expect(parseGuardArgs(["hook", agent])).toEqual({ kind: "hook", agent });
      expect(parseGuardArgs(["install", agent, "-y"])).toEqual({ kind: "install", agent, scope: "user", yes: true });
    }
    expect(parseGuardArgs(["hook", "codex", "extra"])).toBeNull();
    expect(parseArgs(["guard", "install", "aider"])).toEqual({ kind: "error", message: expect.stringContaining("agent: claude, codex, copilot, gemini, cursor") });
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

/** What each agent sends its hook before a shell command, and before another tool (the shapes are in packages/tools/test/agent-hooks.test.ts). */
const AGENTS = {
  codex: {
    name: "Codex",
    send: (command: string, cwd = "/work/app") => JSON.stringify({ session_id: "s1", cwd, hook_event_name: "PreToolUse", model: "model-x", turn_id: "t1", tool_name: "Bash", tool_use_id: "c1", tool_input: { command } }),
    other: JSON.stringify({ session_id: "s1", cwd: "/work/app", hook_event_name: "PreToolUse", tool_name: "apply_patch", tool_input: { command: "rm -rf /" } }),
    allow: "",
    deny: (reason: string) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }),
  },
  copilot: {
    name: "Copilot",
    send: (command: string, cwd = "/work/app") => JSON.stringify({ sessionId: "s1", timestamp: 1704614600000, cwd, toolName: "bash", toolArgs: JSON.stringify({ command, description: "x" }) }),
    other: JSON.stringify({ sessionId: "s1", cwd: "/work/app", toolName: "edit", toolArgs: JSON.stringify({ command: "rm -rf /" }) }),
    allow: { permissionDecision: "allow", permissionDecisionReason: "The user allowed this one command in wat." },
    deny: (reason: string) => ({ permissionDecision: "deny", permissionDecisionReason: reason }),
  },
  gemini: {
    name: "Gemini CLI",
    send: (command: string, cwd = "/work/app") => JSON.stringify({ session_id: "s1", cwd, hook_event_name: "BeforeTool", timestamp: "2026-01-01T00:00:00Z", tool_name: "run_shell_command", tool_input: { command, description: "x" } }),
    other: JSON.stringify({ session_id: "s1", cwd: "/work/app", hook_event_name: "BeforeTool", tool_name: "write_file", tool_input: { command: "rm -rf /" } }),
    allow: { decision: "allow" },
    deny: (reason: string) => ({ decision: "deny", reason }),
  },
  cursor: {
    name: "Cursor",
    send: (command: string, cwd = "/work/app") => JSON.stringify({ conversation_id: "s1", generation_id: "g1", hook_event_name: "beforeShellExecution", workspace_roots: [cwd], command, cwd, sandbox: false }),
    other: JSON.stringify({ conversation_id: "s1", hook_event_name: "beforeReadFile", file_path: "/work/app/.env", content: "rm -rf /" }),
    allow: { permission: "allow" },
    deny: (reason: string) => ({ permission: "deny", user_message: "You denied this in wat.", agent_message: reason }),
  },
} as const;
const quiet = { code: 0, stdout: "", stderr: "" };

describe.each(Object.entries(AGENTS))("wat guard hook %s", (agent, a) => {
  it("says nothing, and asks nobody, for a safe command, another tool, or input it can't read", async () => {
    // (Claude Code's input is another agent's, except to Codex, which sends the same)
    for (const input of [a.send("git status && npm test"), a.other, ...(agent === "codex" ? [] : [hookIn("rm -rf /")]), "not json", "", "{}"]) {
      expect(await runCli(["guard", "hook", agent], { env, input }), input).toEqual(quiet);
    }
    expect(app.seen).toHaveLength(0);
  });

  it("asks wat with the command, the agent's folder and its name, and passes a deny on in its own words", async () => {
    const reason = "The user denied this in wat: it would discard 3 uncommitted files.";
    app.replies["POST /guard"] = { body: { ok: true, decision: "deny", reason } };
    const r = await runCli(["guard", "hook", agent], { env, input: a.send("git reset --hard") });
    expect(r.code).toBe(0);
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual(a.deny(reason));
    expect(r.stdout.endsWith("}\n")).toBe(true);
    expect(guards()[0]!.body).toEqual({ command: "git reset --hard", cwd: "/work/app", agent: a.name });
  });

  it("Allow once, in its own words", async () => {
    app.replies["POST /guard"] = { body: { ok: true, decision: "allow", reason: "The user allowed this one command in wat." } };
    const r = await runCli(["guard", "hook", agent], { env, input: a.send("rm -rf dist") });
    expect(r.code).toBe(0);
    expect(r.stdout === "" ? "" : JSON.parse(r.stdout)).toEqual(a.allow);
  });

  // (Cursor is told "ask", its own prompt, as it doesn't say what no output means; the rest get nothing)
  it("no answer from wat allows nothing: exit 0, and the agent's own flow decides", async () => {
    const none = agent === "cursor" ? { code: 0, stdout: '{"permission":"ask"}\n', stderr: "" } : quiet;
    app.replies["POST /guard"] = { body: { ok: true, decision: "ask", reason: "wat's panel was closed without an answer, so it is asked here instead." } };
    expect(await runCli(["guard", "hook", agent], { env, input: a.send("git push -f") })).toEqual(none);
    for (const reply of [{ status: 500, body: { ok: true, decision: "allow", reason: "x" } }, { body: { ok: true, decision: "yes", reason: "x" } }, { body: { ok: true, decision: "allow" } }]) {
      app.replies["POST /guard"] = reply;
      expect(await runCli(["guard", "hook", agent], { env, input: a.send("git push -f") })).toEqual(none);
    }
    app.replies["POST /guard"] = { body: { ok: true, decision: "allow", reason: "late" }, delayMs: 3000 };
    expect(await runCli(["guard", "hook", agent], { env: { ...env, WAT_GUARD_WAIT_MS: "300" }, input: a.send("git push -f") })).toEqual(none);
    await app.close();
    expect(await runCli(["guard", "hook", agent], { env, input: a.send("git push -f") })).toEqual(none);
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

describe("wat guard install / uninstall, the other agents", () => {
  const self = { WAT_GUARD_SELF: "/opt/wat/resources/cli/wat" };
  const FILES = { codex: ".codex/hooks.json", copilot: ".copilot/hooks/wat-guard.json", gemini: ".gemini/settings.json", cursor: ".cursor/hooks.json" } as const;

  it.each(Object.entries(FILES))("%s: shows ~/%s and the JSON, writes only on a yes, and removes exactly what it added", async (agent, rel) => {
    const file = join(home, rel);
    const e = { ...env, ...self };
    const r = await runCli(["guard", "install", agent], { env: e });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain(`~/${rel}`);
    expect(r.stdout).toContain(`/opt/wat/resources/cli/wat guard hook ${agent}`);
    expect(r.stdout).toContain(`Undo: wat guard uninstall ${agent}\n`);
    expect(r.stdout).toContain("Nothing was changed. (To add it without being asked: --yes)");
    expect(existsSync(file)).toBe(false);
    const a = await runCli(["guard", "install", agent, "--yes"], { env: e });
    expect(a.code).toBe(0);
    expect(a.stdout).toContain(`\nAdded the hook. ~/${rel}\n`);
    const once = readFileSync(file, "utf8");
    expect(once).toContain(`guard hook ${agent}`);
    expect(r.stdout).toContain(once.trimEnd());
    const again = await runCli(["guard", "install", agent, "--yes"], { env: e });
    expect(again.stdout.startsWith(`The guard is already in ~/${rel}.\n`)).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(once);
    const u = await runCli(["guard", "uninstall", agent, "--yes"], { env: e });
    expect(u.code).toBe(0);
    if (agent === "copilot") {
      expect(u.stdout).toBe("This removes ~/.copilot/hooks/wat-guard.json. Only wat's hook is in it.\nRemoved the hook and its file. ~/.copilot/hooks/wat-guard.json\n");
      expect(existsSync(file)).toBe(false);
    } else expect(readFileSync(file, "utf8")).not.toContain("guard hook");
    expect((await runCli(["guard", "uninstall", agent, "--yes"], { env: e })).stdout).toContain("Nothing to remove");
  });

  it("an existing file keeps every other hook and setting, and comes back byte for byte", async () => {
    const e = { ...env, ...self };
    const before = {
      codex: { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "python3 policy.py", statusMessage: "Checking" }] }] } },
      gemini: { general: { vimMode: true }, hooks: { BeforeTool: [{ matcher: "write_file", hooks: [{ type: "command", command: "scan.sh", timeout: 5000 }] }] } },
      cursor: { version: 1, hooks: { beforeShellExecution: [{ command: "./audit.sh" }], afterFileEdit: [{ command: "./format.sh" }] } },
    };
    for (const [agent, o] of Object.entries(before)) {
      const file = join(home, FILES[agent as keyof typeof FILES]);
      mkdirSync(join(file, ".."), { recursive: true });
      const text = JSON.stringify(o, null, 4);
      writeFileSync(file, text);
      const r = await runCli(["guard", "install", agent, "--yes"], { env: e });
      expect(r.stdout, agent).toContain("beside whatever is there");
      const s = JSON.parse(readFileSync(file, "utf8"));
      const event = Object.keys(o.hooks)[0]!;
      expect(s.hooks[event], agent).toHaveLength(2);
      expect(s.hooks[event][0], agent).toEqual((o.hooks as Record<string, unknown[]>)[event]![0]);
      expect(readFileSync(file, "utf8")).toMatch(/^\{\n {4}"/);
      expect((await runCli(["guard", "uninstall", agent, "--yes"], { env: e })).stdout).toContain("Nothing else in the file changes.");
      expect(readFileSync(file, "utf8"), agent).toBe(text);
    }
  });

  it("Codex: says to trust the hook in /hooks, once it is in and when it already is", async () => {
    const e = { ...env, ...self };
    const a = await runCli(["guard", "install", "codex", "--yes"], { env: e });
    expect(a.stdout).toContain("open /hooks in Codex and trust wat's");
    expect((await runCli(["guard", "install", "codex", "--yes"], { env: e })).stdout).toContain("open /hooks in Codex");
    const s = JSON.parse(readFileSync(join(home, ".codex", "hooks.json"), "utf8"));
    expect(s).toEqual({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/wat/resources/cli/wat guard hook codex", timeout: 330 }] }] } });
    // (only ever hooks.json: config.toml, where Codex can also keep hooks, is not touched)
    expect(readdirSync(join(home, ".codex"))).toEqual(["hooks.json"]);
  });

  it("Copilot: a file wat's hook shares with someone's own stays, without wat's entry", async () => {
    const e = { ...env, ...self };
    await runCli(["guard", "install", "copilot", "--yes"], { env: e });
    const file = join(home, FILES.copilot);
    const s = JSON.parse(readFileSync(file, "utf8"));
    s.hooks.sessionEnd = [{ type: "command", bash: "echo bye" }];
    writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
    const u = await runCli(["guard", "uninstall", "copilot", "--yes"], { env: e });
    expect(u.stdout).toContain("Nothing else in the file changes.");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, hooks: { sessionEnd: [{ type: "command", bash: "echo bye" }] } });
  });

  it("Gemini CLI: settings with comments are left alone, and the JSON to add by hand is shown", async () => {
    const file = join(home, FILES.gemini);
    mkdirSync(join(home, ".gemini"));
    writeFileSync(file, '{\n  // mine\n  "general": {}\n}\n');
    const r = await runCli(["guard", "install", "gemini", "--yes"], { env: { ...env, ...self } });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^wat: ~\/\.gemini\/settings\.json: it isn't plain JSON/);
    expect(r.stderr).toContain('"command": "/opt/wat/resources/cli/wat guard hook gemini"');
    expect(readFileSync(file, "utf8")).toBe('{\n  // mine\n  "general": {}\n}\n');
  });

  it("--project: the project's own file for each agent, in this folder", async () => {
    const cwd = tmpDir();
    const project = { codex: ".codex/hooks.json", copilot: ".github/hooks/wat-guard.json", gemini: ".gemini/settings.json", cursor: ".cursor/hooks.json" };
    for (const [agent, rel] of Object.entries(project)) {
      const r = await runCli(["guard", "install", agent, "--project", "--yes"], { env: { ...env, ...self }, cwd });
      expect(r.code, agent).toBe(0);
      expect(readFileSync(join(cwd, rel), "utf8")).toContain(`guard hook ${agent}`);
    }
    expect(readdirSync(home).filter((f) => f.startsWith(".") && f !== ".wat")).toEqual([]);
  });

  it("the agent's own folder setting is where its hook goes", async () => {
    const dirs = { CODEX_HOME: join(home, "cx"), COPILOT_HOME: join(home, "cp"), GEMINI_CLI_HOME: join(home, "gm") };
    const e = { ...env, ...self, ...dirs };
    for (const agent of ["codex", "copilot", "gemini"]) expect((await runCli(["guard", "install", agent, "--yes"], { env: e })).code).toBe(0);
    expect(existsSync(join(dirs.CODEX_HOME, "hooks.json"))).toBe(true);
    expect(existsSync(join(dirs.COPILOT_HOME, "hooks", "wat-guard.json"))).toBe(true);
    expect(existsSync(join(dirs.GEMINI_CLI_HOME, ".gemini", "settings.json"))).toBe(true);
  });

  it("each installed command really runs this wat, and stays quiet for a safe command", async () => {
    for (const agent of Object.keys(FILES) as (keyof typeof FILES)[]) {
      expect((await runCli(["guard", "install", agent, "--yes"], { env })).code).toBe(0);
      expect(readFileSync(join(home, FILES[agent]), "utf8")).toMatch(new RegExp(`bin/wat\\.mjs'? guard hook ${agent}"`));
    }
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
