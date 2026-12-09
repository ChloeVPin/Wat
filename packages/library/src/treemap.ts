/** Squarified treemap (Bruls, Huizing, van Wijk). Pure; returns rects in the given box. */
export type Rect<T> = { item: T; x: number; y: number; w: number; h: number };

export function squarify<T>(items: T[], value: (t: T) => number, W: number, H: number): Rect<T>[] {
  const data = items.map((item) => ({ item, v: Math.max(0, value(item)) })).filter((d) => d.v > 0).sort((a, b) => b.v - a.v);
  const total = data.reduce((s, d) => s + d.v, 0);
  const out: Rect<T>[] = [];
  if (!total || W <= 0 || H <= 0) return out;
  const scale = (W * H) / total;
  let x = 0, y = 0, w = W, h = H;
  let row: { item: T; a: number }[] = [];
  const rest = data.map((d) => ({ item: d.item, a: d.v * scale }));

  const worst = (r: { a: number }[], side: number) => {
    const s = r.reduce((t, d) => t + d.a, 0);
    let max = 0, min = Infinity;
    for (const d of r) { if (d.a > max) max = d.a; if (d.a < min) min = d.a; }
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const flush = () => {
    const s = row.reduce((t, d) => t + d.a, 0);
    if (w >= h) {
      const cw = s / h; let cy = y;
      for (const d of row) { const ch = d.a / cw; out.push({ item: d.item, x, y: cy, w: cw, h: ch }); cy += ch; }
      x += cw; w -= cw;
    } else {
      const ch = s / w; let cx = x;
      for (const d of row) { const cw = d.a / ch; out.push({ item: d.item, x: cx, y, w: cw, h: ch }); cx += cw; }
      y += ch; h -= ch;
    }
    row = [];
  };
  for (const d of rest) {
    const side = Math.min(w, h);
    if (row.length === 0 || worst([...row, d], side) <= worst(row, side)) row.push(d);
    else { flush(); row.push(d); }
  }
  if (row.length) flush();
  return out;
}
