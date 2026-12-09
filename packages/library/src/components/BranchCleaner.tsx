import { useEffect, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "cn";
import { arr, bool, mutation, num, obj, plural, str, strs } from "../util";
import { InkCheck, Underline } from "../ink/ink";
import { Check, Lede, Page, ProjectDot, Row, RunButton, Skeleton, Title, useExiting, useSettled } from "./shared";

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
    const settled = useSettled();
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

    const rows = useExiting(branches, (b) => `${b.repo}\u0000${b.name}`);
    if (!branches.length) {
      const done = Object.keys(cleaned).length > 0;
      return (
        <Page aria-busy={!settled}>
          <header className="flex flex-col gap-1.5">
            {!settled && !done ? (
              <>
                <Skeleton w="55%" h={22} />
                <Skeleton w="75%" />
              </>
            ) : (
              <Title className="flex items-start gap-2">
                {done ? (
                  <>
                    <Check className="mt-1 size-6 shrink-0" /> All tidy
                  </>
                ) : (
                  "Nothing to tidy"
                )}
              </Title>
            )}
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
            {mergedCount ? (
              <>
                <Underline className="tabular-nums">{mergedCount}</Underline> {mergedCount === 1 ? "branch" : "branches"} to tidy
              </>
            ) : (
              "Nothing merged yet"
            )}
          </Title>
        </header>
        <div className="flex flex-col gap-6">
          {repos.map((repo, idx) => {
            const list = branches.filter((b) => b.repo === repo);
            const chosen = (picks[repo] ?? []).filter((n) => list.some((b) => b.name === n));
            const name = list[0].repoName;
            const remoteLeft = cleaned[repo] ?? [];
            return (
              <section key={repo} aria-label={name} className="flex flex-col">
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <ProjectDot name={name} />
                  <span className="min-w-0 truncate">{name}</span>
                </h2>
                <ul className="mt-1 mb-3">
                  {rows.filter((r) => r.item.repo === repo).map(({ item: b, key, gone, fresh }) => {
                    const on = chosen.includes(b.name) || (gone && !!lastRun.current?.names.includes(b.name));
                    const state = b.current ? "current" : b.merged ? "merged" : "not merged";
                    return (
                      <Row key={key} gone={gone} fresh={fresh}>
                        <label className={cn("flex items-center gap-3 py-1.5 text-[15px]", b.current && "text-muted-foreground")}>
                          <InkCheck checked={on} disabled={b.current} onChange={() => toggle(repo, b.name)} label={`${b.name}, ${state}`} />
                          <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{b.name}</span>
                          <span className={cn("shrink-0 text-sm", !b.current && !b.merged ? "font-semibold text-pen" : "text-muted-foreground")}>{state}</span>
                        </label>
                      </Row>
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
