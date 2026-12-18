/**
 * Each coding agent's hook file on disk, for wat's guard (../agent-hooks.ts does the merging).
 * A plan first (the file, exactly what is added, a token for what was read), then the write, which
 * happens only if the file is still what the plan was made from. The only file read or written is
 * the agent's own hook file. Node's fs only: the CLI uses it too.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_HOOKS, hookSnippet, hookState, installHook, uninstallHook, type AgentId, type HookPlan } from "../agent-hooks.ts";

export type Scope = "user" | "project";
export type GuardPlan = {
  agent: AgentId;
  /** the agent's name, as Settings shows it */
  name: string;
  scope: Scope;
  file: string;
  /** from home */
  shown: string;
  exists: boolean;
  installed: boolean;
  /** installed, but with another command than this wat's (the app moved) */
  stale: boolean;
  /** the file is wat's own (Copilot's hooks folder): removing the hook removes the file */
  own: boolean;
  /** the JSON that install adds, as shown before the click */
  snippet: string;
  /** what to do in the agent once it is added (Codex: trust it in /hooks), or null */
  after: string | null;
  /** why wat won't touch the file (malformed), or why there is no command to install */
  problem: string | null;
  token: string;
};
export type GuardResult = { ok: true; did: string; plan: GuardPlan } | { ok: false; message: string; plan: GuardPlan };

type Where = { home?: string; env?: Record<string, string | undefined>; project?: string | null };
const dirFrom = (v: string | undefined, fallback: string) => (v && path.isAbsolute(v) ? v : fallback);

/** Where each agent reads hooks: yours (with the agent's own override of its folder), and a project's. */
const FILES: Record<AgentId, { user(home: string, env: Record<string, string | undefined>): string; project: string[] }> = {
  claude: { user: (home, env) => path.join(dirFrom(env.CLAUDE_CONFIG_DIR, path.join(home, ".claude")), "settings.json"), project: [".claude", "settings.json"] },
  codex: { user: (home, env) => path.join(dirFrom(env.CODEX_HOME, path.join(home, ".codex")), "hooks.json"), project: [".codex", "hooks.json"] },
  copilot: { user: (home, env) => path.join(dirFrom(env.COPILOT_HOME, path.join(home, ".copilot")), "hooks", "wat-guard.json"), project: [".github", "hooks", "wat-guard.json"] },
  gemini: { user: (home, env) => path.join(dirFrom(env.GEMINI_CLI_HOME, home), ".gemini", "settings.json"), project: [".gemini", "settings.json"] },
  cursor: { user: (home) => path.join(home, ".cursor", "hooks.json"), project: [".cursor", "hooks.json"] },
};

/**
 * The agent's hook file: yours, or the project's (`project`: the folder wat was asked from).
 *
 *   claude   ~/.claude/settings.json ($CLAUDE_CONFIG_DIR)            .claude/settings.json
 *   codex    ~/.codex/hooks.json ($CODEX_HOME)                       .codex/hooks.json
 *   copilot  ~/.copilot/hooks/wat-guard.json ($COPILOT_HOME/hooks)   .github/hooks/wat-guard.json
 *   gemini   ~/.gemini/settings.json ($GEMINI_CLI_HOME/.gemini)      .gemini/settings.json
 *   cursor   ~/.cursor/hooks.json                                    .cursor/hooks.json
 */
export function hookFile(agent: AgentId, scope: Scope, o: Where = {}): string | null {
  if (scope === "project") return o.project && path.isAbsolute(o.project) ? path.join(o.project, ...FILES[agent].project) : null;
  return FILES[agent].user(o.home ?? os.homedir(), o.env ?? {});
}

/** The agent's own folder in your home (~/.claude, ~/.codex, ~/.copilot, ~/.gemini, ~/.cursor): there once the agent has run on this machine. */
export function agentHome(agent: AgentId, o: Where = {}): string {
  const file = FILES[agent].user(o.home ?? os.homedir(), o.env ?? {});
  return agent === "copilot" ? path.dirname(path.dirname(file)) : path.dirname(file);
}

function read(file: string): string | null {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) throw new Error("not a settings file");
    return fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
const tokenOf = (agent: AgentId, file: string, text: string | null, wat: string | null) => crypto.createHash("sha256").update(JSON.stringify([agent, file, text, wat])).digest("hex").slice(0, 24);
const tilde = (p: string, home: string) => (p === home || p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);

/** A plan for when there is no file to look at (no project folder): only the problem. */
export function noPlan(agent: AgentId, scope: Scope, problem: string): GuardPlan {
  const spec = AGENT_HOOKS[agent];
  return { agent, name: spec.name, scope, file: "", shown: "", exists: false, installed: false, stale: false, own: spec.ownFile, snippet: "", after: spec.after, problem, token: "" };
}

/** What is there now, and what installing would add. `wat`: the command that runs this wat's CLI, quoted; null when there is none. */
export function guardPlan(agent: AgentId, file: string, scope: Scope, wat: string | null, home = os.homedir()): GuardPlan {
  const spec = AGENT_HOOKS[agent];
  let text: string | null = null;
  let problem: string | null = null;
  try {
    text = read(file);
  } catch (e) {
    problem = `wat can't read ${tilde(file, home)} (${(e as Error).message}).`;
  }
  const state = hookState(spec, text);
  if (!problem && state.problem) problem = `${tilde(file, home)}: ${state.problem}`;
  // (wat's own file holds nothing but the hook while it is in: taking it out takes the file)
  const removal = state.installed ? uninstallHook(spec, text) : null;
  return {
    agent, name: spec.name, scope, file, shown: tilde(file, home), exists: text !== null,
    installed: state.installed,
    stale: state.installed && !!wat && state.command !== `${wat} ${spec.mark}`,
    own: spec.ownFile && (removal ? removal.ok && removal.state === "deleted" : text === null),
    snippet: wat ? hookSnippet(spec, wat) : "",
    after: spec.after,
    problem,
    token: tokenOf(agent, file, text, wat),
  };
}

/** A file written whole or not at all, through a link if the settings are one (dotfiles), with its mode kept. */
function writeWhole(file: string, text: string) {
  let target = file;
  let mode = 0o600;
  try {
    target = fs.realpathSync(file);
    mode = fs.statSync(target).mode & 0o777;
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const tmp = `${target}.wat-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, text, { mode, flag: "wx" });
  try {
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function change(agent: AgentId, file: string, scope: Scope, wat: string | null, token: unknown, home: string, make: (text: string | null) => HookPlan, did: (p: Extract<HookPlan, { ok: true }>) => string): GuardResult {
  const now = guardPlan(agent, file, scope, wat, home);
  if (now.problem) return { ok: false, message: now.problem, plan: now };
  if (token !== now.token) return { ok: false, message: "That file changed since this was shown. Look again.", plan: now };
  let text: string | null;
  try {
    text = read(file);
  } catch (e) {
    return { ok: false, message: (e as Error).message, plan: now };
  }
  const p = make(text);
  if (!p.ok) return { ok: false, message: `${now.shown}: ${p.problem}`, plan: now };
  try {
    if (p.changed && p.text !== null) writeWhole(file, p.text);
    // (only wat's own file, and only when nothing but wat's hook was in it: see uninstallHook)
    else if (p.changed && p.state === "deleted") fs.rmSync(file);
  } catch (e) {
    return { ok: false, message: `Couldn't write ${now.shown}: ${(e as Error).message}`, plan: guardPlan(agent, file, scope, wat, home) };
  }
  return { ok: true, did: did(p), plan: guardPlan(agent, file, scope, wat, home) };
}

export function installGuard(agent: AgentId, file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult {
  if (!wat) return { ok: false, message: "wat's own command isn't installed yet, so there is nothing for the hook to run.", plan: guardPlan(agent, file, scope, wat, home) };
  const spec = AGENT_HOOKS[agent];
  return change(agent, file, scope, wat, token, home, (t) => installHook(spec, t, wat), (p) => (p.state === "already" ? "It was already there." : p.state === "updated" ? "Updated the hook's command." : "Added the hook."));
}
export function uninstallGuard(agent: AgentId, file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult {
  const spec = AGENT_HOOKS[agent];
  return change(agent, file, scope, wat, token, home, (t) => uninstallHook(spec, t), (p) => (p.state === "absent" ? "It wasn't there." : p.state === "deleted" ? "Removed the hook and its file." : "Removed the hook."));
}

/** A path as one word for a shell. */
export const shellQuote = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
