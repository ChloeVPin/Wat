/**
 * wat's guard in Claude Code's settings file: agent-hooks.ts with Claude Code's entry filled in.
 * What goes in is one more entry under hooks.PreToolUse, for the Bash tool only:
 *
 *   { "matcher": "Bash", "hooks": [{ "type": "command", "command": "<wat> guard hook claude", "timeout": 330 }] }
 *
 * It is an entry of its own (never merged into someone else's), so removing it removes exactly it.
 */
import { AGENT_HOOKS, hookEntry as entryFor, hookSnippet as snippetFor, hookState as stateOf, installHook as install, uninstallHook as uninstall, type HookPlan, type HookState } from "./agent-hooks.ts";

export { HOOK_TIMEOUT, type HookPlan } from "./agent-hooks.ts";
const claude = AGENT_HOOKS.claude;
export const HOOK_MARK = claude.mark;

export type HookEntry = { matcher: string; hooks: { type: "command"; command: string; timeout: number }[] };

/** The entry wat adds. `wat` is the command line that runs wat's CLI (already quoted for a shell). */
export const hookEntry = (wat: string): HookEntry => entryFor(claude, wat) as HookEntry;
/** What Settings and `wat guard install claude` show before anything is written. */
export const hookSnippet = (wat: string): string => snippetFor(claude, wat);
/** The settings with wat's hook in. Already there with this command: nothing changes. There with another (wat moved): its command is updated. */
export const installHook = (text: string | null, wat: string): HookPlan => install(claude, text, wat);
/** The settings without wat's hook: only its own entry goes, and the lists it leaves empty behind it. */
export const uninstallHook = (text: string | null): HookPlan => uninstall(claude, text);
/** Whether wat's hook is in these settings, and with which command. */
export const hookState = (text: string | null): HookState => stateOf(claude, text);
/** What Claude Code hands a PreToolUse hook on stdin: the command an agent wants to run, when it is the Bash tool's. */
export const hookInput = (stdin: string) => claude.input(stdin);
