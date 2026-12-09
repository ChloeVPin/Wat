import { useEffect, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { cn } from "cn";
import { arr, mutation, num, obj, plural, str, strs } from "../util";
import { squarify } from "../treemap";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Skeleton as UiSkeleton } from "../ui/skeleton";
import { Lede, Page, RunButton, Skeleton, useRolling } from "./shared";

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
    const visible = showAll ? items : items.slice(0, 8);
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
          <UiSkeleton className="h-40 w-full" />
          <UiSkeleton className="h-9 w-full" />
          <span className="sr-only">{streaming ? "Building the screen" : "Measuring folders"}</span>
        </Page>
      );
    }

    const allDone = freed > 0 && selected.size === 0;
    const [bigNum, bigUnit] = formatBytes(allDone ? freed : selectedBytes).split(" ");
    return (
      <Page data-tone={freed > 0 ? "ok" : "info"}>
        <header className="flex flex-col gap-2">
          <p className="flex items-baseline gap-2" aria-live="polite">
            <span className={cn("text-5xl leading-none font-semibold tracking-tighter tabular-nums", allDone && "text-ok")}>{bigNum}</span>
            <span className="text-lg font-medium text-muted-foreground">{bigUnit} {allDone ? "freed" : "selected"}</span>
          </p>
          <Lede>
            {freed > 0
              ? `Everything is in the Trash until you empty it. ${formatBytes(rollingTotal)} of dev junk left.`
              : staleCount > 0
                ? `${formatBytes(rollingTotal)} of dev junk found. ${plural(staleCount, "folder")} untouched for 90+ days ${staleCount === 1 ? "is" : "are"} already selected. All of it can be rebuilt.`
                : `${formatBytes(rollingTotal)} of dev junk found, all recently used, so nothing is selected.`}
          </Lede>
        </header>

        {items.length > 0 && (
          <>
            <div className="flex flex-col gap-2">
              <div className="relative w-full overflow-hidden rounded-md" style={{ aspectRatio: `${MAP_W} / ${MAP_H}` }} role="group" aria-label="Folders by size">
                {rects.map(({ item, x, y, w, h }) => {
                  const on = selected.has(item.path);
                  const roomy = w > 64 && h > 34;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      className="absolute border border-background p-0 outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ left: `${(x / MAP_W) * 100}%`, top: `${(y / MAP_H) * 100}%`, width: `${(w / MAP_W) * 100}%`, height: `${(h / MAP_H) * 100}%` }}
                      aria-pressed={on}
                      aria-label={`${item.project} ${KIND_LABEL[item.kind] ?? item.kind}, ${formatBytes(item.bytes)}`}
                      title={`${tildify(item.path)}, ${formatBytes(item.bytes)}`}
                      onClick={() => toggle(item.path)}
                    >
                      <span className={cn("absolute inset-0 rounded-[3px] transition-colors duration-150", on ? "bg-primary" : "bg-muted")} />
                      {roomy && (
                        <span className={cn("absolute inset-0 flex flex-col items-start justify-end p-1.5 text-left text-[11px] leading-tight", on ? "text-primary-foreground" : "text-muted-foreground")}>
                          <span className="w-full truncate font-medium">{item.project || KIND_LABEL[item.kind]}</span>
                          <span className="tabular-nums opacity-70">{formatBytes(item.bytes)}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col">
              <div className="flex items-center gap-1.5 border-b pb-2" role="group" aria-label="Quick selection">
                <span className="mr-auto text-sm text-muted-foreground tabular-nums">{selected.size} of {items.length} selected</span>
                <Button type="button" variant="outline" size="xs" onClick={() => setAll((i) => i.staleDays >= 90)}>90+ days old</Button>
                <Button type="button" variant="outline" size="xs" onClick={() => setAll(() => true)}>All</Button>
                <Button type="button" variant="outline" size="xs" onClick={() => setAll(() => false)}>None</Button>
              </div>
              <ul aria-label="Reclaimable folders">
                {visible.map((i) => {
                  const on = selected.has(i.path);
                  return (
                    <li key={i.path} className="border-b">
                      <label className="flex items-center gap-3 py-2 text-sm">
                        <Checkbox checked={on} onCheckedChange={() => toggle(i.path)} />
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-medium">{i.project || KIND_LABEL[i.kind] || i.kind}</span>
                          {i.project && i.project.toLowerCase() !== (KIND_LABEL[i.kind] ?? i.kind).toLowerCase() && <span className="ml-2 font-mono text-xs text-muted-foreground">{KIND_LABEL[i.kind] ?? i.kind}</span>}
                        </span>
                        <span className={cn("w-12 text-right text-xs tabular-nums", i.staleDays >= 90 ? "text-foreground" : "text-muted-foreground")}>{stale(i.staleDays)}</span>
                        <span className="w-16 text-right font-medium tabular-nums">{formatBytes(i.bytes)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {items.length > 8 && (
                <Button type="button" variant="ghost" size="sm" className="mt-1 self-start text-muted-foreground" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show the biggest 8" : `Show all ${items.length} folders`}
                </Button>
              )}
            </div>

            <div className="sticky -bottom-4 -mx-4 -mb-4 border-t bg-background px-4 py-3">
              <RunButton
                key={result.status === "success" ? `again-${totalBytes}` : "free"}
                label={selected.size ? `Free ${formatBytes(selectedBytes)}` : "Select something to free"}
                command={selected.size ? `mv ${selected.size === 1 ? tildify([...selected][0]) : `<${selected.size} folders>`} ~/.Trash/` : undefined}
                action={props.action}
                kind="primary"
                primaryKey
                disabled={selected.size === 0}
                result={result.status === "success" ? undefined : result}
                confirm={`Move ${plural(selected.size, "folder")} to the Trash?`}
                confirmDetail={
                  <p>
                    {[...kinds.entries()].map(([k, n]) => `${n} × ${KIND_LABEL[k] ?? k}`).join(", ")}. Nothing is deleted: restore from the Trash any time before you empty it.
                  </p>
                }
                doneLabel="Moved to Trash"
              />
            </div>
          </>
        )}
        {empty && !freed && <Lede>No dev junk found under your code folders. Nothing to clean.</Lede>}
      </Page>
    );
  },
});
