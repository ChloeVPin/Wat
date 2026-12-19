// While you were away: back from a break, one card says what happened in wat's terminal while you
// were gone (the rules and words: @wat/tools/away). Each row has one button that takes you there:
// the failure's fix, what an agent changed, or the tab. Nothing here runs or changes anything; the
// host only brings a tab forward and opens a screen that reads. Drawn with no model.
import { useCallback, useEffect, useRef, useState } from "react";
import { AWAY_BUTTON, type AwayButton, type AwayCard, type AwayRow } from "@wat/tools/away";
import { cn } from "../cn";
import { InkBox, ReturnKey, MARKER, PEN } from "../ink/ink";
import { Duck } from "../ink/art";
import { Lede, Page, Title } from "../components/shared";
import { Mark, Trail } from "../components/Plan";

export type AwayBridge = {
  /** a card for a break that just ended (the host decides when) */
  onCard(cb: (card: unknown) => void): () => void;
  /** a row's button: the host takes you to what the row is about. false: that tab is gone. */
  open(row: string): Promise<boolean>;
};

const KINDS = new Set(["asked", "failed", "changed", "done"]);
const BUTTONS = new Set(Object.keys(AWAY_BUTTON));
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** A card as the host sent it, or null when it isn't one. */
export function awayCardOf(v: unknown): AwayCard | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (!str(o.id, 64) || !str(o.lede, 200) || !Array.isArray(o.rows) || o.rows.length > 5 || typeof o.more !== "number") return null;
  const rows: AwayRow[] = [];
  for (const r of o.rows as Record<string, unknown>[]) {
    if (!r || !str(r.id, 8) || !KINDS.has(r.kind as string) || !str(r.title, 120) || !str(r.detail, 200) || !BUTTONS.has(r.button as string)) return null;
    rows.push({ id: r.id, kind: r.kind as AwayRow["kind"], title: r.title, detail: r.detail, button: r.button as AwayButton });
  }
  return rows.length ? { id: o.id, lede: o.lede, rows, more: Math.max(0, Math.floor(o.more)) } : null;
}

/** The card on show, if one is. A row's fix or changes open in its place; going to a tab keeps it. */
export function useAway(bridge: AwayBridge | undefined) {
  const [card, setCard] = useState<AwayCard | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => bridge?.onCard((v) => (setGone(null), setCard(awayCardOf(v)))), [bridge]);
  const close = useCallback(() => setCard(null), []);
  const open = useCallback(
    async (row: AwayRow) => {
      if (!bridge) return;
      const ok = await bridge.open(row.id).catch(() => false);
      if (!ok) return setGone(row.id);
      if (row.button === "fix" || row.button === "changed") setCard(null);
    },
    [bridge],
  );
  return { card, gone, open, close };
}

const link = "text-label leading-5 text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground";
const markOf = (r: AwayRow) => (r.kind === "failed" ? "failed" : r.kind === "done" ? "done" : "todo");

export function AwayScreen({ card, gone, onOpen, onDone }: { card: AwayCard; gone?: string | null; onOpen: (r: AwayRow) => void; onDone: () => void }) {
  // the one big button: the first row that needs you, or "Got it" when nothing does
  const first = card.rows.find((r) => r.kind !== "done") ?? null;
  const quiet = !first;
  const said = useRef(card.lede);
  return (
    <Page className="pt-4" aria-labelledby="wat-away-title" data-wat-away={quiet ? "quiet" : "needs"} data-tone={quiet ? "ok" : undefined}>
      <header className="flex flex-col gap-1.5">
        <div className="flex items-end justify-between gap-3">
          <Title id="wat-away-title">While you were away</Title>
          <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
            <Duck mood={quiet ? "happy" : "plain"} pose={quiet ? "stand" : "point"} seed={83} />
          </svg>
        </div>
        <Lede data-wat-away-lede="">{card.lede}</Lede>
      </header>
      <ol className="flex flex-col" aria-label="What happened" data-wat-away-rows="">
        {card.rows.map((r, i) => {
          const last = i === card.rows.length - 1;
          const big = r === first;
          return (
            <li key={r.id} className="flex gap-3" data-row={r.kind} data-row-id={r.id}>
              <div className="flex flex-col items-center pt-0.5">
                <Mark state={markOf(r)} current={r.kind !== "done"} n={i} />
                {!last && <Trail dashed={r.kind === "done"} n={i} />}
              </div>
              <div className={cn("flex min-w-0 flex-1 flex-col gap-0.5", last ? "pb-0" : big ? "pb-5" : "pb-4")}>
                <p className={cn("text-body leading-snug [overflow-wrap:anywhere]", r.kind === "done" ? "text-muted-foreground" : "font-semibold")} data-wat-away-title="">
                  {r.title}
                </p>
                {r.detail && <p className="text-label leading-snug text-muted-foreground [overflow-wrap:anywhere]">{r.detail}</p>}
                {big ? (
                  <InkBox
                    as="button"
                    type="button"
                    fill="hatch"
                    weight={MARKER}
                    radius={12}
                    className="mt-2 flex min-h-12 w-full items-baseline justify-between gap-3 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px"
                    onClick={() => onOpen(r)}
                    data-wat-primary=""
                    data-wat-act=""
                    data-wat-away-go={r.button}
                  >
                    <span className="min-w-0 text-body font-semibold">{AWAY_BUTTON[r.button]}</span>
                    <span className="shrink-0 text-label font-normal whitespace-nowrap opacity-60" aria-hidden="true">
                      <ReturnKey />
                    </span>
                  </InkBox>
                ) : (
                  <p className="pt-0.5">
                    <button type="button" className={cn(link, r.kind !== "done" && "text-foreground")} onClick={() => onOpen(r)} data-wat-away-go={r.button} aria-label={`${AWAY_BUTTON[r.button]}: ${r.title}`}>
                      {AWAY_BUTTON[r.button].toLowerCase()}
                    </button>
                  </p>
                )}
                {gone === r.id && (
                  <p className="text-label leading-snug text-pen" role="alert" data-wat-away-gone="">
                    That tab is closed now.
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {card.more > 0 && (
        <p className="text-label leading-snug text-muted-foreground" data-wat-away-more="">
          And {card.more} more. Their tabs show them.
        </p>
      )}
      <div className="flex">
        <InkBox
          as="button"
          type="button"
          fill={quiet ? "hatch" : "none"}
          weight={quiet ? MARKER : PEN}
          radius={12}
          className="flex min-h-12 w-full items-baseline justify-between gap-3 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px"
          onClick={onDone}
          data-wat-primary={quiet ? "" : undefined}
          data-wat-act=""
          data-wat-away-done=""
        >
          <span className="min-w-0 text-body font-semibold">Got it</span>
          {quiet && (
            <span className="shrink-0 text-label font-normal whitespace-nowrap opacity-60" aria-hidden="true">
              <ReturnKey />
            </span>
          )}
        </InkBox>
      </div>
      <p className="text-label leading-snug text-muted-foreground text-pretty" data-wat-away-foot="">
        Kept from wat's own terminal, on this machine. A button only takes you there; Settings can turn this card off.
      </p>
      <span role="status" aria-live="polite" className="sr-only">
        {said.current}
      </span>
    </Page>
  );
}
