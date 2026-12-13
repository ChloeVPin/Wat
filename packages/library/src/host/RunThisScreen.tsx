// `wat run this`: the steps it takes to run the project in this folder, read from its manifest
// files by the host (Electron: the main process; packages/tools/src/runthis.ts is the reader).
// A checklist drawn like a Plan. Each step runs only on its own click: the host types that step's
// command into the terminal, where it shows, and says how it ended. This side names a plan and a
// step, never a command.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { InkBox, ReturnKey } from "../ink/ink";
import { Duck } from "../ink/art";
import { Lede, Page, Title, Words } from "../components/shared";
import { Mark, Trail, type StepState } from "../components/Plan";

export type RunThisStep = { id: string; kind: string; label: string; why: string; command: string | null; from: string; fine?: string; long?: boolean };
export type RunThisView = {
  id: string;
  name: string;
  /** the folder, with ~ for home */
  where: string;
  stack: string[];
  read: string[];
  steps: RunThisStep[];
  notes: string[];
  /** wat's terminal is beside this panel: a click types the step there. Otherwise a click copies it. */
  canType: boolean;
};
/** How a step typed into the terminal is going, as the terminal's log says. */
export type RunThisEvent = { plan: string; step: string; state: "running" | "ok" | "failed" | "stopped"; exitCode: number | null };
export type RunThisBridge = {
  /** the plan for the folder the panel was asked from; null when wat found nothing to run there */
  plan(): Promise<RunThisView | null>;
  run(plan: string, step: string): Promise<{ ok: boolean; reason?: string }>;
  copy(plan: string, step: string): Promise<boolean>;
  /** the fix screen for a step that failed */
  fix(plan: string, step: string): Promise<boolean>;
  onStep(cb: (ev: RunThisEvent) => void): () => void;
};

/** typed: in the terminal, not started yet. running: started. */
type Live = StepState | "typed" | "running" | "stopped";
export type RunThisState = { view: RunThisView; states: Record<string, Live>; exits: Record<string, number | null>; busy: string | null };

const ASKS = /^(?:(?:how (?:do|can) i |help me )?(?:run|start|set ?up) (?:this|it|this (?:project|repo|app|folder))|run this)\s*[?.!]*$/i;
/** Whether a question is the one this screen answers: "run this", "how do I run this", "set up this project". */
export const asksToRunThis = (question: string | null | undefined): boolean => typeof question === "string" && ASKS.test(question.trim());

/** The plan on show (if one is), and what its steps have come to. `open` resolves false when there is nothing to run here. */
export function useRunThis(bridge: RunThisBridge | undefined) {
  const [state, setState] = useState<RunThisState | null>(null);
  useEffect(() => {
    if (!bridge) return;
    return bridge.onStep((ev) =>
      setState((s) => {
        if (!s || s.view.id !== ev.plan || !s.view.steps.some((x) => x.id === ev.step)) return s;
        const to: Live = ev.state === "ok" ? "done" : ev.state;
        return { ...s, states: { ...s.states, [ev.step]: to }, exits: { ...s.exits, [ev.step]: ev.exitCode } };
      }),
    );
  }, [bridge]);
  const open = useCallback(async (): Promise<boolean> => {
    if (!bridge) return false;
    const view = await bridge.plan().catch(() => null);
    if (!view || view.steps.length === 0) return false;
    setState({ view, states: Object.fromEntries(view.steps.filter((x) => x.fine).map((x) => [x.id, "fine" as Live])), exits: {}, busy: null });
    return true;
  }, [bridge]);
  const set = (step: string, to: Live | null) =>
    setState((s) => {
      if (!s) return s;
      const states = { ...s.states };
      if (to === null) delete states[step];
      else states[step] = to;
      return { ...s, states, busy: null };
    });
  const run = async (step: RunThisStep) => {
    if (!bridge || !state) return;
    if (!step.command) return set(step.id, "marked");
    if (!state.view.canType) {
      const ok = await bridge.copy(state.view.id, step.id).catch(() => false);
      return ok ? set(step.id, "copied") : undefined;
    }
    const r = await bridge.run(state.view.id, step.id).catch(() => ({ ok: false, reason: "wat couldn't reach the terminal." }));
    if (r.ok) set(step.id, "typed");
    else setState((s) => (s ? { ...s, busy: r.reason ?? "The terminal is busy." } : s));
  };
  const fix = (step: RunThisStep) => (bridge && state ? bridge.fix(state.view.id, step.id).catch(() => false) : Promise.resolve(false));
  return { state, open, close: () => setState(null), run, set, fix };
}

const link = "text-[14px] leading-5 text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground";
const isOpen = (s: Live) => s === "todo" || s === "failed" || s === "copied" || s === "typed" || s === "running" || s === "stopped";
const markOf = (s: Live): StepState => (s === "typed" || s === "running" || s === "stopped" ? "todo" : s);
const sentence = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function RunThisScreen({ state, onRun, onSet, onFix }: { state: RunThisState; onRun: (s: RunThisStep) => void; onSet: (step: string, to: Live | null) => void; onFix: (s: RunThisStep) => void }) {
  const { view, states, exits, busy } = state;
  const all = view.steps.map((s) => states[s.id] ?? "todo");
  const current = all.findIndex(isOpen);
  const done = current < 0;
  const said = useRef("");
  const cur = current >= 0 ? view.steps[current]! : null;
  const curState = current >= 0 ? all[current]! : null;
  said.current = done ? "Every step is through." : curState === "failed" ? `${cur!.label} failed${exits[cur!.id] != null ? `, exit ${exits[cur!.id]}` : ""}.` : curState === "running" ? `${cur!.label}: running in the terminal.` : `Step ${current + 1} of ${view.steps.length}: ${cur!.label}.`;
  let n = 0;
  return (
    <Page className="pt-4" aria-labelledby="wat-runthis-title" data-wat-runthis={done ? "done" : (curState ?? "todo")} data-tone={done ? "ok" : undefined}>
      <header className="flex flex-col gap-1.5">
        <div className="flex items-end justify-between gap-3">
          <Title id="wat-runthis-title" className="[overflow-wrap:anywhere]">
            {done ? `${view.name} is set up` : `Run ${view.name}`}
          </Title>
          <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
            <Duck mood={done ? "happy" : curState === "failed" ? "worried" : "plain"} pose={done ? "stand" : "point"} seed={71} />
          </svg>
        </div>
        <Lede>
          {view.stack.length ? `${view.stack.join(", ")}. ` : ""}
          Read from {sentence(view.read)} in <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{view.where}</span>.
        </Lede>
      </header>
      <ol className="flex flex-col" aria-label="Steps" data-wat-runthis-steps="">
        {view.steps.map((step, i) => {
          const s = all[i]!;
          const isCurrent = i === current;
          const last = i === view.steps.length - 1;
          const exit = exits[step.id];
          const waiting = s === "typed" || s === "running";
          const primaryLabel = !step.command ? "Done, next step" : !view.canType ? (s === "copied" ? "Copy it again" : `Copy: ${step.label}`) : s === "failed" || s === "stopped" ? `${step.label} again` : step.label;
          if (isCurrent) n = i;
          return (
            <li key={step.id} className="flex gap-3" data-step={s} data-step-id={step.id} data-step-kind={step.kind} aria-current={isCurrent ? "step" : undefined}>
              <div className="flex flex-col items-center pt-0.5">
                <Mark state={markOf(s)} current={isCurrent} n={i} />
                {!last && <Trail dashed={i >= (current < 0 ? view.steps.length : current)} n={i} />}
              </div>
              <div className={cn("flex min-w-0 flex-1 flex-col", last ? "pb-0" : isCurrent ? "pb-6" : "pb-4")}>
                {isCurrent ? (
                  <div className="flex flex-col gap-2.5">
                    <p className="text-[15px] leading-snug text-muted-foreground text-pretty">
                      <span className="sr-only">
                        Step {i + 1} of {view.steps.length}.{" "}
                      </span>
                      {step.why}
                    </p>
                    <div className="flex flex-col gap-1.5">
                      <InkBox
                        as="button"
                        type="button"
                        fill={waiting ? "none" : "hatch"}
                        weight={waiting ? 1.5 : 2}
                        radius={12}
                        dashed={waiting}
                        disabled={waiting}
                        className={cn("flex min-h-12 w-full flex-col justify-center gap-1 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px", waiting && "opacity-80")}
                        onClick={() => onRun(step)}
                        data-wat-primary={waiting ? undefined : ""}
                        data-wat-act=""
                        data-wat-runthis-go=""
                      >
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 text-[17px] font-semibold text-balance">{s === "typed" ? "Typed into the terminal" : s === "running" ? (step.long ? "Running in the terminal" : "Running…") : primaryLabel}</span>
                          {!waiting && (
                            <span className="shrink-0 text-sm font-normal whitespace-nowrap opacity-60" aria-hidden="true">
                              <ReturnKey />
                            </span>
                          )}
                        </span>
                      </InkBox>
                      {step.command && (
                        <code className="px-1 font-mono text-[12px] leading-snug [overflow-wrap:anywhere]" data-wat-runthis-command="">
                          <span className="select-none opacity-50" aria-hidden="true">$ </span>
                          <Words>{step.command}</Words>
                        </code>
                      )}
                      {s === "failed" && (
                        <p className="px-1 text-[14px] leading-snug text-pen" role="alert" data-wat-runthis-failed="">
                          It failed{exit != null ? ` (exit ${exit})` : ""}. What it printed is in the terminal.
                        </p>
                      )}
                      {s === "stopped" && <p className="px-1 text-[14px] leading-snug text-muted-foreground">You stopped it (Ctrl+C).</p>}
                      {s === "running" && step.long && <p className="px-1 text-[14px] leading-snug text-muted-foreground">It keeps running there until you stop it. Its chip is at the bottom of the terminal.</p>}
                      {s === "copied" && <p className="px-1 text-[14px] leading-snug text-muted-foreground" role="status">Copied. Paste it in your terminal, then come back.</p>}
                      {busy && <p className="px-1 text-[14px] leading-snug text-pen" role="alert" data-wat-runthis-busy="">{busy}</p>}
                    </div>
                    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1">
                      {s === "failed" && view.canType && (
                        <button type="button" className={cn(link, "text-foreground")} onClick={() => onFix(step)} data-wat-runthis-fix="">
                          see the fix
                        </button>
                      )}
                      {s === "running" && step.long ? (
                        <button type="button" className={link} onClick={() => onSet(step.id, "done")} data-wat-runthis-skip="">
                          it's up, tick it
                        </button>
                      ) : !waiting ? (
                        <button type="button" className={link} onClick={() => onSet(step.id, s === "copied" ? "marked" : "skipped")} data-wat-runthis-skip="">
                          {s === "copied" ? "done, next step" : "skip this step"}
                        </button>
                      ) : null}
                    </p>
                  </div>
                ) : (
                  <div className="flex min-h-[26px] flex-col justify-center gap-0.5">
                    <p className={cn("text-[16px] leading-snug font-semibold", (s === "todo" || s === "skipped") && "font-medium text-muted-foreground")}>
                      {s === "skipped" || s === "fine" ? (
                        <button type="button" className="text-left" onClick={() => onSet(step.id, null)} aria-label={`${step.label}, ${s === "fine" ? "already fine" : "skipped"}. Open it again`} data-wat-runthis-reopen="">
                          {step.label}
                        </button>
                      ) : (
                        step.label
                      )}
                      {s === "skipped" && <span className="ml-2.5 text-[14px] font-normal">skipped</span>}
                    </p>
                    {s === "fine" && <p className="text-[14px] leading-snug text-muted-foreground">{step.fine}</p>}
                    {(s === "done" || s === "marked") && (
                      <p className="text-[14px] leading-snug text-muted-foreground" data-wat-said="">
                        {s === "marked" ? "Done by you." : step.long ? "Running in the terminal." : "Ran in the terminal, exit 0."}
                        {step.command && <code className="block pt-0.5 font-mono text-[12px] leading-5 [overflow-wrap:anywhere]">$ <Words>{step.command}</Words></code>}
                      </p>
                    )}
                    {s === "todo" && step.command && <code className="font-mono text-[12px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">$ <Words>{step.command}</Words></code>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {view.notes.length > 0 && (
        <ul className="flex flex-col gap-1 border-t border-dashed border-ink-soft/40 pt-3 text-[14px] leading-snug text-muted-foreground" data-wat-runthis-notes="">
          {view.notes.map((note, i) => (
            <li key={i} className="text-pretty">{note}</li>
          ))}
        </ul>
      )}
      <p className="text-[13.5px] leading-snug text-muted-foreground text-pretty" data-wat-runthis-foot="">
        {view.canType ? "Nothing runs until you click its step; then wat types that one command into the terminal beside this, where you can see it." : "wat's terminal isn't beside this panel, so a click copies the step for you to paste."}{" "}
        Only the files named above were read, env files for their names only, and none of it left this machine.
      </p>
      <span role="status" aria-live="polite" className="sr-only" data-n={n}>
        {said.current}
      </span>
    </Page>
  );
}
