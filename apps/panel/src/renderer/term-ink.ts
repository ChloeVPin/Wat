// Pen strokes for the terminal page's own few drawings (the tab strip): lines that wobble a
// little and are drawn twice, like the panel's. No framework and no library: a seeded jitter.

const NS = "http://www.w3.org/2000/svg";

/** A small repeatable random source: the same seed draws the same stroke. */
export function rng(seed: number): () => number {
  let a = (seed | 0) + 0x6d2b79f5;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = [number, number];
const f = (n: number) => n.toFixed(1);

/** One pass of the pen through these points: curves between them, each point nudged. */
function pass(points: P[], rand: () => number, wobble: number): string {
  const j = () => (rand() - 0.5) * 2 * wobble;
  const pts = points.map(([x, y]): P => [x + j(), y + j()]);
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    d += `C${f(x0 + (x1 - x0) * 0.35 + j())} ${f(y0 + (y1 - y0) * 0.35 + j())} ${f(x0 + (x1 - x0) * 0.65 + j())} ${f(y0 + (y1 - y0) * 0.65 + j())} ${f(x1)} ${f(y1)}`;
  }
  return d;
}

/** A hand-drawn stroke through `points`: two passes that don't quite agree. */
export function stroke(points: P[], seed: number, wobble = 0.8): string {
  const rand = rng(seed);
  return `${pass(points, rand, wobble)}${pass(points, rand, wobble * 0.7)}`;
}

export function svg(className: string, viewBox: string, paths: { d: string; className?: string }[]): SVGSVGElement {
  const el = document.createElementNS(NS, "svg");
  el.setAttribute("class", className);
  el.setAttribute("viewBox", viewBox);
  el.setAttribute("preserveAspectRatio", "none");
  el.setAttribute("aria-hidden", "true");
  for (const p of paths) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", p.d);
    if (p.className) path.setAttribute("class", p.className);
    el.append(path);
  }
  return el;
}

/** A tab's outline (open at the bottom) and the stroke under the one in front, in a 100×30 box stretched to the tab. */
export function tabInk(seed: number): SVGSVGElement {
  return svg("tab-ink", "0 0 100 30", [
    { d: stroke([[1.5, 30], [2.5, 8], [5, 3.5], [50, 3], [95, 3.5], [97.5, 8], [98.5, 30]], seed, 0.5), className: "outline" },
    { d: stroke([[7, 26.5], [35, 27], [65, 26.3], [93, 26.8]], seed + 7, 0.45), className: "under" },
  ]);
}

/** The line the tabs stand on. */
export function ruleInk(seed: number): SVGSVGElement {
  const pts: P[] = [];
  for (let i = 0; i <= 12; i++) pts.push([(i / 12) * 1200, 2]);
  return svg("rule-ink", "0 0 1200 4", [{ d: stroke(pts, seed, 0.6) }]);
}
