/**
 * The small drawn icons of a row: servers, disk, branches, commits; and the pencil mark.
 */
import { memo, useMemo } from "react";
import { cn } from "../../cn";
import { draw, roundRect, Sketch, useDrawOn, HL, type Drawable, FINE, PEN, STEADY, LOOSE } from "../ink";
import { PAPER, pencilShapes } from "./duck";

/* ---------------------------------------------------------------------------------------
 * Small drawings that sit in a line of text: Home's row pictures, the Standup note's pencil.
 * Two inks, like the duck: the pen's outline (the row's own colour, so a quiet row draws them
 * in soft pencil) and one spot of yellow. Paper under the outlines, so the grid doesn't show
 * through them. Seeds are fixed: the same picture on every screen and every render.
 * ------------------------------------------------------------------------------------- */

export type RowIconKind = "servers" | "disk" | "branches" | "commits";

/** The yellow of a row picture; a row with nothing to show has it in pencil instead. */
const spot = (quiet?: boolean) => (quiet ? "color-mix(in srgb, currentColor 20%, var(--paper))" : HL);

function rowIconShapes(kind: RowIconKind, quiet?: boolean): Drawable[] {
  const pen = { stroke: "currentColor", strokeWidth: PEN, roughness: STEADY, bowing: 0.6 };
  const fine = { stroke: "currentColor", strokeWidth: FINE, roughness: STEADY, disableMultiStroke: true };
  // (a circle this small drawn twice, rough, comes out as a blob: one steady stroke)
  const dot = { stroke: "currentColor", strokeWidth: FINE, roughness: STEADY, disableMultiStroke: true };
  const paper = { fill: PAPER, fillStyle: "solid" };
  const yellow = { fill: spot(quiet), fillStyle: "solid" };
  switch (kind) {
    case "servers":
      // two dev servers in a stack, each with its light on
      return [
        draw.path(roundRect(3.5, 4.5, 21, 8.5, 2.2), { seed: 611, ...pen, ...paper }),
        draw.path(roundRect(3.5, 15, 21, 8.5, 2.2), { seed: 612, ...pen, ...paper }),
        draw.path("M7.4 8.8h6.4M7.4 19.3h6.4", { seed: 613, ...fine }),
        draw.circle(19.4, 8.75, 3.8, { seed: 614, ...dot, ...yellow }),
        draw.circle(19.4, 19.25, 3.8, { seed: 615, ...dot, ...yellow }),
      ];
    case "disk":
      // a drive seen a little from above: the label on top, a slot and a light in front
      return [
        draw.path("M3.6 13L7.8 5.4H20.2L24.4 13Z", { seed: 621, ...pen, ...yellow }),
        draw.path(roundRect(3.5, 13, 21, 9.5, 2.4), { seed: 622, ...pen, ...paper }),
        draw.path("M7.4 17.8h7", { seed: 623, ...fine }),
        draw.circle(20, 17.8, 2.3, { seed: 624, stroke: "none", roughness: STEADY, fill: "currentColor", fillStyle: "solid" }),
      ];
    case "branches":
      // the trunk, and a merged branch curling off it with its tip in yellow
      return [
        draw.line(8, 3.6, 8, 18.4, { seed: 631, ...pen, strokeWidth: PEN }),
        draw.curve([[8.5, 17.2], [14.6, 15.6], [19.4, 12.8], [20, 9.8]], { seed: 632, ...pen, strokeWidth: PEN }),
        draw.circle(8, 21.4, 6, { seed: 633, ...dot, strokeWidth: PEN, ...paper }),
        draw.circle(20, 7, 6, { seed: 634, ...dot, strokeWidth: PEN, ...yellow }),
      ];
    case "commits":
      // the day's commits counted the way the Standup screen counts them, over a highlighter swipe
      return [
        draw.line(3, 18.2, 25, 16.8, { seed: 641, stroke: quiet ? spot(true) : "var(--hl-hatch)", strokeWidth: 6, roughness: LOOSE, disableMultiStroke: true }),
        ...[7, 11, 15, 19].map((x, i) => draw.line(x, 5.2, x - 0.6, 22.4, { seed: 642 + i, ...pen, strokeWidth: PEN, disableMultiStroke: true })),
        draw.line(3.8, 19.4, 23.4, 8.2, { seed: 646, ...pen, strokeWidth: PEN, disableMultiStroke: true }),
      ];
  }
}

/** The picture at the start of one of Home's rows, drawn on with its box. */
export const RowIcon = memo(function RowIcon({ kind, quiet, className }: { kind: RowIconKind; quiet?: boolean; className?: string }) {
  const shapes = useMemo(() => rowIconShapes(kind, quiet), [kind, quiet]);
  const intro = useDrawOn(0, 1200);
  return (
    <svg viewBox="0 0 28 28" className={cn("wat-icon overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} animate={intro} delay={140} stagger={70} />
    </svg>
  );
});

/** A yellow pencil with its pink eraser: "you can write here". */
export const PencilMark = memo(function PencilMark({ className }: { className?: string }) {
  const shapes = useMemo(() => pencilShapes(17, 3, 4.4, 15.6, 651, 4.4), []);
  return (
    <svg viewBox="0 0 20 20" className={cn("overflow-visible", className)} aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
});
