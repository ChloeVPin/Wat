/**
 * Claude Code's settings file on disk, for wat's guard hook: agent-settings.ts for Claude Code.
 * A plan first (the file, exactly what is added, a token for what was read), then the write, which
 * happens only if the file is still what the plan was made from.
 */
import os from "node:os";
import { guardPlan as planFor, hookFile, installGuard as install, uninstallGuard as uninstall, type GuardPlan, type GuardResult, type Scope } from "./agent-settings.ts";

export { shellQuote, type GuardPlan, type GuardResult, type Scope } from "./agent-settings.ts";

/** `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`), or the project's `.claude/settings.json`. */
export const settingsFile = (scope: Scope, o: { home?: string; env?: Record<string, string | undefined>; project?: string | null } = {}): string | null => hookFile("claude", scope, o);
/** What is there now, and what installing would add. `wat`: the command that runs this wat's CLI, quoted; null when there is none. */
export const guardPlan = (file: string, scope: Scope, wat: string | null, home = os.homedir()): GuardPlan => planFor("claude", file, scope, wat, home);
export const installGuard = (file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult => install("claude", file, scope, wat, token, home);
export const uninstallGuard = (file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult => uninstall("claude", file, scope, wat, token, home);
