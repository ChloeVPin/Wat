// The drawings. wat's cast: the duck is you (rubber-duck debugging), the ghost is whatever
// stale thing is in your way.
import { useMemo } from "react";
import { cn } from "cn";
import { draw, seedOf, Sketch, useDrawOn, HL, INK, OK, RED, SOFT, type SketchMotion } from "./ink";

const BODY = "M-25 -7C-28 -24 -10 -27 1 -23C4 -31 3 -40 11 -46C21 -53 34 -45 32 -33C31 -27 28 -24 25 -20C30 -10 26 0 14 0H-12C-20 0 -24 -2 -25 -7Z";

/** The duck, facing right, feet at (0,0). About 60 wide, 52 tall. */
export function Duck({ x = 0, y = 0, flip, mood = "plain", seed = 3, scale = 1, className, ...motion }: { x?: number; y?: number; flip?: boolean; mood?: "plain" | "happy" | "wat"; seed?: number; scale?: number; className?: string } & SketchMotion) {
  const shapes = useMemo(
    () => [
      draw.path("M-25 -8l-8 -9", { seed, roughness: 0.5 }),
      draw.path(BODY, { seed, roughness: 0.7, fill: HL, fillStyle: "solid" }),
      draw.path("M30 -37l12 3l-11 5", { seed, roughness: 0.5, fill: "var(--beak)", fillStyle: "solid" }),
      draw.path("M-10 -15q10 9 19 -3", { seed, roughness: 0.6 }),
      ...(mood === "happy" ? [draw.path("M17 -39q3 -4 6 0", { seed, roughness: 0.3, strokeWidth: 1.8 })] : [draw.circle(20, -39, 3.4, { seed, roughness: 0.3, fill: INK, fillStyle: "solid" })]),
    ],
    [seed, mood],
  );
  return (
    <g transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`} className={className}>
      <Sketch shapes={shapes} {...motion} />
    </g>
  );
}

/** A stale process. Centre at (0,0), about 46 wide, 56 tall. */
export function Ghost({ x = 0, y = 0, seed = 5, asleep = true, className, ...motion }: { x?: number; y?: number; seed?: number; asleep?: boolean; className?: string } & SketchMotion) {
  const shapes = useMemo(
    () => [
      draw.path("M-22 27V-4C-22 -35 22 -35 22 -4V27l-7.3 -7l-7.3 7l-7.4 -7l-7.3 7l-7.3 -7Z", { seed, roughness: 0.8, fill: "var(--paper)", fillStyle: "solid" }),
      ...(asleep
        ? [draw.path("M-12 -6q4 3 8 0", { seed, roughness: 0.3 }), draw.path("M4 -6q4 3 8 0", { seed, roughness: 0.3 })]
        : [draw.circle(-8, -7, 4, { seed, fill: INK, fillStyle: "solid", roughness: 0.3 }), draw.circle(8, -7, 4, { seed, fill: INK, fillStyle: "solid", roughness: 0.3 })]),
      draw.ellipse(0, 5, 6, 4, { seed, roughness: 0.4 }),
    ],
    [seed, asleep],
  );
  return (
    <g transform={`translate(${x} ${y})`} className={className}>
      <Sketch shapes={shapes} {...motion} />
    </g>
  );
}

const hand = { fontFamily: "var(--font-sans)", fill: INK } as const;

/**
 * Port screen: a crate with the port number painted on it. Whoever holds the port sits on
 * the crate. Before: a sleepy ghost (the stale process) with your duck waiting beside it.
 * After the kill: the ghost floats off and the duck hops on.
 */
export function PortScene({ port, holder, since, state, you }: { port: number; holder: string; since?: string; state: "loading" | "held" | "free" | "yours"; you?: string }) {
  const seed = seedOf(String(port));
  const crate = useMemo(
    () => [
      draw.line(24, 132, 376, 132, { seed, roughness: 1.2, stroke: SOFT, strokeWidth: 1.2 }),
      draw.rect(150, 82, 100, 50, { seed, roughness: 1, fill: "var(--paper)", fillStyle: "solid" }),
      draw.line(150, 96, 250, 96, { seed, roughness: 0.8, strokeWidth: 1 }),
    ],
    [seed],
  );
  const extras = useMemo(
    () => ({
      zzz: [draw.path("M232 26h9l-9 10h9", { seed, roughness: 0.4, stroke: SOFT, strokeWidth: 1.3 }), draw.path("M246 12h7l-7 8h7", { seed, roughness: 0.4, stroke: SOFT, strokeWidth: 1.2 })],
      wat: [draw.path("M322 60q0 -9 8 -9q8 0 8 7q0 6 -7 8v5", { seed, roughness: 0.5, stroke: RED, strokeWidth: 2 }), draw.circle(331, 79, 2.5, { seed, stroke: RED, fill: RED, fillStyle: "solid", roughness: 0.2 })],
      arrow: [draw.path("M118 40q14 -2 44 12", { seed, roughness: 0.6, stroke: SOFT, strokeWidth: 1.2 }), draw.path("M153 45l9 7l-11 2", { seed, roughness: 0.4, stroke: SOFT, strokeWidth: 1.2 })],
      sparkle: [draw.path("M262 30v14M255 37h14", { seed, roughness: 0.5, stroke: OK, strokeWidth: 1.8 }), draw.path("M140 44v10M135 49h10", { seed, roughness: 0.5, stroke: OK, strokeWidth: 1.6 })],
    }),
    [seed],
  );
  const drawing = useDrawOn(state, 1800);
  const intro = useDrawOn(0, 1800);
  const held = state === "held";
  const done = state === "yours" || state === "free";
  return (
    <svg viewBox="0 0 400 140" className="w-full" role="img" aria-label={held ? `${holder} is sitting on port ${port}` : done ? `Port ${port} is yours` : `Port ${port}`}>
      <Sketch shapes={crate} animate={intro} stagger={140} duration={300} />
      <text x="200" y="121" className="animate-[wat-fade_200ms_ease-out_300ms_backwards]" textAnchor="middle" style={{ ...hand, fontSize: 19, fontWeight: 700 }}>{port || ""}</text>
      {held && (
        <>
          <g style={{ animation: "wat-bob 2.6s ease-in-out infinite" }}>
            <Ghost x={200} y={54} seed={seed} animate={drawing} delay={380} stagger={90} />
          </g>
          <Sketch shapes={extras.zzz} animate={drawing} delay={760} stagger={160} />
          <Sketch shapes={extras.arrow} animate={drawing} delay={900} stagger={120} />
          <text x="112" y="36" textAnchor="end" style={{ ...hand, fontSize: 15, fontWeight: 600 }}>{holder}</text>
          {since && <text x="112" y="54" textAnchor="end" style={{ ...hand, fontSize: 13, fill: SOFT }}>{since}</text>}
          <Duck x={330} y={132} flip mood="wat" seed={seed} animate={drawing} delay={560} stagger={70} />
          <Sketch shapes={extras.wat} animate={drawing} delay={1100} stagger={160} />
        </>
      )}
      {done && (
        <g key="gone" style={{ animation: "wat-poof 420ms ease-out forwards" }}>
          <Ghost x={200} y={54} seed={seed} asleep={false} />
        </g>
      )}
      {state === "yours" && (
        <>
          <g key="hop" style={{ ["--from-x" as string]: "130px", ["--from-y" as string]: "50px", animation: "wat-hop 480ms cubic-bezier(0.3, 0.7, 0.3, 1) 180ms backwards" }}>
            <Duck x={200} y={82} flip mood="happy" seed={seed} />
          </g>
          <Sketch shapes={extras.sparkle} animate={drawing} delay={620} stagger={120} />
          {you && <text x="288" y="62" style={{ ...hand, fontSize: 15, fontWeight: 600 }}>{you}</text>}
        </>
      )}
      {state === "free" && (
        <>
          <Duck x={330} y={132} flip seed={seed} />
          <text x="200" y="70" textAnchor="middle" style={{ ...hand, fontSize: 15, fontWeight: 600, fill: SOFT }}>free</text>
        </>
      )}
      {state === "loading" && <text x="200" y="60" textAnchor="middle" style={{ ...hand, fontSize: 14, fill: SOFT }}>looking…</text>}
    </svg>
  );
}
