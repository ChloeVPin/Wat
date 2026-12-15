// The agent guard's screen: a coding agent wants to run something risky, and this is what it would
// do, read off this machine before anything runs. Three answers: the safe version (where there is
// one), Deny, Allow. Allow is never the yellow button and never Enter.
//
// What it shows is decided by the host (Electron: the main process, from read-only facts); this side
// draws the view it is handed and sends back a choice for that view's id, nothing else.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import type { GuardChoice, GuardView } from "@wat/tools/risk-view";
import { promptsWithoutAnswer, runsOnAllow } from "@wat/tools/agent-hooks";
import { INK, InkBox, OK, RED, ReturnKey, Tick, MARKER, PEN, FINE } from "../ink/ink";
import { Duck, type DuckMood, type DuckPose } from "../ink/art";
import { Lede, Page, Title, Words } from "../components/shared";
import { RiskItem } from "../components/RiskItem";

export type { GuardChoice, GuardView };
/** How a question ended: a click here, or without one (the agent's own prompt asks instead). */
export type GuardOver = { by: "click"; choice: GuardChoice } | { by: "timeout" | "closed" | "gone" };
export type GuardBridge = {
  /** the question waiting on this panel, if one is (asked when the page loads) */
  current(): Promise<GuardView | null>;
  answer(id: string, choice: GuardChoice): Promise<boolean>;
  onAsk(cb: (view: GuardView) => void): () => void;
  onOver(cb: (over: { id: string; how: GuardOver }) => void): () => void;
};
export type GuardState = { view: GuardView; since: number; over: GuardOver | null };

/** The guard's question for this panel, and how it ended. `dismiss` takes the screen off once it is over. */
export function useGuard(bridge: GuardBridge | undefined) {
  const [state, setState] = useState<GuardState | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const ask = (view: GuardView) => setState((s) => (s?.view.id === view.id ? s : { view, since: Date.now(), over: null }));
    void bridge.current().then((v) => live && v && ask(v), () => {});
    const offAsk = bridge.onAsk(ask);
    // (put away by hand: the person knows, and the next time the panel opens it is not about this any more)
    const offOver = bridge.onOver(({ id, how }) => setState((s) => (s && s.view.id === id ? (how.by === "closed" ? null : { ...s, over: how }) : s)));
    return () => {
      live = false;
      offAsk();
      offOver();
    };
  }, [bridge]);
  const answer = (choice: GuardChoice) => {
    if (!bridge || !state || state.over) return;
    // A click that was already on its way when the question appeared answers nothing.
    if (Date.now() - state.since < 400) return;
    void bridge.answer(state.view.id, choice).catch(() => {});
  };
  return { state, answer, dismiss: () => setState((s) => (s?.over ? null : s)) };
}

function Head({ title, mood, pose, seed }: { title: ReactNode; mood: DuckMood; pose: DuckPose; seed: number }) {
  return (
    <header className="flex items-end justify-between gap-3">
      <Title id="wat-guard-title">{title}</Title>
      <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
        <Duck mood={mood} pose={pose} seed={seed} />
      </svg>
    </header>
  );
}

function Big({ children, onClick, primary, danger, hint, ...rest }: { children: ReactNode; onClick: () => void; primary?: boolean; danger?: boolean; hint?: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <InkBox
      as="button"
      type="button"
      fill={primary ? "hatch" : "none"}
      stroke={danger ? RED : INK}
      weight={primary ? MARKER : PEN}
      radius={12}
      className={cn("flex min-h-12 w-full flex-col justify-center gap-1 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px", danger && "text-pen")}
      onClick={onClick}
      data-wat-primary={primary ? "" : undefined}
      data-wat-act=""
      {...rest}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-body font-semibold text-balance">{children}</span>
        {hint && (
          <span className="shrink-0 text-label font-normal whitespace-nowrap opacity-60" aria-hidden="true">
            {hint}
          </span>
        )}
      </span>
    </InkBox>
  );
}

/** Seconds left before the question goes back to the agent's own prompt. */
function useLeft(state: GuardState): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.over) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.over, state.view.id]);
  // (a frozen render, evals/visual.cjs, shows the whole wait: the picture must not depend on when it was taken)
  if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-still")) return state.view.timeoutSec;
  return Math.max(0, Math.ceil(state.view.timeoutSec - (now - state.since) / 1000));
}

export function GuardScreen({ state, onAnswer, onDone }: { state: GuardState; onAnswer: (c: GuardChoice) => void; onDone: () => void }) {
  const { view, over } = state;
  const left = useLeft(state);
  const who = view.agent;
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  // What happens without an answer: Claude Code shows its own prompt; the others go on as without wat.
  const prompts = promptsWithoutAnswer(who);
  const said = useRef("");
  const command = (
    <InkBox dashed radius={8} weight={FINE} className="flex flex-col gap-1 px-3 py-2" data-wat-guard-command="">
      <code className="font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        <span className="select-none opacity-50" aria-hidden="true">$ </span>
        <Words>{view.command}</Words>
      </code>
      <span className="text-label text-muted-foreground [overflow-wrap:anywhere]">
        in <span className="font-mono text-note">{view.cwd}</span>
      </span>
    </InkBox>
  );
  let body: ReactNode;
  if (over) {
    const done = (primary = true) => (
      <div className="flex">
        <Big primary={primary} onClick={onDone} hint={<ReturnKey />} data-wat-guard-done="">
          Back to the screen
        </Big>
      </div>
    );
    if (over.by === "click" && over.choice === "allow") {
      // (an agent whose allow doesn't skip its own approval may still ask, or stop it there)
      const runs = runsOnAllow(who);
      said.current = runs ? `Allowed once. ${Who} runs it now.` : `Allowed once. ${Who}'s own approval settings still apply.`;
      body = (
        <>
          <Head title="Allowed, this once" mood="plain" pose="stand" seed={61} />
          {command}
          <Lede>
            {runs ? `${Who} runs it now.` : `wat let it through. ${Who} still goes by its own approval settings, so it may ask you too.`} The next risky command is asked about again.
          </Lede>
          {done()}
        </>
      );
    } else if (over.by === "click" && over.choice === "safe" && view.safe) {
      said.current = `${Who} was told to run the safe version instead.`;
      body = (
        <>
          <Head title="The safe version, then" mood="happy" pose="stand" seed={62} />
          <Lede>
            wat told {who} not to run the original, and to run this instead. It comes back here if it is still risky.
          </Lede>
          <InkBox radius={8} weight={PEN} stroke={OK} className="flex items-start gap-2 px-3 py-2" data-wat-guard-safe-told="">
            <Tick size={15} className="mt-0.5 shrink-0" />
            <code className="min-w-0 font-mono text-note leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><Words>{view.safe.command}</Words></code>
          </InkBox>
          <p className="text-label leading-snug text-muted-foreground">
            Instead of <span className="font-mono text-note [overflow-wrap:anywhere]"><Words>{view.command}</Words></span>
          </p>
          {done()}
        </>
      );
    } else if (over.by === "click") {
      said.current = `Denied. ${Who} was told why.`;
      body = (
        <>
          <Head title="Denied" mood="happy" pose="stand" seed={63} />
          {command}
          <Lede data-wat-guard-told="">
            Nothing ran. {Who} was told why: it would {view.items.map((i) => i.would).join("; ")}.
          </Lede>
          {done()}
        </>
      );
    } else {
      const why = over.by === "timeout" ? `No answer in ${view.timeoutSec} seconds` : over.by === "gone" ? `${Who} stopped waiting` : "Closed without an answer";
      said.current = prompts ? `${why}. ${Who}'s own prompt asks instead.` : `${why}. ${Who} decides as it would without wat.`;
      body = (
        <>
          <Head title="Handed back" mood="plain" pose="stand" seed={64} />
          {command}
          <Lede data-wat-guard-told="">
            {why}, so wat allowed nothing: {who}
            {prompts ? "'s own permission prompt asks you instead." : " decides as it would without wat, by its own approval settings."}
          </Lede>
          {done()}
        </>
      );
    }
  } else {
    const safe = view.safe;
    said.current = `${Who} wants to run: ${view.command}. It would ${view.items.map((i) => i.would).join("; ")}. ${safe ? `Enter: ${safe.label}. ` : "Enter: deny. "}`;
    body = (
      <>
        <Head title={`${Who} wants to run this`} mood={view.stakes === "low" ? "plain" : "worried"} pose="point" seed={60} />
        {command}
        {view.items.map((item, i) => (
          <RiskItem key={i} item={item} many={view.items.length > 1} />
        ))}
        {/* The choices stay in view while the facts above them scroll (styles.css: .wat-guard-dock). */}
        <div className="wat-guard-dock" data-wat-guard-buttons="">
          <div className="flex flex-col gap-2.5">
            {safe && (
              <div className="flex flex-col gap-1.5">
                <Big primary onClick={() => onAnswer("safe")} hint={<ReturnKey />} data-wat-guard-safe="">
                  {safe.label}
                </Big>
                <code className="px-1 font-mono text-note leading-snug [overflow-wrap:anywhere]" data-wat-guard-safe-command="">
                  <span className="select-none opacity-50" aria-hidden="true">$ </span>
                  <Words>{safe.command}</Words>
                </code>
                <p className="px-1 pb-1 text-label leading-snug text-muted-foreground text-pretty">{safe.why}</p>
              </div>
            )}
            <div className="flex gap-2.5">
              <Big primary={!safe} onClick={() => onAnswer("deny")} hint={!safe ? <ReturnKey /> : undefined} data-wat-guard-deny="">
                Deny
              </Big>
              <Big danger={view.stakes === "high"} onClick={() => onAnswer("allow")} data-wat-guard-allow="">
                Allow once
              </Big>
            </div>
          </div>
        </div>
        <p className="text-label leading-snug text-muted-foreground text-pretty" data-wat-guard-left="">
          {safe ? `The safe version and Deny both stop this command; ${who} is told which, and why. ` : `Deny stops this command; ${who} is told why. `}
          No answer in <span className="tabular-nums" aria-hidden="true">{left}</span>
          <span className="sr-only">{view.timeoutSec}</span> s and {who}
          {prompts ? "'s own prompt asks instead. wat never allows by itself." : " decides as it would without wat. wat never allows by itself."}
        </p>
      </>
    );
  }
  return (
    <Page className="pt-4" aria-labelledby="wat-guard-title" data-wat-guard={over ? (over.by === "click" ? over.choice : over.by) : "asking"} data-stakes={view.stakes}>
      {body}
      <span role="status" aria-live="polite" className="sr-only">
        {said.current}
      </span>
    </Page>
  );
}
