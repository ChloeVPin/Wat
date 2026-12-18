/**
 * The panes of one tab of wat's terminal: one shell, or two side by side (split right: the new one
 * on the right) or one above the other (split down: the new one below), each of which can be split
 * again. Each pane is a shell of its own with its own log. A tab's panes are remembered between
 * launches as this tree, with each pane's folder (tabs.ts).
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do the main process and the tests.)
 */

export type Split = "right" | "down";
export type PaneTree<P> = { pane: P } | { split: Split; ratio: number; a: PaneTree<P>; b: PaneTree<P> };
export type Rect = { x: number; y: number; w: number; h: number };
export type Direction = "left" | "right" | "up" | "down";

/** How far a split may be dragged toward either side, and how deep splits go. */
export const MIN_RATIO = 0.15;
export const MAX_DEPTH = 4;

export const clampRatio = (r: number) => (Number.isFinite(r) ? Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, r)) : 0.5);

/** The panes, in reading order: left before right, top before bottom. */
export function panesIn<P>(t: PaneTree<P>): P[] {
  return "pane" in t ? [t.pane] : [...panesIn(t.a), ...panesIn(t.b)];
}

const depthOf = <P>(t: PaneTree<P>, p: P, d = 0): number => ("pane" in t ? (t.pane === p ? d : -1) : Math.max(depthOf(t.a, p, d + 1), depthOf(t.b, p, d + 1)));

/** Whether `at` can be split once more (splits go MAX_DEPTH deep). */
export const canSplit = <P>(t: PaneTree<P>, at: P) => {
  const d = depthOf(t, at);
  return d >= 0 && d < MAX_DEPTH;
};

/** `at` split in two: it keeps the left or top half, `fresh` takes the other. Unchanged when `at` isn't here or is as deep as splits go. */
export function splitPane<P>(t: PaneTree<P>, at: P, dir: Split, fresh: P): PaneTree<P> {
  if (!canSplit(t, at)) return t;
  const go = (n: PaneTree<P>): PaneTree<P> => ("pane" in n ? (n.pane === at ? { split: dir, ratio: 0.5, a: n, b: { pane: fresh } } : n) : { ...n, a: go(n.a), b: go(n.b) });
  return go(t);
}

/** `p` taken out: the other side of its split takes the split's place. null when it was the only pane. */
export function closePane<P>(t: PaneTree<P>, p: P): PaneTree<P> | null {
  if ("pane" in t) return t.pane === p ? null : t;
  const a = closePane(t.a, p);
  const b = closePane(t.b, p);
  if (!a) return b;
  if (!b) return a;
  return a === t.a && b === t.b ? t : { ...t, a, b };
}

/** Where each pane sits within `r` (the whole tab is 0..1 on both sides). */
export function rectsOf<P>(t: PaneTree<P>, r: Rect = { x: 0, y: 0, w: 1, h: 1 }, out = new Map<P, Rect>()): Map<P, Rect> {
  if ("pane" in t) return out.set(t.pane, r);
  const k = clampRatio(t.ratio);
  if (t.split === "right") {
    rectsOf(t.a, { ...r, w: r.w * k }, out);
    rectsOf(t.b, { ...r, x: r.x + r.w * k, w: r.w * (1 - k) }, out);
  } else {
    rectsOf(t.a, { ...r, h: r.h * k }, out);
    rectsOf(t.b, { ...r, y: r.y + r.h * k, h: r.h * (1 - k) }, out);
  }
  return out;
}

/**
 * The pane next to `from` in a direction: of the panes that lie that way and face it, the nearest,
 * and of those the one beside the middle of `from`. null at the edge.
 */
export function nextPane<P>(t: PaneTree<P>, from: P, dir: Direction): P | null {
  const rects = rectsOf(t);
  const f = rects.get(from);
  if (!f) return null;
  const e = 1e-6;
  const across = dir === "left" || dir === "right";
  const mid = across ? f.y + f.h / 2 : f.x + f.w / 2;
  let best: { p: P; gap: number; off: number } | null = null;
  for (const [p, r] of rects) {
    if (p === from) continue;
    const gap = dir === "right" ? r.x - (f.x + f.w) : dir === "left" ? f.x - (r.x + r.w) : dir === "down" ? r.y - (f.y + f.h) : f.y - (r.y + r.h);
    if (gap < -e) continue;
    const [lo, hi, flo, fhi] = across ? [r.y, r.y + r.h, f.y, f.y + f.h] : [r.x, r.x + r.w, f.x, f.x + f.w];
    if (hi <= flo + e || lo >= fhi - e) continue;
    const off = mid < lo ? lo - mid : mid > hi ? mid - hi : 0;
    if (!best || gap < best.gap - e || (Math.abs(gap - best.gap) <= e && off < best.off)) best = { p, gap, off };
  }
  return best?.p ?? null;
}

/** The same tree with each pane turned into something else (a shell's id, a folder). */
export function mapTree<P, Q>(t: PaneTree<P>, f: (p: P) => Q): PaneTree<Q> {
  return "pane" in t ? { pane: f(t.pane) } : { split: t.split, ratio: clampRatio(t.ratio), a: mapTree(t.a, f), b: mapTree(t.b, f) };
}

/**
 * A tree read back from somewhere else (a saved file, the page): every split and ratio checked,
 * each leaf through `leaf` (null: that pane is left out, and the other side of its split takes its
 * place), no deeper than MAX_DEPTH, at most `max` panes. null when no pane is left.
 */
export function parseTree<Q>(v: unknown, leaf: (x: unknown) => Q | null, max: number): PaneTree<Q> | null {
  let left = max;
  const go = (n: unknown, d: number): PaneTree<Q> | null => {
    if (!n || typeof n !== "object" || left <= 0) return null;
    const o = n as { pane?: unknown; split?: unknown; ratio?: unknown; a?: unknown; b?: unknown };
    if ("pane" in o) {
      const q = leaf(o.pane);
      if (q === null) return null;
      left--;
      return { pane: q };
    }
    if ((o.split !== "right" && o.split !== "down") || d >= MAX_DEPTH) return null;
    const a = go(o.a, d + 1);
    const b = go(o.b, d + 1);
    if (!a || !b) return a ?? b;
    return { split: o.split, ratio: clampRatio(typeof o.ratio === "number" ? o.ratio : 0.5), a, b };
  };
  return go(v, 0);
}
