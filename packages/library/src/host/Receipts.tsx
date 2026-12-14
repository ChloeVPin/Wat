/**
 * "How wat knows": where each part of a screen came from. Point at a number, a name, a card, and
 * it is outlined; click it and a receipt is pinned under it, with an ink arrow up to it: the read
 * on this machine that produced it (the tool, what it was asked, when, how long it took, whether
 * it reads again by itself, what came back, and Read again), or else who wrote it: the model, from
 * what wat sent; wat itself, on a screen it draws without a model; or you, a choice on the screen.
 *
 * It is OpenUI's own provenance: `useDataSources()` says which queries each component and prop
 * reads, and `readSourceTarget()` finds the component (and prop) under the pointer. The timings
 * come from the screen's own read log (shared.tsx, countReads). Nothing here changes anything: the
 * screen's buttons can't be pressed while it is on, and Read again is a read.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { readSourceTarget, useDataSources, useTriggerAction, type DataSources } from "@openuidev/react-lang";
import { TOOLS } from "@wat/tools/specs";
import { redactDeep } from "@wat/tools/redact";
import { argsKey, ScreenReads, type ReadEntry } from "../components/shared";
import { draw, HL, INK, InkBox, Sketch } from "../ink/ink";
import { sourcesOf, squash, writtenIn } from "./sources";

/** Who wrote the screen's program: the model live, a recorded answer, wat itself, wat's fallback. */
export type Origin = "live" | "recorded" | "local" | "fallback";

export type ReceiptsProps = {
  on: boolean;
  /** Leave the mode (Esc with nothing pinned, Done). */
  onOff: () => void;
  origin: Origin;
  /** Each Query's own re-read interval, in seconds, by statement (its 4th argument). */
  refresh: Record<string, number>;
  /** "this machine", or "the demo machine" on the web demo, whose reads are made up. */
  machine?: string;
  /** Open What wat sent (a live screen's words came from the model, from that). */
  onSent?: () => void;
};

const NOTHING: readonly ReadEntry[] = [];
const noSub = () => () => {};

/** The screen's read log, live. */
function useReadLog(): readonly ReadEntry[] {
  const r = useContext(ScreenReads);
  const get = useCallback(() => r?.log() ?? NOTHING, [r]);
  return useSyncExternalStore(r?.subscribe ?? noSub, get, get);
}

/** A clock for "4 s ago", ticking only while it is shown. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const ago = (ms: number) => (ms < 1500 ? "just now" : ms < 60_000 ? `${Math.round(ms / 1000)} s ago` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : `${Math.round(ms / 3_600_000)} h ago`);
const took = (ms: number) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** What a tool reads, in its own words: the first sentence of its description. */
export function toolWords(tool: string): string {
  const d = (TOOLS as Record<string, { description?: string } | undefined>)[tool]?.description ?? "";
  const first = /^(.+?[.!?])(?:\s|$)/.exec(d)?.[1] ?? d;
  return clip(first.replace(/`/g, ""), 160);
}

/** A value on one line, short: what came back, or what it was asked. Secrets are taken out first. */
export function oneLine(v: unknown, room = 200): string {
  const scalar = (x: unknown): string => (typeof x === "string" ? JSON.stringify(clip(x, 40)) : x === null || x === undefined ? "null" : typeof x === "object" ? (Array.isArray(x) ? `[${x.length}]` : "{…}") : String(x));
  const safe = redactDeep(v);
  if (Array.isArray(safe)) return safe.length === 0 ? "an empty list" : `a list of ${safe.length}`;
  if (!safe || typeof safe !== "object") return scalar(safe);
  const parts: string[] = [];
  let used = 0;
  const entries = Object.entries(safe as Record<string, unknown>);
  for (const [k, x] of entries) {
    const p = `${k}: ${Array.isArray(x) ? (x.length === 1 ? "1 item" : `${x.length} items`) : scalar(x)}`;
    if (used + p.length > room && parts.length) return `${parts.join(", ")}, …`;
    parts.push(p);
    used += p.length + 2;
  }
  return parts.length ? parts.join(", ") : "nothing";
}

/** The last read of this call that came back, and whether another is out now. */
const readOf = (log: readonly ReadEntry[], tool: string | undefined, args: unknown): { back: ReadEntry | null; out: boolean } => {
  let out = false;
  if (!tool) return { back: null, out };
  const key = argsKey(args);
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!;
    if (e.tool !== tool || e.key !== key) continue;
    if (e.ms === null) out = true;
    else return { back: e, out };
  }
  return { back: null, out };
};

type Target = { id: string; prop?: string; element: Element; propElement?: Element };
/** The part of the screen under a point: OpenUI's component (and prop) there, in this screen. */
function targetAt(x: number, y: number, screen: Element): Target | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (!screen.contains(el) || el.closest("[data-wat-knows-ui]")) continue;
    const t = readSourceTarget(el, screen);
    if (t) return t;
  }
  return null;
}

/** What a part says, as laid out (innerText keeps a button's label and its command apart). wat's own
 *  controls inside it, the "how?" under a button and what it opens, are not part of what it says. */
const textOf = (el: Element) => {
  const read = (e: Element) => (e instanceof HTMLElement ? e.innerText : e.textContent) ?? "";
  let said = read(el);
  for (const own of el.querySelectorAll("[data-wat-how], [data-wat-howfold]")) {
    const t = read(own);
    const at = t ? said.lastIndexOf(t) : -1;
    if (at >= 0) said = said.slice(0, at) + said.slice(at + t.length);
  }
  return said;
};

type Box = { x: number; y: number; w: number; h: number };
const boxIn = (el: Element, screen: Element): Box => {
  const r = el.getBoundingClientRect();
  const s = screen.getBoundingClientRect();
  return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
};

const SAY = "text-[13.5px] leading-snug text-pretty";

/** A part nothing was read for: who wrote it, as far as the program shows. */
function Written({ origin, ours, machine, onSent }: { origin: Origin; ours: boolean; machine: string; onSent?: () => void }) {
  if (!ours)
    return <p className={SAY}>The screen's program reads nothing from {machine} for this part. wat drew it, from the program and from what happened on this screen.</p>;
  if (origin === "local") return <p className={SAY}>wat's own words, written into this screen. It is drawn without a model, and nothing was read for them.</p>;
  if (origin === "fallback") return <p className={SAY}>wat's own fallback words, used when the model's screen failed wat's checks. Nothing was read for them.</p>;
  if (origin === "recorded") return <p className={SAY}>The model wrote these words once, for this recording. Nothing was read for them.</p>;
  return (
    <p className={SAY}>
      The model wrote these words, from what wat sent it. Nothing on {machine} was read for them.{" "}
      {onSent && (
        <button type="button" className="underline decoration-current/40 underline-offset-4 hover:decoration-current" onClick={onSent}>
          What wat sent
        </button>
      )}
    </p>
  );
}

/** The program's own lines for a part: how its words are worked out from the reads below. */
function Lines({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-[12.5px] text-muted-foreground">In the screen's program</p>
      {lines.slice(0, 4).map((l) => (
        <code key={l} className="font-mono text-[12px] leading-snug [overflow-wrap:anywhere]">
          {clip(l, 160)}
        </code>
      ))}
    </div>
  );
}

/** One read: the call, what it reads, when, how long, whether it reads again, what came back, and Read again. */
function Receipt({ id, ds, log, now, refresh, machine }: { id: string; ds: DataSources; log: readonly ReadEntry[]; now: number; refresh?: number; machine: string }) {
  const trigger = useTriggerAction();
  const q = ds.queries[id];
  const [again, setAgain] = useState(false);
  if (!q) return null;
  // (a read every few seconds doesn't flicker this: the last one that came back stands until the next does)
  const { back: read, out } = readOf(log, q.toolName, q.args);
  const when = read && read.ms !== null ? `Read on ${machine} ${ago(now - read.at - read.ms)}, in ${took(read.ms)}.` : out || q.loading ? `Being read on ${machine} now.` : `Not read yet.`;
  return (
    <div className="flex flex-col gap-1" data-wat-receipt={id}>
      <code className="font-mono text-[12px] leading-snug [overflow-wrap:anywhere]">
        {id} = {q.toolName ?? "?"}
        <span className="opacity-70">({oneLine(q.args, 120)})</span>
      </code>
      {q.toolName && <p className="text-[13px] leading-snug text-muted-foreground text-pretty">{toolWords(q.toolName)}</p>}
      <p className="text-[13px] leading-snug text-pretty" data-wat-receipt-when="">
        {when}
        {refresh ? ` It reads again every ${refresh} s by itself, so this part of the screen changes when your machine does.` : ""}
        {read?.error ? <span className="text-destructive"> It failed: {clip(read.error, 140)}</span> : null}
      </p>
      {!read?.error && <p className="font-mono text-[11.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]" data-wat-receipt-back="">came back: {oneLine(q.data)}</p>}
      <div>
        <button
          type="button"
          className="rounded-md px-0 py-0.5 text-[13px] underline decoration-current/40 underline-offset-4 hover:decoration-current disabled:opacity-50"
          disabled={again}
          data-wat-reread={id}
          onClick={() => {
            setAgain(true);
            void Promise.resolve(trigger("Read again", undefined, { steps: [{ type: "run", statementId: id, refType: "query" }] } as never))
              .catch(() => {})
              .finally(() => setAgain(false));
          }}
        >
          {again ? "Reading…" : "Read again"}
        </button>
      </div>
    </div>
  );
}

/** The arrow from a pinned receipt up to the part it is about. */
function Arrow({ from, to }: { from: [number, number]; to: [number, number] }) {
  const shapes = useMemo(() => {
    const [x1, y1] = from;
    const [x2, y2] = to;
    const mid: [number, number] = [(x1 + x2) / 2 + (x2 > x1 ? -10 : 10), (y1 + y2) / 2];
    const a = Math.atan2(y2 - mid[1], x2 - mid[0]);
    const head = (d: number): [number, number] => [x2 - 9 * Math.cos(a + d), y2 - 9 * Math.sin(a + d)];
    const o = { seed: 83, roughness: 0.8, strokeWidth: 1.6, stroke: INK };
    return [draw.curve([[x1, y1], mid, [x2, y2]], o), draw.line(...head(0.5), x2, y2, o), draw.line(...head(-0.5), x2, y2, o)];
  }, [from, to]);
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} animate duration={240} stagger={120} />
    </svg>
  );
}

function Outline({ box, pinned }: { box: Box; pinned: boolean }) {
  const pad = 4;
  const shapes = useMemo(
    () => [draw.rect(1, 1, box.w + pad * 2 - 2, box.h + pad * 2 - 2, { seed: 81, roughness: 0.9, strokeWidth: pinned ? 1.8 : 1.3, stroke: pinned ? INK : HL })],
    [box.w, box.h, pinned],
  );
  return (
    <svg className="pointer-events-none absolute overflow-visible" style={{ left: box.x - pad, top: box.y - pad, width: box.w + pad * 2, height: box.h + pad * 2 }} aria-hidden="true" data-wat-knows-outline={pinned ? "pinned" : "hover"}>
      <Sketch shapes={shapes} />
    </svg>
  );
}

/**
 * Rendered inside the screen's Renderer (after its content): the list of every read under the
 * screen, and, over the screen, the outline and the pinned receipt.
 */
export function Receipts({ on, onOff, origin, refresh, machine = "this machine", onSent }: ReceiptsProps) {
  const ds = useDataSources();
  const log = useReadLog();
  const now = useNow(on);
  const anchor = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<HTMLElement | null>(null);
  const [hover, setHover] = useState<Target | null>(null);
  const [pinned, setPinned] = useState<Target | null>(null);
  const [, relayout] = useState(0);
  const card = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => setScreen(anchor.current?.closest<HTMLElement>("[data-screen]") ?? null), []);
  useEffect(() => {
    if (on) return;
    setHover(null);
    setPinned(null);
  }, [on]);

  // Over the screen while it is on: the screen's own buttons can't be pressed, the pointer finds parts.
  useEffect(() => {
    if (!on || !screen) return;
    const was = screen.style.position;
    if (getComputedStyle(screen).position === "static") screen.style.position = "relative";
    screen.setAttribute("data-wat-knows", "");
    const ro = new ResizeObserver(() => relayout((n) => n + 1));
    ro.observe(screen);
    return () => {
      screen.style.position = was;
      screen.removeAttribute("data-wat-knows");
      ro.disconnect();
    };
  }, [on, screen]);

  // Esc: a pinned receipt goes first, then the mode. Enter and Space press nothing on the screen meanwhile.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (pinned) setPinned(null);
        else onOff();
        return;
      }
      const t = e.target instanceof Element ? e.target : null;
      if ((e.key === "Enter" || e.key === " ") && !t?.closest("[data-wat-knows-ui]") && screen?.contains(t ?? null)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on, pinned, onOff, screen]);

  // A pinned receipt is brought into view.
  useEffect(() => {
    if (pinned) card.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [pinned]);

  if (!ds) return <div ref={anchor} hidden />;
  const reads = Object.keys(ds.queries);
  const alive = (t: Target | null) => (t && t.element.isConnected ? t : null);
  const shownHover = alive(hover);
  const shownPin = alive(pinned);
  const partOf = (t: Target) => t.propElement ?? t.element;

  let overlay = null;
  if (on && screen) {
    const sw = screen.clientWidth;
    const pinBox = shownPin ? boxIn(partOf(shownPin), screen) : null;
    const src = shownPin ? sourcesOf(ds, shownPin) : null;
    const whole = shownPin ? squash(textOf(partOf(shownPin))) : "";
    const said = clip(whole, 90);
    const cardTop = pinBox ? pinBox.y + pinBox.h + 30 : 0;
    const cx = pinBox ? Math.min(Math.max(pinBox.x + pinBox.w / 2, 24), sw - 24) : 0;
    overlay = createPortal(
      <>
        {/* the layer that catches the pointer: nothing under it is pressed while wat shows its work */}
        <div
          className="absolute inset-0 z-30 cursor-help"
          data-wat-knows-layer=""
          onPointerMove={(e) => {
            const t = targetAt(e.clientX, e.clientY, screen);
            setHover((h) => (h && t && h.id === t.id && h.prop === t.prop && h.element === t.element ? h : t));
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            e.preventDefault();
            const t = targetAt(e.clientX, e.clientY, screen);
            setPinned((p) => (t && p && p.id === t.id && p.prop === t.prop ? null : t));
          }}
        />
        <div className="pointer-events-none absolute inset-0 z-40">
          {shownHover && (!shownPin || shownHover.element !== shownPin.element || shownHover.prop !== shownPin.prop) && <Outline box={boxIn(partOf(shownHover), screen)} pinned={false} />}
          {pinBox && <Outline box={pinBox} pinned />}
          {pinBox && <Arrow key={`${shownPin!.id}.${shownPin!.prop ?? ""}`} from={[cx + 18, cardTop]} to={[cx, pinBox.y + pinBox.h + 6]} />}
        </div>
        {shownPin && src && (
          <div ref={card} className="absolute z-50" style={{ top: cardTop, left: 4, right: 4 } as CSSProperties} data-wat-knows-ui="" data-wat-knows-card={shownPin.id}>
            <InkBox radius={10} weight={1.4} className="flex flex-col gap-2.5 bg-[var(--paper)] px-3.5 py-3 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.35)]" role="region" aria-label="Where this came from">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-[14px] font-semibold leading-snug [overflow-wrap:anywhere]">{said ? `“${said}”` : "This part"}</p>
                <button type="button" className="shrink-0 px-1 text-[13px] text-muted-foreground hover:text-foreground" onClick={() => setPinned(null)} aria-label="Put this receipt away">
                  ✕
                </button>
              </div>
              <Lines lines={src.lines} />
              {src.queries.map((id) => (
                <Receipt key={id} id={id} ds={ds} log={log} now={now} refresh={refresh[id]} machine={machine} />
              ))}
              {src.state.length > 0 && (
                <p className={SAY}>{src.queries.length ? "It also shows your choice on this screen." : `Your choice on this screen. Nothing on ${machine} was read for it.`}</p>
              )}
              {src.inside.length > 0 && (
                <>
                  <p className={SAY}>This holds several parts. Point at one to see where it came from. The ones that read {machine} use:</p>
                  {src.inside.map((id) => (
                    <Receipt key={id} id={id} ds={ds} log={log} now={now} refresh={refresh[id]} machine={machine} />
                  ))}
                </>
              )}
              {!src.queries.length && !src.state.length && !src.inside.length && <Written origin={origin} ours={writtenIn(whole, src.literals)} machine={machine} onSent={onSent} />}
            </InkBox>
          </div>
        )}
      </>,
      screen,
    );
  }

  return (
    <div ref={anchor} data-wat-knows-ui="">
      {overlay}
      {on && (
        <section className="relative z-40 mt-8 flex flex-col gap-3 border-t border-dashed border-current/25 pt-4 animate-[wat-drawer-in_200ms_cubic-bezier(0.2,0.7,0.2,1)_both]" data-wat-knows-list="" aria-label="How wat knows">
          <div className="flex items-baseline gap-2">
            <p className="flex-1 text-[15px] font-semibold">How wat knows</p>
            <button type="button" className="text-[13px] underline decoration-current/40 underline-offset-4 hover:decoration-current" onClick={onOff}>
              Done
            </button>
          </div>
          <p className="text-[13px] leading-snug text-muted-foreground text-pretty">
            {reads.length
              ? `Point at any part of the screen to see where it came from. ${origin === "local" || origin === "fallback" ? "wat" : "The model"} wrote the words and chose what to read. ${reads.length === 1 ? "This read" : `These ${reads.length} reads`} on ${machine} found the rest.`
              : origin === "local"
                ? `This screen read nothing from ${machine}. wat drew it without a model.`
                : `This screen read nothing from ${machine}. All of it was written by the model.`}
          </p>
          {reads.map((id) => (
            <div key={id} className="border-l-2 border-current/20 pl-3">
              <Receipt id={id} ds={ds} log={log} now={now} refresh={refresh[id]} machine={machine} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
