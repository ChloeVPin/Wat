/**
 * What a screen's button did, once it is done: the line under the screen.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { draw, Sketch, FINE, LOOSE } from "../../ink/ink";
import type { Session } from "../sessions";
import { onToolEvent, setMood } from "../../components/shared";
import { reducedMotion } from "./duck";

/** Tools that look or hand something over: running one fixes nothing. */
const LOOKS = new Set(["clipboard_copy", "open_url"]);
/** Changes undo keeps no record of: nothing to take back (a copy, an opened page, Docker started), or typed into a terminal. */
export const NO_UNDO = new Set([...LOOKS, "docker_start", "command_rerun"]);

/**
 * Whether the screen on show has been fixed: a step that changed the machine worked while it was
 * the screen, and the screen itself now says so (its page turned data-tone="ok", the way FixCard
 * does once its fix worked). A copy, an opened page, or a fix that failed halfway is not that.
 */
export function useFixed(id: string | null, main: React.RefObject<HTMLElement | null>, about?: string | null): boolean {
  const [acted, setActed] = useState<ReadonlySet<string>>(() => new Set());
  const current = useRef(id);
  current.current = id;
  useEffect(
    () =>
      onToolEvent((e) => {
        const at = current.current;
        if (at && e.ok && !e.note && !LOOKS.has(e.tool)) setActed((s) => (s.has(at) ? s : new Set(s).add(at)));
      }),
    [],
  );
  const [ok, setOk] = useState(false);
  const did = !!id && acted.has(id);
  useEffect(() => {
    const m = main.current;
    if (!did || !m || !id) return setOk(false);
    const read = () => setOk(m.querySelector(`[data-screen="${CSS.escape(id)}"] [data-tone]`)?.getAttribute("data-tone") === "ok");
    read();
    const mo = new MutationObserver(read);
    mo.observe(m, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tone"] });
    return () => mo.disconnect();
  }, [did, id, main]);
  const fixed = did && ok;
  // A fix that worked: the duck hops, once a screen (styles.css keeps it still under reduced
  // motion), and the host hears which command it fixed (`about`: its log entry), for its own duck.
  const hopped = useRef<string | null>(null);
  useEffect(() => {
    if (!fixed || !id || hopped.current === id) return;
    hopped.current = id;
    setMood("happy");
    window.dispatchEvent(new CustomEvent("wat:fixed", { detail: { screen: id, about: about ?? null } }));
  }, [fixed, id, about]);
  return fixed;
}

/**
 * What the model was sent, under the screen in the same scroll: opening it pushes nothing out of
 * reach and covers nothing (the screen is still there above it). Pretty-printed, with every
 * redaction marker highlighted so it is obvious what was withheld.
 */
export function Sent({ session, main }: { session: Session; main: React.RefObject<HTMLElement | null> }) {
  const json = useMemo(() => JSON.stringify(session.context, null, 2), [session.context]);
  const parts = json.split(/(\[redacted:[a-z0-9-]+\])/gi);
  const redactions = parts.filter((_, i) => i % 2 === 1).length;
  // fixed seed: the same pencil line every time it opens
  const rule = useMemo(() => [draw.line(0, 3, 400, 3.6, { seed: 71, roughness: LOOSE, bowing: 0.6, strokeWidth: FINE, stroke: "color-mix(in srgb, var(--ink) 55%, transparent)" })], []);
  const box = useRef<HTMLElement>(null);
  // Opening it brings it into view, with the end of the screen still showing above the line.
  useLayoutEffect(() => {
    const m = main.current;
    const b = box.current;
    if (!m || !b || b.offsetTop < m.scrollTop + m.clientHeight * 0.7) return;
    m.scrollTo({ top: b.offsetTop - Math.min(96, m.clientHeight * 0.2), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [main]);
  return (
    <section ref={box} className="relative mt-8 animate-[wat-drawer-in_200ms_cubic-bezier(0.23,1,0.32,1)_both] pt-4" id="wat-sent" role="region" aria-label="What wat sent to the model">
      {/* a pencil line across the page, not a hairline border */}
      <svg viewBox="0 0 400 6" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -top-[3px] h-1.5 w-full overflow-visible [&_path]:[vector-effect:non-scaling-stroke]" aria-hidden="true">
        <Sketch shapes={rule} />
      </svg>
      <div>
        <p className="mb-2 text-label leading-snug text-muted-foreground text-pretty">
          Everything the model saw from your machine. Plus wat's own instructions, the same for everyone.{" "}
          {redactions ? `${redactions} secret-looking ${redactions === 1 ? "value was" : "values were"} taken out first. ` : ""}File contents are never sent.
        </p>
        <pre className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-xs bg-warn/25 px-0.5 text-foreground">{p}</mark> : p))}</pre>
        {session.source === "live" && session.firstPaintMs != null && (
          <p className="mt-3 text-label leading-snug text-muted-foreground text-pretty" data-wat-paint="">
            {session.model ? <>The answer came from <span className="font-mono text-note">{session.model}</span>. </> : null}Its first words were on screen {(session.firstPaintMs / 1000).toFixed(1)} s after you asked.
          </p>
        )}
        {session.resent && (
          <>
            <p className="mt-3 mb-2 text-label leading-snug text-muted-foreground text-pretty">Its first screen failed wat's checks, so wat sent this back with the same context, and the model redrew it:</p>
            <pre className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-wat-resent="">{session.resent}</pre>
          </>
        )}
      </div>
    </section>
  );
}
