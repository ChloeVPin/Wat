import { defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes } from "@wat/tools/format";
import { arr, num, obj, plural, str } from "../util";
import { ProjectDot, Skeleton } from "./shared";

type TileProps = { label: string; ask: string; big: string; unit?: string; loading: boolean; quiet?: boolean; children?: React.ReactNode };

function Tile({ label, ask, big, unit, loading, quiet, children }: TileProps) {
  const trigger = useTriggerAction();
  return (
    <button type="button" className="wat-tile-home" data-quiet={quiet || undefined} onClick={() => trigger(ask)} aria-label={`${label}: ${big} ${unit ?? ""}. Open.`}>
      <span className="wat-home-label">{label}</span>
      {loading ? (
        <Skeleton w={64} h={34} />
      ) : (
        <span className="wat-home-big">
          {big}
          {unit && <span className="wat-home-unit">{unit}</span>}
        </span>
      )}
      <span className="wat-home-detail">{loading ? <Skeleton w="70%" /> : children}</span>
    </button>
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
    const [size, unit] = formatBytes(staleBytes || totalBytes).split(" ");

    return (
      <article className="wat-home" data-tone="info">
        <header className="wat-head">
          <h1 className="wat-title">Your machine today</h1>
          <p className="wat-lede">Nothing just failed. Here's what's lying around.</p>
        </header>
        <div className="wat-home-grid">
          <Tile label="Dev servers" ask="what's running" big={String(ports.length)} unit={ports.length === 1 ? "running" : "running"} loading={loading && !ports.length} quiet={!ports.length}>
            {ports.length ? (
              <span className="wat-home-list">
                {ports.slice(0, 3).map((p) => (
                  <span key={num(p.port)}>
                    <span className="wat-mono">:{num(p.port)}</span> <ProjectDot name={str(p.project)} />
                    {str(p.project) || "unknown"}
                  </span>
                ))}
                {ports.length > 3 && <span>and {ports.length - 3} more</span>}
              </span>
            ) : (
              "No ports in use."
            )}
          </Tile>
          <Tile label="Disk to reclaim" ask="what's eating my disk" big={size} unit={unit} loading={loading && !junk.length} quiet={!totalBytes}>
            {totalBytes
              ? staleBytes
                ? `in ${plural(junk.filter((i) => num(i.staleDays) >= 90).length, "folder")} untouched for 90+ days`
                : `across ${plural(junk.length, "folder")}, all recently used`
              : "No dev junk found."}
          </Tile>
          <Tile label="Merged branches" ask="which branches can I delete" big={String(merged.length)} unit="to delete" loading={loading && !merged.length} quiet={!merged.length}>
            {merged.length ? `already merged, in ${plural(mergedRepos.size, "repo")}` : "Every branch is still in play."}
          </Tile>
          <Tile label="Yesterday" ask="what did I do yesterday" big={String(commits)} unit={commits === 1 ? "commit" : "commits"} loading={loading && !commits} quiet={!commits}>
            {commits ? (
              <span className="wat-home-list">
                {repos.slice(0, 3).map((r) => (
                  <span key={str(r.repo)}>
                    <ProjectDot name={str(r.repoName)} />
                    {str(r.repoName)} <span className="wat-home-n">{arr(r.commits).length}</span>
                  </span>
                ))}
              </span>
            ) : (
              "No commits since the last workday."
            )}
          </Tile>
        </div>
      </article>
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
        <button type="button" className="wat-choice" disabled={streaming || !str(props.ask)} onClick={() => trigger(str(props.ask))}>
          <span className="wat-choice-label">{str(props.label, "…")}</span>
          <span className="wat-choice-detail">{str(props.detail)}</span>
        </button>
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
    <article className="wat-chooser">
      <header className="wat-head">
        <h1 className="wat-title">{str(props.question) || <Skeleton w="60%" h={22} />}</h1>
      </header>
      <ul className="wat-choices">{renderNode(arr(props.choices))}</ul>
    </article>
  ),
});
