/**
 * The duck: its body, wings and face for each mood, and its ghost.
 */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { draw, Sketch, useKeptPace, paced, still, CHANGE_MS, DRAW_MS, EASE_OUT, HL, INK, SOFT, type Drawable, type SketchMotion, FINE, MARKER, PEN, STEADY, LOOSE } from "../ink";

/** A duck's painted eye stays dark on yellow, night or day. */
export const EYE = "#22262e";
const WING = "color-mix(in srgb, var(--hl) 76%, var(--beak))";
const BLUSH = "color-mix(in srgb, var(--eraser) 80%, transparent)";
export const PAPER = "var(--paper)";
export const WATER = "var(--biro)";
export const MOTH = "color-mix(in srgb, var(--ink-soft) 22%, var(--paper))";

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Inline motion for an SVG group: CSS transforms in user units, pivoting on its own box. */
export function moving(animation: string | undefined, origin = "50% 50%", extra?: CSSProperties): CSSProperties {
  return { transformBox: "fill-box", transformOrigin: origin, ...(animation ? { animation } : {}), ...extra };
}

export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/* ---------------------------------------------------------------------------------------
 * The duck
 * ------------------------------------------------------------------------------------- */

export type DuckMood = "plain" | "happy" | "wat" | "worried" | "asleep" | "none";
export type DuckPose = "stand" | "point" | "pencil" | "sweep";

// Facing right, feet (well, belly) at (0,0). One silhouette for head and body so there is no
// seam at the neck: an up-turned tail, a round head, a proud chest.
export const DUCK_BODY =
  "M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z";
export const DUCK_BEAK = "M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z";
export const DUCK_MOUTH = "M32 -35C36 -34.5 40 -34.6 43.6 -35.8";
export const WINGS: Record<DuckPose, string> = {
  stand: "M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z",
  point: "M-3 -12C3 -19 18 -24 34 -27C40 -28 44.5 -27 42.5 -24C36 -21 22 -15 9 -9.5C4 -8 -1 -9 -3 -12Z",
  pencil: "M-4 -11C2 -18 18 -21.5 33 -20.5C39.5 -20 40.5 -15 36.5 -14C24 -11 8 -6 -4 -11Z",
  sweep: "M-4 -11C2 -18 20 -22.5 38 -22.5C45 -22.5 46 -17 41 -16C26 -12 8 -6 -4 -11Z",
};

/** A pencil from (x1,y1) to its point at (x2,y2): body plus sharpened tip. */
export function pencilShapes(x1: number, y1: number, x2: number, y2: number, seed: number, w = 5): Drawable[] {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const nx = -uy * (w / 2), ny = ux * (w / 2);
  const bx = x2 - ux * 8, by = y2 - uy * 8; // where the wood starts
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  return [
    draw.path(`M${p(x1 + nx, y1 + ny)}L${p(bx + nx, by + ny)}L${p(bx - nx, by - ny)}L${p(x1 - nx, y1 - ny)}Z`, { seed, roughness: STEADY, strokeWidth: FINE, fill: HL, fillStyle: "solid" }),
    draw.path(`M${p(bx + nx, by + ny)}L${p(x2, y2)}L${p(bx - nx, by - ny)}`, { seed: seed + 1, roughness: STEADY, strokeWidth: FINE, fill: "color-mix(in srgb, var(--beak) 35%, var(--paper))", fillStyle: "solid" }),
    draw.path(`M${p(x2 - ux * 3 + nx * 0.4, y2 - uy * 3 + ny * 0.4)}L${p(x2, y2)}L${p(x2 - ux * 3 - nx * 0.4, y2 - uy * 3 - ny * 0.4)}Z`, { seed: seed + 2, roughness: 0, stroke: "none", fill: INK, fillStyle: "solid" }),
    draw.path(`M${p(x1 + nx, y1 + ny)}L${p(x1 - nx, y1 - ny)}L${p(x1 - nx - ux * 3, y1 - ny - uy * 3)}L${p(x1 + nx - ux * 3, y1 + ny - uy * 3)}Z`, { seed: seed + 3, roughness: STEADY, strokeWidth: FINE, fill: "var(--eraser)", fillStyle: "solid" }),
  ];
}

function duckFace(mood: DuckMood, seed: number): Drawable[] {
  const dot = (d: number) => [
    draw.circle(22, -39, d, { seed, roughness: STEADY, strokeWidth: FINE, stroke: EYE, fill: EYE, fillStyle: "solid", disableMultiStroke: true }),
    draw.circle(22.9, -40.1, d * 0.3, { seed, roughness: 0, stroke: "none", fill: "#fffdf5", fillStyle: "solid" }),
  ];
  switch (mood) {
    case "none":
      return [];
    case "happy":
      return [
        draw.path("M18.6 -38.2Q22 -43.4 25.4 -38.2", { seed, roughness: STEADY, stroke: EYE, strokeWidth: MARKER, disableMultiStroke: true }),
        draw.ellipse(24.5, -30.6, 7, 3.4, { seed, roughness: STEADY, stroke: "none", fill: BLUSH, fillStyle: "solid" }),
      ];
    case "asleep":
      return [draw.path("M18.6 -39.4Q22 -35.6 25.4 -39.4", { seed, roughness: STEADY, stroke: EYE, strokeWidth: PEN, disableMultiStroke: true })];
    case "worried":
      return [
        ...dot(4.4),
        draw.path("M17.5 -44.6Q21.5 -45.4 25.5 -48.2", { seed, roughness: STEADY, stroke: EYE, strokeWidth: PEN, disableMultiStroke: true }),
        draw.path("M-4 -50C-6.6 -46.4 -6.8 -43.6 -4 -43.2C-1.2 -43.6 -1.4 -46.4 -4 -50Z", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE, fill: "color-mix(in srgb, var(--biro) 30%, var(--paper))", fillStyle: "solid" }),
      ];
    case "wat":
      return dot(5);
    default:
      return dot(4.4);
  }
}

/**
 * The duck, facing right, belly on (0,0). About 76 wide, 50 tall (a pointing or sweeping wing
 * reaches a little further). `mood` is the face, `pose` is what the wings are doing.
 */
export function Duck({
  x = 0,
  y = 0,
  flip,
  mood = "plain",
  pose = "stand",
  seed = 3,
  scale = 1,
  className,
  style,
  ...motion
}: { x?: number; y?: number; flip?: boolean; mood?: DuckMood; pose?: DuckPose; seed?: number; scale?: number; className?: string; style?: CSSProperties } & SketchMotion) {
  const shapes = useMemo(() => {
    const out: Drawable[] = [];
    if (pose === "sweep") {
      // The broom stands in front of the duck; the wing reaches round to hold it.
      out.push(draw.line(55, -47, 41, -7, { seed: seed + 9, roughness: STEADY, strokeWidth: MARKER, stroke: "color-mix(in srgb, var(--beak) 55%, var(--ink))" }));
      out.push(draw.path("M33 -9L49 -7L54 1L27 1Z", { seed: seed + 10, roughness: STEADY, strokeWidth: FINE, fill: HL, fillStyle: "solid" }));
      out.push(draw.path("M33 -3L31 1M38 -4L37 1M43 -4L44 1M48 -3L50 1", { seed: seed + 11, roughness: STEADY, strokeWidth: FINE, stroke: "color-mix(in srgb, var(--beak) 70%, var(--ink))", disableMultiStroke: true }));
    }
    out.push(draw.path(DUCK_BODY, { seed, roughness: STEADY, bowing: 0.6, strokeWidth: PEN, fill: HL, fillStyle: "solid" }));
    out.push(draw.path(DUCK_BEAK, { seed: seed + 1, roughness: STEADY, strokeWidth: PEN, fill: "var(--beak)", fillStyle: "solid" }));
    out.push(draw.path(DUCK_MOUTH, { seed: seed + 2, roughness: STEADY, strokeWidth: FINE, disableMultiStroke: true }));
    if (pose === "pencil") out.push(...pencilShapes(37.5, -29.5, 49, -3, seed + 20));
    out.push(draw.path(WINGS[pose], { seed: seed + 3, roughness: STEADY, strokeWidth: PEN, fill: WING, fillStyle: "solid" }));
    if (pose === "stand") out.push(draw.path("M-9 -11.5Q-3 -9.5 3 -12", { seed: seed + 4, roughness: STEADY, strokeWidth: FINE, disableMultiStroke: true }));
    if (pose === "point") out.push(draw.path("M38.5 -26.2L45.5 -28.6M39 -24L45.5 -23.4", { seed: seed + 4, roughness: STEADY, strokeWidth: FINE, disableMultiStroke: true }));
    out.push(...duckFace(mood, seed + 5));
    return out;
  }, [seed, mood, pose]);
  // Drawn on like everything else, then it settles onto its feet: a small squash once the last
  // stroke is down.
  const animate = !!motion.animate && !still();
  const pace = paced(useKeptPace(animate));
  const landed = pace.at((motion.delay ?? 0) + (shapes.length - 1) * (motion.stagger ?? 50)) + pace.len(motion.duration ?? DRAW_MS);
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`} className={className} style={style}>
      <g style={animate ? { transformBox: "fill-box", transformOrigin: "50% 100%", animation: `wat-land ${CHANGE_MS}ms ${EASE_OUT} ${landed}ms both` } : undefined}>
        <Sketch shapes={shapes} {...motion} />
      </g>
    </g>
  );
}

/** A stale process. Centre at (0,0), about 46 wide, 56 tall. */
export function Ghost({ x = 0, y = 0, seed = 5, asleep = true, className, ...motion }: { x?: number; y?: number; seed?: number; asleep?: boolean; className?: string } & SketchMotion) {
  const shapes = useMemo(
    () => [
      draw.path("M-22 27V-4C-22 -35 22 -35 22 -4V27l-7.3 -7l-7.3 7l-7.4 -7l-7.3 7l-7.3 -7Z", { seed, roughness: LOOSE, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
      ...(asleep
        ? [draw.path("M-12 -6q4 3 8 0", { seed, roughness: STEADY }), draw.path("M4 -6q4 3 8 0", { seed, roughness: STEADY })]
        : [draw.circle(-8, -7, 4, { seed, fill: INK, fillStyle: "solid", roughness: STEADY }), draw.circle(8, -7, 4, { seed, fill: INK, fillStyle: "solid", roughness: STEADY })]),
      draw.ellipse(0, 5, 6, 4, { seed, roughness: STEADY }),
    ],
    [seed, asleep],
  );
  return (
    <g transform={`translate(${x} ${y})`} className={className}>
      <Sketch shapes={shapes} {...motion} />
    </g>
  );
}
