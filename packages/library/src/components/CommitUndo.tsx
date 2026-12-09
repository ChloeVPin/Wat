import { useRef } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { timeAgo } from "@wat/tools/format";
import { cn } from "cn";
import { arr, bool, mutation, nodes, obj, oneOf, str } from "../util";
import { Badge } from "../ui/badge";
import { Item, ItemContent, ItemDescription, ItemTitle } from "../ui/item";
import { Skeleton as UiSkeleton } from "../ui/skeleton";
import { Check, Lede, Page, RunButton, Skeleton, Title } from "./shared";
import { Notice } from "./basics";

const EFFECTS = ["keep-staged", "keep-unstaged", "message-only", "discard", "revert"] as const;
type Effect = (typeof EFFECTS)[number];

/** Where the commit's changes end up: the thing people are actually afraid of losing. */
const FATE: Record<Effect, string> = {
  "keep-staged": "Commit goes away. Every change stays, staged and ready to recommit.",
  "keep-unstaged": "Commit goes away. Changes stay in your files, unstaged.",
  "message-only": "Commit stays. Only its message changes.",
  discard: "Commit and its changes leave your files. A backup ref keeps them recoverable.",
  revert: "History is kept. A new commit reverses this one, safe for a branch others pulled.",
};

export const UndoOption = defineComponent({
  name: "UndoOption",
  description:
    "One way to undo, shown as a visual choice with a preview of where the changes end up. effect: keep-staged (reset --soft), keep-unstaged (reset --mixed), message-only (amend), discard (git_discard_last, needs confirm), revert (git_revert, for pushed commits).",
  props: z.object({
    label: z.string(),
    effect: z.enum(EFFECTS),
    command: z.string().describe("equivalent git command"),
    action: action(),
    result: z.any().optional().describe("the Mutation reference this option runs"),
    recommended: z.boolean().optional().describe("true for the single safest option; list it first"),
    confirm: z.string().optional(),
    doneLabel: z.string().optional(),
  }),
  component: ({ props }) => {
    const effect = oneOf(props.effect, EFFECTS, "keep-staged");
    const recommended = bool(props.recommended);
    return (
      <li className="flex flex-col gap-1">
        {mutation(props.result).status !== "success" && <p className="text-sm text-muted-foreground">{FATE[effect]}</p>}
        <RunButton
          label={str(props.label, "…")}
          command={str(props.command)}
          action={props.action}
          kind={effect === "discard" ? "danger" : recommended ? "primary" : "secondary"}
          result={props.result ? mutation(props.result) : undefined}
          confirm={str(props.confirm) || (effect === "discard" ? "Discard these changes? A backup ref is saved first." : undefined)}
          doneLabel={str(props.doneLabel) || undefined}
          primaryKey={recommended}
        />
      </li>
    );
  },
});

type CommitRow = { sha: string; short: string; subject: string; at: string; pushed: boolean; files: { path: string; status: string; secret: boolean }[] };

function readCommits(v: unknown): CommitRow[] {
  return arr(obj(v).commits)
    .map((c) => {
      const o = obj(c);
      return {
        sha: str(o.sha),
        short: str(o.short) || str(o.sha).slice(0, 7),
        subject: str(o.subject),
        at: str(o.at),
        pushed: bool(o.pushed),
        files: arr(o.files)
          .map((f) => ({ path: str(obj(f).path), status: str(obj(f).status, "M"), secret: bool(obj(f).secret) }))
          .filter((f) => f.path),
      };
    })
    .filter((c) => c.sha);
}

const list = (names: string[]) =>
  names.length <= 1 ? names[0] ?? "" : names.length === 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;

export const CommitUndo = defineComponent({
  name: "CommitUndo",
  description:
    "The screen for undoing or fixing the last commit. Pass the git_log Query result; the screen itself shows the timeline, the files, pushed/not-pushed, and warns about secret-looking files. Offer 2-4 UndoOptions, safest first.",
  props: z.object({
    log: z.any().optional().describe('result of Query("git_log", {repo, n: 5}, {commits: []})'),
    options: z.array(UndoOption.ref).optional(),
    notes: z.array(Notice.ref).optional(),
  }),
  component: ({ props, renderNode }) => {
    const streaming = useIsStreaming();
    const log = obj(props.log);
    const commits = readCommits(props.log);
    const options = nodes(props.options, "UndoOption");
    const notes = nodes(props.notes, "Notice");

    // The commit we were asked about. Once it is undone the log no longer contains it,
    // so remember it to keep showing what happened.
    const targetRef = useRef<CommitRow | null>(null);
    if (!targetRef.current && commits[0]) targetRef.current = commits[0];
    const target = targetRef.current;

    const doneOption = options.find((o) => mutation(o.props.result).status === "success");
    const stillThere = !!target && commits.some((c) => c.sha === target.sha);
    const doneEffect = doneOption ? oneOf(doneOption.props.effect, EFFECTS, "keep-staged") : null;
    const undone = !!doneOption && (doneEffect === "message-only" || doneEffect === "revert" || !stillThere);

    if (!target) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2">
            <Skeleton w="70%" h={22} />
            <Skeleton w="50%" />
          </header>
          <UiSkeleton className="h-28 w-full" />
          <UiSkeleton className="h-9 w-full" />
          <span className="sr-only">{streaming ? "Building the screen" : "Reading the last commits"}</span>
        </Page>
      );
    }

    const secrets = target.files.filter((f) => f.secret).map((f) => f.path);
    const upstream = str(log.upstream);
    const branch = str(log.branch);

    let title: string;
    let lede: string;
    if (undone) {
      title =
        doneEffect === "message-only" ? "Message fixed." : doneEffect === "revert" ? "Reverted with a new commit." : doneEffect === "discard" ? "Commit discarded." : "Commit undone.";
      lede =
        doneEffect === "discard"
          ? "A backup ref holds the old commit if you want it back."
          : doneEffect === "keep-staged"
            ? "Every change is still here, staged."
            : doneEffect === "keep-unstaged"
              ? "Every change is still in your files."
              : "";
    } else if (secrets.length) {
      title = `Your last commit includes ${list(secrets)}.`;
      lede = target.pushed
        ? `It was pushed to ${upstream || "the remote"}. Treat those keys as leaked: rotate them, then fix the history.`
        : "It hasn't been pushed. Nothing has left this machine.";
    } else {
      title = "Undo your last commit";
      lede = target.pushed
        ? `It's already on ${upstream || "the remote"}, so rewriting it would break anyone who pulled. Reverting is the safe way.`
        : "It hasn't been pushed, so it can be undone without anyone noticing.";
    }

    const rest = commits.filter((c) => c.sha !== target.sha).slice(0, 5);

    const gone = undone && doneEffect !== "message-only" && doneEffect !== "revert";
    return (
      <Page data-tone={undone ? "ok" : secrets.length ? "bad" : "info"}>
        <header className="flex flex-col gap-1.5">
          <Title aria-live="polite" className="flex items-start gap-2">
            {undone && <Check className="mt-1 size-5 shrink-0" />}
            {title}
          </Title>
          {lede && <Lede className={cn(!undone && secrets.length > 0 && target.pushed && "text-destructive")}>{lede}</Lede>}
        </header>

        <ol className="flex flex-col" aria-label={`Recent commits on ${branch || "this branch"}`}>
          <Item asChild variant="outline" size="sm" className={cn("items-start", gone && "border-dashed opacity-60")}>
            <li>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full">
                  <span className={cn("truncate", gone && "line-through")}>{target.subject}</span>
                  <Badge variant={target.pushed ? "secondary" : "outline"} className="ml-auto">{gone ? "undone" : target.pushed ? "pushed" : "not pushed"}</Badge>
                </ItemTitle>
                <ItemDescription className="text-xs">
                  <span className="font-mono">{target.short}</span>, {timeAgo(target.at)}
                  {branch && <> on <span className="font-mono">{branch}</span></>}
                </ItemDescription>
                {target.files.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1 border-t pt-2" aria-label="Files in this commit">
                    {target.files.slice(0, 8).map((f) => (
                      <li key={f.path} className="flex items-center gap-2 text-xs">
                        <span className={cn("w-3 font-mono font-semibold", f.status === "A" ? "text-ok" : f.status === "D" ? "text-destructive" : "text-muted-foreground")} aria-label={statusWord(f.status)}>
                          {f.status}
                        </span>
                        <span className={cn("truncate font-mono", f.secret ? "font-semibold text-foreground" : "text-muted-foreground")}>{f.path}</span>
                        {f.secret && !undone && <Badge variant="destructive" className="ml-auto">secrets</Badge>}
                      </li>
                    ))}
                    {target.files.length > 8 && <li className="text-xs text-muted-foreground">and {target.files.length - 8} more</li>}
                  </ul>
                )}
              </ItemContent>
            </li>
          </Item>
          {rest.map((c) => (
            <li key={c.sha} className="flex items-baseline gap-3 border-b px-4 py-2 text-sm last:border-b-0">
              <span className="font-mono text-xs text-muted-foreground">{c.short}</span>
              <span className="min-w-0 flex-1 truncate">{c.subject}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(c.at)}</span>
            </li>
          ))}
        </ol>

        {notes.length > 0 && <div className="flex flex-col gap-2">{renderNode(notes)}</div>}

        {options.length > 0 ? (
          <ul className="flex flex-col gap-4" aria-label="Ways to undo">
            {renderNode(undone && doneOption ? [doneOption] : options)}
          </ul>
        ) : streaming ? (
          <UiSkeleton className="h-9 w-full" aria-hidden="true" />
        ) : null}
      </Page>
    );
  },
});

const statusWord = (s: string) => (s === "A" ? "added" : s === "D" ? "deleted" : s === "R" ? "renamed" : "modified");
