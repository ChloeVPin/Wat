import { useRef } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { timeAgo } from "@wat/tools/format";
import { arr, bool, cx, mutation, nodes, obj, oneOf, str } from "../util";
import { Check, RunButton, Skeleton } from "./shared";
import { Notice } from "./basics";

const EFFECTS = ["keep-staged", "keep-unstaged", "message-only", "discard", "revert"] as const;
type Effect = (typeof EFFECTS)[number];

/** Where the commit's changes end up: the thing people are actually afraid of losing. */
const FATE: Record<Effect, { stops: [string, string, string]; lands: number; caption: string }> = {
  "keep-staged": { stops: ["commit", "staged", "your files"], lands: 1, caption: "Commit goes away. Every change stays, staged and ready to recommit." },
  "keep-unstaged": { stops: ["commit", "staged", "your files"], lands: 2, caption: "Commit goes away. Changes stay in your files, unstaged." },
  "message-only": { stops: ["commit", "staged", "your files"], lands: 0, caption: "Commit stays. Only its message changes." },
  discard: { stops: ["commit", "backup ref", "your files"], lands: 1, caption: "Commit and its changes leave your files. A backup ref keeps them recoverable." },
  revert: { stops: ["history", "new commit", "your files"], lands: 1, caption: "History is kept. A new commit reverses this one, safe for a branch others pulled." },
};

function FateTrack({ effect }: { effect: Effect }) {
  const f = FATE[effect];
  return (
    <div className="wat-fate">
      <ol className="wat-fate-track" aria-hidden="true">
        {f.stops.map((s, i) => (
          <li key={s} className={cx(i === f.lands && "is-here")}>
            {s}
          </li>
        ))}
      </ol>
      <p className="wat-fate-caption">{f.caption}</p>
    </div>
  );
}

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
      <li className={cx("wat-option", recommended && "is-recommended")}>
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
        <FateTrack effect={effect} />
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
        <article className="wat-commit" aria-busy="true">
          <header className="wat-head">
            <Skeleton w="70%" h={22} />
            <Skeleton w="50%" />
          </header>
          <div className="wat-timeline">
            {[0, 1, 2].map((i) => (
              <div className="wat-tl-row" key={i}>
                <span className="wat-tl-dot" />
                <Skeleton w={`${70 - i * 12}%`} />
              </div>
            ))}
          </div>
          <span className="wat-sr">{streaming ? "Building the screen" : "Reading the last commits"}</span>
        </article>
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

    return (
      <article className={cx("wat-commit", undone && "is-undone")} data-tone={undone ? "ok" : secrets.length ? "bad" : "info"}>
        <header className="wat-head">
          <h1 className="wat-title" aria-live="polite">
            {undone && <Check />}
            {title}
          </h1>
          {lede && <p className={cx("wat-lede", !undone && secrets.length > 0 && target.pushed && "wat-lede--danger")}>{lede}</p>}
        </header>

        <ol className="wat-timeline" aria-label={`Recent commits on ${branch || "this branch"}`}>
          <li className={cx("wat-tl-row", "is-target", undone && doneEffect !== "message-only" && doneEffect !== "revert" && "is-gone")}>
            <span className="wat-tl-dot" aria-hidden="true" />
            <div className="wat-tl-main">
              <div className="wat-tl-line">
                <span className="wat-tl-subject">{target.subject}</span>
                <span className={cx("wat-push", target.pushed ? "is-pushed" : "is-local")}>{target.pushed ? "pushed" : "not pushed"}</span>
              </div>
              <div className="wat-tl-meta">
                <span className="wat-mono">{target.short}</span>
                <span>{timeAgo(target.at)}</span>
                {branch && <span className="wat-mono">{branch}</span>}
              </div>
              {target.files.length > 0 && (
                <ul className="wat-files" aria-label="Files in this commit">
                  {target.files.slice(0, 8).map((f) => (
                    <li key={f.path} className={cx(f.secret && "is-secret")}>
                      <span className={cx("wat-file-status", `is-${f.status}`)} aria-label={statusWord(f.status)}>
                        {f.status}
                      </span>
                      <span className="wat-mono wat-file-path">{f.path}</span>
                      {f.secret && <span className="wat-tag wat-tag--danger">secrets</span>}
                    </li>
                  ))}
                  {target.files.length > 8 && <li className="wat-files-more">and {target.files.length - 8} more</li>}
                </ul>
              )}
            </div>
          </li>
          {rest.map((c) => (
            <li className="wat-tl-row" key={c.sha}>
              <span className="wat-tl-dot" aria-hidden="true" />
              <div className="wat-tl-main">
                <div className="wat-tl-line">
                  <span className="wat-tl-subject">{c.subject}</span>
                </div>
                <div className="wat-tl-meta">
                  <span className="wat-mono">{c.short}</span>
                  <span>{timeAgo(c.at)}</span>
                  {!c.pushed && <span>not pushed</span>}
                </div>
              </div>
            </li>
          ))}
        </ol>

        {notes.length > 0 && <div className="wat-facts">{renderNode(notes)}</div>}

        {options.length > 0 ? (
          <ul className={cx("wat-options", undone && "is-settled")} aria-label="Ways to undo">
            {renderNode(undone && doneOption ? [doneOption] : options)}
          </ul>
        ) : streaming ? (
          <div className="wat-actions" aria-hidden="true">
            <span className="wat-skel wat-skel--btn" />
          </div>
        ) : null}
      </article>
    );
  },
});

const statusWord = (s: string) => (s === "A" ? "added" : s === "D" ? "deleted" : s === "R" ? "renamed" : "modified");
