/**
 * Where the terminal window goes when wat's panel opens on its right edge, and back.
 *
 * The window grows to the right by the panel's width. Where the screen ends first it moves left
 * to make up the rest, and where there is no room for that either (a small screen, a maximized
 * window) it stays as it is and the terminal gives up the width instead. Closing the panel takes
 * back exactly what opening it added.
 */
export type Rect = { x: number; y: number; width: number; height: number };

export const PANEL_WIDTH = 440;
/** The terminal keeps at least this much when the panel has to take its room from it. */
export const MIN_TERMINAL = 300;
export const MIN_PANEL = 340;

export type Expansion = {
  /** the window's bounds with the panel open */
  bounds: Rect;
  /** how much wider the window became, and how far left it moved to fit */
  grew: number;
  shifted: number;
};

export function expand(win: Rect, work: Rect, o: { fixed?: boolean; panel?: number } = {}): Expansion {
  const want = o.panel ?? PANEL_WIDTH;
  if (o.fixed) return { bounds: win, grew: 0, shifted: 0 };
  const right = Math.max(0, work.x + work.width - (win.x + win.width));
  const toRight = Math.min(want, right);
  const left = Math.max(0, win.x - work.x);
  const shifted = Math.min(want - toRight, left);
  const grew = toRight + shifted;
  return { bounds: { x: win.x - shifted, y: win.y, width: win.width + grew, height: win.height }, grew, shifted };
}

/** The window's bounds with the panel closed again, from where it is now (it may have been moved or resized since). */
export function collapse(now: Rect, e: Expansion, minWidth: number): Rect {
  const width = Math.max(minWidth, now.width - e.grew);
  // put back where it was only if it hasn't been moved since
  const x = now.x === e.bounds.x ? now.x + e.shifted : now.x;
  return { x, y: now.y, width, height: now.height };
}

/** How wide the panel is inside a window whose content is `content` wide. */
export function panelWidth(content: number, want = PANEL_WIDTH): number {
  return Math.max(Math.min(MIN_PANEL, content), Math.min(want, content - MIN_TERMINAL));
}

/** Saved bounds, if they still land on a screen (a display may be gone since); else null. */
export function onScreen(b: Partial<Rect> | null | undefined, displays: Rect[], min = { width: 420, height: 240 }): Rect | null {
  if (!b || ![b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const r = b as Rect;
  if (r.width < min.width || r.height < min.height) return null;
  // enough of the title bar on some display to grab it
  const grab = displays.some((d) => r.x + r.width - 80 >= d.x && r.x + 80 <= d.x + d.width && r.y >= d.y - 10 && r.y + 40 <= d.y + d.height);
  if (!grab) return null;
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
}
