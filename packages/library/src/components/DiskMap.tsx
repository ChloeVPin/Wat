import { useEffect, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { cn } from "cn";
import { arr, mutation, num, obj, plural, str, strs } from "../util";
import { squarify } from "../treemap";
import { draw, InkCheck, seedOf, Sketch, Underline, HL, INK, SOFT } from "../ink/ink";
import { InkPlaceholder } from "../ink/ink";
import { Check, Lede, Page, RunButton, Skeleton, useRolling } from "./shared";

type Item = { path: string; kind: string; project: string; bytes: number; staleDays: number };

const KIND_LABEL: Record<string, string> = {
  node_modules: "node_modules", next: ".next", dist: "dist", build: "build", target: "target", venv: ".venv",
  "derived-data": "DerivedData", docker: "Docker", "brew-cache": "Homebrew cache", "pnpm-store": "pnpm store", other: "cache",
};

function readItems(v: unknown): Item[] {
  return arr(obj(v).items)
    .map((i) => {
      const o = obj(i);
      return { path: str(o.path), kind: str(o.kind, "other"), project: str(o.project), bytes: num(o.bytes), staleDays: num(o.staleDays) };
    })
    .filter((i) => i.path && i.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
}

const stale = (d: number) => (d >= 365 ? `${(d / 365).toFixed(1).replace(/\.0$/, "")} yr` : d >= 60 ? `${Math.round(d / 30)} mo` : `${d} d`);

const VISIBLE = 5;
const fit = (s: string, n: number) => (s.length <= n ? s : s.slice(0, Math.max(1, n - 1)) + "…");

/** The map, inked: picked folders are scribbled in with highlighter, the rest left blank. */
function Tiles({ rects, selected }: { rects: { item: Item; x: number; y: number; w: number; h: number }[]; selected: Set<string> }) {
  const key = rects.map((r) => (selected.has(r.item.path) ? "1" : "0")).join("");
  const shapes = useMemo(
    () =>
      rects.flatMap(({ item, x, y, w, h }) => {
        const seed = seedOf(item.path);
        const on = selected.has(item.path);
        const big = w * h > 900;
        return [
          draw.rect(x + 2, y + 2, Math.max(2, w - 4), Math.max(2, h - 4), {
            seed, roughness: big ? 0.9 : 0.5, strokeWidth: big ? 1.4 : 1, stroke: on ? INK : SOFT,
            fill: on ? HL : undefined, fillStyle: big ? "hachure" : "solid", hachureGap: 4.5, fillWeight: 2.2, hachureAngle: -50 + (seed % 5) * 6,
          }),
        ];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rects, key],
  );
  return <Sketch shapes={shapes} />;
}

const MAP_W = 392;
const MAP_H = 168;

export const DiskMap = defineComponent({
  name: "DiskMap",
  description:
    "The screen for reclaiming disk space: a treemap and list of developer junk with everything untouched for 90+ days already selected, and one button that moves the selection to the Trash. Bind `selected` to a $variable and use the same variable as the trash_paths argument.",
  props: z.object({
    junk: z.any().optional().describe('result of Query("disk_junk", {}, {totalBytes: 0, items: []})'),
    selected: reactive(z.array(z.string()).optional().describe("$variable holding the selected paths; declare it as []")),
    action: action().optional().describe("Action([@Run(trashMutation), @Run(junkQuery)])"),
    result: z.any().optional().describe("the trash_paths Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const items = useMemo(() => readItems(props.junk), [props.junk]);
    const field = useStateField("selected", props.selected);
    const picked = strs(field.value);
    const result = mutation(props.result);

    // "Already set": the first time data arrives, select what hasn't been touched in 90+ days.
    const seeded = useRef(false);
    useEffect(() => {
      if (seeded.current || streaming || items.length === 0) return;
      seeded.current = true;
      if (picked.length === 0) field.setValue(items.filter((i) => i.staleDays >= 90).map((i) => i.path));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [items.length, streaming]);

    const present = new Set(items.map((i) => i.path));
    const selected = new Set(picked.filter((p) => present.has(p)));
    const selectedBytes = items.reduce((s, i) => s + (selected.has(i.path) ? i.bytes : 0), 0);
    const totalBytes = items.reduce((s, i) => s + i.bytes, 0);
    const freed = result.status === "success" ? num(result.data.bytesFreed) : 0;

    const toggle = (path: string) => {
      const next = new Set(selected);
      next.has(path) ? next.delete(path) : next.add(path);
      field.setValue(items.filter((i) => next.has(i.path)).map((i) => i.path));
    };
    const setAll = (pred: (i: Item) => boolean) => field.setValue(items.filter(pred).map((i) => i.path));

    const [showAll, setShowAll] = useState(false);
    const visible = showAll ? items : items.slice(0, VISIBLE);
    const rects = useMemo(() => squarify(items, (i) => i.bytes, MAP_W, MAP_H), [items]);
    const rollingTotal = useRolling(totalBytes);
    const loading = items.length === 0 && !freed;
    const empty = !loading && items.length === 0;

    const kinds = new Map<string, number>();
    for (const i of items) if (selected.has(i.path)) kinds.set(i.kind, (kinds.get(i.kind) ?? 0) + 1);
    const staleCount = items.filter((i) => i.staleDays >= 90).length;

    if (loading) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2">
            <Skeleton w="45%" h={40} />
            <Skeleton w="65%" />
          </header>
          <InkPlaceholder className="h-40 w-full" />
          <InkPlaceholder className="h-12 w-full" />
          <span className="sr-only">{streaming ? "Building the screen" : "Measuring folders"}</span>
        </Page>
      );
    }

    const allDone = freed > 0 && selected.size === 0;
    const [bigNum, bigUnit] = formatBytes(allDone ? freed : selectedBytes).split(" ");
    const linkCls = "underline decoration-ink-soft/60 underline-offset-4";
    return (
      <Page data-tone={freed > 0 ? "ok" : "info"}>
        <header className="flex flex-col gap-1">
          <p className="flex items-baseline gap-2.5" aria-live="polite">
            {allDone && <Check className="size-8 self-center" />}
            <Underline className="text-6xl leading-none font-extrabold tracking-tight tabular-nums">{bigNum}</Underline>
            <span className="text-2xl font-bold">{bigUnit}</span>
            <span className="text-lg text-muted-foreground">{allDone ? "freed" : selected.size ? "of old junk" : "selected"}</span>
          </p>
          <Lede className="mt-1">
            {freed > 0
              ? "It's all in the Trash until you empty it."
              : staleCount > 0
                ? `${plural(staleCount, "folder")} you haven't touched in 3 months. All of it rebuilds itself.`
                : "Everything here was used recently, so nothing is picked."}
          </Lede>
        </header>

        {items.length > 0 && (
          <>
            <div className="relative w-full" style={{ aspectRatio: `${MAP_W} / ${MAP_H}` }} role="group" aria-label="Folders by size">
              <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
                <Tiles rects={rects} selected={selected} />
                {rects.map(({ item, x, y, w, h }) =>
                  w > 70 && h > 36 ? (
                    <g key={item.path} style={{ fontFamily: "var(--font-sans)" }}>
                      <text x={x + 8} y={y + h - 22} style={{ fontSize: 12, fontWeight: 700, fill: INK, paintOrder: "stroke", stroke: "var(--paper)", strokeWidth: 3 }}>{fit(item.project || KIND_LABEL[item.kind] || "", Math.floor((w - 12) / 6.6))}</text>
                      <text x={x + 8} y={y + h - 8} style={{ fontSize: 11, fill: INK, paintOrder: "stroke", stroke: "var(--paper)", strokeWidth: 3 }}>{formatBytes(item.bytes)}</text>
                    </g>
                  ) : null,
                )}
              </svg>
              {rects.map(({ item, x, y, w, h }) => (
                <button
                  key={item.path}
                  type="button"
                  className="absolute"
                  style={{ left: `${(x / MAP_W) * 100}%`, top: `${(y / MAP_H) * 100}%`, width: `${(w / MAP_W) * 100}%`, height: `${(h / MAP_H) * 100}%` }}
                  aria-pressed={selected.has(item.path)}
                  aria-label={`${item.project} ${KIND_LABEL[item.kind] ?? item.kind}, ${formatBytes(item.bytes)}`}
                  title={`${tildify(item.path)}, ${formatBytes(item.bytes)}`}
                  onClick={() => toggle(item.path)}
                />
              ))}
            </div>

            <div className="flex flex-col">
              <ul aria-label="Reclaimable folders">
                {visible.map((i) => {
                  const on = selected.has(i.path);
                  const name = i.project || KIND_LABEL[i.kind] || i.kind;
                  return (
                    <li key={i.path}>
                      <label className="flex items-center gap-3 py-1.5 text-[15px]">
                        <InkCheck checked={on} onChange={() => toggle(i.path)} label={`${name}, ${formatBytes(i.bytes)}`} />
                        <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
                        <span className="text-sm text-muted-foreground tabular-nums">{stale(i.staleDays)}</span>
                        <span className="min-w-16 text-right font-bold whitespace-nowrap tabular-nums">{formatBytes(i.bytes)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 flex flex-wrap gap-x-4 text-sm text-muted-foreground">
                {items.length > VISIBLE && (
                  <button type="button" className={linkCls} aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                    {showAll ? "Show fewer" : `All ${items.length} folders`}
                  </button>
                )}
                <span className="flex-1" />
                <button type="button" className={linkCls} onClick={() => setAll((i) => i.staleDays >= 90)}>Old only</button>
                <button type="button" className={linkCls} onClick={() => setAll(() => true)}>Everything</button>
                <button type="button" className={linkCls} onClick={() => setAll(() => false)}>Nothing</button>
              </p>
            </div>

            <div className="sticky -bottom-4 -mx-4 -mb-4 bg-(--paper) px-4 pt-2 pb-4">
              <RunButton
                key={result.status === "success" ? `again-${totalBytes}` : "free"}
                label={selected.size ? `Free ${formatBytes(selectedBytes)}` : "Pick something to free"}
                command={selected.size ? `mv ${selected.size === 1 ? tildify([...selected][0]) : `<${selected.size} folders>`} ~/.Trash/` : undefined}
                action={props.action}
                kind="primary"
                primaryKey
                disabled={selected.size === 0}
                result={result.status === "success" ? undefined : result}
                confirm={`Move ${plural(selected.size, "folder")} to the Trash?`}
                confirmDetail={<p>Nothing is deleted. You can put it all back from the Trash.</p>}
                doneLabel="Moved to Trash"
              />
            </div>
          </>
        )}
        {empty && !freed && <Lede>No dev junk found. Nothing to clean.</Lede>}
      </Page>
    );
  },
});
