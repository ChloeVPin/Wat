import { useEffect, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { arr, cx, mutation, num, obj, plural, str, strs } from "../util";
import { squarify } from "../treemap";
import { Check, RunButton, Skeleton, useRolling } from "./shared";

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

export const KIND_COLOR: Record<string, string> = {
  node_modules: "#5b9dff", next: "#a98bff", dist: "#ff7eb6", build: "#ff7eb6", target: "#ff9552", venv: "#3fd68a",
  "derived-data": "#ffd04a", docker: "#38c9d6", "brew-cache": "#38c9d6", "pnpm-store": "#38c9d6", other: "#9aa0aa",
};
const LEGEND: [string, string[]][] = [["node_modules", ["node_modules"]], ["build output", ["next", "dist", "build"]], ["Rust target", ["target"]], ["virtualenvs", ["venv"]], ["Xcode", ["derived-data"]], ["caches", ["docker", "brew-cache", "pnpm-store", "other"]]];

function Donut({ items, selected, center, sub, done }: { items: Item[]; selected: Set<string>; center: string; sub: string; done: boolean }) {
  const total = items.reduce((s, i) => s + i.bytes, 0) || 1;
  const groups = LEGEND.map(([label, kinds]) => {
    const list = items.filter((i) => kinds.includes(i.kind));
    return { label, color: KIND_COLOR[kinds[0]], bytes: list.reduce((s, i) => s + i.bytes, 0), on: list.reduce((s, i) => s + (selected.has(i.path) ? i.bytes : 0), 0) };
  }).filter((g) => g.bytes > 0);
  let at = 0;
  const [num, unit] = center.split(" ");
  return (
    <div className="wat-donut-wrap">
      <div className={cx("wat-donut", done && "is-done")}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="42" className="wat-donut-track" />
          {groups.map((g) => {
            const len = (g.bytes / total) * 100;
            const onLen = (g.on / total) * 100;
            const start = at;
            at += len;
            return (
              <g key={g.label}>
                <circle cx="50" cy="50" r="42" pathLength="100" stroke={g.color} strokeOpacity="0.22" strokeDasharray={`${Math.max(0, len - 0.8)} 100`} strokeDashoffset={-start} className="wat-donut-seg" />
                <circle cx="50" cy="50" r="42" pathLength="100" stroke={g.color} strokeDasharray={`${Math.max(0, onLen - 0.8)} 100`} strokeDashoffset={-start} className="wat-donut-seg wat-donut-seg--on" />
              </g>
            );
          })}
        </svg>
        <div className="wat-donut-center" aria-live="polite">
          <span className="wat-donut-num">{done && <Check />}{num}</span>
          <span className="wat-donut-unit">{unit} {sub}</span>
        </div>
      </div>
      <ul className="wat-legend">
        {groups.map((g) => (
          <li key={g.label}>
            <i style={{ background: g.color }} aria-hidden="true" />
            <span>{g.label}</span>
            <b>{formatBytes(g.bytes)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MAP_W = 392;
const MAP_H = 150;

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
        <article className="wat-disk" aria-busy="true">
          <header className="wat-head">
            <Skeleton w="45%" h={40} />
            <Skeleton w="65%" />
          </header>
          <div className="wat-map wat-map--skel" aria-hidden="true">
            <span style={{ flex: 5 }} />
            <span style={{ flex: 3 }} />
            <span style={{ flex: 2 }} />
          </div>
          <span className="wat-sr">{streaming ? "Building the screen" : "Measuring folders"}</span>
        </article>
      );
    }

    return (
      <article className="wat-disk" data-tone={freed > 0 ? "ok" : "info"}>
        <Donut
          items={items}
          selected={selected}
          center={formatBytes(freed > 0 && selected.size === 0 ? freed : selectedBytes)}
          sub={freed > 0 && selected.size === 0 ? "freed" : "selected"}
          done={freed > 0 && selected.size === 0}
        />
        <p className="wat-lede wat-disk-lede">
          {freed > 0
            ? `Freed ${formatBytes(freed)}. Everything is in the Trash until you empty it. ${formatBytes(rollingTotal)} of dev junk left.`
            : staleCount > 0
              ? `${formatBytes(rollingTotal)} of dev junk found. ${plural(staleCount, "folder")} untouched for 90+ days ${staleCount === 1 ? "is" : "are"} already selected; all of it can be rebuilt.`
              : `${formatBytes(rollingTotal)} of dev junk found, all recently used, so nothing is selected.`}
        </p>

        {items.length > 0 && (
          <>
            <div className="wat-map" style={{ aspectRatio: `${MAP_W} / ${MAP_H}` }} role="group" aria-label="Folders by size">
              {rects.map(({ item, x, y, w, h }) => {
                const on = selected.has(item.path);
                const roomy = w > 64 && h > 34;
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={cx("wat-tile", on && "is-on")}
                    style={{
                      left: `${(x / MAP_W) * 100}%`, top: `${(y / MAP_H) * 100}%`,
                      width: `${(w / MAP_W) * 100}%`, height: `${(h / MAP_H) * 100}%`,
                      ["--k" as string]: KIND_COLOR[item.kind] ?? KIND_COLOR.other,
                    }}
                    aria-pressed={on}
                    aria-label={`${item.project} ${KIND_LABEL[item.kind] ?? item.kind}, ${formatBytes(item.bytes)}`}
                    title={`${tildify(item.path)} · ${formatBytes(item.bytes)}`}
                    onClick={() => toggle(item.path)}
                  >
                    {roomy && (
                      <>
                        <span className="wat-tile-name">{item.project || KIND_LABEL[item.kind]}</span>
                        <span className="wat-tile-size">{formatBytes(item.bytes)}</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="wat-pick" role="group" aria-label="Quick selection">
              <button type="button" className="wat-link" onClick={() => setAll((i) => i.staleDays >= 90)}>90+ days old</button>
              <button type="button" className="wat-link" onClick={() => setAll(() => true)}>Everything</button>
              <button type="button" className="wat-link" onClick={() => setAll(() => false)}>Nothing</button>
              <span className="wat-pick-count">{selected.size} of {items.length} selected</span>
            </div>

            <ul className="wat-rows" aria-label="Reclaimable folders">
              {visible.map((i) => {
                const on = selected.has(i.path);
                return (
                  <li key={i.path}>
                    <label className={cx("wat-row", on && "is-on")}>
                      <input type="checkbox" checked={on} onChange={() => toggle(i.path)} />
                      <span className="wat-row-main">
                        <span className="wat-row-title">
                          <i className="wat-kind" style={{ background: KIND_COLOR[i.kind] ?? KIND_COLOR.other }} aria-hidden="true" />
                          {i.project || KIND_LABEL[i.kind] || i.kind}
                          <span className="wat-mono wat-row-kind">{KIND_LABEL[i.kind] ?? i.kind}</span>
                        </span>
                      </span>
                      <span className={cx("wat-row-age", i.staleDays >= 90 && "is-stale")}>{stale(i.staleDays)}</span>
                      <span className="wat-row-size">{formatBytes(i.bytes)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {items.length > 8 && (
              <button type="button" className="wat-link wat-more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Show the biggest 8" : `Show all ${items.length} folders`}
              </button>
            )}

            <div className="wat-actions wat-actions--sticky">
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
                  <ul className="wat-confirm-list">
                    {[...kinds.entries()].map(([k, n]) => (
                      <li key={k}>
                        <span className="wat-mono">{KIND_LABEL[k] ?? k}</span> × {n}
                      </li>
                    ))}
                    <li className="wat-confirm-note">Nothing is deleted. Restore from the Trash any time before you empty it.</li>
                  </ul>
                }
                doneLabel="Moved to Trash"
              />
            </div>
          </>
        )}
        {empty && !freed && <p className="wat-empty">No dev junk found under your code folders. Nothing to clean.</p>}
      </article>
    );
  },
});
