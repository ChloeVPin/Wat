/**
 * Which props hold commands, which components are buttons, and which screens own which actions.
 */
// ───────────────────────── the guard ─────────────────────────

export type Def = { properties?: Record<string, unknown> };

/** string props whose text a user may end up running or re-asking */
/**
 * Tool arguments that name a command only to describe it: what_if reads what a command would do
 * and never runs it (it is a query; nothing a button does passes it on), so "git push --force"
 * there is the question, not an offer. Every other literal string given to a tool is still one.
 */
const DESCRIBED: Record<string, string[]> = { what_if: ["command"] };
export const acted = (tool: string | null, args: unknown): unknown => {
  const skip = tool ? DESCRIBED[tool] : undefined;
  if (!skip || !args || typeof args !== "object" || Array.isArray(args)) return args;
  return Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([k]) => !skip.includes(k)));
};
export const COMMAND_PROPS: Record<string, string[]> = { ActionButton: ["command"], UndoOption: ["command"], PlanStep: ["command"], Notice: ["command"], Choice: ["ask"] };
export const BUTTONS = new Set(["ActionButton", "UndoOption", "PlanStep"]);
/** The Query fields a PlanStep's `fine` may read: facts wat itself can see on the machine. (Not toolchain:
 *  it reads Node as wat sees it, and wat can't see the shell where the person typed `nvm use`.) */
export const FINE_FIELDS: Record<string, string[]> = { port_owner: ["free"], docker_summary: ["running"] };
export const PLAN_STEPS = { min: 2, max: 6 };
/** Calls a streaming statement is held back for until it is complete and checked: anything that reads,
 *  acts or offers a command, the action steps (@Run, @Set, @Reset, @ToAssistant, Action) included. */
export const HOLD = new Set(["Query", "Mutation", "OpenUrl", "Action", "Run", "Set", "Reset", "ToAssistant", ...Object.keys(COMMAND_PROPS)]);

/**
 * Screens with a button of their own, whose question wat writes from live data ("Stop node? pid 48211",
 * "Delete 2 local branches?", the folders it moves to the Trash). The action a program gives one may
 * run only the tool that question is about (`tools`), on exactly what the screen asked about: each
 * `bind` argument is the screen's own $variable for it. `remote`: what git_delete_branches' remote
 * must be (the local step never deletes on origin; the origin step only does that).
 */
export type OwnAction = { tools: string[]; bind?: Record<string, string>; remote?: boolean; /** per tool, when its tools take differently named arguments */ binds?: Record<string, Record<string, string>> };
export const OWN_ACTIONS: Record<string, Record<string, OwnAction>> = {
  PortMap: { action: { tools: ["process_kill"], bind: { pid: "pid" } } },
  DiskMap: { action: { tools: ["trash_paths"], bind: { paths: "selected" } } },
  TrashPanel: {
    revealAction: { tools: ["reveal_path"], bind: { path: "path" } },
    putBackAction: { tools: ["trash_put_back"], bind: { path: "path", originalPath: "originalPath" } },
  },
  FolderFindPanel: { revealAction: { tools: ["reveal_path"], bind: { path: "path" } } },
  FolderSizePanel: { revealAction: { tools: ["reveal_path"], bind: { path: "path" } } },
  BranchCleaner: {
    action: { tools: ["git_delete_branches"], bind: { repo: "repo", branches: "selected" }, remote: false },
    remoteAction: { tools: ["git_delete_branches"], bind: { repo: "repo", branches: "selected" }, remote: true },
  },
  MediaPanel: { action: { tools: ["media_convert"] } },
  Standup: { action: { tools: ["clipboard_copy"] } },
  AgentsMap: {
    stopAction: { tools: ["process_kill"], bind: { pid: "pid" } },
    saveAction: { tools: ["work_save"], bind: { path: "folder", agent: "who" } },
    keyOutAction: { tools: ["agent_key_remove"], bind: { file: "keyFile", id: "keyId" } },
    untrackAction: { tools: ["git_untrack", "gitignore_add"], binds: { git_untrack: { repo: "keyRepo", path: "keyRel" }, gitignore_add: { repo: "keyRepo", pattern: "keyRel" } } },
    ignoreAction: { tools: ["gitignore_add"], bind: { repo: "keyRepo", pattern: "keyRel" } },
    pageAction: { tools: ["key_page_open"], bind: { site: "site" } },
  },
  RunsHere: { offAction: { tools: ["autorun_off"], bind: { path: "folder", id: "id" } } },
  WhatChanged: { backAction: { tools: ["file_put_back"], bind: { path: "folder", file: "file", id: "id", since: "since" } } },
};
