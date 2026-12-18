import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_IDS, type AgentId } from "../src/agent-hooks.ts";
import { agentHome, guardPlan, hookFile, installGuard, noPlan, uninstallGuard } from "../src/node/agent-settings.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

let box: Sandbox;
const WAT = "/opt/wat/cli/wat";
beforeEach(() => {
  box = sandbox();
});
const fileOf = (agent: AgentId) => hookFile(agent, "user", { home: box.home })!;

describe("hookFile", () => {
  it("each agent's own file: yours, with the agent's own folder override, or the project's", () => {
    const home = "/home/me";
    expect(AGENT_IDS.map((a) => hookFile(a, "user", { home }))).toEqual([
      "/home/me/.claude/settings.json",
      "/home/me/.codex/hooks.json",
      "/home/me/.copilot/hooks/wat-guard.json",
      "/home/me/.gemini/settings.json",
      "/home/me/.cursor/hooks.json",
    ]);
    expect(AGENT_IDS.map((a) => hookFile(a, "project", { project: "/w/app" }))).toEqual([
      "/w/app/.claude/settings.json",
      "/w/app/.codex/hooks.json",
      "/w/app/.github/hooks/wat-guard.json",
      "/w/app/.gemini/settings.json",
      "/w/app/.cursor/hooks.json",
    ]);
    const env = { CLAUDE_CONFIG_DIR: "/c", CODEX_HOME: "/x", COPILOT_HOME: "/p", GEMINI_CLI_HOME: "/g" };
    expect(AGENT_IDS.map((a) => hookFile(a, "user", { home, env }))).toEqual(["/c/settings.json", "/x/hooks.json", "/p/hooks/wat-guard.json", "/g/.gemini/settings.json", "/home/me/.cursor/hooks.json"]);
    // (a relative override isn't one the agent would agree on: the default stays)
    expect(hookFile("codex", "user", { home, env: { CODEX_HOME: "codex" } })).toBe("/home/me/.codex/hooks.json");
    for (const a of AGENT_IDS) {
      expect(hookFile(a, "project", { project: null })).toBeNull();
      expect(hookFile(a, "project", { project: "relative" })).toBeNull();
    }
  });

  it("knows each agent's own folder in your home, the one that is there once it has run", () => {
    const home = "/home/me";
    expect(AGENT_IDS.map((a) => agentHome(a, { home }))).toEqual(["/home/me/.claude", "/home/me/.codex", "/home/me/.copilot", "/home/me/.gemini", "/home/me/.cursor"]);
    const env = { CLAUDE_CONFIG_DIR: "/c", CODEX_HOME: "/x", COPILOT_HOME: "/p", GEMINI_CLI_HOME: "/g" };
    expect(AGENT_IDS.map((a) => agentHome(a, { home, env }))).toEqual(["/c", "/x", "/p", "/g/.gemini", "/home/me/.cursor"]);
  });
});

describe.each(AGENT_IDS)("%s, on disk", (agent) => {
  it("round trip: the plan names the file and shows the JSON; install writes exactly that; removal takes it out", () => {
    const file = fileOf(agent);
    const plan = guardPlan(agent, file, "user", WAT, box.home);
    expect(plan).toMatchObject({ agent, scope: "user", file, exists: false, installed: false, stale: false, problem: null, own: agent === "copilot" });
    expect(plan.shown.startsWith("~/")).toBe(true);
    expect(plan.snippet).toContain(`${WAT} guard hook ${agent}`);
    expect(plan.after).toEqual(agent === "codex" ? expect.stringContaining("/hooks") : null);
    const done = installGuard(agent, file, "user", WAT, plan.token, box.home);
    expect(done).toMatchObject({ ok: true, did: "Added the hook.", plan: { installed: true, exists: true, stale: false } });
    expect(readFileSync(file, "utf8")).toBe(plan.snippet + "\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(installGuard(agent, file, "user", WAT, done.plan.token, box.home)).toMatchObject({ ok: true, did: "It was already there." });
    const gone = uninstallGuard(agent, file, "user", WAT, done.plan.token, box.home);
    expect(gone).toMatchObject({ ok: true, plan: { installed: false } });
    if (agent === "copilot") {
      expect(gone).toMatchObject({ did: "Removed the hook and its file." });
      expect(existsSync(file)).toBe(false);
      // (the folder stays: it is Copilot's, other hook files may be in it)
      expect(readdirSync(path.dirname(file))).toEqual([]);
    } else {
      expect(gone).toMatchObject({ did: "Removed the hook." });
      expect(readdirSync(path.dirname(file))).toEqual([path.basename(file)]);
    }
  });

  it("a file with more in it comes back byte for byte", () => {
    const file = fileOf(agent);
    mkdirSync(path.dirname(file), { recursive: true });
    const before =
      agent === "copilot" || agent === "cursor"
        ? JSON.stringify({ version: 1, hooks: { [agent === "copilot" ? "sessionStart" : "afterFileEdit"]: [{ type: "command", command: "echo hi", bash: "echo hi" }] } }, null, 4)
        : JSON.stringify({ theirs: true, hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }, null, "\t") + "\n";
    writeFileSync(file, before, { mode: 0o644 });
    const plan = guardPlan(agent, file, "user", WAT, box.home);
    expect(plan).toMatchObject({ exists: true, installed: false, own: false });
    const a = installGuard(agent, file, "user", WAT, plan.token, box.home);
    expect(a.ok).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o644);
    expect(a.plan.own).toBe(false);
    expect(uninstallGuard(agent, file, "user", WAT, a.plan.token, box.home)).toMatchObject({ ok: true, did: "Removed the hook." });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("only does what was shown: a file that changed since is left alone", () => {
    const file = fileOf(agent);
    const plan = guardPlan(agent, file, "user", WAT, box.home);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{"version":1,"hooks":{}}');
    expect(installGuard(agent, file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false, message: "That file changed since this was shown. Look again." });
    expect(readFileSync(file, "utf8")).toBe('{"version":1,"hooks":{}}');
    // (a token is for one agent's file: another agent's plan of the same text doesn't do)
    const other = AGENT_IDS.find((x) => x !== agent)!;
    expect(installGuard(agent, file, "user", WAT, guardPlan(other, file, "user", WAT, box.home).token, box.home).ok).toBe(false);
  });

  it("a file it can't read is refused, said, and untouched", () => {
    const file = fileOf(agent);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{ "hooks": {');
    const plan = guardPlan(agent, file, "user", WAT, box.home);
    expect(plan.problem).toContain(`${plan.shown}: it isn't`);
    expect(installGuard(agent, file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false });
    expect(uninstallGuard(agent, file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: false });
    expect(readFileSync(file, "utf8")).toBe('{ "hooks": {');
  });

  it("a wat that moved shows as stale, and install updates its command", () => {
    const file = fileOf(agent);
    installGuard(agent, file, "user", "/old/wat", guardPlan(agent, file, "user", "/old/wat", box.home).token, box.home);
    const plan = guardPlan(agent, file, "user", WAT, box.home);
    expect(plan).toMatchObject({ installed: true, stale: true });
    expect(installGuard(agent, file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: true, did: "Updated the hook's command.", plan: { stale: false } });
    expect(readFileSync(file, "utf8")).not.toContain("/old/wat");
  });
});

describe("each agent's own cases", () => {
  it("Copilot: wat's file with someone's own hook added to it keeps theirs, and the file", () => {
    const file = fileOf("copilot");
    const a = installGuard("copilot", file, "user", WAT, guardPlan("copilot", file, "user", WAT, box.home).token, box.home);
    expect(a.plan.own).toBe(true);
    const s = JSON.parse(readFileSync(file, "utf8"));
    s.hooks.postToolUse = [{ type: "command", bash: "echo done" }];
    writeFileSync(file, JSON.stringify(s, null, 2) + "\n");
    const plan = guardPlan("copilot", file, "user", WAT, box.home);
    expect(plan.own).toBe(false);
    expect(uninstallGuard("copilot", file, "user", WAT, plan.token, box.home)).toMatchObject({ ok: true, did: "Removed the hook." });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, hooks: { postToolUse: [{ type: "command", bash: "echo done" }] } });
  });

  it("Copilot: other hook files in its folder are never read or touched", () => {
    const file = fileOf("copilot");
    mkdirSync(path.dirname(file), { recursive: true });
    const theirs = path.join(path.dirname(file), "policy.json");
    writeFileSync(theirs, "not even json");
    const a = installGuard("copilot", file, "user", WAT, guardPlan("copilot", file, "user", WAT, box.home).token, box.home);
    expect(a.ok).toBe(true);
    expect(uninstallGuard("copilot", file, "user", WAT, a.plan.token, box.home).ok).toBe(true);
    expect(readdirSync(path.dirname(file))).toEqual(["policy.json"]);
    expect(readFileSync(theirs, "utf8")).toBe("not even json");
  });

  it("Gemini CLI: settings with comments are left alone, with what to add by hand", () => {
    const file = fileOf("gemini");
    mkdirSync(path.dirname(file), { recursive: true });
    const before = '{\n  // my theme\n  "ui": { "theme": "GitHub" }\n}\n';
    writeFileSync(file, before);
    const plan = guardPlan("gemini", file, "user", WAT, box.home);
    expect(plan.problem).toMatch(/^~\/\.gemini\/settings\.json: it isn't plain JSON .*add the hook by hand\.$/);
    expect(plan.snippet).toContain('"BeforeTool"');
    expect(installGuard("gemini", file, "user", WAT, plan.token, box.home).ok).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("with no project folder there is only a problem to show", () => {
    expect(noPlan("codex", "project", "Open a tab first.")).toMatchObject({ agent: "codex", name: "Codex", scope: "project", file: "", problem: "Open a tab first.", token: "", after: expect.stringContaining("/hooks") });
    expect(noPlan("copilot", "project", "x").own).toBe(true);
  });
});
