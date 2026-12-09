import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes } from "@wat/tools/format";
import { ChevronRightIcon, GitBranchIcon, HardDriveIcon, HistoryIcon, ServerIcon, type LucideIcon } from "lucide-react";
import { arr, num, obj, plural, str } from "../util";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../ui/item";
import { Lede, Page, ProjectDot, Skeleton, Title } from "./shared";

type RowProps = { icon: LucideIcon; title: string; ask: string; loading: boolean; quiet?: boolean; children?: React.ReactNode };

/** One line of the machine's state. The whole row is the button that opens its screen. */
function Row({ icon: Icon, title, ask, loading, quiet, children }: RowProps) {
  const trigger = useTriggerAction();
  return (
    <Item asChild size="sm" className="px-2 text-left hover:bg-accent/60">
      <button type="button" onClick={() => trigger(ask)} disabled={loading}>
        <ItemMedia variant="icon" className={quiet ? "text-muted-foreground" : undefined}>
          <Icon />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemTitle className={quiet ? "font-normal text-muted-foreground" : undefined}>{loading ? <Skeleton w={140} h={14} /> : title}</ItemTitle>
          <ItemDescription className="line-clamp-1">{loading ? <Skeleton w={200} /> : children}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </ItemActions>
      </button>
    </Item>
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
        <header className="flex flex-col gap-1.5">
          <Title>Nothing just failed</Title>
          <Lede>Here's what is lying around on this machine.</Lede>
        </header>
        <ItemGroup className="-mx-2">
          <Row icon={ServerIcon} ask="what's running" title={ports.length ? `${plural(ports.length, "dev server")} running` : "No dev servers running"} loading={loading && !ports.length} quiet={!ports.length}>
            {ports.length ? (
              <span className="inline-flex gap-3">
                {ports.slice(0, 3).map((p) => (
                  <span key={num(p.port)} className="inline-flex items-center gap-1.5">
                    <ProjectDot name={str(p.project)} />
                    {str(p.project) || "unknown"} <span className="font-mono text-xs">{num(p.port)}</span>
                  </span>
                ))}
              </span>
            ) : (
              "No ports in use."
            )}
          </Row>
          <ItemSeparator />
          <Row icon={HardDriveIcon} ask="what's eating my disk" title={totalBytes ? `${formatBytes(staleBytes || totalBytes)} to reclaim` : "Disk is clean"} loading={loading && !junk.length} quiet={!totalBytes}>
            {totalBytes ? (staleBytes ? `${plural(staleCount, "folder")} untouched for 90+ days` : `${plural(junk.length, "folder")}, all recently used`) : "No dev junk found."}
          </Row>
          <ItemSeparator />
          <Row icon={GitBranchIcon} ask="which branches can I delete" title={merged.length ? `${plural(merged.length, "merged branch", "merged branches")} to delete` : "No merged branches"} loading={loading && !merged.length} quiet={!merged.length}>
            {merged.length ? `Already merged, across ${plural(mergedRepos.size, "repo")}` : "Every branch is still in play."}
          </Row>
          <ItemSeparator />
          <Row icon={HistoryIcon} ask="what did I do yesterday" title={commits ? `${plural(commits, "commit")} yesterday` : "No commits yesterday"} loading={loading && !commits} quiet={!commits}>
            {commits ? (
              <span className="inline-flex gap-3">
                {repos.slice(0, 3).map((r) => (
                  <span key={str(r.repo)} className="inline-flex items-center gap-1.5">
                    <ProjectDot name={str(r.repoName)} />
                    {str(r.repoName)} <span className="tabular-nums">{arr(r.commits).length}</span>
                  </span>
                ))}
              </span>
            ) : (
              "Nothing since the last workday."
            )}
          </Row>
        </ItemGroup>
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
        <Item asChild variant="outline" size="sm" className="w-full text-left hover:bg-accent/60">
          <button type="button" disabled={streaming || !str(props.ask)} onClick={() => trigger(str(props.ask))}>
            <ItemContent>
              <ItemTitle>{str(props.label, "…")}</ItemTitle>
              <ItemDescription>{str(props.detail)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </ItemActions>
          </button>
        </Item>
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
      <ul className="flex flex-col gap-2">{renderNode(arr(props.choices))}</ul>
    </Page>
  ),
});
