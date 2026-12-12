/**
 * Putting wat's guard into Claude Code's settings file, and taking it out again. Pure: the file's
 * text in, the new text out, with exactly what is added shown first. Nothing else in the file is
 * touched: other hooks, other matchers and every other setting stay as they are.
 *
 * What goes in is one more entry under hooks.PreToolUse, for the Bash tool only:
 *
 *   { "matcher": "Bash", "hooks": [{ "type": "command", "command": "<wat> guard hook claude", "timeout": 330 }] }
 *
 * It is an entry of its own (never merged into someone else's), so removing it removes exactly it.
 */
export const HOOK_MARK = "guard hook claude";
/** Seconds Claude Code waits for the hook: longer than wat ever waits for an answer (prefs: at most 300 s). */
export const HOOK_TIMEOUT = 330;

export type HookEntry = { matcher: string; hooks: { type: "command"; command: string; timeout: number }[] };

/** The entry wat adds. `wat` is the command line that runs wat's CLI (already quoted for a shell). */
export const hookEntry = (wat: string): HookEntry => ({ matcher: "Bash", hooks: [{ type: "command", command: `${wat} ${HOOK_MARK}`, timeout: HOOK_TIMEOUT }] });
/** What Settings and `wat guard install claude` show before anything is written. */
export const hookSnippet = (wat: string): string => JSON.stringify({ hooks: { PreToolUse: [hookEntry(wat)] } }, null, 2);

export type HookPlan =
  | { ok: true; state: "added" | "updated" | "already" | "removed" | "absent"; text: string | null; changed: boolean }
  | { ok: false; problem: string };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isOurs = (h: unknown): boolean => isObject(h) && typeof h.command === "string" && h.command.trimEnd().endsWith(HOOK_MARK);

function parse(text: string | null): { ok: true; root: Record<string, unknown>; indent: string | number; newline: boolean } | { ok: false; problem: string } {
  if (text === null || text.trim() === "") return { ok: true, root: {}, indent: 2, newline: true };
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (e) {
    return { ok: false, problem: `it isn't valid JSON (${(e as Error).message.replace(/\s+/g, " ").slice(0, 120)}). wat won't rewrite a file it can't read: fix it by hand first.` };
  }
  if (!isObject(root)) return { ok: false, problem: "it isn't a JSON object, so wat doesn't know where its hook would go." };
  if (root.hooks !== undefined && !isObject(root.hooks)) return { ok: false, problem: '"hooks" in it isn\'t an object, so wat won\'t touch it.' };
  const pre = (root.hooks as Record<string, unknown> | undefined)?.PreToolUse;
  if (pre !== undefined && !Array.isArray(pre)) return { ok: false, problem: '"hooks.PreToolUse" in it isn\'t a list, so wat won\'t touch it.' };
  // written back the way it was: its own indentation, and a last newline if it had one
  const m = /^[{[]\r?\n([ \t]+)\S/.exec(text.trimStart());
  return { ok: true, root, indent: m ? m[1]! : 2, newline: /\n$/.test(text) };
}
const print = (root: unknown, indent: string | number, newline: boolean) => JSON.stringify(root, null, indent) + (newline ? "\n" : "");

/** The settings with wat's hook in. Already there with this command: nothing changes. There with another (wat moved): its command is updated. */
export function installHook(text: string | null, wat: string): HookPlan {
  const p = parse(text);
  if (!p.ok) return p;
  const want = hookEntry(wat);
  const hooks = (p.root.hooks ?? {}) as Record<string, unknown>;
  const pre = ((hooks.PreToolUse as unknown[] | undefined) ?? []).slice();
  let state: "added" | "updated" | "already" = "added";
  let found = false;
  for (let i = 0; i < pre.length; i++) {
    const group = pre[i];
    if (!isObject(group) || !Array.isArray(group.hooks) || !group.hooks.some(isOurs)) continue;
    if (found) continue;
    found = true;
    const same = group.hooks.every((h) => !isOurs(h) || ((h as { command: string }).command === want.hooks[0]!.command && (h as { timeout?: unknown }).timeout === HOOK_TIMEOUT));
    state = same && group.matcher === "Bash" ? "already" : "updated";
    if (state === "updated") pre[i] = { ...group, matcher: group.hooks.every(isOurs) ? "Bash" : group.matcher, hooks: group.hooks.map((h) => (isOurs(h) ? { ...(h as object), ...want.hooks[0] } : h)) };
  }
  if (!found) pre.push(want);
  if (state === "already") return { ok: true, state, text, changed: false };
  return { ok: true, state, text: print({ ...p.root, hooks: { ...hooks, PreToolUse: pre } }, p.indent, p.newline), changed: true };
}

/** The settings without wat's hook: only its own entry goes, and the lists it leaves empty behind it. */
export function uninstallHook(text: string | null): HookPlan {
  if (text === null) return { ok: true, state: "absent", text: null, changed: false };
  const p = parse(text);
  if (!p.ok) return p;
  const hooks = p.root.hooks as Record<string, unknown> | undefined;
  const pre = hooks?.PreToolUse as unknown[] | undefined;
  if (!pre?.some((g) => isObject(g) && Array.isArray(g.hooks) && g.hooks.some(isOurs))) return { ok: true, state: "absent", text, changed: false };
  const left: unknown[] = [];
  for (const g of pre) {
    if (!isObject(g) || !Array.isArray(g.hooks) || !g.hooks.some(isOurs)) {
      left.push(g);
      continue;
    }
    const rest = g.hooks.filter((h) => !isOurs(h));
    // (an entry that was only wat's goes whole; one that someone added their own hook to keeps theirs)
    if (rest.length) left.push({ ...g, hooks: rest });
  }
  const nextHooks: Record<string, unknown> = { ...hooks };
  if (left.length) nextHooks.PreToolUse = left;
  else delete nextHooks.PreToolUse;
  const root: Record<string, unknown> = { ...p.root };
  if (Object.keys(nextHooks).length) root.hooks = nextHooks;
  else delete root.hooks;
  return { ok: true, state: "removed", text: print(root, p.indent, p.newline), changed: true };
}

/** Whether wat's hook is in these settings, and with which command. */
export function hookState(text: string | null): { installed: boolean; command: string | null; problem: string | null } {
  const p = parse(text);
  if (!p.ok) return { installed: false, command: null, problem: p.problem };
  const pre = ((p.root.hooks as Record<string, unknown> | undefined)?.PreToolUse as unknown[] | undefined) ?? [];
  for (const g of pre) {
    const ours = isObject(g) && Array.isArray(g.hooks) ? g.hooks.find(isOurs) : undefined;
    if (ours) return { installed: true, command: (ours as { command: string }).command, problem: null };
  }
  return { installed: false, command: null, problem: null };
}

/** What Claude Code hands a PreToolUse hook on stdin: the command an agent wants to run, when it is the Bash tool's. */
export function hookInput(stdin: string): { command: string; cwd: string | null; session: string | null } | null {
  let o: unknown;
  try {
    o = JSON.parse(stdin);
  } catch {
    return null;
  }
  if (!isObject(o) || o.hook_event_name !== "PreToolUse" || o.tool_name !== "Bash" || !isObject(o.tool_input)) return null;
  const command = o.tool_input.command;
  if (typeof command !== "string" || !command.trim()) return null;
  return { command, cwd: typeof o.cwd === "string" && o.cwd.startsWith("/") ? o.cwd : null, session: typeof o.session_id === "string" ? o.session_id.slice(0, 80) : null };
}
