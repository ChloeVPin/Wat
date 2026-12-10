// wat is drawn, not rendered: every box, button and picture goes through rough.js so it looks
// inked by hand. Seeds are fixed per element so nothing jitters between renders.
//
// Motion has one idea: things are drawn in front of you. Outlines are inked stroke by stroke,
// highlighter hatching is scribbled in, a press redraws the box, and anything that changes
// state (confirm, done, picked) is drawn again rather than faded. Reduced motion shows the
// finished drawing at once (styles.css shortens every animation to nothing).
//
// Speed: a seeded rough.js shape is a pure function of its inputs, so each one is generated once
// and kept (`shape`), and its SVG path strings are built once per shape (`pathsOf`). A screen that
// re-renders on every streamed token reuses both, and `Sketch` skips rendering when its shapes are
// the same. Boxes are measured by one shared ResizeObserver after the browser's own layout,
// never by reading geometry in the middle of a React commit (which forces an extra layout).
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import rough from "roughjs";
import { cn } from "cn";

const gen = rough.generator();
type Options = NonNullable<Parameters<typeof gen.path>[1]>;
export type Drawable = ReturnType<typeof gen.path>;
type PathInfo = ReturnType<typeof gen.toPaths>[number];

/** Seeded shapes by their inputs, least recently used dropped first. Unseeded ones are random by design and never kept. */
const shapes = new Map<string, Drawable>();
const SHAPES_MAX = 3000;
function shape(kind: string, args: unknown[], o: Options, make: () => Drawable): Drawable {
  if (!o.seed) return make();
  const key = JSON.stringify([kind, args, o]);
  let d = shapes.get(key);
  if (d) shapes.delete(key);
  else d = make();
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
const roughPath = (d: string, o: Options) => shape("path", [d], o, () => gen.path(d, o));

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
export function useSeed(): number {
  const id = useId();
  return useMemo(() => seedOf(id), [id]);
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
 * Turn rough.js drawables into <path>s. Colours are CSS variables, so they go in style.
 * With `animate`, strokes are drawn on in order and solid fills fade in behind them.
 */
type SketchProps = { shapes: Drawable[]; className?: string; style?: CSSProperties } & SketchMotion;
const sameSketch = (a: SketchProps, b: SketchProps) =>
  a.className === b.className && a.style === b.style && a.animate === b.animate && a.delay === b.delay && a.stagger === b.stagger && a.duration === b.duration &&
  (a.shapes === b.shapes || (a.shapes.length === b.shapes.length && a.shapes.every((s, i) => s === b.shapes[i])));
export const Sketch = memo(function Sketch({ shapes, className, style, animate, delay = 0, stagger = 50, duration = 260 }: SketchProps) {
  return (
    <g className={className} style={style}>
      {shapes.flatMap((s, i) =>
        pathsOf(s).map((p, j) => {
          const filled = !!p.fill && p.fill !== "none";
          const at = delay + i * stagger;
          const motion: CSSProperties = !animate
            ? {}
            : filled
              ? { opacity: 0, animation: `wat-fade ${duration}ms ease-out ${at}ms forwards` }
              : { strokeDasharray: 1, strokeDashoffset: 1, animation: `wat-draw ${duration}ms cubic-bezier(0.4, 0.1, 0.3, 1) ${at}ms forwards` };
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
        }),
      )}
    </g>
  );
}, sameSketch);

const opts = (base: Options, o: Options): Options => ({ ...base, ...o });
const LINE: Options = { stroke: INK, strokeWidth: 1.6, roughness: 0.9 };
const ROUND: Options = { stroke: INK, strokeWidth: 1.6, roughness: 0.8 };
export const draw = {
  path: (d: string, o: Options = {}) => roughPath(d, opts({ ...LINE, bowing: 1 }, o)),
  line: (x1: number, y1: number, x2: number, y2: number, o: Options = {}) => {
    const p = opts(LINE, o);
    return shape("line", [x1, y1, x2, y2], p, () => gen.line(x1, y1, x2, y2, p));
  },
  rect: (x: number, y: number, w: number, h: number, o: Options = {}) => {
    const p = opts(LINE, o);
    return shape("rect", [x, y, w, h], p, () => gen.rectangle(x, y, w, h, p));
  },
  ellipse: (x: number, y: number, w: number, h: number, o: Options = {}) => {
    const p = opts(ROUND, o);
    return shape("ellipse", [x, y, w, h], p, () => gen.ellipse(x, y, w, h, p));
  },
  circle: (x: number, y: number, d: number, o: Options = {}) => {
    const p = opts(ROUND, o);
    return shape("circle", [x, y, d], p, () => gen.circle(x, y, d, p));
  },
  curve: (pts: [number, number][], o: Options = {}) => {
    const p = opts(ROUND, o);
    return shape("curve", [pts], p, () => gen.curve(pts, p));
  },
  linear: (pts: [number, number][], o: Options = {}) => {
    const p = opts(ROUND, o);
    return shape("linear", [pts], p, () => gen.linearPath(pts, p));
  },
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

/** Size of an element, plus how far down the screen it sits (later things are drawn later). */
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
      if (delay < 0 && w) {
        const scroller = el.closest("main");
        const top = el.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0);
        delay = Math.round(Math.min(320, Math.max(0, top) * 0.4));
      }
      const d = Math.max(0, delay);
      return () => setBox((b) => (b.w === w && b.h === h ? b : { w, h, delay: b.w ? b.delay : d }));
    });
  }, []);
  return [ref, box] as const;
}

export type InkBoxProps = {
  as?: "div" | "button" | "li" | "label" | "section";
  /** hatch = scribbled fill in `tone`; wash = flat tint; none = outline only. */
  fill?: "hatch" | "wash" | "none";
  tone?: string;
  stroke?: string;
  weight?: number;
  radius?: number;
  dashed?: boolean;
  outline?: boolean;
  seed?: number;
  /** Draw the box on when it appears and whenever its look changes. Default true. */
  animate?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Record<string, unknown>;

/** A hand-inked box. The outline is an SVG sized to the element, so content lays out normally. */
export function InkBox({ as = "div", fill = "none", tone = HL, stroke = INK, weight = 1.6, radius = 10, dashed, outline = true, seed, animate = true, className, style, children, onPointerDown, ...rest }: InkBoxProps) {
  const auto = useSeed();
  // Pressing a drawn button redraws it, so it looks freshly inked under your finger.
  const [press, setPress] = useState(0);
  const s = (seed ?? auto) + press * 7919;
  const [ref, { w, h, delay }] = useBox<HTMLElement>();
  const look = `${fill}|${tone}|${stroke}|${dashed}|${weight}`;
  const drawing = useDrawOn(look) && animate;
  // Outline first so the box is drawn, then scribbled in.
  const ordered = useMemo(() => {
    if (!w || !h) return [];
    const d = roundRect(1.5, 1.5, w - 3, h - 3, radius);
    const out: Drawable[] = [];
    if (outline) out.push(roughPath(d, { seed: s, roughness: 0.9, bowing: 0.8, stroke, strokeWidth: weight, strokeLineDash: dashed ? [5, 5] : undefined }));
    if (fill === "wash") out.push(roughPath(d, { seed: s, roughness: 0, stroke: "none", fill: tone, fillStyle: "solid" }));
    if (fill === "hatch") {
      out.push(roughPath(d, { seed: s, roughness: 0, stroke: "none", fill: "var(--hl-wash)", fillStyle: "solid" }));
      // Highlighter yellow is softened in dark mode (--hl-hatch) so light text on it stays readable.
      out.push(roughPath(roundRect(5, 5, w - 10, h - 10, radius), { seed: s, roughness: 0.5, stroke: "none", fill: tone === HL ? "var(--hl-hatch)" : tone, fillStyle: "hachure", hachureGap: 5.5, hachureAngle: -52, fillWeight: 2.6 }));
    }
    return out;
  }, [w, h, fill, tone, stroke, weight, radius, dashed, outline, s]);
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
        <Sketch shapes={ordered} animate={drawing} delay={delay} stagger={120} duration={fill === "hatch" ? 340 : 260} />
      </svg>
      {children}
    </Comp>
  );
}

/** A felt-tip swipe under a few words. */
export function Underline({ children, color = HL, className }: { children: ReactNode; color?: string; className?: string }) {
  const s = useSeed();
  const [ref, { w, h, delay }] = useBox<HTMLSpanElement>();
  const drawing = useDrawOn(color);
  const shapes = useMemo(() => (w ? [draw.line(0, h - 3, w, h - 4, { seed: s, roughness: 1.4, stroke: color, strokeWidth: 5 })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative isolate inline-block", className)}>
      <svg className="pointer-events-none absolute inset-0 -z-10 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate={drawing} delay={delay + 120} duration={320} />
      </svg>
      {children}
    </span>
  );
}

/** The red-pen ring a reviewer draws around the one thing that matters. */
/** A pen stroke struck through text, drawn on when it appears. */
export function Strike({ children, color = RED, delay = 0, className }: { children: ReactNode; color?: string; delay?: number; className?: string }) {
  const s = useSeed();
  const [ref, { w, h }] = useBox<HTMLSpanElement>();
  const shapes = useMemo(() => (w ? [draw.line(-4, h * 0.58, w + 4, h * 0.48, { seed: s, roughness: 1.1, bowing: 2, stroke: color, strokeWidth: 2.6 })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative inline-block max-w-full", className)}>
      {children}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate delay={delay} stagger={140} duration={300} />
      </svg>
    </span>
  );
}

export function PenCircle({ children, color = RED, className }: { children: ReactNode; color?: string; className?: string }) {
  const s = useSeed();
  const [ref, { w, h, delay }] = useBox<HTMLSpanElement>();
  const drawing = useDrawOn(color, 1600);
  const shapes = useMemo(() => (w ? [draw.ellipse(w / 2, h / 2, w + 14, h + 9, { seed: s, roughness: 1.3, stroke: color, strokeWidth: 1.8, disableMultiStroke: false })] : []), [w, h, s, color]);
  return (
    <span ref={ref} className={cn("relative inline-block", className)}>
      {children}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} animate={drawing} delay={delay + 380} stagger={180} duration={380} />
      </svg>
    </span>
  );
}

export function Tick({ size = 18, color = OK, className }: { size?: number; color?: string; className?: string }) {
  const s = useSeed();
  const drawing = useDrawOn(color);
  const shapes = useMemo(() => [draw.linear([[3, 11], [8, 16], [17, 4]], { seed: s, roughness: 0.8, stroke: color, strokeWidth: 2.6 })], [s, color]);
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={cn("inline-block shrink-0 overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} animate={drawing} duration={240} />
    </svg>
  );
}

/** A hand-drawn checkbox mark; the real <input> sits on top for keyboard and screen readers. */
export function InkCheck({ checked, onChange, label, disabled }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  const s = useSeed();
  const ticking = useDrawOn(checked, 600);
  // Toggled since it mounted. A box that mounts ticked (a row revealed or redrawn) and then
  // re-renders within useDrawOn's window must not draw its tick on again.
  const mounted = useRef(checked);
  const toggled = useRef(false);
  if (checked !== mounted.current) toggled.current = true;
  const box = useMemo(() => [roughPath(roundRect(2, 2, 16, 16, 4), { seed: s, roughness: 0.8, stroke: INK, strokeWidth: 1.5, fill: checked ? HL : undefined, fillStyle: "solid" })], [s, checked]);
  // The tick sits on the yellow fill, so it is dark ink in both themes (light ink on yellow is hard to see).
  const mark = useMemo(() => (checked ? [draw.linear([[5, 10], [9, 14], [18, 2]], { seed: s, roughness: 0.6, stroke: "#262a33", strokeWidth: 2.2 })] : []), [s, checked]);
  return (
    <span className={cn("relative inline-block size-5 shrink-0", disabled && "opacity-40")}>
      <svg viewBox="0 0 20 20" className="size-5 overflow-visible" aria-hidden="true">
        <Sketch shapes={box} />
        {/* only a tick the user just made is drawn on; ticks that were already there just show */}
        <Sketch shapes={mark} animate={ticking && toggled.current} duration={180} />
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
    () => (w > 4 && h > 4 ? [roughPath(roundRect(1.5, 1.5, w - 3, h - 3, Math.min(radius, h / 2 - 2)), { seed: 909, roughness: 0.95, bowing: 1.1, stroke: BIRO, strokeWidth: 1.9 })] : []),
    [w, h, radius],
  );
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="size-full overflow-visible [&_path]:[vector-effect:non-scaling-stroke]" aria-hidden="true">
      <Sketch shapes={shapes} animate={animate} duration={230} />
    </svg>
  );
});

/** A circled number in blue biro: the key that presses the button it sits on. */
export const KeyBadge = memo(function KeyBadge({ n }: { n: number }) {
  const shapes = useMemo(() => [draw.circle(11, 11, 18.5, { seed: 70 + n, roughness: 0.75, stroke: BIRO, strokeWidth: 1.5, fill: "var(--paper)", fillStyle: "solid" })], [n]);
  return (
    <svg viewBox="0 0 22 22" width={22} height={22} className="block overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} animate duration={200} stagger={0} />
      <text x="11" y="15.4" textAnchor="middle" style={{ fontFamily: "var(--font-sans)", fontSize: 12.5, fontWeight: 800, fill: BIRO }}>{n}</text>
    </svg>
  );
});

/** A pencil going round and round: the drawn spinner. */
export function Scribble({ size = 16, color = INK, className }: { size?: number; color?: string; className?: string }) {
  const shapes = useMemo(() => {
    const o: Options = { seed: 3, roughness: 0.9, stroke: color, strokeWidth: 2.2 };
    return [shape("arc", [10, 10, 14, 14, 0.3, Math.PI * 1.6, false], o, () => gen.arc(10, 10, 14, 14, 0.3, Math.PI * 1.6, false, o))];
  }, [color]);
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} className={cn("inline-block shrink-0 animate-spin overflow-visible [animation-duration:700ms]", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A pencil line standing in for text that is still being written. */
export function InkSkeleton({ w = "100%", h = 12, className }: { w?: number | string; h?: number; className?: string }) {
  const s = useSeed();
  const [ref, { w: px }] = useBox<HTMLSpanElement>();
  const weight = Math.max(3, Math.min(h * 0.55, 10));
  const shapes = useMemo(() => (px ? [draw.line(weight / 2, h / 2, px - weight / 2, h / 2 + 1, { seed: s, roughness: 1.6, bowing: 2, stroke: "color-mix(in srgb, var(--ink-soft) 30%, transparent)", strokeWidth: weight })] : []), [px, h, s, weight]);
  return (
    <span ref={ref} className={cn("block animate-pulse", className)} style={{ width: w, height: h }} aria-hidden="true">
      <svg className="size-full overflow-visible"><Sketch shapes={shapes} animate duration={420} /></svg>
    </span>
  );
}

/** A dashed pencil box where a button or picture is about to be. */
export function InkPlaceholder({ className }: { className?: string }) {
  return <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={1.2} radius={12} className={cn("animate-pulse", className)} aria-hidden="true" />;
}
