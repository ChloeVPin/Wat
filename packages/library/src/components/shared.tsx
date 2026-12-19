import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useIsStreaming, useRendererQuery, useTriggerAction } from "@openuidev/react-lang";
import { cn } from "../cn";
import { InkBox, InkSkeleton, ReturnKey, Scribble, Tick, INK, OK, RED, FINE, PEN, MARKER } from "../ink/ink";
import { Duck } from "../ink/art";
import { projectHue } from "@wat/tools/format";
import { asksFirst, isMutation } from "@wat/tools/specs";
import type { MutationState } from "../util";
import { keyboardInUse, pressedByKey, useKeyboardInUse } from "../host/keys";
import type { GitOp } from "@wat/tools/gitgraph";
import { GitPreview, gitOpOfButton } from "./gitPreview";

export type Kind = "primary" | "secondary" | "danger";

/* ---- Tool outcomes ------------------------------------------------------------------
 * Tools report a failure as {ok: false, message}. The host wraps every tool so such a result
 * throws (OpenUI then stops the action chain) and is announced here, so the button that
 * started the chain can say what actually happened, even when it was step three that failed.
 * A fallback that worked differently from what was asked (the command went to the clipboard
 * instead of the terminal) is announced as a note. */
/** `args`: what the mutation was called with, so a screen can say exactly what it changed (or what failed). */
export type ToolEvent = {
  tool: string;
  ok: boolean;
  message: string;
  note?: boolean;
  args?: Record<string, unknown>;
  /** the command a tool typed or ran, as it says (command_rerun: with any variables in front) */
  command?: string;
  /** which button's run made the call (see callingAs): two buttons running the same tool are never confused */
  chain?: string;
  /** what the tool said happened, when it worked ("Docker is running.") */
  said?: string;
  /** the tool's whole answer, when it worked */
  data?: unknown;
};
const bus = typeof EventTarget !== "undefined" ? new EventTarget() : null;
const emit = (e: ToolEvent) => bus?.dispatchEvent(new CustomEvent("tool", { detail: e }));

/*
 * The run a tool call belongs to. OpenUI calls a step's tool synchronously from inside
 * triggerAction (evaluate the args, fireMutation, callTool), so a button that starts each step
 * with callingAs(its run's id, ...) has that id read by the watcher below before anything else
 * can run. Every event of that call carries it.
 */
let calling: string | undefined;
export function callingAs<T>(chain: string, fn: () => T): T {
  const was = calling;
  calling = chain;
  try {
    return fn();
  } finally {
    calling = was;
  }
}
/** The press a tool call being made right now is part of (read it synchronously, as watchTools does). */
export const currentChain = () => calling;
let runs = 0;
/** Whether tool calls are watched at all (a host wrapped its tools with watchTools): only then is silence news. */
let watched = false;
/** A fresh id for one run of a button. */
export const newChain = () => `run${++runs}`;
export function onToolEvent(fn: (e: ToolEvent) => void): () => void {
  const h = (ev: Event) => fn((ev as CustomEvent<ToolEvent>).detail);
  bus?.addEventListener("tool", h);
  return () => bus?.removeEventListener("tool", h);
}
type Tools = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
export function watchTools(tools: Tools, isMutation: (name: string) => boolean): Tools {
  watched = true;
  return Object.fromEntries(
    Object.entries(tools).map(([name, fn]) => [
      name,
      async (args: Record<string, unknown>) => {
        // (read before the first await: see callingAs)
        const chain = calling;
        let out: unknown;
        try {
          out = await fn(args);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (isMutation(name)) emit({ tool: name, ok: false, message, args, chain });
          throw e;
        }
        const o = (out && typeof out === "object" ? out : {}) as { ok?: unknown; message?: unknown; method?: unknown; command?: unknown };
        if (o.ok === false) {
          const message = typeof o.message === "string" && o.message ? o.message : "That didn't work.";
          if (isMutation(name)) emit({ tool: name, ok: false, message, args, chain });
          throw new Error(message);
        }
        // Every mutation that worked is announced too, so a screen can tell a fix that changed
        // the machine from one that only copied or opened something.
        const command = typeof o.command === "string" && o.command ? o.command : undefined;
        const said = typeof o.message === "string" && o.message ? o.message : undefined;
        if (isMutation(name)) emit(o.method === "clipboard" && typeof o.message === "string" ? { tool: name, ok: true, message: o.message, note: true, args, command, chain } : { tool: name, ok: true, message: "", args, command, chain, said, data: out });
        return out;
      },
    ]),
  );
}

/* ---- Reads, per screen ---------------------------------------------------------------
 * Every screen counts its own reads (Query tools) as they go out and come back, so it knows
 * for itself whether its data has arrived. OpenUI's loading flag can't say that: it reads as
 * "done" before the first fetch is out, and React's dev double-mount clears it mid-fetch. A
 * read counts as back only once the Renderer has the answer (a task later than the promise),
 * so "back" never shows a frame of the empty default. */
export type ReadOf = { inFlight: number; calls: number; done: number; error: string };
export type ReadsSnapshot = { inFlight: number; started: number; byTool: Record<string, ReadOf> };
/** One read a screen made: which tool, with what, when it went out (ms since the epoch), how long it took. */
export type ReadEntry = { n: number; tool: string; args: Record<string, unknown>; key: string; at: number; ms: number | null; error: string };
export type Reads = {
  subscribe: (fn: () => void) => () => void;
  get: () => ReadsSnapshot;
  begin: (tool: string, args?: Record<string, unknown>) => number;
  end: (tool: string, error: string, n?: number) => void;
  /** The screen's reads so far, oldest first (the last 200): what "How wat knows" shows. */
  log: () => readonly ReadEntry[];
};
const NO_READS: ReadsSnapshot = { inFlight: 0, started: 0, byTool: {} };

/** The same arguments give the same key, whatever order their fields were written in. */
export function argsKey(v: unknown): string {
  const norm = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(norm) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, norm((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(norm(v ?? {})) ?? "";
}

export function createReads(): Reads {
  let snap = NO_READS;
  const listeners = new Set<() => void>();
  let entries: ReadEntry[] = [];
  let next = 0;
  const change = (tool: string, f: (r: ReadOf) => ReadOf, inFlight: number, started: number) => {
    const was = snap.byTool[tool] ?? { inFlight: 0, calls: 0, done: 0, error: "" };
    snap = { inFlight: snap.inFlight + inFlight, started: snap.started + started, byTool: { ...snap.byTool, [tool]: f(was) } };
    for (const l of [...listeners]) l();
  };
  return {
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    get: () => snap,
    begin: (tool, args = {}) => {
      const n = ++next;
      entries = [...entries.slice(-199), { n, tool, args, key: argsKey(args), at: Date.now(), ms: null, error: "" }];
      change(tool, (r) => ({ ...r, inFlight: r.inFlight + 1, calls: r.calls + 1 }), 1, 1);
      return n;
    },
    end: (tool, error, n) => {
      if (n !== undefined) entries = entries.map((e) => (e.n === n ? { ...e, ms: Date.now() - e.at, error } : e));
      change(tool, (r) => ({ ...r, inFlight: r.inFlight - 1, done: r.done + 1, error }), -1, 0);
    },
    log: () => entries,
  };
}

/** A tool's error as a person reads it: without Electron's IPC wrapping. */
const plainError = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");

/** The screen's tools, with its reads counted on `reads`. Mutations pass straight through. */
export function countReads(tools: Tools, reads: Reads, isMutation: (name: string) => boolean): Tools {
  return Object.fromEntries(
    Object.entries(tools).map(([name, fn]) => [
      name,
      isMutation(name)
        ? fn
        : async (args: Record<string, unknown>) => {
            const n = reads.begin(name, args);
            let error = "";
            try {
              return await fn(args);
            } catch (e) {
              error = plainError(e) || "That didn't work.";
              throw e;
            } finally {
              // After the Renderer has stored the answer (it does so in microtasks after this
              // promise settles), so a screen never sees "back" with the data still missing.
              setTimeout(() => reads.end(name, error, n), 0);
            }
          },
    ]),
  );
}

export const ScreenReads = createContext<Reads | null>(null);

/**
 * One screen's reads: its own counter, and its own copy of the tools that feeds it. The host
 * wraps each screen's Renderer in one.
 */
export function ReadScope({ tools, isMutation, children }: { tools: Tools; isMutation: (name: string) => boolean; children: (tools: Tools) => ReactNode }) {
  const reads = useMemo(createReads, []);
  const scoped = useMemo(() => countReads(tools, reads, isMutation), [tools, reads, isMutation]);
  return <ScreenReads.Provider value={reads}>{children(scoped)}</ScreenReads.Provider>;
}

const noSub = () => () => {};
const noReads = () => NO_READS;
function useReads(): ReadsSnapshot {
  const r = useContext(ScreenReads);
  return useSyncExternalStore(r?.subscribe ?? noSub, r?.get ?? noReads, r?.get ?? noReads);
}

/**
 * True once the screen is written and every read it sent has come back (failed ones too: see
 * useReadFailure). Until then an empty list means "not known yet", never "nothing there": a
 * screen must not say "Nothing running" while it is still asking. Once true it stays true, so
 * a list read again after an action keeps showing what it had. Given a tool, true once that
 * tool's reads are back (a screen with several rows can fill each in as its answer lands).
 */
export function useSettled(tool?: string): boolean {
  const streaming = useIsStreaming();
  const reads = useReads();
  const mine = tool ? reads.byTool[tool] : undefined;
  const all = !streaming && reads.inFlight === 0;
  // A screen with no reads at all: its queries would have gone out in the commit that ended the
  // stream, so a beat later there are none to wait for.
  const [beat, setBeat] = useState(false);
  useEffect(() => {
    if (!all || reads.started > 0 || beat) return;
    const t = setTimeout(() => setBeat(true), 200);
    return () => clearTimeout(t);
  }, [all, reads.started, beat]);
  const settled = useRef(false);
  if (!streaming && (mine ? mine.inFlight === 0 : all && (reads.started > 0 || beat))) settled.current = true;
  return settled.current;
}

/** Whether any of the screen's reads is out right now (a list read again after an action, say). */
export function useReading(): boolean {
  return useReads().inFlight > 0;
}

/** Whether `tool` was read on this screen at all (a screen cut off before its Query never asks). */
export function useAsked(tool?: string): boolean {
  const reads = useReads();
  return tool ? (reads.byTool[tool]?.calls ?? 0) > 0 : reads.started > 0;
}

export type ReadFailure = { error: string; retry: () => void; retrying: boolean };

/**
 * The screen's read of `tool` (any read, without one) failed and hasn't worked since: what it
 * said, and a retry that asks again. null while it is fine or still out.
 */
export function useReadFailure(tool?: string): ReadFailure | null {
  const reads = useReads();
  const { retry } = useRendererQuery();
  const [asked, setAsked] = useState(false);
  const entries = tool ? [reads.byTool[tool]].filter((r): r is ReadOf => !!r) : Object.values(reads.byTool);
  const failed = entries.find((r) => r.error);
  if (!failed) return null;
  return {
    error: failed.error,
    retrying: asked && failed.inFlight > 0,
    retry: () => {
      setAsked(true);
      retry();
    },
  };
}

/** The screen's main read failed: a drawn note saying so, what the machine said, and Try again. */
export function ReadFailed({ title, failure }: { title: string; failure: ReadFailure }) {
  return (
    <Page role="alert" data-wat-read-failed="">
      <header className="flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Title>{title}</Title>
          <Lede className="font-mono text-note [overflow-wrap:anywhere]">{failure.error}</Lede>
        </div>
        <svg viewBox="-40 -58 90 62" className="h-14 w-20 shrink-0" aria-hidden="true">
          <Duck mood="worried" seed={33} />
        </svg>
      </header>
      <RetryButton failure={failure} />
    </Page>
  );
}

/** Asks the failed read again. Reading changes nothing, so it runs on the first press, from the keys too. */
export function RetryButton({ failure, small }: { failure: ReadFailure; small?: boolean }) {
  return (
    <InkBox
      as="button"
      type="button"
      radius={small ? 8 : 12}
      weight={small ? FINE : PEN}
      className={cn("flex items-center gap-2 self-start font-semibold transition-transform duration-100 active:translate-y-px", small ? "min-h-8 px-3 py-1 text-label" : "min-h-12 px-5 text-body")}
      onClick={() => !failure.retrying && failure.retry()}
      aria-disabled={failure.retrying || undefined}
      data-wat-act=""
    >
      {failure.retrying && <Scribble />}
      {failure.retrying ? "Trying again" : "Try again"}
    </InkBox>
  );
}

/** Tells the duck in the header how things went. */
export type Mood = "happy" | "worried" | "look" | "calm";
export const setMood = (m: Mood) => typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("wat:mood", { detail: m }));

/**
 * Screens that change once an action has worked (FixCard, CommitUndo) listen here. `changed`:
 * a step changed the machine (not just a copy, a page opened, or a command put on the clipboard
 * instead of being run). On "error" it means the chain stopped part way, after changing something.
 */
export type Outcome = {
  label: string;
  phase: "done" | "error";
  note: string;
  changed?: boolean;
  /** the only change was a command typed back into the terminal: sent, not yet known to have worked */
  typedOnly?: boolean;
  /** what the fix's own tool said happened, for the fixes whose word is the result ("Docker is running.") */
  told?: string;
  /** the pid this fix's own process_kill stopped (the port's next holder may have another by the time anyone asks) */
  stopped?: number;
  /** Your turn: the person typed the fix's command themselves and the shell hook saw it end with
   *  exit 0. `id`: its note; `ran`: what they typed; `rest`: the button's rerun of their own command, still theirs to type. */
  byHand?: { id: string; ran: string; rest?: string };
};
/** Fixes whose own message is the news: what they did, measured on the machine (a version, a wait, a count). */
const TELLS = new Set(["package_add", "docker_start", "chmod_exec", "git_pull_rebase", "git_push"]);
/** Tools that look or hand something over; they don't change the machine. */
const ONLY_LOOKS = new Set(["clipboard_copy", "open_url", "reveal_path"]);
export const RunOutcome = createContext<((o: Outcome) => void) | null>(null);

/** A small filled dot whose hue is derived from the project name: same project, same colour, every screen. */
export function ProjectDot({ name }: { name: string }) {
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: `oklch(0.7 0.14 ${projectHue(name || "?")})` }} aria-hidden="true" />;
}

export function Project({ name }: { name: string }) {
  if (!name) return null;
  return (
    <span className="inline-flex items-center gap-1.5 font-normal">
      <ProjectDot name={name} />
      {name}
    </span>
  );
}

/**
 * A command's text, wrapped between its words: each word is a box of its own, so a line never
 * ends inside `--force` or a path (a browser would break after the hyphen). A word longer than the
 * line is the one thing that breaks inside. The text itself is unchanged.
 */
export function Words({ children }: { children: string }) {
  return (
    <>
      {children.split(/(\s+)/).map((part, i) =>
        !part || /^\s+$/.test(part) ? part : (
          <span key={i} className="inline-block max-w-full align-baseline [overflow-wrap:anywhere]">
            {part}
          </span>
        ),
      )}
    </>
  );
}

export function Cmd({ children, prompt = true, className }: { children: ReactNode; prompt?: boolean; className?: string }) {
  return (
    <code className={cn("font-mono text-note [overflow-wrap:anywhere] text-muted-foreground", className)}>
      {prompt && <span className="select-none opacity-60" aria-hidden="true">$ </span>}
      {children}
    </code>
  );
}

export function Skeleton({ w = "100%", h = 12, className }: { w?: number | string; h?: number; className?: string }) {
  return <InkSkeleton w={w} h={h} className={className} />;
}

export function Check({ className }: { className?: string }) {
  return <Tick className={className} />;
}

/** Shared page furniture so every screen has the same rhythm. */
export function Page({ className, ...props }: React.ComponentProps<"article">) {
  // (an alert or status is a div: an article can't take those roles)
  const Tag = (props.role ? "div" : "article") as "article";
  return <Tag className={cn("flex flex-col gap-5", className)} {...props} />;
}
export function Title({ className, ...props }: React.ComponentProps<"h1">) {
  return <h1 className={cn("text-title leading-[1.15] font-bold tracking-tight text-balance", className)} {...props} />;
}
export function Lede({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-wat-lede="" className={cn("text-body leading-snug text-muted-foreground text-pretty", className)} {...props} />;
}

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps rows that just left a list around for a moment, marked gone, at the place they were,
 * so they can be rubbed out and the list can close up instead of jumping.
 */
export function useExiting<T>(items: T[], keyOf: (t: T) => string, ms = 560): { item: T; key: string; gone: boolean; fresh: boolean }[] {
  // When each key first showed up, so rows that arrive after the screen is up can slide in.
  const born = useRef<Map<string, number> | null>(null);
  const now = Date.now();
  if (!born.current) born.current = new Map(items.map((i) => [keyOf(i), 0]));
  for (const i of items) if (!born.current.has(keyOf(i))) born.current.set(keyOf(i), now);
  const keys = items.map(keyOf).join("\u0000");
  // Worked out while rendering, not in an effect after it: a row that leaves is never missing
  // from a render, so React keeps it mounted, and with it its state (a button that says "Stopped").
  type Ghost = { item: T; key: string; index: number; at: number };
  const [track, setTrack] = useState<{ keys: string; items: T[]; ghosts: Ghost[] }>(() => ({ keys, items, ghosts: [] }));
  let ghosts = track.ghosts;
  if (track.keys !== keys) {
    const present = new Set(items.map(keyOf));
    const left = reducedMotion() ? [] : track.items.map((item, index) => ({ item, key: keyOf(item), index, at: now })).filter((g) => !present.has(g.key));
    ghosts = [...track.ghosts.filter((g) => !present.has(g.key) && !left.some((l) => l.key === g.key)), ...left];
    setTrack({ keys, items, ghosts });
  }
  // Each batch of ghosts leaves on its own clock.
  useEffect(() => {
    if (!track.ghosts.length) return;
    const next = Math.min(...track.ghosts.map((g) => g.at + ms));
    const t = setTimeout(() => setTrack((cur) => ({ ...cur, ghosts: cur.ghosts.filter((g) => g.at + ms > Date.now() + 4) })), Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [track.ghosts, ms]);
  const out: { item: T; key: string; gone: boolean; fresh: boolean }[] = items.map((item) => {
    const key = keyOf(item);
    return { item, key, gone: false, fresh: now - (born.current!.get(key) ?? 0) < 600 };
  });
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (out.some((o) => o.key === g.key)) continue;
    out.splice(Math.min(g.index, out.length), 0, { item: g.item, key: g.key, gone: true, fresh: false });
  }
  return out;
}

/**
 * A list row that is rubbed out and folds away once its item has gone, and slides in when it
 * arrives late. The element shape never changes between states, so the row keeps its state
 * (a button that just said "Stopped" still says it while it is erased).
 */
export function Row({ gone, fresh, children, className, ...rest }: { gone?: boolean; fresh?: boolean; children: ReactNode } & React.ComponentProps<"li">) {
  // data-wat-row: ↑/↓ and j/k step through rows (host/keys.ts); a row on its way out is skipped.
  return (
    <li className={cn(gone && "wat-row-out", fresh && "wat-row-in")} aria-hidden={gone || undefined} inert={gone || undefined} data-wat-row={gone ? undefined : ""} {...rest}>
      <div className={className}>{children}</div>
    </li>
  );
}

/** Rolls a number towards its target; used for "GB freed" style counters. */
export function useRolling(target: number, ms = 250): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reducedMotion() || from.current === target) {
      from.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const eased = 1 - (1 - t) ** 3;
      const v = a + (target - a) * eased;
      from.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}

type Phase = "idle" | "confirm" | "running" | "done" | "error";

/* ---- What a button's action runs -------------------------------------------------------
 * The host knows the program, so it can say which tools a button's Action([...]) steps run:
 * whether it changes the machine at all, only copies, or does something that can't be taken back. */
export type ActionInfo = { mutates: boolean; copyOnly: boolean; destructive: boolean };
/** Judges an action; `tool` says which tool a Mutation statement calls (to name what is left of a chain). */
export type ActionJudge = ((action: unknown) => ActionInfo) & { tool?: (statementId: string) => string | undefined };
export const ActionTools = createContext<ActionJudge | null>(null);

/** The machine a screen is about, as its context names it ("macOS 15.2", "Linux 6.8.0"). */
/**
 * Which screen of which session is on show, and how many times undo has drawn it again. A screen
 * that keeps its own progress (a Plan's ticks) keeps it under this key, so going back and forth
 * keeps the ticks, and an undo can reopen the step it took back.
 */
export const ScreenKey = createContext<{ id: string; redraws: number } | null>(null);
export const MachineOS = createContext("");
/** Its home folder ("/Users/sam"), so a path on screen can read "~/code/api". */
export const MachineHome = createContext("");
/** A host that can make a share card of a fix (the desktop app, the web demo): called with what the card says. Null: no "share card" link. */
export type ShareAsk = { kind: "fixed" | "typed"; problem: string; error?: string; fixed: string; command?: string };
export const ShareHost = createContext<((ask: ShareAsk) => void) | null>(null);

/**
 * A path as it reads on a screen: the home folder as ~, and a long one cut in the middle, keeping
 * where it starts and the file it ends in ("~/code/…/scripts/seed.js"). Anything else as it is.
 */
export function tidyPath(value: string, home: string, max = 36): string {
  const v = value.trim();
  if (!/^(?:\/|~\/)[^\s]*$/.test(v)) return value;
  const h = home.replace(/\/+$/, "");
  let p = h && h !== "/" && (v === h || v.startsWith(`${h}/`)) ? `~${v.slice(h.length)}` : v;
  if (p.length <= max) return p;
  const parts = p.split("/");
  // Keep the first two parts ("~/code", "/usr/local") and as many from the end as fit.
  const head = parts.slice(0, p.startsWith("/") ? 3 : 2);
  const tail: string[] = [];
  for (let i = parts.length - 1; i >= head.length; i--) {
    const next = [parts[i]!, ...tail];
    if (tail.length && [...head, "…", ...next].join("/").length > max) break;
    tail.unshift(parts[i]!);
  }
  if (head.length + tail.length >= parts.length) return p;
  p = [...head, "…", ...tail].join("/");
  return p;
}
/** Where trash_paths puts things there: the Mac's Trash, or the freedesktop Trash everywhere else. */
export function trashDir(os: string): string {
  const name = os || (typeof navigator !== "undefined" ? navigator.platform : "");
  return /mac|darwin/i.test(name) ? "~/.Trash/" : "~/.local/share/Trash/files/";
}

const runSteps = (action: unknown): { statementId: string; refType: string }[] => {
  const a = (action && typeof action === "object" ? action : {}) as { steps?: unknown };
  const steps = Array.isArray(a.steps) ? a.steps : [a];
  return steps.filter((s): s is { type: string; statementId: string; refType: string } => !!s && typeof s === "object" && (s as { type?: unknown }).type === "run");
};

/** What each Mutation statement of a program calls: `name = Mutation("tool", ...)`, the last one written winning. */
export function mutationTools(lang: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of lang.matchAll(/(?:^|\n)[ \t]*([A-Za-z_][\w]*)[ \t]*=[ \t]*Mutation\(\s*"([^"\\]+)"/g)) out.set(m[1]!, m[2]!);
  return out;
}

/** The tools an action's change steps call, in order ("" for a step whose tool isn't known). */
export const stepTools = (action: unknown, tool?: (statementId: string) => string | undefined): string[] =>
  runSteps(action).filter((s) => s.refType === "mutation").map((s) => tool?.(s.statementId) ?? "");

/** An action's steps, judged by the tools they run. A mutation step whose tool isn't known counts as changing the machine. */
export function actionInfo(action: unknown, tools: Map<string, string> | null): ActionInfo {
  const names = runSteps(action).filter((s) => s.refType === "mutation").map((s) => tools?.get(s.statementId) ?? "?");
  return {
    mutates: names.length > 0,
    copyOnly: names.length > 0 && names.every((t) => t === "clipboard_copy"),
    // (anything that asks first: destructive, or editing the project, or leaving the machine)
    destructive: names.some((t) => t !== "?" && isMutation(t) && asksFirst(t)),
  };
}

/* ---- What is left of a chain that stopped part way ---------------------------------------
 * A chain stops at the first change that fails. The changes before it ran and stay done (an undo
 * that ran must never run twice), so finishing means running the failed step and the ones after
 * it, and nothing before. */
export type Rest = {
  action: { steps: unknown[] };
  label: string;
  command?: string;
  ran: number;
  /** Every destructive step left names what it touches in `label` (only the failed step's arguments are known). */
  named: boolean;
};

/** "the file" for a path given absolute: its name. */
const fileName = (v: unknown) => (typeof v === "string" ? v.replace(/\/+$/, "").split("/").pop() ?? "" : "");
/** A path as its last two parts, enough to tell one project's node_modules from another's: "api/node_modules". */
const shortPath = (v: unknown) => (typeof v === "string" ? v.replace(/\/+$/, "").split("/").slice(-2).join("/") : "");
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
const list = (xs: string[]) => (xs.length <= 3 ? (xs.length === 1 ? xs[0]! : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`) : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);
/** What each step left does, in a few words, with the arguments of the step that failed when there are some. */
const DOES: Record<string, (a: Record<string, unknown>, part: string) => string> = {
  git_untrack: (a) => `untrack ${fileName(a.path) || "the file"}`,
  gitignore_add: (a) => `ignore ${typeof a.pattern === "string" && a.pattern ? a.pattern : "it"}`,
  command_rerun: (_, part) => (part ? `rerun ${part}` : "rerun it"),
  process_kill: (a) => (Number(a.pid) > 0 ? `stop pid ${a.pid}` : "stop it"),
  git_undo_commit: () => "undo the commit",
  git_revert: () => "revert the commit",
  git_discard_last: (a) => (typeof a.repo === "string" ? `drop the last commit in ${fileName(a.repo)}` : "drop the commit"),
  clipboard_copy: () => "copy it",
  open_url: () => "open the page",
  trash_paths: (a) => (strings(a.paths).length ? `move ${list(strings(a.paths).map(shortPath))} to the Trash` : "move them to the Trash"),
  git_delete_branches: (a) => (strings(a.branches).length ? `delete ${list(strings(a.branches))}` : "delete the branches"),
  docker_remove: (a) => (strings(a.images).length + strings(a.volumes).length ? `remove ${list([...strings(a.images), ...strings(a.volumes)])}` : "remove them"),
  media_convert: () => "convert it",
  reveal_path: () => "show it in the file manager",
  trash_put_back: (a) => (fileName(a.originalPath) ? `put ${fileName(a.originalPath)} back` : "put it back"),
  package_add: (a) => (strings(a.names).length ? `add ${list(strings(a.names))}` : "add the package"),
  docker_start: () => "start Docker",
  chmod_exec: (a) => (fileName(a.path) ? `let ${fileName(a.path)} run` : "let it run"),
  git_pull_rebase: () => "pull and replay your commits",
  git_push: (a) => (Number(a.commits) > 0 ? `push ${a.commits} commit${Number(a.commits) === 1 ? "" : "s"}` : "push"),
};

const isChange = (s: unknown): s is { type: string; statementId: string; refType: string } =>
  !!s && typeof s === "object" && (s as { type?: unknown }).type === "run" && (s as { refType?: unknown }).refType === "mutation";

/**
 * The events of this action's own changes, in order. Tool events go to every listener, so a change
 * another button finishes while this one runs (a copy clicked meanwhile, or another button running
 * the same tool) is heard here too: it must not count as a step of this chain that ran (its rest
 * would skip a step) or as this chain's failure. `chain`: this run's id (callingAs); only events
 * carrying it are its own, whatever tool they name. Then matched by the tool each step calls, in
 * order; without `tool` (no program to read), all of them.
 */
export function ownEvents(action: unknown, events: ToolEvent[], tool?: (id: string) => string | undefined, chain?: string): ToolEvent[] {
  if (chain) events = events.filter((e) => e.chain === chain || (!e.tool && !e.chain));
  if (!tool) return events;
  const want = runSteps(action).filter((s) => s.refType === "mutation").map((s) => tool(s.statementId));
  if (want.some((t) => !t)) return events;
  const out: ToolEvent[] = [];
  let step = 0;
  for (const e of events) {
    // (no tool: the action itself threw before a step could report)
    if (e.tool) {
      if (e.tool !== want[step]) continue;
      step++;
    }
    out.push(e);
    if (!e.ok) break;
  }
  return out;
}

/**
 * The steps left once a chain stopped: the failed change and everything after it, named for what
 * they do ("Untrack .env and ignore it", "Rerun npm run dev"). `events`: the tool events of the
 * run that stopped, in order (each change reports once). `command`: the button's command, whose
 * `&&` parts are its changes when there are as many of them. null when nothing is left.
 */
export function restOf(action: unknown, events: ToolEvent[], command: string | undefined, tool?: (id: string) => string | undefined, chain?: string): Rest | null {
  const a = (action && typeof action === "object" ? action : {}) as { steps?: unknown };
  const all: unknown[] = Array.isArray(a.steps) ? a.steps : [action];
  const mine = ownEvents(action, events, tool, chain);
  const ran = mine.filter((e) => e.ok && e.tool && isMutation(e.tool)).length;
  const changes = all.filter(isChange);
  if (ran === 0 || ran >= changes.length) return null;
  const at = all.indexOf(changes[ran]!);
  const steps = all.slice(at);
  const failed = mine.find((e) => !e.ok);
  const parts = (command ?? "").split(/\s*&&\s*/).filter(Boolean);
  const own = parts.length === changes.length ? parts.slice(ran) : [];
  let named = true;
  const left = changes.slice(ran).map((s, i) => {
    const name = tool?.(s.statementId) ?? (i === 0 ? failed?.tool : undefined) ?? "";
    const args = i === 0 && failed?.tool === name ? (failed.args ?? {}) : {};
    const said = DOES[name]?.(args, own[i] ?? "") ?? "";
    // A destructive step after the failed one: its arguments are only read when it runs.
    if ((!name || asksFirst(name)) && (i > 0 || said === "" || said === DOES[name]?.({}, ""))) named = false;
    return said;
  });
  const said = left.every(Boolean) ? [...new Set(left)] : [];
  const words = said.length ? (said.length === 1 ? said[0]! : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`) : "finish the rest";
  return { action: { steps }, label: words[0]!.toUpperCase() + words.slice(1), command: own.length ? own.join(" && ") : undefined, ran, named };
}

export type RunButtonProps = {
  label: string;
  /** Equivalent shell command, shown beneath so the user can read what will happen. */
  command?: string;
  action: unknown;
  kind?: Kind;
  /** When set, the first click only asks this question; the second click runs. */
  confirm?: string;
  /** Extra detail listed inside the confirm step: exactly what will be touched. */
  confirmDetail?: ReactNode;
  /** A small line inside the armed button, under its question: "node · pid 4127". */
  confirmNote?: string;
  result?: MutationState;
  doneLabel?: string;
  disabled?: boolean;
  /** Runs right before the action (e.g. to write the current selection into a $variable). */
  before?: () => void | Promise<void>;
  /** Marks the button the Enter key runs. Only one per screen should set it. */
  primaryKey?: boolean;
  block?: boolean;
  /** A button that finishes what another started (the rest of its chain) reports as that one, so
   *  the screen treats the whole option as done, and as having changed the machine. */
  reportAs?: string;
  /** What sits right under the button (ActionButton's command line and its "how?"), given the
   *  command as it reads now: frozen at click time, so it keeps saying what actually ran. When
   *  given, the command is on screen already, so it isn't repeated in the panel's status line. */
  under?: (command: string) => ReactNode;
  /** What it does to the repo, when a graph is drawn above it (else worked out from its tools and command). */
  gitOp?: GitOp | null;
};

/**
 * The only way a screen changes the machine. Nothing runs on render: the user clicks,
 * destructive actions take a second click, and the result is announced. From the keyboard
 * (Enter, Space, 1-9), anything that changes the machine takes a second press too, unless all
 * it does is copy: the first only arms it ("press again").
 */
export function RunButton(p: RunButtonProps) {
  const trigger = useTriggerAction();
  const streaming = useIsStreaming();
  const [phase, setPhase] = useState<Phase>("idle");
  const [localError, setLocalError] = useState("");
  const armedAt = useRef(0);
  const judge = useContext(ActionTools);
  const info = judge ? judge(p.action) : actionInfo(p.action, null);
  // The question the second press answers. A destructive action always has one: the screen's own,
  // or (should a screen ever leave it out) the label asked back.
  const question = p.confirm || (info.destructive ? `${p.label}?` : undefined);
  // Armed by a key with no question to ask: the label stays, and the button says "press again".
  const [byKeys, setByKeys] = useState(false);
  // The command is built from live data ("kill " + owner.pid). Freeze it at click time so the
  // line under a finished button keeps saying what actually ran.
  const ran = useRef<string | undefined>(undefined);
  const kind = p.kind ?? "secondary";

  // A chain that failed after an earlier step changed the machine (undone, then untracking .env
  // failed) can't simply run again: that would repeat the steps that worked (undo a second commit,
  // stop a pid that may now be someone else's). It stays failed, says why, and offers only what is left.
  const [partial, setPartial] = useState(false);
  // The mutation's own status is the source of truth once we have started it.
  const status = p.result?.status;
  useEffect(() => {
    if (phase !== "running" && phase !== "done" && phase !== "error") return;
    if (status === "error") setPhase("error");
    // (not once it stopped part way: the mutation may have worked in the run that finished it,
    // and that run says so itself)
    else if (status === "success" && phase === "error" && !partial) setPhase("done");
  }, [status, phase, partial]);

  const report = useContext(RunOutcome);
  // Under a drawn graph, pointing at a git button draws what it would do; pressing it keeps that
  // drawn until git's own answer is read.
  const gitSink = useContext(GitPreview);
  const gitFrom = useId();
  const gitAsk = useMemo(() => {
    if (!gitSink) return null;
    const op = p.gitOp !== undefined ? p.gitOp : gitOpOfButton(stepTools(p.action, judge?.tool), p.command);
    return op ? { op, label: p.label } : null;
  }, [gitSink, p.gitOp, p.action, p.command, p.label, judge]);
  const [note, setNote] = useState("");
  // What is left of it, offered as its own button: the failed step and the ones after it.
  const [rest, setRest] = useState<Rest | null>(null);
  const as = p.reportAs ?? p.label;
  const run = async () => {
    ran.current = p.command;
    if (gitAsk) gitSink?.press(gitAsk, gitFrom);
    setPhase("running");
    setLocalError("");
    setNote("");
    const events: ToolEvent[] = [];
    const chain = newChain();
    const off = onToolEvent((e) => events.push(e));
    try {
      await p.before?.();
      // One step at a time, each started as this run (callingAs), so every tool event says whose it
      // is. A change that fails, or never ran, ends the chain there, as OpenUI's own loop would.
      const plan = p.action as { steps?: unknown[] } | null;
      if (plan && Array.isArray(plan.steps)) {
        for (const step of plan.steps) {
          const before = events.length;
          await callingAs(chain, () => trigger(p.label, undefined, { steps: [step] } as never));
          if (!isChange(step)) continue;
          const heard = events.slice(before).filter((e) => e.chain === chain);
          if (heard.some((e) => !e.ok)) break;
          if (!heard.length && watched) {
            // OpenUI didn't run it: that same change is already running from another click.
            events.push({ tool: judge?.tool?.(step.statementId) ?? "", ok: false, message: "That is already running.", chain });
            break;
          }
        }
      } else await callingAs(chain, () => trigger(p.label, undefined, p.action as never));
    } catch (e) {
      events.push({ tool: "", ok: false, message: e instanceof Error ? e.message : String(e), chain });
    } finally {
      off();
    }
    // (only this button's own steps: another button's change finishing meanwhile is not one of them)
    const mine = ownEvents(p.action, events, judge?.tool, chain);
    const failure = mine.find((e) => !e.ok);
    if (failure) {
      const changed = mine.some((e) => e.ok && !e.note && !ONLY_LOOKS.has(e.tool));
      setPartial(changed);
      setRest(changed ? restOf(p.action, mine, ran.current, judge?.tool, chain) : null);
      // The chain stopped before its reads (@Run(log) at the end): read them anyway, so the
      // screen shows the machine as it is now, not the commit that was just undone.
      const reads = runSteps(p.action).filter((s) => s.refType !== "mutation");
      if (changed && reads.length) void Promise.resolve(trigger(p.label, undefined, { steps: reads } as never)).catch(() => {});
      setLocalError(failure.message);
      if (!changed) gitSink?.fail(gitFrom);
      setPhase("error");
      report?.({ label: as, phase: "error", note: failure.message, changed: changed || !!p.reportAs });
      setMood("worried");
      return;
    }
    const n = mine.filter((e) => e.note).map((e) => e.message).pop() ?? "";
    setNote(n);
    setPhase((cur) => (cur === "running" ? "done" : cur));
    const changes = mine.filter((e) => e.ok && !e.note && !ONLY_LOOKS.has(e.tool));
    // (a rerun typed into the terminal is sent, not a fix: how it went is the terminal's to say)
    const typedOnly = !p.reportAs && changes.length > 0 && changes.every((e) => e.tool === "command_rerun");
    const told = changes.filter((e) => TELLS.has(e.tool) && e.said).map((e) => e.said!).pop();
    const stopped = Number(changes.filter((e) => e.tool === "process_kill").map((e) => e.args?.pid).pop()) || undefined;
    report?.({ label: as, phase: "done", note: n, changed: !!p.reportAs || changes.length > 0, typedOnly, told, stopped });
    setMood(typedOnly ? "look" : "happy");
  };

  const onClick = (e: React.MouseEvent) => {
    if (phase === "running" || phase === "done" || (phase === "error" && partial)) return;
    // A press made with a key (Enter, Space, or 1-9 pressing it for you) arms; a screen reader's press is a click.
    const fromKeys = pressedByKey(e.currentTarget);
    if (phase !== "confirm" && (question || (fromKeys && info.mutates && !info.copyOnly))) {
      armedAt.current = Date.now();
      setByKeys(!question);
      setPhase("confirm");
      setMood("look");
      return;
    }
    // Guard against a double-click sailing straight through the confirm step.
    if (phase === "confirm" && Date.now() - armedAt.current < 350) return;
    void run();
  };

  const failed = phase === "error" || (phase !== "idle" && phase !== "confirm" && status === "error");
  const done = !failed && phase === "done";
  const stuck = failed && partial;
  const error = p.result?.error || localError;
  const inactive = p.disabled || streaming || !p.action;

  const asking = phase === "confirm";
  // Armed by a key, nothing to ask: the same button, saying it wants a second press.
  const again = asking && byKeys && !question;
  let text: ReactNode = p.label;
  if (asking && !again) text = question;
  else if (done) text = p.doneLabel || (info.copyOnly ? "Copied" : "Done");
  else if (stuck) text = "Stopped part way";
  else if (failed) text = "Try again";

  const showKey = (p.primaryKey && (phase === "idle" || asking) && !inactive) || again;
  const danger = (asking && !again) || kind === "danger" || failed;
  const filled = !done && (asking || (kind === "primary" && !failed));
  const small = p.block === false;
  // The equivalent shell command is shown in the panel's status line while the button is
  // hovered or focused, the way a browser shows where a link goes.
  const command = (phase === "running" || done ? ran.current : undefined) ?? p.command;
  const tell = (on: boolean) => {
    // (only while it can still be pressed: a done button has nothing left to show)
    if (gitSink && gitAsk) gitSink.hover(on && (phase === "idle" || phase === "confirm") ? gitAsk : null, gitFrom);
    if (!p.under) window.dispatchEvent(new CustomEvent("wat:command", { detail: on ? command : "" }));
  };
  // Focus only tells while the keyboard is driving: a screen putting focus on its yellow button
  // for you is not you pointing at it.
  const onFocus = () => keyboardInUse() && tell(true);
  const keys = useKeyboardInUse();
  const box = useRef<HTMLDivElement>(null);
  const cancel = () => {
    setPhase("idle");
    setByKeys(false);
    box.current?.querySelector<HTMLElement>("[data-wat-act]")?.focus({ preventScroll: true });
  };
  // The rest arrives under the button that stopped: focus, if it was there, goes with it.
  const restRef = useRef<HTMLDivElement>(null);
  const offered = stuck && !!rest;
  useEffect(() => {
    if (!offered || !box.current?.contains(document.activeElement)) return;
    restRef.current?.querySelector<HTMLElement>("[data-wat-act]")?.focus({ preventScroll: true });
  }, [offered]);
  // A button that goes away while hovered must not leave its command in the status line.
  useEffect(() => () => void window.dispatchEvent(new CustomEvent("wat:command", { detail: "" })), []);
  // nor its preview in the drawing
  useEffect(() => () => gitSink?.hover(null, gitFrom), [gitSink, gitFrom]);

  return (
    <div ref={box} className={cn("flex flex-col gap-1.5", small && "items-end")} data-phase={failed ? "error" : phase} onMouseEnter={() => tell(true)} onMouseLeave={() => tell(false)} onFocus={(e) => !restRef.current?.contains(e.target) && onFocus()} onBlur={(e) => !restRef.current?.contains(e.target) && tell(false)}>
      <div className="flex items-center gap-3" data-run-row="">
        {/* A long label wraps, balanced, in the room the key leaves it; the key sits on its last line. */}
        <InkBox
          as="button"
          type="button"
          fill={filled ? "hatch" : "none"}
          tone={danger ? "color-mix(in srgb, var(--pen) 45%, transparent)" : undefined}
          stroke={done ? OK : danger ? RED : INK}
          weight={kind === "primary" || asking ? MARKER : PEN}
          radius={small ? 8 : 12}
          className={cn(
            "flex flex-wrap content-center items-baseline-last justify-between gap-x-3 text-left font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-45",
            small ? "min-h-8 px-3 py-1 text-label" : "min-h-12 flex-1 px-4 py-2.5 text-body",
            done && "text-ok",
            danger && !filled && !done && "text-pen",
          )}
          onClick={onClick}
          disabled={inactive && phase === "idle"}
          aria-disabled={phase === "running" || done || stuck || undefined}
          title={command}
          data-wat-primary={p.primaryKey && !done && !stuck ? "" : undefined}
          data-wat-act=""
        >
          <span className="flex min-w-0 flex-1 items-center gap-2 text-balance">
            {phase === "running" && <Scribble color="currentColor" />}
            {done && <Tick />}
            {asking && !again && p.confirmNote ? (
              <span className="flex flex-col">
                {text}
                <span className="font-mono text-note leading-5 font-normal">{p.confirmNote}</span>
              </span>
            ) : (
              text
            )}
          </span>
          {showKey && (
            <span className="shrink-0 text-label font-normal whitespace-nowrap opacity-60" aria-hidden="true">
              {again ? "press again" : <ReturnKey />}
            </span>
          )}
        </InkBox>
        {asking && (
          <button type="button" className="px-1 text-body underline decoration-ink-soft underline-offset-4" onClick={cancel} aria-keyshortcuts="Escape" data-wat-cancel="">
            Cancel
            {keys && !small && <span className="ml-1.5 inline-block font-mono text-note no-underline opacity-55" aria-hidden="true">esc</span>}
          </button>
        )}
        {/* out of the flow (sr-only), so arming or finishing doesn't move anything */}
        <span role="status" aria-live="polite" className="sr-only">{asking ? `${again ? p.label : question}${!again && p.confirmNote ? ` ${p.confirmNote}` : ""}. Press again to confirm, or Escape to cancel.` : done ? p.doneLabel || (info.copyOnly ? "Copied" : `${p.label}: done`) : ""}</span>
      </div>
      {asking && !again && p.confirmDetail && (
        <div className="wat-open">
          <div className="px-1 text-label text-muted-foreground">{p.confirmDetail}</div>
        </div>
      )}
      {p.under?.(command ?? "")}
      <div role="status" aria-live="polite" className="empty:hidden">
        {failed && <p className="px-1 text-label text-pen">{error || "That didn't work."}</p>}
        {stuck && (
          <p className="px-1 text-label text-muted-foreground">
            {rest
              ? `${rest.ran === 1 ? "The first step ran" : `The first ${rest.ran} steps ran`}, so this button does only what's left.`
              : "The steps before it did run, so it won't run again from here."}
          </p>
        )}
        {done && note && <p className="px-1 text-label text-muted-foreground">{note}</p>}
      </div>
      {stuck && rest && (
        // Only what is left, as its own button, under the same rules: a click runs it, a key arms
        // it, anything destructive asks first.
        <div ref={restRef} className="pt-1.5" data-wat-rest="">
          <RunButton
            label={rest.label}
            command={rest.command}
            action={rest.action}
            // A destructive step it can't name yet (its arguments are read when it runs) keeps the
            // first button's question, which names everything that button touches.
            confirm={rest.named ? undefined : p.confirm}
            kind={kind === "danger" ? "danger" : kind}
            doneLabel={p.doneLabel}
            primaryKey={p.primaryKey}
            block={p.block}
            reportAs={as}
          />
        </div>
      )}
    </div>
  );
}

/** Reads a tool's answer outside a Query (the host's tool provider): FixCard's follow-up looks, the field guide's line under a fix, Your turn. */
export const LookUp = createContext<((tool: string, args: Record<string, unknown>) => Promise<unknown>) | null>(null);
