import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { cn } from "cn";
import { InkBox, InkSkeleton, Scribble, Tick, INK, OK, RED } from "../ink/ink";
import { projectHue } from "@wat/tools/format";
import type { MutationState } from "../util";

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
 * destructive actions take a second click, and the result is announced.
 */
export function RunButton(p: RunButtonProps) {
  const trigger = useTriggerAction();
  const streaming = useIsStreaming();
  const [phase, setPhase] = useState<Phase>("idle");
  const [localError, setLocalError] = useState("");
  const armedAt = useRef(0);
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
      return;
    }
    const n = events.filter((e) => e.note).map((e) => e.message).pop() ?? "";
    setNote(n);
    setPhase((cur) => (cur === "running" ? "done" : cur));
    report?.({ label: p.label, phase: "done", note: n });
  };

  const onClick = () => {
    if (phase === "running" || phase === "done") return;
    if (p.confirm && phase !== "confirm") {
      armedAt.current = Date.now();
      setPhase("confirm");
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

  let text: ReactNode = p.label;
  if (phase === "confirm") text = p.confirm;
  else if (done) text = p.doneLabel || "Done";
  else if (failed) text = "Try again";

  const showKey = p.primaryKey && (phase === "idle" || phase === "confirm") && !inactive;
  const danger = phase === "confirm" || kind === "danger" || failed;
  const filled = !done && (phase === "confirm" || (kind === "primary" && !failed));
  const small = p.block === false;
  // The equivalent shell command is shown in the panel's status line while the button is
  // hovered or focused, the way a browser shows where a link goes.
  const command = (phase === "running" || done ? ran.current : undefined) ?? p.command;
  const tell = (on: boolean) => window.dispatchEvent(new CustomEvent("wat:command", { detail: on ? command : "" }));
  // A button that goes away while hovered must not leave its command in the status line.
  useEffect(() => () => void window.dispatchEvent(new CustomEvent("wat:command", { detail: "" })), []);

  return (
    <div className={cn("flex flex-col gap-1.5", small && "items-end")} data-phase={failed ? "error" : phase} onMouseEnter={() => tell(true)} onMouseLeave={() => tell(false)} onFocus={() => tell(true)} onBlur={() => tell(false)}>
      <div className="flex items-center gap-3" data-run-row="">
        <InkBox
          as="button"
          type="button"
          fill={filled ? "hatch" : "none"}
          tone={danger ? "color-mix(in srgb, var(--pen) 45%, transparent)" : undefined}
          stroke={done ? OK : danger ? RED : INK}
          weight={kind === "primary" || phase === "confirm" ? 2 : 1.5}
          radius={small ? 8 : 12}
          className={cn(
            "flex items-center justify-between gap-2 text-left font-semibold transition-transform duration-100 active:translate-y-px disabled:opacity-45",
            small ? "min-h-8 px-3 py-1 text-sm" : "min-h-12 flex-1 px-4 py-2.5 text-[17px]",
            done && "text-ok",
            danger && !filled && "text-pen",
          )}
          onClick={onClick}
          disabled={inactive && phase === "idle"}
          aria-disabled={phase === "running" || done || undefined}
          title={command}
          data-wat-primary={p.primaryKey && !done ? "" : undefined}
        >
          <span className="flex items-center gap-2">
            {phase === "running" && <Scribble color={filled ? INK : "currentColor"} />}
            {done && <Tick />}
            {text}
          </span>
          {showKey && <span className="text-sm font-normal opacity-60" aria-hidden="true">↵</span>}
        </InkBox>
        {phase === "confirm" && (
          <button type="button" className="px-1 text-[15px] underline decoration-ink-soft underline-offset-4" onClick={() => setPhase("idle")}>
            Cancel
          </button>
        )}
      </div>
      {phase === "confirm" && p.confirmDetail && <div className="px-1 text-sm text-muted-foreground">{p.confirmDetail}</div>}
      <div role="status" aria-live="polite" className="empty:hidden">
        {failed && <p className="px-1 text-sm text-pen">{error || "That didn't work."}</p>}
        {done && note && <p className="px-1 text-sm text-muted-foreground">{note}</p>}
        {done && <span className="sr-only">{p.doneLabel || `${p.label}: done`}</span>}
      </div>
    </div>
  );
}
