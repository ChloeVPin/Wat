import { useEffect, useId, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { arr, mutation, num, obj, plural, str } from "../util";
import { draw, InkBox, InkPlaceholder, seedOf, Sketch, Underline, PEN, STEADY } from "../ink/ink";
import { PencilMark } from "../ink/art";
import { Lede, Page, ProjectDot, ReadFailed, RunButton, Skeleton, Title, useReadFailure, useSettled } from "./shared";

type Commit = { short: string; subject: string; at: string; ins: number; del: number; branch: string };
type Repo = { repo: string; name: string; commits: Commit[] };

const when = (c: Commit) => Date.parse(c.at) || 0;

/** The day in the order it happened: each repo's commits oldest first, the repo worked on first on top. */
export function readRepos(v: unknown): Repo[] {
  return arr(obj(v).repos)
    .map((r) => {
      const o = obj(r);
      return {
        repo: str(o.repo),
        name: str(o.repoName) || str(o.repo).split("/").pop() || "",
        commits: arr(o.commits)
          .map((c) => {
            const k = obj(c);
            return { short: str(k.short) || str(k.sha).slice(0, 7), subject: str(k.subject), at: str(k.at), ins: num(k.insertions), del: num(k.deletions), branch: str(k.branch) };
          })
          .filter((c) => c.subject)
          .sort((a, b) => when(a) - when(b)),
      };
    })
    .filter((r) => r.commits.length)
    .sort((a, b) => when(a.commits[0]!) - when(b.commits[0]!));
}

/**
 * A plain first draft the user can edit; wat never sends commit contents anywhere to write it.
 * A commit that isn't on the repo's default branch yet says which branch it is on.
 */
export function draftStandup(repos: Repo[]): string {
  return repos.map((r) => `${r.name}\n${r.commits.map((c) => `- ${c.subject}${c.branch ? ` (on ${c.branch}, not merged)` : ""}`).join("\n")}`).join("\n\n");
}

const TALLY_MAX = 25;
const PITCH = 6; // between strokes
const GROUP = 31; // from one five to the next
const TALLY_H = 18;

/** Commits counted the way you would on paper: four strokes and a slash. */
function Tally({ n, seed }: { n: number; seed: number }) {
  const shown = Math.min(n, TALLY_MAX);
  const full = Math.floor(shown / 5);
  const rest = shown % 5;
  // As wide as the strokes, so the next repo follows a word-space after them.
  const width = rest ? full * GROUP + (rest - 1) * PITCH + 6 : full * GROUP - 4;
  const shapes = useMemo(() => {
    const out = [];
    for (let i = 0; i < shown; i++) {
      const g = Math.floor(i / 5), k = i % 5, x0 = g * GROUP + 3;
      out.push(
        k < 4
          ? draw.line(x0 + k * PITCH, 2, x0 + k * PITCH - 1, TALLY_H - 2, { seed: seed + i, roughness: STEADY, strokeWidth: PEN })
          : draw.line(x0 - 3, TALLY_H - 5, x0 + 4 * PITCH - 1, 5, { seed: seed + i, roughness: STEADY, strokeWidth: PEN }),
      );
    }
    return out;
  }, [shown, seed]);
  return (
    <span className="flex shrink-0 items-center gap-1.5" role="img" aria-label={plural(n, "commit")}>
      <svg viewBox={`0 0 ${width} ${TALLY_H}`} width={width} height={TALLY_H} className="overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} />
      </svg>
      {n > TALLY_MAX && <span className="text-label text-muted-foreground tabular-nums">+{n - TALLY_MAX}</span>}
    </span>
  );
}

/**
 * When a count of commits starts, by the calendar, said the same way on Home and here: "today",
 * "since yesterday", "since Wednesday", "since Dec 1". Never "yesterday" for a count that includes
 * today's commits.
 */
export function sincePhrase(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "since the last workday";
  const at = new Date(t);
  const now = new Date();
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(at)) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "since yesterday";
  if (days < 7) return `since ${at.toLocaleDateString(undefined, { weekday: "long" })}`;
  return `since ${at.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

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

    // A copy is of the text as it was then. Edit it afterwards and the button is ready to copy again
    // (a fresh button, so "Copied" never sits under words that weren't copied).
    const [copied, setCopied] = useState<string | null>(null);
    const [round, setRound] = useState(0);
    useEffect(() => {
      if (copied === null || text === copied) return;
      setCopied(null);
      setRound((r) => r + 1);
    }, [text, copied]);

    const failure = useReadFailure();
    if (failure && !repos.length) return <ReadFailed title="Couldn't read your commits" failure={failure} />;
    // Not answered yet, or never asked (a screen cut off before its Query): no "no commits" yet.
    if (!repos.length && (!settled || props.work === undefined)) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-3">
            <Skeleton w="64%" h={30} />
            <Skeleton w="50%" h={18} />
          </header>
          <InkPlaceholder className="h-[198px] w-full" />
          <InkPlaceholder className="h-12 w-full" />
        </Page>
      );
    }

    const lines = text.split("\n").length;
    return (
      <Page>
        <header className="flex flex-col gap-3">
          <Title>
            {total ? (
              <>
                <Underline className="tabular-nums">{total}</Underline> {total === 1 ? "commit" : "commits"} {sincePhrase(since)}
              </>
            ) : (
              `No commits ${sincePhrase(since)}`
            )}
          </Title>
          {total > 0 ? (
            <ul className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-body" aria-label="Commits by repo">
              {repos.map((r) => (
                <li key={r.repo || r.name} className="flex min-w-0 items-center gap-2" title={r.commits.map((c) => c.subject).join("\n")}>
                  <ProjectDot name={r.name} />
                  <span className="truncate font-semibold">{r.name}</span>
                  <Tally n={r.commits.length} seed={seedOf(r.repo || r.name)} />
                </li>
              ))}
            </ul>
          ) : (
            <Lede>A quiet day is allowed.</Lede>
          )}
        </header>
        {total > 0 && (
          <>
            <label className="sr-only" htmlFor={id}>
              Standup summary
            </label>
            {/* A ruled note: one rule per line of text, so what you type sits on the lines. */}
            <InkBox fill="wash" tone="var(--hl-wash)" radius={6} className="group px-4 py-[11px]">
              <textarea
                id={id}
                className="wat-note block max-h-[440px] min-h-[110px] w-full resize-none border-0 bg-transparent pr-6 text-body leading-[22px] text-foreground outline-none [field-sizing:content]"
                rows={Math.min(20, Math.max(5, lines))}
                value={text}
                onChange={(e) => field.setValue(e.target.value)}
                spellCheck
              />
              <PencilMark className="pointer-events-none absolute top-2.5 right-2.5 size-5 transition-opacity duration-200 group-focus-within:opacity-0" />
            </InkBox>
            <RunButton
              key={round}
              label="Copy standup"
              action={props.action}
              kind="primary"
              primaryKey
              result={props.result ? mutation(props.result) : undefined}
              doneLabel="Copied"
              disabled={!text.trim()}
              before={() => setCopied(text)}
            />
          </>
        )}
      </Page>
    );
  },
});
