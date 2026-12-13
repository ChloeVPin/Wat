/**
 * Where a part of a screen came from, worked out from OpenUI's DataSources (for "How wat knows",
 * Receipts.tsx). Pure: no React, so it can be tested on a parsed program.
 */
import type { DataSources } from "@openuidev/react-lang";

const uniq = (xs: string[]) => [...new Set(xs)];
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The string literals in a piece of the program: words written into it, not read. */
export function literalsIn(expr: string): string[] {
  const out: string[] = [];
  for (const m of expr.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
    try {
      const v: unknown = JSON.parse(m[0]);
      if (typeof v === "string" && squash(v)) out.push(squash(v));
    } catch {
      /* not a JSON string: left out */
    }
  }
  return out;
}

export type Sources = {
  /** reads this part's own words and numbers come from (a card's are its own props', not its children's) */
  queries: string[];
  /** choices on the screen ($variables) it shows */
  state: string[];
  /** the program's lines that tie it to those: `command: "kill " + owner.pid`, `total = Sum(…)` */
  lines: string[];
  /** reads under it, in the parts it holds (a card, the whole screen), when it reads none itself */
  inside: string[];
  /** words written into its part of the program */
  literals: string[];
};

/**
 * Where a part came from, from OpenUI's DataSources. A prop's sources are its own; a component's
 * own are the union of its props' (DataSources' component-level lists also take in every child's,
 * which would credit a card's words to the reads of the parts inside it).
 */
export function sourcesOf(ds: Pick<DataSources, "components" | "formulas"> | null, t: { id: string; prop?: string }): Sources {
  const c = ds?.components[t.id];
  if (!c) return { queries: [], state: [], lines: [], inside: [], literals: [] };
  const props = Object.entries(c.props).filter(([k]) => !t.prop || k === t.prop);
  const queries = uniq(props.flatMap(([, p]) => p.queries));
  const state = uniq(props.flatMap(([, p]) => p.state));
  const via = uniq(props.flatMap(([, p]) => p.via));
  const lines = [
    ...props.filter(([, p]) => (p.queries.length || p.state.length) && !queries.includes(p.expr.trim())).map(([k, p]) => `${k}: ${p.expr}`),
    ...via.filter((v) => ds?.formulas[v]).map((v) => `${v} = ${ds!.formulas[v]}`),
  ];
  const inside = t.prop || queries.length || state.length ? [] : c.queries.filter((q) => !queries.includes(q));
  return { queries, state, lines, inside, literals: props.flatMap(([, p]) => literalsIn(p.expr)) };
}

/** The words shown are written into the program (the model's, or wat's own on a local screen). */
export const writtenIn = (said: string, literals: string[]): boolean => {
  // (spaces aside: an ink mark drawn around a word lays the line out with gaps of its own)
  const bare = (s: string) => s.replace(/\s+/g, "");
  const t = bare(said);
  return !!t && literals.some((l) => bare(l).length >= 2 && (t.includes(bare(l)) || bare(l).includes(t)));
};
