/**
 * What to try, under the demo's window (App.tsx): one line about what's playing, five scenarios to
 * start with, and "All N" for the rest, grouped by what's happening in one sheet. The newest
 * release's scenarios carry a small "new" tag; the one playing is marked with highlighter.
 */
import { useEffect, useRef, useState } from "react";
import { InkBox } from "@wat/library";

export type Chip = { id: string; chip: string; go: () => void; isNew?: boolean };

// The sheet's groups, in the order that balances three columns (agents and git, broke and the
// machine, then the terminal). A scenario in none of them is left out of the sheet, and the demo
// flow that counts the sheet against "All N" fails: add it to one here.
const GROUPS: readonly { title: string; says: string; ids: readonly string[] }[] = [
  { title: "Your coding agents", says: "What wat does while Claude Code or Codex works in your terminal.", ids: ["away", "changed", "tap", "handoff", "guard", "codex", "agents", "agent-key", "clone", "runthis"] },
  { title: "Git", says: "Your history drawn, and a risky command tried before it runs.", ids: ["draw-git", "what-if", "branches", "env", "standup"] },
  { title: "Something broke", says: "An error in the terminal, and what wat makes of it.", ids: ["catch", "select", "peek", "port", "crash", "plan", "missing-module", "node-version", "docker", "push-rejected"] },
  { title: "Your machine", says: "Questions about your disk and folders, answered from the demo machine.", ids: ["disk", "trash", "folder-find", "folder-size", "gif", "home"] },
  { title: "The terminal", says: "wat's own terminal: tabs, panes, links and its first run.", ids: ["drop", "split", "reopen", "welcome", "link", "knows", "live", "share"] },
];
/** The five to start with: an error, an agent stopped, the newest release's first scenario, git, the disk. */
const START = ["catch", "guard", "", "draw-git", "disk"];

function Item({ c, active, onPick }: { c: Chip; active: string | null; onPick: (c: Chip) => void }) {
  return (
    <button type="button" className="demo-chip" aria-pressed={active === c.id} onClick={() => onPick(c)}>
      {c.chip}
      {c.isNew && (
        <span className="demo-new" aria-hidden="true">
          new
        </span>
      )}
    </button>
  );
}

/** Everything, grouped, in a modal sheet (Esc, a click outside or × closes it; focus goes back to "All N"). */
function Sheet({ chips, active, onClose }: { chips: readonly Chip[]; active: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // (opened once it is in the page; not closed on unmount, as React's second run in development
  // would close it and send onClose)
  // Keys land on the scenario playing, if it is in the sheet, or else on ×.
  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    d.showModal();
    d.querySelector<HTMLElement>(".demo-chip[aria-pressed=true], .demo-sheet-close")?.focus();
  }, []);
  const byId = new Map(chips.map((c) => [c.id, c]));
  const pick = (c: Chip) => (ref.current?.close(), c.go());
  return (
    <dialog ref={ref} className="demo-sheet" aria-labelledby="demo-sheet-title" onClose={onClose} onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
      <InkBox as="div" radius={14} className="demo-sheet-box">
        <div className="demo-sheet-in">
          <header className="demo-sheet-head">
            <h2 id="demo-sheet-title">Everything to try</h2>
            <button type="button" className="demo-sheet-close" aria-label="Close" onClick={() => ref.current?.close()}>
              ×
            </button>
          </header>
          <div className="demo-sheet-groups">
            {GROUPS.map((g) => {
              const items = g.ids.flatMap((id) => byId.get(id) ?? []);
              return (
                items.length > 0 && (
                  <section key={g.title} className="demo-group" aria-labelledby={`demo-group-${g.ids[0]}`}>
                    <h3 id={`demo-group-${g.ids[0]}`}>{g.title}</h3>
                    <p>{g.says}</p>
                    <div className="demo-group-items">
                      {items.map((c) => (
                        <Item key={c.id} c={c} active={active} onPick={pick} />
                      ))}
                    </div>
                  </section>
                )
              );
            })}
          </div>
        </div>
      </InkBox>
    </dialog>
  );
}

export function Shelf({ chips, active, hint }: { chips: readonly Chip[]; active: string | null; hint: string }) {
  const [sheet, setSheet] = useState(false);
  const byId = new Map(chips.map((c) => [c.id, c]));
  const start = [...new Set(START.map((id) => (id ? byId.get(id) : chips.find((c) => c.isNew))))].filter((c): c is Chip => !!c);
  return (
    <div className="demo-shelf">
      <p className="demo-hint" role="status">
        {hint}
      </p>
      <nav className="demo-chips" aria-label="Things to try">
        <span className="demo-chips-label">Try</span>
        {start.map((c) => (
          <Item key={c.id} c={c} active={active} onPick={(x) => x.go()} />
        ))}
        <button type="button" className="demo-all" aria-haspopup="dialog" onClick={() => setSheet(true)}>
          All {chips.length} →
        </button>
      </nav>
      {sheet && <Sheet chips={chips} active={active} onClose={() => setSheet(false)} />}
    </div>
  );
}
