import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { CheckIcon, CornerDownLeftIcon } from "lucide-react";
import { cn } from "cn";
import { projectHue } from "@wat/tools/format";
import type { MutationState } from "../util";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Skeleton as UiSkeleton } from "../ui/skeleton";

export type Kind = "primary" | "secondary" | "danger";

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
  return <UiSkeleton className={cn("block", className)} style={{ width: w, height: h }} aria-hidden="true" />;
}

export function Check({ className }: { className?: string }) {
  return <CheckIcon className={cn("inline size-4 text-ok", className)} aria-hidden="true" />;
}

/** Shared page furniture so every screen has the same rhythm. */
export function Page({ className, ...props }: React.ComponentProps<"article">) {
  return <article className={cn("flex flex-col gap-5", className)} {...props} />;
}
export function Title({ className, ...props }: React.ComponentProps<"h1">) {
  return <h1 className={cn("text-xl leading-snug font-semibold tracking-tight text-balance", className)} {...props} />;
}
export function Lede({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("text-sm leading-relaxed text-muted-foreground text-pretty", className)} {...props} />;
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
  const id = useId();
  const kind = p.kind ?? "secondary";

  // The mutation's own status is the source of truth once we have started it.
  const status = p.result?.status;
  useEffect(() => {
    if (phase !== "running" && phase !== "done" && phase !== "error") return;
    if (status === "error") setPhase("error");
    else if (status === "success" && phase === "error") setPhase("done");
  }, [status, phase]);

  const run = async () => {
    ran.current = p.command;
    setPhase("running");
    setLocalError("");
    try {
      await p.before?.();
      await trigger(p.label, undefined, p.action as never);
      setPhase((cur) => (cur === "running" ? "done" : cur));
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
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

  const variant = done ? "secondary" : phase === "confirm" || kind === "danger" ? "destructive" : kind === "primary" ? "default" : "outline";
  const showKey = p.primaryKey && (phase === "idle" || phase === "confirm") && !inactive;

  return (
    <div className={cn("flex flex-col gap-1.5", p.block === false && "items-end")} data-phase={failed ? "error" : phase}>
      <div className="flex gap-2">
        <Button
          type="button"
          variant={variant}
          className={cn("h-auto min-h-9 justify-between py-2 text-left whitespace-normal", p.block === false ? "min-h-8 py-1" : "flex-1", done && "text-ok")}
          onClick={onClick}
          disabled={inactive && phase === "idle"}
          aria-disabled={phase === "running" || done || undefined}
          aria-describedby={p.command ? `${id}-cmd` : undefined}
          data-wat-primary={p.primaryKey && !done ? "" : undefined}
        >
          <span className="flex items-center gap-2">
            {phase === "running" && <Spinner />}
            {done && <CheckIcon />}
            {text}
          </span>
          {showKey && (
            <Kbd className="bg-primary-foreground/15 text-current" aria-hidden="true">
              <CornerDownLeftIcon className="size-3" />
            </Kbd>
          )}
        </Button>
        {phase === "confirm" && (
          <Button type="button" variant="ghost" onClick={() => setPhase("idle")}>
            Cancel
          </Button>
        )}
      </div>
      {phase === "confirm" && p.confirmDetail && <div className="text-sm text-muted-foreground">{p.confirmDetail}</div>}
      {p.command && phase !== "confirm" && (
        <div id={`${id}-cmd`} className="px-0.5">
          <Cmd>{(phase === "running" || done ? ran.current : undefined) ?? p.command}</Cmd>
        </div>
      )}
      <div role="status" aria-live="polite" className="empty:hidden">
        {failed && <p className="px-0.5 text-sm text-destructive">{error || "That didn't work."}</p>}
        {done && <span className="sr-only">{p.doneLabel || `${p.label}: done`}</span>}
      </div>
    </div>
  );
}
