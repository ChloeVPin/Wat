import { describe, expect, it } from "vitest";
import { HOOK_TIMEOUT, hookEntry, hookInput, hookSnippet, hookState, installHook, uninstallHook } from "../src/claude-hook.ts";

const WAT = "'/opt/wat/resources/cli/wat'";
const ours = { matcher: "Bash", hooks: [{ type: "command", command: `${WAT} guard hook claude`, timeout: HOOK_TIMEOUT }] };
const text = (p: ReturnType<typeof installHook>) => {
  if (!p.ok) throw new Error(p.problem);
  return p.text!;
};

describe("installHook", () => {
  it("into no file, or an empty one: just the hook", () => {
    for (const before of [null, "", "  \n", "{}"]) {
      const p = installHook(before, WAT);
      expect(p).toMatchObject({ ok: true, state: "added", changed: true });
      expect(JSON.parse(text(p))).toEqual({ hooks: { PreToolUse: [ours] } });
    }
  });
  it("what it shows first is exactly what it adds", () => {
    expect(JSON.parse(hookSnippet(WAT))).toEqual({ hooks: { PreToolUse: [hookEntry(WAT)] } });
    expect(JSON.parse(text(installHook(null, WAT)))).toEqual(JSON.parse(hookSnippet(WAT)));
  });
  it("keeps every other setting, hook and matcher exactly as it was", () => {
    const before = {
      model: "opus",
      permissions: { allow: ["Bash(npm test:*)"], deny: ["Read(./.env)"] },
      hooks: {
        PreToolUse: [
          { matcher: "Bash", hooks: [{ type: "command", command: "~/.claude/hooks/audit.sh" }] },
          { matcher: "Edit|Write", hooks: [{ type: "command", command: "prettier --check", timeout: 10 }] },
        ],
        PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "echo done" }] }],
        Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
      },
    };
    const after = JSON.parse(text(installHook(JSON.stringify(before, null, 2), WAT)));
    expect(after.hooks.PreToolUse).toEqual([...before.hooks.PreToolUse, ours]);
    expect({ ...after, hooks: { ...after.hooks, PreToolUse: before.hooks.PreToolUse } }).toEqual(before);
    // their own Bash entry is not merged into: wat's is one of its own
    expect(after.hooks.PreToolUse[0]).toEqual(before.hooks.PreToolUse[0]);
  });
  it("twice is once", () => {
    const once = text(installHook('{"a":1}', WAT));
    const twice = installHook(once, WAT);
    expect(twice).toMatchObject({ ok: true, state: "already", changed: false });
    expect(text(twice)).toBe(once);
    expect(JSON.parse(once).hooks.PreToolUse).toHaveLength(1);
  });
  it("wat moved: the command in its own entry is updated, nothing is added", () => {
    const old = text(installHook(null, "'/old/wat'"));
    const p = installHook(old, WAT);
    expect(p).toMatchObject({ state: "updated", changed: true });
    expect(JSON.parse(text(p))).toEqual({ hooks: { PreToolUse: [ours] } });
  });
  it("keeps the file's own indentation and last newline", () => {
    const tabbed = '{\n\t"model": "opus"\n}\n';
    expect(text(installHook(tabbed, WAT))).toMatch(/^\{\n\t"model": "opus",\n\t"hooks": \{\n\t\t"PreToolUse"/);
    expect(text(installHook(tabbed, WAT)).endsWith("}\n")).toBe(true);
    expect(text(installHook('{\n    "a": 1\n}', WAT))).toMatch(/^\{\n    "a": 1,\n    "hooks"/);
    expect(text(installHook('{\n    "a": 1\n}', WAT)).endsWith("}")).toBe(true);
  });
  it("refuses a file it can't read as settings, and says why", () => {
    const bad = (t: string) => {
      const p = installHook(t, WAT);
      expect(p.ok, t).toBe(false);
      return p.ok ? "" : p.problem;
    };
    expect(bad('{ "hooks": { ')).toContain("isn't valid JSON");
    expect(bad("// comment\n{}")).toContain("isn't valid JSON");
    expect(bad("[]")).toContain("isn't a JSON object");
    expect(bad('"x"')).toContain("isn't a JSON object");
    expect(bad('{"hooks": []}')).toContain('"hooks" in it isn\'t an object');
    expect(bad('{"hooks": {"PreToolUse": {}}}')).toContain("isn't a list");
    expect(uninstallHook('{ "hooks": ').ok).toBe(false);
  });
});

describe("uninstallHook", () => {
  it("undoes exactly what install added", () => {
    for (const before of ['{\n  "model": "opus"\n}\n', '{\n  "hooks": {\n    "PreToolUse": [\n      {\n        "matcher": "Bash",\n        "hooks": [\n          {\n            "type": "command",\n            "command": "audit.sh"\n          }\n        ]\n      }\n    ],\n    "Stop": []\n  }\n}\n']) {
      const p = uninstallHook(text(installHook(before, WAT)));
      expect(p).toMatchObject({ ok: true, state: "removed", changed: true });
      expect(text(p)).toBe(before);
    }
  });
  it("from a file that was only the hook, an empty object is left", () => {
    expect(text(uninstallHook(text(installHook(null, WAT))))).toBe("{}\n");
  });
  it("nothing of wat's there: nothing changes", () => {
    expect(uninstallHook(null)).toEqual({ ok: true, state: "absent", text: null, changed: false });
    const t = '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"audit.sh"}]}]}}';
    expect(uninstallHook(t)).toEqual({ ok: true, state: "absent", text: t, changed: false });
  });
  it("someone added their own hook to wat's entry: theirs stays", () => {
    const mixed = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [ours.hooks[0], { type: "command", command: "mine.sh" }] }] } });
    expect(JSON.parse(text(uninstallHook(mixed)))).toEqual({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "mine.sh" }] }] } });
  });
  it("removes every copy, if it was ever added twice by hand", () => {
    const twice = JSON.stringify({ hooks: { PreToolUse: [ours, { matcher: "Edit", hooks: [{ type: "command", command: "x" }] }, ours] } });
    expect(JSON.parse(text(uninstallHook(twice))).hooks.PreToolUse).toEqual([{ matcher: "Edit", hooks: [{ type: "command", command: "x" }] }]);
  });
});

describe("hookState", () => {
  it("says whether the hook is in, and with which command", () => {
    expect(hookState(null)).toEqual({ installed: false, command: null, problem: null });
    expect(hookState(text(installHook(null, WAT)))).toEqual({ installed: true, command: `${WAT} guard hook claude`, problem: null });
    expect(hookState("{nope").problem).toContain("isn't valid JSON");
  });
});

describe("hookInput", () => {
  const input = (o: object) => JSON.stringify({ session_id: "abc", cwd: "/home/me/app", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "rm -rf dist", description: "clean" }, ...o });
  it("reads the Bash tool's command and folder", () => {
    expect(hookInput(input({}))).toEqual({ command: "rm -rf dist", cwd: "/home/me/app", session: "abc" });
  });
  it("anything else is not its business", () => {
    expect(hookInput(input({ tool_name: "Write" }))).toBeNull();
    expect(hookInput(input({ hook_event_name: "PostToolUse" }))).toBeNull();
    expect(hookInput(input({ tool_input: { command: "   " } }))).toBeNull();
    expect(hookInput(input({ tool_input: "rm -rf /" }))).toBeNull();
    expect(hookInput("not json")).toBeNull();
    expect(hookInput("")).toBeNull();
    expect(hookInput(input({ cwd: "relative" }))?.cwd).toBeNull();
  });
});
