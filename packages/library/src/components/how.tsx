/**
 * "how?": the drawn command breakdown under every ActionButton.
 *
 *   <CommandLine>    the line under a button: "$ git pull --rebase" and the "how?" link (key h)
 *   <HowFold>        what opens under it: the drawing, three facts, one "also"
 *   <CommandDrawing> the drawing itself
 *
 * The words come from wat's notes (@wat/tools/notes), written by a person, never by the model.
 * Opening a fold reads them and nothing else: no tool call, no model call. Everything is the
 * library's own ink: rough.js through `draw`, strokes through `Sketch`, the fold through .wat-unfold.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "../cn";
import { JOINS, UNKNOWN, undoText, type Drawn, type Explained, type Facts, type Join } from "@wat/tools/notes";
import { draw, InkBox, Sketch, Asterisk, type Drawable, HL, INK, SOFT, FINE, PEN, STEADY, LOOSE, SWIPE } from "../ink/ink";
import { useKeyboardInUse } from "../host/keys";
import { MOD } from "../host/KeyLayer";

const STILL = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");

/* ---- One fold open at a time ----------------------------------------------------------------- */

let openId: string | null = null;
const listeners = new Set<() => void>();
const setOpenId = (id: string | null) => {
  openId = id;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** Whether this button's fold is the open one, and a toggle. Opening one closes any other. */
export function useHowOpen(id: string, initially = false): [boolean, () => void] {
  const first = useRef(initially);
  if (first.current) {
    first.current = false;
    openId = id;
  }
  const open = useSyncExternalStore(subscribe, () => openId === id, () => false);
  useEffect(() => () => void (openId === id && setOpenId(null)), [id]);
  return [open, () => setOpenId(openId === id ? null : id)];
}

/* ---- The line under a button ----------------------------------------------------------------- */

export function CommandLine({ command, open, onToggle, quiet, controls }: { command: string; open: boolean; onToggle: () => void; quiet?: boolean; controls?: string }) {
  const keys = useKeyboardInUse();
  return (
    <div className="flex items-baseline justify-between gap-3 px-1" data-wat-cmdline="">
      {/* (wraps between words: "up -d" never splits at its dash; a word longer than the line still breaks) */}
      <code className={cn("min-w-0 font-mono text-note leading-5", quiet ? "text-muted-foreground" : "text-foreground/70")}>
        <span className="select-none opacity-60" aria-hidden="true">$ </span>
        {command.split(" ").map((w, i) => (
          <Fragment key={i}>
            {i > 0 && " "}
            <span className="inline-block max-w-full [overflow-wrap:anywhere]">{w}</span>
          </Fragment>
        ))}
      </code>
      <button
        type="button"
        className="shrink-0 text-label leading-5 text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground aria-expanded:text-foreground"
        aria-expanded={open}
        aria-controls={open ? controls : undefined}
        aria-keyshortcuts="h"
        onClick={onToggle}
        data-wat-how=""
      >
        {/* (named by what it says, so the key's letter after it is no part of the name) */}
        {open ? "hide" : "how?"}
        <span className="sr-only">{open ? " how it works" : ` ${command}`}</span>
        {keys && <span className="ml-1.5 inline-block font-mono text-note no-underline opacity-55" aria-hidden="true">h</span>}
      </button>
    </div>
  );
}

/* ---- The drawing ----------------------------------------------------------------------------- */

type Rect = { x: number; y: number; w: number; h: number };
type Laid = { tokens: Rect[]; labels: Rect[]; w: number; h: number };

/** A pen arrow from a label to the part it explains, head at the part. */
function arrow(from: [number, number], to: [number, number], seed: number, color: string): Drawable[] {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const mx = (x1 + x2) / 2 + (y2 > y1 ? 6 : -6);
  const my = (y1 + y2) / 2;
  const a = Math.atan2(y2 - my, x2 - mx);
  const head = (da: number) => `${x2 - 7 * Math.cos(a + da)} ${y2 - 7 * Math.sin(a + da)}`;
  return [
    draw.path(`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`, { seed, roughness: STEADY, stroke: color, strokeWidth: FINE }),
    draw.path(`M${head(0.55)}L${x2} ${y2}L${head(-0.55)}`, { seed: seed + 1, roughness: STEADY, stroke: color, strokeWidth: FINE }),
  ];
}

/**
 * One && segment, drawn: the command in mono, a stroke under each part (highlighter under a flag),
 * and a pen arrow from each part to what it means. With one or two parts the labels sit under the
 * command; with three or four, the second and fourth sit above it. Four parts at most: the notes
 * see to that. A part wat has no notes on is drawn whole, with no stroke, and says so.
 *
 * `hide`: Your turn. The parts marked are left out: a pencil gap of their own width where the
 * words would be, the label and arrow still there, so what to type is read off what each part means.
 */
export function SegmentDrawing({ seg, delay = 0, hide }: { seg: Drawn; delay?: number; hide?: boolean[] }) {
  const parts = seg.parts;
  const above = parts.length >= 2 && !seg.yours ? parts.map((_, i) => i).filter((i) => i % 2 === 1) : [];
  const below = parts.map((_, i) => i).filter((i) => !above.includes(i) && (parts[i]!.says || parts[i]!.unknown));
  const box = useRef<HTMLDivElement>(null);
  const tokenRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [laid, setLaid] = useState<Laid | null>(null);
  // Parts that don't fit on one line can't be drawn with arrows that stay readable: they become a list.
  const [wrapped, setWrapped] = useState(false);
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const o = el.getBoundingClientRect();
    const rect = (e: Element | null): Rect => {
      if (!e) return { x: 0, y: 0, w: 0, h: 0 };
      const r = e.getBoundingClientRect();
      return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
    };
    const next: Laid = { tokens: parts.map((_, i) => rect(tokenRefs.current[i] ?? null)), labels: parts.map((_, i) => rect(labelRefs.current[i] ?? null)), w: o.width, h: o.height };
    setLaid((was) => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next));
    const tops = next.tokens.filter((t) => t.w).map((t) => t.y);
    if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 8) setWrapped(true);
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const key = parts.map((p) => p.text).join(" ");
  const shapes = useMemo(() => {
    const under: Drawable[] = [];
    const arrows: Drawable[] = [];
    if (!laid) return { under, arrows };
    parts.forEach((p, i) => {
      const t = laid.tokens[i];
      if (!t || !t.w || p.unknown) return;
      const y = t.y + t.h + 1;
      const seed = 300 + i * 17 + p.text.length;
      if (hide?.[i]) under.push(draw.line(t.x, y - 3, t.x + t.w, y - 3.5, { seed, roughness: LOOSE, stroke: SOFT, strokeWidth: PEN }));
      else if (p.role === "flag") under.push(draw.line(t.x - 1, y, t.x + t.w + 1, y - 0.5, { seed, roughness: 1.3, stroke: HL, strokeWidth: SWIPE }));
      else under.push(draw.line(t.x, y, t.x + t.w, y - 0.5, { seed, roughness: LOOSE, disableMultiStroke: true, stroke: p.role === "value" || seg.yours ? SOFT : INK, strokeWidth: FINE }));
      const l = laid.labels[i];
      if (!l || !l.w) return;
      const up = above.includes(i);
      // from the label's near edge, just past the part's middle where the label reaches it (else
      // the label's nearest end); to just clear of the part's stroke
      const cx = t.x + t.w / 2;
      const fx = Math.max(l.x + 8, Math.min(l.x + l.w - 8, cx + 6));
      const from: [number, number] = up ? [fx, l.y + l.h + 3] : [fx, l.y - 3];
      const to: [number, number] = up ? [cx, t.y - 2] : [cx, y + 5];
      arrows.push(...arrow(from, to, seed + 5, SOFT));
    });
    return { under, arrows };
  }, [laid, key, hide?.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each label starts just left of its part's middle, as far as the row and its neighbour allow.
  const place = (ids: number[]): number[] => {
    if (!laid) return ids.map(() => 0);
    const xs: number[] = [];
    ids.forEach((i, k) => {
      const t = laid.tokens[i];
      const l = laid.labels[i];
      if (!t || !l) return void xs.push(0);
      const lo = k === 0 ? 0 : xs[k - 1]! + (laid.labels[ids[k - 1]!]?.w ?? 0) + 16;
      xs.push(Math.max(lo, Math.min(t.x + t.w / 2 - 24, laid.w - l.w)));
    });
    // The last one ran off the row: it comes back in, and pushes the one before it along.
    for (let k = ids.length - 1; k >= 0; k--) {
      const w = laid.labels[ids[k]!]?.w ?? 0;
      const hi = k === ids.length - 1 ? laid.w - w : xs[k + 1]! - 16 - w;
      xs[k] = Math.max(0, Math.min(xs[k]!, hi));
    }
    return xs;
  };
  const row = (ids: number[]) => {
    const xs = place(ids);
    return ids.map((i, k) => {
      const p = parts[i]!;
      return (
        <div
          key={i}
          ref={(e) => void (labelRefs.current[i] = p.unknown ? null : e)}
          className="wat-settle col-start-1 row-start-1 justify-self-start text-label leading-[1.25] text-pretty"
          style={{ marginLeft: p.unknown ? 0 : Math.round(xs[k] ?? 0), animationDelay: `${delay + 260 + i * 140}ms`, maxWidth: p.unknown || ids.length === 1 ? "100%" : "47%" }}
        >
          {p.unknown ? (
            <span className="text-muted-foreground">{p.missing ? <Words text={`wat's notes on \`${p.of}\` don't cover \`${p.missing}\`, so it won't guess.`} /> : UNKNOWN}</span>
          ) : (
            <span className="font-normal">{p.says}</span>
          )}
          {p.without && <span className="block pt-0.5 text-label text-muted-foreground"><span className="italic">without it:</span> {p.without}</span>}
        </div>
      );
    });
  };
  const animate = !STILL();
  if (parts.length > 4 || wrapped) return <SegmentList seg={seg} delay={delay} hide={hide} />;
  return (
    <div ref={box} className="relative" data-how-segment="">
      {above.length > 0 && <div className="grid items-end pb-[22px]">{row(above)}</div>}
      <div className="flex flex-wrap items-baseline gap-x-[0.6em] gap-y-3 font-mono text-body leading-6 font-semibold [overflow-wrap:anywhere]">
        {parts.map((p, i) => (
          <Fragment key={i}>
            <span ref={(e) => void (tokenRefs.current[i] = e)} className={cn(hide?.[i] ? "text-transparent select-none" : "wat-git-write", !p.unknown && "whitespace-pre")} style={{ animationDelay: `${delay + i * 60}ms`, animationDuration: "320ms" }} aria-hidden={hide?.[i] || undefined} data-how-blank={hide?.[i] ? "" : undefined}>
              {p.text}
            </span>
            {/* (a part left out is read as a blank; out of the flow, so nothing moves) */}
            {hide?.[i] && <span className="sr-only">blank</span>}
          </Fragment>
        ))}
      </div>
      {below.length > 0 && <div className="grid items-start pt-[24px]">{row(below)}</div>}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes.under} animate={animate} delay={delay + 120} stagger={70} />
        <Sketch shapes={shapes.arrows} animate={animate} delay={delay + 220} stagger={70} />
      </svg>
    </div>
  );
}

/** A segment with more parts than fit on one line: each part beside what it means, in order. */
function SegmentList({ seg, delay, hide }: { seg: Drawn; delay: number; hide?: boolean[] }) {
  return (
    <ol className="flex flex-col gap-2.5" data-how-segment="" data-how-list="" aria-label={seg.parts.map((p, i) => (hide?.[i] ? "blank" : p.text)).join(" ")}>
      {seg.parts.map((p, i) => (
        <li key={i} className="wat-settle grid grid-cols-[minmax(4.5rem,42%)_1fr] items-baseline gap-x-3" style={{ animationDelay: `${delay + i * 90}ms` }}>
          <code
            className={cn("justify-self-start font-mono text-body leading-6 font-semibold [overflow-wrap:anywhere]", hide?.[i] && "text-transparent select-none")}
            style={hide?.[i] ? { textDecorationLine: "underline", textDecorationColor: SOFT, textDecorationThickness: 1.5, textUnderlineOffset: 2 } : p.role === "flag" ? { textDecorationLine: "underline", textDecorationColor: HL, textDecorationThickness: 5, textUnderlineOffset: 4, textDecorationSkipInk: "none" } : undefined}
          >
            {p.text}
          </code>
          <span className="text-label leading-snug">
            <span className="font-normal">{p.says}</span>
            {p.without && <span className="block pt-0.5 text-label text-muted-foreground"><span className="italic">without it:</span> {p.without}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The join between two segments (&&, ||, ;, |), said in words. */
export function Then({ join = "&&" }: { join?: Join }) {
  return (
    <p className="flex items-baseline gap-2.5 py-3 pl-0.5" data-how-then={join}>
      <span className="font-mono text-body leading-6 font-semibold text-muted-foreground">{join}</span>
      <span className="text-label text-muted-foreground">{JOINS[join]}</span>
    </p>
  );
}

/** Three or more noted steps in one button: one at a time. */
function Pager({ at, of, onGo }: { at: number; of: number; onGo: (i: number) => void }) {
  const link = "underline decoration-ink-soft/60 underline-offset-4 disabled:no-underline disabled:opacity-40";
  return (
    <div className="flex items-center justify-between pb-3 text-label text-muted-foreground" data-how-pager="">
      <span aria-live="polite">step {at + 1} of {of} in this button</span>
      <span className="flex items-center gap-3">
        <button type="button" className={link} disabled={at === 0} onClick={() => onGo(at - 1)} aria-label="Previous step">←</button>
        <button type="button" className={link} disabled={at === of - 1} onClick={() => onGo(at + 1)} aria-label="Next step">→</button>
      </span>
    </div>
  );
}

/**
 * Whether a command's steps are shown one at a time: three or more, or two with different notes
 * (each page then has its own facts).
 */
export function isPaged(x: Explained): boolean {
  const noted = x.segments.filter((s) => !s.yours);
  return noted.length >= 3 || (noted.length === 2 && noted[0]!.note?.id !== noted[1]!.note?.id);
}

/**
 * Every segment of a command, in order, each joined to the one before by what its join says
 * ("&&: then, only if that worked"). Paged (isPaged), one at a time with its join above it; the
 * person's own command stays under the last.
 */
export function CommandDrawing({ x, page, onPage }: { x: Explained; page: number; onPage: (i: number) => void }) {
  const noted = x.segments.filter((s) => !s.yours);
  const yours = x.segments.filter((s) => s.yours);
  const paged = isPaged(x);
  const shown = paged ? [noted[page]!] : noted;
  const last = !paged || page >= noted.length - 1;
  return (
    <div>
      {paged && <Pager at={page} of={noted.length} onGo={onPage} />}
      {shown.map((s, i) => (
        <div key={`${page}.${i}`}>
          {(i > 0 || (paged && page > 0)) && <Then join={s.join} />}
          <SegmentDrawing seg={s} delay={i * 420} />
        </div>
      ))}
      {last && yours.map((s, i) => (
        <div key={`y${i}`}>
          {(shown.length > 0 || i > 0) && <Then join={s.join} />}
          <SegmentDrawing seg={s} delay={(shown.length + i) * 420} />
        </div>
      ))}
    </div>
  );
}

/* ---- The three facts ------------------------------------------------------------------------- */

/** A line of a note: text in `backticks` is a command, a key or a number, in the mono font (the hand font draws "777" as "???" and Z like a 2). */
function Words({ text }: { text: string }) {
  return <>{text.split("`").map((t, i) => (i % 2 ? <code key={i} className="font-mono text-note whitespace-nowrap text-foreground">{t}</code> : t))}</>;
}

export function NoteFacts({ note, more }: { note: Facts; more?: boolean }) {
  const rows: [string, string][] = [["reads", note.reads], ["changes", note.changes], ["undo", undoText(note, MOD === "⌘").replace(/Ctrl\+Z|⌘Z/, "`$&`")]];
  return (
    <div className="flex flex-col gap-2.5">
      <dl className="grid grid-cols-[4.25rem_1fr] gap-x-2 gap-y-1 text-label leading-snug">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd><Words text={v} /></dd>
          </div>
        ))}
      </dl>
      {note.also && (
        <p className="flex gap-2 text-label leading-snug text-muted-foreground">
          <span aria-hidden="true" className="flex w-4 shrink-0 justify-center pt-[3px]"><Asterisk size={12} /></span>
          <span><Words text={note.also} /></span>
        </p>
      )}
      {more && note.more && (
        <ul className="flex flex-col gap-1 border-t border-dashed border-ink-soft/40 pt-2.5 text-label leading-snug" data-how-more="">
          {note.more.map((p) => (
            <li key={p.text} className="grid grid-cols-[6.5rem_1fr] gap-x-2">
              <code className="font-mono text-note leading-5">{p.text}</code>
              <span className="text-muted-foreground">{p.says}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---- The fold -------------------------------------------------------------------------------- */

/**
 * What "how?" opens. From wat's notes: the drawing and its facts. Outside them (`source` none): the
 * command whole, that wat won't guess, and where to ask. `loading`: the pid is still being read.
 */
export function HowFold({ id, x, program, loading, more: startMore, page: startPage = 0 }: { id?: string; x: Explained; program: string; loading?: boolean; more?: boolean; page?: number }) {
  const [more, setMore] = useState(!!startMore);
  const noted = x.segments.filter((s) => !s.yours);
  const [page, setPage] = useState(Math.min(startPage, Math.max(0, noted.length - 1)));
  const silent = x.source === "notes" && !x.segments.length;
  // The facts are the shown step's, when steps are shown one at a time.
  const facts = isPaged(x) ? (noted[page]?.note ?? null) : x.note;
  const ask = x.source === "none" ? (x.ask ?? program) : x.ask;
  return (
    <div className="wat-unfold" id={id} data-wat-howfold={silent ? "facts" : x.source}>
      <div>
        <InkBox radius={12} weight={FINE} stroke={SOFT} animate={!STILL()} className="mt-1 flex flex-col gap-4 px-4 pt-4 pb-3.5">
          {silent ? (
            <p className="text-label leading-snug text-muted-foreground">No shell command: wat asks the system to move them.</p>
          ) : (
            <CommandDrawing x={x} page={page} onPage={setPage} />
          )}
          {loading && <p className="text-label text-muted-foreground">The pid isn't known yet: wat is still looking at the port.</p>}
          {facts && (
            <div className={cn(!silent && "border-t border-dashed border-ink-soft/40 pt-3")}>
              <NoteFacts note={facts} more={more} />
              {facts.more && !more && (
                <button type="button" className="mt-2.5 text-label text-muted-foreground underline decoration-ink-soft/60 underline-offset-4" onClick={() => setMore(true)} data-how-more-link="">
                  {facts.more.length} more parts
                </button>
              )}
            </div>
          )}
          {(!!x.asides?.length || !!ask) && (
            <div className="flex flex-col gap-1.5 border-t border-dashed border-ink-soft/40 pt-3 text-label leading-snug text-muted-foreground" data-how-asides="">
              {x.asides?.map((a) => (
                <p key={a}><Words text={a} /></p>
              ))}
              {ask && (
                <p>
                  Ask it yourself: <code className="font-mono text-note whitespace-nowrap text-foreground">{ask} --help</code>
                </p>
              )}
            </div>
          )}
        </InkBox>
      </div>
    </div>
  );
}
