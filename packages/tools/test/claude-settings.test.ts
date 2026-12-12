import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { guardPlan, installGuard, settingsFile, shellQuote, uninstallGuard } from "../src/node/claude-settings.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

let box: Sandbox;
let file: string;
const WAT = "/opt/wat/cli/wat";
beforeEach(() => {
  box = sandbox();
  file = settingsFile("user", { home: box.home })!;
});

describe("settingsFile", () => {
  it("the user's, Claude's own config folder if set, or the project's", () => {
    expect(settingsFile("user", { home: "/home/me" })).toBe("/home/me/.claude/settings.json");
    expect(settingsFile("user", { home: "/home/me", env: { CLAUDE_CONFIG_DIR: "/cfg" } })).toBe("/cfg/settings.json");
    expect(settingsFile("user", { home: "/home/me", env: { CLAUDE_CONFIG_DIR: "relative" } })).toBe("/home/me/.claude/settings.json");
    expect(settingsFile("project", { project: "/home/me/app" })).toBe("/home/me/app/.claude/settings.json");
    expect(settingsFile("project", { project: null })).toBeNull();
  });
});

describe("install and remove, on disk", () => {
  it("round trip in a home with no .claude folder: the file appears, then holds an empty object", () => {
    const plan = guardPlan(file, "user", WAT, box.home);
    expect(plan).toMatchObject({ shown: "~/.claude/settings.json", exists: false, installed: false, stale: false, problem: null });
    expect(JSON.parse(plan.snippet).hooks.PreToolUse[0].hooks[0].command).toBe("/opt/wat/cli/wat guard hook claude");
    const done = installGuard(file, "user", WAT, plan.token, box.home);
    expect(done).toMatchObject({ ok: true, did: "Added the hook.", plan: { installed: true, exists: true } });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(plan.snippet));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const gone = uninstallGuard(file, "user", WAT, (done as { plan: { token: string } }).plan.token, box.home);
    expect(gone).toMatchObject({ ok: true, did: "Removed the hook.", plan: { installed: false } });
    expect(readFileSync(file, "utf8")).toBe("{}\n");
    // no temp files left beside it
    expect(readdirSync(path.dirname(file))).toEqual(["settings.json"]);
  });
  it("an existing file comes back byte for byte, with its mode", () => {
    mkdirSync(path.dirname(file), { recursive: true });
    const before = '{\n  "model": "opus",\n  "hooks": {\n    "PreToolUse": [\n      {\n        "matcher": "Bash",\n        "hooks": [\n          {\n            "type": "command",\n            "command": "audit.sh"\n          }\n        ]\n      }\n    ]\n  }\n}\n';
    writeFileSync(file, before, { mode: 0o644 });
    const a = installGuard(file, "user", WAT, guardPlan(file, "user", WAT, box.home).token, box.home);
    expect(a.ok).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).hooks.PreToolUse).toHaveLength(2);
    expect(statSync(file).mode & 0o777).toBe(0o644);
    // twice is once
    expect(installGuard(file, "user", WAT, a.plan.token, box.home)).toMatchObject({ ok: true, did: "It was already there." });
    expect(uninstallGuard(file, "user", WAT, a.plan.token, box.home).ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(before);
  });
  it("only does what was shown: a file that changed since is left alone", () => {
    const plan = guardPlan(file, "user", WAT, box.home);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{"model":"sonnet"}');
    expect(installGuard(file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false, message: "That file changed since this was shown. Look again." });
    expect(readFileSync(file, "utf8")).toBe('{"model":"sonnet"}');
    expect(installGuard(file, "user", WAT, "nope", box.home).ok).toBe(false);
  });
  it("malformed JSON: refuses, says so, and the file is untouched", () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{ "hooks": {');
    const plan = guardPlan(file, "user", WAT, box.home);
    expect(plan.problem).toContain("~/.claude/settings.json: it isn't valid JSON");
    expect(installGuard(file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false });
    expect(uninstallGuard(file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false });
    expect(readFileSync(file, "utf8")).toBe('{ "hooks": {');
  });
  it("settings that are a link (dotfiles) are written through it, not replaced", () => {
    const real = path.join(box.home, "dotfiles", "claude-settings.json");
    mkdirSync(path.dirname(real), { recursive: true });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(real, "{}\n");
    symlinkSync(real, file);
    expect(installGuard(file, "user", WAT, guardPlan(file, "user", WAT, box.home).token, box.home).ok).toBe(true);
    expect(JSON.parse(readFileSync(real, "utf8")).hooks.PreToolUse).toHaveLength(1);
    expect(existsSync(file) && statSync(file).isFile()).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(readFileSync(real, "utf8"));
  });
  it("a wat that moved shows as stale, and install updates its command", () => {
    installGuard(file, "user", "/old/wat", guardPlan(file, "user", "/old/wat", box.home).token, box.home);
    const plan = guardPlan(file, "user", WAT, box.home);
    expect(plan).toMatchObject({ installed: true, stale: true });
    expect(installGuard(file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: true, did: "Updated the hook's command.", plan: { stale: false } });
  });
  it("with no command of its own, wat installs nothing", () => {
    const plan = guardPlan(file, "user", null, box.home);
    expect(plan.snippet).toBe("");
    expect(installGuard(file, "user", null, plan.token, box.home).ok).toBe(false);
    expect(existsSync(file)).toBe(false);
  });
  it.skipIf(process.getuid?.() === 0)("a file it can't read is a problem it names", () => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "{}");
    chmodSync(file, 0o000);
    expect(guardPlan(file, "user", WAT, box.home).problem).toContain("wat can't read ~/.claude/settings.json");
    chmodSync(file, 0o600);
  });
});

describe("shellQuote", () => {
  it("leaves a plain path alone and quotes the rest", () => {
    expect(shellQuote("/opt/wat/cli/wat")).toBe("/opt/wat/cli/wat");
    expect(shellQuote("/Applications/My Apps/wat.app/x")).toBe("'/Applications/My Apps/wat.app/x'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
