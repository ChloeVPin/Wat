/**
 * Step-by-step plans: a failure that needs several changes, in order.
 *
 *   Plan(title, cause, steps, doneTitle?)
 *   PlanStep(label, why, command, action, result?, confirm?, doneLabel?, fine?)
 *
 * A drawn checklist. One step is open at a time and it is an ordinary ActionButton: a click runs it,
 * anything that asks first still asks, a key arms it, "how?" explains its command. Nothing runs
 * because the step before it finished: every change waits for its own click or key. A step that
 * fails keeps the plan where it is and says what the machine said.
 *
 * What wat can't see it doesn't claim: a step that only copies (switching the shell's Node) is
 * ticked when the person says it is done (s), never because wat "saw" it. `fine` ticks a step on
 * arrival only from a Query that can tell (port_owner's free, docker_summary's running).
 */
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { action, defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { cn } from "../cn";
import { guideAsk, guideNoteFor } from "@wat/tools/guide";
import { arr, bool, nodes, obj, str } from "../util";
import { draw, InkPlaceholder, Sketch, Strike, INK, OK, RED, SOFT, roundRect, MARKER, PEN, FINE, LOOSE, STEADY } from "../ink/ink";
import { ActionTools, Check, Cmd, Lede, onToolEvent, Page, RunOutcome, ScreenKey, Skeleton, stepTools, Title, type Outcome } from "./shared";
import { LookUp } from "./shared";
import { ActionButtonView, killedPid } from "./basics";
import { Go, Hint, platform } from "./FieldGuide";
import { useKeyboardInUse } from "../host/keys";

/** todo: not run yet. copied: a copy step whose text is on the clipboard, waiting for the person. marked: they said it is done. */
export type StepState = "todo" | "done" | "skipped" | "failed" | "fine" | "copied" | "marked";
const isOpen = (s: StepState) => s === "todo" || s === "failed" || s === "copied";
const ticked = (s: StepState) => s === "done" || s === "fine" || s === "marked";

/** Changes undo keeps no record of (PanelView's NO_UNDO): a step that ran only these can't be taken back. */
const NO_UNDO = new Set(["clipboard_copy", "open_url", "reveal_path", "docker_start", "command_rerun"]);

/** What a plan remembers between visits (ScreenKey): back and forth keeps the ticks. */
type Kept = { states: Record<number, StepState>; said: Record<number, string>; cmds: Record<number, string>; ran: number[]; redraws: number; met: string[] };
const kept = new Map<string, Kept>();

/** The box at the head of a step: empty, ticked, crossed, or passed over. */
export function Mark({ state, current, n }: { state: StepState; current: boolean; n: number }) {
  const shapes = useMemo(() => {
    const soft = state === "todo" && !current;
    const out = [draw.path(roundRect(2, 2, 18, 18, 4), { seed: 60 + n, roughness: LOOSE, stroke: state === "failed" ? RED : soft || state === "skipped" ? SOFT : INK, strokeWidth: current ? MARKER : PEN, strokeLineDash: state === "skipped" ? [3, 3] : undefined })];
    if (ticked(state)) out.push(draw.linear([[5, 11], [9.5, 15.5], [19, 2.5]], { seed: 80 + n, roughness: STEADY, stroke: OK, strokeWidth: MARKER }));
    if (state === "failed") out.push(draw.line(6, 6, 16, 16, { seed: 90 + n, roughness: STEADY, stroke: RED, strokeWidth: MARKER }), draw.line(16, 6, 6, 16, { seed: 91 + n, roughness: STEADY, stroke: RED, strokeWidth: MARKER }));
    if (state === "skipped") out.push(draw.line(6, 11, 16, 11, { seed: 92 + n, roughness: STEADY, stroke: SOFT, strokeWidth: PEN }));
    return out;
  }, [state, current, n]);
  return (
    <svg viewBox="0 0 22 22" className="size-[22px] shrink-0 overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** The pencil line from one step's box down to the next: solid above the open step, dashed below. */
export function Trail({ dashed, n }: { dashed: boolean; n: number }) {
  const shapes = useMemo(() => [draw.line(3, 2, 3, 98, { seed: 40 + n, roughness: STEADY, bowing: 0.6, stroke: SOFT, strokeWidth: FINE, strokeLineDash: dashed ? [4, 5] : undefined, disableMultiStroke: true })], [dashed, n]);
  return (
    <div className="relative mt-1 min-h-3 w-1.5 flex-1" aria-hidden="true">
      <svg viewBox="0 0 6 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible [&_path]:[vector-effect:non-scaling-stroke]">
        <Sketch shapes={shapes} />
      </svg>
    </div>
  );
}

const link = "text-label leading-5 text-muted-foreground underline decoration-ink-soft/60 underline-offset-4 hover:text-foreground";

export const PlanStep = defineComponent({
  name: "PlanStep",
  description:
    'One step of a Plan: one change, with its own button. `label` is the button, verb first ("Add dotenv"); `why` one plain sentence; `command` the equivalent shell command, as on ActionButton. `action` runs exactly ONE Mutation (then any Query to read again): never two changes in one step. `confirm` as on ActionButton. `doneLabel`: what is true once it ran. `fine`: only port_owner\'s `free` or docker_summary\'s `running` (owner.free), true when the step isn\'t needed: wat ticks it without running anything.',
  props: z.object({
    label: z.string().describe('the button, verb first: "Add dotenv"'),
    why: z.string().describe("one sentence: what is wrong and what this step does about it"),
    command: z.string().describe("equivalent shell command"),
    action: action(),
    result: z.any().optional().describe("the Mutation this step runs, so it shows progress or the error"),
    confirm: z.string().optional(),
    doneLabel: z.string().optional().describe('what is true once it ran: "dotenv is in package.json"'),
    fine: z.boolean().optional().describe("true when the machine already has it: owner.free, docker.running, never a literal"),
  }),
  component: () => null,
});

export const Plan = defineComponent({
  name: "Plan",
  description:
    "The screen when a failure has several separate causes that each need their own change, in order (an old Node, then a missing package, then a taken port). A drawn checklist of 2 to 6 PlanSteps, the rerun of the failed command last. The person approves each step on its own and sees its result before the next opens. One cause, even with two buttons, is a FixCard.",
  props: z.object({
    title: z.string().describe('a short verdict that counts: "Three things stop pnpm dev"'),
    cause: z.string().describe("one sentence naming them in order"),
    steps: z.array(PlanStep.ref).optional().describe("2-6 steps; the rerun last"),
    doneTitle: z.string().optional().describe('the title once every step is through: "Nothing left in the way"'),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const keys = useKeyboardInUse();
    const trigger = useTriggerAction();
    const judge = useContext(ActionTools);
    const screen = useContext(ScreenKey);
    const steps = nodes(props.steps, "PlanStep");
    const title = str(props.title);

    // Progress lives under the screen's key, so going back and forth keeps it. An undo drew this
    // screen again: the last step that ran (and undo keeps a record of) is taken back and reopens.
    const key = screen ? `${screen.id}:${title}` : null;
    const [mine] = useState<Kept>(() => {
      const was = key ? kept.get(key) : undefined;
      const k: Kept = was ? { ...was, states: { ...was.states }, said: { ...was.said }, cmds: { ...was.cmds }, ran: [...was.ran] } : { states: {}, said: {}, cmds: {}, ran: [], redraws: screen?.redraws ?? 0, met: [] };
      if (was && screen && screen.redraws > was.redraws) {
        const back = k.ran.pop();
        if (back !== undefined) {
          delete k.states[back];
          delete k.said[back];
          delete k.cmds[back];
        }
        k.redraws = screen.redraws;
      }
      return k;
    });
    const [states, setStates] = useState(mine.states);
    const [said, setSaid] = useState(mine.said);
    const [cmds, setCmds] = useState(mine.cmds);
    // The command each step showed before it ran: once a stop has run, port_owner reads the port as
    // free and the live command would say "kill 0". A ticked step keeps the one that ran.
    const shown = useRef<Record<number, string>>({});
    const [ran, setRan] = useState(mine.ran);
    const [met, setMet] = useState(mine.met);
    const [error, setError] = useState<Record<number, string>>({});
    // (a copy step's button starts over each time it copies, so it can copy again)
    const [copies, setCopies] = useState<Record<number, number>>({});
    useEffect(() => {
      if (key) kept.set(key, { states, said, cmds, ran, redraws: mine.redraws, met });
    }, [key, states, said, cmds, ran, met, mine.redraws]);

    // The commands this plan ran that the field guide keeps (the steps are the only buttons here).
    useEffect(
      () =>
        onToolEvent((e) => {
          if (!e.ok || e.note) return;
          const id = guideNoteFor(e.tool, e.args ?? {}, platform());
          if (id) setMet((m) => (m.includes(id) ? m : [...m, id]));
        }),
      [],
    );

    const stateOf = (i: number): StepState => states[i] ?? (bool(steps[i]?.props.fine) ? "fine" : "todo");
    const all = steps.map((_, i) => stateOf(i));
    const current = all.findIndex(isOpen);
    const whole = !streaming && steps.length > 0 && steps.every((s) => !s.partial);
    const allDone = whole && current < 0;
    const failedAt = all.indexOf("failed");
    const counts = { ran: all.filter((s) => s === "done").length, yours: all.filter((s) => s === "marked").length, skipped: all.filter((s) => s === "skipped").length, fine: all.filter((s) => s === "fine").length };
    const nothing = allDone && counts.ran + counts.yours + counts.fine === 0;

    const skip = () => {
      if (current < 0 || streaming) return;
      setStates((s) => ({ ...s, [current]: all[current] === "copied" ? "marked" : "skipped" }));
    };

    return (
      <Page data-tone={allDone && !nothing ? "ok" : "bad"} data-wat-plan="">
        <header className="flex flex-col gap-1.5">
          {allDone && !nothing ? (
            <Title key="done" className="flex items-start gap-2 motion-safe:animate-[wat-title-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]">
              <Check className="mt-1 size-6 shrink-0" />
              {str(props.doneTitle) || "Every step is through"}
            </Title>
          ) : nothing ? (
            <Title key="skipped">Nothing was run</Title>
          ) : (
            <Title key="problem">{title || <Skeleton w="60%" h={22} />}</Title>
          )}
          {allDone ? (
            <Lede role="status">
              {nothing
                ? "Every step was skipped, so nothing on this machine changed."
                : `${[
                    counts.ran && `${counts.ran} ${counts.ran === 1 ? "step" : "steps"} run`,
                    counts.yours && `${counts.yours} done by you`,
                    counts.skipped && `${counts.skipped} skipped`,
                    counts.fine && `${counts.fine} already fine`,
                  ]
                    .filter(Boolean)
                    .join(", ")}.`}
            </Lede>
          ) : str(props.cause) ? (
            <Lede>{str(props.cause)}</Lede>
          ) : streaming ? (
            <Skeleton w="90%" className="mt-1" />
          ) : null}
        </header>
        <ol className="flex flex-col" aria-label="Steps">
          {steps.map((step, i) => {
            const s = all[i]!;
            const isCurrent = i === current;
            const label = str(step.props.label, "…");
            const command = str(step.props.command);
            if (command && killedPid(command) !== 0 && isOpen(s)) shown.current[i] = command;
            const last = i === steps.length - 1 && !streaming;
            const report = (o: Outcome) => {
              if (o.phase === "error") {
                setError((er) => ({ ...er, [i]: o.note }));
                return void setStates((st) => ({ ...st, [i]: "failed" }));
              }
              const tools = stepTools(step.props.action, judge?.tool);
              // A copy changes nothing: the text is the person's to paste, and the step waits for them.
              if (!o.changed) {
                setCopies((c) => ({ ...c, [i]: (c[i] ?? 0) + 1 }));
                return void setStates((st) => ({ ...st, [i]: "copied" }));
              }
              const ranCmd = shown.current[i] || command;
              const pid = killedPid(ranCmd);
              const text = o.typedOnly ? str(step.props.doneLabel) || "Typed into your terminal." : o.told || o.note || str(step.props.doneLabel);
              setSaid((sd) => ({ ...sd, [i]: pid && !/\bstopped\b/i.test(text) ? `Stopped pid ${pid}.${text ? ` ${/[.!?]$/.test(text) ? text : `${text}.`}` : ""}` : text }));
              setCmds((c) => ({ ...c, [i]: ranCmd }));
              setStates((st) => ({ ...st, [i]: "done" }));
              if (tools.some((t) => !NO_UNDO.has(t))) setRan((r) => [...r.filter((x) => x !== i), i]);
            };
            return (
              <li key={step.statementId ?? i} className="flex gap-3" data-step={s} aria-current={isCurrent ? "step" : undefined}>
                <div className="flex flex-col items-center pt-0.5">
                  <Mark state={s} current={isCurrent} n={i} />
                  {!last && <Trail dashed={i >= (current < 0 ? steps.length : current)} n={i} />}
                </div>
                <div className={cn("flex min-w-0 flex-1 flex-col", last ? "pb-0" : isCurrent ? "pb-6" : "pb-4")}>
                  {isCurrent ? (
                    <div className="flex flex-col gap-2.5">
                      <p className="text-body leading-snug text-muted-foreground">
                        <span className="sr-only">Step {i + 1} of {steps.length}. </span>
                        {str(step.props.why)}
                      </p>
                      <div className="flex flex-col gap-1.5">
                        <RunOutcome.Provider value={report}>
                          <ActionButtonView
                            key={`${i}.${copies[i] ?? 0}`}
                            label={label}
                            command={command}
                            action={step.props.action}
                            kind="primary"
                            result={step.props.result}
                            confirm={str(step.props.confirm)}
                            doneLabel={str(step.props.doneLabel)}
                          />
                        </RunOutcome.Provider>
                        {s === "copied" && (
                          <p className="px-1 text-label leading-snug text-muted-foreground" role="status">
                            Copied. Paste it in your terminal. Press s when it's done.
                          </p>
                        )}
                      </div>
                      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1">
                        <button type="button" className={link} onClick={skip} disabled={streaming} aria-keyshortcuts="s" data-wat-skip="">
                          {s === "copied" ? "done, next step" : "skip this step"}
                          {keys && <Hint>s</Hint>}
                        </button>
                        {s === "failed" && (
                          <button
                            type="button"
                            className={cn(link, "group inline-flex items-center gap-2")}
                            onClick={() => trigger(`Step ${i + 1} of "${title}", ${label} (${command}), failed: ${error[i] || "it didn't work"}. What now?`)}
                            data-wat-replan=""
                          >
                            ask wat again <Go />
                          </button>
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="flex min-h-[26px] flex-col justify-center gap-0.5">
                      <p className={cn("text-body leading-snug font-semibold", (s === "todo" || s === "skipped") && "font-normal text-muted-foreground")}>
                        {s === "skipped" ? (
                          // A skipped step opens again from its label.
                          <button type="button" className="text-left" onClick={() => setStates((st) => ({ ...Object.fromEntries(Object.entries(st).filter(([k]) => Number(k) !== i)) }))} aria-label={`${label}, skipped. Open it again`} data-wat-reopen="">
                            <Strike color={SOFT}>{label}</Strike>
                          </button>
                        ) : (
                          label
                        )}
                        {s === "skipped" && <span className="ml-2.5 text-label font-normal">skipped</span>}
                        {s === "fine" && <span className="ml-2.5 text-label font-normal text-muted-foreground">already fine</span>}
                      </p>
                      {(s === "done" || s === "marked") && (
                        <p className="text-label leading-snug text-muted-foreground" data-wat-said="">
                          {s === "marked" ? "Done by you, in your terminal." : said[i] || str(step.props.doneLabel)}
                          <Cmd className="block pt-0.5 leading-5">{cmds[i] || command}</Cmd>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
          {streaming && (
            <li className="flex gap-3" aria-hidden="true">
              <InkPlaceholder seed={410 + steps.length} className="size-[22px] shrink-0" />
              <InkPlaceholder seed={420 + steps.length} className="h-7 flex-1" />
            </li>
          )}
        </ol>
        {failedAt >= 0 && <p className="sr-only" role="alert">The plan stopped at step {failedAt + 1}.</p>}
        {allDone && met.length > 0 && <PlanAfter ids={met} />}
      </Page>
    );
  },
});

/** Under a finished plan: how many of its commands the field guide now keeps (read from the guide itself). */
function PlanAfter({ ids }: { ids: string[] }): ReactNode {
  const keys = useKeyboardInUse();
  const lookUp = useContext(LookUp);
  const trigger = useTriggerAction();
  const [n, setN] = useState(0);
  const want = ids.join(",");
  useEffect(() => {
    if (!lookUp) return;
    let alive = true;
    lookUp("field_guide", {})
      .then((g) => {
        const have = new Set(arr<{ id?: unknown }>(obj(g).entries).map((e) => e?.id));
        if (alive) setN(want.split(",").filter((id) => have.has(id)).length);
      })
      .catch(() => {});
    return () => void (alive = false);
  }, [lookUp, want]);
  if (n < 1) return null;
  return (
    <aside className="wat-unfold border-t border-dashed border-ink-soft/40 pt-4 text-body leading-snug text-muted-foreground" aria-label="Field guide" data-wat-afterfix="">
      <div>
        <button type="button" className="group inline-flex items-center gap-2 text-left hover:text-foreground" onClick={() => trigger(guideAsk())} aria-keyshortcuts="g">
          {n === 1 ? "One command" : `${n} commands`} from this plan {n === 1 ? "is" : "are"} in your field guide <Go />
          {keys && <Hint>g</Hint>}
        </button>
      </div>
    </aside>
  );
}

