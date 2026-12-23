/**
 * The landing page's duck, as path data: the app's own duck (packages/library/src/ink/art/duck.tsx),
 * inked by the same rough.js pens with the same seeds as the app icon, and the few things it
 * wears on the way down the page, and the page's buttons and arrow. Written out once, so the
 * landing page draws them with plain <path>s and ships no rough.js. Run from the repo root after changing the duck or the icon:
 *
 *   npx tsx apps/web-demo/scripts/landing-duck.tsx           writes src/landing/duck-ink.ts
 *   npx tsx apps/web-demo/scripts/landing-duck.tsx --check   exits 1 if that file is out of date
 *
 * Coordinates are the duck's own (Duck in art.tsx: facing right, belly on y = 0); the middle of
 * its belly, where it sits and the point it turns about, is at x = BELLY_X.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Duck } from "../../../packages/library/src/ink/art";
import { draw, LOOSE, MARKER, PEN as BOX, roundRect, Sketch, STEADY, type Drawable } from "../../../packages/library/src/ink/ink";

// tsx compiles JSX here and in the library the classic way (React.createElement).
(globalThis as { React?: unknown }).React = React;

const HERE = fileURLToPath(import.meta.url);
const OUT = path.join(path.dirname(HERE), "../src/landing/duck-ink.ts");

/** One stroke or fill: d, stroke (0 for none), stroke width, fill (0 for none). */
type Path = [string, string | 0, number, string | 0];

const round = (d: string) => d.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10)).replace(/,\s*/g, " ");

/** Every <path> of some markup, in drawing order. */
function pathsOf(markup: string): Path[] {
  const out: Path[] = [];
  for (const m of markup.matchAll(/<path d="([^"]*)"[^>]*style="([^"]*)"/g)) {
    const style = Object.fromEntries(m[2]!.split(";").map((kv) => kv.split(":") as [string, string]));
    const stroke = style.stroke && style.stroke !== "none" ? style.stroke : 0;
    const fill = style.fill && style.fill !== "none" ? style.fill : 0;
    out.push([round(m[1]!), stroke, stroke ? Number(style["stroke-width"]) : 0, fill]);
  }
  return out;
}
const ink = (shapes: Drawable[]) => pathsOf(renderToStaticMarkup(<svg><Sketch shapes={shapes} /></svg>));
const duck = (props: React.ComponentProps<typeof Duck>) => pathsOf(renderToStaticMarkup(<svg><Duck {...props} /></svg>));

/** The pens Duck draws with (art.tsx). */
const PEN = 1.7;
const FINE = 1.2;
const PAPER = "var(--paper)";
const GLASS = "color-mix(in srgb, var(--paper) 55%, transparent)";

/**
 * The icon's duck, part by part. Duck draws, in order: body (fill, line), beak (fill, line), mouth,
 * wing (fill, line), the wing's crease, and the face. A new part in Duck stops this until it is
 * placed here.
 */
function parts() {
  const all = duck({ mood: "none", seed: 3 });
  if (all.length !== 8) throw new Error(`the duck has ${all.length} paths, landing-duck.tsx knows 8: place the new ones`);
  const body = all.slice(0, 5);
  const wing = all.slice(5, 8);
  // The pencil pose: the same body, and a wing that holds a pencil (pencil first, then the wing).
  const pencilled = duck({ mood: "none", pose: "pencil", seed: 3 });
  const pencil = pencilled.slice(5, pencilled.length - 2);
  const pencilWing = pencilled.slice(pencilled.length - 2);
  if (JSON.stringify(pencilled.slice(0, 5)) !== JSON.stringify(body)) throw new Error("the pencil pose changed the body");
  // The pointing wing, for holding a magnifying glass up.
  const pointing = duck({ mood: "none", pose: "point", seed: 3 });
  const pointWing = pointing.slice(5);
  // Faces: the icon's wide eye ("wat"), the everyday one, asleep and happy.
  const face = (mood: "wat" | "plain" | "asleep" | "happy") => duck({ mood, seed: 3 }).slice(8);
  return { body, wing, pencil, pencilWing, pointWing, eyes: { wat: face("wat"), plain: face("plain"), asleep: face("asleep"), happy: face("happy") } };
}

/** What it wears. Drawn with the duck's pens, around its head (top at about (17, -50)). */
function props() {
  return {
    // Reading glasses: one round lens in front of the eye, an arm back to where an ear would be.
    glasses: ink([
      draw.circle(22.6, -39.2, 10.4, { seed: 41, roughness: 0.35, strokeWidth: FINE + 0.1, fill: GLASS, fillStyle: "solid" }),
      draw.path("M17.5 -40.6C13 -42.2 8.5 -43 5 -42.4", { seed: 42, roughness: 0.35, strokeWidth: FINE, disableMultiStroke: true }),
      draw.path("M27.6 -40.4L30.6 -41.4", { seed: 43, roughness: 0.2, strokeWidth: FINE, disableMultiStroke: true }),
    ]),
    // A hard hat: a dome with a rib, and a peak over the beak.
    hardhat: ink([
      draw.path("M4.5 -45.5C4 -56 10 -61.5 17.5 -61.5C25 -61.5 31 -56 30.5 -46Z", { seed: 51, roughness: 0.45, strokeWidth: PEN - 0.1, fill: PAPER, fillStyle: "solid" }),
      draw.path("M2 -45.2C12 -47.2 26 -47.2 38 -44.6", { seed: 52, roughness: 0.4, strokeWidth: PEN + 0.3 }),
      draw.path("M17.4 -61C16.6 -57 16.6 -51 17.2 -46.6", { seed: 53, roughness: 0.3, strokeWidth: FINE, disableMultiStroke: true }),
    ]),
    // A magnifying glass, held up in front of the beak by the pointing wing.
    magnifier: ink([
      draw.line(41, -26.5, 48.6, -35.6, { seed: 61, roughness: 0.3, strokeWidth: 2.6, stroke: "color-mix(in srgb, var(--beak) 55%, var(--ink))" }),
      draw.circle(53.2, -41.2, 14, { seed: 62, roughness: 0.35, strokeWidth: PEN, fill: GLASS, fillStyle: "solid" }),
      draw.path("M49.4 -44.2Q50.6 -46.2 53 -46.6", { seed: 63, roughness: 0.2, strokeWidth: 1, stroke: PAPER, disableMultiStroke: true }),
    ]),
    // A party hat: a striped cone, tipped back a little, with a pompom.
    partyhat: ink([
      draw.path("M7.5 -47.5L15.5 -70L27.5 -49.5C21 -46.6 13.5 -46.2 7.5 -47.5Z", { seed: 71, roughness: 0.45, strokeWidth: PEN - 0.1, fill: "color-mix(in srgb, var(--biro) 78%, var(--paper))", fillStyle: "solid" }),
      draw.path("M11.6 -59C15 -58.6 19 -59.6 21.6 -60.6M9.6 -53C15 -52.6 20 -53.6 24.4 -55.2", { seed: 72, roughness: 0.4, strokeWidth: 2.2, stroke: PAPER, disableMultiStroke: true }),
      draw.circle(15.4, -71.2, 5.4, { seed: 73, roughness: 0.3, strokeWidth: FINE, fill: "var(--pen)", fillStyle: "solid" }),
    ]),
    // A nightcap that flops back over its head, and a pompom at the end.
    nightcap: ink([
      draw.path("M5 -45C3 -55 9 -61 18 -61C11 -62 1 -60 -6 -53C-9 -50 -10.5 -46.5 -10 -43C-6.5 -48 -1 -50 5 -45Z", { seed: 81, roughness: 0.45, strokeWidth: PEN - 0.1, fill: "color-mix(in srgb, var(--biro) 34%, var(--paper))", fillStyle: "solid" }),
      draw.path("M4 -45.5C3.5 -56 10 -61.5 18 -61.5C26 -61.5 31.5 -55 30.5 -46.5C22 -49.5 12 -49 4 -45.5Z", { seed: 82, roughness: 0.45, strokeWidth: PEN - 0.1, fill: "color-mix(in srgb, var(--biro) 34%, var(--paper))", fillStyle: "solid" }),
      draw.path("M3.4 -45.2C12 -49.6 23 -50 31 -46.4L31.4 -43C23 -46.4 12 -46 3.2 -41.8Z", { seed: 83, roughness: 0.4, strokeWidth: FINE, fill: PAPER, fillStyle: "solid" }),
      draw.circle(-10.6, -41.6, 6, { seed: 84, roughness: 0.3, strokeWidth: FINE, fill: PAPER, fillStyle: "solid" }),
    ]),
  };
}

/** Marks: a startled red "!", and the "z" of a nap. */
function marks() {
  return {
    bang: ink([
      draw.path("M31.6 -73.5L30.4 -62.5", { seed: 91, roughness: 0.3, stroke: "var(--pen)", strokeWidth: 2.4 }),
      draw.circle(30, -57.8, 2.6, { seed: 92, roughness: 0.2, stroke: "var(--pen)", fill: "var(--pen)", fillStyle: "solid" }),
    ]),
    z: ink([draw.path("M0 0h6l-6 7h6", { seed: 93, roughness: 0.3, stroke: "var(--ink-soft)", strokeWidth: 1.5 })]),
  };
}

/** The page's buttons are all one size, so each is inked once. */
const BUTTON = { w: 240, h: 56, r: 11 };

/** A button as InkBox draws it (ink.tsx): the panel's yellow one, or a plain one on paper. */
function button(kind: "go" | "plain", seed: number): Path[] {
  const { w, h, r } = BUTTON;
  const weight = kind === "go" ? MARKER : BOX;
  const edge = roundRect(1.5, 1.5, w - 3, h - 3, r);
  const fill = draw.path(edge, { seed, roughness: 0, stroke: "none", fill: kind === "go" ? "var(--hl-wash)" : PAPER, fillStyle: "solid" });
  const hatch = draw.path(roundRect(5, 5, w - 10, h - 10, r), { seed, roughness: STEADY, stroke: "none", fill: "var(--hl)", fillStyle: "hachure", hachureGap: weight * 2.5, hachureAngle: -52, fillWeight: weight * 1.2 });
  const outline = draw.path(edge, { seed, roughness: LOOSE, bowing: 0.8, stroke: "var(--ink)", strokeWidth: weight });
  return ink(kind === "go" ? [fill, hatch, outline] : [fill, outline]);
}

/** Each button twice, by the same hand: the second is what a hover redraws. */
const buttons = () => ({ go: [button("go", 21), button("go", 34)], plain: [button("plain", 55), button("plain", 89)] });

/** The arrow from the note to the screen beside it, pointing right, in a 92 by 40 box. */
const arrow = () => ink([
  draw.path("M3 9C24 2 58 4 86 28", { seed: 14, roughness: STEADY, stroke: "var(--ink)", strokeWidth: BOX }),
  draw.path("M70.5 27.5L87 29L83.5 13", { seed: 15, roughness: STEADY, stroke: "var(--ink)", strokeWidth: BOX }),
]);

/**
 * The app icon as the panel's build draws it for Linux (apps/panel/scripts/icons.tsx, LINUX: a
 * 3-unit margin, grid, border and question mark), in a 100-unit square, with its duck taken out:
 * `duck` says where the duck sits (its belly's middle) and how big it is.
 */
function tile() {
  const m = 3;
  const w = 100 - 2 * m;
  const r = w * 0.225;
  const shape = roundRect(m, m, w, w, r);
  const grid: string[] = [];
  const step = w / 8;
  for (let i = 1; i < 8; i++) {
    const at = m + i * step;
    grid.push(`M${at} ${m}V${m + w}`, `M${m} ${at}H${m + w}`);
  }
  const s = (w / 80) * 0.8;
  const cx = 50 - 5.75 * s - 3;
  const cy = 50 + 24 * s + 6;
  const k = w / 140;
  const qx = cx + 38 * s;
  const qy = cy - 64 * s;
  return {
    shape: round(shape),
    grid: round(grid.join("")),
    border: ink([draw.path(shape, { seed: 7, roughness: 0.45, bowing: 0.3, strokeWidth: 1.15, stroke: "var(--ink)" })]),
    question: ink([
      draw.path(`M${qx} ${qy}q0 ${-9 * k} ${8 * k} ${-9 * k}q${8 * k} 0 ${8 * k} ${7 * k}q0 ${6 * k} ${-7 * k} ${8 * k}v${5 * k}`, { seed: 12, roughness: 0.4, stroke: "var(--pen)", strokeWidth: 2.2 }),
      draw.circle(qx + 9 * k, qy + 19.5 * k, 2.4, { seed: 13, stroke: "var(--pen)", fill: "var(--pen)", fillStyle: "solid", roughness: 0.2 }),
    ]),
    duck: { x: Math.round((cx + 2 * s) * 1000) / 1000, y: Math.round(cy * 1000) / 1000, scale: Math.round(s * 1000) / 1000 },
  };
}

export function source(): string {
  const p = parts();
  const lines = [
    "// Generated by apps/web-demo/scripts/landing-duck.tsx from the app's duck (packages/library/src/ink).",
    "// Don't edit: change the duck there, then run `npx tsx apps/web-demo/scripts/landing-duck.tsx`.",
    "",
    "/** d, stroke (0: none), stroke width, fill (0: none). */",
    "export type InkPath = [string, string | 0, number, string | 0];",
    "",
    "/** The middle of the duck's belly: where it sits, and what it turns about. */",
    `export const BELLY_X = 2;`,
    "",
  ];
  const emit = (name: string, value: unknown, doc: string) => lines.push(`/** ${doc} */`, `export const ${name} = ${JSON.stringify(value)} as const;`, "");
  emit("BODY", p.body, "Body, beak and mouth.");
  emit("WING", p.wing, "The wing at rest, and its crease.");
  emit("POINT_WING", p.pointWing, "The wing reaching forward (it holds the magnifying glass).");
  emit("PENCIL", p.pencil, "A pencil, held point down in front.");
  emit("PENCIL_WING", p.pencilWing, "The wing that holds the pencil.");
  emit("EYES", p.eyes, "Faces: the icon's wide eye, the everyday one, asleep, happy.");
  emit("PROPS", props(), "What it wears.");
  emit("MARKS", marks(), "A startled red !, and one z of a nap (drawn from its top left).");
  emit("TILE", tile(), "The app icon without its duck, in a 100-unit square; `duck` is where the middle of the duck's belly sits, and its scale.");
  lines.push("/** Every button's size, in px. */", `export const BUTTON = ${JSON.stringify({ w: BUTTON.w, h: BUTTON.h })} as const;`, "");
  emit("BUTTONS", buttons(), "The panel's buttons, each drawn twice.");
  emit("ARROW", arrow(), "An arrow to the right, in a 92 by 40 box.");
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === HERE) {
  const text = source();
  if (process.argv.includes("--check")) {
    const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
    if (now !== text) {
      console.error(`${path.relative(process.cwd(), OUT)} is out of date: run npx tsx apps/web-demo/scripts/landing-duck.tsx`);
      process.exit(1);
    }
    console.log(`${path.relative(process.cwd(), OUT)} is up to date`);
  } else {
    fs.writeFileSync(OUT, text);
    console.log(`wrote ${path.relative(process.cwd(), OUT)} (${(text.length / 1024).toFixed(1)} kB)`);
  }
}
