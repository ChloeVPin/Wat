/**
 * Reading a program's values: literals, paths into them, argument checks, the text a node shows.
 */
import type { ASTNode } from "@openuidev/lang-core";
import { TOOLS, type ToolName } from "@wat/tools/specs";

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
export const isAST = (v: unknown): v is ASTNode => !!v && typeof v === "object" && typeof (v as { k?: unknown }).k === "string" && AST_KINDS.has((v as { k: string }).k);

/** A command prop as the user would read it: literals kept, anything computed shown as "…". */
export function renderText(node: unknown): string {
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
export function rerunEnv(args: unknown): Array<[string, string]> | "computed" | null {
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
export function showsEnv(text: string, k: string, v: string): boolean {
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

export function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
  return out;
}

/** Every AST node under `node`, depth first (props of mapped calls included). */
export function* nodesOf(node: unknown): Generator<ASTNode> {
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

/** A value as a short key: 4127, owner.pid, $pid. Null for anything else. */
export function exprKey(node: unknown): string | null {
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
export function killedIn(command: unknown, resolve: (n: string) => ASTNode | undefined): string[] {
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

export const argOf = (args: ASTNode | null | undefined, name: string): ASTNode | undefined => (args?.k === "Obj" ? args.entries.find(([k]) => k === name)?.[1] : undefined);
