/**
 * The field guide: a sketchbook of the commands this person has met through wat.
 *
 *   FieldGuide(g, page?)   g = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})
 *
 * A cover with one card per tool, and one page per tool listing the commands met, what each did
 * the last time, and a blue stamp on the ones typed by hand. It only reads: the host writes the
 * file after a change worked (never a screen, never the model). Each entry opens to the same
 * drawing and facts as "how?", from wat's own notes.
 *
 * Also here: the Home row that opens it (GuideRow) and the line under a fix that just drew on it
 * (AfterFix).
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { GUIDE_PAGES, guideAsk, guideNote, guideNoteFor, MORE_PAGES, nth, onPlatform, pageNotes, pageOf, times, type Guide, type GuideEntry, type GuidePage, type Platform } from "@wat/tools/guide";
import { isPledged, offerShows, practicable } from "@wat/tools/practice";
import type { Drawn, PageId } from "@wat/tools/notes";
import { arr, obj, str } from "../util";
import { BIRO, CHANGE_MS, draw, HL, INK, InkBox, roundRect, Sketch, SOFT, Tick, type Drawable, PEN, FINE, MARKER, LOOSE, STEADY } from "../ink/ink";
import { Duck } from "../ink/art";
import { useKeyboardInUse, useWindowKey } from "../host/keys";
import { MOD } from "../host/KeyLayer";
import { NoteFacts, SegmentDrawing } from "./how";
import { Lede, onToolEvent, Page, ReadFailed, Skeleton, Title, useReadFailure, useSettled } from "./shared";
import { LookUp } from "./shared";
import { Practice, useCanPractise } from "./YourTurn";

const STILL = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");
/** The machine's platform, for which commands a page can hold (Docker starts one way on each). */
export const platform = (): Platform => (MOD === "⌘" ? "mac" : "linux");

/* ---- Small drawings ------------------------------------------------------------------------- */

/** A small pencil arrow at the end of anything that opens another page. It leans in on hover. */
export function Go() {
  const shapes = useMemo(() => [draw.line(1, 7, 15, 7, { seed: 41, roughness: LOOSE, stroke: SOFT, strokeWidth: PEN }), draw.linear([[10, 2.5], [15.5, 7], [10, 11.5]], { seed: 42, roughness: STEADY, stroke: SOFT, strokeWidth: PEN })], []);
  return (
    <svg viewBox="0 0 17 14" width={17} height={14} className="wat-go shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** A key's letter, shown once the keyboard is in use. */
export function Hint({ children }: { children: ReactNode }) {
  return <span className="ml-1.5 inline-block font-mono text-note no-underline opacity-55" aria-hidden="true">{children}</span>;
}

function pageIcon(id: PageId, quiet: boolean): Drawable[] {
  const ink = quiet ? SOFT : INK;
  const o = { roughness: LOOSE, stroke: ink, strokeWidth: PEN };
  const fill = quiet ? "none" : HL;
  switch (id) {
    case "git":
      return [draw.path("M8 6V22M8 14Q8 9 19 9", { ...o, seed: 11 }), draw.circle(8, 5, 6, { ...o, seed: 12, fill: "var(--paper)", fillStyle: "solid" }), draw.circle(8, 23, 6, { ...o, seed: 13, fill: "var(--paper)", fillStyle: "solid" }), draw.circle(21, 9, 6, { ...o, seed: 14, fill, fillStyle: "solid" })];
    case "ports":
      return [draw.rect(3, 8, 22, 15, { ...o, seed: 21 }), draw.line(3, 12.5, 25, 12.5, { ...o, seed: 22, strokeWidth: FINE }), draw.circle(9, 18, 3.4, { ...o, seed: 23, fill, fillStyle: "solid" }), draw.line(14, 18, 21, 18, { ...o, seed: 24 })];
    case "node":
      return [draw.path("M14 3L24 8.5V19.5L14 25L4 19.5V8.5Z", { ...o, seed: 31, fill, fillStyle: "solid" }), draw.path("M14 14V25M14 14L4 8.5M14 14L24 8.5", { ...o, seed: 32, strokeWidth: FINE })];
    case "docker":
      return [draw.rect(4, 14, 6, 6, { ...o, seed: 41 }), draw.rect(11, 14, 6, 6, { ...o, seed: 42, fill, fillStyle: "solid" }), draw.rect(18, 14, 6, 6, { ...o, seed: 43 }), draw.rect(11, 7, 6, 6, { ...o, seed: 44 }), draw.curve([[2, 24], [8, 22.5], [14, 24.5], [20, 22.5], [26, 24]], { ...o, seed: 45, stroke: quiet ? SOFT : BIRO })];
    case "files":
      return [draw.path("M3 8H11L13.5 11H25V23H3Z", { ...o, seed: 51, fill, fillStyle: "solid" }), draw.line(3, 11, 13.5, 11, { ...o, seed: 52, strokeWidth: FINE })];
    case "python":
      return [draw.path("M14 4C8 4 8 6 8 9V12H15V13.5H6C3.5 13.5 3 16 3 18C3 21 4.5 22.5 7 22.5H9V19C9 17 10.5 15.5 12.5 15.5H17C19 15.5 20 14.5 20 12.5V8C20 5.5 17.5 4 14 4Z", { ...o, seed: 81, fill, fillStyle: "solid" }), draw.circle(11.5, 7.5, 2, { ...o, seed: 82, fill: ink, fillStyle: "solid" })];
    case "shell":
      return [draw.rect(3, 6, 22, 16, { ...o, seed: 91 }), draw.linear([[7, 11], [11, 14], [7, 17]], { ...o, seed: 92 }), draw.line(13, 17.5, 20, 17.5, { ...o, seed: 93, stroke: quiet ? SOFT : BIRO })];
    default:
      return [draw.rect(3, 6, 22, 16, { ...o, seed: 61 }), draw.rect(8, 10, 12, 8, { ...o, seed: 62, fill, fillStyle: "solid" }), ...[8, 12.5, 17, 21.5].flatMap((y, k) => [draw.line(4.5, y, 6.5, y, { ...o, seed: 63 + k, strokeWidth: FINE }), draw.line(21.5, y, 23.5, y, { ...o, seed: 70 + k, strokeWidth: FINE })])];
  }
}
function PageIcon({ id, quiet, size = 28 }: { id: PageId; quiet?: boolean; size?: number }) {
  const shapes = useMemo(() => pageIcon(id, !!quiet), [id, quiet]);
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} className="shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** An open sketchbook, in pencil: the Home row's icon. */
export function Book() {
  const shapes = useMemo(
    () => [
      draw.path("M14 8Q9 5 3 6.5V22Q9 20.5 14 23.5Q19 20.5 25 22V6.5Q19 5 14 8Z", { seed: 7, roughness: LOOSE, stroke: SOFT, strokeWidth: PEN, fill: "var(--paper)", fillStyle: "solid" }),
      draw.line(14, 8, 14, 23.5, { seed: 8, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
      draw.line(17, 11.5, 22, 10.5, { seed: 9, roughness: STEADY, stroke: HL, strokeWidth: 3 }),
      draw.line(6, 11, 11, 12, { seed: 10, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
      draw.line(6, 15, 11, 16, { seed: 12, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 28 28" className="size-7 shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

type Mark = "typed" | "ran" | "none";
/** One small mark per command: a blue square for typed by hand, an ink dot for met, a pencil ring for not yet. */
function Marks({ marks, seed = 5 }: { marks: Mark[]; seed?: number }) {
  const shapes = useMemo(
    () =>
      marks.map((m, i) => {
        const x = 6 + i * 13;
        if (m === "typed") return draw.path(roundRect(x - 4.5, 2.5, 9, 9, 2), { seed: seed + i, roughness: STEADY, stroke: BIRO, strokeWidth: PEN, fill: BIRO, fillStyle: "solid" });
        if (m === "ran") return draw.circle(x, 7, 7.5, { seed: seed + i, roughness: STEADY, stroke: INK, strokeWidth: FINE, fill: INK, fillStyle: "solid" });
        return draw.circle(x, 7, 7.5, { seed: seed + i, roughness: STEADY, stroke: SOFT, strokeWidth: FINE });
      }),
    [marks.join(), seed], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <svg viewBox={`0 0 ${marks.length * 13} 14`} width={marks.length * 13} height={14} className="shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/**
 * The rubber stamp on a command typed by hand: blue biro (on wat's pages, whatever the keyboard
 * adds is in it), double outline, tilted.
 */
export function Stamp({ date, ghost, thump, size = 1, seed = 5, className }: { date?: string; ghost?: boolean; thump?: boolean; size?: number; seed?: number; className?: string }) {
  const color = ghost ? SOFT : BIRO;
  const moving = !!thump && !STILL();
  const shapes = useMemo(
    () => [
      draw.path(roundRect(3, 3, 90, 38, 7), { seed, roughness: LOOSE, bowing: 0.8, stroke: color, strokeWidth: ghost ? FINE : MARKER, strokeLineDash: ghost ? [4, 4] : undefined }),
      ...(ghost ? [] : [draw.path(roundRect(7, 7, 82, 30, 4), { seed: seed + 1, roughness: LOOSE, stroke: color, strokeWidth: FINE })]),
    ],
    [seed, color, ghost],
  );
  const svg = (
    <svg
      viewBox="0 0 96 44"
      width={96 * size}
      height={44 * size}
      className={cn("shrink-0 overflow-visible", className)}
      style={{ transform: `rotate(${ghost ? -3 : -6}deg)`, opacity: ghost ? 0.75 : 0.92 }}
      role="img"
      aria-label={ghost ? "Not typed by hand yet" : `Typed by hand${date ? `, ${date}` : ""}`}
      data-wat-stamp={ghost ? "ghost" : thump ? "new" : ""}
    >
      <Sketch shapes={shapes} animate={moving} duration={CHANGE_MS} />
      <text x="48" y={ghost ? 26.5 : date ? 21 : 27} textAnchor="middle" style={{ fontFamily: "var(--font-sans)", fontSize: ghost ? 12.5 : 13.5, fontWeight: ghost ? 600 : 800, letterSpacing: ghost ? 0.2 : 1.1, fill: color }}>
        {ghost ? "your turn?" : "TYPED IT"}
      </text>
      {date && !ghost && (
        <text x="48" y="33" textAnchor="middle" style={{ fontFamily: "var(--font-sans)", fontSize: 10.5, fontWeight: 600, letterSpacing: 0.4, fill: color }}>
          {date}
        </text>
      )}
    </svg>
  );
  // The drop is on a wrapper: wat-drop ends at `transform: none`, which would straighten the tilt.
  return moving ? <span className="inline-flex shrink-0" style={{ animation: "wat-drop 520ms cubic-bezier(0.23,1,0.32,1) both" }}>{svg}</span> : svg;
}

/* ---- The data, as the pages see it ------------------------------------------------------------ */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 2", in the person's own calendar. */
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};

/** What a page holds: its commands met (newest first) and how many are left to meet. */
type Sheet = { page: GuidePage; met: GuideEntry[]; ids: string[]; marks: Mark[]; left: number };
function sheets(entries: GuideEntry[], plat: Platform): Sheet[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const met = (id: PageId) => entries.filter((e) => guideNote(e.id)?.page === id && e.runs + e.typed > 0);
  const one = (page: GuidePage): Sheet => {
    const mine = met(page.id).sort((a, b) => (b.lastAt > a.lastAt ? 1 : b.lastAt < a.lastAt ? -1 : 0));
    // Every command a wat button can run here, and anything else met on it (typed by hand, later),
    // in the notes' order. A command for one platform only counts when it is this one's, or met:
    // a Docker started the Mac way means this is a Mac, whatever the browser says (the web demo).
    const metIds = new Set(mine.map((e) => e.id));
    const both = [...new Set([...pageNotes(page.id, "mac"), ...pageNotes(page.id, "linux"), ...mine.map((e) => e.id)])];
    const siblingMet = (id: string) => both.some((o) => o !== id && metIds.has(o) && !onPlatform(o, "mac") !== !onPlatform(id, "mac") && o.replace(/-(?:mac|linux)$/, "") === id.replace(/-(?:mac|linux)$/, ""));
    const ids = both.filter((id) => metIds.has(id) || (onPlatform(id, plat) && !siblingMet(id)));
    const marks = ids.map((id): Mark => (byId.get(id)?.typed ? "typed" : mine.some((e) => e.id === id) ? "ran" : "none"));
    return { page, met: mine, ids, marks, left: ids.length - mine.length };
  };
  // The six always; the others once something on them is met.
  return [...GUIDE_PAGES.map(one), ...MORE_PAGES.map(one).filter((s) => s.met.length > 0)];
}

/* ---- One entry ---------------------------------------------------------------------------------- */

/** A note's slots as words: the command as the page shows it ("kill <pid>"). */
const SLOT: Record<string, string> = { pm: "pnpm", verb: "add", pkg: "<package>", sha: "<commit>", input: "<clip>", output: "<clip>.gif", filter: "<size>", unit: "docker-desktop" };
function drawnOf(id: string): Drawn | null {
  const n = guideNote(id);
  if (!n?.parts?.length) return null;
  return { parts: n.parts.map((p) => ({ ...p, text: p.text.replace(/\{(\w+)\}/g, (_, k: string) => SLOT[k] ?? `<${k}>`) })), note: n };
}

/**
 * The pledges as this page shows them: read from the guide, changed here by a click on a ghost
 * stamp (same as `t` under a fix). null: the host has no Your turn (no ghost stamps at all).
 */
const Pledges = createContext<{ has: (id: string) => boolean; flip: (id: string) => void } | null>(null);

/** Right edge of a command not typed yet: a ghost stamp that pledges, or "yours next time" once pledged. Nothing when it isn't practised. */
function Ghost({ id }: { id: string }) {
  const p = useContext(Pledges);
  if (!p || !practicable(id)) return null;
  const on = p.has(id);
  return (
    <button
      type="button"
      className={cn("mt-0.5 shrink-0", on && "pt-2 text-label font-semibold text-biro underline decoration-biro/40 underline-offset-4")}
      onClick={() => p.flip(id)}
      aria-pressed={on}
      aria-label={on ? "Yours next time: wat waits for you to type it. Take it back" : "Your turn? Type it yourself next time"}
      data-wat-ghost={on ? "on" : ""}
    >
      {on ? "yours next time" : <Stamp ghost size={0.9} seed={id.length} />}
    </button>
  );
}

function Entry({ e, startOpen }: { e: GuideEntry; startOpen?: boolean }) {
  const n = guideNote(e.id)!;
  const [open, setOpen] = useState(!!startOpen);
  const drawn = useMemo(() => drawnOf(e.id), [e.id]);
  const who = [e.runs > 0 ? `wat ran it ${times(e.runs)}` : "", e.typed > 0 ? `you typed it ${times(e.typed)}` : ""].filter(Boolean).join(", ");
  const panel = `guide-entry-${e.id}`;
  return (
    <li className="flex flex-col border-b border-dashed border-ink-soft/40 py-3.5 first:pt-1 last:border-b-0" data-wat-row="" data-entry={e.id}>
      <div className="flex items-start justify-between gap-3">
        <button type="button" className="group flex min-w-0 flex-1 flex-col gap-1 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={open ? panel : undefined} data-wat-act="">
          <code className="font-mono text-label leading-5 font-semibold [overflow-wrap:anywhere]">{n.canon}</code>
          {e.lastDid && <span className="text-body leading-snug text-pretty">{e.lastDid}</span>}
          <span className="text-label leading-snug text-muted-foreground">{[e.lastIn, day(e.lastAt), who].filter(Boolean).join(" · ")}</span>
        </button>
        {e.typed > 0 ? <Stamp date={day(e.typedAt ?? e.lastAt).toUpperCase()} size={0.9} seed={e.id.length} className="mt-0.5" /> : <Ghost id={e.id} />}
      </div>
      {open && (
        <div className="wat-unfold" id={panel}>
          <div>
            <InkBox radius={12} weight={FINE} stroke={SOFT} animate={!STILL()} className="mt-3 flex flex-col gap-4 px-4 pt-4 pb-3.5">
              {drawn ? <SegmentDrawing seg={drawn} /> : <p className="text-label leading-snug text-muted-foreground">No shell command: wat asks the system to do it.</p>}
              <div className="border-t border-dashed border-ink-soft/40 pt-3">
                <NoteFacts note={n} />
              </div>
            </InkBox>
          </div>
        </div>
      )}
    </li>
  );
}

/* ---- The cover and a page ---------------------------------------------------------------------- */

const link = "text-label text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground";

function Cover({ all, onOpen }: { all: Sheet[]; onOpen: (p: PageId) => void }) {
  const met = all.reduce((s, x) => s + x.met.length, 0);
  const typed = all.reduce((s, x) => s + x.met.filter((e) => e.typed > 0).length, 0);
  const empty = met === 0;
  const six = all.slice(0, GUIDE_PAGES.length);
  const more = all.slice(GUIDE_PAGES.length);
  return (
    <Page data-tone="info" data-wat-guide="cover">
      <header className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <Title>Field guide</Title>
          <Lede>{empty ? "Empty so far. Each fix you run draws a line on a page." : `${met} ${met === 1 ? "command" : "commands"} met.${typed > 0 ? ` ${typed} typed by hand.` : ""}`}</Lede>
        </div>
        <svg viewBox="-40 -58 104 64" className="h-14 w-[88px] shrink-0" aria-hidden="true">
          <Duck mood={empty ? "plain" : "happy"} pose="pencil" seed={11} />
        </svg>
      </header>
      <ul className="grid grid-cols-2 gap-3">
        {six.map((s) => {
          const quiet = s.met.length === 0;
          return (
            <li key={s.page.id}>
              <InkBox
                as="button"
                type="button"
                radius={12}
                weight={quiet ? FINE : PEN}
                stroke={quiet ? SOFT : undefined}
                dashed={quiet}
                className={cn("group flex h-[112px] w-full flex-col-reverse justify-between px-3.5 pt-3 pb-3 text-left transition-transform duration-100 active:translate-y-px", quiet && "text-muted-foreground")}
                onClick={() => onOpen(s.page.id)}
                data-wat-act=""
                data-wat-page={s.page.id}
                aria-label={quiet ? `${s.page.name}: not met yet` : `${s.page.name}: ${s.met.length} of ${s.ids.length} commands met`}
              >
                {/* (the name first, as it is read and said; drawn at the bottom) */}
                <span className="flex flex-col gap-1.5">
                  <span className="text-body leading-none font-bold">{s.page.name}</span>
                  <Marks marks={s.marks} />
                </span>{" "}
                <span className="flex items-center justify-between">
                  <PageIcon id={s.page.id} quiet={quiet} />
                  <span className="flex items-center gap-2 text-label leading-none whitespace-nowrap">
                    {quiet ? "not met yet" : `${s.met.length} of ${s.ids.length}`}
                    <Go />
                  </span>
                </span>
              </InkBox>
            </li>
          );
        })}
      </ul>
      {more.length > 0 && (
        <ul className="flex flex-col gap-3">
          {more.map((s) => (
            <li key={s.page.id}>
              <InkBox as="button" type="button" radius={12} weight={PEN} className="group flex h-[54px] w-full items-center gap-3 px-3.5 text-left transition-transform duration-100 active:translate-y-px" onClick={() => onOpen(s.page.id)} data-wat-act="" data-wat-page={s.page.id} aria-label={`${s.page.name}: ${s.met.length} met`}>
                <PageIcon id={s.page.id} />
                <span className="text-body leading-none font-bold">{s.page.name}</span>{" "}
                <Marks marks={s.marks} />
                <span className="flex-1" />
                <span className="flex items-center gap-2 text-label whitespace-nowrap">
                  {s.met.length} met
                  <Go />
                </span>
              </InkBox>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label leading-snug text-muted-foreground">
        <span className="flex items-center gap-1.5"><Marks marks={["typed"]} />typed by hand</span>
        <span className="flex items-center gap-1.5"><Marks marks={["ran"]} />wat ran it</span>
        <span className="flex items-center gap-1.5"><Marks marks={["none"]} />not met yet</span>
      </p>
    </Page>
  );
}

function GuidePageView({ s, at, of, open, onBack, onFlip }: { s: Sheet; at: number; of: number; open?: string; onBack: () => void; onFlip: (d: 1 | -1) => void }) {
  const keys = useKeyboardInUse();
  const whole = s.met.length > 0 && s.left === 0 && s.met.every((e) => e.typed > 0);
  return (
    <Page data-tone="info" data-wat-guide={s.page.id}>
      <nav className="-mb-2 flex items-center justify-between text-label text-muted-foreground" aria-label="Field guide pages">
        <button type="button" className={link} onClick={onBack} aria-keyshortcuts="Escape" data-wat-guide-back="">
          ← field guide{keys && <Hint>esc</Hint>}
        </button>
        <span className="flex items-center gap-3">
          <button type="button" className={link} onClick={() => onFlip(-1)} aria-label="Previous page" aria-keyshortcuts="ArrowLeft">←</button>
          <span>page {at + 1} of {of}</span>
          <button type="button" className={link} onClick={() => onFlip(1)} aria-label="Next page" aria-keyshortcuts="ArrowRight">→</button>
        </span>
      </nav>
      <header className="flex items-center gap-3.5">
        <PageIcon id={s.page.id} size={40} quiet={s.met.length === 0} />
        <div className="flex min-w-0 flex-col gap-1">
          <Title>{s.page.name}</Title>
          <Lede>{s.page.about}</Lede>
        </div>
      </header>
      {whole && (
        <p className="flex items-center gap-3 text-body font-semibold text-biro" role="status">
          <Marks marks={["typed"]} />
          Every command on this page, typed by hand.
        </p>
      )}
      {s.met.length > 0 ? (
        <ul className="flex flex-col">
          {s.met.map((e) => <Entry key={e.id} e={e} startOpen={open === e.id} />)}
        </ul>
      ) : (
        <InkBox dashed radius={12} weight={FINE} stroke={SOFT} className="px-4 py-5 text-body leading-snug text-muted-foreground">
          Nothing on this page yet. It fills in the first time a fix uses {s.page.id === "ports" ? "ports or processes" : s.page.name}.
        </InkBox>
      )}
      {s.left > 0 && s.met.length > 0 && (
        <div className="flex items-center gap-3 text-label text-muted-foreground">
          <span className="flex gap-1.5" aria-hidden="true">
            {Array.from({ length: Math.min(s.left, 6) }, (_, i) => <InkBox key={i} as="span" dashed radius={5} weight={FINE} stroke={SOFT} seed={200 + i} animate={false} className="block h-5 w-8" />)}
          </span>
          {s.left} more to meet on this page
        </div>
      )}
    </Page>
  );
}

/* ---- The screen ------------------------------------------------------------------------------- */

/** The gallery's: an entry drawn already open, for its still frame. */
let shownOpen = "";
export const showEntryOpen = (id: string) => void (shownOpen = id);

export const FieldGuide = defineComponent({
  name: "FieldGuide",
  description:
    'The sketchbook of commands this person has met through wat: a cover with one card per tool, and a page per tool with what each command did last. Pass the field_guide Query. `page` opens one page straight away ("what have I learned about git" → "git"): git, ports, node, docker, files or ffmpeg. It only reads: never add buttons.',
  props: z.object({
    guide: z.any().optional().describe('Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})'),
    page: z.string().optional().describe("git, ports, node, docker, files or ffmpeg"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const settled = useSettled("field_guide");
    const failure = useReadFailure("field_guide");
    const entries = arr<GuideEntry>(obj(props.guide).entries).filter((e) => e && typeof e.id === "string" && !!guideNote(e.id) && typeof e.runs === "number");
    const plat = platform();
    const all = useMemo(() => sheets(entries, plat), [JSON.stringify(entries), plat]); // eslint-disable-line react-hooks/exhaustive-deps
    const asked = str(props.page);
    const [page, setPage] = useState<string>(pageOf(asked) ? asked : "");
    useEffect(() => {
      if (asked && pageOf(asked)) setPage(asked);
    }, [asked]);
    const at = all.findIndex((s) => s.page.id === page);
    // Pledges: as the guide gave them, then as clicked here (the host writes them).
    const host = useContext(Practice);
    const given = arr<string>(obj(props.guide).pledges).filter((x) => typeof x === "string");
    const [mine, setMine] = useState<Record<string, boolean>>({});
    const pledges = useMemo(
      () =>
        host
          ? {
              has: (id: string) => mine[id] ?? given.includes(id),
              flip: (id: string) => {
                const on = !(mine[id] ?? given.includes(id));
                setMine((m) => ({ ...m, [id]: on }));
                void host.pledge(id, on).catch(() => setMine((m) => ({ ...m, [id]: !on })));
              },
            }
          : null,
      [host, mine, given.join()], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const flip = (d: 1 | -1) => setPage(all[(Math.max(at, 0) + d + all.length) % all.length]!.page.id);
    const root = useRef<HTMLDivElement>(null);
    // Esc on a page goes back to the cover (on the cover it is the panel's, as on any screen); the
    // arrows turn pages. Only for the screen on show.
    // (one listener while a page is open: see useWindowKey)
    useWindowKey(
      (e) => {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
        const here = root.current?.closest("[data-current]") ?? (root.current && !document.querySelector("[data-current]") ? root.current : null);
        if (!here) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        if (e.key === "Escape") {
          e.preventDefault();
          setPage("");
        } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          flip(e.key === "ArrowRight" ? 1 : -1);
        }
      },
      { capture: true, on: !!page },
    );
    // A page turned: focus goes to its first control, so the keys carry on from there.
    const turned = useRef(false);
    useLayoutEffect(() => {
      if (!turned.current) return void (turned.current = true);
      root.current?.querySelector<HTMLElement>(page ? "[data-wat-guide-back]" : `[data-wat-page]`)?.focus({ preventScroll: true });
    }, [page]);

    let body: ReactNode;
    if (failure && !entries.length)
      body = (
        <div className="flex flex-col gap-4">
          <ReadFailed title="Couldn't open the field guide" failure={failure} />
          <p className="text-body leading-snug text-muted-foreground">Only wat's own notes are affected. Your tools and projects are as they were.</p>
        </div>
      );
    else if (streaming || !settled)
      body = (
        <Page data-wat-guide="loading" aria-busy="true">
          <Title>Field guide</Title>
          <Skeleton w="70%" />
          <div className="grid grid-cols-2 gap-3">{Array.from({ length: 6 }, (_, i) => <InkBox key={i} as="span" dashed radius={12} weight={FINE} stroke={SOFT} seed={300 + i} className="block h-[112px]" />)}</div>
        </Page>
      );
    else if (at >= 0) body = <GuidePageView s={all[at]!} at={at} of={all.length} open={shownOpen} onBack={() => setPage("")} onFlip={flip} />;
    else body = <Cover all={all} onOpen={setPage} />;
    return (
      <Pledges.Provider value={pledges}>
        <div ref={root}>{body}</div>
      </Pledges.Provider>
    );
  },
});

/* ---- Home's row ------------------------------------------------------------------------------- */

/** The quiet sixth row on Home: there from day one, opening the guide. `guide`: the field_guide answer (undefined: not asked). */
export function GuideRow({ guide }: { guide: unknown }) {
  const trigger = useTriggerAction();
  const keys = useKeyboardInUse();
  const n = arr<GuideEntry>(obj(guide).entries).filter((e) => e && typeof e.id === "string" && !!guideNote(e.id) && e.runs + (e.typed ?? 0) > 0).length;
  return (
    <InkBox
      as="button"
      type="button"
      radius={12}
      weight={FINE}
      stroke={SOFT}
      className="group flex h-[46px] w-full items-center gap-4 px-4 text-left text-muted-foreground transition-transform duration-100 active:translate-y-px"
      onClick={() => trigger(guideAsk())}
      aria-keyshortcuts="g"
      data-wat-act=""
      data-wat-guide-row=""
    >
      <Book />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="text-body font-semibold text-foreground">Field guide</span>
        {guide !== undefined && <span className="truncate text-label">{n === 0 ? "empty so far" : `${n} ${n === 1 ? "command" : "commands"} met`}</span>}
      </span>
      {keys && <Hint>g</Hint>}
      <Go />
    </InkBox>
  );
}

/* ---- Under a fix that worked ------------------------------------------------------------------- */

/**
 * The note a fix just ran, heard from the tool events of its run: the first noted command of the
 * newest press. Null until a change that meets a note has worked.
 */
export function useMetByFix(): string | null {
  const [id, setId] = useState<string | null>(null);
  const chain = useRef<string | undefined>(undefined);
  useEffect(
    () =>
      onToolEvent((e) => {
        if (!e.ok || e.note) return;
        const met = guideNoteFor(e.tool, e.args ?? {}, platform());
        if (!met) return;
        // (a press's first noted command; the next press starts again)
        if (e.chain && e.chain === chain.current) return;
        chain.current = e.chain;
        setId(met);
      }),
    [],
  );
  return id;
}

/**
 * "New in your field guide: git pull --rebase →" under a fix that just ran it ("Third time wat ran
 * kill <pid> →" for one met before). The count is read from the guide itself, which the host wrote
 * before the fix reported back; with no guide to read (a host without one) there is no line.
 */
export function AfterFix({ id, typed }: { id: string; typed?: string }) {
  const lookUp = useContext(LookUp);
  const trigger = useTriggerAction();
  const keys = useKeyboardInUse();
  const host = useContext(Practice);
  const can = useCanPractise();
  const [g, setG] = useState<Guide | null>(null);
  // The person's answer to the offer on this screen (null: none yet).
  const [answer, setAnswer] = useState<boolean | null>(null);
  useEffect(() => {
    if (typed) return;
    let alive = true;
    setG(null);
    lookUp?.("field_guide", {})
      .then((r) => {
        const o = obj(r);
        if (alive) setG({ v: 1, since: str(o.since), entries: arr<GuideEntry>(o.entries).filter((x) => !!x && typeof x.id === "string"), pledges: arr<string>(o.pledges).filter((x) => typeof x === "string"), passed: (o.passed && typeof o.passed === "object" ? o.passed : {}) as Record<string, number> });
      })
      .catch(() => {});
    return () => void (alive = false);
  }, [id, lookUp, typed]);
  const n = guideNote(id);
  const runs = g?.entries.find((x) => x.id === id)?.runs ?? 0;
  const offer = !typed && !!host && !!can && !!g && runs > 0 && offerShows(g, id);
  const pledged = answer ?? (!!g && isPledged(g, id));

  // Ignoring the offer is the answer: each screen it showed on and went without `t` counts once,
  // and after three it stops showing. The count goes in when the screen goes (or the panel hides);
  // the timer lets a dev-mode double mount take its first unmount back.
  const answered = useRef(false);
  answered.current = answer !== null;
  const later = useRef(0);
  useEffect(() => {
    if (!offer || !host) return;
    window.clearTimeout(later.current);
    let sent = false;
    const pass = () => {
      if (sent || answered.current) return;
      sent = true;
      void host.pass(id).catch(() => {});
    };
    const hidden = () => document.visibilityState === "hidden" && pass();
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      later.current = window.setTimeout(pass, 0);
    };
  }, [offer, host, id]);

  const pledge = () => {
    const on = !pledged;
    setAnswer(on);
    void host?.pledge(id, on).catch(() => setAnswer(!on));
  };

  if (!n) return null;
  const toPage = (
    <span className="inline-flex translate-y-[2px] items-center">
      <Go />
      {keys && <Hint>g</Hint>}
    </span>
  );
  if (typed)
    return (
      <div className="wat-unfold" data-wat-afterfix="typed">
        <div>
          <aside className="flex items-center gap-4 border-t border-dashed border-ink-soft/40 pt-4" aria-label="Field guide">
            <Stamp date={day(new Date().toISOString()).toUpperCase()} thump seed={id.length} />
            <p className="min-w-0 text-body leading-snug">
              <code className="font-mono text-label font-semibold">{n.canon}</code>, by hand.
              <button type="button" className="group mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-left text-muted-foreground hover:text-foreground" onClick={() => trigger(guideAsk(n.page))} aria-keyshortcuts="g" data-wat-guide-page={n.page}>
                <span className="underline decoration-ink-soft/60 underline-offset-4">Stamped on your {pageOf(n.page)?.name ?? n.page} page</span>
                {toPage}
              </button>
            </p>
          </aside>
        </div>
      </div>
    );
  if (runs < 1) return null;
  return (
    <div className="wat-unfold" data-wat-afterfix="">
      <div>
        <aside className="flex flex-col gap-1.5 border-t border-dashed border-ink-soft/40 pt-3 text-body leading-snug text-muted-foreground" aria-label="Field guide">
          <p>
            <button type="button" className="group inline-flex flex-wrap items-baseline gap-x-1.5 text-left hover:text-foreground" onClick={() => trigger(guideAsk(n.page))} aria-keyshortcuts="g" data-wat-guide-page={n.page}>
              {runs === 1 ? "New in your field guide:" : `${nth(runs)} time wat ran`}
              <code className="font-mono text-label text-foreground">{n.canon}</code>
              {toPage}
            </button>
          </p>
          {offer &&
            (pledged ? (
              <p role="status" data-wat-pledged="">
                {/* That is the whole line; `t` (or a click on it) takes the pledge back. */}
                <button type="button" className="flex items-center gap-2 text-left text-foreground" onClick={pledge} aria-pressed="true" aria-keyshortcuts="t" data-wat-pledge="on">
                  <Tick size={15} />
                  Next time this comes up, wat waits for you to type it.
                </button>
              </p>
            ) : (
              <p data-wat-offer="">
                Next time,{" "}
                <button type="button" className="text-foreground underline decoration-ink-soft/60 underline-offset-4" onClick={pledge} aria-keyshortcuts="t" data-wat-pledge="">
                  type it yourself
                </button>
                {keys && <Hint>t</Hint>}?
              </p>
            ))}
        </aside>
      </div>
    </div>
  );
}
