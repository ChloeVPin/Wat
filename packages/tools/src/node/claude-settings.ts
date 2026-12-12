/**
 * Claude Code's settings file on disk, for wat's guard hook (../claude-hook.ts does the merging).
 * A plan first (the file, exactly what is added, a token for what was read), then the write, which
 * happens only if the file is still what the plan was made from. Node's fs only: the CLI uses it too.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hookSnippet, hookState, installHook, uninstallHook, type HookPlan } from "../claude-hook.ts";

export type Scope = "user" | "project";
export type GuardPlan = {
  scope: Scope;
  file: string;
  /** from home */
  shown: string;
  exists: boolean;
  installed: boolean;
  /** installed, but with another command than this wat's (the app moved) */
  stale: boolean;
  /** the JSON that install adds, as shown before the click */
  snippet: string;
  /** why wat won't touch the file (malformed), or why there is no command to install */
  problem: string | null;
  token: string;
};
export type GuardResult = { ok: true; did: string; plan: GuardPlan } | { ok: false; message: string; plan: GuardPlan };

/** `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`), or the project's `.claude/settings.json`. */
export function settingsFile(scope: Scope, o: { home?: string; env?: Record<string, string | undefined>; project?: string | null } = {}): string | null {
  if (scope === "project") return o.project && path.isAbsolute(o.project) ? path.join(o.project, ".claude", "settings.json") : null;
  const dir = o.env?.CLAUDE_CONFIG_DIR && path.isAbsolute(o.env.CLAUDE_CONFIG_DIR) ? o.env.CLAUDE_CONFIG_DIR : path.join(o.home ?? os.homedir(), ".claude");
  return path.join(dir, "settings.json");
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
const tokenOf = (file: string, text: string | null, wat: string | null) => crypto.createHash("sha256").update(JSON.stringify([file, text, wat])).digest("hex").slice(0, 24);
const tilde = (p: string, home: string) => (p === home || p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);

/** What is there now, and what installing would add. `wat`: the command that runs this wat's CLI, quoted; null when there is none. */
export function guardPlan(file: string, scope: Scope, wat: string | null, home = os.homedir()): GuardPlan {
  let text: string | null = null;
  let problem: string | null = null;
  try {
    text = read(file);
  } catch (e) {
    problem = `wat can't read ${tilde(file, home)} (${(e as Error).message}).`;
  }
  const state = hookState(text);
  if (!problem && state.problem) problem = `${tilde(file, home)}: ${state.problem}`;
  return {
    scope, file, shown: tilde(file, home), exists: text !== null,
    installed: state.installed,
    stale: state.installed && !!wat && state.command !== `${wat} guard hook claude`,
    snippet: wat ? hookSnippet(wat) : "",
    problem,
    token: tokenOf(file, text, wat),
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

function change(file: string, scope: Scope, wat: string | null, token: unknown, home: string, make: (text: string | null) => HookPlan, did: (p: Extract<HookPlan, { ok: true }>) => string): GuardResult {
  const now = guardPlan(file, scope, wat, home);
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
  } catch (e) {
    return { ok: false, message: `Couldn't write ${now.shown}: ${(e as Error).message}`, plan: guardPlan(file, scope, wat, home) };
  }
  return { ok: true, did: did(p), plan: guardPlan(file, scope, wat, home) };
}

export function installGuard(file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult {
  if (!wat) return { ok: false, message: "wat's own command isn't installed yet, so there is nothing for the hook to run.", plan: guardPlan(file, scope, wat, home) };
  return change(file, scope, wat, token, home, (t) => installHook(t, wat), (p) => (p.state === "already" ? "It was already there." : p.state === "updated" ? "Updated the hook's command." : "Added the hook."));
}
export function uninstallGuard(file: string, scope: Scope, wat: string | null, token: unknown, home = os.homedir()): GuardResult {
  return change(file, scope, wat, token, home, (t) => uninstallHook(t), (p) => (p.state === "absent" ? "It wasn't there." : "Removed the hook."));
}

/** A path as one word for a shell. */
export const shellQuote = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
