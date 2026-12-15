/**
 * Your turn: the card a fix waits behind when the person said they'd type its command themselves.
 *
 * The person types in their own terminal. wat reads only what the shell hook records there (the
 * command line, how it exited, when) and runs nothing. The card is the "how?" drawing with the
 * command left out: each part is a pencil gap under what it means, so what to type is read off the
 * words. Values only the machine knows (a pid, a file) stay written in. The fix stays one click
 * below the card the whole time, drawn plain, so a stray Enter can't run it; `1` still arms it.
 *
 * Nothing here is the model's: the card is the library's own, around the lead fix of a FixCard,
 * when the field guide holds a pledge for that fix's command (practice.ts). Every line it says is
 * worked out from wat's notes and the recorded line.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTriggerAction } from "@openuidev/react-lang";
import { cn } from "../cn";
import { explain, noteById, type Explained, type Note } from "@wat/tools/notes";
import { askedSegment, byHandSkips, cardShows, coachLine, hear, machineKnown, type Heard, type Seen } from "@wat/tools/practice";
import type { Guide } from "@wat/tools/guide";
import { arr, obj } from "../util";
import { InkBox, MARKER } from "../ink/ink";
import { Duck } from "../ink/art";
import { useKeyboardInUse } from "../host/keys";
import { SegmentDrawing, Then } from "./how";
import { RunOutcome, setMood } from "./shared";
import { LookUp } from "./shared";

/**
 * What the host gives Your turn (Electron: the main process; the web demo: its demo machine).
 *   can     whether the hook can see the terminal wat was called from (a tty, a hooked shell)
 *   seen    what the hook recorded there after `since` (ms), oldest first; null: it can't see it
 *   pledge  the field guide's pledge for a note, made or taken back
 *   pass    an offer shown and left alone
 *   typed   a recorded line the card heard as the command, typed: the host checks it again, then counts it
 */
export type PracticeHost = {
  can(): Promise<boolean>;
  seen(since: number): Promise<Seen[] | null>;
  pledge(id: string, on: boolean): Promise<unknown>;
  pass(id: string): Promise<unknown>;
  typed(id: string, entryId: string): Promise<unknown>;
};
export const Practice = createContext<PracticeHost | null>(null);
/** Set by FixCard around its first fix: the one place a Your turn card may wait (never a follow-up, never a plan's step). */
export const PracticeSlot = createContext(false);

/** How often the card looks at the terminal's history while it waits. */
const LOOK_MS = 900;

/** Whether this host can see the terminal (null while it is asked). */
export function useCanPractise(): boolean | null {
  const host = useContext(Practice);
  const [can, setCan] = useState<boolean | null>(host ? null : false);
  useEffect(() => {
    if (!host) return setCan(false);
    let alive = true;
    host.can().then((c) => alive && setCan(!!c), () => alive && setCan(false));
    return () => void (alive = false);
  }, [host]);
  return can;
}

/** The field guide as it reads now (null until read; read again when `again` changes). */
export function useGuideNow(again: unknown = 0): Guide | null {
  const lookUp = useContext(LookUp);
  const [g, setG] = useState<Guide | null>(null);
  useEffect(() => {
    if (!lookUp) return;
    let alive = true;
    lookUp("field_guide", {})
      .then((r) => {
        const o = obj(r);
        if (alive) setG({ v: 1, since: String(o.since ?? ""), entries: arr(o.entries), pledges: arr<string>(o.pledges).filter((x) => typeof x === "string"), passed: (o.passed && typeof o.passed === "object" ? o.passed : {}) as Record<string, number> });
      })
      .catch(() => {});
    return () => void (alive = false);
  }, [lookUp, again]);
  return g;
}

export type Turn = { note: Note; asked: string; x: Explained; hide: boolean[] };

/**
 * The card a button waits behind, or null: in the FixCard's lead slot, a host that can see the
 * terminal, a pledge in the guide for the note of the one command the button runs (its rerun of
 * the person's own command may follow), and every value of that command known.
 */
export function useTurn(command: string, tools: string[]): Turn | null {
  const slot = useContext(PracticeSlot);
  const can = useCanPractise();
  const g = useGuideNow();
  return useMemo(() => {
    if (!slot || !can || !g || !command) return null;
    const x = explain(command, tools);
    const noted = x.segments.filter((s) => !s.yours);
    const note = noted.length === 1 && noted[0]!.note ? noteById(noted[0]!.note.id) : undefined;
    if (!note || !cardShows(g, note.id)) return null;
    const asked = askedSegment(command, note);
    if (!asked) return null;
    const hide = note.parts.map((p) => p.role !== "value" && !machineKnown(p.text));
    return { note, asked, x, hide };
  }, [slot, can, g, command, tools.join()]); // eslint-disable-line react-hooks/exhaustive-deps
}

const link = "underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground";
const Hint = ({ children }: { children: ReactNode }) => <span className="ml-1.5 inline-block font-mono text-note no-underline opacity-55" aria-hidden="true">{children}</span>;

/**
 * The card, the fix under it ("or wat does it:"), and what the terminal said meanwhile. `button`:
 * the fix as drawn while the card waits (secondary, no Enter); `away`: "not now" was pressed, the
 * card folds away and the fix is the yellow one again (the pledge stays for next time).
 */
export function YourTurn({ turn, label, action, port, away, onAway, children }: { turn: Turn; label: string; action: unknown; port?: boolean; away: boolean; onAway: () => void; children: ReactNode }) {
  const host = useContext(Practice);
  const report = useContext(RunOutcome);
  const trigger = useTriggerAction();
  const keys = useKeyboardInUse();
  const [shown, setShown] = useState(false);
  const [heard, setHeard] = useState<(Heard & { line?: string }) | null>(null);
  const [done, setDone] = useState(false);
  const since = useRef(Date.now());
  const handled = useRef(new Set<string>());
  const { note, asked, x, hide } = turn;

  // Watch the terminal while the card waits: the first line about this command decides what the
  // card says; a line about anything else is not wat's business.
  useEffect(() => {
    if (!host || away || done) return;
    let stop = false;
    let t = 0;
    const look = async () => {
      const seen = await host.seen(since.current).catch(() => null);
      if (stop) return;
      for (const e of seen ?? []) {
        if (handled.current.has(e.id)) continue;
        handled.current.add(e.id);
        const h = hear(note.id, asked, e);
        if (!h) continue;
        if (h.state === "typed") {
          setDone(true);
          await host.typed(note.id, e.id).catch(() => {});
          if (stop) return;
          const rest = x.segments.filter((s) => s.yours).map((s) => s.parts.map((p) => p.text).join(" ")).join(" && ");
          // The FixCard moves on as if its button had run, and its reads are read again so the
          // picture is the machine as it is now.
          report?.({ label, phase: "done", note: "", changed: true, byHand: { id: note.id, ran: h.ran, rest: rest || undefined } });
          const reads = steps(action).filter((s) => s.refType !== "mutation");
          if (reads.length) void Promise.resolve(trigger(label, undefined, { steps: reads } as never)).catch(() => {});
          setMood("happy");
          return;
        }
        setHeard({ ...h, line: e.line });
        setShown(true);
        setMood("worried");
      }
      t = window.setTimeout(look, LOOK_MS);
    };
    t = window.setTimeout(look, 400);
    return () => {
      stop = true;
      window.clearTimeout(t);
    };
  }, [host, away, done, note.id, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const seg = x.segments.find((s) => !s.yours)!;
  const yours = x.segments.filter((s) => s.yours);
  const coach = heard ? coachLine(heard, { port }) : "";
  return (
    <section className="flex flex-col" aria-label="Your turn" data-wat-turn={away ? "away" : heard ? heard.state : shown ? "shown" : "waiting"}>
      <div className={away ? "wat-row-out" : undefined} aria-hidden={away || undefined} inert={away || undefined}>
        <div className="flex flex-col gap-3 pb-3">
          <InkBox radius={14} weight={MARKER} fill="wash" tone="color-mix(in srgb, var(--hl-wash) 55%, transparent)" className="flex flex-col gap-4 px-4 pt-3.5 pb-4">
            <header className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section leading-tight font-bold">Your turn</h2>
                <p className="text-label leading-snug text-muted-foreground">You said you'd type this one. In your terminal:</p>
              </div>
              <svg viewBox="-40 -58 104 64" className="-mt-2 -mr-1 h-11 w-[72px] shrink-0" aria-hidden="true">
                <Duck mood={heard && heard.state !== "typed" ? "wat" : "plain"} pose="pencil" seed={11} />
              </svg>
            </header>
            <div className="px-0.5" data-wat-turn-drawing="">
              <SegmentDrawing key={shown ? "shown" : "blank"} seg={seg} hide={shown ? undefined : hide} />
              {yours.map((s, i) => (
                <div key={i}>
                  <Then join={s.join} />
                  <SegmentDrawing seg={s} delay={420} />
                </div>
              ))}
            </div>
            {byHandSkips(note.id) && <p className="text-label leading-snug text-muted-foreground" data-wat-turn-skips="">{byHandSkips(note.id)}</p>}
            {heard && heard.state !== "typed" && (
              <div className="flex flex-col gap-1 border-t border-dashed border-ink-soft/50 pt-3 text-label leading-snug" role="status" aria-live="polite" data-wat-turn-heard={heard.state}>
                <p>
                  You ran <code className="font-mono text-label font-semibold">{heard.ran}</code>.
                </p>
                <p className="font-mono text-note leading-5 [overflow-wrap:anywhere] text-muted-foreground">{heard.line || `exit ${heard.exit}`}</p>
                <p className="text-pen">{coach}</p>
              </div>
            )}
            <footer className="flex items-center justify-between gap-3 text-label text-muted-foreground">
              {shown ? (
                <span>wat reads what you run. It runs nothing.</span>
              ) : (
                <button type="button" className={link} aria-keyshortcuts="h" onClick={() => setShown(true)} data-wat-turn-show="">
                  write it in{keys && <Hint>h</Hint>}
                </button>
              )}
              <button type="button" className={cn(link, "shrink-0")} aria-keyshortcuts="Escape" onClick={onAway} data-wat-turn-skip="">
                not now{keys && <Hint>esc</Hint>}
              </button>
            </footer>
          </InkBox>
          <p className="px-1 text-label text-muted-foreground">or wat does it:</p>
        </div>
      </div>
      {children}
    </section>
  );
}

const steps = (a: unknown): { type: string; statementId: string; refType: string }[] => {
  const o = (a && typeof a === "object" ? a : {}) as { steps?: unknown };
  const list = Array.isArray(o.steps) ? o.steps : [a];
  return list.filter((s): s is { type: string; statementId: string; refType: string } => !!s && typeof s === "object" && (s as { type?: unknown }).type === "run");
};
