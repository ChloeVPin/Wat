/**
 * The panel's drawn buttons: close, back, settings.
 */
import { useMemo } from "react";
import { draw, Sketch, PEN, STEADY } from "../../ink/ink";

/** A back arrow, drawn: fixed seed, so it never jitters. */
export function CloseCross() {
  const shapes = useMemo(
    () => [
      draw.path("M5.6 5.4 C9 9 13 13.2 16.6 16.4", { seed: 63, roughness: STEADY, bowing: 0.5, strokeWidth: PEN, stroke: "currentColor" }),
      draw.path("M16.4 5.6 C12.8 9.2 9 12.8 5.4 16.6", { seed: 64, roughness: STEADY, bowing: 0.5, strokeWidth: PEN, stroke: "currentColor" }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 22 22" width={18} height={18} className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

export function BackArrow() {
  const shapes = useMemo(
    () => [
      draw.path("M17.5 11.2 C13 11 9 11.1 5 11", { seed: 61, roughness: STEADY, bowing: 0.6, strokeWidth: PEN, stroke: "currentColor" }),
      draw.path("M10 5.6 L4.6 11 L10 16.4", { seed: 62, roughness: STEADY, bowing: 0.3, strokeWidth: PEN, stroke: "currentColor" }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 22 22" width={20} height={20} className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A cog, drawn. Seven teeth, fixed seed, so it never jitters. */
export function Gear({ size = 20 }: { size?: number }) {
  const shapes = useMemo(() => {
    const n = 7;
    const pts: string[] = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const d = Math.PI / n;
      for (const [r, t] of [[6.6, a - d * 0.95], [9.4, a - d * 0.5], [9.4, a + d * 0.5], [6.6, a + d * 0.95]] as const)
        pts.push(`${(11 + r * Math.cos(t)).toFixed(2)} ${(11 + r * Math.sin(t)).toFixed(2)}`);
    }
    return [
      draw.path(`M${pts.join("L")}Z`, { seed: 51, roughness: STEADY, bowing: 0.4, strokeWidth: PEN, stroke: "currentColor" }),
      draw.circle(11, 11, 6, { seed: 52, roughness: STEADY, strokeWidth: PEN, stroke: "currentColor" }),
    ];
  }, []);
  return (
    <svg viewBox="0 0 22 22" width={size} height={size} className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}
