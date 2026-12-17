/**
 * The list of models to pick from, as an agent or a provider reports them.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../../cn";
import { InkBox, Scribble, Tick, SOFT, PEN } from "../../ink/ink";
import type { ModelInfo } from "../../model";
import type { Login } from "./types";

/* ---- Picking a model ---- */

export type Models = { status: "loading" } | { status: "ok"; models: ModelInfo[]; current?: string; login?: Login } | { status: "error"; message: string; login?: Login };
type Row = { id: string | null; label?: string; free?: boolean };

/**
 * A search box over the provider's model list. Arrow keys move, Enter picks; anything typed that
 * isn't in the list can still be used as is (lists are sometimes partial).
 */
export function ModelPicker({ state, value, onPick, defaultRow, loadingText, disabled }: { state: Models | undefined; value: string | null; onPick: (id: string | null) => void; defaultRow?: string; loadingText: string; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const models = state?.status === "ok" ? state.models : [];
  const needle = q.trim().toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const hits = needle ? models.filter((m) => m.id.toLowerCase().includes(needle) || m.label?.toLowerCase().includes(needle)) : models;
    const out: Row[] = [];
    if (defaultRow && !needle) out.push({ id: null, label: defaultRow });
    out.push(...hits.slice(0, 200));
    if (needle && !models.some((m) => m.id === q.trim())) out.push({ id: q.trim(), free: true });
    // The saved model stays pickable even when the list doesn't have it.
    if (!needle && value && !models.some((m) => m.id === value)) out.splice(defaultRow ? 1 : 0, 0, { id: value });
    return out;
  }, [models, needle, q, defaultRow, value]);
  const more = needle ? 0 : Math.max(0, models.length - 200);
  useEffect(() => setActive(0), [needle]);
  // Show the chosen model when the list arrives.
  const loaded = state?.status === "ok";
  useLayoutEffect(() => {
    if (!loaded) return;
    const i = rows.findIndex((r) => r.id === value);
    if (i >= 0) listRef.current?.querySelectorAll("[role=option]")[i]?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const move = (to: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, to));
    setActive(n);
    listRef.current?.querySelectorAll("[role=option]")[n]?.scrollIntoView({ block: "nearest" });
  };
  // After a pick the search is cleared (no "Use …" left over for what was typed), and the
  // whole list shows with the picked model in view.
  const picked = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (picked.current === undefined) return;
    const i = rows.findIndex((r) => r.id === picked.current);
    picked.current = undefined;
    if (i >= 0) listRef.current?.querySelectorAll("[role=option]")[i]?.scrollIntoView({ block: "nearest" });
  }, [rows]);
  const pick = (r: Row | undefined) => {
    if (!r) return;
    onPick(r.id);
    picked.current = r.id;
    setQ("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") (e.preventDefault(), move(active + 1));
    else if (e.key === "ArrowUp") (e.preventDefault(), move(active - 1));
    else if (e.key === "PageDown") (e.preventDefault(), move(active + 6));
    else if (e.key === "PageUp") (e.preventDefault(), move(active - 6));
    else if (e.key === "Enter") {
      e.preventDefault();
      pick(rows[active]);
    } else if (e.key === "Escape" && q) {
      // Esc clears the search first; the next one goes back.
      e.preventDefault();
      e.stopPropagation();
      setQ("");
    }
  };
  const optionId = (i: number) => `${listId}-${i}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={inputId} className="text-body font-semibold">Model</label>
        {value && <span className="truncate font-mono text-note text-muted-foreground" title={value}>{value}</span>}
      </div>
      {state?.status === "error" && <p className="text-label leading-snug text-pen" role="alert">{state.message}</p>}
      <InkBox radius={10} weight={PEN} className="flex flex-col overflow-hidden" animate={false}>
        <input
          id={inputId}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          disabled={disabled}
          placeholder={state?.status === "error" ? "Type a model name" : models.length > 8 ? `Search ${models.length} models` : "Search, or type a name"}
          autoComplete="off"
          spellCheck={false}
          className="h-10 w-full border-b border-dashed border-ink-soft/40 bg-transparent px-3 font-mono text-label outline-none placeholder:font-sans placeholder:text-label placeholder:text-muted-foreground/80"
        />
        <ul id={listId} role="listbox" aria-label="Models" ref={listRef} className="max-h-[188px] overflow-y-auto py-1">
          {state?.status === "loading" && (
            <li className="flex items-center gap-2 px-3 py-2 text-label text-muted-foreground" aria-live="polite">
              <Scribble size={14} color={SOFT} />
              {loadingText}
            </li>
          )}
          {rows.map((r, i) => {
            const chosen = !r.free && r.id === value;
            return (
              <li
                key={`${r.id}-${i}`}
                id={optionId(i)}
                role="option"
                aria-selected={chosen}
                onMouseMove={() => active !== i && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className={cn(
                  "mx-1 flex min-h-8 items-center gap-2 rounded-md px-2 text-label",
                  i === active && "bg-muted",
                  chosen && "bg-(--hl-wash) font-semibold",
                  disabled && "pointer-events-none opacity-60",
                )}
              >
                <span className="w-4 shrink-0">{chosen && <Tick size={14} />}</span>
                {r.free ? (
                  <span className="min-w-0 truncate">
                    Use <span className="font-mono">“{r.id}”</span>
                  </span>
                ) : r.id === null ? (
                  <span className="min-w-0 truncate font-sans text-label">
                    {r.label}
                    {state?.status === "ok" && state.current && <span className="ml-2 font-mono text-note text-muted-foreground">{state.current}</span>}
                  </span>
                ) : (
                  <>
                    <span className="min-w-0 truncate font-mono">{r.id}</span>
                    {r.label && <span className="ml-auto shrink-0 truncate pl-2 font-sans text-note text-muted-foreground">{r.label}</span>}
                  </>
                )}
              </li>
            );
          })}
          {state?.status === "ok" && !rows.length && <li className="px-3 py-2 text-label text-muted-foreground">It didn't list any.</li>}
          {more > 0 && <li className="px-3 py-1.5 text-label text-muted-foreground">{more} more. Type to narrow down.</li>}
        </ul>
      </InkBox>
    </div>
  );
}
