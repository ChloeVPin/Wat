/**
 * The rows of chips under the demo's window (App.tsx): what each wat release added, then the bad
 * moments to try. A chip plays its scene; the one picked last is scribbled in with highlighter.
 */
import { InkBox } from "@wat/library";
import { reducedMotion } from "./page";

export type ChipRow = readonly [label: string, says: string, chips: readonly { id: string; chip: string; go: () => void }[]];

export function ChipRows({ rows, active }: { rows: readonly ChipRow[]; active: string | null }) {
  return rows.map(([label, says, chips]) => (
    <nav key={label} className="demo-chips" aria-label={label}>
      <span className="demo-chips-label">{says}</span>
      {chips.map((s) => (
        // The picked chip is scribbled in with highlighter, like the panel's own yellow buttons, in
        // both themes (dark mode lifts the letters off the scribble), so switching theme doesn't
        // ink it again.
        <InkBox
          key={s.id}
          as="button"
          type="button"
          radius={9}
          weight={1.3}
          fill={active === s.id ? "hatch" : "none"}
          className="demo-chip"
          aria-pressed={active === s.id}
          onClick={(e: React.MouseEvent<HTMLElement>) => {
            // the chips scroll sideways on a phone: keep the one you picked in view
            e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
            s.go();
          }}
        >
          {s.chip}
        </InkBox>
      ))}
    </nav>
  ));
}
