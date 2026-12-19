import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { action, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { timeAgo } from "@wat/tools/format";
import { cn } from "../cn";
import { arr, bool, mutation, nodes, obj, oneOf, str } from "../util";
import { InkBox, PenCircle, RED, SOFT, Strike, PEN, FINE } from "../ink/ink";
import { Check, Cmd, Lede, onToolEvent, Page, ReadFailed, RunButton, RunOutcome, Skeleton, Title, useReadFailure, useReading, useSettled, type Outcome } from "./shared";
import { Notice } from "./basics";

/** The panel's undo key, as this keyboard has it. */
const UNDO_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

/* ---- Motion helpers (BranchCleaner uses them too) ---------------------------------- */

/** No motion: reduced motion asked for, or the gallery's frozen mode (html[data-still]). */
export const still = () =>
  typeof window === "undefined" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-still");

/** Runs `fn` after `ms`, or at once when nothing moves. Returns the cancel. */
export function later(fn: () => void, ms: number): () => void {
  if (still()) {
    fn();
    return () => {};
  }
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
}

/**
 * Animates its own height whenever what is inside grows or shrinks, so the page below glides
 * instead of jumping (a title that loses a line, a stack of notes that gets shorter, a button
 * that becomes a one-line receipt). Only while `on`: the first draw of a screen is not animated.
 * `clip` hides what sticks out above or below; "moving" only while the height is changing, so
 * blocks that grow don't spill over the ones below and drawn strokes aren't cut once it is still.
 */
export function Glide({ on, clip, children, className }: { on: boolean; clip?: boolean | "moving"; children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const live = useRef(on);
  live.current = on;
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i || typeof ResizeObserver === "undefined") return;
    let last = i.offsetHeight;
    let anim: Animation | null = null;
    const ro = new ResizeObserver(() => {
      const h = i.offsetHeight;
      if (h === last) return;
      // Layout is clean inside a ResizeObserver callback, so reading the animated height is free.
      const from = anim ? o.getBoundingClientRect().height : last;
      last = h;
      anim?.cancel();
      anim = null;
      o.style.overflowY = "";
      if (!live.current || still() || typeof o.animate !== "function") return;
      if (clip === "moving") o.style.overflowY = "clip";
      anim = o.animate([{ height: `${from}px` }, { height: `${h}px` }], { duration: 320, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
      anim.onfinish = () => {
        anim = null;
        o.style.overflowY = "";
      };
    });
    ro.observe(i);
    return () => {
      ro.disconnect();
      anim?.cancel();
    };
  }, [clip]);
  return (
    <div ref={outer} className={cn(clip === true && "[overflow-y:clip]", className)}>
      {/* flow-root keeps the children's margins inside, so the measured height is the drawn one */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}

/* ---- The commit ---------------------------------------------------------------------- */

const EFFECTS = ["keep-staged", "keep-unstaged", "message-only", "discard", "revert"] as const;
type Effect = (typeof EFFECTS)[number];

/** Where the commit's changes end up: the thing people are actually afraid of losing. */
const FATE: Record<Effect, string> = {
  "keep-staged": "Commit goes away. Every change stays, staged and ready to recommit.",
  "keep-unstaged": "Commit goes away. Changes stay in your files, unstaged.",
  "message-only": "Commit stays. Only its message changes.",
  discard: "Commit and its changes leave your files. A backup ref keeps them recoverable.",
  revert: "History is kept. A new commit reverses this one, fine for a branch others pulled.",
};

type CommitRow = { sha: string; short: string; subject: string; at: string; pushed: boolean; files: { path: string; status: string; secret: boolean }[] };

/** The commit the screen is about, for the options' confirm step. */
const Target = createContext<CommitRow | null>(null);
/** The option whose chain stopped part way; the others are put away (they'd act on a branch this screen no longer shows). */
const Halted = createContext("");

const shorten = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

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
    recommended: z.boolean().optional().describe("true for the one option that loses least; list it first"),
    confirm: z.string().optional(),
    doneLabel: z.string().optional(),
  }),
  component: ({ props }) => {
    const effect = oneOf(props.effect, EFFECTS, "keep-staged");
    const recommended = bool(props.recommended);
    const target = useContext(Target);
    const halted = useContext(Halted);
    const discard = effect === "discard";
    if (halted && halted !== str(props.label, "…")) return null;
    const files = target?.files.length ?? 0;
    return (
      <li className="flex flex-col gap-1">
        <span className="sr-only">{FATE[effect]}</span>
        <RunButton
          label={str(props.label, "…")}
          command={str(props.command)}
          action={props.action}
          kind={discard ? "danger" : recommended ? "primary" : "secondary"}
          result={props.result ? mutation(props.result) : undefined}
          confirm={str(props.confirm) || (discard ? "Discard it and its changes?" : undefined)}
          // Exactly what the second click touches: this commit and the changes in its files.
          confirmDetail={
            discard && target ? (
              <>
                Drops “{shorten(target.subject, 40)}” and its changes{files ? ` to ${files} ${files === 1 ? "file" : "files"}` : ""}. A backup ref keeps a copy.
              </>
            ) : undefined
          }
          doneLabel={str(props.doneLabel) || undefined}
          primaryKey={recommended}
        />
      </li>
    );
  },
});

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

const statusWord = (s: string) => (s === "A" ? "added" : s === "D" ? "deleted" : s === "R" ? "renamed" : "modified");

type Ran = { tool: string; args: Record<string, unknown> };
/**
 * What the buttons on this screen changed in `repo`, tool by tool, with the arguments each was
 * run with: the done state says exactly that, not what the option's effect promised.
 */
function useRan(repo: string): Ran[] {
  const [ran, setRan] = useState<Ran[]>([]);
  const at = useRef(repo);
  at.current = repo;
  useEffect(
    () =>
      onToolEvent((e) => {
        if (!e.ok || e.note || !e.args) return;
        const r = str(e.args.repo);
        if (r && at.current && r !== at.current) return;
        setRan((all) => [...all, { tool: e.tool, args: e.args! }]);
      }),
    [],
  );
  return ran;
}

const plainPath = (p: string) => p.trim().replace(/^\.?\//, "").replace(/\/$/, "");
/** A .gitignore pattern that plainly covers the file: the path itself, or its name anywhere. */
const covers = (pattern: string, path: string) => {
  const pat = plainPath(pattern);
  const p = plainPath(path);
  return !!pat && (pat === p || (!pattern.trim().startsWith("/") && !pat.includes("/") && pat === p.split("/").pop()));
};

/**
 * One true sentence about the files a finished undo untracked and ignored: ".env stays on disk,
 * untracked and ignored." Empty when it did neither.
 */
function fileFates(ran: Ran[]): string {
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  // (a path given absolute is said as the repo's own: ".env", not "/Users/sam/code/api/.env")
  const inRepo = (r: Ran) => {
    const p = str(r.args.path);
    const repo = str(r.args.repo).replace(/\/$/, "");
    return repo && p.startsWith(`${repo}/`) ? p.slice(repo.length + 1) : p;
  };
  const untracked = uniq(ran.filter((r) => r.tool === "git_untrack").map(inRepo));
  const ignored = uniq(ran.filter((r) => r.tool === "gitignore_add").map((r) => str(r.args.pattern)));
  const out: string[] = [];
  if (untracked.length) {
    const all = untracked.every((p) => ignored.some((pat) => covers(pat, p)));
    out.push(`${list(untracked)} ${untracked.length === 1 ? "stays" : "stay"} on disk, untracked${all ? " and ignored" : ""}.`);
  }
  const more = ignored.filter((pat) => !untracked.some((p) => covers(pat, p)));
  if (more.length) out.push(`${list(more)} ${more.length === 1 ? "is" : "are"} in .gitignore now.`);
  return out.join(" ");
}

/** A red rubber stamp in the corner of a note. */
function Stamp({ children }: { children: ReactNode }) {
  return (
    <InkBox stroke={RED} weight={PEN} radius={4} className="mt-1 shrink-0 rotate-[5deg] px-1.5 text-note leading-[20px] font-bold tracking-[0.08em] text-pen uppercase">
      {children}
    </InkBox>
  );
}

/** The sheets underneath a note: the commits before it, peeking out. Paper-filled so they hide each other's edges. */
function Sheets({ commits, className, animate = true }: { commits: CommitRow[]; className?: string; animate?: boolean }) {
  return (
    <>
      {commits.slice(0, 2).map((c, i) => (
        <InkBox
          key={c.sha}
          fill="wash"
          tone="var(--paper)"
          stroke={SOFT}
          weight={FINE}
          radius={6}
          animate={animate}
          className={cn("absolute inset-0", className)}
          style={{ transform: `translate(${(i + 1) * 7}px, ${(i + 1) * 6}px) rotate(${i ? 1 : -0.4}deg)`, zIndex: -1 - i }}
          aria-hidden="true"
        />
      ))}
    </>
  );
}

/** One commit as a note stuck on the page: its message, when, and (on the top note) its files. */
function Note({
  c, files, secrets, struck, reworded, pushed, className, style, animate = true,
}: {
  c: CommitRow; files?: boolean; secrets?: boolean; struck?: boolean; reworded?: string; pushed?: boolean; className?: string; style?: CSSProperties; animate?: boolean;
}) {
  const when = c.at ? timeAgo(c.at) : "";
  return (
    <InkBox fill="wash" tone="var(--hl-wash)" radius={6} animate={animate} className={cn("px-5 py-4", className)} style={style}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-section leading-snug font-bold [overflow-wrap:anywhere]">
          {struck ? <Strike>{c.subject}</Strike> : c.subject}
          {reworded && (
            // The new message, written in under the struck one.
            <span className="wat-git-write block text-foreground">
              {reworded}
            </span>
          )}
        </p>
        {pushed && <Stamp>pushed</Stamp>}
      </div>
      <p className="mt-1 font-mono text-note text-muted-foreground">
        {c.short}
        {when && <span> · {when}</span>}
      </p>
      {files && c.files.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1" aria-label="Files in this commit">
          {c.files.slice(0, 5).map((f) => (
            <li key={f.path} className="flex min-h-[22px] items-center gap-3 font-mono text-label">
              {f.secret && secrets ? (
                <>
                  {/* margin as wide as the ring is drawn outside the word */}
                  <PenCircle className="ml-[7px] font-bold text-foreground">{f.path}</PenCircle>
                  <span className="ml-1 font-sans text-body font-semibold text-pen">secrets!</span>
                </>
              ) : (
                <span className="truncate text-foreground/70">{f.path}</span>
              )}
              <span className="sr-only">, {statusWord(f.status)}</span>
            </li>
          ))}
          {c.files.length > 5 && <li className="font-sans text-label text-foreground/60">and {c.files.length - 5} more</li>}
        </ul>
      )}
    </InkBox>
  );
}

/** A small tab pinned above the stack naming the branch: it stays put when the top note leaves. */
function BranchTag({ name }: { name: string }) {
  return (
    <span className="absolute -top-3 left-3.5 z-[3]" aria-hidden="true">
      <InkBox fill="wash" tone="var(--paper)" stroke={SOFT} weight={FINE} radius={4} className="px-1.5 font-mono text-note leading-[20px] text-muted-foreground">
        {name}
      </InkBox>
    </span>
  );
}

/* Timings (ms) of an undone commit leaving: struck through, then peeled off the stack (styles.css). */
const PEEL_END = 900;
const PEEL_SWAP = PEEL_END + 20;

export const CommitUndo = defineComponent({
  name: "CommitUndo",
  description:
    "The screen for undoing or fixing the last commit. Pass the git_log Query result; the screen itself shows the timeline, the files, pushed/not-pushed, and warns about secret-looking files. Offer 2-4 UndoOptions, the one that loses least first.",
  props: z.object({
    log: z.any().optional().describe('result of Query("git_log", {repo, n: 5}, {commits: []})'),
    options: z.array(UndoOption.ref).optional(),
    notes: z.array(Notice.ref).optional(),
  }),
  component: ({ props, renderNode }) => {
    const streaming = useIsStreaming();
    const loading = useReading();
    // The Query's default ({commits: []}) is not an answer: "nothing to undo" waits for the real one.
    const settled = useSettled();
    const failure = useReadFailure();
    const log = obj(props.log);
    const commits = readCommits(props.log);
    const options = nodes(props.options, "UndoOption");
    const notes = nodes(props.notes, "Notice");
    const ran = useRan(str(log.repo));

    // The commit we were asked about. Once it is undone the log no longer contains it,
    // so remember it to keep showing what happened.
    const targetRef = useRef<CommitRow | null>(null);
    if (!targetRef.current && commits[0]) targetRef.current = commits[0];
    const target = targetRef.current;

    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const doneOption = outcome?.phase === "done" ? options.find((o) => str(o.props.label) === outcome.label) : undefined;
    const doneEffect = doneOption ? oneOf(doneOption.props.effect, EFFECTS, "keep-staged") : null;
    const stillThere = !!target && commits.some((c) => c.sha === target.sha);
    const rewrites = doneEffect === "message-only" || doneEffect === "revert";

    // An option that worked but left the commit where it was (it only untracked a file, or
    // the log was never read again) still finishes the screen, once the log has had its chance.
    const [waited, setWaited] = useState(false);
    useEffect(() => {
      if (!doneOption || loading || waited) return;
      return later(() => setWaited(true), 600);
    }, [!!doneOption, loading, waited]); // eslint-disable-line react-hooks/exhaustive-deps
    const finished = !!doneOption && (rewrites || !stillThere || waited);
    // The commit left the branch: it is struck through and peeled off the stack, leaving the
    // one before it on top, which is exactly where the branch now points.
    const gone = finished && !rewrites && !stillThere;
    // An option that failed after an earlier step of it worked (undone, then untracking .env
    // failed): the branch may have moved, so nothing else is offered, and the screen says so.
    const halted = outcome?.phase === "error" && outcome.changed ? outcome.label : "";
    const [peeled, setPeeled] = useState(false);
    useEffect(() => (gone ? later(() => setPeeled(true), PEEL_SWAP) : undefined), [gone]);

    if (!target) {
      if (failure) return <ReadFailed title="Couldn't read your commits" failure={failure} />;
      // (never asked, on a screen cut off before its Query: no claim either)
      if (settled && !streaming && props.log !== undefined) {
        return (
          <Page>
            <header className="flex flex-col gap-1.5">
              <Title>Nothing to undo</Title>
              <Lede>wat found no commits here.</Lede>
            </header>
          </Page>
        );
      }
      // Pencil lines where the title and the note will be, shaped like them.
      return (
        <Page aria-busy="true">
          <header className="flex flex-col gap-2.5 pt-1">
            <Skeleton w="70%" h={22} />
            <Skeleton w="50%" />
          </header>
          <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={FINE} radius={6} className="mx-3 mt-1 mb-3 flex -rotate-1 animate-pulse flex-col gap-3 px-5 py-5" aria-hidden="true">
            <Skeleton w="38%" h={16} />
            <Skeleton w="56%" h={8} />
            <Skeleton w="44%" h={8} />
          </InkBox>
          <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={FINE} radius={12} className="h-12 animate-pulse" aria-hidden="true" />
          <span className="sr-only">{streaming ? "Building the screen" : "Reading the last commits"}</span>
        </Page>
      );
    }

    const secrets = target.files.filter((f) => f.secret).map((f) => f.path);
    const upstream = str(log.upstream) || "the remote";
    const branch = str(log.branch);
    const rest = commits.filter((c) => c.sha !== target.sha);
    // After a revert or an amend the log's top is the new commit.
    const head = commits[0];
    const revertNote = finished && doneEffect === "revert" && head && head.sha !== target.sha ? head : null;
    const reworded = finished && doneEffect === "message-only" && head && head.subject !== target.subject ? head.subject : "";
    // Below the note: the commits before it (or, after a revert, the ones before the reverted one).
    const under = rest.filter((c) => c.sha !== revertNote?.sha);

    let title: ReactNode;
    let lede: ReactNode = "";
    let alarm = false;
    if (finished) {
      title =
        str(doneOption!.props.doneLabel) ||
        (doneEffect === "message-only" ? "Message fixed" : doneEffect === "revert" ? "Reverted" : doneEffect === "discard" ? "Commit discarded" : gone ? "Commit undone" : "Done");
      const backup = str(mutation(doneOption!.props.result).data.backupRef);
      if (gone && doneEffect === "discard")
        lede = backup ? (
          <>
            A copy is kept at <Cmd prompt={false} className="text-label text-foreground/80">{backup}</Cmd> if you want it back.
          </>
        ) : (
          "A backup ref keeps a copy if you want it back."
        );
      else if (gone) {
        // Said of what ran: the reset's own mode, and any file it untracked or ignored on the way.
        const mode = str([...ran].reverse().find((r) => r.tool === "git_undo_commit")?.args.mode);
        const staged = mode ? mode === "soft" : doneEffect === "keep-staged";
        const fates = fileFates(ran);
        lede = fates
          ? `${fates} ${staged ? "The rest is still staged." : "The rest is still in your files."}`
          : staged
            ? "Every change is still here, staged."
            : "Every change is still in your files.";
      } else if (doneEffect === "message-only") lede = "Same changes, new message.";
      else if (doneEffect === "revert") lede = "A new commit reverses it. Push it when you're ready.";
      else if (secrets.length && target.pushed) {
        const fates = fileFates(ran);
        lede = (
          <>
            {fates && `${fates} `}
            <span className="text-destructive">The keys are still in its history on {upstream}, so rotate them.</span>
          </>
        );
      } else lede = fileFates(ran);
    } else if (halted) {
      title = "It stopped part way";
      lede = stillThere ? "A step failed after an earlier one had run, so the rest didn't run." : "The commit is undone, but a later step failed, so the rest didn't run.";
    } else if (secrets.length) {
      title = `Your last commit includes ${list(secrets)}`;
      lede = target.pushed ? `It's on ${upstream}, so treat the keys as leaked and rotate them.` : "Not pushed yet, so nothing has left this machine.";
      alarm = target.pushed;
    } else {
      title = "Undo your last commit";
      lede = target.pushed ? `It's on ${upstream}, so rewriting it would break anyone who pulled.` : "Not pushed yet, so nobody else has it.";
    }

    const enter = "motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]";
    // Notes explain the choice; once it is made only warnings still matter.
    const keptNotes = finished ? notes.filter((n) => str(n.props.kind) === "warning") : notes;
    const foldedNotes = finished ? notes.filter((n) => str(n.props.kind) !== "warning") : [];

    return (
      <RunOutcome.Provider value={setOutcome}>
      <Target.Provider value={target}>
      <Halted.Provider value={halted}>
      <Page data-tone={finished ? "ok" : secrets.length ? "bad" : "info"}>
        <Glide on={finished} clip>
          <header className="flex flex-col gap-1.5">
            {finished ? (
              <Title key="done" className={cn("flex items-start gap-2", enter)}>
                <Check className="mt-1 size-6 shrink-0" />
                <span>{title}</span>
              </Title>
            ) : (
              <Title key="ask">{title}</Title>
            )}
            {lede && (
              <Lede key={finished ? "lede-done" : "lede-ask"} className={cn("text-balance", alarm && "text-destructive", finished && enter, finished && "[animation-delay:80ms]")}>
                {lede}
              </Lede>
            )}
            {/* What the panel's undo does here (wat kept what it needs: a backup ref, the index entry, the line it added). */}
            {finished && (gone || doneEffect === "message-only" || doneEffect === "revert") && (
              <p className={cn("text-label leading-snug text-muted-foreground", enter, "[animation-delay:120ms]")} data-wat-undo-hint="">
                {UNDO_KEY} puts it all back as it was.
              </p>
            )}
          </header>
        </Glide>

        <Glide on={finished}>
          {/* The commit as a note stuck on the page, with the ones before it peeking out behind. */}
          <div className="relative isolate mx-3 mt-2 mb-3" aria-label={gone ? `Now on top of ${branch || "this branch"}` : `Last commit on ${branch || "this branch"}`}>
            {branch && <BranchTag name={branch} />}
            {!peeled && <Sheets commits={under} className={gone ? "wat-git-sheet-out" : undefined} />}
            {gone && (
              // What the branch points at now: under the leaving note from the start, so it is
              // uncovered as the note lifts away, then it is the stack.
              <div key="next" className={peeled ? "relative" : "absolute inset-x-0 top-0"} style={{ zIndex: 0 }}>
                {rest[0] ? (
                  <div className="relative isolate">
                    <Sheets commits={rest.slice(1)} animate={false} />
                    <Note c={rest[0]} animate={false} className="rotate-[-0.6deg]" />
                  </div>
                ) : (
                  <InkBox dashed stroke={SOFT} radius={6} animate={false} className="flex h-16 items-center px-5 text-body text-muted-foreground">
                    No commits left on this branch
                  </InkBox>
                )}
              </div>
            )}
            {!peeled && (
              <Note
                key="top"
                c={target}
                files
                secrets={!gone}
                struck={gone || !!reworded || (!!halted && !stillThere)}
                reworded={reworded}
                pushed={target.pushed && !gone}
                className={cn("-rotate-1", gone && "wat-git-peel")}
                style={{ zIndex: 1 }}
              />
            )}
            {revertNote && (
              // The revert is a new commit, stuck on top of the one it reverses.
              <div className="absolute -top-1.5 right-24 -left-1.5" style={{ zIndex: 2 }}>
                <Note c={revertNote} className="wat-git-drop rotate-[1.2deg]" />
              </div>
            )}
          </div>
        </Glide>

        {(keptNotes.length > 0 || foldedNotes.length > 0) && (
          <div className="flex flex-col gap-2">
            {keptNotes.length > 0 && renderNode(keptNotes)}
            {foldedNotes.length > 0 && (
              <div className="wat-row-out" aria-hidden="true" inert>
                <div className="flex flex-col gap-2">{renderNode(foldedNotes)}</div>
              </div>
            )}
          </div>
        )}

        {options.length > 0 ? (
          // Once it worked, the choices are rubbed out and the page closes up.
          <div className={finished ? "wat-row-out" : undefined} aria-hidden={finished || undefined} inert={finished || undefined}>
            <ul className="flex flex-col gap-3" aria-label="Ways to undo">
              {renderNode(options)}
            </ul>
          </div>
        ) : streaming ? (
          <InkBox dashed stroke="color-mix(in srgb, var(--ink-soft) 50%, transparent)" weight={FINE} radius={12} className="h-12 animate-pulse" aria-hidden="true" />
        ) : null}
      </Page>
      </Halted.Provider>
      </Target.Provider>
      </RunOutcome.Provider>
    );
  },
});
