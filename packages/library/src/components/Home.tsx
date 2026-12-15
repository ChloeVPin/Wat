import { useMemo } from "react";
import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes } from "@wat/tools/format";
import { cn } from "../cn";
import { arr, num, obj, str } from "../util";
import { draw, InkBox, Sketch, SOFT, PEN, FINE, LOOSE, STEADY } from "../ink/ink";
import { Duck, RowIcon, type RowIconKind } from "../ink/art";
import { Page, RetryButton, Skeleton, Title, useReadFailure, useSettled } from "./shared";
import { sincePhrase } from "./Standup";
import { GuideRow } from "./FieldGuide";

/** A small pencil arrow at the end of anything that opens another screen. It leans in on hover. */
function Go() {
  const shapes = useMemo(() => [draw.line(1, 7, 15, 7, { seed: 41, roughness: LOOSE, stroke: SOFT, strokeWidth: PEN }), draw.linear([[10, 2.5], [15.5, 7], [10, 11.5]], { seed: 42, roughness: STEADY, stroke: SOFT, strokeWidth: PEN })], []);
  return (
    <svg viewBox="0 0 17 14" width={17} height={14} className="wat-go shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** `failed`: what the machine said when the row's read failed (shown on hover). */
type RowProps = { icon: RowIconKind; big: string; label: string; ask: string; loading: boolean; quiet?: boolean; failed?: string };

/** One line of the machine's state. The whole row is the button that opens its screen. */
function Row({ icon, big, label, ask, loading, quiet, failed }: RowProps) {
  const trigger = useTriggerAction();
  return (
    <InkBox
      as="button"
      type="button"
      radius={12}
      weight={quiet ? FINE : PEN}
      stroke={quiet ? "var(--ink-soft)" : undefined}
      className={cn("group flex h-[54px] w-full items-center gap-4 pr-4 pl-4 text-left transition-transform duration-100 active:translate-y-px", quiet && "text-muted-foreground")}
      onClick={() => trigger(ask)}
      disabled={loading}
      aria-busy={loading || undefined}
      title={failed || undefined}
      data-wat-read-failed={failed ? "" : undefined}
      data-wat-act=""
    >
      <RowIcon kind={icon} quiet={quiet} className="size-7 shrink-0" />
      {loading ? (
        <span className="flex h-7 flex-1 items-center">
          <Skeleton w={150} h={20} />
        </span>
      ) : (
        // Keyed on what it says, so a value that arrives settles in (arrow and all) instead of popping over the pencil line.
        <span key={big + label} className="wat-settle flex min-w-0 flex-1 items-center gap-4">
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            {big && <span className="text-title leading-none font-bold tabular-nums">{big}</span>}
            <span className={cn("truncate text-body font-semibold", failed && "text-pen")}>{label}</span>
          </span>
          <Go />
        </span>
      )}
    </InkBox>
  );
}

/** "All quiet": the duck sitting on still water, a ripple under it. */
function Afloat() {
  const water = useMemo(
    () => [
      draw.curve([[-50, -3], [-44, -5], [-37, -2.6], [-29, -4.2]], { seed: 51, roughness: STEADY, stroke: SOFT, strokeWidth: PEN }),
      draw.curve([[27, -4.2], [34, -2.6], [41, -5], [48, -3], [54, -4.4]], { seed: 53, roughness: STEADY, stroke: SOFT, strokeWidth: PEN }),
      draw.curve([[-13, 6.2], [-4, 4.8], [5, 6.2], [13, 5]], { seed: 54, roughness: STEADY, stroke: SOFT, strokeWidth: FINE }),
    ],
    [],
  );
  return (
    <svg viewBox="-53 -54 110 64" className="h-[58px] w-[100px] shrink-0 overflow-visible" aria-hidden="true">
      <g className="wat-ripple">
        <Sketch shapes={water} />
      </g>
      <g className="wat-afloat">
        <Duck mood="happy" seed={21} />
      </g>
    </svg>
  );
}

/**
 * Where a row's answer is. A query that has not answered yet looks exactly like "zero", so a zero
 * waits for its own answer; one that failed says so (and isn't "clean"); one never asked (a
 * screen cut off before its Query) names the row without a claim.
 */
function useRowState(tool: string, value: unknown, some: boolean) {
  const failure = useReadFailure(tool);
  const settled = useSettled(tool);
  const failed = (!some && failure?.error) || "";
  const waiting = !settled && !some;
  return { waiting, failed, unknown: !waiting && !failed && !some && value === undefined };
}

export const Home = defineComponent({
  name: "Home",
  description:
    "The screen when nothing is broken: the machine today as four tiles (dev servers running, reclaimable disk, merged branches, commits since the last workday), and a quiet row that opens the field guide. Each opens its full screen. Pass the five Query results.",
  props: z.object({
    ports: z.any().optional().describe('Query("ports_list", {}, {ports: []})'),
    junk: z.any().optional().describe('Query("disk_junk", {}, {totalBytes: 0, items: []})'),
    branches: z.any().optional().describe('Query("git_branches", {mergedOnly: true}, {branches: []})'),
    work: z.any().optional().describe('Query("commits_since", {since: "yesterday"}, {total: 0, repos: []})'),
    guide: z.any().optional().describe('Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})'),
  }),
  component: ({ props }) => {
    const ports = arr(obj(props.ports).ports).map(obj).filter((p) => num(p.port) > 0);
    const junkAnswer = obj(props.junk);
    const junk = arr(junkAnswer.items).map(obj);
    const staleBytes = junk.filter((i) => num(i.staleDays) >= 90).reduce((s, i) => s + num(i.bytes), 0);
    const totalBytes = junk.reduce((s, i) => s + num(i.bytes), 0);
    const merged = arr(obj(props.branches).branches).map(obj).filter((b) => b.merged === true && b.current !== true && b.isDefault !== true);
    const work = obj(props.work);
    const repos = arr(work.repos).map(obj);
    const commits = num(work.total) || repos.reduce((s, r) => s + arr(r.commits).length, 0);
    const since = sincePhrase(str(work.since));
    const p = useRowState("ports_list", props.ports, ports.length > 0);
    const j = useRowState("disk_junk", props.junk, totalBytes > 0);
    const b = useRowState("git_branches", props.branches, merged.length > 0);
    const w = useRowState("commits_since", props.work, commits > 0);
    const failure = useReadFailure();
    const said = (s: { failed: string; unknown: boolean }, failed: string, unknown: string, none: string) => (s.failed ? failed : s.unknown ? unknown : none);
    return (
      <Page data-tone="info">
        <header className="flex items-end justify-between gap-3">
          <Title className="pb-1">All quiet.</Title>
          <Afloat />
        </header>
        <div className="flex flex-col gap-3">
          {/* Quiet (soft pencil) only once a row is known to be empty: a box drawn soft while it waits
              would be drawn over again in ink the moment its answer came in. */}
          <Row icon="servers" ask="what's running" big={ports.length ? String(ports.length) : ""} label={ports.length ? (ports.length === 1 ? "server running" : "servers running") : said(p, "Couldn't check servers", "Dev servers", "Nothing running")} loading={p.waiting} quiet={!p.waiting && !ports.length} failed={p.failed} />
          <Row icon="disk" ask="what's eating my disk" big={totalBytes ? formatBytes(staleBytes || totalBytes) : ""} label={totalBytes ? (staleBytes ? "of old junk" : "of build junk") : said(j, "Couldn't measure the disk", "Disk", "Disk is clean")} loading={j.waiting} quiet={!j.waiting && !totalBytes} failed={j.failed} />
          <Row icon="branches" ask="which branches can I delete" big={merged.length ? String(merged.length) : ""} label={merged.length ? (merged.length === 1 ? "merged branch to tidy" : "merged branches to tidy") : said(b, "Couldn't read branches", "Branches", "Branches are tidy")} loading={b.waiting} quiet={!b.waiting && !merged.length} failed={b.failed} />
          {/* (said by the calendar, as the standup says it: a count since yesterday includes today's) */}
          <Row icon="commits" ask="what did I do yesterday" big={commits ? String(commits) : ""} label={commits ? `${commits === 1 ? "commit" : "commits"} ${since}` : said(w, "Couldn't read commits", "Recent commits", `No commits ${since}`)} loading={w.waiting} quiet={!w.waiting && !commits} failed={w.failed} />
          {/* Soft: not a problem to fix. There from day one. */}
          <GuideRow guide={props.guide} />
        </div>
        {failure && (p.failed || j.failed || b.failed || w.failed) && <RetryButton failure={failure} small />}
      </Page>
    );
  },
});

export const Choice = defineComponent({
  name: "Choice",
  description: "One interpretation of an ambiguous request. `ask` is the precise question wat should answer if the user picks it.",
  props: z.object({
    label: z.string().describe('"Undo my last commit"'),
    detail: z.string().describe("one line saying what the user will get"),
    ask: z.string().describe("the unambiguous question to run"),
  }),
  component: ({ props }) => {
    const trigger = useTriggerAction();
    const streaming = useIsStreaming();
    const detail = str(props.detail);
    return (
      <li>
        <InkBox
          as="button"
          type="button"
          radius={12}
          className="group flex min-h-[54px] w-full flex-col justify-center gap-0.5 px-4 py-3 text-left transition-[translate,opacity] duration-200 active:translate-y-px disabled:opacity-50"
          disabled={streaming || !str(props.ask)}
          onClick={() => trigger(str(props.ask))}
          data-wat-act=""
        >
          <span className="flex items-center justify-between gap-4">
            <span className="min-w-0 text-body leading-snug font-bold">{str(props.label, "…")}</span>
            <Go />
          </span>
          {detail && <span className="text-label leading-snug text-pretty text-muted-foreground">{detail}</span>}
        </InkBox>
      </li>
    );
  },
});

export const Chooser = defineComponent({
  name: "Chooser",
  description:
    "The screen when the request could mean two or three different things. Never guess and never answer in prose: offer the interpretations as big buttons.",
  props: z.object({
    question: z.string().describe('"Which one did you mean?" style, specific to the request'),
    choices: z.array(Choice.ref).optional().describe("2-3 choices"),
  }),
  component: ({ props, renderNode }) => (
    <Page>
      <Title>{str(props.question) || <Skeleton w="60%" h={22} />}</Title>
      <ul className="flex flex-col gap-3">{renderNode(arr(props.choices))}</ul>
    </Page>
  ),
});
