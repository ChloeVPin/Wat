/**
 * Props arrive half-written while the model streams: enums as prefixes, objects with
 * junk keys, arrays with holes. Every component reads its props through these.
 */
export const str = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : fallback;

export const num = (v: unknown, fallback = 0): number => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return fallback;
};

export const bool = (v: unknown, fallback = false): boolean => (typeof v === "boolean" ? v : fallback);

export const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v.filter((x) => x != null) as T[]) : []);

export const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string" && x.length > 0);

/** Exact match only: a partial enum ("pri" on the way to "primary") falls back. */
export function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  return typeof v === "string" && (options as readonly string[]).includes(v) ? (v as T) : fallback;
}

export type MutationState = { status: "idle" | "loading" | "success" | "error"; data: Record<string, unknown>; error: string };

/** Normalise a Mutation(...) reference passed as a prop. */
export function mutation(v: unknown): MutationState {
  const o = obj(v);
  const status = oneOf(o.status, ["idle", "loading", "success", "error"] as const, "idle");
  const e = o.error;
  const error = typeof e === "string" ? e : e && typeof e === "object" && "message" in e ? str((e as { message: unknown }).message) : e ? String(e) : "";
  return { status, data: obj(o.data), error };
}

/** Child element nodes (possibly still streaming). */
export type Node = { type: "element"; typeName: string; props: Record<string, unknown>; partial?: boolean; statementId?: string };
export const nodes = (v: unknown, typeName?: string): Node[] =>
  arr<Node>(v).filter((n) => n && typeof n === "object" && n.type === "element" && (!typeName || n.typeName === typeName));

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
