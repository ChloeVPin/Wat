/**
 * The palette over the demo's terminal, drawn as the desktop app draws it (apps/panel/src/renderer/
 * palette.ts, terminal.css): Cmd+P on a Mac, Ctrl+Shift+P elsewhere. The same list, the same groups
 * under small headings while nothing is typed, and the same way typed words find a line
 * (@wat/tools/palette). Up and Down move through every line, Enter runs, Esc closes, and the keys go
 * back to the prompt. A line does what typing its `wat ...` at the prompt does; Reopen closed tab and
 * Split right or down do what they do in the app, to the demo's tabs.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { paletteItems, paletteSections, pickPalette, type PaletteItem, type PaletteRun } from "@wat/tools/palette";
import { Ink, stroke, type P } from "./term";

// (the desktop page's seeds, so the strokes are the same ones)
const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 11);
const BOX = stroke([[3, 1.6], [50, 1.2], [97, 1.7], [98.9, 4], [99, 50], [98.8, 96], [97, 98.5], [50, 98.9], [3, 98.4], [1.1, 96], [1, 50], [1.2, 4], [3, 1.6]], 29, 0.4);
const RULE = stroke(Array.from({ length: 9 }, (_, i): P => [(i / 8) * 600, 2]), 41, 0.5);
const under = (id: string) => stroke([[1, 3.2], [35, 3.6], [68, 2.9], [99, 3.4]], seedOf(id), 0.5);

export function Palette({ mac, recent, reopen, panes, onRun, onClose }: {
  mac: boolean;
  /** the questions asked lately, newest first */
  recent: string[];
  /** the name of the tab closed last, when there is one (its line reopens it) */
  reopen: string | null;
  /** the tab in front can split (the demo splits a tab once) */
  panes: boolean;
  /** a line was picked: ask it, open Settings, reopen a tab or split one */
  onRun: (r: PaletteRun) => void;
  /** `refocus`: the keys go back to the prompt (not when they have already gone somewhere else on the page) */
  onClose: (refocus: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const byKey = useRef(false);
  const fillTo = useRef<number | null>(null);
  const items = useMemo(() => paletteItems({ mac, recent, reopen, panes }), [mac, recent, reopen, panes]);
  const sections = useMemo(() => paletteSections(items, query), [items, query]);
  const shown = useMemo(() => sections.flatMap((g) => g.items), [sections]);
  const sel = Math.min(at, Math.max(0, shown.length - 1));

  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  // (a line that starts the field: the caret goes after what it put there, before another key lands)
  useLayoutEffect(() => {
    if (fillTo.current === null) return;
    field.current?.setSelectionRange(fillTo.current, fillTo.current);
    fillTo.current = null;
  }, [query]);
  // The line moved to by a key stays in view (inside the list only: the page doesn't scroll), and the
  // first line of a group brings its heading with it.
  useLayoutEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    const box = list.current;
    const li = box?.querySelectorAll<HTMLElement>("[role=option]")[sel];
    if (!box || !li) return;
    const head = li.previousElementSibling?.classList.contains("palette-head") ? (li.previousElementSibling as HTMLElement) : li;
    const top = head.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    // (clear of the fade along the bottom edge: the list's scroll-padding)
    const bottom = li.getBoundingClientRect().bottom - box.getBoundingClientRect().top + box.scrollTop + (parseFloat(getComputedStyle(box).scrollPaddingBottom) || 0);
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [sel]);

  const move = (i: number) => {
    byKey.current = true;
    setAt(i);
  };
  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    const p = pickPalette(item);
    if ("fill" in p) {
      // (a line that needs one more thing typed after it: the field starts it, the person types the rest)
      fillTo.current = p.fill.length;
      setQuery(p.fill);
      setAt(0);
      return;
    }
    onClose(true);
    onRun(p.run);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const n = shown.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (n) move((sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      if (n) move(Math.max(0, Math.min(n - 1, sel + (e.key === "PageDown" ? 6 : -6))));
    } else if (e.key === "Enter") choose(shown[sel]);
    else if (e.key === "Escape") onClose(true);
    // (Tab stays: the field is the one place in the box the keys go)
    else if (e.key !== "Tab") return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      className="demo-palette"
      data-selected={shown[sel]?.id ?? ""}
      // (a press outside the box closes it; one inside keeps the keys in the field)
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose(true);
        } else if (e.target !== field.current) e.preventDefault();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={box}
        className="palette-box"
        role="dialog"
        aria-modal="true"
        aria-label="Everything wat can do"
        onBlur={(e) => {
          const to = e.relatedTarget as Node | null;
          if (to && !box.current?.contains(to)) onClose(false);
        }}
      >
        <Ink className="palette-ink" box="0 0 100 100" paths={[{ d: BOX }]} />
        <label className="palette-ask">
          <span className="wat" aria-hidden="true">
            wat
          </span>
          <input
            ref={field}
            type="text"
            className="palette-field"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
            placeholder="what runs here, agents, git, disk…"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={500}
            role="combobox"
            aria-label="Find something wat can do"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="demo-palette-list"
            aria-activedescendant={shown.length ? `demo-palette-opt-${sel}` : undefined}
          />
        </label>
        <Ink className="palette-rule" box="0 0 600 4" paths={[{ d: RULE }]} />
        <div ref={list} id="demo-palette-list" className="palette-list" role="listbox" aria-label="wat's commands">
          {sections.map((g) => (
            // a group is a list of its own, named by its heading (which the keys skip); the lines found are one plain list
            <ul key={g.id} className="palette-group" data-group={g.id} role={g.name ? "group" : "none"} aria-labelledby={g.name ? `demo-palette-group-${g.id}` : undefined}>
              {g.name && (
                <li id={`demo-palette-group-${g.id}`} className="palette-head" role="presentation">
                  {g.name}
                </li>
              )}
              {g.items.map((item) => {
                const i = shown.indexOf(item);
                return (
                  <li
                    key={item.id}
                    id={`demo-palette-opt-${i}`}
                    className="palette-line"
                    role="option"
                    aria-selected={i === sel}
                    data-id={item.id}
                    data-recent={item.recent ? "" : undefined}
                    onMouseMove={() => i !== sel && setAt(i)}
                    onClick={() => choose(item)}
                  >
                    <span className="name">
                      {item.name}
                      <Ink className="palette-under" box="0 0 100 6" paths={[{ d: under(item.id) }]} />
                    </span>
                    {/* (under Asked before, "asked before" beside each would only say it again) */}
                    {!(g.name && item.recent) && <span className="note">{item.note}</span>}
                  </li>
                );
              })}
            </ul>
          ))}
        </div>
        <p className="palette-none" role="status" hidden={!!shown.length}>
          {shown.length ? "" : "Nothing here matches."}
        </p>
      </div>
    </div>
  );
}
