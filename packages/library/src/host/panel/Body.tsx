/**
 * The panel's body: one screen handing over to the next (fade, keep or rub out), in reading order.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { cn } from "../../cn";
import { Eraser } from "../../ink/art";
import { WORDS_EVENT } from "../sessions";
import { wordsShown } from "../../components/Screen";
import { FirstFrameView, KEEP_LINE_MS } from "../FirstFrame";
import type { FirstFrame, FoundRow } from "../firstFacts";
import { reducedMotion } from "./duck";

/**
 * What the eraser needs when the screen changes, as the page was last laid out: how tall <main>
 * is, how far it is scrolled, and how tall each screen was when last on show (going back, the
 * eraser knows where the screen it uncovers ends). Observers keep it current after each layout,
 * so starting a swap reads nothing from the page. Slots join with ref={seen.slot}.
 */
export function useSeenLayout(main: RefObject<HTMLElement | null>) {
  const [seen] = useState(() => {
    const heights = new Map<string, number>();
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            for (const e of entries) {
              const h = e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height;
              const id = (e.target as HTMLElement).dataset.screen;
              if (!id) seen.view = h;
              // a hidden screen measures 0: keep how tall it was when it was showing
              else if (h > 0) {
                heights.delete(id);
                heights.set(id, h);
                if (heights.size > 24) heights.delete(heights.keys().next().value!);
              }
            }
          });
    const seen = {
      view: 0,
      scroll: 0,
      heights,
      ro,
      slot: (el: HTMLElement | null) => {
        if (!el || !ro) return;
        ro.observe(el);
        return () => ro.unobserve(el);
      },
    };
    return seen;
  });
  useEffect(() => {
    const m = main.current;
    if (!m) return;
    seen.ro?.observe(m);
    const onScroll = () => {
      seen.scroll = m.scrollTop;
    };
    m.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      seen.ro?.unobserve(m);
      m.removeEventListener("scroll", onScroll);
    };
  }, [main, seen]);
  return seen;
}

/**
 * The eraser on its way down (up, going back) the page, set down at the start of the line and
 * lifted off at the end, and the crumbs it leaves along the line it rubs. Inside a .wat-swap.
 */
export function Rub({ dir, height, ms, salt }: { dir: 1 | -1; height: number; ms: number; salt: number }) {
  return (
    <>
      <div className="wat-eraser" style={{ animationDuration: `${ms}ms` }} aria-hidden="true">
        <div>
          <div style={{ animation: `wat-eraser-lift ${ms}ms linear both` }}>
            <Eraser />
          </div>
        </div>
      </div>
      {Array.from({ length: 9 }, (_, i) => {
        const at = (i + 0.5) / 9;
        const y = dir === 1 ? at * height : (1 - at) * height;
        const x = 18 + ((i * 37 + salt * 11) % 64);
        return <span key={i} className="wat-crumb" style={{ top: y, left: `${x}%`, animationDelay: `${Math.round(at * ms * 0.9)}ms`, transform: `rotate(${(i * 47) % 90}deg)` }} aria-hidden="true" />;
      })}
    </>
  );
}

const stillPage = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");

/**
 * How the first frame gives way to the screen: faded through; faded through but for its circled
 * line, which moves `dy` onto the screen's own copy of it and stays a moment ("keep"); or rubbed
 * out with the eraser.
 */
type Handover = { how: "fade" | "keep" | "erase"; ms: number; height: number; dy: number };
/**
 * How long a failure's frame waits, once the screen has its first words, for the screen's own copy
 * of the line it circled (a screen writes its title first and the output line a moment later): the
 * line then stays where it is instead of being rubbed out and written again.
 */
const LINE_WAIT_MS = 2500;

const sameText = (a: Element, b: Element) => (a.textContent ?? "").replace(/\s+/g, " ").trim() === (b.textContent ?? "").replace(/\s+/g, " ").trim();

/**
 * A screen's body. A screen on its way starts as its first frame (FirstFrame.tsx): what wat
 * already knows, drawn the moment it is asked. The screen renders underneath, out of sight and out
 * of reach, until its own first real words are drawn (what the footer's first paint times), then
 * takes over in the same frame: at once if the first frame was barely seen; faded through if the
 * screen sets out the line the frame circled (the line stays where it was, the pencil around it
 * turns into the screen); otherwise rubbed out with the eraser, the way one screen gives way to the
 * next. The two are never both in the flow, so nothing below moves twice.
 */
export function Body({ busy, dim, frame, found, failed, painted, swapping, onHanded, children }: {
  busy: boolean;
  dim: boolean;
  frame: FirstFrame | null;
  /** what wat has read on the machine meanwhile, for the frame */
  found: FoundRow[];
  /** the stream ended in an error: whatever the screen has, it shows */
  failed: boolean;
  /** the screen's first words have been on show before (a kept screen) */
  painted: boolean;
  /** the panel's own eraser is going over the page right now */
  swapping: boolean;
  /** called once the screen has taken over */
  onHanded: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Decided once, as it mounts: a screen that already has its words (kept on the back stack,
  // restored, finished) never shows the frame.
  const [phase, setPhase] = useState<"first" | "handing" | "done">(() => (busy && !painted && !failed ? "first" : "done"));
  const [hand, setHand] = useState<Handover | null>(null);
  // Loading lines still to come in the screen arrive already drawn, the way the frame's were
  // (styles.css, .wat-handoff), not inked a second time.
  const [tookOver] = useState(phase === "first");
  const latest = useRef({ frame, swapping, busy });
  latest.current = { frame, swapping, busy };
  const handOver = useRef<((sync: boolean) => void) | null>(null);
  /** the screen's copy of the circled line, held out of sight while the frame's stays */
  const shown = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (phase !== "first") return;
    const x = box.current;
    const k = held.current;
    const b = body.current;
    if (!x || !k || !b || typeof MutationObserver === "undefined") return;
    const born = performance.now();
    let done = false;
    /** when the screen first had words, while the frame waits for its copy of the circled line */
    let wordsAt = 0;
    let lineWait = 0;
    // The screen's "first words" (sessions.ts times first paint by it) are held until the screen is
    // the one on show: words drawn out of sight behind the frame are not on screen yet.
    let told: CustomEvent | null = null;
    const hold = (e: Event) => {
      if (done || e.target === b) return;
      e.stopPropagation();
      told = e as CustomEvent;
    };
    b.addEventListener(WORDS_EVENT, hold);
    // The screen is held out of sight behind the frame from here (before the first paint), not
    // from its first render: a screen that already has its words at mount (a failure's title)
    // never sits in a hidden layer, so it lays out and paints exactly as it would with no frame.
    const live = b.parentElement!;
    const HIDE = ["invisible", "absolute", "inset-x-0", "top-0"];
    const hide = (on: boolean) => {
      for (const c of HIDE) live.classList.toggle(c, on);
      live.inert = on;
      if (on) live.setAttribute("aria-hidden", "true");
      else live.removeAttribute("aria-hidden");
    };
    const go = (sync: boolean, waited = false) => {
      if (done) return;
      const mine = k.querySelector("[data-wat-first-line]");
      const theirs = mine ? [...b.querySelectorAll("pre")].find((p) => sameText(p, mine)) : undefined;
      // A failure's screen with words but not yet the line the frame circled: wait a little for it
      // (while it is still coming, and while there is no other output line in its place).
      if (mine && !theirs && !waited && latest.current.busy && !b.querySelector("pre") && !stillPage() && !reducedMotion()) {
        if (!wordsAt) {
          wordsAt = performance.now();
          lineWait = window.setTimeout(() => go(true, true), LINE_WAIT_MS);
        }
        return;
      }
      done = true;
      window.clearTimeout(lineWait);
      mo.disconnect();
      const seen = performance.now() - born;
      b.style.setProperty("--held", `${-Math.round(seen)}ms`);
      let next: Handover | null = null;
      // barely seen, or no motion wanted: the screen is simply there
      if (seen >= 160 && !stillPage() && !reducedMotion()) {
        const { swapping: sw } = latest.current;
        // the line the frame circled, set out the same way on the screen (FixCard's evidence)
        if (mine && theirs) {
          const dy = Math.round(theirs.getBoundingClientRect().top - mine.getBoundingClientRect().top);
          // the screen's copy stays out of sight until the frame's has moved onto it and the
          // screen's own ring is drawn, then the two cross
          theirs.style.visibility = "hidden";
          shown.current = theirs;
          next = { how: "keep", ms: KEEP_LINE_MS, height: 0, dy };
        } else if (sw || seen < 700) next = { how: "fade", ms: 200, height: 0, dy: 0 };
        else {
          // the eraser rubs down to the end of the taller of the two, as far as can be seen
          const main = x.closest("main");
          const visible = main ? main.getBoundingClientRect().bottom - x.getBoundingClientRect().top : 600;
          const height = Math.round(Math.max(120, Math.min(visible, Math.max(k.offsetHeight, b.offsetHeight) + 20)));
          next = { how: "erase", ms: Math.round(Math.min(520, Math.max(320, 180 + height * 0.55))), height, dy: 0 };
        }
      }
      // (measured above with the screen still where it will be: on top, out of sight)
      // The screen comes out from behind the frame in the commit that hands over (this effect's
      // cleanup), never before it: the two are not both in the flow for a single frame.
      const apply = () => {
        setHand(next);
        setPhase(next ? "handing" : "done");
      };
      // (from an observer, before the frame is painted: the words and the hand-over land together)
      if (sync) flushSync(apply);
      else apply();
      // now the screen's first words are on show
      b.removeEventListener(WORDS_EVENT, hold);
      if (told) b.dispatchEvent(new CustomEvent(WORDS_EVENT, { bubbles: true, detail: told.detail }));
    };
    handOver.current = go;
    const mo = new MutationObserver(() => wordsShown(b) && go(true));
    mo.observe(b, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "aria-busy", "class"] });
    if (wordsShown(b)) go(false);
    if (!done) hide(true);
    return () => {
      done = true;
      window.clearTimeout(lineWait);
      mo.disconnect();
      b.removeEventListener(WORDS_EVENT, hold);
      hide(false);
      handOver.current = null;
    };
  }, [phase]);

  // A stream that ended in an error shows what it got. One that ended whole is waiting on the
  // machine's answers to fill in; a screen with no words at all still gets its turn.
  useEffect(() => {
    if (phase !== "first") return;
    if (failed) return handOver.current?.(false);
    if (busy) return;
    // The stream is whole: a screen waiting on its circled line won't get it any more.
    if (wordsShown(body.current!)) handOver.current?.(false);
    const t = setTimeout(() => handOver.current?.(true), 6000);
    return () => clearTimeout(t);
  }, [phase, failed, busy]);

  useEffect(() => {
    if (phase !== "handing" || !hand) return;
    const show = () => {
      const p = shown.current;
      shown.current = null;
      if (!p) return;
      p.style.removeProperty("visibility");
      p.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    };
    const cross = hand.how === "keep" ? setTimeout(show, hand.ms - 160) : 0;
    const t = setTimeout(() => setPhase("done"), hand.ms + 60);
    return () => {
      clearTimeout(cross);
      clearTimeout(t);
      show();
    };
  }, [phase, hand]);

  // The screen has taken over: at once when it simply appears, faded or kept; once the eraser has
  // gone over the page when it is rubbed in (the footer says where it came from only then).
  const told = useRef(false);
  useLayoutEffect(() => {
    if (phase === "first" || (phase === "handing" && hand?.how === "erase") || told.current) return;
    told.current = true;
    onHanded();
  });

  const erasing = phase === "handing" && hand?.how === "erase";
  const fading = phase === "handing" && hand?.how === "fade";
  const keeping = phase === "handing" && hand?.how === "keep";
  const timing = hand && phase === "handing" ? { animationDuration: `${hand.ms}ms` } : undefined;
  return (
    <div ref={box} className={cn("relative", erasing && "wat-swap")} style={erasing ? ({ "--vh": `${hand.height}px` } as CSSProperties) : undefined}>
      {phase !== "done" && (
        <div
          ref={held}
          className={erasing ? "wat-leaving absolute inset-x-0 top-0" : fading ? "pointer-events-none absolute inset-x-0 top-0 animate-[wat-fade-out_200ms_cubic-bezier(0.23,1,0.32,1)_forwards]" : keeping ? "pointer-events-none absolute inset-x-0 top-0 z-[1]" : undefined}
          style={erasing ? timing : undefined}
          aria-hidden={phase === "handing" || undefined}
          data-wat-first-frame=""
        >
          <FirstFrameView frame={frame} found={found} keep={keeping ? hand.dy : null} />
        </div>
      )}
      {/* (out of sight while the frame is up: set by the effect above, before it is painted) */}
      <div className={erasing ? "wat-arriving" : undefined} style={erasing ? timing : undefined}>
        <div ref={body} className={cn(dim && "pointer-events-none opacity-40 transition-opacity duration-300", tookOver && "wat-handoff")}>
          {children}
        </div>
      </div>
      {erasing && <Rub dir={1} height={hand.height} ms={hand.ms} salt={5} />}
    </div>
  );
}
