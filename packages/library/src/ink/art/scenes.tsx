/**
 * The drawn scenes for what went wrong: a port held, the wrong Node, a missing module, a permission,
 * a rejected push, docker, and the rest.
 */
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { draw, seedOf, Sketch, still, useDrawOn, ScenePace, HL, INK, OK, RED, SOFT, type Drawable, FINE, MARKER, PEN, STEADY, LOOSE } from "../ink";
import { EYE, PAPER, WATER, MOTH, useReducedMotion, moving, clip, type DuckMood, type DuckPose, Duck, Ghost } from "./duck";

/* ---------------------------------------------------------------------------------------
 * Scene furniture
 * ------------------------------------------------------------------------------------- */

const hand = { fontFamily: "var(--font-sans)", fill: INK } as const;

/** "client-…board": the start and the end of a name, with the middle left out. */
export function middleEllipsis(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const keep = Math.max(2, chars - 1);
  return text.slice(0, Math.ceil(keep / 2)) + "…" + text.slice(text.length - Math.floor(keep / 2));
}

let measurer: CanvasRenderingContext2D | null | undefined;
/**
 * A name written in a drawing, never wider than `max` (in the drawing's units): a long one is
 * written smaller, down to 5/6 of its size, and past that loses its middle, so its start and end
 * still say which it is; hovering shows it whole. Measured in the text's own font once it has
 * loaded; until then, by a typical letter's width.
 */
function FitText({ text, max, x, y, anchor, style }: { text: string; max: number; x: number; y: number; anchor?: "start" | "end"; style: CSSProperties }) {
  const ref = useRef<SVGTextElement>(null);
  const size = Number(style.fontSize) || 15;
  const [fit, setFit] = useState(() => ({ shown: middleEllipsis(text, Math.floor(max / (size * 0.6))), at: size }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      measurer ??= typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
      if (!measurer) return;
      const cs = getComputedStyle(el);
      measurer.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`;
      const width = (t: string) => measurer!.measureText(t).width;
      const whole = width(text);
      if (whole <= max) return setFit({ shown: text, at: size });
      const least = Math.round(size * (5 / 6) * 10) / 10;
      const at = Math.max(least, Math.floor((size * max * 10) / whole) / 10);
      if (whole * (at / size) <= max) return setFit({ shown: text, at });
      let n = text.length;
      while (n > 3 && width(middleEllipsis(text, n)) * (least / size) > max) n--;
      setFit({ shown: middleEllipsis(text, n), at: least });
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [text, max, size]);
  return (
    <text ref={ref} x={x} y={y} textAnchor={anchor} style={{ ...style, fontSize: fit.at }}>
      {fit.shown !== text && <title>{text}</title>}
      {fit.shown}
    </text>
  );
}

const mono = { fontFamily: "var(--font-mono)", fill: INK } as const;

/** Hand-lettered words, set a touch off the horizontal like a label written on the spot. */
function Say({ x, y, children, size = 14, weight = 600, color = INK, anchor = "middle", tilt = 0, code, className, style }: { x: number; y: number; children: ReactNode; size?: number; weight?: number; color?: string; anchor?: "start" | "middle" | "end"; tilt?: number; code?: boolean; className?: string; style?: CSSProperties }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      transform={tilt ? `rotate(${tilt} ${x} ${y})` : undefined}
      className={className}
      style={{ ...(code ? mono : hand), fontSize: size, fontWeight: weight, fill: color, ...style }}
    >
      {children}
    </text>
  );
}

function Scene({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 400 140" className="wat-scene w-full" role="img" aria-label={label}>
      {children}
    </svg>
  );
}

export const ground = (seed: number, from = 24, to = 376, y = 132) => draw.line(from, y, to, y, { seed, roughness: LOOSE, stroke: SOFT, strokeWidth: FINE });
/** Pencil shading under a thing standing on the ground: the paper texture of the drawings. */
export const shadow = (seed: number, cx: number, w: number, y = 132) =>
  draw.ellipse(cx, y, w, 7, { seed, roughness: LOOSE, stroke: "none", fill: SOFT, fillStyle: "hachure", hachureGap: 3.4, fillWeight: 0.8, hachureAngle: -24 });
export const sparkle = (seed: number, x: number, y: number, r = 7) => draw.path(`M${x} ${y - r}v${2 * r}M${x - r} ${y}h${2 * r}`, { seed, roughness: STEADY, stroke: OK, strokeWidth: PEN });
const tick = (seed: number, x: number, y: number, s = 1) => draw.linear([[x, y], [x + 6 * s, y + 6 * s], [x + 17 * s, y - 8 * s]], { seed, roughness: LOOSE, stroke: OK, strokeWidth: MARKER });
const query = (seed: number, x: number, y: number) => [
  draw.path(`M${x} ${y}q0 -9 8 -9q8 0 8 7q0 6 -7 8v5`, { seed, roughness: STEADY, stroke: RED, strokeWidth: MARKER }),
  draw.circle(x + 9, y + 19, 2.5, { seed, stroke: RED, fill: RED, fillStyle: "solid", roughness: STEADY }),
];

/**
 * The duck in a scene: frets before, and keeps fretting while the fix is drawn in, then hops
 * (at `delay`, the moment the picture comes right).
 */
function SceneDuck({ x, y = 132, flip, fixed, before = "worried", pose, seed, scale = 1, delay = 0 }: { x: number; y?: number; flip?: boolean; fixed: boolean; before?: DuckMood; pose?: DuckPose; seed: number; scale?: number; delay?: number }) {
  const was = <Duck x={x} y={y} flip={flip} scale={scale} mood={before} pose={pose} seed={seed} />;
  if (!fixed) return <g key="hm">{was}</g>;
  return (
    <>
      <g key="was" style={{ animation: `wat-fade-out 60ms linear ${delay}ms both` }} aria-hidden="true">{was}</g>
      <g key="yay" style={{ opacity: 0, ...moving(`wat-fade 60ms linear ${delay}ms forwards, wat-duck-hop 640ms cubic-bezier(0.23, 1, 0.32, 1) ${delay}ms both`, "50% 100%") }}>
        <Duck x={x} y={y} flip={flip} scale={scale} mood="happy" seed={seed} />
      </g>
    </>
  );
}

/* ---------------------------------------------------------------------------------------
 * Port: the crate, the ghost, the duck
 * ------------------------------------------------------------------------------------- */

/**
 * Port screen: a crate with the port number painted on it. Whoever holds the port sits on
 * the crate. Before: a sleepy ghost (the stale process) with your duck waiting beside it.
 * After the kill: the ghost floats off and the duck hops on.
 */
export function PortScene({ port, holder, since, state, you }: { port: number; holder: string; since?: string; state: "loading" | "held" | "free" | "yours"; you?: string }) {
  const seed = seedOf(String(port));
  const crate = useMemo(
    () => [
      ground(seed),
      shadow(seed, 200, 118),
      draw.rect(150, 82, 100, 50, { seed, roughness: LOOSE, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
      draw.line(150, 96, 250, 96, { seed, roughness: LOOSE, strokeWidth: FINE }),
      draw.path("M158 104l6 -5M232 126l7 -6M162 126l5 -4", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
    ],
    [seed],
  );
  const extras = useMemo(
    () => ({
      zzz: [draw.path("M232 26h9l-9 10h9", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }), draw.path("M246 12h7l-7 8h7", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE })],
      wat: query(seed, 322, 60),
      arrow: [draw.path("M130 41q10 -1 32 11", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }), draw.path("M153 45l9 7l-11 2", { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE })],
      sparkle: [sparkle(seed, 262, 37), sparkle(seed + 1, 140, 49, 5)],
    }),
    [seed],
  );
  const drawing = useDrawOn(state, 1800);
  const intro = useDrawOn(0, 1800);
  const reduced = useReducedMotion();
  const held = state === "held";
  const done = state === "yours" || state === "free";
  return (
    <ScenePace kind="port">
    <svg viewBox="0 0 400 140" className="w-full" role="img" aria-label={held ? `${holder} is sitting on port ${port}` : done ? `Port ${port} is yours` : `Port ${port}`}>
      <Sketch shapes={crate} animate={intro} stagger={140} />
      <text x="200" y="121" className="animate-[wat-fade_200ms_cubic-bezier(0.23,1,0.32,1)_300ms_backwards]" textAnchor="middle" style={{ ...hand, fontSize: 19, fontWeight: 700 }}>{port || ""}</text>
      {held && (
        <>
          <g style={{ animation: reduced ? undefined : "wat-bob 2.6s ease-in-out infinite" }}>
            <Ghost x={200} y={54} seed={seed} animate={drawing} delay={380} stagger={90} />
          </g>
          <Sketch shapes={extras.zzz} animate={drawing} delay={760} stagger={160} />
          <Sketch shapes={extras.arrow} animate={drawing} delay={900} stagger={120} />
          <FitText x={124} y={36} anchor="end" max={120} text={holder} style={{ ...hand, fontSize: 15, fontWeight: 600 }} />
          {since && <text x="124" y="54" textAnchor="end" style={{ ...hand, fontSize: 13, fill: SOFT }}>{since}</text>}
          <Duck x={334} y={132} flip mood="wat" seed={seed} animate={drawing} delay={560} stagger={70} />
          <Sketch shapes={extras.wat} animate={drawing} delay={1100} stagger={160} />
        </>
      )}
      {done && (
        <g key="gone" style={{ animation: "wat-poof 420ms cubic-bezier(0.23, 1, 0.32, 1) forwards" }}>
          <Ghost x={200} y={54} seed={seed} asleep={false} />
        </g>
      )}
      {state === "yours" && (
        <>
          <g key="hop" style={{ ["--from-x" as string]: "134px", ["--from-y" as string]: "50px", animation: "wat-hop 480ms cubic-bezier(0.23, 1, 0.32, 1) 180ms backwards" }}>
            <Duck x={200} y={82} flip mood="happy" seed={seed} />
          </g>
          <Sketch shapes={extras.sparkle} animate={drawing} delay={620} stagger={120} />
          {you && <FitText x={288} y={62} max={108} text={you} style={{ ...hand, fontSize: 15, fontWeight: 600 }} />}
        </>
      )}
      {state === "free" && (
        <>
          <Duck x={334} y={132} flip seed={seed} />
          {/* written once the ghost has gone up in its puff, not over it */}
          <text x="200" y="70" textAnchor="middle" style={{ ...hand, fontSize: 15, fontWeight: 600, fill: SOFT, opacity: 0, animation: "wat-fade 220ms cubic-bezier(0.23, 1, 0.32, 1) 320ms forwards" }}>free</text>
        </>
      )}
      {state === "loading" && <text x="200" y="60" textAnchor="middle" style={{ ...hand, fontSize: 14, fill: SOFT }}>looking…</text>}
    </svg>
    </ScenePace>
  );
}

/* ---------------------------------------------------------------------------------------
 * Failure scenes. Each takes plain strings and numbers and a `fixed` flag, and is memoized,
 * so a FixCard that re-renders on every streamed chunk does not redraw its picture.
 * ------------------------------------------------------------------------------------- */

export const SCENES = ["node-version", "missing-module", "permission", "push-rejected", "docker", "other"] as const;
export type SceneKind = (typeof SCENES)[number];

/** A luggage tag hanging from a nail, hole at the top, centred on cx. */
function tagShapes(cx: number, seed: number, top = 38, bottom = 94): Drawable[] {
  return [
    draw.path(`M${cx} 9C${cx - 7} 20 ${cx - 5} ${top + 4} ${cx} ${top + 8}C${cx + 5} ${top + 4} ${cx + 7} 20 ${cx} 9`, { seed, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
    draw.path(`M${cx - 42} ${top}H${cx + 42}L${cx + 54} ${top + 12}V${bottom}H${cx - 54}V${top + 12}Z`, { seed: seed + 1, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
    draw.circle(cx, top + 8, 7, { seed: seed + 2, roughness: STEADY, strokeWidth: FINE, disableMultiStroke: true }),
  ];
}

/**
 * Wrong Node version. Two tags on two nails: what this shell has (struck out in red pen) and
 * what the project needs. Fixed: the old tag drops off its nail and the right one swings on.
 */
export const NodeVersionScene = memo(function NodeVersionScene({ have, need, next, fixed }: { have: string; need: string; next: string; fixed: boolean }) {
  const seed = seedOf(`node${have}${need}`);
  const L = 104, R = 256;
  const shapes = useMemo(
    () => ({
      nails: [draw.circle(L, 8, 5, { seed, roughness: STEADY, fill: INK, fillStyle: "solid", strokeWidth: FINE }), draw.circle(R, 8, 5, { seed: seed + 1, roughness: STEADY, fill: INK, fillStyle: "solid", strokeWidth: FINE })],
      old: tagShapes(L, seed + 2),
      need: tagShapes(R, seed + 6),
      fresh: tagShapes(L, seed + 10),
      strike: [draw.line(L - 42, 81, L + 42, 77, { seed: seed + 14, roughness: LOOSE, bowing: 1.5, stroke: "color-mix(in srgb, var(--pen) 78%, transparent)", strokeWidth: MARKER })],
      neq: [draw.line(170, 60, 190, 60, { seed, roughness: STEADY, stroke: RED, strokeWidth: MARKER }), draw.line(170, 71, 190, 71, { seed: seed + 1, roughness: STEADY, stroke: RED, strokeWidth: MARKER })],
      slash: [draw.line(186, 50, 174, 81, { seed: seed + 2, roughness: STEADY, stroke: RED, strokeWidth: MARKER })],
      eq: [draw.line(170, 60, 190, 60, { seed: seed + 3, roughness: STEADY, stroke: OK, strokeWidth: MARKER }), draw.line(170, 71, 190, 71, { seed: seed + 4, roughness: STEADY, stroke: OK, strokeWidth: MARKER })],
      ground: [ground(seed, 318, 394), shadow(seed, 358, 70)],
      ok: [tick(seed + 5, L + 34, 46, 0.8), sparkle(seed + 6, 150, 26, 5), sparkle(seed + 7, 52, 112, 5)],
    }),
    [seed],
  );
  const intro = useDrawOn(0, 1600);
  const drawing = useDrawOn(fixed, 1600);
  const label = fixed ? `Switch this shell to Node ${next}` : `This shell has Node ${have}; the project needs ${need}`;
  return (
    <Scene label={label}>
      <Sketch shapes={shapes.ground} animate={intro} />
      <Sketch shapes={shapes.nails} animate={intro} stagger={80} />
      {/* what the project needs */}
      <g style={moving(undefined, "50% 0%", { transform: "rotate(2.5deg)" })}>
        <Sketch shapes={shapes.need} animate={intro} delay={120} stagger={110} />
        <Say x={R} y={65} size={13} weight={500} color={SOFT}>needs</Say>
        <Say x={R} y={85} size={17} weight={700} code>{clip(need, 9)}</Say>
      </g>
      {/* the tag on this shell */}
      {!fixed ? (
        <g key="old" style={moving(undefined, "50% 0%", { transform: "rotate(-3deg)" })}>
          <Sketch shapes={shapes.old} animate={intro} stagger={110} />
          <Say x={L} y={65} size={13} weight={500} color={SOFT}>you have</Say>
          <Say x={L} y={85} size={17} weight={700} code>{clip(have, 9)}</Say>
          <Sketch shapes={shapes.strike} animate={intro} delay={820} />
        </g>
      ) : (
        <>
          <g key="falling" style={moving("wat-tag-fall 620ms cubic-bezier(0.5, 0, 0.75, 0) forwards", "50% 0%")} aria-hidden="true">
            <g style={{ transform: "rotate(-3deg)", transformBox: "fill-box", transformOrigin: "50% 0%" }}>
              <Sketch shapes={shapes.old.slice(1)} />
              <Say x={L} y={65} size={13} weight={500} color={SOFT}>you have</Say>
              <Say x={L} y={85} size={17} weight={700} code>{clip(have, 9)}</Say>
              <Sketch shapes={shapes.strike} />
            </g>
          </g>
          <g key="fresh" style={moving("wat-tag-swing 1100ms cubic-bezier(0.23, 1, 0.32, 1) 360ms both", "50% 0%")}>
            <Sketch shapes={shapes.fresh} />
            <Say x={L} y={65} size={13} weight={500} color={SOFT}>use</Say>
            <Say x={L} y={85} size={17} weight={700} code color={OK}>{clip(next, 9)}</Say>
          </g>
        </>
      )}
      {fixed ? (
        <>
          <g key="neq-out" style={{ animation: "wat-fade-out 280ms cubic-bezier(0.23, 1, 0.32, 1) 520ms both" }} aria-hidden="true"><Sketch shapes={[...shapes.neq, ...shapes.slash]} /></g>
          <Sketch key="eq" shapes={shapes.eq} animate={drawing} delay={900} stagger={120} />
        </>
      ) : (
        <Sketch key="neq" shapes={[...shapes.neq, ...shapes.slash]} animate={intro} delay={600} stagger={120} />
      )}
      {fixed && <Sketch shapes={shapes.ok} animate={drawing} delay={1150} stagger={110} />}
      {/* the wing reaches the tag's corner; the head stays clear of it */}
      <SceneDuck x={360} flip fixed={fixed} seed={seed} pose="point" delay={900} />
    </Scene>
  );
});

/**
 * A missing module. An open cardboard box with the module's name taped on it, and a moth
 * where the package should be. Fixed: the package drops in and the moth leaves.
 */
export const MissingModuleScene = memo(function MissingModuleScene({ name, fixed }: { name: string; fixed: boolean }) {
  const seed = seedOf(`mod${name}`);
  const reduced = useReducedMotion();
  const tape = Math.max(56, Math.min(104, name.length * 8.2 + 18));
  const shapes = useMemo(
    () => ({
      floor: [ground(seed), shadow(seed, 186, 132)],
      back: [
        // back flap standing up, the dark inside, then the left and right flaps folded out
        draw.path("M142 74L242 74L238 50L146 52Z", { seed, roughness: LOOSE, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
        draw.path("M128 86L142 74L242 74L228 86Z", { seed: seed + 1, roughness: STEADY, strokeWidth: PEN, fill: "color-mix(in srgb, var(--ink-soft) 38%, var(--paper))", fillStyle: "solid" }),
      ],
      inside: [draw.path("M134 84L144 76L238 76L226 84Z", { seed: seed + 2, roughness: STEADY, stroke: "none", fill: SOFT, fillStyle: "hachure", hachureGap: 3.2, fillWeight: 0.9, hachureAngle: 60 })],
      front: [
        draw.path("M128 86L228 86L228 132L128 132Z", { seed: seed + 3, roughness: LOOSE, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
        draw.path("M228 86L242 74L242 120L228 132Z", { seed: seed + 4, roughness: STEADY, strokeWidth: PEN, fill: "color-mix(in srgb, var(--ink-soft) 14%, var(--paper))", fillStyle: "solid" }),
        draw.path("M128 86L142 74L118 56L104 68Z", { seed: seed + 5, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
        draw.path("M228 86L242 74L262 92L248 104Z", { seed: seed + 6, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
        draw.path("M137 124l6 -5M212 98l8 -6M140 96l4 -3", { seed: seed + 7, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
      ],
      tape: [draw.path(`M${178 - tape / 2} 99L${178 + tape / 2} 97L${178 + tape / 2 + 1} 117L${178 - tape / 2 + 1} 119Z`, { seed: seed + 8, roughness: STEADY, strokeWidth: FINE, stroke: SOFT, fill: "color-mix(in srgb, var(--hl) 50%, var(--paper))", fillStyle: "solid" })],
      parcel: [
        draw.rect(152, 46, 54, 58, { seed: seed + 9, roughness: STEADY, strokeWidth: PEN, fill: HL, fillStyle: "solid" }),
        draw.path("M179 46V104M152 66H206", { seed: seed + 10, roughness: STEADY, strokeWidth: FINE, stroke: "var(--beak)" }),
        draw.path("M179 46c-8 -8 -14 -2 -6 1M179 46c8 -8 14 -2 6 1", { seed: seed + 11, roughness: STEADY, strokeWidth: FINE, stroke: "var(--beak)" }),
      ],
      // a moth seen from above: big forewings, small hindwings, a spot on each
      moth: [
        draw.path("M-1 -2C-6 -12 -17 -15 -19 -7C-20 -1 -10 1 -1 0Z", { seed: seed + 12, roughness: STEADY, strokeWidth: FINE, fill: MOTH, fillStyle: "solid" }),
        draw.path("M1 -2C6 -12 17 -15 19 -7C20 -1 10 1 1 0Z", { seed: seed + 13, roughness: STEADY, strokeWidth: FINE, fill: MOTH, fillStyle: "solid" }),
        draw.path("M-1 1C-6 3 -12 8 -9 11C-6 13 -2 8 -1 3Z", { seed: seed + 14, roughness: STEADY, strokeWidth: FINE, fill: MOTH, fillStyle: "solid" }),
        draw.path("M1 1C6 3 12 8 9 11C6 13 2 8 1 3Z", { seed: seed + 15, roughness: STEADY, strokeWidth: FINE, fill: MOTH, fillStyle: "solid" }),
        draw.circle(-11, -7, 3, { seed: seed + 16, roughness: STEADY, stroke: "none", fill: SOFT, fillStyle: "solid" }),
        draw.circle(11, -7, 3, { seed: seed + 17, roughness: STEADY, stroke: "none", fill: SOFT, fillStyle: "solid" }),
      ],
      mothBody: [
        draw.ellipse(0, 1, 4, 14, { seed: seed + 18, roughness: STEADY, strokeWidth: FINE, fill: INK, fillStyle: "solid" }),
        draw.path("M-1 -5Q-3 -11 -7 -13M1 -5Q3 -11 7 -13", { seed: seed + 19, roughness: STEADY, strokeWidth: FINE, disableMultiStroke: true }),
      ],
      trail: [[180, 80], [174, 71], [178, 62], [186, 55]].map(([x, y], i) => draw.circle(x!, y!, 2.6, { seed: seed + 20 + i, roughness: STEADY, stroke: "none", fill: SOFT, fillStyle: "solid" })),
      ok: [sparkle(seed + 30, 226, 34), sparkle(seed + 31, 128, 42, 5)],
    }),
    [seed, tape],
  );
  const intro = useDrawOn(0, 1600);
  const drawing = useDrawOn(fixed, 1600);
  return (
    <Scene label={fixed ? `${name} goes in the box` : `${name} is missing: the box is empty`}>
      <Sketch shapes={shapes.floor} animate={intro} />
      <Sketch shapes={shapes.back} animate={intro} delay={80} stagger={120} />
      <Sketch shapes={shapes.inside} animate={intro} delay={300} />
      {fixed && (
        <g key="parcel" style={moving("wat-drop 760ms cubic-bezier(0.55, 0, 0.8, 0.4) 120ms both", "50% 100%")}>
          <Sketch shapes={shapes.parcel} />
        </g>
      )}
      <Sketch shapes={shapes.front} animate={intro} delay={200} stagger={90} />
      <Sketch shapes={shapes.tape} animate={intro} delay={640} />
      <Say x={178} y={113} size={12.5} weight={700} code tilt={-1.5}>{clip(name, 12)}</Say>
      {!fixed ? (
        <g key="moth">
          <Sketch shapes={shapes.trail} animate={intro} delay={760} stagger={90} />
          <g transform="translate(198 36)">
            <g style={reduced ? undefined : moving("wat-hover 1.8s ease-in-out infinite", "50% 50%")}>
              <g style={reduced ? undefined : moving("wat-flutter 180ms ease-in-out infinite alternate", "50% 50%")}>
                <Sketch shapes={shapes.moth} animate={intro} delay={900} stagger={60} />
              </g>
              <Sketch shapes={shapes.mothBody} animate={intro} delay={980} />
            </g>
          </g>
        </g>
      ) : (
        <g key="moth-off" transform="translate(198 36)" aria-hidden="true">
          <g style={moving("wat-fly-off 700ms cubic-bezier(0.4, 0, 0.7, 0.6) forwards", "50% 50%")}>
            <Sketch shapes={shapes.moth} />
            <Sketch shapes={shapes.mothBody} />
          </g>
        </g>
      )}
      {fixed && <Sketch shapes={shapes.ok} animate={drawing} delay={820} stagger={120} />}
      <SceneDuck x={330} flip fixed={fixed} seed={seed} pose="point" delay={760} />
    </Scene>
  );
});

/**
 * Permission denied. A door with the thing you were refused written on it, padlocked.
 * Fixed: the shackle pops, the lock drops, the door swings open and there is light inside.
 */
export const PermissionScene = memo(function PermissionScene({ target, fixed }: { target: string; fixed: boolean }) {
  const seed = seedOf(`lock${target}`);
  const shapes = useMemo(
    () => ({
      floor: [ground(seed), shadow(seed, 222, 120)],
      frame: [draw.path("M172 132V22H272V132", { seed, roughness: STEADY, strokeWidth: MARKER })],
      light: [
        draw.rect(174, 24, 96, 108, { seed: seed + 1, roughness: 0, stroke: "none", fill: "var(--hl-wash)", fillStyle: "solid" }),
        draw.rect(178, 28, 88, 102, { seed: seed + 2, roughness: STEADY, stroke: "none", fill: "var(--hl-hatch)", fillStyle: "hachure", hachureGap: 5, fillWeight: 2, hachureAngle: -52 }),
      ],
      door: [
        draw.rect(176, 26, 92, 106, { seed: seed + 3, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" }),
        draw.rect(188, 62, 68, 26, { seed: seed + 4, roughness: STEADY, strokeWidth: FINE, stroke: SOFT }),
        draw.rect(188, 96, 68, 26, { seed: seed + 5, roughness: STEADY, strokeWidth: FINE, stroke: SOFT }),
        draw.rect(182, 34, 80, 20, { seed: seed + 6, roughness: STEADY, strokeWidth: FINE, fill: "var(--hl-wash)", fillStyle: "solid" }),
      ],
      hasp: [draw.rect(246, 68, 14, 22, { seed: seed + 7, roughness: STEADY, strokeWidth: FINE, fill: PAPER, fillStyle: "solid" })],
      shackle: [draw.path("M245 92V82C245 70 261 70 261 82V92", { seed: seed + 8, roughness: STEADY, strokeWidth: MARKER })],
      body: [
        draw.path("M239 90H267Q270 90 270 93V111Q270 114 267 114H239Q236 114 236 111V93Q236 90 239 90Z", { seed: seed + 9, roughness: STEADY, strokeWidth: PEN, fill: HL, fillStyle: "solid" }),
        draw.path("M240 96h3M240 101h3", { seed: seed + 10, roughness: STEADY, stroke: "color-mix(in srgb, var(--beak) 70%, var(--ink))", strokeWidth: FINE }),
      ],
      keyhole: [draw.circle(253, 99, 5, { seed: seed + 11, roughness: STEADY, stroke: "none", fill: EYE, fillStyle: "solid" }), draw.path("M253 100L250.6 107H255.4Z", { seed: seed + 12, roughness: STEADY, stroke: "none", fill: EYE, fillStyle: "solid" })],
      click: [draw.path("M270 74l6 -5M274 84l8 -1M266 66l2 -7", { seed: seed + 13, roughness: STEADY, stroke: OK, strokeWidth: PEN })],
      ok: [sparkle(seed + 14, 292, 40), sparkle(seed + 15, 150, 30, 5)],
    }),
    [seed],
  );
  const intro = useDrawOn(0, 1600);
  const drawing = useDrawOn(fixed, 1800);
  return (
    <Scene label={fixed ? `${target}: unlocked` : `${target} is locked: permission denied`}>
      <Sketch shapes={shapes.floor} animate={intro} />
      {fixed && <Sketch shapes={shapes.light} />}
      <g key={fixed ? "open" : "shut"} style={moving(fixed ? "wat-door 700ms cubic-bezier(0.23, 1, 0.32, 1) 900ms both" : undefined, "0% 50%")}>
        <Sketch shapes={shapes.door} animate={intro} delay={120} stagger={90} />
        <Say x={222} y={48.5} size={Math.min(12.5, 78 / (Math.min(target.length, 12) * 0.6))} weight={700} code>{clip(target, 12)}</Say>
        <Sketch shapes={shapes.hasp} animate={intro} delay={500} />
      </g>
      <Sketch shapes={shapes.frame} animate={intro} />
      <g key={fixed ? "drop" : "lock"} style={moving(fixed ? "wat-lock-drop 520ms cubic-bezier(0.5, 0, 0.75, 0) 520ms both" : undefined, "50% 0%")}>
        <g style={moving(fixed ? "wat-shackle 520ms cubic-bezier(0.23, 1, 0.32, 1) both" : undefined, "100% 100%")}>
          <Sketch shapes={shapes.shackle} animate={intro} delay={560} />
        </g>
        <Sketch shapes={shapes.body} animate={intro} delay={620} stagger={80} />
        <g style={moving(fixed ? "wat-turn 260ms cubic-bezier(0.23, 1, 0.32, 1) both" : undefined, "50% 40%")}>
          <Sketch shapes={shapes.keyhole} />
        </g>
      </g>
      {fixed && <Sketch shapes={shapes.click} animate={drawing} delay={140} stagger={60} />}
      {fixed && <Sketch shapes={shapes.ok} animate={drawing} delay={1300} stagger={120} />}
      <SceneDuck x={92} fixed={fixed} seed={seed} delay={1200} />
    </Scene>
  );
});

/**
 * A dashed motion line. rough.js has no dashes, so this one is a plain path, slightly bent. Frozen
 * (html[data-still]) it carries no fade at all, like Sketch: a fade that ends when the draw-on timer
 * fires left the strokes after it on a layer of their own until then, so the shot depended on timing.
 */
function Dashed({ d, color = SOFT, delay = 0, animate }: { d: string; color?: string; delay?: number; animate?: boolean }) {
  return <path d={d} style={{ fill: "none", stroke: color, strokeWidth: FINE, strokeDasharray: "4 5", strokeLinecap: "round", ...(animate && !still() ? { opacity: 0, animation: `wat-fade 300ms cubic-bezier(0.23, 1, 0.32, 1) ${delay}ms forwards` } : {}) }} />;
}

/**
 * git push rejected. Your commits (yellow) went one way, the remote's (grey) another, and the
 * push bounced. Fixed: pull --rebase lifts your commits onto the end of the remote's line.
 */
export const PushRejectedScene = memo(function PushRejectedScene({ ahead, behind, fixed }: { ahead: number; behind: number; fixed: boolean }) {
  // Up to four dots a side; more than that and the label says how many.
  const a = Math.max(1, Math.min(ahead || 2, 4));
  const b = Math.max(1, Math.min(behind || 2, 4));
  const seed = seedOf(`push${a}${b}`);
  const X0 = 120, TOP = 52, LOW = 106;
  const step = Math.max(26, Math.min(40, 176 / (a + b)));
  const remoteEnd = X0 + (b - 1) * step;
  const yourEnd = X0 + (a - 1) * step;
  const tip = remoteEnd + a * step; // where your last commit lands after the rebase
  // close enough to point at the bounce, clear of where your commits land
  const duckX = Math.min(350, Math.max(remoteEnd + 38, tip) + 62);
  const shapes = useMemo(() => {
    const dot = (x: number, y: number, fill: string, s: number) => draw.circle(x, y, 16, { seed: s, roughness: STEADY, strokeWidth: PEN, fill, fillStyle: "solid" });
    return {
      base: [draw.line(30, 79, 66, 79, { seed, roughness: STEADY, strokeWidth: PEN }), dot(52, 79, PAPER, seed + 1)],
      remoteLine: [draw.path(`M60 79C84 79 88 ${TOP} ${X0} ${TOP}H${remoteEnd}`, { seed: seed + 2, roughness: STEADY, strokeWidth: PEN })],
      remote: Array.from({ length: b }, (_, i) => dot(X0 + i * step, TOP, "color-mix(in srgb, var(--ink-soft) 45%, var(--paper))", seed + 10 + i)),
      yourLine: [draw.path(`M60 79C84 79 88 ${LOW} ${X0} ${LOW}H${yourEnd}`, { seed: seed + 3, roughness: STEADY, strokeWidth: PEN })],
      yours: Array.from({ length: a }, (_, i) => dot(0, 0, HL, seed + 20 + i)),
      no: [draw.path(`M${remoteEnd + 27} ${TOP + 13}l11 11M${remoteEnd + 38} ${TOP + 13}l-11 11`, { seed: seed + 5, roughness: STEADY, stroke: RED, strokeWidth: MARKER })],
      link: [draw.line(remoteEnd + 9, TOP, tip, TOP, { seed: seed + 6, roughness: STEADY, strokeWidth: PEN })],
      up: [draw.path(`M${tip} ${TOP - 13}V${TOP - 38}M${tip - 7} ${TOP - 30}L${tip} ${TOP - 39}L${tip + 7} ${TOP - 30}`, { seed: seed + 7, roughness: STEADY, stroke: OK, strokeWidth: MARKER })],
      ok: [sparkle(seed + 8, tip + 20, 22, 5), sparkle(seed + 9, X0 - 30, 30, 4)],
      // a bit of ground under the duck, so it stands somewhere instead of floating by the graph
      floor: [ground(seed + 4, duckX - 40, duckX + 38), shadow(seed + 4, duckX, 62)],
    };
  }, [seed, a, b, step, remoteEnd, yourEnd, tip, duckX]);
  const intro = useDrawOn(0, 1800);
  const drawing = useDrawOn(fixed, 1800);
  // The push: up from your last commit, curling at the remote's tip, and refused there.
  const bounce = `M${yourEnd + 14} ${LOW - 4}C${remoteEnd + 30} ${LOW - 4} ${remoteEnd + 42} ${TOP + 34} ${remoteEnd + 30} ${TOP + 16}`;
  return (
    <Scene label={fixed ? "Your commits replayed on top of the remote's, then pushed" : `Push rejected: ${b} new on the remote, ${a} of yours not on it`}>
      <Sketch shapes={shapes.base} animate={intro} />
      <Sketch shapes={shapes.remoteLine} animate={intro} delay={160} />
      <Sketch shapes={shapes.remote} animate={intro} delay={420} stagger={90} />
      <Say x={(X0 + remoteEnd) / 2} y={TOP - 17} size={13} weight={500} color={SOFT}>{behind > 4 ? `origin +${behind}` : "origin"}</Say>
      <g key={fixed ? "gone" : "line"} style={fixed ? { animation: "wat-fade-out 360ms cubic-bezier(0.23, 1, 0.32, 1) 120ms both" } : undefined}>
        <Sketch shapes={shapes.yourLine} animate={intro} delay={260} />
        <Say x={(X0 + yourEnd) / 2} y={LOW + 27} size={13} weight={600}>{ahead > 4 ? `yours +${ahead}` : "yours"}</Say>
      </g>
      {!fixed && (
        <g key="bounce">
          <Dashed d={bounce} animate={intro} delay={900} />
          <Sketch shapes={shapes.no} animate={intro} delay={1150} stagger={140} />
        </g>
      )}
      {fixed && <Sketch shapes={shapes.link} animate={drawing} delay={300} />}
      {Array.from({ length: a }, (_, i) => {
        const from = { x: X0 + i * step, y: LOW };
        const to = { x: remoteEnd + (i + 1) * step, y: TOP };
        return (
          <g key={i} transform={`translate(${from.x} ${from.y})`}>
            <g style={fixed ? { ["--dx" as string]: `${to.x - from.x}px`, ["--dy" as string]: `${to.y - from.y}px`, animation: `wat-rebase 640ms cubic-bezier(0.5, 0, 0.3, 1) ${360 + i * 110}ms both` } : undefined}>
              <Sketch shapes={[shapes.yours[i]!]} animate={intro} delay={520 + i * 90} />
            </g>
          </g>
        );
      })}
      {fixed && <Sketch shapes={[...shapes.up, ...shapes.ok]} animate={drawing} delay={1100} stagger={140} />}
      <Sketch shapes={shapes.floor} animate={intro} />
      <SceneDuck x={duckX} flip fixed={fixed} seed={seed} scale={0.92} pose="point" delay={1000} />
    </Scene>
  );
});

/**
 * Docker isn't running: the whale is asleep, containers dark on its back, the duck bobbing
 * beside it. Fixed: it wakes, blows, and the containers light up.
 */
export const DockerScene = memo(function DockerScene({ fixed }: { fixed: boolean }) {
  const seed = 4111;
  const reduced = useReducedMotion();
  const shapes = useMemo(() => {
    // Lit containers get a wash under the hatching so they cover the dark ones they light up.
    const box = (x: number, y: number, s: number, lit: boolean) => [
      ...(lit ? [draw.rect(x, y, 19, 14, { seed: s, roughness: 0, stroke: "none", fill: "var(--hl-wash)", fillStyle: "solid" })] : []),
      draw.rect(x, y, 19, 14, { seed: s, roughness: STEADY, strokeWidth: FINE, fill: lit ? "var(--hl-hatch)" : SOFT, fillStyle: "hachure", hachureGap: lit ? 2.6 : 3.2, fillWeight: lit ? 1.6 : 0.8, hachureAngle: -50 }),
    ];
    const stack = (lit: boolean) => [box(146, 44, seed + 1, lit), box(166, 44, seed + 2, lit), box(186, 44, seed + 3, lit), box(156, 30, seed + 4, lit), box(176, 30, seed + 5, lit)].flat();
    return {
      sea: [draw.rect(16, 114, 368, 18, { seed, roughness: LOOSE, stroke: "none", fill: WATER, fillStyle: "hachure", hachureGap: 5, fillWeight: 0.8, hachureAngle: 84 })],
      whale: [
        draw.path("M84 112C76 86 94 60 136 58C178 56 214 68 236 84C244 89 252 86 260 76C262 66 270 56 280 52C278 60 276 64 270 70C278 70 284 70 290 74C282 80 274 82 268 84C264 96 258 108 244 112Z", { seed: seed + 6, roughness: STEADY, bowing: 0.6, strokeWidth: PEN, fill: "color-mix(in srgb, var(--biro) 20%, var(--paper))", fillStyle: "solid" }),
        draw.path("M88 98C98 104 114 104 126 99", { seed: seed + 7, roughness: STEADY, strokeWidth: FINE }),
        draw.path("M172 86q8 4 14 -2M188 92q6 3 10 -1", { seed: seed + 8, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
        draw.path("M142 59h66", { seed: seed + 9, roughness: STEADY, strokeWidth: FINE }),
      ],
      dark: stack(false),
      lit: stack(true),
      shut: [draw.path("M107 81q5 4 10 0", { seed: seed + 10, roughness: STEADY, strokeWidth: PEN })],
      // the whale is drawn in ink, not painted like the duck, so its eye is ink too
      open: [draw.circle(112, 80, 6, { seed: seed + 11, roughness: STEADY, fill: INK, fillStyle: "solid", strokeWidth: FINE }), draw.circle(113.3, 78.6, 1.8, { seed: seed + 12, roughness: 0, stroke: "none", fill: PAPER, fillStyle: "solid" })],
      zzz: [draw.path("M120 42h8l-8 9h8", { seed: seed + 13, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }), draw.path("M133 26h6l-6 7h6", { seed: seed + 14, roughness: STEADY, stroke: SOFT, strokeWidth: FINE })],
      spout: [
        draw.path("M104 60C102 48 96 40 86 36", { seed: seed + 15, roughness: STEADY, stroke: WATER, strokeWidth: MARKER }),
        draw.path("M106 60C106 46 107 36 108 24", { seed: seed + 16, roughness: STEADY, stroke: WATER, strokeWidth: MARKER }),
        draw.path("M108 60C112 48 118 40 128 36", { seed: seed + 17, roughness: STEADY, stroke: WATER, strokeWidth: MARKER }),
        draw.circle(80, 42, 3, { seed: seed + 18, roughness: STEADY, stroke: WATER, strokeWidth: FINE }),
        draw.circle(134, 42, 3, { seed: seed + 19, roughness: STEADY, stroke: WATER, strokeWidth: FINE }),
      ],
      waves: [
        draw.path("M16 112q12 -6 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0", { seed: seed + 20, roughness: STEADY, stroke: WATER, strokeWidth: PEN }),
        draw.path("M36 124q10 -4 20 0t20 0M212 126q10 -4 20 0t20 0", { seed: seed + 21, roughness: STEADY, stroke: WATER, strokeWidth: FINE }),
      ],
      ok: [sparkle(seed + 22, 228, 26), sparkle(seed + 23, 62, 70, 5)],
    };
  }, []);
  const intro = useDrawOn(0, 1600);
  const drawing = useDrawOn(fixed, 1600);
  return (
    <Scene label={fixed ? "Docker is up: the whale is awake" : "Docker isn't running: the whale is asleep"}>
      <g style={{ opacity: 0.2 }}>
        <Sketch shapes={shapes.sea} animate={intro} />
      </g>
      <g key={fixed ? "awake" : "asleep"} style={moving(fixed ? "wat-wake 900ms cubic-bezier(0.23, 1, 0.32, 1) both" : undefined, "50% 100%")}>
        <Sketch shapes={shapes.whale} animate={intro} delay={80} stagger={120} />
        <Sketch shapes={shapes.dark} animate={!fixed && intro} delay={500} stagger={70} />
        {fixed && <Sketch shapes={shapes.lit} animate={drawing} delay={420} stagger={60} />}
        {fixed ? <Sketch shapes={shapes.open} /> : <Sketch shapes={shapes.shut} animate={intro} delay={700} />}
      </g>
      {fixed ? <Sketch shapes={shapes.spout} animate={drawing} delay={260} stagger={70} /> : <g style={reduced ? undefined : { animation: "wat-zzz 2.6s ease-in-out infinite" }}><Sketch shapes={shapes.zzz} animate={intro} delay={900} stagger={180} /></g>}
      <g style={reduced ? undefined : moving("wat-float 2.8s ease-in-out infinite", "50% 100%")}>
        <SceneDuck x={344} y={115} flip fixed={fixed} seed={seed} scale={0.9} delay={700} />
      </g>
      <Sketch shapes={shapes.waves} animate={intro} delay={40} stagger={160} />
      {fixed && <Sketch shapes={shapes.ok} animate={drawing} delay={1000} stagger={120} />}
    </Scene>
  );
});

// The note's bottom-right corner is torn off: a ragged tear from the right edge, under the line
// the error is written on, down to the bottom edge. The error itself stays whole on the note.
const TEAR: [number, number][] = [
  [272, 70], [270.6, 75.2], [266.1, 76.6], [264.6, 81.7], [259.7, 82.7], [257, 86.4], [251.5, 86.8], [249.1, 90.7], [244.4, 92], [241.7, 95.7],
  [236.4, 96.2], [234.1, 100.4], [231.3, 103.9], [226.8, 105.5], [225.5, 110.7], [221.8, 113.1], [220.3, 118.1], [216.1, 120], [212, 122],
];
const tearPath = TEAR.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("");
const NOTE = `M128 26L272 26${TEAR.map(([x, y]) => `L${x} ${y}`).join("")}L128 122Z`;
const CORNER = `${TEAR.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join("")}L272 122Z`;
/** A strip of tape across the tear at TEAR[i], lying across it. */
function tapeAt(i: number): string {
  const [x0, y0] = TEAR[Math.max(0, i - 3)]!;
  const [x1, y1] = TEAR[Math.min(TEAR.length - 1, i + 3)]!;
  const [cx, cy] = TEAR[i]!;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const t = [(x1 - x0) / len, (y1 - y0) / len];
  const n = [-t[1]!, t[0]!];
  const p = (u: number, v: number) => `${(cx + n[0]! * u + t[0]! * v).toFixed(1)} ${(cy + n[1]! * u + t[1]! * v).toFixed(1)}`;
  return `M${p(-19, -6.5)}L${p(19, -7.5)}L${p(19.5, 6)}L${p(-18.5, 7)}Z`;
}

/**
 * Anything else: a note with the error on it, its corner torn off. Fixed: the corner goes back
 * and two strips of tape hold it.
 */
export const OtherScene = memo(function OtherScene({ word, fixed }: { word: string; fixed: boolean }) {
  const seed = seedOf(`note${word}`);
  const id = "wat-tear" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const shown = clip(word, 14);
  // Written across the note between the margin and the edge; a long word is written smaller.
  const size = Math.min(19, 112 / (shown.length * 0.6));
  const shapes = useMemo(
    () => ({
      floor: [ground(seed, 24, 120)],
      shadowL: [draw.path(NOTE, { seed, roughness: 0, stroke: "none", fill: SOFT, fillStyle: "hachure", hachureGap: 3.2, fillWeight: 0.7, hachureAngle: -30 })],
      shadowR: [draw.path(CORNER, { seed: seed + 1, roughness: 0, stroke: "none", fill: SOFT, fillStyle: "hachure", hachureGap: 3.2, fillWeight: 0.7, hachureAngle: -30 })],
      sheetL: [draw.path(NOTE, { seed: seed + 2, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" })],
      sheetR: [draw.path(CORNER, { seed: seed + 3, roughness: STEADY, strokeWidth: PEN, fill: PAPER, fillStyle: "solid" })],
      rules: [
        ...[48, 64, 80, 96, 112].map((y, i) => draw.line(130, y, 270, y, { seed: seed + 4 + i, roughness: STEADY, stroke: "color-mix(in srgb, var(--biro) 35%, transparent)", strokeWidth: FINE })),
        draw.line(146, 28, 146, 120, { seed: seed + 10, roughness: STEADY, stroke: "color-mix(in srgb, var(--pen) 45%, transparent)", strokeWidth: FINE }),
        draw.path("M154 92q6 -5 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0M154 108q6 -5 12 0t12 0t12 0t12 0t12 0t12 0", { seed: seed + 11, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
      ],
      tape: [tapeAt(4), tapeAt(14)].map((d, i) => draw.path(d, { seed: seed + 12 + i, roughness: STEADY, strokeWidth: FINE, stroke: SOFT, fill: "color-mix(in srgb, var(--hl) 50%, transparent)", fillStyle: "solid" })),
      ok: [tick(seed + 14, 278, 14), sparkle(seed + 15, 304, 50, 5)],
    }),
    [seed],
  );
  const intro = useDrawOn(0, 1600);
  const drawing = useDrawOn(fixed, 1600);
  const ease = "transform 700ms cubic-bezier(0.23, 1, 0.32, 1)";
  const writing = (
    <>
      <Sketch shapes={shapes.rules} />
      <Say x={209} y={61} size={size} weight={700} code color={RED}>{shown}</Say>
    </>
  );
  return (
    <Scene label={fixed ? `The note that says ${word}, taped back together` : `A note that says ${word}, its corner torn off`}>
      <defs>
        <clipPath id={`${id}l`}><path d={NOTE} /></clipPath>
        <clipPath id={`${id}r`}><path d={CORNER} /></clipPath>
      </defs>
      <Sketch shapes={shapes.floor} animate={intro} />
      <g style={{ transform: fixed ? "none" : "translate(-8px, 2px) rotate(-4deg)", transformBox: "fill-box", transformOrigin: "0% 100%", transition: ease }}>
        <g style={{ opacity: 0.4 }} transform="translate(3 4)"><Sketch shapes={shapes.shadowL} /></g>
        <Sketch shapes={shapes.sheetL} animate={intro} delay={100} />
        <g clipPath={`url(#${id}l)`}>{writing}</g>
      </g>
      <g style={{ transform: fixed ? "none" : "translate(16px, 7px) rotate(9deg)", transformBox: "fill-box", transformOrigin: "100% 100%", transition: ease }}>
        <g style={{ opacity: 0.4 }} transform="translate(3 4)"><Sketch shapes={shapes.shadowR} /></g>
        <Sketch shapes={shapes.sheetR} animate={intro} delay={220} />
        <g clipPath={`url(#${id}r)`}>{writing}</g>
      </g>
      {fixed && (
        <>
          <path d={tearPath} style={{ fill: "none", stroke: "color-mix(in srgb, var(--ink-soft) 60%, transparent)", strokeWidth: FINE, strokeDasharray: "2 3" }} />
          <g key="tape" style={moving("wat-tape 260ms cubic-bezier(0.23, 1, 0.32, 1) 640ms both", "0% 50%")}><Sketch shapes={shapes.tape.slice(0, 1)} /></g>
          <g key="tape2" style={moving("wat-tape 260ms cubic-bezier(0.23, 1, 0.32, 1) 800ms both", "0% 50%")}><Sketch shapes={shapes.tape.slice(1)} /></g>
          <Sketch shapes={shapes.ok} animate={drawing} delay={1000} stagger={120} />
        </>
      )}
      <SceneDuck x={60} fixed={fixed} seed={seed} pose="pencil" before="worried" delay={900} />
    </Scene>
  );
});
