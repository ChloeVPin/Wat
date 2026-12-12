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
import { cn } from "cn";
import { THEN, UNKNOWN, undoText, type Drawn, type Explained, type Note } from "@wat/tools/notes";
import { draw, InkBox, Sketch, Asterisk, type Drawable, HL, INK, SOFT } from "../ink/ink";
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
      <code className={cn("min-w-0 font-mono text-xs leading-5", quiet ? "text-muted-foreground" : "text-foreground/70")}>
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
        className="shrink-0 text-[14px] leading-5 text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground aria-expanded:text-foreground"
        aria-expanded={open}
        aria-controls={open ? controls : undefined}
        aria-keyshortcuts="h"
        aria-label={open ? "hide how it works" : `how: ${command}`}
        onClick={onToggle}
        data-wat-how=""
      >
        {open ? "hide" : "how?"}
        {keys && <span className="ml-1.5 inline-block font-mono text-xs no-underline opacity-55" aria-hidden="true">h</span>}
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
    draw.path(`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`, { seed, roughness: 0.6, stroke: color, strokeWidth: 1.2 }),
    draw.path(`M${head(0.55)}L${x2} ${y2}L${head(-0.55)}`, { seed: seed + 1, roughness: 0.4, stroke: color, strokeWidth: 1.2 }),
  ];
}

/**
 * One && segment, drawn: the command in mono, a stroke under each part (highlighter under a flag),
 * and a pen arrow from each part to what it means. With one or two parts the labels sit under the
 * command; with three or four, the second and fourth sit above it. Four parts at most: the notes
 * see to that. A part wat has no notes on is drawn whole, with no stroke, and says so.
 */
export function SegmentDrawing({ seg, delay = 0 }: { seg: Drawn; delay?: number }) {
  const parts = seg.parts;
  const above = parts.length >= 2 && !seg.yours ? parts.map((_, i) => i).filter((i) => i % 2 === 1) : [];
  const below = parts.map((_, i) => i).filter((i) => !above.includes(i) && (parts[i]!.says || parts[i]!.unknown));
  const box = useRef<HTMLDivElement>(null);
  const tokenRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [laid, setLaid] = useState<Laid | null>(null);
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
      if (p.role === "flag") under.push(draw.line(t.x - 1, y, t.x + t.w + 1, y - 0.5, { seed, roughness: 1.3, stroke: HL, strokeWidth: 5 }));
      else under.push(draw.line(t.x, y, t.x + t.w, y - 0.5, { seed, roughness: 0.8, disableMultiStroke: true, stroke: p.role === "value" || seg.yours ? SOFT : INK, strokeWidth: 1.3 }));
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
  }, [laid, key]); // eslint-disable-line react-hooks/exhaustive-deps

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
          className="wat-settle col-start-1 row-start-1 justify-self-start text-[14px] leading-[1.25] text-pretty"
          style={{ marginLeft: p.unknown ? 0 : Math.round(xs[k] ?? 0), animationDelay: `${delay + 260 + i * 140}ms`, maxWidth: p.unknown || ids.length === 1 ? "100%" : "47%" }}
        >
          {p.unknown ? <span className="text-muted-foreground">{UNKNOWN}</span> : <span className="font-medium">{p.says}</span>}
          {p.without && <span className="block pt-0.5 text-[13px] text-muted-foreground"><span className="italic">without it:</span> {p.without}</span>}
        </div>
      );
    });
  };
  const animate = !STILL();
  return (
    <div ref={box} className="relative" data-how-segment="">
      {above.length > 0 && <div className="grid items-end pb-[22px]">{row(above)}</div>}
      <div className="flex flex-wrap items-baseline gap-x-[0.6em] gap-y-3 font-mono text-[16px] leading-6 font-semibold [overflow-wrap:anywhere]" aria-label={key}>
        {parts.map((p, i) => (
          <span key={i} ref={(e) => void (tokenRefs.current[i] = e)} className={cn("wat-git-write", !p.unknown && "whitespace-pre")} style={{ animationDelay: `${delay + i * 60}ms`, animationDuration: "320ms" }}>
            {p.text}
          </span>
        ))}
      </div>
      {below.length > 0 && <div className="grid items-start pt-[24px]">{row(below)}</div>}
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes.under} animate={animate} delay={delay + 120} stagger={70} duration={240} />
        <Sketch shapes={shapes.arrows} animate={animate} delay={delay + 220} stagger={70} duration={220} />
      </svg>
    </div>
  );
}

/** The && between two segments, said in words. */
function Then() {
  return (
    <p className="flex items-baseline gap-2.5 py-3 pl-0.5" data-how-then="">
      <span className="font-mono text-[16px] leading-6 font-semibold text-muted-foreground">{THEN.text}</span>
      <span className="text-[14px] text-muted-foreground">{THEN.says}</span>
    </p>
  );
}

/** Three or more noted steps in one button: one at a time. */
function Pager({ at, of, onGo }: { at: number; of: number; onGo: (i: number) => void }) {
  const link = "underline decoration-ink-soft/60 underline-offset-4 disabled:no-underline disabled:opacity-40";
  return (
    <div className="flex items-center justify-between pb-3 text-[13px] text-muted-foreground" data-how-pager="">
      <span aria-live="polite">step {at + 1} of {of} in this button</span>
      <span className="flex items-center gap-3">
        <button type="button" className={link} disabled={at === 0} onClick={() => onGo(at - 1)} aria-label="Previous step">←</button>
        <button type="button" className={link} disabled={at === of - 1} onClick={() => onGo(at + 1)} aria-label="Next step">→</button>
      </span>
    </div>
  );
}

/**
 * Every segment of a command, in order, joined by "&&: then, only if that worked". With three or
 * more segments wat has notes on, they are shown one at a time; the person's own command stays
 * under the last.
 */
export function CommandDrawing({ x, page: startPage = 0 }: { x: Explained; page?: number }) {
  const noted = x.segments.filter((s) => !s.yours);
  const yours = x.segments.filter((s) => s.yours);
  const paged = noted.length >= 3;
  const [page, setPage] = useState(Math.min(startPage, Math.max(0, noted.length - 1)));
  const shown = paged ? [noted[page]!] : noted;
  const last = !paged || page >= noted.length - 1;
  return (
    <div>
      {paged && <Pager at={page} of={noted.length} onGo={setPage} />}
      {shown.map((s, i) => (
        <div key={`${page}.${i}`}>
          {i > 0 && <Then />}
          <SegmentDrawing seg={s} delay={i * 420} />
        </div>
      ))}
      {last && yours.map((s, i) => (
        <div key={`y${i}`}>
          {(shown.length > 0 || i > 0) && <Then />}
          <SegmentDrawing seg={s} delay={(shown.length + i) * 420} />
        </div>
      ))}
    </div>
  );
}

/* ---- The three facts ------------------------------------------------------------------------- */

/** A line of a note: text in `backticks` is a command, a key or a number, in the mono font (the hand font draws "777" as "???" and Z like a 2). */
function Words({ text }: { text: string }) {
  return <>{text.split("`").map((t, i) => (i % 2 ? <code key={i} className="font-mono text-[12.5px] whitespace-nowrap text-foreground">{t}</code> : t))}</>;
}

export function NoteFacts({ note, more }: { note: Note; more?: boolean }) {
  const rows: [string, string][] = [["reads", note.reads], ["changes", note.changes], ["undo", undoText(note, MOD === "⌘").replace(/Ctrl\+Z|⌘Z/, "`$&`")]];
  return (
    <div className="flex flex-col gap-2.5">
      <dl className="grid grid-cols-[4.25rem_1fr] gap-x-2 gap-y-1 text-[14px] leading-snug">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd><Words text={v} /></dd>
          </div>
        ))}
      </dl>
      {note.also && (
        <p className="flex gap-2 text-[14px] leading-snug text-muted-foreground">
          <span aria-hidden="true" className="flex w-4 shrink-0 justify-center pt-[3px]"><Asterisk size={12} /></span>
          <span><Words text={note.also} /></span>
        </p>
      )}
      {more && note.more && (
        <ul className="flex flex-col gap-1 border-t border-dashed border-ink-soft/40 pt-2.5 text-[14px] leading-snug" data-how-more="">
          {note.more.map((p) => (
            <li key={p.text} className="grid grid-cols-[6.5rem_1fr] gap-x-2">
              <code className="font-mono text-[12.5px] leading-5">{p.text}</code>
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
export function HowFold({ id, x, program, loading, more: startMore, page }: { id?: string; x: Explained; program: string; loading?: boolean; more?: boolean; page?: number }) {
  const [more, setMore] = useState(!!startMore);
  const silent = x.source === "notes" && !x.segments.length;
  return (
    <div className="wat-unfold" id={id} data-wat-howfold={silent ? "facts" : x.source}>
      <div>
        <InkBox radius={12} weight={1.2} stroke={SOFT} animate={!STILL()} className="mt-1 flex flex-col gap-4 px-4 pt-4 pb-3.5">
          {silent ? (
            <p className="text-[14px] leading-snug text-muted-foreground">No shell command: wat asks the system to move them.</p>
          ) : (
            <CommandDrawing x={x} page={page} />
          )}
          {loading && <p className="text-[14px] text-muted-foreground">The pid isn't known yet: wat is still looking at the port.</p>}
          {x.note && (
            <div className={cn(!silent && "border-t border-dashed border-ink-soft/40 pt-3")}>
              <NoteFacts note={x.note} more={more} />
              {x.note.more && !more && (
                <button type="button" className="mt-2.5 text-[14px] text-muted-foreground underline decoration-ink-soft/60 underline-offset-4" onClick={() => setMore(true)} data-how-more-link="">
                  {x.note.more.length} more parts
                </button>
              )}
            </div>
          )}
          {x.source === "none" && program && (
            <p className="border-t border-dashed border-ink-soft/40 pt-3 text-[14px] leading-snug text-muted-foreground">
              Ask it yourself: <code className="font-mono text-[12.5px] whitespace-nowrap text-foreground">{program} --help</code>
            </p>
          )}
        </InkBox>
      </div>
    </div>
  );
}
