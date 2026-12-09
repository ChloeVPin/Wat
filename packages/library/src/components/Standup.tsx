import { useEffect, useId, useMemo, useRef } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { arr, mutation, num, obj, plural, str } from "../util";
import { draw, InkBox, seedOf, Sketch, Underline } from "../ink/ink";
import { InkPlaceholder } from "../ink/ink";
import { Lede, Page, ProjectDot, RunButton, Skeleton, Title, useSettled } from "./shared";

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

const TALLY_MAX = 25;

/** Commits counted the way you would on paper: four strokes and a slash. */
function Tally({ n, seed }: { n: number; seed: number }) {
  const shown = Math.min(n, TALLY_MAX);
  const groups = Math.ceil(shown / 5);
  const width = groups * 38;
  const shapes = useMemo(() => {
    const out = [];
    for (let i = 0; i < shown; i++) {
      const g = Math.floor(i / 5), k = i % 5, x0 = g * 38 + 4;
      out.push(k < 4 ? draw.line(x0 + k * 7, 4, x0 + k * 7 - 1, 22, { seed: seed + i, roughness: 0.7, strokeWidth: 1.7 }) : draw.line(x0 - 4, 19, x0 + 25, 7, { seed: seed + i, roughness: 0.7, strokeWidth: 1.7 }));
    }
    return out;
  }, [shown, seed]);
  return (
    <span className="flex shrink-0 items-center gap-1.5" role="img" aria-label={plural(n, "commit")}>
      <svg viewBox={`0 0 ${width} 26`} width={width} height={26} className="overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} />
      </svg>
      {n > TALLY_MAX && <span className="text-sm text-muted-foreground tabular-nums">+{n - TALLY_MAX}</span>}
    </span>
  );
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
    const settled = useSettled();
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

    if (!settled && !repos.length) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2">
            <Skeleton w="50%" h={22} />
            <Skeleton w="65%" />
          </header>
          <InkPlaceholder className="h-24 w-full" />
          <InkPlaceholder className="h-12 w-full" />
        </Page>
      );
    }

    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title>
            {total ? (
              <>
                <Underline className="tabular-nums">{total}</Underline> {total === 1 ? "commit" : "commits"} since {dayLabel(since)}
              </>
            ) : (
              `No commits since ${dayLabel(since)}`
            )}
          </Title>
          {total === 0 && <Lede>A quiet day is allowed.</Lede>}
        </header>
        {total > 0 && (
          <>
            <div className="flex flex-col gap-4">
              <label className="sr-only" htmlFor={id}>
                Standup summary
              </label>
              <InkBox fill="wash" tone="var(--hl-wash)" radius={6} className="px-4 py-3">
                <textarea
                  id={id}
                  className="block max-h-96 w-full resize-none border-0 bg-transparent text-[15px] leading-relaxed text-foreground outline-none"
                  rows={Math.min(16, Math.max(4, text.split("\n").length + 1))}
                  value={text}
                  onChange={(e) => field.setValue(e.target.value)}
                  spellCheck
                />
              </InkBox>
              <RunButton label="Copy standup" action={props.action} kind="primary" primaryKey result={props.result ? mutation(props.result) : undefined} doneLabel="Copied" disabled={!text.trim()} />
            </div>
            <ul className="flex flex-col gap-2" aria-label="Commits by repo">
              {repos.map((r) => (
                <li key={r.repo || r.name} className="flex items-center gap-2.5 text-[15px]" title={r.commits.map((c) => c.subject).join("\n")}>
                  <ProjectDot name={r.name} />
                  <span className="min-w-0 flex-1 truncate font-semibold">{r.name}</span>
                  <Tally n={r.commits.length} seed={seedOf(r.repo || r.name)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Page>
    );
  },
});
