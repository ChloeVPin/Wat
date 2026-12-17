/**
 * The panel's small duck and its props: the eraser, the trash can, the ready and swept scenes.
 */
import { memo, useMemo } from "react";
import { cn } from "../../cn";
import { draw, Sketch, useDrawOn, ScenePace, HL, OK, RED, SOFT, FINE, MARKER, PEN, STEADY, LOOSE } from "../ink";
import { EYE, PAPER, WATER, pencilShapes, Duck } from "./duck";
import { ground, shadow, sparkle } from "./scenes";

/* ---------------------------------------------------------------------------------------
 * The panel's own drawings
 * ------------------------------------------------------------------------------------- */

export type MascotState = "idle" | "writing" | "happy" | "worried" | "look" | "asleep";

/**
 * wat's duck, the one that stays in the panel while screens come and go. It writes while
 * the screen is being written, hops when a fix works, frets when something fails, leans
 * toward the button you are about to press, blinks, and dozes when nothing is going on.
 */
export function Mascot({ state, beat = 0, size = 40 }: { state: MascotState; beat?: number; size?: number }) {
  const extras = useMemo(
    () => ({
      // drawn a little bigger than a scene duck's eye: this one is 44px across
      eye: [
        draw.circle(22, -39, 5.6, { seed: 2, roughness: STEADY, strokeWidth: FINE, stroke: EYE, fill: EYE, fillStyle: "solid", disableMultiStroke: true }),
        draw.circle(23.2, -40.4, 1.8, { seed: 2, roughness: 0, stroke: "none", fill: "#fffdf5", fillStyle: "solid" }),
      ],
      shut: [draw.path("M18 -38.6q4 3.6 8 0", { seed: 2, roughness: STEADY, strokeWidth: MARKER, stroke: EYE, disableMultiStroke: true })],
      smile: [draw.path("M18 -38.2q4 -5.4 8 0", { seed: 2, roughness: STEADY, strokeWidth: MARKER, stroke: EYE, disableMultiStroke: true })],
      pencil: pencilShapes(52, -30, 33, -10, 4, 5.4),
      sparkle: [draw.path("M-28 -46v9M-32.5 -41.5h9", { seed: 6, roughness: STEADY, stroke: OK, strokeWidth: MARKER }), draw.path("M46 -52v8M42 -48h8", { seed: 7, roughness: STEADY, stroke: OK, strokeWidth: PEN })],
      worry: [draw.path("M38 -57q0 -6 5.5 -6q5.5 0 5.5 4.5q0 4 -5 5.5v3", { seed: 8, roughness: STEADY, stroke: RED, strokeWidth: MARKER }), draw.circle(44, -43.5, 2.6, { seed: 8, stroke: RED, fill: RED, fillStyle: "solid", roughness: STEADY })],
      zzz: [draw.path("M36 -58h7l-7 8h7", { seed: 9, roughness: STEADY, stroke: SOFT, strokeWidth: PEN })],
    }),
    [],
  );
  return (
    <svg viewBox="-38 -60 88 66" width={size} height={size * (66 / 88)} className="overflow-visible" aria-hidden="true">
      <g className="wat-duck" data-state={state} key={`${state}-${beat}`}>
        <Duck mood="none" seed={11} />
        {state === "happy" ? <Sketch shapes={extras.smile} /> : state === "asleep" ? <Sketch shapes={extras.shut} /> : <g className="wat-blink"><Sketch shapes={extras.eye} /></g>}
        {state === "writing" && (
          <>
            <g className="wat-pencil"><Sketch shapes={extras.pencil} /></g>
            <path d="M24 4q5 -5 10 0t10 0t10 0" className="wat-scribble-line" />
          </>
        )}
        {state === "happy" && <Sketch shapes={extras.sparkle} animate stagger={120} />}
        {state === "worried" && <Sketch shapes={extras.worry} animate stagger={160} />}
        {state === "asleep" && <g className="wat-zzz"><Sketch shapes={extras.zzz} /></g>}
      </g>
    </svg>
  );
}

/** A pink eraser, sleeve and all, for wiping one screen away before the next is drawn. */
export function Eraser() {
  const shapes = useMemo(
    () => [
      draw.path("M4 6h44q6 0 6 6v12q0 6 -6 6h-44q-4 0 -4 -4v-16q0 -4 4 -4z", { seed: 12, roughness: STEADY, strokeWidth: PEN, fill: "var(--eraser)", fillStyle: "solid" }),
      draw.path("M30 6v24M40 6v24", { seed: 13, roughness: STEADY, strokeWidth: FINE }),
      draw.path("M30 6h10v24h-10z", { seed: 14, roughness: 0, stroke: "none", fill: "var(--biro)", fillStyle: "solid" }),
    ],
    [],
  );
  return (
    <svg viewBox="-2 2 60 32" width="64" height="34" className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** The Trash, as a doodle. The lid lifts while things are on their way and drops when they land. */
export function TrashCan({ open, full, className }: { open: boolean; full: boolean; className?: string }) {
  const body = useMemo(
    () => [
      draw.path("M9 15 L33 15 L30 44 L12 44 Z", { seed: 31, roughness: LOOSE, strokeWidth: PEN, ...(full ? { fill: HL, fillStyle: "hachure", hachureGap: 3.5, fillWeight: 1.6, hachureAngle: -40 } : {}) }),
      draw.path("M16 20 L17 39 M21 20 L21 39 M26 20 L25 39", { seed: 32, roughness: STEADY, strokeWidth: FINE }),
    ],
    [full],
  );
  const lid = useMemo(() => [draw.path("M5 12 L37 12", { seed: 33, roughness: STEADY, strokeWidth: MARKER }), draw.path("M17 12 Q21 5 25 12", { seed: 34, roughness: STEADY, strokeWidth: PEN })], []);
  return (
    <svg viewBox="0 0 42 48" className={cn("overflow-visible", className)} aria-hidden="true">
      <g className="wat-bin" data-full={full || undefined}>
        <Sketch shapes={body} animate stagger={90} />
        <g className="wat-lid" data-open={open || undefined}>
          <Sketch shapes={lid} animate delay={160} />
        </g>
      </g>
    </svg>
  );
}

/* Two small pictures for the panel's quiet moments: drawn on once, then still. */

/** Nothing asked yet: the duck at an open notebook, pencil on the first line, waiting. */
export const ReadyScene = memo(function ReadyScene({ className }: { className?: string }) {
  const seed = 5201;
  const shapes = useMemo(() => {
    // The notebook lies open in front of the duck, seen from a little above. A page is four
    // corners (near outer, near spine, far spine, far outer); at(page, u, v) is the point u of
    // the way across it and v of the way back.
    type Pt = readonly [number, number];
    const left: Pt[] = [[88, 81], [146, 80], [150, 50], [100, 51]];
    const right: Pt[] = [[204, 79], [146, 80], [150, 50], [200, 50]];
    const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const at = (p: Pt[], u: number, v: number) => mix(mix(p[0], p[1], u), mix(p[3], p[2], u), v);
    const f = (q: Pt) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
    // the near edge dips a little: paper lying open, not a board
    const page = (p: Pt[], s: number) => {
      const dip = mix(p[0], p[1], 0.5);
      return draw.path(`M${f(p[0])}Q${f([dip[0], dip[1] + 2.5])} ${f(p[1])}L${f(p[2])}L${f(p[3])}Z`, { seed: s, roughness: STEADY, bowing: 0.4, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" });
    };
    const rules = (p: Pt[], s: number) =>
      draw.path([0.36, 0.58, 0.8].map((v) => `M${f(at(p, 0.07, v))}L${f(at(p, 0.93, v))}`).join(""), { seed: s, roughness: STEADY, stroke: WATER, strokeWidth: FINE, disableMultiStroke: true });
    return {
      shade: [shadow(seed, 46, 62, 73), shadow(seed + 1, 146, 124, 82)],
      book: [page(left, seed + 2), page(right, seed + 3)],
      rules: [rules(left, seed + 4), rules(right, seed + 5)],
      rings: [0.18, 0.42, 0.66, 0.88].map((v, i) => {
        const [x, y] = mix([146, 80], [150, 50], v);
        return draw.ellipse(x, y, 6.4, 3.6, { seed: seed + 10 + i, roughness: STEADY, strokeWidth: FINE });
      }),
    };
  }, []);
  const intro = useDrawOn(0, 1800);
  return (
    <ScenePace kind="ready">
    <svg viewBox="0 0 240 88" className={cn("w-[240px] max-w-full overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes.shade} animate={intro} />
      <Sketch shapes={shapes.book} animate={intro} delay={80} stagger={140} />
      <g style={{ opacity: 0.6 }}>
        <Sketch shapes={shapes.rules} animate={intro} delay={380} stagger={120} />
      </g>
      <Sketch shapes={shapes.rings} animate={intro} delay={520} stagger={50} />
      <Duck x={48} y={73} pose="pencil" seed={seed} animate={intro} delay={700} stagger={70} />
    </svg>
    </ScenePace>
  );
});

/** Everything picked went to the Trash: the duck has swept up, and the floor is clean. */
export const SweptScene = memo(function SweptScene({ className }: { className?: string }) {
  const seed = 5301;
  const shapes = useMemo(
    () => ({
      floor: [ground(seed, 24, 196, 72), shadow(seed + 1, 96, 88, 72)],
      // where the broom has been: a couple of strokes behind the duck
      swish: [draw.path("M36 63q9 -4 19 -2M30 68q10 -3 21 -1", { seed: seed + 2, roughness: STEADY, stroke: SOFT, strokeWidth: FINE, disableMultiStroke: true })],
      ok: [sparkle(seed + 3, 44, 40, 5), sparkle(seed + 4, 178, 42, 6)],
    }),
    [],
  );
  const intro = useDrawOn(0, 1800);
  return (
    <ScenePace kind="swept">
    <svg viewBox="0 0 240 80" className={cn("w-[240px] max-w-full overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes.floor} animate={intro} stagger={120} />
      <Duck x={90} y={72} pose="sweep" mood="happy" seed={seed} animate={intro} delay={200} stagger={70} />
      <Sketch shapes={shapes.swish} animate={intro} delay={900} />
      <Sketch shapes={shapes.ok} animate={intro} delay={1100} stagger={140} />
    </svg>
    </ScenePace>
  );
});
