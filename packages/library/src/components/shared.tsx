import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useIsQueryLoading, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { cn } from "cn";
import { InkBox, InkSkeleton, Scribble, Tick, INK, OK, RED } from "../ink/ink";
import { projectHue } from "@wat/tools/format";
import { isDestructive, isMutation } from "@wat/tools/specs";
import type { MutationState } from "../util";
import { keyboardInUse, useKeyboardInUse } from "../host/keys";

export type Kind = "primary" | "secondary" | "danger";

/* ---- Tool outcomes ------------------------------------------------------------------
 * Tools report a failure as {ok: false, message}. The host wraps every tool so such a result
 * throws (OpenUI then stops the action chain) and is announced here, so the button that
 * started the chain can say what actually happened, even when it was step three that failed.
 * A fallback that worked differently from what was asked (the command went to the clipboard
 * instead of the terminal) is announced as a note. */
export type ToolEvent = { tool: string; ok: boolean; message: string; note?: boolean };
const bus = typeof EventTarget !== "undefined" ? new EventTarget() : null;
const emit = (e: ToolEvent) => bus?.dispatchEvent(new CustomEvent("tool", { detail: e }));
export function onToolEvent(fn: (e: ToolEvent) => void): () => void {
  const h = (ev: Event) => fn((ev as CustomEvent<ToolEvent>).detail);
  bus?.addEventListener("tool", h);
  return () => bus?.removeEventListener("tool", h);
}
type Tools = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
export function watchTools(tools: Tools, isMutation: (name: string) => boolean): Tools {
  return Object.fromEntries(
    Object.entries(tools).map(([name, fn]) => [
      name,
      async (args: Record<string, unknown>) => {
        let out: unknown;
        try {
          out = await fn(args);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (isMutation(name)) emit({ tool: name, ok: false, message });
          throw e;
        }
        const o = (out && typeof out === "object" ? out : {}) as { ok?: unknown; message?: unknown; method?: unknown };
        if (o.ok === false) {
          const message = typeof o.message === "string" && o.message ? o.message : "That didn't work.";
          if (isMutation(name)) emit({ tool: name, ok: false, message });
          throw new Error(message);
        }
        if (isMutation(name) && o.method === "clipboard" && typeof o.message === "string") emit({ tool: name, ok: true, message: o.message, note: true });
        return out;
      },
    ]),
  );
}

/**
 * True once the screen is written and its queries have answered at least once. Until then an
 * empty list means "not known yet", never "nothing there": a screen must not say "Nothing
 * running" while it is still asking.
 */
export function useSettled(): boolean {
  const streaming = useIsStreaming();
  const loading = useIsQueryLoading();
  const [settled, setSettled] = useState(false);
  const busy = streaming || loading;
  useEffect(() => {
    if (settled || busy) return;
    // Queries start in an effect after the last chunk; give them a beat to register.
    const t = setTimeout(() => setSettled(true), 150);
    return () => clearTimeout(t);
  }, [busy, settled]);
  return settled;
}

/** Tells the duck in the header how things went. */
export type Mood = "happy" | "worried" | "look" | "calm";
export const setMood = (m: Mood) => typeof window !== "undefined" && window.dispatchEvent(new CustomEvent("wat:mood", { detail: m }));

/** Screens that change once an action has worked (FixCard, CommitUndo) listen here. */
export type Outcome = { label: string; phase: "done" | "error"; note: string };
export const RunOutcome = createContext<((o: Outcome) => void) | null>(null);

/** A small filled dot whose hue is derived from the project name: same project, same colour, every screen. */
export function ProjectDot({ name }: { name: string }) {
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: `oklch(0.7 0.14 ${projectHue(name || "?")})` }} aria-hidden="true" />;
}

export function Project({ name }: { name: string }) {
  if (!name) return null;
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      <ProjectDot name={name} />
      {name}
    </span>
  );
}

export function Cmd({ children, prompt = true, className }: { children: ReactNode; prompt?: boolean; className?: string }) {
  return (
    <code className={cn("font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground", className)}>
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
  return <article className={cn("flex flex-col gap-5", className)} {...props} />;
}
export function Title({ className, ...props }: React.ComponentProps<"h1">) {
  return <h1 className={cn("text-[26px] leading-[1.15] font-bold tracking-tight text-balance", className)} {...props} />;
}
export function Lede({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("text-[15px] leading-snug text-muted-foreground text-pretty", className)} {...props} />;
}

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps rows that just left a list around for a moment, marked gone, at the place they were,
 * so they can be rubbed out and the list can close up instead of jumping.
 */
export function useExiting<T>(items: T[], keyOf: (t: T) => string, ms = 560): { item: T; key: string; gone: boolean; fresh: boolean }[] {
  const prev = useRef<T[]>(items);
  // When each key first showed up, so rows that arrive after the screen is up can slide in.
  const born = useRef<Map<string, number> | null>(null);
  const now = Date.now();
  if (!born.current) born.current = new Map(items.map((i) => [keyOf(i), 0]));
  for (const i of items) if (!born.current.has(keyOf(i))) born.current.set(keyOf(i), now);
  const [ghosts, setGhosts] = useState<{ item: T; key: string; index: number }[]>([]);
  const keys = items.map(keyOf).join("\u0000");
  useLayoutEffect(() => {
    const now = new Set(items.map(keyOf));
    const gone = prev.current.map((item, index) => ({ item, key: keyOf(item), index })).filter((g) => !now.has(g.key));
    prev.current = items;
    setGhosts((g) => g.filter((x) => !now.has(x.key)));
    if (!gone.length || reducedMotion()) return;
    setGhosts((g) => [...g, ...gone.filter((x) => !g.some((y) => y.key === x.key))]);
    // Not cleared on the next change: each batch of ghosts leaves on its own clock.
    setTimeout(() => setGhosts((g) => g.filter((x) => !gone.some((y) => y.key === x.key))), ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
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
export const ActionTools = createContext<((action: unknown) => ActionInfo) | null>(null);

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

/** An action's steps, judged by the tools they run. A mutation step whose tool isn't known counts as changing the machine. */
export function actionInfo(action: unknown, tools: Map<string, string> | null): ActionInfo {
  const names = runSteps(action).filter((s) => s.refType === "mutation").map((s) => tools?.get(s.statementId) ?? "?");
  return {
    mutates: names.length > 0,
    copyOnly: names.length > 0 && names.every((t) => t === "clipboard_copy"),
    destructive: names.some((t) => t !== "?" && isMutation(t) && isDestructive(t)),
  };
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

  // The mutation's own status is the source of truth once we have started it.
  const status = p.result?.status;
  useEffect(() => {
    if (phase !== "running" && phase !== "done" && phase !== "error") return;
    if (status === "error") setPhase("error");
    else if (status === "success" && phase === "error") setPhase("done");
  }, [status, phase]);

  const report = useContext(RunOutcome);
  const [note, setNote] = useState("");
  const run = async () => {
    ran.current = p.command;
    setPhase("running");
    setLocalError("");
    setNote("");
    const events: ToolEvent[] = [];
    const off = onToolEvent((e) => events.push(e));
    try {
      await p.before?.();
      await trigger(p.label, undefined, p.action as never);
    } catch (e) {
      events.push({ tool: "", ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      off();
    }
    const failure = events.find((e) => !e.ok);
    if (failure) {
      setLocalError(failure.message);
      setPhase("error");
      report?.({ label: p.label, phase: "error", note: failure.message });
      setMood("worried");
      return;
    }
    const n = events.filter((e) => e.note).map((e) => e.message).pop() ?? "";
    setNote(n);
    setPhase((cur) => (cur === "running" ? "done" : cur));
    report?.({ label: p.label, phase: "done", note: n });
    setMood("happy");
  };

  const onClick = (e: React.MouseEvent) => {
    if (phase === "running" || phase === "done") return;
    // A click from a key press (Enter, Space, or 1-9 pressing it for you) comes with no mouse clicks counted.
    const fromKeys = e.detail === 0;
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
  const error = p.result?.error || localError;
  const inactive = p.disabled || streaming || !p.action;

  const asking = phase === "confirm";
  // Armed by a key, nothing to ask: the same button, saying it wants a second press.
  const again = asking && byKeys && !question;
  let text: ReactNode = p.label;
  if (asking && !again) text = question;
  else if (done) text = p.doneLabel || "Done";
  else if (failed) text = "Try again";

  const showKey = (p.primaryKey && (phase === "idle" || asking) && !inactive) || again;
  const danger = (asking && !again) || kind === "danger" || failed;
  const filled = !done && (asking || (kind === "primary" && !failed));
  const small = p.block === false;
  // The equivalent shell command is shown in the panel's status line while the button is
  // hovered or focused, the way a browser shows where a link goes.
  const command = (phase === "running" || done ? ran.current : undefined) ?? p.command;
  const tell = (on: boolean) => window.dispatchEvent(new CustomEvent("wat:command", { detail: on ? command : "" }));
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
  // A button that goes away while hovered must not leave its command in the status line.
  useEffect(() => () => void window.dispatchEvent(new CustomEvent("wat:command", { detail: "" })), []);

  return (
    <div ref={box} className={cn("flex flex-col gap-1.5", small && "items-end")} data-phase={failed ? "error" : phase} onMouseEnter={() => tell(true)} onMouseLeave={() => tell(false)} onFocus={onFocus} onBlur={() => tell(false)}>
      <div className="flex items-center gap-3" data-run-row="">
        <InkBox
          as="button"
          type="button"
          fill={filled ? "hatch" : "none"}
          tone={danger ? "color-mix(in srgb, var(--pen) 45%, transparent)" : undefined}
          stroke={done ? OK : danger ? RED : INK}
          weight={kind === "primary" || asking ? 2 : 1.5}
          radius={small ? 8 : 12}
          className={cn(
            "flex items-center justify-between gap-2 text-left font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-45",
            small ? "min-h-8 px-3 py-1 text-sm" : "min-h-12 flex-1 px-4 py-2.5 text-[17px]",
            done && "text-ok",
            danger && !filled && !done && "text-pen",
          )}
          onClick={onClick}
          disabled={inactive && phase === "idle"}
          aria-disabled={phase === "running" || done || undefined}
          title={command}
          data-wat-primary={p.primaryKey && !done ? "" : undefined}
          data-wat-act=""
        >
          <span className="flex items-center gap-2">
            {phase === "running" && <Scribble color={filled ? INK : "currentColor"} />}
            {done && <Tick />}
            {asking && !again && p.confirmNote ? (
              <span className="flex flex-col">
                {text}
                <span className="font-mono text-xs leading-5 font-medium">{p.confirmNote}</span>
              </span>
            ) : (
              text
            )}
          </span>
          {showKey && (
            <span className="shrink-0 text-sm font-normal whitespace-nowrap opacity-60" aria-hidden="true">
              {again ? "press again" : "↵"}
            </span>
          )}
        </InkBox>
        {asking && (
          <button type="button" className="px-1 text-[15px] underline decoration-ink-soft underline-offset-4" onClick={cancel} aria-keyshortcuts="Escape" data-wat-cancel="">
            Cancel
            {keys && !small && <span className="ml-1.5 inline-block font-mono text-xs no-underline opacity-55" aria-hidden="true">esc</span>}
          </button>
        )}
        {/* out of the flow (sr-only), so arming doesn't move anything */}
        <span role="status" aria-live="polite" className="sr-only">{asking ? `${again ? p.label : question}${!again && p.confirmNote ? ` ${p.confirmNote}` : ""}. Press again to confirm, or Escape to cancel.` : ""}</span>
      </div>
      {asking && !again && p.confirmDetail && <div className="px-1 text-sm text-muted-foreground">{p.confirmDetail}</div>}
      <div role="status" aria-live="polite" className="empty:hidden">
        {failed && <p className="px-1 text-sm text-pen">{error || "That didn't work."}</p>}
        {done && note && <p className="px-1 text-sm text-muted-foreground">{note}</p>}
        {done && <span className="sr-only">{p.doneLabel || `${p.label}: done`}</span>}
      </div>
    </div>
  );
}
