// wat is drawn, not rendered: every box, button and picture goes through rough.js so it looks
// inked by hand. Seeds come from what each drawing is and says (wordsOf), so nothing jitters
// between renders and nothing is redrawn because something else on the page changed.
//
// Motion has one idea: things are drawn in front of you. Outlines are inked stroke by stroke,
// highlighter hatching is scribbled in, and a press redraws the box. Ink that is already on the
// page never disappears to be drawn again: a box that changes its look (confirm, done, the
// yellow moving to the next button) keeps its outline and takes on the new look as the old one
// fades from on top of it, and new hatching is scribbled in. Reduced motion shows the finished
// drawing at once (styles.css shortens every animation to nothing).
//
// Speed: a seeded rough.js shape is a pure function of its inputs, so each one is generated once
// and kept (`shape`), and its SVG path strings are built once per shape (`pathsOf`). A screen that
// re-renders on every streamed token reuses both, and `Sketch` skips rendering when its shapes are
// the same. Boxes are measured by one shared ResizeObserver after the browser's own layout,
// never by reading geometry in the middle of a React commit (which forces an extra layout).
import { createContext, isValidElement, memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import rough from "roughjs";
import { cn } from "../cn";

const gen = rough.generator();
type Options = NonNullable<Parameters<typeof gen.path>[1]>;
export type Drawable = ReturnType<typeof gen.path>;
type PathInfo = ReturnType<typeof gen.toPaths>[number];

/**
 * Three pens and nothing in between: Excalidraw and tldraw look calm because they allow very few
 * widths. FINE draws details, strings and quiet outlines; PEN draws boxes, lines and pictures;
 * MARKER is for what matters most (the main button, the red pen, ticks). SWIPE is the highlighter,
 * a different tool.
 */
export const FINE = 1.2;
export const PEN = 1.6;
export const MARKER = 2.2;
export const SWIPE = 5;
/**
 * Two hands: STEADY for drawings and their details, LOOSE for boxes and quick pen marks. Small
 * things get a steadier hand on their own (calm), so a checkbox or a duck's eye never wobbles the
 * way a card does. Roughness 0 is a flat fill, not a hand.
 */
export const STEADY = 0.45;
export const LOOSE = 0.9;

/** Width and height of what a path draws, from its plain (roughness 0) outline. */
const extents = new Map<string, [number, number]>();
function pathExtent(d: string): [number, number] {
  let e = extents.get(d);
  if (e) return e;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const set of gen.path(d, { roughness: 0, seed: 1, disableMultiStroke: true }).sets)
    for (const op of set.ops)
      for (let i = 0; i + 1 < op.data.length; i += 2) {
        const x = op.data[i]!, y = op.data[i + 1]!;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  e = x1 >= x0 ? [x1 - x0, y1 - y0] : [0, 0];
  if (extents.size > 2000) extents.delete(extents.keys().next().value!);
  extents.set(d, e);
  return e;
}
function extent(kind: string, args: unknown[]): [number, number] {
  const n = args as number[];
  switch (kind) {
    case "rect": case "ellipse": case "arc": return [Math.abs(n[2]!), Math.abs(n[3]!)];
    case "circle": return [Math.abs(n[2]!), Math.abs(n[2]!)];
    case "line": return [Math.abs(n[2]! - n[0]!), Math.abs(n[3]! - n[1]!)];
    case "curve": case "linear": {
      const pts = args[0] as [number, number][];
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    }
    case "path": return pathExtent(args[0] as string);
    default: return [Infinity, Infinity];
  }
}
/**
 * Excalidraw's rule for a steady hand on small things: a shape keeps its roughness when it is big
 * both ways (20 by 50), round and at least 15 across, or a line at least 50 long. Anything smaller
 * is drawn at half the roughness, and a third under 10.
 */
function calm(kind: string, args: unknown[], o: Options): Options {
  const r = o.roughness ?? 1;
  if (!r) return o;
  const [w, h] = extent(kind, args);
  const big = Math.max(w, h), small = Math.min(w, h);
  const round = kind === "ellipse" || kind === "circle" || kind === "arc";
  const linear = kind === "line" || kind === "linear" || kind === "curve" || kind === "path";
  if ((small >= 20 && big >= 50) || (round && small >= 15) || (linear && big >= 50)) return o;
  return { ...o, roughness: Math.min(r / (big < 10 ? 3 : 2), 2.5) };
}

/**
 * Seeded shapes by their inputs, least recently used dropped first. A shape drawn without a seed
 * gets one from what it is, so nothing re-wobbles when it is drawn again.
 */
const shapes = new Map<string, Drawable>();
const SHAPES_MAX = 3000;
function shape(kind: string, args: unknown[], given: Options, make: (o: Options) => Drawable): Drawable {
  const o = calm(kind, args, given.seed ? given : { ...given, seed: seedOf(JSON.stringify([kind, args])) });
  const key = JSON.stringify([kind, args, o]);
  let d = shapes.get(key);
  if (d) shapes.delete(key);
  else d = make(o);
  shapes.set(key, d);
  if (shapes.size > SHAPES_MAX) shapes.delete(shapes.keys().next().value!);
  return d;
}
const paths = new WeakMap<Drawable, PathInfo[]>();
function pathsOf(d: Drawable): PathInfo[] {
  let p = paths.get(d);
  if (!p) paths.set(d, (p = gen.toPaths(d)));
  return p;
}
const roughPath = (d: string, o: Options) => shape("path", [d], o, (p) => gen.path(d, p));

export const INK = "var(--ink)";
export const HL = "var(--hl)";
export const RED = "var(--pen)";
export const OK = "var(--tick)";
/** Blue biro: whatever the keyboard adds to the page (the focus loop, the number badges) is in it. */
export const BIRO = "var(--biro)";
export const SOFT = "var(--ink-soft)";

export function seedOf(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 2147483647;
  return h || 1;
}
/**
 * The first words a drawing holds: its children's text and aria-labels, a few dozen characters at
 * most. What a box says (and what it is) picks its wobble, not where it sits in the tree, so
 * adding or moving something elsewhere on the page never redraws its ink.
 */
export function wordsOf(node: ReactNode, max = 48): string {
  let out = "";
  const walk = (n: ReactNode): void => {
    if (out.length >= max || n == null || typeof n === "boolean") return;
    if (typeof n === "string" || typeof n === "number") out += `${n} `;
    else if (Array.isArray(n)) n.forEach(walk);
    else if (isValidElement(n)) {
      const p = n.props as { children?: ReactNode; "aria-label"?: unknown };
      if (typeof p["aria-label"] === "string") out += `${p["aria-label"]} `;
      walk(p.children);
    }
  };
  walk(node);
  return out.trim().slice(0, max);
}

/** Seeds of the drawings on the page, and which variations of each are taken (useKeptSeed). */
const inUse = new Map<number, Set<number>>();

/**
 * A seed from what a drawing is (`role`) and the first words it shows, kept from then on: a
 * label that changes later ("Undo" becoming "Undoing") leaves the ink where it is. Until it has
 * words (a box mounted empty while text streams in) the seed comes from `fallback` and isn't kept.
 * A drawing that says just what another one on the page already says (three buttons that each
 * start as "Nothing selected") takes the next variation of it, in the order they appeared, so
 * twins aren't stamped from one hand. (Settled before the first paint: boxes measure after it.)
 */
function useKeptSeed(role: string, words: () => string, fallback = ""): number {
  const kept = useRef(0);
  let base = kept.current;
  if (!base) {
    const w = words();
    base = seedOf(`${role}|${w || fallback}`);
    if (w) kept.current = base;
  }
  const [nth, setNth] = useState(0);
  useLayoutEffect(() => {
    let taken = inUse.get(base);
    if (!taken) inUse.set(base, (taken = new Set()));
    let k = 0;
    while (taken.has(k)) k++;
    taken.add(k);
    setNth(k);
    return () => {
      taken.delete(k);
      if (!taken.size) inUse.delete(base);
    };
  }, [base]);
  return nth ? seedOf(`${base}#${nth}`) : base;
}

/** True for a moment after mount and after `key` changes: long enough to play a draw-on. */
export function useDrawOn(key: unknown = 0, ms = 1200): boolean {
  const [on, setOn] = useState(true);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else setOn(true);
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [key, ms]);
  return on;
}

export type SketchMotion = { animate?: boolean; delay?: number; stagger?: number; duration?: number };

/**
 * One curve and four lengths for everything that moves. A press answers in PRESS_MS, a change of
 * look takes CHANGE_MS, a stroke is drawn in DRAW_MS and the eraser takes ERASE_MS. Ease-out
 * throughout: it starts at speed, so whatever you pressed answers at once.
 */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const PRESS_MS = 120;
export const CHANGE_MS = 200;
export const DRAW_MS = 320;
export const ERASE_MS = 480;

/**
 * How fast things are drawn in a part of the page: `at` is added to every start, `time` stretches
 * the starts and the gaps between strokes, `length` stretches each stroke. A picture is squeezed in
 * just after the words above it while its screen arrives, and a kind of screen already seen today
 * is drawn in a third of the time.
 *
 * The context holds a function, asked when a drawing starts, so a pace can end (the arrival is
 * over) without re-rendering anything. A drawing keeps the pace it started with until it is done,
 * so a stroke under way never jumps.
 */
export type Pace = { at: number; time: number; length: number };
export const NORMAL_PACE: Pace = { at: 0, time: 1, length: 1 };
const PaceContext = createContext<() => Pace>(() => NORMAL_PACE);
export const PaceProvider = PaceContext.Provider;
export const usePaceSource = () => useContext(PaceContext);
/** The pace a drawing keeps from when `animate` turns on until it turns off. */
export function useKeptPace(animate: boolean): Pace {
  const now = useContext(PaceContext);
  const kept = useRef<Pace | null>(null);
  if (!animate) kept.current = null;
  else kept.current ??= now();
  return kept.current ?? NORMAL_PACE;
}
/** Start and length of a step under a pace. A stroke is never quicker than a flick of the pen. */
export const paced = (p: Pace) => ({
  at: (ms: number) => Math.round(p.at + ms * p.time),
  len: (ms: number) => Math.round(Math.max(90, ms * p.length)),
});

/**
 * Kinds of screen and picture already drawn today, kept across restarts. The second port screen
 * of the day doesn't need its full performance.
 */
const SEEN_KEY = "wat-seen-today";
export function seenToday(kind: string): boolean {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { day: string; kinds: string[] } | null;
    return !!v && v.day === new Date().toDateString() && v.kinds.includes(kind);
  } catch {
    return false;
  }
}
export function markSeen(kind: string) {
  try {
    const day = new Date().toDateString();
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { day: string; kinds: string[] } | null;
    const kinds = v?.day === day ? v.kinds : [];
    if (!kinds.includes(kind)) localStorage.setItem(SEEN_KEY, JSON.stringify({ day, kinds: [...kinds, kind].slice(-40) }));
  } catch {
    /* no storage: every screen gets its full draw */
  }
}
/** A third of the time, for what has been seen today. */
export const SEEN_PACE: Pace = { at: 0, time: 1 / 3, length: 1 / 3 };
/** How long a screen or picture counts as arriving, from when it first draws. */
export const ARRIVAL_MS = 1200;

/**
 * A picture inside a screen: while it arrives it waits a moment after the words above it, then
 * its whole performance (the box, the ghost, the duck, the question mark) is played in about
 * 0.4 s. Later drawings in it (after a fix) keep their own timing, so they stay in step with the
 * moves around them.
 */
export function ScenePace({ kind, children }: { kind: string; children: ReactNode }) {
  const state = useRef<{ from: number; pace: Pace } | null>(null);
  const get = useMemo(
    () => () => {
      const now = performance.now();
      if (!state.current) {
        const seen = seenToday(`scene:${kind}`);
        markSeen(`scene:${kind}`);
        const f = seen ? 1 / 3 : 1;
        state.current = { from: now, pace: { at: 80 * f, time: 0.25 * f, length: 0.6 * f } };
      }
      return now - state.current.from < ARRIVAL_MS ? state.current.pace : NORMAL_PACE;
    },
    [kind],
  );
  return <PaceProvider value={get}>{children}</PaceProvider>;
}

/** Draw-on animations, as named in styles.css. */
const DRAW_ON = new Set(["wat-draw", "wat-fade", "wat-land"]);
/** Finish every stroke still being drawn in `el` at once (a click while a screen draws). */
export function finishDrawing(el: Element | null) {
  if (!el || typeof el.getAnimations !== "function") return;
  for (const a of el.getAnimations({ subtree: true })) {
    const name = (a as Animation & { animationName?: string }).animationName;
    if (!name || !DRAW_ON.has(name) || a.playState === "finished") continue;
    try {
      a.finish();
    } catch {
      /* one that never ends */
    }
  }
}

/**
 * Turn rough.js drawables into <path>s. Colours are CSS variables, so they go in style.
 * With `animate`, strokes are drawn on in order and a solid fill comes in once the outline
 * around it is mostly drawn, the way you'd colour in a shape after inking it.
 */
type SketchProps = { shapes: Drawable[]; className?: string; style?: CSSProperties } & SketchMotion;
const sameSketch = (a: SketchProps, b: SketchProps) =>
  a.className === b.className && a.style === b.style && a.animate === b.animate && a.delay === b.delay && a.stagger === b.stagger && a.duration === b.duration &&
  (a.shapes === b.shapes || (a.shapes.length === b.shapes.length && a.shapes.every((s, i) => s === b.shapes[i])));
/**
 * The gallery's frozen renders (html[data-still], evals/visual.cjs) show every stroke drawn, never
 * drawing: the last frame of a draw-on is the plain path, and a render must not depend on whether a
 * box's draw-on timer happened to fire before the screenshot (under load it sometimes hadn't).
 */
export const still = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");
export const Sketch = memo(function Sketch({ shapes, className, style, animate: wanted, delay = 0, stagger = 50, duration = DRAW_MS }: SketchProps) {
  const animate = !!wanted && !still();
  const pace = paced(useKeptPace(animate));
  return (
    <g className={className} style={style}>
      {shapes.flatMap((s, i) => {
        const at = pace.at(delay + i * stagger);
        const len = pace.len(duration);
        return pathsOf(s).map((p, j) => {
          const filled = !!p.fill && p.fill !== "none";
          const motion: CSSProperties = !animate
            ? {}
            : filled
              ? { opacity: 0, animation: `wat-fade ${pace.len(CHANGE_MS)}ms ${EASE_OUT} ${at + Math.round(len * 0.6)}ms forwards` }
              : { strokeDasharray: 1, strokeDashoffset: 1, animation: `wat-draw ${len}ms ${EASE_OUT} ${at}ms forwards` };
          return (
            <path
              key={`${i}-${j}`}
              d={p.d}
              pathLength={animate && !filled ? 1 : undefined}
              style={{ stroke: p.stroke, strokeWidth: p.strokeWidth, fill: filled ? p.fill : "none", ...motion }}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        });
      })}
    </g>
  );
}, sameSketch);

const opts = (base: Options, o: Options): Options => ({ ...base, ...o });
const LINE: Options = { stroke: INK, strokeWidth: PEN, roughness: LOOSE };
export const draw = {
  path: (d: string, o: Options = {}) => roughPath(d, opts({ ...LINE, bowing: 1 }, o)),
  line: (x1: number, y1: number, x2: number, y2: number, o: Options = {}) => shape("line", [x1, y1, x2, y2], opts(LINE, o), (p) => gen.line(x1, y1, x2, y2, p)),
  rect: (x: number, y: number, w: number, h: number, o: Options = {}) => shape("rect", [x, y, w, h], opts(LINE, o), (p) => gen.rectangle(x, y, w, h, p)),
  ellipse: (x: number, y: number, w: number, h: number, o: Options = {}) => shape("ellipse", [x, y, w, h], opts(LINE, o), (p) => gen.ellipse(x, y, w, h, p)),
  circle: (x: number, y: number, d: number, o: Options = {}) => shape("circle", [x, y, d], opts(LINE, o), (p) => gen.circle(x, y, d, p)),
  curve: (pts: [number, number][], o: Options = {}) => shape("curve", [pts], opts(LINE, o), (p) => gen.curve(pts, p)),
  linear: (pts: [number, number][], o: Options = {}) => shape("linear", [pts], opts(LINE, o), (p) => gen.linearPath(pts, p)),
};

export function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
}

/**
 * Every measured element, watched by one ResizeObserver. Its callback runs once per frame after the
 * browser's own layout and before paint: all sizes are read first (layout is already clean, so
 * reading costs nothing), then every changed box is set in one synchronous React commit, so the
 * outlines are in the same frame as what they outline.
 */
type Measure = () => (() => void) | null;
const measured = new Map<Element, Measure>();
let observer: ResizeObserver | null = null;
function watchBox(el: Element, measure: Measure): () => void {
  observer ??= new ResizeObserver((entries) => {
    const updates: (() => void)[] = [];
    for (const e of entries) {
      const u = measured.get(e.target)?.();
      if (u) updates.push(u);
    }
    if (updates.length) flushSync(() => updates.forEach((u) => u()));
  });
  measured.set(el, measure);
  // offsetWidth/offsetHeight are the border box, so watch that, not the content box.
  observer.observe(el, { box: "border-box" });
  return () => {
    measured.delete(el);
    observer?.unobserve(el);
  };
}

/**
 * Things that appear together are drawn top to bottom: the first one measured in a screen starts
 * a burst, and whatever else appears in it within 300 ms waits by how far below the burst's first
 * thing it sits. A button that turns up on its own later (a second step offered after the first
 * worked) is drawn at once, not after a wait set by where it happens to be on the page.
 */
const bursts = new WeakMap<Element, { at: number; top: number }>();
function drawDelay(el: Element): number {
  const scroller = el.closest("main");
  const top = el.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);
  const scope = el.closest("[data-screen]") ?? scroller ?? el.ownerDocument.body;
  const now = performance.now();
  let b = bursts.get(scope);
  if (!b || now - b.at > 300) bursts.set(scope, (b = { at: now, top }));
  return Math.round(Math.min(340, Math.max(0, top - b.top)));
}

/** Size of an element, plus how long it waits to be drawn (later things in a burst are drawn later). */
function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ w: 0, h: 0, delay: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last = { w: 0, h: 0 };
    let delay = -1;
    return watchBox(el, () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w === last.w && h === last.h) return null;
      last = { w, h };
      if (delay < 0 && w) delay = drawDelay(el);
      const d = Math.max(0, delay);
      return () => setBox((b) => (b.w === w && b.h === h ? b : { w, h, delay: b.w ? b.delay : d }));
    });
  }, []);
  return [ref, box] as const;
}

/**
 * Boxes that just left the page. A box that takes one's place in the same moment, at the same
 * size (a button remounted with a new key), carries on from its ink instead of being drawn from
 * nothing. Kept for a few frames only, so a box that comes along later is drawn as new.
 */
type Left = { w: number; h: number; radius: number; at: number; shapes: Drawable[] };
let leftBoxes: Left[] = [];
const TAKE_OVER_MS = 120;
function takeOver(w: number, h: number, radius: number): Drawable[] | null {
  const now = performance.now();
  leftBoxes = leftBoxes.filter((l) => now - l.at < TAKE_OVER_MS);
  const i = leftBoxes.findIndex((l) => l.radius === radius && Math.abs(l.w - w) <= 2 && Math.abs(l.h - h) <= 2);
  if (i < 0) return null;
  return leftBoxes.splice(i, 1)[0]!.shapes;
}

/** How long a box's first draw-on can take: the latest delay, the outline, then the hatch. */
const DRAW_ON_MS = 1000;

export type InkBoxProps = {
  as?: "div" | "span" | "button" | "li" | "label" | "section";
  /** hatch = scribbled fill in `tone`; wash = flat tint; none = outline only. */
  fill?: "hatch" | "wash" | "none";
  tone?: string;
  stroke?: string;
  weight?: number;
  radius?: number;
  dashed?: boolean;
  outline?: boolean;
  seed?: number;
  /** Draw the box on when it first appears, and ease from one look to the next. Default true. */
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Record<string, unknown>;

/**
 * A hand-inked box. The outline is an SVG sized to the element, so content lays out normally.
 *
 * It is drawn on once, when it first appears (outline, then wash, then hatching). After that its
 * ink stays: a new look (a button armed, done, or made the yellow one) is drawn under the old one
 * at once while the old one fades from on top, so the outline is never missing for a frame, and
 * hatching that wasn't there before is scribbled in. A box that replaces one of the same size in
 * the same moment (a remount) picks up from the old box's ink the same way.
 */
export function InkBox({ as = "div", fill = "none", tone = HL, stroke = INK, weight = PEN, radius = 10, dashed, outline = true, seed, animate = true, className, style, children, onPointerDown, ...rest }: InkBoxProps) {
  // What it says: its label, its title (four "Stop" buttons in a list differ by what each stops), its text.
  const said = [rest["aria-label"], rest.title].map((x) => (typeof x === "string" ? x : null));
  const auto = useKeptSeed(`box|${as}|${rest.role ?? ""}`, () => wordsOf([...said, children]), className);
  // Pressing a drawn button redraws it, so it looks freshly inked under your finger.
  const [press, setPress] = useState(0);
  const s = (seed ?? auto) + press * 7919;
  const [ref, { w, h, delay }] = useBox<HTMLElement>();
  const look = `${fill}|${tone}|${stroke}|${dashed}|${weight}|${outline}`;
  // The outline (and a flat wash) first, so the box is drawn, then scribbled in.
  const { base, hatch } = useMemo(() => {
    const base: Drawable[] = [];
    const hatch: Drawable[] = [];
    if (!w || !h) return { base, hatch };
    const d = roundRect(1.5, 1.5, w - 3, h - 3, radius);
    if (outline) base.push(roughPath(d, { seed: s, roughness: LOOSE, bowing: 0.8, stroke, strokeWidth: weight, strokeLineDash: dashed ? [5, 5] : undefined }));
    if (fill === "wash") base.push(roughPath(d, { seed: s, roughness: 0, stroke: "none", fill: tone, fillStyle: "solid" }));
    if (fill === "hatch") {
      hatch.push(roughPath(d, { seed: s, roughness: 0, stroke: "none", fill: "var(--fill-wash)", fillStyle: "solid" }));
      // The same highlighter by day and at night; what is written on it takes --on-fill. Its strokes
      // and the gaps between them follow the outline's pen, as Excalidraw ties them.
      hatch.push(roughPath(roundRect(5, 5, w - 10, h - 10, radius), { seed: s, roughness: STEADY, stroke: "none", fill: tone === HL ? "var(--fill-hatch)" : tone, fillStyle: "hachure", hachureGap: weight * 2.5, hachureAngle: -52, fillWeight: weight * 1.2 }));
    }
    return { base, hatch };
  }, [w, h, fill, tone, stroke, weight, radius, dashed, outline, s]);

  // First appearance: drawn on, for as long as that takes. Measured from the first frame the box
  // has a size, so a box that stays hidden for a while is still drawn when it shows.
  const sized = w > 0 && h > 0;
  const [drawnOn, setDrawnOn] = useState(!animate);
  // Looks fading out from on top of the current one (oldest first), and whether the current
  // look's hatching is new (scribbled in) rather than taking over from hatching already there.
  // (each at the size it was drawn for)
  const [fading, setFading] = useState<{ n: number; shapes: Drawable[]; w: number; h: number }[]>([]);
  const [scribble, setScribble] = useState(0);
  const painted = useRef<{ look: string; shapes: Drawable[]; w: number; h: number } | null>(null);
  const fades = useRef(0);
  useLayoutEffect(() => {
    if (!sized) return;
    const shapes = [...base, ...hatch];
    const was = painted.current;
    painted.current = { look, shapes, w, h };
    if (!animate) return;
    if (!was) {
      // A box that takes the place of one that just left, at its size, carries on from its ink.
      const from = takeOver(w, h, radius);
      if (!from) return;
      setDrawnOn(true);
      setFading((f) => [...f.slice(-2), { n: ++fades.current, shapes: from, w, h }]);
      if (hatch.length && !from.some((d) => d.options.fillStyle === "hachure")) setScribble((n) => n + 1);
      return;
    }
    if (was.look === look) return;
    setDrawnOn(true);
    setFading((f) => [...f.slice(-2), { n: ++fades.current, shapes: was.shapes, w: was.w, h: was.h }]);
    if (hatch.length && !was.look.startsWith("hatch")) setScribble((n) => n + 1);
    // (base and hatch follow w, h and look; only a new look starts a fade)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, sized, base, hatch]);
  useEffect(() => {
    if (!sized || drawnOn) return;
    const t = setTimeout(() => setDrawnOn(true), DRAW_ON_MS);
    return () => clearTimeout(t);
  }, [sized, drawnOn]);
  // Leaving: the next box to take this one's place (same size, same moment) starts from this ink.
  const last = useRef({ w, h, radius });
  last.current = { w, h, radius };
  useLayoutEffect(
    () => () => {
      const p = painted.current;
      if (!p?.shapes.length) return;
      leftBoxes.push({ ...last.current, at: performance.now(), shapes: p.shapes });
      if (leftBoxes.length > 12) leftBoxes.shift();
    },
    [],
  );
  const drawing = animate && !drawnOn;
  const scribbling = useDrawOn(scribble, 800) && scribble > 0;
  const Comp = as as "div";
  return (
    <Comp
      ref={ref as never}
      className={cn("relative isolate", className)}
      style={style}
      data-fill={fill === "none" ? undefined : fill}
      onPointerDown={(e: React.PointerEvent) => {
        if (as === "button" || as === "label") setPress((n) => n + 1);
        (onPointerDown as ((e: React.PointerEvent) => void) | undefined)?.(e);
      }}
      {...rest}
    >
      <svg className="pointer-events-none absolute inset-0 -z-10 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={base} animate={drawing} delay={delay} stagger={60} />
        {hatch.length > 0 && (
          <Sketch key={scribble} shapes={hatch} animate={drawing || scribbling} delay={drawing ? delay + 120 : 0} stagger={60} />
        )}
        {/* the look it had, on top, fading: what's under it is already the new look. A box that
            changes size as it changes look (a question asked, then answered) fades its old look
            out at its new size, so the old ink never lies over what is beside it. */}
        {fading.map((f) => (
          <svg
            key={f.n}
            className="wat-ghost"
            width="100%"
            height="100%"
            viewBox={f.w !== w || f.h !== h ? `0 0 ${f.w} ${f.h}` : undefined}
            preserveAspectRatio="none"
            overflow="visible"
          >
            <g
              style={{ animation: `wat-fade-out ${CHANGE_MS}ms ${EASE_OUT} forwards` }}
              onAnimationEnd={(e) => e.target === e.currentTarget && setFading((all) => all.filter((x) => x.n !== f.n))}
            >
              <Sketch shapes={f.shapes} />
            </g>
          </svg>
        ))}
      </svg>
      {children}
    </Comp>
  );
}

/** A felt-tip swipe under a few words. */
export function Underline({ children, color = HL, className }: { children: ReactNode; color?: string; className?: string }) {
  const s = useKeptSeed("underline", () => wordsOf(children));
  const [ref, { w, h, delay }] = useBox<HTMLSpanElement>();
  const drawing = useDrawOn(color);
  const shapes = useMemo(() => (w ? [draw.line(0, h - 3, w, h - 4, { seed: s, roughness: 1.4, stroke: color, strokeWidth: SWIPE })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative isolate inline-block", className)}>
      <svg className="pointer-events-none absolute inset-0 -z-10 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate={drawing} delay={delay + 120} />
      </svg>
      {children}
    </span>
  );
}

/** A pen stroke struck through text, drawn on when it appears. */
export function Strike({ children, color = RED, delay = 0, className }: { children: ReactNode; color?: string; delay?: number; className?: string }) {
  const s = useKeptSeed("strike", () => wordsOf(children));
  const [ref, { w, h }] = useBox<HTMLSpanElement>();
  const shapes = useMemo(() => (w ? [draw.line(-4, h * 0.58, w + 4, h * 0.48, { seed: s, roughness: LOOSE, bowing: 2, stroke: color, strokeWidth: MARKER })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative inline-block max-w-full", className)}>
      {children}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate delay={delay} stagger={140} />
      </svg>
    </span>
  );
}

/**
 * The pen's loop around a w×h run of words: an oval squared off just enough (a superellipse)
 * that it clears the first and last letters, however long the run, gone round a little more
 * than once so the ends overlap the way a quick pen loop does. A plain ellipse round a long
 * phrase cuts through the letters at both ends. What has to clear is the ink of the letters,
 * not the empty corners of their line box, so the loop stays close: off the words beside it
 * and the line above.
 */
export function loopAround(w: number, h: number): [number, number][] {
  const a = w / 2 + 4;
  const b = h / 2 + 2.5;
  // where the letters' ink ends: the run's ends, and a little inside the line's height
  const gx = w / 2 - 1;
  const gy = Math.max(3, h / 2 - 5);
  let n = 2;
  while (n < 4 && (gx / a) ** n + (gy / b) ** n > 0.95) n += 0.25;
  const steps = 36;
  // Starts (and so overlaps) up at the top left, over the word: an overlap at the side reached
  // out into the "(" or quote glued to a circled word.
  const start = Math.PI * 1.22;
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = start + Math.PI * 2 * 1.08 * (i / steps);
    const c = Math.cos(t);
    const s = Math.sin(t);
    // opens out a little as it goes round, so the overlap sits just outside where it started
    // (no further than the 7px either side of a circled word, wobble included)
    const k = i / steps;
    pts.push([w / 2 + (a + 2.5 * k) * Math.sign(c) * Math.abs(c) ** (2 / n), h / 2 + (b + 2 * k) * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  return pts;
}

/** The red-pen ring a reviewer draws around the one thing that matters. */
export function PenCircle({ children, color = RED, className }: { children: ReactNode; color?: string; className?: string }) {
  const s = useKeptSeed("ring", () => wordsOf(children));
  const [ref, { w, h, delay }] = useBox<HTMLSpanElement>();
  const drawing = useDrawOn(color, 1600);
  const shapes = useMemo(() => (w ? [draw.curve(loopAround(w, h), { seed: s, roughness: LOOSE, bowing: 1, stroke: color, strokeWidth: MARKER })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative inline-block", className)}>
      {children}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate={drawing} delay={delay} />
      </svg>
    </span>
  );
}

export function Tick({ size = 18, color = OK, className }: { size?: number; color?: string; className?: string }) {
  const s = seedOf(`tick|${size}`);
  const drawing = useDrawOn(color);
  const shapes = useMemo(() => [draw.linear([[3, 11], [8, 16], [17, 4]], { seed: s, roughness: LOOSE, stroke: color, strokeWidth: MARKER })], [s, color]);
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={cn("inline-block shrink-0 overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} animate={drawing} />
    </svg>
  );
}

/** A tip's mark: three quick pen strokes, in the text's own colour. */
export function Asterisk({ size = 14, className }: { size?: number; className?: string }) {
  const s = seedOf(`asterisk|${size}`);
  const shapes = useMemo(() => {
    const o = { seed: s, roughness: LOOSE, stroke: "currentColor", strokeWidth: MARKER };
    return [draw.linear([[10, 3], [10, 17]], o), draw.linear([[4, 6.5], [16, 13.5]], { ...o, seed: s + 1 }), draw.linear([[4, 13.5], [16, 6.5]], { ...o, seed: s + 2 })];
  }, [s]);
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={cn("inline-block shrink-0 overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A hand-drawn checkbox mark; the real <input> sits on top for keyboard and screen readers. */
export function InkCheck({ checked, onChange, label, disabled }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  const s = useKeptSeed("check", () => label);
  const ticking = useDrawOn(checked, 600);
  // Toggled since it mounted. A box that mounts ticked (a row revealed or redrawn) and then
  // re-renders within useDrawOn's window must not draw its tick on again.
  const mounted = useRef(checked);
  const toggled = useRef(false);
  if (checked !== mounted.current) toggled.current = true;
  const box = useMemo(() => [roughPath(roundRect(2, 2, 16, 16, 4), { seed: s, roughness: LOOSE, stroke: INK, strokeWidth: PEN, fill: checked ? HL : undefined, fillStyle: "solid" })], [s, checked]);
  // One tick, in two inks: dark where it crosses the yellow fill (light ink on yellow is hard to
  // see), and the page's own ink where its flick runs out past the box (dark ink there vanishes
  // into the night page). In light mode the two are the same ink.
  const mark = useMemo(() => {
    if (!checked) return { page: [], fill: [] };
    const pts: [number, number][] = [[5, 10], [9, 14], [18, 2]];
    return {
      page: [draw.linear(pts, { seed: s, roughness: STEADY, stroke: INK, strokeWidth: MARKER })],
      fill: [draw.linear(pts, { seed: s, roughness: STEADY, stroke: "#262a33", strokeWidth: MARKER })],
    };
  }, [s, checked]);
  const clip = "wat-ck" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const tickOn = ticking && toggled.current;
  return (
    <span className={cn("relative inline-block size-5 shrink-0", disabled && "opacity-40")}>
      <svg viewBox="0 0 20 20" className="size-5 overflow-visible" aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <path d={roundRect(2.6, 2.6, 14.8, 14.8, 3.6)} />
          </clipPath>
        </defs>
        <Sketch shapes={box} />
        {/* only a tick the user just made is drawn on; ticks that were already there just show */}
        <Sketch shapes={mark.page} animate={tickOn} duration={CHANGE_MS} />
        <g clipPath={`url(#${clip})`}>
          <Sketch shapes={mark.fill} animate={tickOn} duration={CHANGE_MS} />
        </g>
      </svg>
      {/* Its focus is the panel's drawn loop (FocusLoop), around the whole row. */}
      <input type="checkbox" className="absolute inset-0 size-full cursor-default opacity-0" checked={checked} onChange={onChange} aria-label={label} disabled={disabled} />
    </span>
  );
}

/**
 * The keyboard's focus, drawn: a blue biro loop around the focused thing. The parent sizes and
 * moves it (it glides from row to row); the stroke keeps its weight while it stretches, and is
 * inked on when it first appears.
 */
export const FocusLoop = memo(function FocusLoop({ w, h, radius = 10, animate }: { w: number; h: number; radius?: number; animate?: boolean }) {
  const shapes = useMemo(
    () => (w > 4 && h > 4 ? [roughPath(roundRect(1.5, 1.5, w - 3, h - 3, Math.min(radius, h / 2 - 2)), { seed: 909, roughness: LOOSE, bowing: 1.1, stroke: BIRO, strokeWidth: MARKER })] : []),
    [w, h, radius],
  );
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="size-full overflow-visible [&_path]:[vector-effect:non-scaling-stroke]" aria-hidden="true">
      <Sketch shapes={shapes} animate={animate} duration={CHANGE_MS} />
    </svg>
  );
});

/** A circled number in blue biro: the key that presses the button it sits on. */
export const KeyBadge = memo(function KeyBadge({ n }: { n: number }) {
  const shapes = useMemo(() => [draw.circle(11, 11, 18.5, { seed: 70 + n, roughness: LOOSE, stroke: BIRO, strokeWidth: PEN, fill: "var(--paper)", fillStyle: "solid" })], [n]);
  return (
    <svg viewBox="0 0 22 22" width={22} height={22} className="block overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} animate duration={CHANGE_MS} stagger={0} />
      <text x="11" y="15.4" textAnchor="middle" style={{ fontFamily: "var(--font-sans)", fontSize: 12.5, fontWeight: 700, fill: BIRO }}>{n}</text>
    </svg>
  );
});

/** A pencil going round and round: the drawn spinner. */
export function Scribble({ size = 16, color = INK, className }: { size?: number; color?: string; className?: string }) {
  const shapes = useMemo(() => {
    const o: Options = { seed: 3, roughness: LOOSE, stroke: color, strokeWidth: MARKER };
    return [shape("arc", [10, 10, 14, 14, 0.3, Math.PI * 1.6, false], o, (p) => gen.arc(10, 10, 14, 14, 0.3, Math.PI * 1.6, false, p))];
  }, [color]);
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={cn("inline-block shrink-0 animate-spin overflow-visible [animation-duration:700ms]", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/**
 * A pencil line standing in for text that is still being written. Its seed comes from its size (or
 * `seed`), not from where it sits in the tree, so the same loading line looks the same wherever it
 * is drawn: the panel's skeleton and the screen's own copy of it hand over without a change. One
 * firm stroke: a doubled sketch line this thin and long splits into two and reads as a loop.
 */
export function InkSkeleton({ w = "100%", h = 12, seed, className }: { w?: number | string; h?: number; seed?: number; className?: string }) {
  const s = seed ?? seedOf(`skeleton${w}x${h}`);
  const [ref, { w: px }] = useBox<HTMLSpanElement>();
  const weight = Math.max(3, Math.min(h * 0.55, 10));
  const shapes = useMemo(
    () => (px ? [draw.line(weight / 2, h / 2, px - weight / 2, h / 2 + 1, { seed: s, roughness: LOOSE, bowing: 1.2, stroke: "color-mix(in srgb, var(--ink-soft) 30%, transparent)", strokeWidth: weight, disableMultiStroke: true })] : []),
    [px, h, s, weight],
  );
  return (
    <span ref={ref} className={cn("block animate-pulse", className)} style={{ width: w, height: h }} aria-hidden="true">
      <svg className="size-full overflow-visible"><Sketch shapes={shapes} animate /></svg>
    </span>
  );
}

/** A dashed pencil box where a button or picture is about to be. */
export function InkPlaceholder({ seed = 404, className }: { seed?: number; className?: string }) {
  // (a fixed seed, like InkSkeleton's: the same placeholder looks the same wherever it is drawn)
  return <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={FINE} radius={12} seed={seed} className={cn("animate-pulse", className)} aria-hidden="true" />;
}

/**
 * The return key's arrow, drawn: the bundled fonts don't have "↵", so as text it came from
 * whatever font the OS had. Sized to the text around it and inked in its colour. `label` gives it
 * a name for screen readers where it stands for the key (a keycap); otherwise it is decoration.
 */
export const ReturnKey = memo(function ReturnKey({ label, className }: { label?: string; className?: string }) {
  const shapes = useMemo(
    () => [
      draw.path("M16 4.5V10.4Q16 13 13.4 13H4.8", { seed: 21, roughness: STEADY, bowing: 0.5, stroke: "currentColor", strokeWidth: PEN, disableMultiStroke: true }),
      draw.path("M8.6 9.2L4.6 13L8.6 16.8", { seed: 22, roughness: STEADY, bowing: 0.3, stroke: "currentColor", strokeWidth: PEN, disableMultiStroke: true }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 20 20" className={cn("inline-block size-[1.15em] shrink-0 overflow-visible align-[-0.22em]", className)} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <Sketch shapes={shapes} />
    </svg>
  );
});
