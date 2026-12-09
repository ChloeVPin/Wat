import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { projectHue } from "@wat/tools/format";
import { cx, type MutationState } from "../util";

export type Kind = "primary" | "secondary" | "danger";

/** A small filled dot whose hue is derived from the project name: same project, same colour, every screen. */
export function ProjectDot({ name }: { name: string }) {
  return <span className="wat-dot" style={{ ["--h" as string]: projectHue(name || "?") }} aria-hidden="true" />;
}

export function Project({ name }: { name: string }) {
  if (!name) return null;
  return (
    <span className="wat-project">
      <ProjectDot name={name} />
      {name}
    </span>
  );
}

export function Cmd({ children, prompt = true }: { children: ReactNode; prompt?: boolean }) {
  return (
    <code className="wat-cmd">
      {prompt && <span className="wat-cmd-prompt" aria-hidden="true">$ </span>}
      {children}
    </code>
  );
}

export function Skeleton({ w = "100%", h = 12 }: { w?: number | string; h?: number }) {
  return <span className="wat-skel" style={{ width: w, height: h }} aria-hidden="true" />;
}

export function Check() {
  return (
    <svg className="wat-check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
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
  else if (phase === "running") text = p.label;
  else if (done) text = p.doneLabel || "Done";
  else if (failed) text = "Try again";

  return (
    <div className={cx("wat-run", `wat-run--${kind}`, p.block !== false && "wat-run--block", `is-${failed ? "error" : phase}`)}>
      <div className="wat-run-row">
        <button
          type="button"
          className="wat-btn"
          onClick={onClick}
          disabled={inactive && phase === "idle"}
          aria-disabled={phase === "running" || done || undefined}
          aria-describedby={p.command ? `${id}-cmd` : undefined}
          data-wat-primary={p.primaryKey && !done ? "" : undefined}
        >
          {phase === "running" && <span className="wat-spin" aria-hidden="true" />}
          {done && <Check />}
          <span className="wat-btn-label">{text}</span>
          {p.primaryKey && (phase === "idle" || phase === "confirm") && !inactive && (
            <kbd className="wat-kbd" aria-hidden="true">↵</kbd>
          )}
        </button>
        {phase === "confirm" && (
          <button type="button" className="wat-btn wat-btn--quiet" onClick={() => setPhase("idle")}>
            Cancel
          </button>
        )}
      </div>
      {phase === "confirm" && p.confirmDetail && <div className="wat-run-detail">{p.confirmDetail}</div>}
      {p.command && phase !== "confirm" && (
        <div id={`${id}-cmd`} className="wat-run-cmd">
          <Cmd>{(phase === "running" || done ? ran.current : undefined) ?? p.command}</Cmd>
        </div>
      )}
      <div className="wat-run-status" role="status" aria-live="polite">
        {failed && <span className="wat-run-error">{error || "That didn't work."}</span>}
        {done && <span className="wat-sr">{p.doneLabel || `${p.label}: done`}</span>}
      </div>
    </div>
  );
}
