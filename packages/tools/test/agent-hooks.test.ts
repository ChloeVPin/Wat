import { describe, expect, it } from "vitest";
import { AGENT_HOOKS, AGENT_IDS, HOOK_TIMEOUT, hookEntry, hookSnippet, hookState, installHook, isAgentId, promptsWithoutAnswer, runsOnAllow, uninstallHook, type AgentId, type HookPlan } from "../src/agent-hooks.ts";
import type { GuardAnswer } from "../src/risk-view.ts";

const WAT = "'/opt/wat/resources/cli/wat'";
const text = (p: HookPlan) => {
  if (!p.ok) throw new Error(p.problem);
  return p.text!;
};
const pretty = (o: unknown) => JSON.stringify(o, null, 2) + "\n";

/**
 * Per agent: a config file as people have it (other hooks, other settings), what the agent sends
 * its hook before a shell command, and before something else. Shapes from each agent's docs
 * (cited in src/agent-hooks.ts).
 */
const AGENTS: Record<AgentId, { theirs: Record<string, unknown>; event: string; send(command: string, cwd?: string): string; other: string }> = {
  claude: {
    theirs: {
      theme: "dark",
      permissions: { allow: ["Bash(npm test:*)"] },
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "~/.claude/hooks/audit.sh" }] }],
        Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
      },
    },
    event: "PreToolUse",
    send: (command, cwd = "/work/app") => JSON.stringify({ session_id: "s1", transcript_path: "/t.jsonl", cwd, permission_mode: "default", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command, description: "x" } }),
    other: JSON.stringify({ session_id: "s1", cwd: "/work/app", hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "/work/app/a", content: "rm -rf /" } }),
  },
  codex: {
    theirs: {
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/usr/bin/python3 ~/.codex/hooks/pre_tool_use_policy.py", statusMessage: "Checking Bash command" }] }],
        SessionStart: [{ matcher: "startup|resume", hooks: [{ type: "command", command: "echo hi" }] }],
      },
    },
    event: "PreToolUse",
    send: (command, cwd = "/work/app") =>
      JSON.stringify({ session_id: "s1", transcript_path: null, cwd, hook_event_name: "PreToolUse", model: "model-x", turn_id: "t1", permission_mode: "default", tool_name: "Bash", tool_use_id: "call_1", tool_input: { command } }),
    other: JSON.stringify({ session_id: "s1", cwd: "/work/app", hook_event_name: "PreToolUse", tool_name: "apply_patch", tool_use_id: "call_2", tool_input: { command: "*** Begin Patch" } }),
  },
  copilot: {
    theirs: { version: 1, hooks: { sessionStart: [{ type: "command", bash: "echo start >> log" }], preToolUse: [{ type: "command", bash: "./scripts/audit.sh", matcher: "edit|create", timeoutSec: 10 }] } },
    event: "preToolUse",
    send: (command, cwd = "/work/app") => JSON.stringify({ sessionId: "s1", timestamp: 1704614600000, cwd, toolName: "bash", toolArgs: JSON.stringify({ command, description: "x" }) }),
    other: JSON.stringify({ sessionId: "s1", timestamp: 1704614600000, cwd: "/work/app", toolName: "edit", toolArgs: JSON.stringify({ path: "a", command: "rm -rf /" }) }),
  },
  gemini: {
    theirs: {
      general: { vimMode: true },
      hooksConfig: { enabled: true },
      hooks: { BeforeTool: [{ matcher: "write_file|replace", hooks: [{ name: "secret-scanner", type: "command", command: "$GEMINI_PROJECT_DIR/.gemini/hooks/block-secrets.sh", timeout: 5000 }] }] },
    },
    event: "BeforeTool",
    send: (command, cwd = "/work/app") =>
      JSON.stringify({ session_id: "s1", transcript_path: "/t.json", cwd, hook_event_name: "BeforeTool", timestamp: "2026-01-01T00:00:00Z", tool_name: "run_shell_command", tool_input: { command, description: "x" } }),
    other: JSON.stringify({ session_id: "s1", cwd: "/work/app", hook_event_name: "BeforeTool", tool_name: "write_file", tool_input: { file_path: "a", content: "rm -rf /" } }),
  },
  cursor: {
    theirs: { version: 1, hooks: { afterFileEdit: [{ command: "./hooks/format.sh" }], beforeShellExecution: [{ command: "./hooks/audit.sh", matcher: "curl|wget" }] } },
    event: "beforeShellExecution",
    send: (command, cwd = "/work/app") =>
      JSON.stringify({ conversation_id: "c1", generation_id: "g1", model: "m", hook_event_name: "beforeShellExecution", cursor_version: "3.0.0", workspace_roots: ["/work/app"], user_email: null, transcript_path: null, command, cwd, sandbox: false }),
    other: JSON.stringify({ conversation_id: "c1", hook_event_name: "beforeMCPExecution", tool_name: "shell", tool_input: '{"command":"rm -rf /"}', command: "npx some-mcp", workspace_roots: ["/work/app"] }),
  },
};

const ANSWERS: Record<string, GuardAnswer> = {
  allow: { decision: "allow", reason: "The user allowed this one command in wat." },
  deny: { decision: "deny", reason: "The user denied this in wat: it would overwrite origin/main." },
  safe: { decision: "deny", reason: "The user chose the safe version in wat. Don't run the original; run this instead: git push --force-with-lease", safe: "git push --force-with-lease" },
  ask: { decision: "ask", reason: "wat couldn't show this, so it is asked here instead." },
};
/** Every answer, as each agent's hook prints it ("" is nothing at all). */
const PRINTS: Record<AgentId, Record<keyof typeof ANSWERS, unknown>> = {
  claude: {
    allow: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: ANSWERS.allow!.reason } },
    deny: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: ANSWERS.deny!.reason } },
    safe: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: ANSWERS.safe!.reason } },
    ask: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: ANSWERS.ask!.reason } },
  },
  codex: {
    allow: "",
    deny: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: ANSWERS.deny!.reason } },
    safe: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: ANSWERS.safe!.reason } },
    ask: "",
  },
  copilot: {
    allow: { permissionDecision: "allow", permissionDecisionReason: ANSWERS.allow!.reason },
    deny: { permissionDecision: "deny", permissionDecisionReason: ANSWERS.deny!.reason },
    safe: { permissionDecision: "deny", permissionDecisionReason: ANSWERS.safe!.reason },
    ask: "",
  },
  gemini: {
    allow: { decision: "allow" },
    deny: { decision: "deny", reason: ANSWERS.deny!.reason },
    safe: { decision: "deny", reason: ANSWERS.safe!.reason },
    ask: "",
  },
  cursor: {
    allow: { permission: "allow" },
    deny: { permission: "deny", user_message: "You denied this in wat.", agent_message: ANSWERS.deny!.reason },
    safe: { permission: "deny", user_message: "You chose the safe version in wat: git push --force-with-lease", agent_message: ANSWERS.safe!.reason },
    ask: { permission: "ask" },
  },
};

describe.each(AGENT_IDS.map((id) => [id, AGENT_HOOKS[id], AGENTS[id]] as const))("%s", (id, spec, a) => {
  const list = (o: Record<string, unknown>) => (o.hooks as Record<string, unknown[]>)[a.event]!;
  const mine = (o: Record<string, unknown>) => list(o).filter((g) => JSON.stringify(g).includes(`guard hook ${id}`));

  describe("install", () => {
    it("a new file: exactly what was shown", () => {
      for (const before of [null, "", "  \n"]) {
        const p = installHook(spec, before, WAT);
        expect(p).toMatchObject({ ok: true, state: "added", changed: true });
        expect(text(p)).toBe(hookSnippet(spec, WAT) + "\n");
      }
      const snippet = JSON.parse(hookSnippet(spec, WAT));
      expect(snippet.hooks).toEqual({ [a.event]: [hookEntry(spec, WAT)] });
      expect(JSON.stringify(snippet)).toContain(`${WAT} guard hook ${id}`);
    });

    it("beside other hooks and settings, which stay exactly as they were", () => {
      const after = JSON.parse(text(installHook(spec, pretty(a.theirs), WAT)));
      expect(list(after)).toEqual([...list(a.theirs), hookEntry(spec, WAT)]);
      expect({ ...after, hooks: { ...after.hooks, [a.event]: list(a.theirs) } }).toEqual(a.theirs);
      expect(Object.keys(after)).toEqual(Object.keys(a.theirs));
    });

    it("already there: nothing changes", () => {
      const once = text(installHook(spec, pretty(a.theirs), WAT));
      const twice = installHook(spec, once, WAT);
      expect(twice).toMatchObject({ ok: true, state: "already", changed: false });
      expect(text(twice)).toBe(once);
      expect(mine(JSON.parse(once))).toHaveLength(1);
    });

    it("wat moved: the command in its entry is updated in place, nothing added", () => {
      const old = text(installHook(spec, pretty(a.theirs), "/old/wat"));
      const p = installHook(spec, old, WAT);
      expect(p).toMatchObject({ ok: true, state: "updated", changed: true });
      expect(text(p)).toBe(text(installHook(spec, pretty(a.theirs), WAT)));
    });

    it("keeps the file's indentation and its last newline (or none)", () => {
      const tabbed = JSON.stringify(a.theirs, null, "\t") + "\n";
      const t = text(installHook(spec, tabbed, WAT));
      expect(t.split("\n")[1]).toMatch(/^\t"/);
      expect(t.endsWith("}\n")).toBe(true);
      expect(text(uninstallHook(spec, t))).toBe(tabbed);
      const four = JSON.stringify(a.theirs, null, 4);
      const f = text(installHook(spec, four, WAT));
      expect(f.split("\n")[1]).toMatch(/^ {4}"/);
      expect(f.endsWith("}")).toBe(true);
      expect(text(uninstallHook(spec, f))).toBe(four);
    });

    it("won't rewrite a file it can't read, and says why", () => {
      for (const bad of ['{ "hooks": ', "[]", '{"hooks": []}', `{"hooks": {"${a.event}": {}}}`]) {
        const p = installHook(spec, bad, WAT);
        expect(p.ok, bad).toBe(false);
        expect(uninstallHook(spec, bad).ok, bad).toBe(false);
        expect(hookState(spec, bad).problem, bad).toBeTruthy();
      }
    });
  });

  describe("uninstall", () => {
    it("takes out wat's entry and nothing else: the file is byte for byte what it was", () => {
      const before = pretty(a.theirs);
      const p = uninstallHook(spec, text(installHook(spec, before, WAT)));
      expect(p).toMatchObject({ ok: true, state: "removed", changed: true });
      expect(text(p)).toBe(before);
    });

    it("not there: nothing changes", () => {
      expect(uninstallHook(spec, null)).toEqual({ ok: true, state: "absent", text: null, changed: false });
      expect(uninstallHook(spec, pretty(a.theirs))).toMatchObject({ ok: true, state: "absent", changed: false, text: pretty(a.theirs) });
    });

    it("another agent's hook, even wat's, is not this one's", () => {
      const other = AGENT_IDS.find((x) => x !== id && AGENT_HOOKS[x].layout.kind === spec.layout.kind && AGENT_HOOKS[x].layout.event === spec.layout.event);
      if (!other) return;
      const theirs = text(installHook(AGENT_HOOKS[other], null, WAT));
      expect(hookState(spec, theirs).installed).toBe(false);
      expect(uninstallHook(spec, theirs)).toMatchObject({ state: "absent", changed: false });
    });
  });

  it("state: whether it is in, and with which command", () => {
    expect(hookState(spec, null)).toEqual({ installed: false, command: null, problem: null });
    expect(hookState(spec, pretty(a.theirs))).toEqual({ installed: false, command: null, problem: null });
    expect(hookState(spec, text(installHook(spec, pretty(a.theirs), WAT)))).toEqual({ installed: true, command: `${WAT} guard hook ${id}`, problem: null });
    expect(hookState(spec, text(installHook(spec, null, "/old/wat"))).command).toBe(`/old/wat guard hook ${id}`);
  });

  describe("input", () => {
    it("a shell command: the command, its folder, the session", () => {
      expect(spec.input(a.send("git push --force origin main"))).toEqual({ command: "git push --force origin main", cwd: "/work/app", session: id === "cursor" ? "c1" : "s1" });
    });
    it("anything else is nothing: another tool, unreadable input, no command", () => {
      for (const stdin of [a.other, "not json", "", "{}", "[]", "null", a.send(""), a.send("   ")]) expect(spec.input(stdin), stdin).toBeNull();
    });
    it("a folder that isn't absolute isn't passed on", () => {
      expect(spec.input(a.send("rm -rf dist", "relative/dir"))?.cwd ?? null).toBe(id === "cursor" ? "/work/app" : null);
    });
  });

  it.each(Object.keys(ANSWERS))("output for %s", (k) => {
    const out = spec.output(ANSWERS[k]!);
    const want = PRINTS[id][k];
    if (want === "") expect(out).toBe("");
    else expect(JSON.parse(out)).toEqual(want);
    // one line: what the agent reads is this and nothing else
    expect(out).not.toContain("\n");
  });

  it("never says allow unless the answer was allow", () => {
    for (const k of ["deny", "safe", "ask"]) expect(spec.output(ANSWERS[k]!)).not.toMatch(/"(allow|approve)"/);
  });
});

describe("each agent's own details", () => {
  it("ids", () => {
    expect(AGENT_IDS).toEqual(["claude", "codex", "copilot", "gemini", "cursor"]);
    expect(isAgentId("codex")).toBe(true);
    expect(isAgentId("aider")).toBe(false);
    expect(isAgentId(undefined)).toBe(false);
  });

  it("the entries, and their timeouts in each agent's own unit", () => {
    const cmd = `${WAT} guard hook`;
    expect(hookEntry(AGENT_HOOKS.claude, WAT)).toEqual({ matcher: "Bash", hooks: [{ type: "command", command: `${cmd} claude`, timeout: HOOK_TIMEOUT }] });
    expect(hookEntry(AGENT_HOOKS.codex, WAT)).toEqual({ matcher: "Bash", hooks: [{ type: "command", command: `${cmd} codex`, timeout: 330 }] });
    expect(hookEntry(AGENT_HOOKS.copilot, WAT)).toEqual({ type: "command", bash: `${cmd} copilot`, matcher: "bash", timeoutSec: 330 });
    expect(hookEntry(AGENT_HOOKS.gemini, WAT)).toEqual({ matcher: "run_shell_command", hooks: [{ name: "wat-guard", type: "command", command: `${cmd} gemini`, timeout: 330_000, description: "Ask wat before a risky shell command" }] });
    expect(hookEntry(AGENT_HOOKS.cursor, WAT)).toEqual({ command: `${cmd} cursor`, timeout: 330 });
    expect(JSON.parse(hookSnippet(AGENT_HOOKS.copilot, WAT)).version).toBe(1);
    expect(JSON.parse(hookSnippet(AGENT_HOOKS.cursor, WAT)).version).toBe(1);
  });

  it("without an answer only Claude Code shows its own prompt; the others decide as without wat", () => {
    expect(["Claude Code", "an agent", "Codex", "Copilot", "Gemini CLI", "Cursor"].map(promptsWithoutAnswer)).toEqual([true, true, false, false, false, true]);
    // "runs it now" only where the agent's documentation says its allow skips its own approval
    expect(["Claude Code", "an agent", "Codex", "Copilot", "Gemini CLI", "Cursor"].map(runsOnAllow)).toEqual([true, true, false, false, false, true]);
  });

  it("Codex: a hook to trust in /hooks; Copilot: a file of its own", () => {
    expect(AGENT_HOOKS.codex.after).toMatch(/\/hooks/);
    expect(AGENT_IDS.filter((id) => AGENT_HOOKS[id].ownFile)).toEqual(["copilot"]);
  });

  it("groups: a group someone added their own hook to keeps it, and its matcher", () => {
    for (const id of ["claude", "codex", "gemini"] as const) {
      const spec = AGENT_HOOKS[id];
      const event = spec.layout.event;
      const shared = JSON.parse(text(installHook(spec, null, "/old/wat")));
      shared.hooks[event][0].matcher = "Bash|Shell";
      shared.hooks[event][0].hooks.push({ type: "command", command: "theirs.sh" });
      const updated = JSON.parse(text(installHook(spec, pretty(shared), WAT)));
      expect(updated.hooks[event]).toHaveLength(1);
      expect(updated.hooks[event][0].matcher).toBe("Bash|Shell");
      expect(updated.hooks[event][0].hooks[1]).toEqual({ type: "command", command: "theirs.sh" });
      const out = JSON.parse(text(uninstallHook(spec, pretty(updated))));
      expect(out.hooks[event]).toEqual([{ matcher: "Bash|Shell", hooks: [{ type: "command", command: "theirs.sh" }] }]);
    }
  });

  it("groups: removing the only hook takes the emptied \"hooks\" out too", () => {
    for (const id of ["claude", "codex", "gemini"] as const) {
      const spec = AGENT_HOOKS[id];
      expect(text(uninstallHook(spec, text(installHook(spec, '{\n  "a": 1\n}\n', WAT))))).toBe('{\n  "a": 1\n}\n');
    }
  });

  it("lists: a file without a version gets version 1 first; one with another version is left alone", () => {
    for (const id of ["copilot", "cursor"] as const) {
      const spec = AGENT_HOOKS[id];
      expect(Object.keys(JSON.parse(text(installHook(spec, '{"hooks": {}}', WAT))))).toEqual(["version", "hooks"]);
      expect(Object.keys(JSON.parse(text(installHook(spec, '{"hooks": {}, "version": 1}', WAT))))).toEqual(["hooks", "version"]);
      const p = installHook(spec, '{"version": 2, "hooks": {}}', WAT);
      expect(p.ok ? "" : p.problem).toContain('"version" isn\'t 1');
    }
  });

  it("Copilot: its own file goes whole when only wat's hook was in it; one with more keeps the rest", () => {
    const spec = AGENT_HOOKS.copilot;
    expect(uninstallHook(spec, text(installHook(spec, null, WAT)))).toEqual({ ok: true, state: "deleted", text: null, changed: true });
    const more = JSON.parse(text(installHook(spec, null, WAT)));
    more.hooks.postToolUse = [{ type: "command", bash: "echo done" }];
    expect(JSON.parse(text(uninstallHook(spec, pretty(more))))).toEqual({ version: 1, hooks: { postToolUse: [{ type: "command", bash: "echo done" }] } });
    // (Cursor's hooks.json is shared: it keeps an empty "hooks", never goes)
    expect(uninstallHook(AGENT_HOOKS.cursor, text(installHook(AGENT_HOOKS.cursor, null, WAT)))).toMatchObject({ state: "removed", text: '{\n  "version": 1,\n  "hooks": {}\n}\n' });
  });

  it("Copilot: toolArgs as a string or an object; the Windows shell isn't read", () => {
    const spec = AGENT_HOOKS.copilot;
    expect(spec.input(JSON.stringify({ sessionId: "s", cwd: "/a", toolName: "bash", toolArgs: { command: "rm -rf x" } }))?.command).toBe("rm -rf x");
    expect(spec.input(JSON.stringify({ sessionId: "s", cwd: "/a", toolName: "bash", toolArgs: "{nope" }))).toBeNull();
    expect(spec.input(JSON.stringify({ sessionId: "s", cwd: "/a", toolName: "powershell", toolArgs: '{"command":"Remove-Item -Recurse x"}' }))).toBeNull();
  });

  it("Gemini CLI: the command's own folder (dir_path) wins; a file with comments is left to the person", () => {
    const spec = AGENT_HOOKS.gemini;
    const send = (dir_path: unknown, cwd = "/work/app") => spec.input(JSON.stringify({ cwd, hook_event_name: "BeforeTool", tool_name: "run_shell_command", tool_input: { command: "rm -rf dist", dir_path } }))?.cwd;
    expect(send("packages/web")).toBe("/work/app/packages/web");
    expect(send("../other/./x")).toBe("/work/other/x");
    expect(send("/srv/site")).toBe("/srv/site");
    expect(send("")).toBe("/work/app");
    expect(send(undefined)).toBe("/work/app");
    expect(send("rel", "not/absolute")).toBeNull();
    expect(spec.input(JSON.stringify({ cwd: "/a", hook_event_name: "AfterTool", tool_name: "run_shell_command", tool_input: { command: "rm -rf x" } }))).toBeNull();
    const p = installHook(spec, '{\n  // mine\n  "general": {}\n}\n', WAT);
    expect(p.ok ? "" : p.problem).toMatch(/isn't plain JSON .*Gemini CLI allows comments in it.*add the hook by hand/);
  });

  it("Cursor: only beforeShellExecution is read; the workspace stands in for a missing cwd", () => {
    const spec = AGENT_HOOKS.cursor;
    expect(spec.input(JSON.stringify({ command: "rm -rf x", cwd: "/a", hook_event_name: "beforeShellExecution" }))).toEqual({ command: "rm -rf x", cwd: "/a", session: null });
    expect(spec.input(JSON.stringify({ command: "rm -rf x", workspace_roots: ["/w"], hook_event_name: "beforeShellExecution" }))?.cwd).toBe("/w");
    // (another event, or a shape that doesn't say which: wat stays out of it)
    expect(spec.input(JSON.stringify({ command: "rm -rf x", hook_event_name: "afterShellExecution" }))).toBeNull();
    expect(spec.input(JSON.stringify({ command: "rm -rf x", cwd: "/a" }))).toBeNull();
  });

  it("a deny always carries a reason, even an empty one from the app", () => {
    const empty: GuardAnswer = { decision: "deny", reason: "  " };
    expect(JSON.parse(AGENT_HOOKS.codex.output(empty)).hookSpecificOutput.permissionDecisionReason).toBe("The user denied this in wat.");
    expect(JSON.parse(AGENT_HOOKS.copilot.output(empty)).permissionDecisionReason).toBe("The user denied this in wat.");
    expect(JSON.parse(AGENT_HOOKS.copilot.output({ decision: "allow", reason: "" })).permissionDecisionReason).toBe("The user allowed this one command in wat.");
  });
});
