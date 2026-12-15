import { BELLY_X, BODY, EYES, TILE, WING, type InkPath } from "./duck-ink";

/** Generated ink as <path>s. Colours are CSS variables (set by .duck-ink), so they go in style. */
export function Ink({ paths }: { paths: readonly (readonly [string, string | 0, number, string | 0])[] | readonly InkPath[] }) {
  return (
    <>
      {paths.map(([d, stroke, width, fill], i) => (
        <path key={i} d={d} style={{ stroke: stroke || "none", strokeWidth: width || undefined, fill: fill || "none" }} />
      ))}
    </>
  );
}

/**
 * The app icon, drawn the way the app's build draws it (apps/panel/scripts/icons.tsx): graph
 * paper, an inked border and a red question mark. `withDuck` puts the duck in it, as in the app;
 * without, the tile waits empty for the scroll duck, which starts out sitting exactly there.
 */
export function AppIcon({ withDuck }: { withDuck: boolean }) {
  const d = TILE.duck;
  return (
    <svg className="app-icon-svg duck-ink" viewBox="0 0 100 100" role="img" aria-label="wat app icon">
      <path d={TILE.shape} style={{ fill: "var(--paper)" }} />
      <path d={TILE.grid} clipPath="url(#app-icon-clip)" style={{ stroke: "var(--paper-line)", strokeWidth: 0.45, fill: "none" }} />
      <clipPath id="app-icon-clip">
        <path d={TILE.shape} />
      </clipPath>
      <Ink paths={TILE.border} />
      <Ink paths={TILE.question} />
      {withDuck && (
        <g transform={`translate(${d.x} ${d.y}) scale(${d.scale}) translate(${-BELLY_X} 0)`}>
          <Ink paths={BODY} />
          <Ink paths={WING} />
          <Ink paths={EYES.wat} />
        </g>
      )}
    </svg>
  );
}
