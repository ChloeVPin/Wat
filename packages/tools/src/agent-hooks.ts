/**
 * wat's guard in each coding agent's own config file, and the hook's two conversations with that
 * agent: what it is sent on stdin, and what it prints back. Pure: a file's text in, the new text
 * out, with exactly what is added shown first. Nothing else in the file is touched: other hooks,
 * other settings, the file's own indentation and its last newline stay as they are.
 *
 * Two shapes of file:
 *
 *   groups  hooks.<Event>: [{ matcher, hooks: [handler] }]     Claude Code, Codex, Gemini CLI
 *   list    { version: 1, hooks: { <event>: [handler] } }       Copilot CLI, Cursor
 *
 * wat's handler is always one of its own (never merged into someone else's), and it is told
 * apart by its command line, which ends in `guard hook <agent>`. Removing it removes exactly it.
 *
 * What each agent's hook prints back follows one rule: "allow" only for a click on Allow once
 * (packages/tools/src/risk-view.ts), and wherever wat has no answer ("ask") the agent is left
 * exactly as it would be without wat. For most agents that is no output at all and exit 0; each
 * agent's `output` says why, with the documentation it follows.
 */
import { claudeHookOutput, type GuardAnswer } from "./risk-view.ts";

export const AGENT_IDS = ["claude", "codex", "copilot", "gemini", "cursor"] as const;
export type AgentId = (typeof AGENT_IDS)[number];
export const isAgentId = (v: unknown): v is AgentId => typeof v === "string" && (AGENT_IDS as readonly string[]).includes(v);

/** Seconds an agent waits for the hook: longer than wat ever waits for an answer (prefs: at most 300 s). */
export const HOOK_TIMEOUT = 330;

export type HookPlan =
  | { ok: true; state: "added" | "updated" | "already" | "removed" | "deleted" | "absent"; text: string | null; changed: boolean }
  | { ok: false; problem: string };
/** A shell command an agent is about to run, as its hook was told. */
export type HookCall = { command: string; cwd: string | null; session: string | null };
export type HookState = { installed: boolean; command: string | null; problem: string | null };

type Layout = { kind: "groups"; event: string; matcher: string } | { kind: "list"; event: string };

export type AgentHook = {
  id: AgentId;
  /** What the panel's question and Settings call it. */
  name: string;
  /** The words wat's hook command ends with. */
  mark: string;
  layout: Layout;
  /** The handler wat adds, given its whole command line. */
  handler(command: string): Record<string, unknown>;
  /** The agent reads every file in a folder, so wat's file is its own: removing the hook removes the file. */
  ownFile: boolean;
  /** The agent itself accepts comments in the file (wat doesn't rewrite those). */
  comments: boolean;
  /** What to do in the agent once the hook is in, or null. Shown after adding it. */
  after: string | null;
  /**
   * When wat has no answer, the agent shows its own permission prompt (Claude Code's "ask"). False:
   * the agent goes on as without wat, by its own approval settings, which may not ask at all.
   */
  prompts: boolean;
  /**
   * Allow once runs the command without the agent asking again: its documentation says its allow
   * skips its own approval. False where it doesn't (Codex) or the documentation doesn't say
   * (Copilot CLI, Gemini CLI): the panel then says the agent's own approval settings still apply.
   */
  allowRuns: boolean;
  /** The command the agent is about to run, when stdin is that agent's shell-tool hook; null for anything else. */
  input(stdin: string): HookCall | null;
  /** What to print for wat's answer ("" prints nothing). Always with exit 0. */
  output(a: GuardAnswer): string;
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/* ── Reading what an agent sends ─────────────────────────────────────────────────────────────── */

function json(text: string): Record<string, unknown> | null {
  try {
    const o: unknown = JSON.parse(text.replace(/^﻿/, ""));
    return isObject(o) ? o : null;
  } catch {
    return null;
  }
}
const commandOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const absolute = (v: unknown): string | null => (typeof v === "string" && v.startsWith("/") ? v : null);
const sessionOf = (v: unknown): string | null => (typeof v === "string" ? v.slice(0, 80) : null);
/** `dir` against `base`, as a POSIX path ("." and ".." resolved). */
function within(base: string, dir: string): string {
  const parts: string[] = [];
  for (const p of (dir.startsWith("/") ? dir : `${base}/${dir}`).split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") parts.pop();
    else parts.push(p);
  }
  return "/" + parts.join("/");
}

/** Claude Code's PreToolUse input, which Codex sends too: `tool_name` "Bash", `tool_input.command`. */
function bashToolUse(stdin: string): HookCall | null {
  const o = json(stdin);
  if (!o || o.hook_event_name !== "PreToolUse" || o.tool_name !== "Bash" || !isObject(o.tool_input)) return null;
  const command = commandOf(o.tool_input.command);
  return command ? { command, cwd: absolute(o.cwd), session: sessionOf(o.session_id) } : null;
}

/* ── The two shapes of file ─────────────────────────────────────────────────────────────────── */

const ours = (spec: AgentHook) => (h: unknown): h is Record<string, unknown> =>
  isObject(h) && [h.command, h.bash].some((c) => typeof c === "string" && c.trimEnd().endsWith(spec.mark));
/** The fields wat sets are what it would set now (anything else someone added to it stays). */
const sameAs = (h: Record<string, unknown>, want: Record<string, unknown>) => Object.keys(want).every((k) => h[k] === want[k]);

type Parsed = { ok: true; root: Record<string, unknown>; list: unknown[]; indent: string | number; newline: boolean } | { ok: false; problem: string };

function parse(spec: AgentHook, text: string | null): Parsed {
  const { event } = spec.layout;
  if (text === null || text.trim() === "") return { ok: true, root: {}, list: [], indent: 2, newline: true };
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (e) {
    const why = (e as Error).message.replace(/\s+/g, " ").slice(0, 120);
    return {
      ok: false,
      problem: spec.comments
        ? `it isn't plain JSON (${why}). ${spec.name} allows comments in it, but wat only rewrites a file it can read back exactly, so it won't touch this one: add the hook by hand.`
        : `it isn't valid JSON (${why}). wat won't rewrite a file it can't read: fix it by hand first.`,
    };
  }
  if (!isObject(root)) return { ok: false, problem: "it isn't a JSON object, so wat doesn't know where its hook would go." };
  if (spec.layout.kind === "list" && root.version !== undefined && root.version !== 1) return { ok: false, problem: `its "version" isn't 1, so wat doesn't know its format and won't touch it.` };
  if (root.hooks !== undefined && !isObject(root.hooks)) return { ok: false, problem: '"hooks" in it isn\'t an object, so wat won\'t touch it.' };
  const list = (root.hooks as Record<string, unknown> | undefined)?.[event];
  if (list !== undefined && !Array.isArray(list)) return { ok: false, problem: `"hooks.${event}" in it isn't a list, so wat won't touch it.` };
  // written back the way it was: its own indentation, and a last newline if it had one
  const m = /^[{[]\r?\n([ \t]+)\S/.exec(text.trimStart());
  return { ok: true, root, list: list ?? [], indent: m ? m[1]! : 2, newline: /\n$/.test(text) };
}
const print = (root: unknown, indent: string | number, newline: boolean) => JSON.stringify(root, null, indent) + (newline ? "\n" : "");

/** The entry wat adds: a group of its own, or its handler. */
export function hookEntry(spec: AgentHook, wat: string): Record<string, unknown> {
  const handler = spec.handler(`${wat} ${spec.mark}`);
  return spec.layout.kind === "groups" ? { matcher: spec.layout.matcher, hooks: [handler] } : handler;
}
/** What Settings and `wat guard install <agent>` show before anything is written: what install adds to an empty file. */
export function hookSnippet(spec: AgentHook, wat: string): string {
  const hooks = { [spec.layout.event]: [hookEntry(spec, wat)] };
  return JSON.stringify(spec.layout.kind === "list" ? { version: 1, hooks } : { hooks }, null, 2);
}

/** The file with wat's hook in. Already there with this command: nothing changes. There with another (wat moved): it is updated in place. */
export function installHook(spec: AgentHook, text: string | null, wat: string): HookPlan {
  const p = parse(spec, text);
  if (!p.ok) return p;
  const isOurs = ours(spec);
  const want = spec.handler(`${wat} ${spec.mark}`);
  const list = p.list.slice();
  let state: "added" | "updated" | "already" = "added";
  for (let i = 0; i < list.length && state === "added"; i++) {
    const item = list[i];
    if (spec.layout.kind === "list") {
      if (!isOurs(item)) continue;
      state = sameAs(item, want) ? "already" : "updated";
      if (state === "updated") list[i] = { ...item, ...want };
      continue;
    }
    if (!isObject(item) || !Array.isArray(item.hooks) || !item.hooks.some(isOurs)) continue;
    const { matcher } = spec.layout;
    state = item.matcher === matcher && item.hooks.every((h) => !isOurs(h) || sameAs(h, want)) ? "already" : "updated";
    // (a group someone added their own hook to keeps its matcher; one that is only wat's gets wat's)
    if (state === "updated") list[i] = { ...item, matcher: item.hooks.every(isOurs) ? matcher : item.matcher, hooks: item.hooks.map((h) => (isOurs(h) ? { ...h, ...want } : h)) };
  }
  if (state === "added") list.push(hookEntry(spec, wat));
  if (state === "already") return { ok: true, state, text, changed: false };
  const hooks = { ...((p.root.hooks as Record<string, unknown> | undefined) ?? {}), [spec.layout.event]: list };
  // (a list file says which format it is in: version 1 goes first in one that doesn't say yet)
  const root = spec.layout.kind === "list" && p.root.version === undefined ? { version: 1, ...p.root, hooks } : { ...p.root, hooks };
  return { ok: true, state, text: print(root, p.indent, p.newline), changed: true };
}

/**
 * The file without wat's hook: only its own entries go, and the lists they leave empty. A file of
 * wat's own that held nothing else goes whole ("deleted", text null).
 */
export function uninstallHook(spec: AgentHook, text: string | null): HookPlan {
  if (text === null) return { ok: true, state: "absent", text: null, changed: false };
  const p = parse(spec, text);
  if (!p.ok) return p;
  const isOurs = ours(spec);
  const hasOurs = (g: unknown) => (spec.layout.kind === "list" ? isOurs(g) : isObject(g) && Array.isArray(g.hooks) && g.hooks.some(isOurs));
  if (!p.list.some(hasOurs)) return { ok: true, state: "absent", text, changed: false };
  const left: unknown[] = [];
  for (const g of p.list) {
    if (!hasOurs(g)) left.push(g);
    else if (spec.layout.kind === "groups") {
      const rest = (g as { hooks: unknown[] }).hooks.filter((h) => !isOurs(h));
      // (a group that was only wat's goes whole; one that someone added their own hook to keeps theirs)
      if (rest.length) left.push({ ...(g as object), hooks: rest });
    }
  }
  const hooks: Record<string, unknown> = { ...(p.root.hooks as Record<string, unknown>) };
  if (left.length) hooks[spec.layout.event] = left;
  else delete hooks[spec.layout.event];
  const root: Record<string, unknown> = { ...p.root, hooks };
  if (spec.ownFile && !Object.keys(hooks).length && Object.keys(root).every((k) => k === "version" || k === "hooks")) return { ok: true, state: "deleted", text: null, changed: true };
  // (a groups file loses an empty "hooks"; a list file keeps it, as the file's whole point)
  if (spec.layout.kind === "groups" && !Object.keys(hooks).length) delete root.hooks;
  return { ok: true, state: "removed", text: print(root, p.indent, p.newline), changed: true };
}

/** The command line in a handler of wat's (Copilot's is under "bash"). */
const commandLine = (spec: AgentHook, h: Record<string, unknown>): string =>
  [h.bash, h.command].find((c): c is string => typeof c === "string" && c.trimEnd().endsWith(spec.mark)) ?? "";
/** Whether wat's hook is in the file, and with which command. */
export function hookState(spec: AgentHook, text: string | null): HookState {
  const p = parse(spec, text);
  if (!p.ok) return { installed: false, command: null, problem: p.problem };
  const isOurs = ours(spec);
  for (const g of p.list) {
    const h = spec.layout.kind === "list" ? (isOurs(g) ? g : undefined) : isObject(g) && Array.isArray(g.hooks) ? g.hooks.find(isOurs) : undefined;
    if (h) return { installed: true, command: commandLine(spec, h), problem: null };
  }
  return { installed: false, command: null, problem: null };
}

/* ── The agents ──────────────────────────────────────────────────────────────────────────────── */

/** The reason for the agent: never empty (Codex and Copilot refuse a deny without one). */
const reasonOf = (a: GuardAnswer) => a.reason.trim() || (a.decision === "allow" ? "The user allowed this one command in wat." : "The user denied this in wat.");

/**
 * Claude Code. ~/.claude/settings.json (or $CLAUDE_CONFIG_DIR), or the project's .claude/settings.json.
 * https://code.claude.com/docs/en/hooks: PreToolUse, matcher "Bash", `tool_input.command`; the
 * answer is hookSpecificOutput.permissionDecision, and "ask" shows Claude Code's own prompt.
 */
const claude: AgentHook = {
  id: "claude",
  name: "Claude Code",
  mark: "guard hook claude",
  layout: { kind: "groups", event: "PreToolUse", matcher: "Bash" },
  handler: (command) => ({ type: "command", command, timeout: HOOK_TIMEOUT }),
  ownFile: false,
  comments: false,
  after: null,
  prompts: true,
  allowRuns: true,
  input: bashToolUse,
  output: claudeHookOutput,
};

/**
 * Codex CLI. $CODEX_HOME/hooks.json (~/.codex/hooks.json), or the project's .codex/hooks.json.
 * Codex also reads [hooks] in config.toml; wat only ever writes hooks.json.
 * https://learn.chatgpt.com/docs/hooks.md (was developers.openai.com/codex/hooks):
 *   - matcher "Bash": a plain name is matched exactly (codex-rs/hooks/src/engine/matcher.rs), and
 *     shell commands and unified exec both arrive as tool_name "Bash" with `tool_input.command`.
 *   - timeout is in seconds; a timeout, a crash or unreadable output lets the call continue.
 *   - deny: hookSpecificOutput { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason }.
 *   - "ask" is parsed but not supported: Codex marks the hook failed and the call continues. So is
 *     "allow" without updatedInput (output_parser.rs); allow never skips Codex's own approval
 *     anyway. Both print nothing: Codex's own sandbox and approval policy decide, as without wat.
 *   - a new or changed hook runs only after it is trusted in /hooks.
 */
const codex: AgentHook = {
  id: "codex",
  name: "Codex",
  mark: "guard hook codex",
  layout: { kind: "groups", event: "PreToolUse", matcher: "Bash" },
  handler: (command) => ({ type: "command", command, timeout: HOOK_TIMEOUT }),
  ownFile: false,
  comments: false,
  after: "Codex runs a new or changed hook only once you trust it: open /hooks in Codex and trust wat's.",
  prompts: false,
  allowRuns: false,
  input: bashToolUse,
  output: (a) => (a.decision === "deny" ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reasonOf(a) } }) : ""),
};

/**
 * GitHub Copilot CLI. Every *.json in ~/.copilot/hooks/ (or $COPILOT_HOME/hooks/) is read, so wat's
 * is a file of its own, wat-guard.json; the project's is .github/hooks/wat-guard.json.
 * https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-hooks-reference
 * https://docs.github.com/en/copilot/tutorials/copilot-cli-hooks
 *   - preToolUse (camelCase): { sessionId, cwd, toolName, toolArgs }; the shell tool is "bash",
 *     and toolArgs is a JSON string (an object is read too) with `command`.
 *   - matcher: a regex anchored as ^(?:bash)$ against toolName.
 *   - { permissionDecision: "allow" | "deny", permissionDecisionReason } (the reason is required for deny).
 *   - empty output is Copilot's default behaviour: its own permission flow. That is wat's "ask":
 *     Copilot's "ask" would turn into a denial in autopilot mode and in the cloud.
 *   - a crash or any non-zero exit denies (fail-closed); a timeout lets the call through its normal
 *     permission flow. The hook always exits 0.
 */
const copilot: AgentHook = {
  id: "copilot",
  name: "Copilot",
  mark: "guard hook copilot",
  layout: { kind: "list", event: "preToolUse" },
  handler: (command) => ({ type: "command", bash: command, matcher: "bash", timeoutSec: HOOK_TIMEOUT }),
  ownFile: true,
  comments: false,
  after: null,
  prompts: false,
  allowRuns: false,
  input(stdin) {
    const o = json(stdin);
    if (!o || o.toolName !== "bash") return null;
    const args = typeof o.toolArgs === "string" ? json(o.toolArgs) : isObject(o.toolArgs) ? o.toolArgs : null;
    const command = commandOf(args?.command);
    return command ? { command, cwd: absolute(o.cwd), session: sessionOf(o.sessionId) } : null;
  },
  output: (a) => (a.decision === "ask" ? "" : JSON.stringify({ permissionDecision: a.decision, permissionDecisionReason: reasonOf(a) })),
};

/**
 * Gemini CLI. ~/.gemini/settings.json (or $GEMINI_CLI_HOME/.gemini/), or the project's .gemini/settings.json.
 * https://geminicli.com/docs/hooks/reference/ and https://geminicli.com/docs/hooks/
 *   - BeforeTool, matcher "run_shell_command" (a regex, and an exact name if it weren't one);
 *     timeout in milliseconds. Input: hook_event_name, tool_name, tool_input { command, dir_path? }, cwd.
 *   - stdout must be only the final JSON: { decision: "allow" | "deny", reason }. "deny" blocks the
 *     tool and the reason goes to the agent. "allow" doesn't skip Gemini CLI's own confirmation.
 *   - no output and exit 0 is no decision: Gemini CLI's own policy and confirmation decide. That is
 *     wat's "ask" (Gemini's own "ask" decision isn't in the reference, so wat doesn't use it).
 *   - an empty stdout makes Gemini CLI read stderr instead, so the hook writes nothing there either.
 *   - settings.json may hold comments, which wat won't rewrite.
 */
const gemini: AgentHook = {
  id: "gemini",
  name: "Gemini CLI",
  mark: "guard hook gemini",
  layout: { kind: "groups", event: "BeforeTool", matcher: "run_shell_command" },
  handler: (command) => ({ name: "wat-guard", type: "command", command, timeout: HOOK_TIMEOUT * 1000, description: "Ask wat before a risky shell command" }),
  ownFile: false,
  comments: true,
  after: null,
  prompts: false,
  allowRuns: false,
  input(stdin) {
    const o = json(stdin);
    if (!o || o.hook_event_name !== "BeforeTool" || o.tool_name !== "run_shell_command" || !isObject(o.tool_input)) return null;
    const command = commandOf(o.tool_input.command);
    if (!command) return null;
    const cwd = absolute(o.cwd);
    const dir = typeof o.tool_input.dir_path === "string" && o.tool_input.dir_path.trim() ? o.tool_input.dir_path : null;
    return { command, cwd: dir ? (dir.startsWith("/") ? within("/", dir) : cwd && within(cwd, dir)) : cwd, session: sessionOf(o.session_id) };
  },
  output: (a) => (a.decision === "allow" ? JSON.stringify({ decision: "allow" }) : a.decision === "deny" ? JSON.stringify({ decision: "deny", reason: reasonOf(a) }) : ""),
};

/**
 * Cursor's agent. ~/.cursor/hooks.json, or the project's .cursor/hooks.json.
 * https://cursor.com/docs/hooks (now https://docs.grok.com/build/agents-window/hooks)
 *   - beforeShellExecution: input { hook_event_name, command, cwd, workspace_roots, conversation_id };
 *     output { permission: "allow" | "deny" | "ask", user_message, agent_message }. timeout in seconds.
 *   - malformed JSON or a response that doesn't match the schema blocks a permission hook; a crash
 *     or a timeout lets the command through (failClosed is off). What no output does isn't said,
 *     so wat never prints nothing: its "ask" is Cursor's "ask", which beforeShellExecution takes,
 *     and Cursor's own prompt asks, as Claude Code's does. (preToolUse ignores "ask"; wat doesn't
 *     use preToolUse.)
 *   - only input that says it is beforeShellExecution is read. (Cursor's terminal UI reads this file
 *     too, with a format of its own that isn't documented for it: wat stays out of that.)
 */
const cursor: AgentHook = {
  id: "cursor",
  name: "Cursor",
  mark: "guard hook cursor",
  layout: { kind: "list", event: "beforeShellExecution" },
  handler: (command) => ({ command, timeout: HOOK_TIMEOUT }),
  ownFile: false,
  comments: false,
  after: null,
  prompts: true,
  allowRuns: true,
  input(stdin) {
    const o = json(stdin);
    if (!o || o.hook_event_name !== "beforeShellExecution") return null;
    const command = commandOf(o.command);
    const roots = Array.isArray(o.workspace_roots) ? o.workspace_roots : [];
    return command ? { command, cwd: absolute(o.cwd) ?? absolute(roots[0]), session: sessionOf(o.conversation_id) } : null;
  },
  output: (a) =>
    a.decision === "allow"
      ? JSON.stringify({ permission: "allow" })
      : a.decision === "deny"
        ? JSON.stringify({ permission: "deny", user_message: a.safe ? `You chose the safe version in wat: ${a.safe}` : "You denied this in wat.", agent_message: reasonOf(a) })
        : JSON.stringify({ permission: "ask" }),
};

export const AGENT_HOOKS: Record<AgentId, AgentHook> = { claude, codex, copilot, gemini, cursor };

/**
 * Whether no answer from wat puts the agent's own permission prompt in front of the person, by the
 * name the panel is given ("an agent", for `wat guard --`, is asked by whatever ran it: yes).
 */
export const promptsWithoutAnswer = (name: string): boolean => !Object.values(AGENT_HOOKS).some((a) => a.name === name && !a.prompts);
/** Whether Allow once runs the command without the agent asking again, by the name the panel is given ("an agent": the caller decides, so yes). */
export const runsOnAllow = (name: string): boolean => !Object.values(AGENT_HOOKS).some((a) => a.name === name && !a.allowRuns);
