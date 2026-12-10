import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { cn } from "cn";
import { arr, mutation, num, obj, plural, str, strs } from "../util";
import { squarify } from "../treemap";
import { draw, InkCheck, InkPlaceholder, seedOf, Sketch, Underline, INK, SOFT } from "../ink/ink";
import { SweptScene, TrashCan } from "../ink/art";
import { Check, Lede, MachineOS, Page, ReadFailed, Row, RunButton, Skeleton, Title, trashDir, useExiting, useReadFailure, useSettled } from "./shared";

/** The panel's undo key, as this keyboard has it. */
const UNDO_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

type Item = { path: string; kind: string; project: string; bytes: number; staleDays: number };
type Rect = { item: Item; x: number; y: number; w: number; h: number };

const KIND_LABEL: Record<string, string> = {
  node_modules: "node_modules", next: ".next", dist: "dist", build: "build", target: "target", venv: ".venv",
  "derived-data": "DerivedData", docker: "Docker", "brew-cache": "Homebrew cache", "pnpm-store": "pnpm store", other: "cache",
};
const OLD = 90;
const VISIBLE = 5;
const MAP_W = 392;
const MAP_H = 168;

function readItems(v: unknown): Item[] {
  return arr(obj(v).items)
    .map((i) => {
      const o = obj(i);
      return { path: str(o.path), kind: str(o.kind, "other"), project: str(o.project), bytes: num(o.bytes), staleDays: num(o.staleDays) };
    })
    .filter((i) => i.path && i.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
}

/** When the folder was last used, as short as it can be said. */
const age = (d: number) => (d < 1 ? "today" : d < 60 ? `${Math.round(d)} d` : d < 365 ? `${Math.round(d / 30)} mo` : `${(d / 365).toFixed(1).replace(/\.0$/, "")} yr`);
const nameOf = (i: Item) => i.project || KIND_LABEL[i.kind] || i.kind;
/** The folder itself (node_modules, .next), when the name alone doesn't say it. */
const kindOf = (i: Item) => {
  const k = KIND_LABEL[i.kind] ?? i.kind;
  return i.project && k !== i.project ? k : "";
};

/* ---- The big number ----
 * It rolls when the selection changes, in the unit of where it is going (41.2 GB -> 6.4 GB stays
 * in GB the whole way) so the unit never flickers through MB on the way down. */
const UNITS = ["B", "KB", "MB", "GB", "TB"];
function bigBytes(shown: number, target: number, unitOf: number): [string, string] {
  const unit = formatBytes(target > 0 ? target : unitOf).split(" ")[1] ?? "GB";
  const i = Math.max(0, UNITS.indexOf(unit));
  const v = Math.max(0, shown) / 1000 ** i;
  if (target <= 0 && v < 0.05) return ["0", unit];
  return [i === 0 || v >= 100 ? String(Math.round(v)) : v.toFixed(1), unit];
}
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
/** Rolls towards `target`, starting from the first frame (so it never overshoots backwards). Mounted with its first value: no roll then. */
function useRoll(target: number, ms = 280): number {
  const [shown, setShown] = useState(target);
  const at = useRef(target);
  useEffect(() => {
    const from = at.current;
    if (from === target || reducedMotion()) {
      at.current = target;
      setShown(target);
      return;
    }
    let raf = 0;
    let start = -1;
    const tick = (now: number) => {
      if (start < 0) start = now;
      const t = Math.min(1, (now - start) / ms);
      at.current = from + (target - from) * (1 - (1 - t) ** 3);
      setShown(at.current);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}
function Big({ bytes, unitOf }: { bytes: number; unitOf: number }) {
  const [n, unit] = bigBytes(useRoll(bytes), bytes, unitOf);
  return (
    <>
      <Underline className="text-6xl leading-none font-extrabold tracking-tight tabular-nums">{n}</Underline>
      <span className="text-2xl font-bold">{unit}</span>
    </>
  );
}

/* ---- Tile labels ----
 * Measured in the real font, wrapped at word, hyphen and camelCase breaks ("Derived/Data",
 * "pnpm/store"), and left off a tile they don't fit whole rather than cut to "DerivedD…". */
const NAME_FONT = '700 12px "Shantell Sans Variable"';
const SIZE_FONT = '400 11px "Shantell Sans Variable"';
let ctx2d: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
function textWidth(text: string, font: string): number {
  const key = font + "\u0000" + text;
  const hit = widths.get(key);
  if (hit !== undefined) return hit;
  if (ctx2d === undefined) ctx2d = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  let w = text.length * (font === NAME_FONT ? 7.4 : 6.2);
  if (ctx2d) {
    ctx2d.font = font;
    w = ctx2d.measureText(text).width;
  }
  // Only keep what was measured in the loaded face; before that it is the fallback font's width.
  if (typeof document !== "undefined" && document.fonts?.status === "loaded") widths.set(key, w);
  return w;
}
function wrapName(name: string, max: number, lines: number): string[] | null {
  const parts = name.replace(/([a-z])(?=[A-Z])/g, "$1\u0001").split(/(?<=[\s\-_./\u0001])/).map((p) => p.replace("\u0001", ""));
  const out: string[] = [];
  let line = "";
  for (const p of parts) {
    const next = line + p;
    if (!line || textWidth(next.trimEnd(), NAME_FONT) <= max) line = next;
    else {
      out.push(line.trimEnd());
      line = p;
    }
  }
  if (line) out.push(line.trimEnd());
  // Doesn't fit whole: no label (the tile's tooltip and the list below still name it).
  return out.length > lines || out.some((l) => textWidth(l, NAME_FONT) > max) ? null : out;
}
type Label = { x: number; size: string; sizeY: number; lines: { text: string; y: number }[] };
function labelFor({ item, x, y, w, h }: Rect): Label | null {
  const max = w - 14;
  const size = formatBytes(item.bytes);
  if (max < 26 || h < 34 || textWidth(size, SIZE_FONT) > max) return null;
  const room = Math.floor((h - 8 - 14 - 6) / 14);
  if (room < 1) return null;
  const lines = wrapName(nameOf(item), max, Math.min(room, 3));
  if (!lines) return null;
  const sizeY = y + h - 9;
  return { x: x + 8, size, sizeY, lines: lines.map((text, i) => ({ text, y: sizeY - 15 - (lines.length - 1 - i) * 14 })) };
}
const HALO = { paintOrder: "stroke", stroke: "var(--paper)", strokeWidth: 3, strokeLinejoin: "round" } as const;

/* ---- The map, inked ----
 * Each tile is drawn like the rest of wat's highlighter: a pale wash with yellow hatching
 * scribbled over it (the Free button's look, softened at night by --hl-hatch). Picking a tile
 * scribbles its hatching in; unpicking lifts it. */
function tileShapes({ item, x, y, w, h }: Rect, on: boolean, hot = false) {
  const seed = seedOf(item.path);
  const big = w * h > 900;
  const iw = Math.max(1, w - 4);
  const ih = Math.max(1, h - 4);
  const edge = draw.rect(x + 2, y + 2, iw, ih, {
    seed, roughness: big ? 0.9 : 0.5, bowing: big ? 1 : 0.6,
    strokeWidth: (big ? 1.4 : 1) + (hot ? 0.7 : 0), stroke: on || hot ? INK : SOFT,
  });
  const wash = draw.rect(x + 2.5, y + 2.5, Math.max(1, w - 5), Math.max(1, h - 5), { seed, roughness: 0, stroke: "none", fill: "var(--hl-wash)", fillStyle: "solid" });
  const roomy = w > 12 && h > 12;
  const hatch = roomy
    ? draw.rect(x + 4.5, y + 4.5, w - 9, h - 9, {
        seed, roughness: 0.35, stroke: "none", fill: "var(--hl-hatch)", fillStyle: "hachure",
        hachureGap: big ? 5 : 3.6, fillWeight: big ? 2.4 : 1.7, hachureAngle: -52 + (seed % 5) * 4,
      })
    : draw.rect(x + 3.5, y + 3.5, Math.max(1, w - 7), Math.max(1, h - 7), { seed, roughness: 0, stroke: "none", fill: "var(--hl-hatch)", fillStyle: "solid" });
  return { edge, wash, hatch };
}

const Tile = memo(function Tile({ r, on, hot, delay }: { r: Rect; on: boolean; hot: boolean; delay: number }) {
  const { edge, wash, hatch } = useMemo(() => tileShapes(r, on, hot), [r, on, hot]);
  // Bumped each time the tile is picked after it first appeared, to scribble its hatching in again.
  // (Counted while rendering, not in an effect: "Everything" would otherwise render 70 tiles twice.)
  const inks = useRef(0);
  const was = useRef(on);
  if (was.current !== on) {
    if (on) inks.current++;
    was.current = on;
  }
  const inked = inks.current;
  const first = inked === 0;
  return (
    <g>
      <g className="wat-tile-fill" style={{ opacity: on ? 1 : hot ? 0.55 : 0 }}>
        <Sketch shapes={[wash]} animate={first && on} delay={delay + 60} duration={200} />
        {/* only the picked tile draws its hatching; a hover just shows the wash */}
        <g style={{ opacity: on ? 1 : 0 }}>
          <Sketch key={inked} shapes={[hatch]} animate={on} delay={first ? delay + 90 : 0} duration={first ? 260 : 200} />
        </g>
      </g>
      <Sketch className="wat-tile-edge" shapes={[edge]} animate delay={delay} duration={220} />
    </g>
  );
});

function Tiles({ rects, selected, hot }: { rects: Rect[]; selected: Set<string>; hot: string | null }) {
  // Biggest first, the whole map inked in well under half a second.
  const stagger = Math.max(3, Math.min(40, 320 / Math.max(1, rects.length)));
  // A new set of folders is a new map: draw it again rather than snapping tiles to new places.
  const set = rects.map((r) => r.item.path).join("|");
  return (
    <g key={set}>
      {rects.map((r, i) => (
        <Tile key={r.item.path} r={r} on={selected.has(r.item.path)} hot={hot === r.item.path} delay={Math.round(i * stagger)} />
      ))}
    </g>
  );
}

const Labels = memo(function Labels({ rects, fonts }: { rects: Rect[]; fonts: boolean }) {
  const labels = useMemo(() => rects.map((r) => [r.item.path, labelFor(r)] as const), [rects, fonts]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <g style={{ fontFamily: "var(--font-sans)", fill: INK }} className="wat-tile-labels">
      {labels.map(([path, l]) =>
        l ? (
          <g key={path}>
            {l.lines.map((ln) => (
              <text key={ln.y} x={l.x} y={ln.y} style={{ fontSize: 12, fontWeight: 700, ...HALO }}>{ln.text}</text>
            ))}
            <text x={l.x} y={l.sizeY} style={{ fontSize: 11, ...HALO }}>{l.size}</text>
          </g>
        ) : null,
      )}
    </g>
  );
});

/** The tiles that were just moved to the Trash, flying into the can. */
function Flight({ rects, tx, ty }: { rects: Rect[]; tx: number; ty: number }) {
  const shapes = useMemo(() => rects.map((r) => { const s = tileShapes(r, true); return [s.wash, s.hatch, s.edge]; }), [rects]);
  return (
    <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible" aria-hidden="true">
      {rects.map((r, i) => (
        <g key={r.item.path} className="wat-fly" style={{ "--dx": `${tx - (r.x + r.w / 2)}px`, "--dy": `${ty - (r.y + r.h / 2)}px`, animationDelay: `${Math.min(i, 24) * 16}ms` } as React.CSSProperties}>
          <Sketch shapes={shapes[i]} />
        </g>
      ))}
    </svg>
  );
}

/** The Free button's dock, asking: styles.css unsticks it (it names what it moves, and would cover
 *  the list), so bring it into view where it now sits, under the list. */
function followConfirm(d: HTMLDivElement | null) {
  if (!d) return;
  const mo = new MutationObserver(() => {
    if (!d.querySelector('[data-phase="confirm"]')) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    d.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  });
  mo.observe(d, { attributes: true, attributeFilter: ["data-phase"], subtree: true });
  return () => mo.disconnect();
}

/** Up to this many folders, the confirm step lists every path it is about to move. */
const NAME_ALL = 8;
/** "DerivedData, wasm-audio target and 61 more": what the confirm step is about to move, biggest first. */
function naming(picked: Item[]): string {
  const label = (i: Item) => [nameOf(i), kindOf(i)].filter(Boolean).join(" ");
  if (picked.length <= 3) return picked.map(label).join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${picked.slice(0, 2).map(label).join(", ")} and ${picked.length - 2} more`;
}

function useFontsReady(): boolean {
  const [ready, setReady] = useState(() => typeof document === "undefined" || document.fonts?.status === "loaded");
  useEffect(() => {
    if (ready || typeof document === "undefined" || !document.fonts) return;
    let live = true;
    void document.fonts.ready.then(() => live && setReady(true));
    return () => void (live = false);
  }, [ready]);
  return ready;
}

export const DiskMap = defineComponent({
  name: "DiskMap",
  description:
    "The screen for reclaiming disk space: a treemap and list of developer junk with everything untouched for 90+ days already selected, and one button that moves the selection to the Trash. Bind `selected` to a $variable and use the same variable as the trash_paths argument.",
  props: z.object({
    junk: z.any().optional().describe('result of Query("disk_junk", {}, {totalBytes: 0, items: []})'),
    selected: reactive(z.array(z.string()).optional().describe("$variable holding the selected paths; declare it as []")),
    action: action().optional().describe("Action([@Run(trashMutation), @Run(junkQuery)])"),
    result: z.any().optional().describe("the trash_paths Mutation reference"),
    only: z.array(z.string()).optional().describe('the kinds the user named ("rm -rf my node_modules" -> ["node_modules"]): only those start selected; omit otherwise'),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    // (shown on the button: where the folders go on this machine)
    const trash = trashDir(useContext(MachineOS));
    const field = useStateField("selected", props.selected);
    const stored = strs(field.value);
    const result = mutation(props.result);
    const fonts = useFontsReady();

    // Every time the trash works: when, and what it moved. Those folders leave the map at once
    // (their tiles fly to the can) instead of waiting for the disk to be measured again; a later
    // measurement that still lists one of them is believed.
    const wins = useRef(0);
    const lastStatus = useRef(result.status);
    const goneAt = useRef(new Map<string, number>());
    if (lastStatus.current !== result.status) {
      lastStatus.current = result.status;
      if (result.status === "success") {
        wins.current++;
        const at = Date.now();
        for (const p of strs(result.data.trashed)) goneAt.current.set(p, at);
      }
    }
    const scannedAt = Date.parse(str(obj(props.junk).scannedAt)) || 0;
    const raw = useMemo(() => readItems(props.junk), [props.junk]);
    const gone = goneAt.current;
    const items = useMemo(
      () => (gone.size ? raw.filter((i) => !(gone.has(i.path) && scannedAt <= gone.get(i.path)!)) : raw),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [raw, scannedAt, wins.current],
    );
    // A real answer always says when it measured; the Query's {items: []} default doesn't. Until
    // the answer is in, an empty list means "not measured yet", never "nothing to clean".
    const answered = !!scannedAt || raw.length > 0;

    // "Already set": the first time data arrives, select what hasn't been touched in 90+ days
    // (of the kinds they named, when they named some). Shown that way from the very first frame;
    // the effect writes it into the $variable.
    const only = strs(props.only).filter((k) => k in KIND_LABEL);
    const isOld = (i: Item) => i.staleDays >= OLD && (only.length === 0 || only.includes(i.kind));
    const seeded = useRef(false);
    const seedNow = !seeded.current && !streaming && items.length > 0 && stored.length === 0;
    const picked = seedNow ? items.filter(isOld).map((i) => i.path) : stored;
    useEffect(() => {
      if (seeded.current || streaming || items.length === 0) return;
      seeded.current = true;
      if (stored.length === 0) field.setValue(items.filter(isOld).map((i) => i.path));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [items.length, streaming]);

    const present = new Set(items.map((i) => i.path));
    const selected = new Set(picked.filter((p) => present.has(p)));
    const selectedBytes = items.reduce((s, i) => s + (selected.has(i.path) ? i.bytes : 0), 0);
    const totalBytes = items.reduce((s, i) => s + i.bytes, 0);
    const stale = items.filter(isOld);
    const repeated = useMemo(() => {
      const seen = new Map<string, number>();
      for (const i of raw) if (i.project) seen.set(i.project, (seen.get(i.project) ?? 0) + 1);
      return new Set([...seen].filter(([, n]) => n > 1).map(([p]) => p));
    }, [raw]);

    // The freed total stays up until you pick again; picking again starts a new round with a
    // fresh button (the last one keeps saying "Moved to Trash" until then).
    const [round, setRound] = useState(0);
    const justFreed = result.status === "success" && round < wins.current;
    const freed = justFreed ? num(result.data.bytesFreed) : 0;
    const refused = justFreed ? arr(result.data.refused).map(obj) : [];
    const pick = (paths: string[]) => {
      if (round < wins.current) setRound(wins.current);
      field.setValue(paths);
    };
    const toggle = (path: string) => {
      const next = new Set(selected);
      next.has(path) ? next.delete(path) : next.add(path);
      pick(items.filter((i) => next.has(i.path)).map((i) => i.path));
    };
    const setAll = (pred: (i: Item) => boolean) => pick(items.filter(pred).map((i) => i.path));
    const preset = selected.size === 0 ? "none" : selected.size === items.length ? "all" : selected.size === stale.length && stale.every((i) => selected.has(i.path)) ? "old" : "";

    const [showAll, setShowAll] = useState(false);
    const [opened, setOpened] = useState(0);
    // The kinds they named come first in the list, so what starts selected is what they see.
    const listed = useMemo(() => (only.length ? [...items.filter((i) => only.includes(i.kind)), ...items.filter((i) => !only.includes(i.kind))] : items),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [items, only.join()]);
    const allRows = useExiting(listed, (i) => i.path);
    // Show fewer is instant (rubbing out 60 rows is noise). Folders that leave for the Trash are
    // rubbed out where they were, if they were in view, and the rows below close up. A row that
    // just left sits at its old place in allRows, so the first VISIBLE places are what was in view.
    const rows = useMemo(() => {
      if (showAll) return allRows;
      let live = 0;
      return allRows.filter((r, at) => {
        if (r.gone) return at < VISIBLE;
        return ++live <= VISIBLE;
      });
    }, [allRows, showAll]);

    const rects = useMemo(() => squarify(items, (i) => i.bytes, MAP_W, MAP_H) as Rect[], [items]);
    const [hot, setHot] = useState<string | null>(null);
    const target = freed > 0 ? freed : selectedBytes;

    // When folders leave for the Trash, their tiles fly to the can in the corner.
    const mapRef = useRef<HTMLDivElement>(null);
    const binRef = useRef<HTMLSpanElement>(null);
    const lastRects = useRef(rects);
    const [flight, setFlight] = useState<{ rects: Rect[]; tx: number; ty: number; n: number } | null>(null);
    useLayoutEffect(() => {
      const before = lastRects.current;
      lastRects.current = rects;
      if (before === rects || result.status !== "success") return;
      const still = new Set(items.map((i) => i.path));
      const left = before.filter((r) => !still.has(r.item.path));
      const m = mapRef.current?.getBoundingClientRect();
      const b = binRef.current?.getBoundingClientRect();
      if (!left.length || !m || !b || !m.width || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const k = MAP_W / m.width;
      setFlight((f) => ({ rects: left, tx: (b.left + b.width / 2 - m.left) * k, ty: (b.top + b.height * 0.6 - m.top) * k, n: (f?.n ?? 0) + 1 }));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rects]);
    useEffect(() => {
      if (!flight) return;
      const t = setTimeout(() => setFlight(null), 1100);
      return () => clearTimeout(t);
    }, [flight]);

    const settled = useSettled();
    const failure = useReadFailure();
    if (failure && !answered && !freed) return <ReadFailed title="Couldn't measure your folders" failure={failure} />;
    // Not measured yet, or never asked (a screen cut off before its Query): no claim either way.
    const loading = !answered && !freed && (!settled || props.junk === undefined);
    if (loading) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-3">
            <Skeleton w="40%" h={44} />
            <Skeleton w="82%" />
          </header>
          <div className="relative w-full" style={{ aspectRatio: `${MAP_W} / ${MAP_H}` }}>
            <InkPlaceholder className="absolute inset-0" />
            {!streaming && <span className="absolute inset-0 grid place-items-center text-[15px] text-muted-foreground" role="status">Measuring your folders…</span>}
          </div>
          <div className="flex flex-col gap-4 py-1" aria-hidden="true">
            <Skeleton w="72%" />
            <Skeleton w="58%" />
            <Skeleton w="66%" />
          </div>
          <InkPlaceholder className="h-12 w-full" />
          {streaming && <span className="sr-only">Building the screen</span>}
        </Page>
      );
    }

    // Nothing there to begin with.
    if (items.length === 0 && !freed && !flight) {
      return (
        <Page data-tone="ok">
          <header className="flex items-start gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Title>Nothing to clean</Title>
              <Lede>No stale node_modules, build output or caches.</Lede>
            </div>
            <TrashCan open={false} full={false} className="h-12 w-11 shrink-0" />
          </header>
        </Page>
      );
    }

    const binShown = result.status === "loading" || freed > 0 || !!flight;
    const word = freed > 0 ? "freed" : preset === "old" ? "of old junk" : "picked";
    // Keep the map up while the last folders fly out of it (the flight is measured from it).
    const leaving = result.status === "success" && lastRects.current !== rects && lastRects.current.some((r) => !present.has(r.item.path));
    const body = items.length > 0 || !!flight || leaving;
    const allPicked = items.filter((i) => selected.has(i.path));
    const link = "-my-1.5 py-1.5 underline decoration-ink-soft/60 underline-offset-4 transition-colors hover:text-foreground aria-pressed:text-foreground aria-pressed:no-underline";
    return (
      <Page data-tone={freed > 0 ? "ok" : "info"}>
        <header className="flex flex-col gap-1.5">
          <div className="flex items-start gap-3">
            <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5" aria-hidden="true">
              <Big bytes={target} unitOf={totalBytes} />
              <span className="flex items-baseline gap-1.5 text-lg text-muted-foreground">
                {word}
                {freed > 0 && <Check className="size-6 self-center" />}
              </span>
            </p>
            {binShown && (
              <span ref={binRef} className="-mr-1 mt-1 shrink-0">
                <TrashCan open={result.status === "loading" || !!flight} full={freed > 0} className="h-12 w-11" />
              </span>
            )}
          </div>
          {/* the drawn headline, said: the screen's title, and said again as the pick changes */}
          <h1 className="sr-only" aria-live="polite">{`${formatBytes(target)} ${word}`}</h1>
          <Lede>
            {freed > 0 ? (
              `It's all in the Trash until you empty it. ${UNDO_KEY} puts it back.`
            ) : stale.length > 0 ? (
              <>
                {plural(stale.length, only.length === 1 ? `${KIND_LABEL[only[0]!]} folder` : "folder")} you haven't touched in 3 months.{" "}
                <span className="inline-block">{only.length ? "They go to the Trash, not deleted, so any can come back." : "All of it rebuilds itself."}</span>
              </>
            ) : (
              "Nothing here is older than 3 months."
            )}
          </Lede>
          {refused.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Left {plural(refused.length, "folder")} where {refused.length === 1 ? "it was" : "they were"}: {str(refused[0]?.reason, "not allowed")}.
            </p>
          )}
        </header>

        {/* All of it freed: the header, and the duck with its broom on the clean floor. */}
        {!body && freed > 0 && <SweptScene className="mt-2" />}
        {body && (
          <div className="flex flex-col gap-5">
            <div
              ref={mapRef}
              className="relative w-full"
              style={{ aspectRatio: `${MAP_W} / ${MAP_H}` }}
              role="group"
              aria-label="Folders by size"
              onMouseLeave={() => setHot(null)}
            >
              {flight && <Flight key={flight.n} rects={flight.rects} tx={flight.tx} ty={flight.ty} />}
              <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
                <Tiles rects={rects} selected={selected} hot={hot} />
                <Labels rects={rects} fonts={fonts} />
              </svg>
              {rects.map(({ item, x, y, w, h }) => (
                <button
                  key={item.path}
                  type="button"
                  className="absolute rounded-[3px]"
                  style={{ left: `${(x / MAP_W) * 100}%`, top: `${(y / MAP_H) * 100}%`, width: `${(w / MAP_W) * 100}%`, height: `${(h / MAP_H) * 100}%` }}
                  // The list below is the keyboard's way through these (↑/↓, Space); tabbing
                  // through every tile of the map first would be dozens of stops.
                  tabIndex={-1}
                  aria-pressed={selected.has(item.path)}
                  aria-label={`${item.project} ${KIND_LABEL[item.kind] ?? item.kind}, ${formatBytes(item.bytes)}`}
                  title={`${tildify(item.path)}, ${formatBytes(item.bytes)}, ${age(item.staleDays)}`}
                  onMouseEnter={() => setHot(item.path)}
                  onClick={() => toggle(item.path)}
                />
              ))}
            </div>

            {/* The last folders have gone: the list and its button fade while the tiles are still flying. */}
            <div className={cn("flex flex-col", items.length === 0 && "wat-disk-away")}>
              <ul aria-label="Reclaimable folders">
                {rows.map(({ item: i, gone, fresh }, n) => {
                  const on = selected.has(i.path) || gone;
                  const name = nameOf(i);
                  // Two folders of one project (node_modules and .next) need telling apart.
                  const kind = repeated.has(i.project) ? kindOf(i) : "";
                  const revealed = showAll && n >= VISIBLE && Date.now() - opened < 700;
                  return (
                    <Row
                      key={i.path}
                      gone={gone}
                      fresh={fresh || revealed}
                      style={revealed ? { animationDelay: `${Math.min(n - VISIBLE, 10) * 18}ms` } : undefined}
                      onMouseEnter={() => setHot(i.path)}
                      onMouseLeave={() => setHot((h) => (h === i.path ? null : h))}
                      onFocus={() => setHot(i.path)}
                      onBlur={() => setHot((h) => (h === i.path ? null : h))}
                    >
                      <label className="flex min-h-9 items-center gap-3 py-1 text-[15px]">
                        <InkCheck checked={on} onChange={() => toggle(i.path)} label={`${name}${kind ? ` ${kind}` : ""}, ${formatBytes(i.bytes)}`} />
                        <span className="min-w-0 flex-1 truncate font-semibold">
                          {name}
                          {kind && <span className="font-normal text-muted-foreground"> {kind}</span>}
                        </span>
                        <span className={cn("shrink-0 text-sm tabular-nums", i.staleDays >= OLD ? "text-foreground" : "text-muted-foreground")}>{age(i.staleDays)}</span>
                        <span className="min-w-16 shrink-0 text-right font-bold whitespace-nowrap tabular-nums">{formatBytes(i.bytes)}</span>
                      </label>
                    </Row>
                  );
                })}
              </ul>
              <p className="mt-2 flex flex-wrap items-baseline gap-x-4 text-sm text-muted-foreground">
                {items.length > VISIBLE && (
                  <button
                    type="button"
                    className={link}
                    aria-expanded={showAll}
                    onClick={() => {
                      setOpened(Date.now());
                      setShowAll((v) => !v);
                    }}
                  >
                    {showAll ? "Show fewer" : `Show all ${items.length}`}
                  </button>
                )}
                <span className="flex-1" />
                {stale.length > 0 && stale.length < items.length && (
                  <button type="button" className={link} aria-pressed={preset === "old"} onClick={() => setAll(isOld)}>Old only</button>
                )}
                <button type="button" className={link} aria-pressed={preset === "all"} onClick={() => setAll(() => true)}>Everything</button>
                <button type="button" className={link} aria-pressed={preset === "none"} onClick={() => setAll(() => false)}>Nothing</button>
              </p>
            </div>

            {/* Paper behind the button only while the list is scrolling under it (wat-disk-dock in styles.css). */}
            <div ref={followConfirm} className="wat-disk-dock sticky -bottom-4 -mx-4 -mb-4 px-4 pt-2 pb-4">
              <div className={cn(items.length === 0 && "wat-disk-away")}>
              <RunButton
                key={`round-${round}`}
                // Freed folders leave the list before the button has finished: keep saying what ran.
                label={freed > 0 ? `Free ${formatBytes(freed)}` : selected.size ? `Free ${formatBytes(selectedBytes)}` : "Pick something to free"}
                command={selected.size ? `mv ${selected.size === 1 ? tildify([...selected][0]) : `<${selected.size} folders>`} ${trash}` : undefined}
                action={props.action}
                kind="primary"
                primaryKey
                disabled={selected.size === 0}
                result={result}
                confirm={`Move ${plural(selected.size, "folder")} to the Trash?`}
                confirmDetail={
                  <div className="flex flex-col gap-0.5">
                    {allPicked.length === 1 ? (
                      <p className="font-mono text-xs [overflow-wrap:anywhere] text-foreground">{tildify(allPicked[0]!.path)}</p>
                    ) : allPicked.length <= NAME_ALL ? (
                      // few enough to name every one, exactly
                      <ul className="flex flex-col gap-0.5 pb-1 font-mono text-xs [overflow-wrap:anywhere] text-foreground" data-wat-moving="">
                        {allPicked.map((i) => (
                          <li key={i.path}>{tildify(i.path)}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-foreground">{naming(allPicked)}.</p>
                    )}
                    <p>Nothing is deleted: {UNDO_KEY} puts it all back where it was.</p>
                  </div>
                }
                doneLabel="Moved to Trash"
              />
              </div>
            </div>
          </div>
        )}
      </Page>
    );
  },
});
