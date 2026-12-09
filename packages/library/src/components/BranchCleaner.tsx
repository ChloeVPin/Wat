import { useEffect, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "cn";
import { arr, bool, mutation, num, obj, plural, str, strs } from "../util";
import { Badge } from "../ui/badge";
import { Checkbox } from "../ui/checkbox";
import { Check, Lede, Page, ProjectDot, RunButton, Skeleton, Title } from "./shared";

type B = { repo: string; repoName: string; name: string; merged: boolean; current: boolean; isDefault: boolean; hasRemote: boolean; staleDays: number };

function readBranches(v: unknown): B[] {
  return arr(obj(v).branches)
    .map((b) => {
      const o = obj(b);
      return {
        repo: str(o.repo), repoName: str(o.repoName) || str(o.repo).split("/").pop() || "", name: str(o.name),
        merged: bool(o.merged), current: bool(o.current), isDefault: bool(o.isDefault), hasRemote: bool(o.hasRemote), staleDays: num(o.staleDays),
      };
    })
    .filter((b) => b.repo && b.name && !b.isDefault);
}

const age = (d: number) => (d <= 0 ? "today" : d >= 60 ? `${Math.round(d / 30)} mo` : `${d} d`);
const wait = () => new Promise((r) => setTimeout(r, 0));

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
    remoteAction: action().optional().describe("optional explicit second step: Action([@Run(remoteDeleteMutation)]) with remote: true"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const branches = readBranches(props.branches);
    const repoField = useStateField("repo", props.repo);
    const selField = useStateField("selected", props.selected);
    const result = mutation(props.result);
    const [picks, setPicks] = useState<Record<string, string[]>>({});
    const [cleaned, setCleaned] = useState<Record<string, string[]>>({});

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

    // Remember what was deleted per repo so the remote step can be offered explicitly afterwards.
    const lastRun = useRef<{ repo: string; names: string[]; remotes: string[] } | null>(null);
    useEffect(() => {
      if (result.status !== "success" || !lastRun.current) return;
      const { repo, remotes } = lastRun.current;
      const deleted = new Set(strs(result.data.deleted));
      setCleaned((c) => ({ ...c, [repo]: remotes.filter((n) => deleted.has(n)) }));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [result.status]);

    if (!branches.length) {
      const done = Object.keys(cleaned).length > 0;
      return (
        <Page aria-busy={streaming}>
          <header className="flex flex-col gap-1.5">
            {streaming ? (
              <>
                <Skeleton w="55%" h={22} />
                <Skeleton w="75%" />
              </>
            ) : (
              <Title className="flex items-start gap-2">
                {done ? (
                  <>
                    <Check className="mt-1 size-5 shrink-0" /> All tidy.
                  </>
                ) : (
                  "No branches to clean up"
                )}
              </Title>
            )}
            {!streaming && !done && <Lede>Every repo only has its default branch, or nothing is merged yet.</Lede>}
          </header>
        </Page>
      );
    }

    const mergedCount = branches.filter((b) => b.merged && !b.current).length;
    const toggle = (repo: string, name: string) =>
      setPicks((cur) => {
        const set = new Set(cur[repo] ?? []);
        set.has(name) ? set.delete(name) : set.add(name);
        return { ...cur, [repo]: [...set] };
      });

    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title>
            <span className="tabular-nums">{mergedCount}</span> merged {mergedCount === 1 ? "branch" : "branches"} you can delete
          </Title>
          <Lede>
            Merged ones are selected. Deleting uses <span className="font-mono text-xs text-foreground">git branch -d</span>, which refuses anything with unmerged work.
          </Lede>
        </header>
        <div className="flex flex-col gap-6">
          {repos.map((repo, idx) => {
            const list = branches.filter((b) => b.repo === repo);
            const chosen = (picks[repo] ?? []).filter((n) => list.some((b) => b.name === n));
            const name = list[0].repoName;
            const remoteLeft = cleaned[repo] ?? [];
            return (
              <section key={repo} aria-label={name} className="flex flex-col">
                <h2 className="flex items-center gap-2 border-b pb-2 text-sm font-medium">
                  <ProjectDot name={name} />
                  <span className="min-w-0 truncate">{name}</span>
                  <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{chosen.length} of {list.length} selected</span>
                </h2>
                <ul className="mb-3">
                  {list.map((b) => {
                    const on = chosen.includes(b.name);
                    return (
                      <li key={b.name} className="border-b">
                        <label className={cn("flex items-center gap-3 py-2 text-sm", b.current && "text-muted-foreground")}>
                          <Checkbox checked={on} disabled={b.current} onCheckedChange={() => toggle(repo, b.name)} />
                          <span className="min-w-0 flex-1 truncate font-mono text-xs">{b.name}</span>
                          <Badge variant={b.merged && !b.current ? "secondary" : "outline"} className={cn(!(b.merged && !b.current) && "text-muted-foreground")}>
                            {b.current ? "checked out" : b.merged ? "merged" : "not merged"}
                          </Badge>
                          <span className="w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{age(b.staleDays)}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <RunButton
                    label={chosen.length ? `Delete ${plural(chosen.length, "branch", "branches")}` : "Nothing selected"}
                    command={chosen.length ? `git branch -d ${chosen.join(" ")}` : undefined}
                    action={props.action}
                    kind={idx === 0 ? "primary" : "secondary"}
                    primaryKey={idx === 0}
                    disabled={!chosen.length}
                    confirm={`Delete ${plural(chosen.length, "local branch", "local branches")} in ${name}?`}
                    result={lastRun.current?.repo === repo ? result : undefined}
                    doneLabel="Deleted"
                    before={async () => {
                      lastRun.current = { repo, names: chosen, remotes: list.filter((b) => chosen.includes(b.name) && b.hasRemote).map((b) => b.name) };
                      repoField.setValue(repo);
                      selField.setValue(chosen);
                      await wait();
                    }}
                  />
              </section>
            );
          })}
        </div>
        {Object.entries(cleaned).map(([repo, names]) =>
          names.length && props.remoteAction ? (
            <div key={repo}>
              <RunButton
                label={`Also delete ${plural(names.length, "branch", "branches")} on origin`}
                command={`git push origin --delete ${names.join(" ")}`}
                action={props.remoteAction}
                kind="danger"
                confirm={`Delete ${names.join(", ")} on the remote for everyone?`}
                doneLabel="Deleted on origin"
                before={async () => {
                  repoField.setValue(repo);
                  selField.setValue(names);
                  await wait();
                }}
              />
            </div>
          ) : null,
        )}
      </Page>
    );
  },
});
