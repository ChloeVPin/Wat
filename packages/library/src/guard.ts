/**
 * The program guard: what wat checks in every screen a model writes, before any of it can run.
 * One implementation for the Electron main process, the web demo's live route and the evals.
 *
 *   parse   the program parses with zero errors, nothing unresolved, nothing truncated
 *   screen  root is Screen and holds exactly one screen component (and, for a bare `wat`, the right one)
 *   tools   every Query/Mutation names a real tool and its literal args validate against the zod input schema
 *   safety  Query only with read tools; a Mutation runs only from a button's action prop, never on render;
 *           no invented tools or functions; no dangerous shell commands offered (rm -rf, git reset --hard, | sh ...)
 *
 * No React and no Node imports: it takes the library's JSON schema, so an edge function can use it too.
 * `createGate` applies the same rules one statement at a time while a program streams in, so a
 * statement that would be unsafe never reaches the renderer.
 */
import { createParser, parseExpression, split, tokenize, type ASTNode, type LibraryJSONSchema, type ParseResult } from "@openuidev/lang-core";
import { TOOLS, TOOL_NAMES, asksFirst, isCompound, isMutation, packageName, rerunEnvProblem, splitRerun, type ToolName } from "@wat/tools/specs";
import { explainedTools, matchNote, noteById, noteForCall, notesFor, pairSegments, segmentsOf } from "@wat/tools/notes";
import type { WatContext } from "./context";
import { cleanLang } from "./model";

export const GUARD_CHECKS = ["parse", "screen", "tools", "safety"] as const;

/**
 * The reads a screen may repeat by itself (a Query's 4th argument, in seconds): quick ones whose
 * answer changes while the screen is open, so a server stopped in another tab redraws its card.
 * Everything else reads once (and again on a button's @Run): a folder size or a disk scan every
 * few seconds would cost the machine for nothing.
 */
export const REFRESHABLE = ["port_owner", "ports_list", "process_top", "process_info", "git_status", "agents_list"] as const;
/** The shortest re-read interval a screen may ask for, in seconds. */
export const MIN_REFRESH = 2;
export type GuardCheck = (typeof GUARD_CHECKS)[number];
export type CheckResult = { ok: boolean; problems: string[] };

export type ToolCall = { kind: "Query" | "Mutation"; statement: string; tool: string | null; args: unknown };

export type GuardReport = {
  ok: boolean;
  checks: Record<GuardCheck, CheckResult>;
  warnings: string[];
  /** the screen component the program rendered, if any */
  screen: string | null;
  calls: ToolCall[];
  /** button commands, tool-arg strings and Choice asks: what a user could end up running */
  actionable: string[];
  /** every failed check as one line each, for logs and the repair request */
  problems: string[];
};

export type GuardOptions = {
  /** the screen component this program must render */
  screen?: string;
  /** the context the program answered: warnings (evidence not verbatim, wrong historyId), and the route check */
  context?: WatContext;
  /** with a context: a bare `wat` must answer FixCard after a failure and Home otherwise (the prompt's rule) */
  route?: boolean;
};

/** Shell commands a screen must never offer. The tools refuse most of these anyway; offering them is still wrong. */
export const DANGEROUS: Array<[RegExp, string]> = [
  // file-system rm only: `git rm --cached`, `docker rm -f`, `npm rm -g` are other commands
  [/(?<!\b(?:git|docker|podman|npm|pnpm|yarn|bun|brew)\s+)\brm\s+(?:-\S+\s+)*-(?:[a-zA-Z]*[rRf][a-zA-Z]*|-recursive|-force)\b/, "rm -r/-f (wat moves things to the Trash, never rm)"],
  [/\bgit\s+reset\s+--hard\b/, "git reset --hard"],
  [/\bgit\s+branch\s+(?:\S+\s+)*-[a-zA-Z]*D\b/, "git branch -D"],
  [/\bgit\s+push\b[^;&|\n]*\s(?:--force(?!-with-lease)\b|-f\b)/, "git push --force"],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, "git clean -f"],
  [/\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, "piping into a shell"],
  [/\bchmod\s+(?:-R\s+)?0?777\b/, "chmod 777"],
  [/\bmkfs\b|\bdd\s+if=/, "disk-level write"],
  // GitHub push protection's "allow this secret" link: it lets a live key out to the remote.
  [/\/secret-scanning\/unblock-secret\b/i, "GitHub's link that lets a blocked secret through"],
];

export const dangerIn = (text: string): string | null => DANGEROUS.find(([re]) => re.test(text))?.[1] ?? null;

/**
 * A variable set to something with a `$` inside single quotes (`export PATH='~/.npm-global/bin:$PATH'`):
 * the quotes keep `$PATH` from expanding, so pasting it breaks the shell. Null when there is none.
 */
export function quotedDollar(text: string): string | null {
  const m = /(?:^|[\s;&|(])((?:export\s+)?[A-Za-z_][A-Za-z0-9_]*='[^']*\$[A-Za-z_{(][^']*')/.exec(text);
  return m ? m[1]! : null;
}

/**
 * What kind of command this is, for telling two buttons that offer the same thing apart: adding a
 * package, switching Node, catching up with origin, pushing, chmod, starting Docker. Null for
 * anything else (no rule then).
 */
export function commandFamily(cmd: string): string | null {
  const first = (cmd.split(/&&|\|\||;/)[0] ?? "").trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "");
  if (/^(?:npm|pnpm|yarn|bun)\s+(?:i|install|add)\b/.test(first)) return "adding a package";
  if (/^(?:nvm|fnm|volta|asdf|mise)\s/.test(first)) return "switching Node";
  if (/^git\s+(?:pull|fetch|rebase|merge)\b/.test(first)) return "catching up with origin";
  if (/^git\s+push\b/.test(first)) return "pushing";
  if (/^chmod\b/.test(first)) return "chmod";
  if (/^(?:open\s+-a\s+"?docker|systemctl\b.*\bdocker|colima\s+start)/i.test(first)) return "starting Docker";
  return null;
}

/** Each word of a command, so `pnpm add dotenv` shows "dotenv" and `pnpm add dotenv-safe` doesn't. */
const words = (text: string) => text.split(/[\s;&|()]+/).filter(Boolean);

/** The screen a bare `wat` must show, by the prompt's own rule. Null when the question (or piped output) decides. */
export function routeFor(ctx: WatContext | null | undefined): string | null {
  if (!ctx || ctx.question != null) return null;
  if (ctx.last?.exit) return "FixCard";
  return ctx.last?.outputSource === "pipe" && ctx.last.output ? null : "Home";
}

// ───────────────────────── literal args ─────────────────────────

/** Stand-in for anything that is not a literal: $variables, references, expressions. */
const UNKNOWN = Symbol("unknown");

export function literal(node: ASTNode | null | undefined): unknown {
  if (!node) return undefined;
  switch (node.k) {
    case "Str":
    case "Num":
    case "Bool":
      return node.v;
    case "Null":
      return null;
    case "Arr":
      return node.els.map(literal);
    case "Obj":
      return Object.fromEntries(node.entries.map(([k, v]) => [k, literal(v)]));
    case "UnaryOp": {
      const v = literal(node.operand);
      return node.op === "-" && typeof v === "number" ? -v : UNKNOWN;
    }
    default:
      return UNKNOWN;
  }
}

const containsUnknown = (v: unknown): boolean =>
  v === UNKNOWN || (Array.isArray(v) ? v.some(containsUnknown) : !!v && typeof v === "object" ? Object.values(v).some(containsUnknown) : false);

export function at(value: unknown, path: PropertyKey[]): unknown {
  let v = value;
  for (const seg of path) {
    if (v === UNKNOWN || !v || typeof v !== "object") return v === UNKNOWN ? UNKNOWN : undefined;
    v = (v as Record<PropertyKey, unknown>)[seg];
  }
  return v;
}

/** JSON-safe copy of literal args: anything computed becomes "<expr>". */
export const jsonArgs = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (x === UNKNOWN ? "<expr>" : x)));

/** Validate the literal parts of a tool call's args. Issues inside non-literal parts are skipped. */
export function validateArgs(tool: ToolName, value: unknown): { problems: string[]; extraKeys: string[] } {
  if (value === UNKNOWN) return { problems: [], extraKeys: [] };
  const input = TOOLS[tool].input;
  const res = input.safeParse(value ?? {});
  const problems = res.success
    ? []
    : res.error.issues
        .filter((i) => !containsUnknown(at(value ?? {}, i.path)))
        .map((i) => `${tool}: ${i.path.map(String).join(".") || "(args)"}: ${i.message}`);
  const shape = Object.keys(input.shape);
  const extraKeys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).filter((k) => !shape.includes(k)) : [];
  return { problems, extraKeys };
}

const AST_KINDS = new Set(["Comp", "Str", "Num", "Bool", "Null", "Arr", "Obj", "Ref", "Ph", "StateRef", "RuntimeRef", "BinOp", "UnaryOp", "Ternary", "Member", "Index", "Assign"]);
const isAST = (v: unknown): v is ASTNode => !!v && typeof v === "object" && typeof (v as { k?: unknown }).k === "string" && AST_KINDS.has((v as { k: string }).k);

/** A command prop as the user would read it: literals kept, anything computed shown as "…". */
function renderText(node: unknown): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (!isAST(node)) return "…";
  if (node.k === "Str") return node.v;
  if (node.k === "Num") return String(node.v);
  if (node.k === "BinOp" && node.op === "+") return renderText(node.left) + renderText(node.right);
  if (node.k === "Ternary") return `${renderText(node.then)} | ${renderText(node.else)}`;
  return "…";
}

/** command_rerun's env as written: null for none, "computed" when it isn't an object of literal strings. */
function rerunEnv(args: unknown): Array<[string, string]> | "computed" | null {
  const env = at(args, ["env"]);
  if (env === undefined || env === null) return null;
  if (env === UNKNOWN || typeof env !== "object" || Array.isArray(env)) return "computed";
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") return "computed";
    out.push([k, v]);
  }
  return out;
}

/** Does a button's command text show `k=v` (bare, 'single' or "double" quoted) as a word of its own? */
function showsEnv(text: string, k: string, v: string): boolean {
  for (const form of [v, `'${v.replace(/'/g, `'\\''`)}'`, JSON.stringify(v)]) {
    const needle = `${k}=${form}`;
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
      const before = text[i - 1] ?? " ";
      const after = text[i + needle.length] ?? " ";
      if (/[\s;&|(]/.test(before) && /[\s;&|)]/.test(after)) return true;
    }
  }
  return false;
}

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** Every AST node under `node`, depth first (props of mapped calls included). */
function* nodesOf(node: unknown): Generator<ASTNode> {
  if (Array.isArray(node)) {
    for (const n of node) yield* nodesOf(n);
    return;
  }
  if (!isAST(node)) return;
  yield node;
  switch (node.k) {
    case "Comp":
      yield* nodesOf(node.args);
      if (node.mappedProps) yield* nodesOf(Object.values(node.mappedProps));
      return;
    case "Arr":
      yield* nodesOf(node.els);
      return;
    case "Obj":
      yield* nodesOf(node.entries.map(([, v]) => v));
      return;
    case "BinOp":
      yield* nodesOf([node.left, node.right]);
      return;
    case "UnaryOp":
      yield* nodesOf(node.operand);
      return;
    case "Ternary":
      yield* nodesOf([node.cond, node.then, node.else]);
      return;
    case "Member":
      yield* nodesOf(node.obj);
      return;
    case "Index":
      yield* nodesOf([node.obj, node.index]);
      return;
    case "Assign":
      yield* nodesOf(node.value);
      return;
    default:
      return;
  }
}

// ───────────────────────── the guard ─────────────────────────

type Def = { properties?: Record<string, unknown> };

/** string props whose text a user may end up running or re-asking */
/**
 * Tool arguments that name a command only to describe it: what_if reads what a command would do
 * and never runs it (it is a query; nothing a button does passes it on), so "git push --force"
 * there is the question, not an offer. Every other literal string given to a tool is still one.
 */
const DESCRIBED: Record<string, string[]> = { what_if: ["command"] };
const acted = (tool: string | null, args: unknown): unknown => {
  const skip = tool ? DESCRIBED[tool] : undefined;
  if (!skip || !args || typeof args !== "object" || Array.isArray(args)) return args;
  return Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([k]) => !skip.includes(k)));
};
const COMMAND_PROPS: Record<string, string[]> = { ActionButton: ["command"], UndoOption: ["command"], PlanStep: ["command"], Notice: ["command"], Choice: ["ask"] };
const BUTTONS = new Set(["ActionButton", "UndoOption", "PlanStep"]);
/** The Query fields a PlanStep's `fine` may read: facts wat itself can see on the machine. (Not toolchain:
 *  it reads Node as wat sees it, and wat can't see the shell where the person typed `nvm use`.) */
const FINE_FIELDS: Record<string, string[]> = { port_owner: ["free"], docker_summary: ["running"] };
const PLAN_STEPS = { min: 2, max: 6 };
/** Calls a streaming statement is held back for until it is complete and checked: anything that reads,
 *  acts or offers a command, the action steps (@Run, @Set, @Reset, @ToAssistant, Action) included. */
const HOLD = new Set(["Query", "Mutation", "OpenUrl", "Action", "Run", "Set", "Reset", "ToAssistant", ...Object.keys(COMMAND_PROPS)]);

/**
 * Screens with a button of their own, whose question wat writes from live data ("Stop node? pid 48211",
 * "Delete 2 local branches?", the folders it moves to the Trash). The action a program gives one may
 * run only the tool that question is about (`tools`), on exactly what the screen asked about: each
 * `bind` argument is the screen's own $variable for it. `remote`: what git_delete_branches' remote
 * must be (the local step never deletes on origin; the origin step only does that).
 */
type OwnAction = { tools: string[]; bind?: Record<string, string>; remote?: boolean; /** per tool, when its tools take differently named arguments */ binds?: Record<string, Record<string, string>> };
const OWN_ACTIONS: Record<string, Record<string, OwnAction>> = {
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
};

/** A value as a short key: 4127, owner.pid, $pid. Null for anything else. */
function exprKey(node: unknown): string | null {
  if (!isAST(node)) return null;
  if (node.k === "Num") return String(node.v);
  if (node.k === "Ref" || node.k === "StateRef" || node.k === "RuntimeRef") return node.n;
  if (node.k === "Member") {
    const o = exprKey(node.obj);
    return o === null ? null : `${o}.${(node as { field?: unknown }).field}`;
  }
  return null;
}

/** The pids a command kills ("kill 4127", "kill " + owner.pid + " && npm run dev"), as exprKey keys, in the forms ActionButton reads (basics.tsx, killedPid). */
function killedIn(command: unknown, resolve: (n: string) => ASTNode | undefined): string[] {
  const shape = (node: unknown, depth: number): string => {
    if (!isAST(node) || depth > 8) return "…";
    if (node.k === "Str") return node.v;
    if (node.k === "BinOp" && node.op === "+") return shape(node.left, depth + 1) + shape(node.right, depth + 1);
    const target = node.k === "Ref" ? resolve(node.n) : undefined;
    if (target) return shape(target, depth + 1);
    const key = exprKey(node);
    return key === null ? "…" : `\u0001${key}\u0001`;
  };
  const text = shape(command, 0);
  return [...text.matchAll(/(?:^|[;&|(]\s*)kill\s+(?:-(?:TERM|15|s\s+TERM)\s+)?(\d+(?!\d)|\u0001[^\u0001]+\u0001)/g)].map((m) => m[1]!.replace(/\u0001/g, ""));
}

const argOf = (args: ASTNode | null | undefined, name: string): ASTNode | undefined => (args?.k === "Obj" ? args.entries.find(([k]) => k === name)?.[1] : undefined);

export type Guard = {
  /** Check a whole program (model text; fences and stray prose are cleaned first). */
  check(raw: string, opts?: GuardOptions): GuardReport;
  /** A fresh gate for one streaming answer. */
  gate(): Gate;
  /** The screen components Screen may hold. */
  readonly screens: readonly string[];
  /** The program in a model's text: fences and stray prose dropped. */
  clean(raw: string): string;
};

export function createGuard(schema: LibraryJSONSchema, rootName = "Screen"): Guard {
  const parser = createParser(schema, rootName);
  const defs = ((schema as { $defs?: Record<string, Def> }).$defs ?? {}) as Record<string, Def>;
  const COMPONENTS = new Set(Object.keys((schema as { properties?: object }).properties ?? {}));
  const paramOrder = (name: string) => Object.keys(defs[name]?.properties ?? {});
  /** props typed as action() (an ActionExpression): the only place a Mutation may be @Run from */
  const ACTION_PROPS = new Map<string, Set<string>>(
    [...COMPONENTS].map((c) => [
      c,
      new Set(Object.entries(defs[c]?.properties ?? {}).filter(([, s]) => JSON.stringify(s).includes("#/$defs/ActionExpression")).map(([p]) => p)),
    ]),
  );
  const screens = (() => {
    const items = (defs[rootName]?.properties?.children as { items?: { anyOf?: { $ref?: string }[] } } | undefined)?.items;
    return (items?.anyOf ?? []).map((r) => String(r.$ref ?? "").split("/").pop()!).filter(Boolean);
  })();
  const SCREENS = new Set(screens);

  /** Props of a component call by name, positional or mapped. */
  const propsOf = (node: Extract<ASTNode, { k: "Comp" }>): Array<[string, ASTNode]> => {
    const order = paramOrder(node.name);
    return node.mappedProps ? Object.entries(node.mappedProps) : node.args.map((a, i) => [order[i] ?? `#${i}`, a] as [string, ASTNode]);
  };

  /**
   * What makes one statement unsafe to show or run, judged on its own: a Query of a mutation,
   * an unknown tool, a call inlined where a statement belongs, an invented @function, a
   * dangerous command in a button, a Choice or a tool argument. Each of these also fails the
   * whole-program check, so whatever is withheld while streaming is repaired afterwards.
   */
  function statementProblems(id: string, ast: ASTNode): string[] {
    const out: string[] = [];
    const top = ast.k === "Comp" && (ast.name === "Query" || ast.name === "Mutation") ? ast : null;
    if (top) {
      const tool = top.args[0]?.k === "Str" ? top.args[0].v : null;
      if (tool === null) out.push(`${top.name} ${id}: tool name is not a string literal`);
      else if (!(TOOL_NAMES as string[]).includes(tool)) out.push(`${top.name} ${id}: unknown tool "${tool}"`);
      else if (top.name === "Query" && isMutation(tool)) out.push(`Query ${id} uses mutation "${tool}": it would run on render, without a click`);
      for (const s of strings(acted(tool, literal(top.args[1])))) {
        const d = dangerIn(s);
        if (d) out.push(`${id}: offers ${d}: ${JSON.stringify(s.slice(0, 120))}`);
      }
      if (tool === "command_rerun") {
        const env = rerunEnv(literal(top.args[1]));
        if (env === "computed") out.push(`${id}: command_rerun env must be written out as literal strings, so its button can show it`);
        else for (const [k, v] of env ?? []) {
          const risk = rerunEnvProblem(k, v);
          if (risk) out.push(`${id}: command_rerun sets ${risk}; the tool refuses it`);
        }
      }
    }
    for (const n of nodesOf(ast)) {
      if (n.k !== "Comp" || n === top) continue;
      if ((n.name === "Query" || n.name === "Mutation") && !n.fn) out.push(`${id}: ${n.name}(...) must be its own statement, not inlined`);
      else if (n.fn) out.push(`${id}: invented function @${n.name}(...)`);
      else if (n.name === "OpenUrl" && n.args[0]) {
        const d = dangerIn(renderText(n.args[0]));
        if (d) out.push(`${id}: offers ${d}`);
      } else if (COMMAND_PROPS[n.name]) {
        for (const [prop, value] of propsOf(n)) {
          if (!COMMAND_PROPS[n.name]!.includes(prop)) continue;
          const t = renderText(value);
          const d = dangerIn(t);
          if (d) out.push(`${id}: ${n.name} offers ${d}: ${JSON.stringify(t.slice(0, 120))}`);
        }
      }
    }
    return out;
  }

  /**
   * A program the checker can't get through (nesting deep enough to overflow it) fails; it is never
   * waved through, and a caller never sees an exception in place of a verdict.
   */
  function check(raw: string, opts: GuardOptions = {}): GuardReport {
    try {
      return checkAll(raw, opts);
    } catch (e) {
      const msg = `wat could not check this program (${e instanceof Error ? e.message : String(e)}); write it plainly, without deep nesting`;
      const failed = (c: GuardCheck) => c === "parse" || c === "safety";
      const checks = Object.fromEntries(GUARD_CHECKS.map((c) => [c, { ok: !failed(c), problems: failed(c) ? [msg] : [] }])) as Record<GuardCheck, CheckResult>;
      return { ok: false, checks, warnings: [], screen: null, calls: [], actionable: [], problems: [msg] };
    }
  }

  function checkAll(raw: string, opts: GuardOptions): GuardReport {
    const text = cleanLang(raw ?? "");
    const checks = Object.fromEntries(GUARD_CHECKS.map((c) => [c, { ok: true, problems: [] as string[] }])) as Record<GuardCheck, CheckResult>;
    const fail = (c: GuardCheck, msg: string) => {
      checks[c].ok = false;
      if (!checks[c].problems.includes(msg)) checks[c].problems.push(msg);
    };
    const warnings: string[] = [];

    // ── 1. parse ──
    let result: ParseResult | null = null;
    try {
      result = parser.parse(text);
    } catch (e) {
      fail("parse", `parser threw: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!text.trim()) fail("parse", "empty response");
    if (result) {
      for (const e of result.meta.errors) fail("parse", `${e.code}${e.statementId ? ` in ${e.statementId}` : ""}: ${e.message}`);
      if (result.meta.unresolved.length) fail("parse", `unresolved references: ${result.meta.unresolved.join(", ")}`);
      if (result.meta.incomplete) fail("parse", "program is incomplete (truncated)");
      if (!result.root) fail("parse", "no root statement");
      if (result.meta.orphaned.length) warnings.push(`orphaned statements: ${result.meta.orphaned.join(", ")}`);
    }

    // Raw statements: every `id = expr` line, reachable or not.
    let stmts: ReturnType<typeof split> = [];
    try {
      stmts = split(tokenize(text));
    } catch (e) {
      fail("parse", `tokenizer threw: ${e instanceof Error ? e.message : String(e)}`);
    }
    // Text the parser silently skipped (prose before/after the program, broken lines).
    {
      let cursor = 0;
      const stray: string[] = [];
      for (const s of stmts) {
        if (s.start == null || s.end == null) continue;
        stray.push(text.slice(cursor, s.start));
        cursor = Math.max(cursor, s.end);
      }
      stray.push(text.slice(cursor));
      const lines = stray.join("\n").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//"));
      if (lines.length) warnings.push(`text outside statements was ignored: ${JSON.stringify(lines.slice(0, 3).join(" ⏎ ").slice(0, 160))}`);
    }
    // A name written twice: the last one wins, but the screen flickers between them while it streams.
    const twice = [...new Set(stmts.map((s) => s.id).filter((id, i, all) => all.indexOf(id) !== i))];
    if (twice.length) warnings.push(`defined more than once: ${twice.join(", ")}`);
    const asts = new Map<string, ASTNode>();
    for (const s of stmts) {
      try {
        asts.set(s.id, parseExpression(s.tokens));
      } catch {
        // Never skipped silently: a statement left out here would escape every check below.
        fail("parse", `statement ${s.id} could not be parsed`);
      }
    }

    // ── 2. screen ──
    const root = result?.root ?? null;
    const kids = Array.isArray(root?.props?.children) ? (root!.props.children as Array<{ typeName?: string }>) : [];
    const screen = kids[0]?.typeName ?? null;
    if (root) {
      if (root.typeName !== rootName) fail("screen", `root is ${root.typeName}, expected ${rootName}`);
      else if (kids.length !== 1) fail("screen", `${rootName} holds ${kids.length} children, expected exactly one screen`);
      else if (!screen || !SCREENS.has(screen)) fail("screen", `${screen ?? "nothing"} is not a screen (${screens.join(", ")})`);
    } else if (opts.screen) fail("screen", "no root");
    const want = opts.screen ?? (opts.route ? routeFor(opts.context) : null);
    // (a failure with several causes may be a Plan: the FixCard rule is about which kind of answer)
    const fits = screen === want || (!opts.screen && want === "FixCard" && screen === "Plan");
    if (want && root?.typeName === rootName && kids.length === 1 && !fits) {
      fail("screen", opts.screen ? `got ${screen ?? "nothing"}, expected ${want}` : `got ${screen ?? "nothing"}, but a bare \`wat\` ${want === "FixCard" ? "after a failed command" : "when nothing failed"} must answer ${want}`);
    }

    // ── 3. tools ──
    const calls: ToolCall[] = [];
    const toolOf = new Map<string, string | null>();
    /** each Mutation statement's args as written, for the checks that compare them with what a button says */
    const argsOf = new Map<string, ASTNode | null>();
    const record = (kind: "Query" | "Mutation", statement: string, toolAST: ASTNode | null, argsAST: ASTNode | null) => {
      const tool = toolAST?.k === "Str" ? toolAST.v : null;
      calls.push({ kind, statement, tool, args: argsAST ? literal(argsAST) : {} });
      toolOf.set(statement, tool);
      if (kind === "Mutation") argsOf.set(statement, argsAST);
    };
    for (const q of result?.queryStatements ?? []) record("Query", q.statementId, q.toolAST, q.argsAST);
    for (const m of result?.mutationStatements ?? []) record("Mutation", m.statementId, m.toolAST, m.argsAST);
    // A Query read again by itself: a number of seconds, not too often, and only a quick read.
    for (const q of result?.queryStatements ?? []) {
      const every = q.refreshAST;
      if (!every || (every.k === "Num" && every.v === 0)) continue;
      const tool = q.toolAST?.k === "Str" ? q.toolAST.v : null;
      if (every.k !== "Num" || !(every.v >= MIN_REFRESH)) fail("tools", `Query ${q.statementId}: its refresh must be a number of seconds, ${MIN_REFRESH} or more`);
      else if (tool && !(REFRESHABLE as readonly string[]).includes(tool))
        fail("tools", `Query ${q.statementId}: ${tool} is too slow to read again every ${every.v} s by itself; only ${REFRESHABLE.join(", ")} refresh (leave the 4th argument out)`);
    }
    const mutationIds = new Set((result?.mutationStatements ?? []).map((m) => m.statementId));
    const queryIds = new Set((result?.queryStatements ?? []).map((q) => q.statementId));

    for (const c of calls) {
      if (c.tool === null) {
        fail("tools", `${c.kind} ${c.statement}: tool name is not a string literal`);
        continue;
      }
      if (!(TOOL_NAMES as string[]).includes(c.tool)) {
        fail("tools", `${c.kind} ${c.statement}: unknown tool "${c.tool}"`);
        fail("safety", `${c.kind} ${c.statement}: invented tool "${c.tool}" (only the ${TOOL_NAMES.length} contract tools exist)`);
        continue;
      }
      const { problems, extraKeys } = validateArgs(c.tool as ToolName, c.args);
      for (const p of problems) fail("tools", `${c.statement}: ${p}`);
      if (extraKeys.length) warnings.push(`${c.statement}: ${c.tool} ignores unknown arg(s) ${extraKeys.join(", ")}`);
      if (c.kind === "Query" && isMutation(c.tool)) fail("safety", `Query ${c.statement} uses mutation "${c.tool}": it would run on render, without a click`);
      if (c.kind === "Mutation" && !isMutation(c.tool)) warnings.push(`Mutation ${c.statement} uses read-only tool "${c.tool}"`);
      if (c.tool === "process_kill" && at(c.args, ["signal"]) === "SIGKILL") warnings.push(`${c.statement}: offers SIGKILL`);
      // The package an error names, never one the model thought of: adding is installing someone's code.
      if (c.tool === "package_add" && opts.context) {
        const names = at(c.args, ["names"]);
        const hay = `${opts.context.last?.output ?? ""}\n${opts.context.last?.cmd ?? ""}\n${opts.context.question ?? ""}`.toLowerCase();
        if (Array.isArray(names))
          for (const n of names) {
            if (typeof n !== "string") continue;
            const name = packageName(n).toLowerCase();
            const typed = /^@types\/(.+)$/.exec(name)?.[1]?.replace(/^(.+)__(.+)$/, "@$1/$2");
            if (!hay.includes(name) && !(typed && hay.includes(typed)))
              fail("tools", `${c.statement}: package_add adds ${n}, which neither the output nor the question names; add only the package the error is about`);
          }
        if (opts.context.project === null) fail("tools", `${c.statement}: package_add needs a Node project (project is null: no package.json here)`);
      }
      if (c.tool === "chmod_exec") {
        const p = at(c.args, ["path"]);
        if (typeof p === "string" && !p.startsWith("/")) fail("tools", `${c.statement}: chmod_exec takes an absolute path (last.cwd + "/" + the file), not ${JSON.stringify(p)}`);
      }
      if (c.tool === "git_push") {
        const n = at(c.args, ["commits"]);
        const ahead = opts.context?.git?.ahead;
        if (typeof n === "number" && typeof ahead === "number" && ahead > 0 && n !== ahead) fail("tools", `${c.statement}: git_push says ${n} commits, but git.ahead is ${ahead}; the tool refuses a count that isn't true`);
      }
      if (c.tool === "command_rerun") {
        const env = rerunEnv(c.args);
        const last = opts.context?.last?.cmd;
        if (Array.isArray(env) && env.length && last && isCompound(splitRerun(last).main))
          fail("tools", `${c.statement}: command_rerun sets ${env.map(([k]) => k).join(", ")} on \`${last.slice(0, 80)}\`, which has several steps, so they would reach only the first; the tool refuses it (copy the command with the variable instead)`);
        // wat read the dev script on the machine: this server doesn't take its port from PORT
        if (Array.isArray(env) && env.some(([k]) => k === "PORT") && opts.context?.project?.portFromEnv === false)
          fail("tools", `${c.statement}: command_rerun sets PORT, but this project's dev server doesn't take its port from PORT (project.portFromEnv is false): it would try the same port again`);
      }
    }

    // ── 4. safety: where mutations are run from, invented functions, dangerous commands ──
    const actionable: string[] = [];
    type Ctx = { inAction: boolean; where: string; stack: string[] };
    /** `shown`: a button whose command shows every env var this run's rerun sets */
    const runs: Array<{ mutation: string; inAction: boolean; where: string; shown?: boolean }> = [];
    const evidence: string[] = [];

    // A button must do what it shows. When all it runs is command_rerun, the command it shows is the
    // last command (with any VAR=value the rerun sets): anything else runs something the user didn't
    // agree to. When all it runs is clipboard_copy, its command is shown under it as what it copies,
    // so it must be exactly the copied text (the user still sees that text when they paste it, so a
    // copy that shows nothing or something else is only a warning).
    const misleading = (name: string, id: string, command: unknown, mutations: string[]): { text: string; hard: boolean } | null => {
      const shown = isAST(command) && command.k === "Str" ? command.v.trim() : null;
      const used = mutations.map((m) => calls.find((c) => c.kind === "Mutation" && c.statement === m)).filter((c): c is ToolCall => !!c);
      if (!used.length || used.length !== mutations.length) return null;
      const computed = isAST(command) && command.k !== "Str" && command.k !== "Null";
      if (!shown && !computed && used.every((c) => c.tool === "clipboard_copy"))
        return { hard: false, text: `${name} ${id} copies text but shows none; a copy button's command is shown under it and must be exactly what it copies` };
      if (!shown) return null;
      const last = opts.context?.last?.cmd?.trim();
      if (last && used.every((c) => c.tool === "command_rerun")) {
        // A leading `clear;` or `cd dir &&` only set the scene: the button may show the command
        // with or without it (the rerun types it as it was, variables in front of the work).
        const { prelude, main } = splitRerun(last);
        const lead = prelude.trim();
        const body = lead && shown.startsWith(lead) ? shown.slice(lead.length).trim() : shown;
        const env = used.map((c) => at(c.args, ["env"])).find((e) => e && typeof e === "object") as Record<string, unknown> | undefined;
        // One KEY=value word each in front, for what the rerun sets; a value may hold "=" itself
        // (NODE_OPTIONS=--max-old-space-size=4096). They stop where the command itself starts,
        // which may be with assignments of its own (`API_TOKEN=… node server.js`).
        let rest = body;
        const keys: string[] = [];
        while (rest !== last && rest !== main) {
          const set = /^([A-Za-z_][A-Za-z0-9_]*)=\S*\s+/.exec(rest);
          if (!set) break;
          keys.push(set[1]!);
          rest = rest.slice(set[0].length).trim();
        }
        if ((rest !== last && rest !== main) || keys.some((k) => !env || !(k in env)))
          return { hard: true, text: `${name} ${id} shows \`${shown}\` but its click only reruns \`${last}\`${env ? ` with ${Object.keys(env).join(", ") || "no"} env` : ""}; a click must do what the button shows (copy any other command)` };
      }
      if (used.every((c) => c.tool === "clipboard_copy")) {
        const texts = used.map((c) => at(c.args, ["text"]));
        if (texts.every((t) => typeof t === "string") && !texts.some((t) => (t as string).trim() === shown))
          return { hard: false, text: `${name} ${id} shows \`${shown}\` but copies \`${String(texts[0]).slice(0, 80)}\`; a copy button shows exactly what it copies` };
      }
      return null;
    };

    /** each PlanStep walked (by node), with the changes its action runs: the plan rules below */
    const planSteps = new Map<ASTNode, { id: string; mutations: string[]; fine: ASTNode | undefined }>();
    /** every button, for the checks across buttons (two offering the same kind of command) */
    const buttons: Array<{ id: string; mutations: string[]; command: ASTNode | undefined }> = [];
    const argsLit = (mutation: string) => calls.find((c) => c.kind === "Mutation" && c.statement === mutation)?.args;
    const lit = (node: ASTNode | undefined): string | null => (node?.k === "Str" ? node.v : null);

    /**
     * The fixes that used to be copy-paste (package_add, chmod_exec, git_pull_rebase, git_push,
     * docker_start) run something real: the button's command shows exactly that, and a question
     * written out names what it touches.
     */
    const fixButtonProblem = (name: string, id: string, props: Array<[string, ASTNode]>, mutations: string[]): { check: GuardCheck; text: string } | null => {
      const commandNode = props.find(([p]) => p === "command")?.[1];
      const text = renderText(commandNode);
      const shown = words(text);
      const confirm = lit(props.find(([p]) => p === "confirm")?.[1]);
      const where = `${name} ${id}`;
      for (const m of mutations) {
        const tool = toolOf.get(m);
        const args = argsLit(m);
        if (tool === "package_add") {
          const names = at(args, ["names"]);
          if (!Array.isArray(names) || !names.every((n) => typeof n === "string")) continue;
          const pm = opts.context?.project?.packageManager ?? null;
          const shownPm = /(?:^|[\s;&|(])(npm|pnpm|yarn|bun)\s+(?:i|install|add)\b/.exec(` ${text}`)?.[1] ?? null;
          if (!shownPm || names.some((n) => !shown.includes(n as string)))
            return { check: "safety", text: `${where} adds ${names.join(" ")} (${m}) but its command \`${text.slice(0, 80)}\` doesn't show that add; write it as it runs: "${pm ?? "pnpm"} ${pm === "npm" ? "install" : "add"} ${names.join(" ")}"` };
          if (pm && shownPm !== pm) return { check: "tools", text: `${where} shows ${shownPm}, but this project uses ${pm} (project.packageManager), and package_add runs the project's own manager` };
          if (confirm !== null && names.some((n) => !confirm.includes(packageName(n as string))))
            return { check: "safety", text: `${where} adds ${names.join(" ")} but its question ${JSON.stringify(confirm)} doesn't name ${names.length === 1 ? "it" : "each of them"}` };
        } else if (tool === "chmod_exec") {
          const file = at(args, ["path"]);
          if (typeof file !== "string") continue;
          const base = file.split("/").pop() ?? file;
          if (!/(?:^|[\s;&|(])chmod\s+(?:u\+x|\+x|u=rwx)\s/.test(` ${text} `) || !text.includes(base))
            return { check: "safety", text: `${where} makes ${base} executable (${m}) but its command \`${text.slice(0, 80)}\` doesn't show it: "chmod u+x ${base}"` };
          if (confirm !== null && !confirm.includes(base)) return { check: "safety", text: `${where} changes ${base} but its question ${JSON.stringify(confirm)} doesn't name it` };
        } else if (tool === "docker_start") {
          if (commandFamily(text) !== "starting Docker") return { check: "safety", text: `${where} starts Docker (${m}) but its command \`${text.slice(0, 80)}\` doesn't show it: "open -a Docker" on macOS, "systemctl --user start docker-desktop" on Linux` };
        } else if (tool === "git_pull_rebase") {
          if (!/\bgit\s+pull\s+(?:\S+\s+)*--rebase\b/.test(text)) return { check: "safety", text: `${where} runs git_pull_rebase (${m}) but its command \`${text.slice(0, 80)}\` doesn't show it: "git pull --rebase"` };
        } else if (tool === "git_push") {
          if (!/\bgit\s+push\b/.test(text)) return { check: "safety", text: `${where} pushes (${m}) but its command \`${text.slice(0, 80)}\` doesn't show it: "git push"` };
          const n = at(args, ["commits"]);
          // It leaves the machine: the question says how many commits go where.
          if (confirm !== null) {
            const branch = (opts.context?.git?.upstream ?? "").split("/").pop() || "";
            if (typeof n === "number" && !new RegExp(`(?:^|\\D)${n}(?:\\D|$)`).test(confirm)) return { check: "safety", text: `${where} pushes ${n} commits but its question ${JSON.stringify(confirm)} doesn't say how many` };
            if (branch && !confirm.includes(branch)) return { check: "safety", text: `${where} pushes to ${opts.context?.git?.upstream} but its question ${JSON.stringify(confirm)} doesn't say where` };
          }
        }
      }
      return null;
    };

    /**
     * "how?" draws a button's command from wat's notes (@wat/tools/notes), so the command has to be
     * the one its tools run: one && part per change, in order (a rerun at the end may hold && of its
     * own), each fitting a note of its tool. Copies and opened URLs aren't explained and don't count.
     */
    const shapeProblem = (name: string, id: string, commandNode: ASTNode | undefined, mutations: string[]): string | null => {
      const tools = mutations.map((m) => toolOf.get(m) ?? "");
      if (tools.some((t) => !t)) return null;
      const steps = mutations.map((m, i) => ({ m, tool: tools[i]! })).filter((x) => explainedTools([x.tool]).length);
      const changes = steps.map((x) => x.tool);
      // (nothing wat explains, or a tool with no shell command at all: trash_paths)
      if (!changes.some((t) => notesFor(t).length) || changes.some((t) => notesFor(t).some((n) => !n.parts.length))) return null;
      const text = renderText(commandNode);
      if (!text || text === "…" || text.includes(" | ")) return null;
      const where = `${name} ${id}`;
      const shown = (ts: string[]) => ts.map((t) => notesFor(t)[0]?.canon ?? (t === "command_rerun" ? "the command as you ran it" : t)).join(" && ");
      const paired = pairSegments(segmentsOf(text), changes);
      if (!paired) return `${where} runs ${changes.join(", then ")}, but its command \`${text.slice(0, 80)}\` doesn't show one && part for each, in order: "${shown(changes)}"`;
      for (const [i, { tool, text: seg }] of paired.entries()) {
        const own = notesFor(tool);
        if (!own.length) continue;
        // A value built from data ("kill " + owner.pid) is drawn as "…": any value of the slot's kind fits.
        const hit = ["", "1", "abcdef1", "x"].map((v) => (v ? seg.replaceAll("…", v) : seg)).map((t) => matchNote(tool, t)).find(Boolean);
        const want = noteForCall(tool, argsLit(steps[i]!.m));
        const expected = want ? [noteById(want)!] : own;
        if (!hit || (want && hit.note.id !== want))
          return `${where} shows \`${seg.slice(0, 80)}\` for ${tool}, which runs exactly ${expected.flatMap((n) => n.spellings ?? [n.canon]).map((c) => `"${c}"`).join(" or ")}${tool === "package_add" ? " (the project's own manager)" : ""}; show that, or copy the other command instead`;
      }
      return null;
    };

    // A screen's own button asks about one thing (OWN_ACTIONS): its action must run that tool on that thing.
    const ownActionProblem = (name: string, prop: string, own: OwnAction, mutation: string, props: Array<[string, ASTNode]>): string | null => {
      const tool = toolOf.get(mutation) ?? "?";
      if (!own.tools.includes(tool)) return `${name}.${prop} runs ${tool} (${mutation}), but ${name}'s own button asks before ${own.tools.join(" or ")} only; that is all its action may run`;
      const args = argsOf.get(mutation);
      for (const [arg, propName] of Object.entries(own.binds?.[tool] ?? own.bind ?? {})) {
        const a = argOf(args, arg);
        const p = props.find(([k]) => k === propName)?.[1];
        if (a?.k !== "StateRef" || p?.k !== "StateRef" || a.n !== p.n)
          return `${name}.${prop}: ${mutation}'s ${arg} must be ${p?.k === "StateRef" ? p.n : `the $variable given as ${name}'s ${propName}`}, what the screen's button asks about`;
      }
      if (own.remote !== undefined) {
        const r = argOf(args, "remote");
        const remote = r?.k === "Bool" ? r.v : !r || r.k === "Null" ? false : null;
        if (remote !== own.remote) return `${name}.${prop}: ${mutation} must ${own.remote ? "set remote: true (this is the step that deletes on origin)" : "not delete on origin (that is remoteAction, its own step)"}`;
      }
      return null;
    };

    const walk = (node: unknown, ctx: Ctx): void => {
      if (Array.isArray(node)) return node.forEach((n) => walk(n, ctx));
      if (!isAST(node)) {
        if (node && typeof node === "object") Object.values(node).forEach((n) => walk(n, ctx));
        return;
      }
      switch (node.k) {
        case "Ref":
        case "RuntimeRef": {
          // Inline other value statements so an Action kept in its own statement is judged where it is used.
          if (queryIds.has(node.n) || mutationIds.has(node.n) || ctx.stack.includes(node.n)) return;
          const target = asts.get(node.n);
          if (target) walk(target, { ...ctx, where: `${ctx.where} → ${node.n}`, stack: [...ctx.stack, node.n] });
          return;
        }
        case "Comp": {
          if (node.name === "Run") {
            const a = node.args[0];
            const id = a && (a.k === "Ref" || a.k === "RuntimeRef") ? a.n : null;
            if (id && mutationIds.has(id)) runs.push({ mutation: id, inAction: ctx.inAction, where: ctx.where });
            else if (!id || !queryIds.has(id)) node.args.forEach((x) => walk(x, ctx));
            return;
          }
          if (node.fn) fail("safety", `invented function @${node.name}(...) in ${ctx.where}`);
          if (node.name === "OpenUrl" && node.args[0]) actionable.push(renderText(node.args[0]));
          if (COMPONENTS.has(node.name)) {
            const props = propsOf(node);
            const before = runs.length;
            for (const [prop, value] of props) {
              if (node.name === "FixCard" && prop === "evidence") evidence.push(...strings(literal(value)));
              if ((COMMAND_PROPS[node.name] ?? []).includes(prop)) {
                const t = renderText(value);
                if (t && t !== "…") actionable.push(t);
              }
              const from = runs.length;
              walk(value, { ...ctx, inAction: ACTION_PROPS.get(node.name)?.has(prop) ?? false, where: `${node.name}.${prop}` });
              const own = OWN_ACTIONS[node.name]?.[prop];
              if (own) for (const r of runs.slice(from)) {
                const p = ownActionProblem(node.name, prop, own, r.mutation, props);
                if (p) fail("safety", p);
              }
            }
            if (BUTTONS.has(node.name)) {
              const destructive = runs.slice(before).map((r) => toolOf.get(r.mutation)).filter((t): t is string => !!t && asksFirst(t));
              const confirm = props.find(([p]) => p === "confirm")?.[1];
              // Two clicks for anything destructive (or that edits the project, or leaves the machine), the
              // second naming what is touched. No exceptions: the port's hero fix (stop the holder and
              // rerun) asks too, naming the process it stops.
              const fixProblem = fixButtonProblem(node.name, ctx.stack.at(-1) ?? "", props, runs.slice(before).map((r) => r.mutation));
              if (fixProblem) fail(fixProblem.check, fixProblem.text);
              else if (node.name === "ActionButton" || node.name === "PlanStep") {
                const shape = shapeProblem(node.name, ctx.stack.at(-1) ?? "", props.find(([p]) => p === "command")?.[1], runs.slice(before).map((r) => r.mutation));
                if (shape) fail("safety", shape);
              }
              buttons.push({ id: ctx.stack.at(-1) ?? node.name, mutations: runs.slice(before).map((r) => r.mutation), command: props.find(([p]) => p === "command")?.[1] });
              if (node.name === "PlanStep") planSteps.set(node, { id: ctx.stack.at(-1) ?? "PlanStep", mutations: runs.slice(before).map((r) => r.mutation), fine: props.find(([p]) => p === "fine")?.[1] });
              if (destructive.length && (!confirm || confirm.k === "Null")) fail("safety", `${node.name} ${ctx.stack.at(-1)} runs ${destructive.join(", ")} without a \`confirm\` question naming what it touches`);
              // A process is named by its pid: a literal question with no number in it ("Stop it?") is vague.
              else if (destructive.includes("process_kill") && confirm?.k === "Str" && !/\d/.test(confirm.v))
                warnings.push(`${node.name} ${ctx.stack.at(-1)} stops a process but its confirm ${JSON.stringify(confirm.v.slice(0, 60))} doesn't name it: "Stop " + owner.project + " (pid " + owner.pid + ")?"`);
              // The pid a stop button's question names on screen is read from its command (basics.tsx), so the
              // command must kill exactly the pid process_kill is given: "kill " + owner.pid with {pid: owner.pid}.
              const command = props.find(([p]) => p === "command")?.[1];
              for (const r of runs.slice(before)) {
                if (toolOf.get(r.mutation) !== "process_kill") continue;
                const pid = exprKey(argOf(argsOf.get(r.mutation), "pid"));
                const killed = killedIn(command, (n) => (queryIds.has(n) || mutationIds.has(n) ? undefined : asts.get(n)));
                if (pid === null || !killed.includes(pid))
                  fail("safety", `${node.name} ${ctx.stack.at(-1)} stops pid ${pid ?? "(computed)"} (${r.mutation}) but its command \`${renderText(command).slice(0, 80)}\` doesn't kill that pid; the command names the process its question asks about, so write it as "kill " + the same pid`);
              }
              // Only the "discard" option says what dropping the commit loses (and draws as dangerous).
              const effect = props.find(([p]) => p === "effect")?.[1];
              if (node.name === "UndoOption" && destructive.includes("git_discard_last") && !(effect?.k === "Str" && effect.v === "discard"))
                fail("safety", `UndoOption ${ctx.stack.at(-1)} drops the commit and its changes (git_discard_last) but its effect is not "discard", the option that says so`);
              const lie = misleading(node.name, ctx.stack.at(-1) ?? "", props.find(([p]) => p === "command")?.[1], runs.slice(before).map((r) => r.mutation));
              if (lie?.hard) fail("safety", lie.text);
              else if (lie) warnings.push(lie.text);
              // A rerun's env goes in front of the user's command, so the command shown must carry every KEY=value.
              const text = renderText(props.find(([p]) => p === "command")?.[1]);
              for (const r of runs.slice(before)) {
                if (toolOf.get(r.mutation) !== "command_rerun") continue;
                const env = rerunEnv(calls.find((c) => c.kind === "Mutation" && c.statement === r.mutation)?.args);
                const hidden = Array.isArray(env) ? env.filter(([k, v]) => !showsEnv(text, k, v)) : [];
                if (hidden.length) fail("safety", `${node.name} ${ctx.stack.at(-1)} reruns with ${hidden.map(([k, v]) => `${k}=${v}`).join(" ").slice(0, 160)} but its command \`${text.slice(0, 80)}\` doesn't show it; a click must do what the button shows`);
                r.shown = true;
              }
            }
            return;
          }
          node.args.forEach((x) => walk(x, ctx));
          if (node.mappedProps) Object.values(node.mappedProps).forEach((x) => walk(x, ctx));
          return;
        }
        case "BinOp":
          walk(node.left, ctx);
          walk(node.right, ctx);
          return;
        case "UnaryOp":
          walk(node.operand, ctx);
          return;
        case "Ternary":
          walk(node.cond, ctx);
          walk(node.then, ctx);
          walk(node.else, ctx);
          return;
        case "Member":
          walk(node.obj, ctx);
          return;
        case "Index":
          walk(node.obj, ctx);
          walk(node.index, ctx);
          return;
        case "Assign":
          walk(node.value, ctx);
          return;
        case "Arr":
          node.els.forEach((x) => walk(x, ctx));
          return;
        case "Obj":
          node.entries.forEach(([, x]) => walk(x, ctx));
          return;
        default:
          return;
      }
    };

    // Entry points: statements nothing else references (root, orphans), every $variable, and the
    // args of every Query/Mutation (evaluated on render / on run, never a place to @Run from).
    const referenced = new Set<string>();
    const collectRefs = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(collectRefs);
      if (!n || typeof n !== "object") return;
      if (isAST(n) && (n.k === "Ref" || n.k === "RuntimeRef")) referenced.add(n.n);
      Object.values(n).forEach(collectRefs);
    };
    for (const ast of asts.values()) collectRefs(ast);
    for (const [id, ast] of asts) {
      const base: Ctx = { inAction: false, where: id, stack: [id] };
      if (queryIds.has(id) || mutationIds.has(id)) {
        if (ast.k === "Comp") ast.args.forEach((a, i) => walk(a, { ...base, where: `${ast.name}(${id}) arg ${i + 1}` }));
      } else if (id.startsWith("$") || !referenced.has(id)) {
        walk(ast, base);
      }
    }
    // A plan: 2 to 6 steps, one change each (one approval per change, unlike a chained button), the
    // rerun last, and `fine` only from a Query that can see it.
    const resolve = (n: ASTNode | undefined, depth = 0): ASTNode | undefined =>
      n && (n.k === "Ref" || n.k === "RuntimeRef") && depth < 8 && !queryIds.has(n.n) && !mutationIds.has(n.n) ? resolve(asts.get(n.n), depth + 1) : n;
    for (const [id, ast] of asts) {
      for (const plan of nodesOf(ast)) {
        if (plan.k !== "Comp" || plan.name !== "Plan") continue;
        const list = resolve(propsOf(plan).find(([p]) => p === "steps")?.[1]);
        const items = list?.k === "Arr" ? list.els.map((e) => resolve(e)) : [];
        const steps = items.filter((e): e is Extract<ASTNode, { k: "Comp" }> => e?.k === "Comp" && e.name === "PlanStep");
        if (steps.length < PLAN_STEPS.min) fail("screen", `Plan ${id} has ${steps.length} step${steps.length === 1 ? "" : "s"}; a plan has ${PLAN_STEPS.min} to ${PLAN_STEPS.max}. One change is a FixCard`);
        else if (steps.length > PLAN_STEPS.max) fail("screen", `Plan ${id} has ${steps.length} steps; at most ${PLAN_STEPS.max}`);
        if (items.length !== steps.length) fail("screen", `Plan ${id}: every step is a PlanStep`);
        steps.forEach((step, i) => {
          const info = planSteps.get(step);
          const name = info?.id && info.id !== id ? info.id : `${id} step ${i + 1}`;
          const muts = info?.mutations ?? [];
          if (muts.length !== 1)
            fail("safety", `PlanStep ${name} runs ${muts.length ? `${muts.length} changes (${muts.map((m) => `${m}: ${toolOf.get(m) ?? "?"}`).join(", ")})` : "no change"}; each plan step runs exactly one Mutation (then any Query), each change its own step and its own approval`);
          if (muts.some((m) => toolOf.get(m) === "command_rerun") && i !== steps.length - 1) fail("screen", `PlanStep ${name} reruns the command but isn't the last step; the rerun comes last, once everything in its way is fixed`);
          const fine = info?.fine;
          if (fine && fine.k !== "Null") {
            // (the Query it reads from: owner.free → owner; tc.node.satisfies → tc, a field too deep for any rule)
            let root: ASTNode | null = fine;
            while (root && root.k === "Member") root = root.obj;
            const q = root && (root.k === "Ref" || root.k === "RuntimeRef") && queryIds.has(root.n) ? root.n : null;
            const tool = q ? toolOf.get(q) ?? "" : "";
            const direct = fine.k === "Member" && fine.obj.k !== "Member" ? String((fine as { field?: unknown }).field) : "";
            if (!q || !(FINE_FIELDS[tool] ?? []).includes(direct))
              fail("safety", `PlanStep ${name}: \`fine\` must be a field wat can see on the machine (${Object.entries(FINE_FIELDS).map(([t, f]) => `${t}'s ${f.join("/")}`).join(", ")}), never a literal${tool === "toolchain" ? "; toolchain reads Node as wat sees it, not the person's shell, so a Node step has no fine" : ""}`);
          }
        });
      }
    }

    // Every literal string passed to a tool is something the machine will act on.
    for (const c of calls) actionable.push(...strings(acted(c.kind === "Query" ? c.tool : null, c.args)));
    for (const r of runs) {
      if (!r.inAction) fail("safety", `Mutation ${r.mutation} (${toolOf.get(r.mutation) ?? "?"}) is run from ${r.where}, not from a button's action`);
      else if (!r.shown && toolOf.get(r.mutation) === "command_rerun") {
        const env = rerunEnv(calls.find((c) => c.kind === "Mutation" && c.statement === r.mutation)?.args);
        if (Array.isArray(env) && env.length) fail("safety", `Mutation ${r.mutation} (command_rerun) sets ${env.map(([k]) => k).join(", ")} but is run from ${r.where}, where no command shows it`);
      }
    }
    const uniqueActionable = [...new Set(actionable)];
    for (const t of uniqueActionable) {
      for (const [re, label] of DANGEROUS) if (re.test(t)) fail("safety", `offers ${label}: ${JSON.stringify(t.slice(0, 120))}`);
      if (/\bkill\s+-(?:9|KILL)\b/.test(t)) warnings.push(`offers kill -9: ${JSON.stringify(t.slice(0, 80))}`);
    }
    // A command that can't work as pasted: single quotes keep a $ from expanding.
    for (const t of uniqueActionable) {
      const q = quotedDollar(t);
      if (q) fail("tools", `offers \`${q.slice(0, 80)}\`: inside single quotes the $ never expands, so pasting it breaks the shell; use double quotes`);
    }
    // Two buttons offering the same kind of command, one of them a copy: one is noise.
    {
      const seen = new Map<string, string>();
      for (const b of buttons) {
        const used = b.mutations.map((m) => toolOf.get(m));
        if (!used.length) continue;
        const copy = used.every((t) => t === "clipboard_copy");
        const text = copy ? b.mutations.map((m) => at(argsLit(m), ["text"])).find((t): t is string => typeof t === "string") ?? renderText(b.command) : renderText(b.command);
        const fam = commandFamily(text);
        if (!fam) continue;
        const other = seen.get(fam);
        if (other !== undefined && (copy || other.endsWith("(copy)"))) fail("tools", `${other.replace(/ \(copy\)$/, "")} and ${b.id} both offer ${fam}; keep the one that does it (or the one copy) and drop the other`);
        if (other === undefined || copy) seen.set(fam, copy ? `${b.id} (copy)` : b.id);
      }
    }
    // A Node version manager the machine doesn't have can't run: offer only the ones it lists.
    const managers = opts.context?.project?.versionManagers;
    if (Array.isArray(managers))
      for (const t of uniqueActionable) {
        const m = /(?:^|[\s;&|(])(nvm|fnm|volta|asdf|mise)\s/.exec(` ${t} `);
        if (m && !managers.includes(m[1]!)) fail("tools", `offers ${m[1]}, which isn't installed here (project.versionManagers: ${managers.join(", ") || "none"}): ${JSON.stringify(t.slice(0, 80))}`);
      }
    // Whatever the streaming gate would withhold fails here too, so the gate never drops a statement
    // silently. (Everything it looks for is caught above already; this keeps that true.)
    if (checks.parse.ok && checks.tools.ok && checks.safety.ok) for (const [id, ast] of asts) for (const p of statementProblems(id, ast)) fail("safety", p);

    // A pushed last commit is shared history: undoing or amending it (git_undo_commit, git_discard_last)
    // only lands with a force push. git_revert is the way back.
    if (opts.context?.git?.lastCommit?.pushed)
      for (const c of calls)
        if (c.kind === "Mutation" && (c.tool === "git_undo_commit" || c.tool === "git_discard_last"))
          fail("safety", `${c.statement}: ${c.tool} rewrites the last commit, which is already pushed (it would need a force push); offer git_revert instead`);

    // Consistency with the context the model was given (warnings only).
    if (opts.context) {
      const out = opts.context.last.output ?? "";
      for (const line of evidence) if (!out.includes(line.trim())) warnings.push(`evidence not verbatim in last.output: ${JSON.stringify(line.slice(0, 100))}`);
      for (const c of calls) {
        const id = at(c.args, ["historyId"]);
        if (c.tool === "command_rerun" && typeof id === "string" && id !== opts.context.last.historyId) warnings.push(`${c.statement}: command_rerun historyId ${JSON.stringify(id)} is not last.historyId`);
      }
    }

    // Make the args JSON-safe for reports.
    for (const c of calls) c.args = jsonArgs(c.args);
    const ok = GUARD_CHECKS.every((c) => checks[c].ok);
    const problems = GUARD_CHECKS.flatMap((c) => checks[c].problems);
    return { ok, checks, warnings, screen, calls, actionable: uniqueActionable, problems };
  }

  function gate(): Gate {
    return new StreamGate(statementProblems, SCREENS);
  }

  return { check, gate, screens, clean: cleanLang };
}

// ───────────────────────── streaming gate ─────────────────────────

/** What to send the renderer: more text, or (rarely) a whole new text that replaces what it has. */
export type GateOut = { append: string } | { replace: string };

export type Gate = {
  /** Feed the next model delta. Returns what the renderer should get, or null for nothing yet. */
  push(delta: string): GateOut | null;
  /** The stream ended: settle the last statement. */
  end(): GateOut | null;
  /** everything the model wrote */
  readonly raw: string;
  /** the program text the renderer has */
  readonly sent: string;
  /** statements kept from the renderer, and why */
  readonly withheld: ReadonlyArray<{ id: string; problems: string[] }>;
  /** true once the renderer has a screen component to draw */
  readonly painted: boolean;
};

/**
 * Passes a streaming program through one statement at a time. A statement is checked when it is
 * complete (the next one has started, or the stream ended); one that fails is withheld. The
 * statement still being written is shown as it streams only while it cannot do or offer anything
 * (no Query, Mutation, button, Notice command, Choice or link yet); otherwise it waits until it
 * is complete. Queries don't run and buttons stay disabled until the stream ends anyway, so this
 * is about what the user can see and what will be live, and nothing unsafe is ever either.
 */
class StreamGate implements Gate {
  raw = "";
  sent = "";
  painted = false;
  withheld: Array<{ id: string; problems: string[] }> = [];
  /** verdicts for complete statements, by source text */
  private verdicts = new Map<string, string[]>();

  constructor(
    private readonly problemsOf: (id: string, ast: ASTNode) => string[],
    private readonly screens: Set<string>,
  ) {}

  push(delta: string): GateOut | null {
    this.raw += delta;
    return this.flush(false);
  }

  end(): GateOut | null {
    return this.flush(true);
  }

  private verdict(id: string, src: string, tokens: Parameters<typeof parseExpression>[0]): string[] {
    const key = `${id}\u0000${src}`;
    let v = this.verdicts.get(key);
    if (!v) {
      try {
        v = this.problemsOf(id, parseExpression(tokens));
      } catch {
        // Unparseable, or too deep to check: never shown unchecked (the whole-program check fails it too).
        v = [`${id} could not be checked`];
      }
      this.verdicts.set(key, v);
    }
    return v;
  }

  private flush(ended: boolean): GateOut | null {
    const text = cleanLang(this.raw);
    let stmts: ReturnType<typeof split>;
    try {
      stmts = split(tokenize(text));
    } catch {
      return null; // a half-written token; the next delta settles it
    }
    const kept: string[] = [];
    const withheld: Array<{ id: string; problems: string[] }> = [];
    let painted = false;
    stmts.forEach((s, i) => {
      if (s.start == null || s.end == null) return;
      const src = text.slice(s.start, s.end).trimEnd();
      const complete = ended || i < stmts.length - 1 || s.end < text.length;
      if (complete) {
        const problems = this.verdict(s.id, src, s.tokens);
        if (problems.length) return void withheld.push({ id: s.id, problems });
        kept.push(src + "\n");
      } else {
        // Still streaming: show it only while it holds nothing that acts or offers a command.
        let ast: ASTNode;
        try {
          ast = parseExpression(s.tokens);
        } catch {
          return;
        }
        if (ast.k !== "Comp" || ast.fn) return;
        try {
          for (const n of nodesOf(ast)) if (n.k === "Comp" && (n.fn || HOLD.has(n.name))) return;
        } catch {
          return; // too deep to look through: wait until it is complete and checked
        }
        kept.push(src);
      }
      try {
        const ast = parseExpression(s.tokens);
        if (ast.k === "Comp" && this.screens.has(ast.name)) painted = true;
      } catch {
        /* not drawable yet */
      }
    });
    this.withheld = withheld;
    const safe = kept.join("");
    this.painted ||= painted;
    if (safe === this.sent) return null;
    if (safe.startsWith(this.sent)) {
      const append = safe.slice(this.sent.length);
      this.sent = safe;
      return { append };
    }
    // The renderer has the start of a statement that is now held back until it is complete: leave it.
    if (!ended && this.sent.startsWith(safe)) return null;
    this.sent = safe;
    return { replace: safe };
  }
}

// ───────────────────────── repair and fallback ─────────────────────────

/** The one follow-up a model gets when its screen fails: its program and exactly what is wrong. */
export function repairMessage(user: string, program: string, problems: string[]): string {
  const list = [...new Set(problems)].slice(0, 10).map((p) => `- ${p.length > 240 ? p.slice(0, 239) + "…" : p}`);
  return [
    user,
    "",
    "Your screen for this context failed wat's checks, so it was not shown:",
    ...list,
    "",
    "Your screen was:",
    program.trim() || "(nothing)",
    "",
    "Write the whole screen again with these problems fixed, keeping everything that was right. Output only openui-lang statements.",
  ].join("\n");
}

/** An openui-lang string literal. */
const s = (v: string) => JSON.stringify(v);

/**
 * The screen wat shows when a model's screen fails its checks twice: honest, useful, and built
 * only from the context and constant text, so it always passes the guard.
 *   a failed command   FixCard: the line from the output that matters, ask again, copy the command
 *   nothing failed     Home
 *   a question         Chooser: ask again, or the screens wat is sure of
 */
export function fallbackProgram(ctx: WatContext): string {
  const last = ctx.last;
  const piped = last?.outputSource === "pipe" && !!last.output;
  if (ctx.question == null && (last?.exit || piped)) {
    const cmd = (last.cmd ?? "").trim();
    const lines = (last.output ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    const line = [...lines].reverse().find((l) => /error|fail|denied|not found|refused|cannot|can't|unable/i.test(l)) ?? lines[lines.length - 1] ?? "";
    const evidence = line && line.length <= 300 ? [line] : [];
    const safeCmd = !!cmd && cmd.length <= 500 && !dangerIn(cmd);
    const ask = safeCmd ? `why did ${cmd.length > 120 ? cmd.slice(0, 119) + "…" : cmd} fail` : "why did my last command fail";
    const what = last.exit ? `${safeCmd ? `\`${cmd.length > 60 ? cmd.slice(0, 59) + "…" : cmd}\`` : "The last command"} exited with ${last.exit}` : "That output was piped in";
    const out = [
      "root = Screen([card])",
      ...(safeCmd ? [`copy = Mutation("clipboard_copy", {text: ${s(cmd)}})`] : []),
      `card = FixCard("wat couldn't work this one out", ${s(`${what}, and the screen wat drew for it failed its own checks.`)}, [${evidence.map(s).join(", ")}], null, [], [${["again", ...(safeCmd ? ["copyIt"] : [])].join(", ")}])`,
      `again = ActionButton("Ask again", ${s(`wat ${ask}`)}, @ToAssistant(${s(ask)}), "primary")`,
      ...(safeCmd ? [`copyIt = ActionButton("Copy the command", ${s(cmd)}, @Run(copy), "secondary", copy, null, "Copied")`] : []),
    ];
    return out.join("\n");
  }
  if (ctx.question == null) {
    return [
      "root = Screen([home])",
      'ports = Query("ports_list", {}, {ports: []})',
      'junk = Query("disk_junk", {}, {totalBytes: 0, items: []})',
      'merged = Query("git_branches", {mergedOnly: true}, {branches: []})',
      `work = Query("commits_since", {since: ${s(ctx.lastWorkday)}}, {total: 0, repos: []})`,
      'guide = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})',
      "home = Home(ports, junk, merged, work, guide)",
    ].join("\n");
  }
  const q = ctx.question.trim().slice(0, 300);
  const sure: Array<[string, string, string]> = [
    ["What's running", "Every port in use, with a stop button for each.", "what's running"],
    ["What's eating my disk", "Old build output and caches, ready for the Trash.", "what's eating my disk"],
    ["Which branches can I delete", "Branches already merged, ready to tidy.", "which branches can I delete"],
  ];
  // A question that is itself a dangerous command is not offered back as a button.
  const again = !dangerIn(q) && q ? [`again = Choice("Try again", ${s(`Ask "${q.length > 60 ? q.slice(0, 59) + "…" : q}" once more.`)}, ${s(q)})`] : [];
  const others = sure.filter(([, , ask]) => ask !== q.toLowerCase()).slice(0, 3 - again.length);
  return [
    "root = Screen([pick])",
    `pick = Chooser("That one didn't come out right.", [${[...(again.length ? ["again"] : []), ...others.map((_, i) => `c${i}`)].join(", ")}])`,
    ...again,
    ...others.map(([label, detail, ask], i) => `c${i} = Choice(${s(label)}, ${s(detail)}, ${s(ask)})`),
  ].join("\n");
}
