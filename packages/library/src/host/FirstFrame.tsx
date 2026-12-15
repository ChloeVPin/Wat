/**
 * The panel's first frame: what it draws the moment it is asked, before a model has written a
 * word. Only what wat already knows, from the context the model is also sent: a failed command's
 * one telling line in mono with the red pen going round what matters, or the question asked in
 * handwriting. Under it, pencil lines shaped like the screen that is most likely coming (a treemap
 * for the disk, rows for servers), never a claim about the answer. The header duck reads.
 *
 * The screen takes over once its own first words are on show (PanelView's Body).
 */
import { memo, useEffect, useMemo, useState } from "react";
import { draw, InkBox, InkPlaceholder, PenCircle, Sketch, Tick, type Drawable, FINE, LOOSE, STEADY } from "../ink/ink";
import { Duck } from "../ink/art";
import { Page, Skeleton, Title } from "../components/shared";
import type { ErrorLine, FirstFrame, FoundRow, Intent } from "./firstFacts";
import { cn } from "../cn";

/** Pencil for what isn't there yet: the same soft line every placeholder uses. */
const PENCIL = "color-mix(in srgb, var(--ink-soft) 50%, transparent)";

const still = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");

/** The output's line, circled where it says what went wrong. Set like FixCard's evidence, so the two read as one. */
function Circled({ error }: { error: ErrorLine }) {
  const { line, mark } = error;
  const at = mark ? line.toLowerCase().indexOf(mark.toLowerCase()) : -1;
  if (at < 0) return <>{line}</>;
  const end = at + mark.length;
  // the run of non-spaces the mark sits in stays on one line ("EADDRINUSE:" breaks as one)
  let from = at;
  while (from > 0 && !/\s/.test(line[from - 1]!)) from--;
  let to = end;
  while (to < line.length && !/\s/.test(line[to]!)) to++;
  return (
    <>
      {line.slice(0, from)}
      <span className="whitespace-nowrap">
        {line.slice(from, at)}
        <span data-wat-circled="">
          <PenCircle className="mx-[7px] font-semibold text-foreground">{line.slice(at, end)}</PenCircle>
        </span>
        {line.slice(end, to)}
      </span>
      {line.slice(to)}
    </>
  );
}

/** A title still to be written, the way FixCard draws one. */
function TitleLines({ title = "60%", cause = "90%" }: { title?: string; cause?: string }) {
  return (
    <>
      <Title aria-hidden="true">
        <Skeleton w={title} h={22} />
      </Title>
      <Skeleton w={cause} className="mt-2.5" />
    </>
  );
}

/** A treemap's outline: the disk screen's map of folders, before any folder is measured. */
const Treemap = memo(function Treemap() {
  const shapes = useMemo<Drawable[]>(() => {
    const o = { roughness: LOOSE, bowing: 0.8, stroke: PENCIL, strokeWidth: FINE, strokeLineDash: [5, 5] };
    const cells: [number, number, number, number][] = [[2, 2, 206, 164], [214, 2, 176, 92], [214, 100, 96, 66], [316, 100, 74, 38], [316, 144, 74, 22]];
    return cells.map(([x, y, w, h], i) => draw.rect(x, y, w, h, { ...o, seed: 4701 + i }));
  }, []);
  return (
    <svg viewBox="0 0 392 168" className="block w-full animate-pulse overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} animate={!still()} stagger={90} />
    </svg>
  );
});

/** A small round mark standing in for a row's icon or dot. */
const Dot = memo(function Dot({ size = 22, seed }: { size?: number; seed: number }) {
  const shapes = useMemo(() => [draw.circle(size / 2, size / 2, size - 3, { seed, roughness: LOOSE, stroke: PENCIL, strokeWidth: FINE })], [size, seed]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="shrink-0 animate-pulse overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} animate={!still()} />
    </svg>
  );
});

const Button = () => <InkPlaceholder className="h-12 w-full" />;

/** Pencil lines shaped like the screen a question most likely gets. */
function Shape({ intent }: { intent: Intent | "home" | null }) {
  switch (intent) {
    case "disk":
      return (
        <>
          <header className="flex flex-col gap-3">
            <Skeleton w="40%" h={44} />
            <Skeleton w="82%" />
          </header>
          <Treemap />
          <div className="flex flex-col gap-4 py-1">
            <Skeleton w="72%" />
            <Skeleton w="58%" />
          </div>
          <Button />
        </>
      );
    case "ports":
      return (
        <>
          <header className="flex flex-col gap-2.5">
            <Skeleton w="50%" h={22} />
            <Skeleton w="70%" />
          </header>
          <ul className="-mt-1.5 flex flex-col">
            {[52, 40, 46].map((w, i) => (
              <li key={w} className="flex items-center gap-3 py-3">
                <Dot size={26} seed={4721 + i} />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton w={`${w}%`} h={12} />
                  <Skeleton w={`${w + 18}%`} h={7} />
                </span>
                <InkBox dashed stroke={PENCIL} weight={FINE} radius={8} seed={4731 + i} className="h-8 w-16 shrink-0 animate-pulse" />
              </li>
            ))}
          </ul>
        </>
      );
    case "branches":
      return (
        <>
          <header className="flex flex-col gap-2.5 pt-1">
            <Skeleton w="62%" h={22} />
            <Skeleton w="48%" />
          </header>
          <div className="flex flex-col gap-3">
            <Skeleton w="22%" h={14} />
            {[58, 46, 64].map((w) => (
              <div key={w} className="flex items-center gap-3">
                <Skeleton w={18} h={18} />
                <Skeleton w={`${w}%`} h={9} />
              </div>
            ))}
            <InkBox dashed stroke={PENCIL} weight={FINE} radius={12} className="mt-1 h-12 animate-pulse" />
          </div>
        </>
      );
    case "undo":
      return (
        <>
          <header className="flex flex-col gap-2.5 pt-1">
            <Skeleton w="70%" h={22} />
            <Skeleton w="50%" />
          </header>
          <InkBox dashed stroke={PENCIL} weight={FINE} radius={6} className="mx-3 mt-1 mb-3 flex -rotate-1 animate-pulse flex-col gap-3 px-5 py-5">
            <Skeleton w="38%" h={16} />
            <Skeleton w="56%" h={8} />
            <Skeleton w="44%" h={8} />
          </InkBox>
          <Button />
        </>
      );
    case "standup":
      return (
        <>
          <header className="flex flex-col gap-3">
            <Skeleton w="64%" h={30} />
            <Skeleton w="50%" h={18} />
          </header>
          <InkBox dashed stroke={PENCIL} weight={FINE} radius={12} className="flex h-[198px] animate-pulse flex-col gap-[13px] px-5 pt-6">
            {[86, 72, 80, 64, 76].map((w) => (
              <Skeleton key={w} w={`${w}%`} h={9} />
            ))}
          </InkBox>
          <Button />
        </>
      );
    case "media":
      return (
        <>
          <header className="flex flex-col">
            <Skeleton w="58%" h={30} />
          </header>
          <div className="flex flex-col gap-3">
            <InkPlaceholder className="aspect-[400/112] w-full" />
            <Skeleton w="100%" h={16} />
          </div>
          <div className="flex flex-col gap-3.5 py-0.5">
            <Skeleton w="92%" h={24} />
            <Skeleton w="88%" h={24} />
          </div>
          <Button />
        </>
      );
    case "port":
      return (
        <>
          <header className="flex flex-col">
            <TitleLines />
          </header>
          <InkPlaceholder className="h-28 w-full" />
          <Button />
        </>
      );
    case "home":
      return (
        <>
          <header className="flex items-end justify-between gap-3">
            <Skeleton w="42%" h={26} className="mb-2" />
          </header>
          <div className="flex flex-col gap-3">
            {[0, 1, 2, 3].map((i) => (
              <InkBox key={i} dashed stroke={PENCIL} weight={FINE} radius={12} seed={4741 + i} className="flex h-[54px] animate-pulse items-center gap-4 px-4">
                <Dot size={26} seed={4751 + i} />
                <Skeleton w={150} h={20} />
              </InkBox>
            ))}
          </div>
        </>
      );
    default:
      // Nothing plain about it ("clean up"): the shape of any screen.
      return (
        <>
          <div className="flex flex-col gap-4">
            <Skeleton w="62%" h={24} />
            <Skeleton w="88%" h={10} />
          </div>
          <InkPlaceholder className="h-28 w-full" seed={613} />
          <InkPlaceholder className="h-12 w-full" seed={614} />
        </>
      );
  }
}

/**
 * What wat found on this machine while the model thinks: the reads the screen will make, started
 * the moment it was asked, and what it looked at on the disk itself. Each line is the read's own
 * answer (never a guess about the fix); a read still out is its line in pencil, ticked in place
 * when it lands, so nothing moves. A failure's lines are the problem, so they are not ticked green.
 */
function Found({ rows, className }: { rows: FoundRow[]; className?: string }) {
  if (!rows.length) return null;
  return (
    <section className={cn("flex flex-col gap-1.5", className)} aria-label="What wat found on this machine" data-wat-found="">
      <p className="text-label text-muted-foreground">On this machine</p>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-2 text-body leading-snug [overflow-wrap:anywhere]" data-wat-found-row={r.pending ? "pending" : (r.tone ?? "plain")}>
            <span className="flex w-4 shrink-0 justify-center pt-[3px]" aria-hidden="true">
              {r.pending ? <Dot size={12} seed={seedFor(r.key)} /> : <Tick size={16} color={r.tone === "ok" ? undefined : "var(--ink-soft)"} />}
            </span>
            <span className={r.pending ? "text-muted-foreground" : r.tone === "bad" ? "text-foreground" : "text-foreground/90"}>
              {r.parts.map((p, i) => (typeof p === "string" ? p : <code key={i} className="font-mono text-label">{p.code}</code>))}
              {r.pending && <span aria-hidden="true">…</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
const seedFor = (k: string) => [...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 4761) >>> 0;

/** How long the circled line stays once the screen has taken over: its own ring is drawn by then. */
export const KEEP_LINE_MS = 1150;
const AWAY = "animate-[wat-fade-out_180ms_cubic-bezier(0.23,1,0.32,1)_forwards]";

/**
 * The frame itself. `frame` null: the facts haven't arrived yet (a few milliseconds in the
 * desktop app), so there is nothing true to draw: the page stays blank rather than guess.
 *
 * `found`: what wat has read on the machine meanwhile (firstFacts.ts foundRows).
 *
 * `keep`: the screen has taken over and sets out the same line, this many pixels further down.
 * The rest of the frame fades; the circled line moves onto the screen's copy of it and stays
 * until the screen's own ring is drawn, so the line never leaves the page (PanelView's Body).
 */
export function FirstFrameView({ frame, found = [], keep = null }: { frame: FirstFrame | null; found?: FoundRow[]; keep?: number | null }) {
  if (!frame) return <div className="min-h-40" aria-busy="true" />;
  if (frame.kind === "failure") {
    const away = keep !== null ? AWAY : undefined;
    return (
      <Page aria-busy="true" aria-label="Reading the error" data-wat-first="failure">
        <header className="flex flex-col">
          <div className={cn("flex flex-col", away)}>
            <TitleLines />
          </div>
          {frame.error && (
            <pre
              className="pt-4 font-mono text-note leading-[22px] whitespace-pre-wrap text-balance [overflow-wrap:anywhere] text-muted-foreground"
              style={keep !== null ? { transform: `translateY(${keep}px)`, transition: "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)", animation: `wat-fade-out 160ms cubic-bezier(0.23, 1, 0.32, 1) ${KEEP_LINE_MS - 160}ms forwards` } : undefined}
              aria-label="The line wat is reading"
              data-wat-first-line=""
            >
              <Circled error={frame.error} />
            </pre>
          )}
        </header>
        {/* where the screen's picture will be: what wat found meanwhile, else the picture's outline */}
        <div className={cn("flex min-h-28 flex-col", away)}>{found.length ? <Found rows={found} /> : <InkPlaceholder className="h-28 w-full" />}</div>
        <div className={away}>
          <Button />
        </div>
      </Page>
    );
  }
  if (frame.kind === "home") {
    return (
      <Page aria-busy="true" aria-label="Taking a look" data-wat-first="home">
        <Found rows={found} />
        <Shape intent="home" />
      </Page>
    );
  }
  return (
    <Page aria-busy="true" aria-label="Reading the question" data-wat-first={frame.intent ?? "question"}>
      {/* what you asked, in your own words, the way you'd jot it at the top of the page */}
      <p className="-mb-1 text-section leading-snug text-pretty text-muted-foreground [overflow-wrap:anywhere]" data-wat-first-question="">
        <span aria-hidden="true">“</span>
        {frame.question}
        <span aria-hidden="true">”</span>
      </p>
      <Found rows={found} />
      <Shape intent={frame.intent} />
    </Page>
  );
}

/**
 * What the footer says while the first frame is up: elapsed time only, never progress it can't
 * know. Before the model writes: reading, then working it out. Once it writes: writing. Once the
 * program is whole and the screen is filling in from the machine: checking.
 */
export function waitWords(frame: FirstFrame | null, stage: "thinking" | "writing" | "reading", secs: number): string {
  const count = secs >= 2 ? `, ${secs}s` : "";
  if (stage === "writing") return `Writing the screen${count}`;
  if (stage === "reading") return `Checking your machine${count}`;
  if (secs < 1) return frame?.kind === "failure" ? "Reading the error" : frame?.kind === "question" ? "Reading the question" : "Taking a look";
  return `${frame?.kind === "failure" ? "Working out a fix" : "Working it out"}${count}`;
}

/** Whole seconds since `since` (performance.now() time), ticking while `on`; 0 in frozen renders (a count is motion). */
export function useElapsed(since: number, on: boolean): number {
  const [secs, setSecs] = useState(() => (on && since ? Math.floor((performance.now() - since) / 1000) : 0));
  useEffect(() => {
    if (!on) return setSecs(0);
    const start = since || performance.now();
    const tick = () => setSecs(Math.max(0, Math.floor((performance.now() - start) / 1000)));
    tick();
    // on the second, so the count never lags a beat behind
    let t = window.setTimeout(function next() {
      tick();
      t = window.setTimeout(next, 1000 - ((performance.now() - start) % 1000));
    }, 1000 - ((performance.now() - start) % 1000));
    return () => window.clearTimeout(t);
  }, [since, on]);
  return still() ? 0 : secs;
}

/**
 * wat's duck, reading: it holds a page of output (one word on it ringed in red) and looks it
 * over. Drawn to the header Mascot's size and viewBox, so swapping between them doesn't move it.
 */
export function ReadingDuck({ size = 44 }: { size?: number }) {
  const shapes = useMemo(
    () => ({
      eye: [
        draw.circle(23.4, -38, 5.6, { seed: 2, roughness: STEADY, strokeWidth: FINE, stroke: "#22262e", fill: "#22262e", fillStyle: "solid", disableMultiStroke: true }),
        draw.circle(24.4, -37, 1.6, { seed: 2, roughness: 0, stroke: "none", fill: "#fffdf5", fillStyle: "solid" }),
      ],
      page: [
        draw.path("M31 -33L53 -36L56 -10L34 -7Z", { seed: 47, roughness: STEADY, strokeWidth: FINE, fill: "var(--paper)", fillStyle: "solid" }),
        draw.path("M35.5 -28.5L50 -30.5M36.2 -23L51 -25M37 -17.5L46 -18.8", { seed: 48, roughness: STEADY, strokeWidth: FINE, stroke: "var(--ink-soft)", disableMultiStroke: true }),
        draw.ellipse(48, -18.4, 8.5, 5, { seed: 49, roughness: STEADY, strokeWidth: FINE, stroke: "var(--pen)" }),
      ],
    }),
    [],
  );
  return (
    <svg viewBox="-38 -60 88 66" width={size} height={size * (66 / 88)} className="overflow-visible" aria-hidden="true" data-wat-duck="reading">
      <g className="wat-duck" data-state="reading" style={{ transformBox: "fill-box", transformOrigin: "50% 100%", transform: "rotate(5deg) translateX(1px)" }}>
        <Duck mood="none" seed={11} pose="point" />
        <g className="wat-blink">
          <Sketch shapes={shapes.eye} />
        </g>
        {/* the page bobs a little in its wing, the way a page you're reading does */}
        <g style={{ transformBox: "fill-box", transformOrigin: "20% 80%", animation: "wat-float 2.6s ease-in-out infinite" }}>
          <Sketch shapes={shapes.page} />
        </g>
      </g>
    </svg>
  );
}

