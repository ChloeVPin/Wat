/**
 * Hand it to your agent: under a screen about a failure (a command that failed, a crash, lines
 * asked about), one quiet button that gives the problem to the coding agent running in a tab of
 * wat's terminal. It types a short prompt into the agent's input and brings that tab to the front;
 * it never presses Enter, so nothing reaches the agent until the person sends it there. With no
 * agent running, the same prompt is copied. The prompt is tools' handoffPrompt: redacted, short.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { handoffAbout, handoffPrompt } from "@wat/tools/handoff";
import { InkBox, PEN, OK, Tick } from "../../ink/ink";
import type { Session } from "../sessions";

export type HandoffAgent = { agent: string; tab: string };
export type HandoffResult = { ok: true; agent: string; tab: string } | { ok: false; reason: string };
/** The host's side (Electron: the main process; the web demo: its own tabs). */
export type HandoffBridge = {
  /** The agent a hand-off would go to now, and the tab it is in; null with none running. */
  agent: () => Promise<HandoffAgent | null>;
  /** Type `text` into that agent's input, unsent, and bring its tab to the front. */
  hand: (text: string) => Promise<HandoffResult>;
};

/** How often the agent is asked again while the button shows: one may start or stop in a tab. */
const POLL_MS = 4000;
/** The most of a screen's words read for a file and line. */
const SCREEN_CHARS = 4000;

/** The prompt for the screen on show, from what wat sent the model and the screen's own words. */
export function promptFor(session: Session, screen: Element | null): string | null {
  const ctx = session.context;
  if (!ctx || !handoffAbout(ctx)) return null;
  const words = (el: Element | null | undefined) => ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? "").trim();
  return handoffPrompt({
    ...ctx,
    title: words(screen?.querySelector("h1:not(.wat-sr-title)")),
    lede: words(screen?.querySelector("[data-wat-lede]")),
    screen: words(screen).slice(0, SCREEN_CHARS),
  });
}

type Done = { kind: "hand"; agent: string; tab: string } | { kind: "copy" };

export function Handoff({ bridge, session, main, fixed, copy }: { bridge: HandoffBridge; session: Session; main: React.RefObject<HTMLElement | null>; fixed: boolean; copy: (text: string) => Promise<unknown> }) {
  const shown = !!handoffAbout(session.context) && !!session.lang && !session.streaming && !fixed;
  const [agent, setAgent] = useState<HandoffAgent | null | undefined>(undefined);
  const [done, setDone] = useState<Done | null>(null);
  const [reason, setReason] = useState("");
  const noteId = useId();
  // (a key still held when the click came from it: the hand-off waits for its release, so an Enter
  // held down can't repeat into the agent's input once the keys are there)
  const held = useRef<Promise<void> | null>(null);
  const release = useRef<(() => void) | null>(null);
  const going = useRef(false);

  useEffect(() => {
    setDone(null);
    setReason("");
  }, [session.id]);
  // (the same agent as last time keeps its object: a poll that finds nothing new draws nothing)
  const look = useCallback(() => {
    const keep = (a: HandoffAgent | null) => setAgent((was) => (was && a && was.agent === a.agent && was.tab === a.tab ? was : a));
    bridge.agent().then(keep, () => keep(null));
  }, [bridge]);
  useEffect(() => {
    if (!shown) return;
    look();
    const t = setInterval(look, POLL_MS);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", look);
    };
  }, [shown, look]);

  if (!shown || agent === undefined) return null;

  const go = async () => {
    if (going.current || done) return;
    going.current = true;
    try {
      await Promise.race([held.current, new Promise((r) => setTimeout(r, 1500))]);
      const screen = main.current?.querySelector(`[data-screen="${CSS.escape(session.id)}"]`) ?? null;
      const text = promptFor(session, screen);
      if (!text) return;
      if (agent) {
        const r = await bridge.hand(text).catch(() => ({ ok: false as const, reason: "wat couldn't reach that tab." }));
        if (r.ok) return setDone({ kind: "hand", agent: r.agent, tab: r.tab });
        setReason(r.reason);
        look();
        return;
      }
      await copy(text);
      setDone({ kind: "copy" });
    } finally {
      going.current = false;
    }
  };

  const hand = done ? done.kind === "hand" : !!agent;
  const label = done?.kind === "hand" ? `Handed to ${done.agent}` : done ? "Copied for your agent" : agent ? `Hand to ${agent.agent}` : "Copy for your agent";
  const note =
    done?.kind === "hand"
      ? `It's in ${done.agent}'s input in the ${done.tab} tab. Press Enter there to send it.`
      : done
        ? "Paste it into the agent you use."
        : reason
          ? `${reason} ${agent ? "" : "This copies it instead."}`.trim()
          : agent
            ? `Types this problem into its input in the ${agent.tab} tab. It waits there for your Enter.`
            : "No coding agent is running in a wat tab, so this copies the problem for the one you use.";
  return (
    <div className="mt-7 flex flex-wrap items-center gap-x-3 gap-y-1.5 animate-[wat-row-open_240ms_both]" data-wat-handoff={hand ? "hand" : "copy"} data-wat-handoff-done={done ? "" : undefined}>
      <InkBox
        as="button"
        type="button"
        fill="none"
        weight={PEN}
        radius={8}
        stroke={done ? OK : undefined}
        className="flex min-h-8 shrink-0 items-center gap-2 rounded-lg px-3 py-1 text-label font-semibold transition-transform duration-100 focus-visible:ring-2 focus-visible:ring-[var(--biro)] focus-visible:ring-offset-2 focus-visible:ring-offset-background active:translate-y-px aria-disabled:cursor-default data-[done]:text-ok"
        aria-describedby={noteId}
        aria-disabled={done ? true : undefined}
        data-done={done ? "" : undefined}
        onKeyDown={(e: React.KeyboardEvent) => {
          if (e.repeat || (e.key !== "Enter" && e.key !== " ")) return;
          held.current = new Promise<void>((r) => (release.current = r));
        }}
        onKeyUp={() => (release.current?.(), (held.current = null))}
        onClick={() => void go()}
      >
        {done && <Tick size={15} />}
        {label}
      </InkBox>
      <p id={noteId} className="min-w-0 flex-1 basis-52 text-note leading-snug text-muted-foreground text-pretty" role="status">
        {note}
      </p>
    </div>
  );
}
