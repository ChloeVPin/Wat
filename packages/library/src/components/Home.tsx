import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes } from "@wat/tools/format";
import { cn } from "cn";
import { GitBranchIcon, HardDriveIcon, HistoryIcon, ServerIcon, type LucideIcon } from "lucide-react";
import { arr, num, obj, plural, str } from "../util";
import { InkBox } from "../ink/ink";
import { Duck } from "../ink/art";
import { Page, Skeleton, Title } from "./shared";

type RowProps = { icon: LucideIcon; big: string; label: string; ask: string; loading: boolean; quiet?: boolean; children?: React.ReactNode };

/** One line of the machine's state. The whole row is the button that opens its screen. */
function Row({ icon: Icon, big, label, ask, loading, quiet }: RowProps) {
  const trigger = useTriggerAction();
  return (
    <InkBox as="button" type="button" radius={12} weight={quiet ? 1.1 : 1.6} stroke={quiet ? "var(--ink-soft)" : undefined} className={cn("flex w-full items-center gap-4 px-4 py-3 text-left transition-transform duration-100 active:translate-y-px", quiet && "text-muted-foreground")} onClick={() => trigger(ask)} disabled={loading}>
      <Icon className="wat-wobble size-7 shrink-0" strokeWidth={1.6} aria-hidden="true" />
      {loading ? (
        <Skeleton w={150} h={22} />
      ) : (
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          {big && <span className="text-[28px] leading-none font-extrabold tabular-nums">{big}</span>}
          <span className="truncate text-[17px] font-semibold">{label}</span>
        </span>
      )}
    </InkBox>
  );
}

export const Home = defineComponent({
  name: "Home",
  description:
    "The screen when nothing is broken: the machine today as four tiles (dev servers running, reclaimable disk, merged branches, yesterday's commits). Each tile opens its full screen. Pass the four Query results.",
  props: z.object({
    ports: z.any().optional().describe('Query("ports_list", {}, {ports: []})'),
    junk: z.any().optional().describe('Query("disk_junk", {}, {totalBytes: 0, items: []})'),
    branches: z.any().optional().describe('Query("git_branches", {mergedOnly: true}, {branches: []})'),
    work: z.any().optional().describe('Query("commits_since", {since: "yesterday"}, {total: 0, repos: []})'),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const ports = arr(obj(props.ports).ports).map(obj).filter((p) => num(p.port) > 0);
    const junk = arr(obj(props.junk).items).map(obj);
    const staleBytes = junk.filter((i) => num(i.staleDays) >= 90).reduce((s, i) => s + num(i.bytes), 0);
    const totalBytes = junk.reduce((s, i) => s + num(i.bytes), 0);
    const merged = arr(obj(props.branches).branches).map(obj).filter((b) => b.merged === true && b.current !== true && b.isDefault !== true);
    const work = obj(props.work);
    const repos = arr(work.repos).map(obj);
    const commits = num(work.total) || repos.reduce((s, r) => s + arr(r.commits).length, 0);
    const mergedRepos = new Set(merged.map((b) => str(b.repoName)));
    // A query that has not answered yet is indistinguishable from "zero" in the data, so
    // only show skeletons while the screen itself is still being written.
    const loading = streaming;
    const staleCount = junk.filter((i) => num(i.staleDays) >= 90).length;
    return (
      <Page data-tone="info">
        <header className="flex items-end justify-between gap-3">
          <Title>All quiet.</Title>
          <svg viewBox="-40 -60 90 64" className="h-14 w-20 shrink-0" aria-hidden="true">
            <Duck mood="happy" seed={21} />
          </svg>
        </header>
        <div className="flex flex-col gap-3">
          <Row icon={ServerIcon} ask="what's running" big={ports.length ? String(ports.length) : ""} label={ports.length ? (ports.length === 1 ? "server running" : "servers running") : "Nothing running"} loading={loading && !ports.length} quiet={!ports.length} />
          <Row icon={HardDriveIcon} ask="what's eating my disk" big={totalBytes ? formatBytes(staleBytes || totalBytes) : ""} label={totalBytes ? (staleBytes ? "of old junk" : "of build junk") : "Disk is clean"} loading={loading && !junk.length} quiet={!totalBytes} />
          <Row icon={GitBranchIcon} ask="which branches can I delete" big={merged.length ? String(merged.length) : ""} label={merged.length ? (merged.length === 1 ? "merged branch to tidy" : "merged branches to tidy") : "Branches are tidy"} loading={loading && !merged.length} quiet={!merged.length} />
          <Row icon={HistoryIcon} ask="what did I do yesterday" big={commits ? String(commits) : ""} label={commits ? (commits === 1 ? "commit yesterday" : "commits yesterday") : "No commits yesterday"} loading={loading && !commits} quiet={!commits} />
        </div>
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
    return (
      <li>
        <InkBox as="button" type="button" radius={12} className="flex w-full flex-col gap-0.5 px-4 py-3 text-left transition-transform duration-100 active:translate-y-px disabled:opacity-50" disabled={streaming || !str(props.ask)} onClick={() => trigger(str(props.ask))}>
          <span className="text-[17px] font-bold">{str(props.label, "…")}</span>
          <span className="text-sm text-muted-foreground">{str(props.detail)}</span>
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
