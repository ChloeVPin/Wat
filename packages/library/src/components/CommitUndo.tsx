import { useEffect, useRef, useState } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { timeAgo } from "@wat/tools/format";
import { cn } from "cn";
import { arr, bool, mutation, nodes, obj, oneOf, str } from "../util";
import { InkBox, PenCircle, RED, Strike } from "../ink/ink";
import { InkPlaceholder } from "../ink/ink";
import { Check, Lede, Page, RunButton, RunOutcome, Skeleton, Title, type Outcome } from "./shared";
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
        <span className="sr-only">{FATE[effect]}</span>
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

    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const doneOption = outcome?.phase === "done" ? options.find((o) => str(o.props.label) === outcome.label) : undefined;
    const stillThere = !!target && commits.some((c) => c.sha === target.sha);
    const doneEffect = doneOption ? oneOf(doneOption.props.effect, EFFECTS, "keep-staged") : null;
    const undone = !!doneOption && (doneEffect === "message-only" || doneEffect === "revert" || !stillThere);

    // An undone commit is struck through, then peeled off the stack, leaving the one before it
    // on top: which is exactly where the branch now points.
    const leaving = undone && doneEffect !== "message-only" && doneEffect !== "revert";
    const [peeled, setPeeled] = useState(false);
    useEffect(() => {
      if (!leaving) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const t = setTimeout(() => setPeeled(true), reduced ? 0 : 1500);
      return () => clearTimeout(t);
    }, [leaving]);

    if (!target) {
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2">
            <Skeleton w="70%" h={22} />
            <Skeleton w="50%" />
          </header>
          <InkPlaceholder className="h-28 w-full" />
          <InkPlaceholder className="h-12 w-full" />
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
        ? `It was pushed to ${upstream || "the remote"}, so treat those keys as leaked and rotate them. Then stop tracking the files; they stay on your disk.`
        : "Not pushed yet, so nothing has left this machine.";
    } else {
      title = "Undo your last commit";
      lede = target.pushed
        ? `It's already on ${upstream || "the remote"}, so rewriting it would break anyone who pulled. Reverting is the safe way.`
        : "It hasn't been pushed, so it can be undone without anyone noticing.";
    }

    const rest = commits.filter((c) => c.sha !== target.sha).slice(0, 5);

    const gone = undone && doneEffect !== "message-only" && doneEffect !== "revert";
    return (
      <RunOutcome.Provider value={setOutcome}>
      <Page data-tone={undone ? "ok" : secrets.length ? "bad" : "info"}>
        <header className="flex flex-col gap-1.5">
          <Title aria-live="polite" className="flex items-start gap-2">
            {undone && <Check className="mt-1 size-6 shrink-0" />}
            {title}
          </Title>
          {lede && <Lede className={cn(!undone && secrets.length > 0 && target.pushed && "text-destructive")}>{lede}</Lede>}
        </header>

        {/* The commit as a note stuck on the page, with the ones before it peeking out behind. */}
        {gone && peeled ? (
          <div className="relative isolate mx-3 mt-1 mb-3" aria-label={`Now on top of ${branch || "this branch"}`}>
            {rest.slice(1, 3).map((c, i) => (
              <InkBox key={c.sha} stroke="var(--ink-soft)" weight={1.1} radius={6} className="absolute inset-0" style={{ transform: `translate(${(i + 1) * 7}px, ${(i + 1) * 7}px) rotate(${i ? 1.2 : -0.6}deg)`, zIndex: -1 - i }} aria-hidden="true" />
            ))}
            {rest[0] ? (
              <InkBox fill="wash" tone="var(--hl-wash)" radius={6} className="wat-row-in rotate-[-0.6deg] px-5 py-4">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-xl font-bold">{rest[0].subject}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{rest[0].short}</span>
                </p>
              </InkBox>
            ) : (
              <InkBox dashed stroke="var(--ink-soft)" radius={6} className="h-16" aria-label="No commits left on this branch" />
            )}
          </div>
        ) : (
        <div className="relative isolate mx-3 mt-1 mb-3" aria-label={`Last commit on ${branch || "this branch"}`}>
          {rest.slice(0, 2).map((c, i) => (
            <InkBox key={c.sha} stroke="var(--ink-soft)" weight={1.1} radius={6} className="absolute inset-0" style={{ transform: `translate(${(i + 1) * 7}px, ${(i + 1) * 7}px) rotate(${i ? 1.2 : -0.6}deg)`, zIndex: -1 - i }} aria-hidden="true" />
          ))}
          <InkBox fill="wash" tone="var(--hl-wash)" radius={6} className={cn("-rotate-1 px-5 py-4", gone && "wat-peel")} style={{ zIndex: 1 }}>
            <p className="flex items-baseline justify-between gap-3">
              {gone ? (
                <Strike className="truncate text-xl font-bold">{target.subject}</Strike>
              ) : (
                <span className="truncate text-xl font-bold">{target.subject}</span>
              )}
              {(gone || target.pushed) && <span className={cn("shrink-0 text-sm font-semibold", gone ? "text-muted-foreground" : "text-pen")}>{gone ? "undone" : "pushed"}</span>}
            </p>
            {target.files.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2" aria-label="Files in this commit">
                {target.files.slice(0, 5).map((f) => (
                  <li key={f.path} className="flex items-center gap-3 font-mono text-[13px]">
                    {f.secret && !undone ? (
                      <>
                        <PenCircle className="font-bold">{f.path}</PenCircle>
                        <span className="ml-2 font-sans text-[15px] font-semibold text-pen">secrets!</span>
                      </>
                    ) : (
                      <span className="truncate text-muted-foreground">{f.path}</span>
                    )}
                  </li>
                ))}
                {target.files.length > 5 && <li className="text-sm text-muted-foreground">and {target.files.length - 5} more</li>}
              </ul>
            )}
          </InkBox>
        </div>
        )}

        {notes.length > 0 && <div className="flex flex-col gap-2">{renderNode(notes)}</div>}

        {options.length > 0 ? (
          // Once it worked, the choices are rubbed out and the page closes up.
          <div className={undone ? "wat-row-out" : undefined} aria-hidden={undone || undefined} inert={undone || undefined}>
            <ul className="flex flex-col gap-3" aria-label="Ways to undo">
              {renderNode(options)}
            </ul>
          </div>
        ) : streaming ? (
          <InkPlaceholder className="h-12 w-full" />
        ) : null}
      </Page>
      </RunOutcome.Provider>
    );
  },
});

const statusWord = (s: string) => (s === "A" ? "added" : s === "D" ? "deleted" : s === "R" ? "renamed" : "modified");
