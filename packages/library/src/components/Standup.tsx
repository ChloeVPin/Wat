import { useEffect, useId, useRef } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { arr, mutation, num, obj, plural, str } from "../util";
import { ProjectDot, RunButton, Skeleton } from "./shared";

type Repo = { repo: string; name: string; commits: { short: string; subject: string; at: string; ins: number; del: number }[] };

function readRepos(v: unknown): Repo[] {
  return arr(obj(v).repos)
    .map((r) => {
      const o = obj(r);
      return {
        repo: str(o.repo),
        name: str(o.repoName) || str(o.repo).split("/").pop() || "",
        commits: arr(o.commits)
          .map((c) => {
            const k = obj(c);
            return { short: str(k.short) || str(k.sha).slice(0, 7), subject: str(k.subject), at: str(k.at), ins: num(k.insertions), del: num(k.deletions) };
          })
          .filter((c) => c.subject),
      };
    })
    .filter((r) => r.commits.length);
}

/** A plain first draft the user can edit; wat never sends commit contents anywhere to write it. */
export function draftStandup(repos: Repo[]): string {
  return repos.map((r) => `${r.name}\n${r.commits.map((c) => `- ${c.subject}`).join("\n")}`).join("\n\n");
}

const dayLabel = (iso: string) => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "the last workday";
  const days = Math.round((Date.now() - t) / 86400000);
  if (days <= 1) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, { weekday: "long" });
};

export const Standup = defineComponent({
  name: "Standup",
  description:
    "The screen for \"what did I do yesterday\": commits since the last workday grouped by repo, an editable summary on top, and a copy button. Bind `summary` to a $variable (declared as \"\") and copy that same variable.",
  props: z.object({
    work: z.any().optional().describe('Query("commits_since", {since: "yesterday"}, {total: 0, repos: []})'),
    summary: reactive(z.string().optional().describe("$variable for the editable summary; declare it as \"\"")),
    action: action().optional().describe('@Run(copy) where copy = Mutation("clipboard_copy", {text: $summary})'),
    result: z.any().optional().describe("the clipboard_copy Mutation reference"),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const repos = readRepos(props.work);
    const field = useStateField("summary", props.summary);
    const text = str(field.value);
    const id = useId();
    const total = repos.reduce((s, r) => s + r.commits.length, 0);
    const since = str(obj(props.work).since);

    const seeded = useRef(false);
    useEffect(() => {
      if (seeded.current || streaming || !repos.length) return;
      seeded.current = true;
      if (!text) field.setValue(draftStandup(repos));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [repos.length, streaming]);

    if (streaming && !repos.length) {
      return (
        <article className="wat-standup" aria-busy="true">
          <header className="wat-head">
            <Skeleton w="50%" h={22} />
          </header>
          <span className="wat-skel" style={{ height: 96, width: "100%" }} />
        </article>
      );
    }

    return (
      <article className="wat-standup">
        <header className="wat-head">
          <h1 className="wat-title">
            {total ? (
              <>
                <span className="wat-title-num">{total}</span> {total === 1 ? "commit" : "commits"} since {dayLabel(since)}
              </>
            ) : (
              `No commits since ${dayLabel(since)}`
            )}
          </h1>
          {total > 0 && <p className="wat-lede">Across {plural(repos.length, "repo")}. Edit the summary, then copy it.</p>}
        </header>
        {total > 0 ? (
          <>
            <label className="wat-sr" htmlFor={id}>
              Standup summary
            </label>
            <textarea id={id} className="wat-textarea" rows={Math.min(12, Math.max(4, text.split("\n").length + 1))} value={text} onChange={(e) => field.setValue(e.target.value)} spellCheck />
            <div className="wat-actions">
              <RunButton label="Copy standup" action={props.action} kind="primary" primaryKey result={props.result ? mutation(props.result) : undefined} doneLabel="Copied" disabled={!text.trim()} />
            </div>
            <div className="wat-groups">
              {repos.map((r) => (
                <section key={r.repo || r.name} aria-label={r.name}>
                  <h2 className="wat-group-title">
                    <ProjectDot name={r.name} />
                    {r.name}
                    <span className="wat-group-n">{r.commits.length}</span>
                  </h2>
                  <ul className="wat-commits">
                    {r.commits.map((c) => (
                      <li key={c.short + c.subject}>
                        <span className="wat-mono wat-commit-sha">{c.short}</span>
                        <span className="wat-commit-subject">{c.subject}</span>
                        {(c.ins > 0 || c.del > 0) && (
                          <span className="wat-mono wat-commit-stat">
                            <span className="is-add">+{c.ins}</span> <span className="is-del">−{c.del}</span>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        ) : (
          <p className="wat-empty">Nothing committed under your code folders in that window. A quiet day is allowed.</p>
        )}
      </article>
    );
  },
});
