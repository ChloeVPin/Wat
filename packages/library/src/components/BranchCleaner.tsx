import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { arr, bool, mutation, num, obj, plural, str, strs } from "../util";
import { InkBox, InkCheck, Underline, FINE } from "../ink/ink";
import { Check, Lede, onToolEvent, Page, ProjectDot, ReadFailed, Row, RunButton, RunOutcome, Skeleton, Title, useExiting, useReadFailure, useRolling, useSettled, type Outcome } from "./shared";
import { Glide, later, still } from "./CommitUndo";

type B = {
  repo: string; repoName: string; name: string; merged: boolean; current: boolean; isDefault: boolean; hasRemote: boolean; staleDays: number;
  /** origin's copy is merged into the default branch there too: only those are offered for deleting on origin */
  remoteMerged: boolean;
  /** where origin is ("github.com"), to say where the second step deletes */
  originHost: string;
};

/** Where origin lives, as people call it: "GitHub", "GitLab", "Bitbucket", else its host. */
const hostName = (h: string) =>
  /(^|\.)github\.com$/i.test(h) ? "GitHub" : /(^|\.)gitlab\.com$/i.test(h) ? "GitLab" : /(^|\.)bitbucket\.org$/i.test(h) ? "Bitbucket" : h || "origin";

function readBranches(v: unknown): B[] {
  return arr(obj(v).branches)
    .map((b) => {
      const o = obj(b);
      return {
        repo: str(o.repo), repoName: str(o.repoName) || str(o.repo).split("/").pop() || "", name: str(o.name),
        merged: bool(o.merged), current: bool(o.current), isDefault: bool(o.isDefault), hasRemote: bool(o.hasRemote), staleDays: num(o.staleDays),
        remoteMerged: bool(o.remoteMerged), originHost: str(o.originHost),
      };
    })
    .filter((b) => b.repo && b.name && !b.isDefault);
}

const wait = () => new Promise((r) => setTimeout(r, 0));

/** What has been done in one repo so far: the receipt under its list. */
type Done = {
  deleted: string[];
  /** git's reasons for the ones it would not delete. */
  kept: { name: string; reason: string }[];
  /** Deleted here and still on origin: offered as the explicit second step. */
  remote: string[];
  remoteDone: boolean;
  /** what the second step deleted on origin, and what origin kept (as git_delete_branches said) */
  remoteDeleted: string[];
  remoteKept: { name: string; reason: string }[];
  /** Bumped per finished local run, so the next one gets a fresh button. */
  n: number;
  /** A finished button being rubbed out. */
  leaving: "" | "local" | "remote";
};

/** How long a finished button shows its tick before it turns into the receipt, then how long it takes to rub out. */
const BEAT = 520;
const RUB = 560;

const keptBy = (result: { data: Record<string, unknown> }) =>
  arr(result.data.skipped)
    .map((s) => ({ name: str(obj(s).name), reason: str(obj(s).reason) }))
    .filter((s) => s.name);

/** a, b and c, in mono. */
function Names({ names }: { names: string[] }) {
  return (
    <>
      {names.map((n, i) => (
        <Fragment key={n}>
          {i > 0 && (i === names.length - 1 ? " and " : ", ")}
          <span className="font-mono text-label whitespace-nowrap text-foreground/80">{n}</span>
        </Fragment>
      ))}
    </>
  );
}

/** One block under a repo's list. Comes in after an action, and is rubbed out and folds away when it leaves. */
function Fold({ out, fresh, children }: { out?: boolean; fresh?: boolean; children: ReactNode }) {
  return (
    <div className={out ? "wat-row-out" : fresh ? "wat-row-in" : undefined} aria-hidden={out || undefined} inert={out || undefined}>
      {/* the space above lives inside, so it folds away with the block */}
      <div>
        <div className="pt-3">{children}</div>
      </div>
    </div>
  );
}

export const BranchCleaner = defineComponent({
  name: "BranchCleaner",
  description:
    "The screen for cleaning up branches: branches per repo with the ones already merged into the default branch pre-selected. Deletes locally with `git branch -d` (never -D). Bind `repo` and `selected` to $variables and use them as the git_delete_branches arguments; the screen fills them in when a repo's delete button is clicked.",
  props: z.object({
    branches: z.any().optional().describe('Query("git_branches", {}, {branches: []})'),
    repo: reactive(z.string().optional().describe('$variable declared as ""')),
    selected: reactive(z.array(z.string()).optional().describe("$variable declared as []")),
    action: action().optional().describe("Action([@Run(deleteMutation), @Run(branchesQuery)])"),
    result: z.any().optional().describe("the git_delete_branches Mutation reference"),
    remoteAction: action().optional().describe("optional explicit second step, offered only for branches origin has merged too: Action([@Run(remoteDeleteMutation)]) with remote: true"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    // An empty answer and the Query's empty default look the same: "nothing" waits for the answer.
    const settled = useSettled();
    const failure = useReadFailure();
    const branches = readBranches(props.branches);
    const repoField = useStateField("repo", props.repo);
    const selField = useStateField("selected", props.selected);
    const result = mutation(props.result);
    const [picks, setPicks] = useState<Record<string, string[]>>({});
    const [done, setDone] = useState<Record<string, Done>>({});
    // The repo whose delete is running: it keeps its look (and the Enter key) until it is done.
    const [flight, setFlight] = useState("");
    const [finished, setFinished] = useState<{ repo: string; kind: "local" | "remote" }[]>([]);

    // Repos in the order they first showed up, with their names, so a repo whose last branch
    // was just deleted keeps its place and its receipt.
    const order = useRef<string[]>([]);
    const names = useRef<Record<string, string>>({});
    const hosts = useRef<Record<string, string>>({});
    for (const b of branches) {
      if (!order.current.includes(b.repo)) order.current.push(b.repo);
      names.current[b.repo] = b.repoName;
      if (b.originHost) hosts.current[b.repo] = b.originHost;
    }

    const repos = [...new Set(branches.map((b) => b.repo))];
    const key = repos.join("|");
    const seeded = useRef("");
    useEffect(() => {
      if (streaming || !branches.length || seeded.current === key) return;
      seeded.current = key;
      setPicks((cur) => {
        const next = { ...cur };
        for (const r of repos) if (!(r in next)) next[r] = branches.filter((b) => b.repo === r && b.merged && !b.current).map((b) => b.name);
        return next;
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, streaming]);

    // What the last delete on origin said it did (its result isn't a prop: heard as it finishes).
    const remoteHeard = useRef<{ repo: string; deleted: string[]; kept: { name: string; reason: string }[] } | null>(null);
    useEffect(
      () =>
        onToolEvent((e) => {
          if (e.tool !== "git_delete_branches" || !e.ok || e.args?.remote !== true || !e.data) return;
          const data = obj(e.data);
          remoteHeard.current = { repo: str(e.args.repo), deleted: strs(data.deleted), kept: keptBy({ data }) };
        }),
      [],
    );

    // What the last local run asked for, to read its result against.
    const lastRun = useRef<{ repo: string; names: string[]; remotes: string[] } | null>(null);
    const live = useRef({ result, branches });
    live.current = { result, branches };

    // A button finished: let its tick show for a beat, then it becomes a line in the receipt
    // and is rubbed out.
    useEffect(() => {
      if (!finished.length) return;
      return later(() => {
        // git said no to these: untick them rather than offer the same refusal again.
        const run = lastRun.current;
        const refused = run && finished.some((f) => f.kind === "local" && f.repo === run.repo) && live.current.result.status === "success" ? keptBy(live.current.result) : [];
        if (run && refused.length) setPicks((cur) => ({ ...cur, [run.repo]: (cur[run.repo] ?? []).filter((n) => !refused.some((k) => k.name === n)) }));
        setDone((before) => {
          let all = before;
          for (const { repo, kind } of finished) {
            const was: Done = all[repo] ?? { deleted: [], kept: [], remote: [], remoteDone: false, remoteDeleted: [], remoteKept: [], n: 0, leaving: "" };
            if (kind === "remote") {
              // The tool's own answer: what went on origin, and what origin kept and why.
              const heard = remoteHeard.current?.repo === repo ? remoteHeard.current : null;
              all = { ...all, [repo]: { ...was, remoteDone: true, remoteDeleted: heard ? heard.deleted : was.remote, remoteKept: heard?.kept ?? [], leaving: "remote" } };
              continue;
            }
            const run = lastRun.current?.repo === repo ? lastRun.current : null;
            const { result, branches } = live.current;
            const ok = !!run && result.status === "success";
            // git's own list when we have it; otherwise whatever is no longer there.
            const deleted = ok ? strs(result.data.deleted) : (run?.names ?? []).filter((n) => !branches.some((b) => b.repo === repo && b.name === n));
            const kept = ok ? keptBy(result) : [];
            const remote = (run?.remotes ?? []).filter((n) => deleted.includes(n) && !was.remote.includes(n));
            all = {
              ...all,
              [repo]: {
                ...was,
                deleted: [...was.deleted, ...deleted.filter((n) => !was.deleted.includes(n))],
                kept,
                remote: [...(was.remoteDone ? [] : was.remote), ...remote],
                remoteDone: was.remoteDone && !remote.length,
                leaving: "local",
              },
            };
          }
          return all;
        });
        setFinished([]);
      }, BEAT);
    }, [finished]);

    // Once rubbed out, a finished button is gone (and a fresh one takes its place if there is more to do).
    const leaving = Object.entries(done).filter(([, d]) => d.leaving).map(([r, d]) => `${r}:${d.leaving}`).join("|");
    useEffect(() => {
      if (!leaving) return;
      return later(() => setDone((all) => Object.fromEntries(Object.entries(all).map(([r, d]) => [r, d.leaving ? { ...d, leaving: "", n: d.leaving === "local" ? d.n + 1 : d.n } : d]))), RUB);
    }, [leaving]);

    const report = (repo: string, kind: "local" | "remote") => (o: Outcome) => {
      if (kind === "local") setFlight("");
      if (o.phase === "done") setFinished((f) => [...f, { repo, kind }]);
    };

    const rows = useExiting(branches, (b) => `${b.repo}\u0000${b.name}`);
    const touched = Object.keys(done).length > 0 || !!flight || finished.length > 0;

    const mergedCount = branches.filter((b) => b.merged && !b.current).length;
    // The count rolls down as branches go; the first count is just shown.
    const rolling = Math.round(useRolling(mergedCount, 420));
    const rolled = touched && !still() ? rolling : mergedCount;
    const deletedTotal = Object.values(done).reduce((s, d) => s + d.deleted.length, 0);
    const onOrigin = props.remoteAction ? Object.values(done).reduce((s, d) => s + (d.remoteDone ? 0 : d.remote.length), 0) : 0;

    if (!branches.length && !touched) {
      if (failure) return <ReadFailed title="Couldn't read your branches" failure={failure} />;
      // (never asked, on a screen cut off before its Query: no claim either)
      if (!settled || streaming || props.branches === undefined) {
        // Pencil lines shaped like the title and one repo's list.
        return (
          <Page aria-busy="true">
            <header className="flex flex-col gap-2.5 pt-1">
              <Skeleton w="62%" h={22} />
              <Skeleton w="48%" />
            </header>
            <div className="flex flex-col gap-3" aria-hidden="true">
              <Skeleton w="22%" h={14} />
              {[58, 46, 64].map((w) => (
                <div key={w} className="flex items-center gap-3">
                  <Skeleton w={18} h={18} />
                  <Skeleton w={`${w}%`} h={9} />
                </div>
              ))}
              <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={FINE} radius={12} className="mt-1 h-12 animate-pulse" />
            </div>
            <span className="sr-only">{streaming ? "Building the screen" : "Reading your branches"}</span>
          </Page>
        );
      }
      return (
        <Page>
          <header className="flex flex-col gap-1.5">
            <Title>Nothing to tidy</Title>
            <Lede>No branches here besides the default one.</Lede>
          </header>
        </Page>
      );
    }

    const allDone = deletedTotal > 0 && mergedCount === 0 && !flight && !finished.length;
    const toggle = (repo: string, name: string) =>
      setPicks((cur) => {
        const set = new Set(cur[repo] ?? []);
        set.has(name) ? set.delete(name) : set.add(name);
        return { ...cur, [repo]: [...set] };
      });

    const finishing = (r: string) => finished.some((f) => f.repo === r && f.kind === "local");
    const sections = order.current.filter((r) => repos.includes(r) || done[r] || flight === r || finishing(r));
    const view = sections.map((repo) => {
      const list = branches.filter((b) => b.repo === repo);
      const chosen = (picks[repo] ?? []).filter((n) => list.some((b) => b.name === n));
      const d = done[repo];
      const mergedLeft = list.some((b) => b.merged && !b.current);
      // A delete button while there is something to delete here (or one is mid-run).
      const local = !d || flight === repo || finishing(repo) || d.leaving === "local" || chosen.length > 0 || mergedLeft;
      // While it runs, the button keeps saying what it was asked to do (the rows leave before it is done).
      const asked = (flight === repo || finishing(repo)) && lastRun.current?.repo === repo ? lastRun.current.names : chosen;
      return { repo, chosen, asked, d, local };
    });
    // The yellow button, and Enter, belong to the first repo with something ticked. A running one
    // keeps them until it has been rubbed out, then they move on to the next repo.
    const primary =
      flight ||
      finished.find((f) => f.kind === "local")?.repo ||
      view.find((v) => v.d?.leaving === "local")?.repo ||
      view.find((v) => v.local && v.chosen.length > 0)?.repo ||
      "";

    const enter = "motion-safe:animate-[wat-title-in_260ms_cubic-bezier(0.2,0.7,0.2,1)_both]";
    let title: ReactNode;
    let lede = "";
    if (allDone) {
      title = "All tidy";
      lede = `Deleted ${plural(deletedTotal, "merged branch", "merged branches")}.${onOrigin ? ` Origin still has ${onOrigin} of them.` : ""}`;
    } else if (mergedCount || rolled || touched) {
      title = (
        <>
          <Underline className="tabular-nums">{rolled}</Underline> {rolled === 1 ? "branch" : "branches"} to tidy
        </>
      );
      lede = "Merged ones are ticked. Branches with work that isn't merged are left alone.";
    } else {
      title = "Nothing merged yet";
      lede = "None of these are merged, so wat leaves them all alone.";
    }

    return (
      <Page data-tone={allDone ? "ok" : "info"}>
        <Glide on={touched} clip>
          <header className="flex flex-col gap-1.5">
            {allDone ? (
              <Title key="done" className={cn("flex items-start gap-2", enter)}>
                <Check className="mt-1 size-6 shrink-0" />
                <span>{title}</span>
              </Title>
            ) : (
              <Title key="ask">{title}</Title>
            )}
            <Lede key={allDone ? "lede-done" : "lede-ask"} className={cn(allDone && enter, allDone && "[animation-delay:80ms]")}>
              {lede}
            </Lede>
          </header>
        </Glide>
        <div className="flex flex-col gap-7">
          {view.map(({ repo, chosen, asked, d, local }) => {
            const name = names.current[repo] || repo.split("/").pop() || repo;
            const isPrimary = primary === repo;
            const mine = rows.filter((r) => r.item.repo === repo);
            const remoteNames = d?.remote ?? [];
            const remote = !!props.remoteAction && remoteNames.length > 0 && (!d?.remoteDone || d.leaving === "remote");
            return (
              <section key={repo} aria-label={name} className="flex flex-col">
                <h2 className="flex items-center gap-2 text-section leading-[22px] font-bold">
                  <ProjectDot name={name} />
                  <span className="min-w-0 truncate">{name}</span>
                </h2>
                <ul className="mt-1.5">
                    {mine.map(({ item: b, key, gone, fresh }) => {
                      const on = chosen.includes(b.name) || (gone && !!lastRun.current?.names.includes(b.name));
                      const state = b.current ? "current" : b.merged ? "merged" : "not merged";
                      return (
                        <Row key={key} gone={gone} fresh={fresh}>
                          <label className={cn("flex min-h-[33px] cursor-pointer items-center gap-3 text-body", b.current && "cursor-default text-muted-foreground")}>
                            <InkCheck checked={on} disabled={b.current} onChange={() => toggle(repo, b.name)} label={`${b.name}, ${state}`} />
                            <span className={cn("min-w-0 flex-1 truncate font-mono text-label", b.current && "text-muted-foreground")}>{b.name}</span>
                            <span className={cn("shrink-0 text-label", !b.current && !b.merged ? "font-semibold text-foreground" : "text-muted-foreground")}>{state}</span>
                          </label>
                        </Row>
                      );
                    })}
                </ul>
                <Glide on={touched} clip="moving">
                  {local && (
                    <Fold key={`local-${d?.n ?? 0}`} out={d?.leaving === "local"} fresh={!!d}>
                      <RunOutcome.Provider value={report(repo, "local")}>
                        <RunButton
                          label={asked.length ? `Delete ${plural(asked.length, "branch", "branches")}` : "Nothing selected"}
                          command={asked.length ? `git branch -d ${asked.join(" ")}` : undefined}
                          action={props.action}
                          kind={isPrimary ? "primary" : "secondary"}
                          primaryKey={isPrimary}
                          block={isPrimary}
                          disabled={!asked.length}
                          confirm={`Delete ${plural(asked.length, "local branch", "local branches")}?`}
                          // Exactly what the second click deletes, and where.
                          confirmDetail={
                            <>
                              <Names names={asked} /> in {name}, on this machine only.
                            </>
                          }
                          result={lastRun.current?.repo === repo ? result : undefined}
                          doneLabel="Deleted"
                          before={async () => {
                            // On origin, only the ones origin itself has merged are offered next.
                            lastRun.current = { repo, names: chosen, remotes: branches.filter((b) => b.repo === repo && chosen.includes(b.name) && b.hasRemote && b.remoteMerged).map((b) => b.name) };
                            setFlight(repo);
                            repoField.setValue(repo);
                            selField.setValue(chosen);
                            await wait();
                          }}
                        />
                      </RunOutcome.Provider>
                    </Fold>
                  )}
                  {d && d.deleted.length > 0 && (
                    <Fold fresh>
                      <p role="status" className="flex items-center gap-2 px-1 text-body leading-[22px] font-semibold text-ok">
                        <Check />
                        {d.remoteDone && !remote
                          ? `Local branches tidy; ${d.remoteDeleted.length ? d.remoteDeleted.length : "none"} deleted on origin`
                          : `${d.deleted.length} deleted`}
                      </p>
                      {d.kept.map((k) => (
                        <p key={k.name} className="mt-1 px-1 text-label text-muted-foreground">
                          Kept <span className="font-mono text-label text-foreground/80">{k.name}</span>: {k.reason}.
                        </p>
                      ))}
                      {d.remoteDone &&
                        !remote &&
                        d.remoteKept.map((k) => (
                          <p key={`origin-${k.name}`} className="mt-1 px-1 text-label text-muted-foreground">
                            Kept <span className="font-mono text-label text-foreground/80">{k.name}</span> on origin: {k.reason}.
                          </p>
                        ))}
                    </Fold>
                  )}
                  {remote && (
                    <Fold key={`remote-${remoteNames.join(" ")}`} out={d?.leaving === "remote"} fresh>
                      <RunOutcome.Provider value={report(repo, "remote")}>
                        <RunButton
                          label={`Also delete ${plural(remoteNames.length, "merged branch", "merged branches")} on origin`}
                          command={`git push origin --delete ${remoteNames.join(" ")}`}
                          action={props.remoteAction}
                          kind="danger"
                          confirm={`Also delete ${plural(remoteNames.length, "merged branch", "merged branches")} on origin?`}
                          // It leaves this machine: say where, and that it is for everyone.
                          confirmDetail={
                            <>
                              Deletes <Names names={remoteNames} /> on {hostName(hosts.current[repo] ?? "")} for everyone, not only on this machine.
                            </>
                          }
                          doneLabel="Deleted on origin"
                          before={async () => {
                            repoField.setValue(repo);
                            selField.setValue(remoteNames);
                            await wait();
                          }}
                        />
                      </RunOutcome.Provider>
                    </Fold>
                  )}
                </Glide>
              </section>
            );
          })}
        </div>
      </Page>
    );
  },
});
