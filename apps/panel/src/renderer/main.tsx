import "@wat/library/jitless";
import { StrictMode, useCallback, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { AwayScreen, useAway, agentsProgram, asksAgents, asksRunsHere, asksToRunThis, asksWhatChanged, asksWhatIf, currentChain, localProgram, PanelView, runsProgram, RunThisScreen, useRunThis, useSessions, whatChangedProgram, whatIfProgram, type AskEvent, type AskFn, type AwayBridge, type GuardBridge, type PracticeHost, type RunThisBridge, type SettingsBridge, type ShareBridge, type TopScreen, type UndoBridge, type HandoffAgent, type HandoffBridge, type HandoffResult } from "@wat/library/host";
import { TOOL_NAMES } from "@wat/tools/specs";
import { holdWhileAway } from "./away";
import "./panel.css";

type Bridge = SettingsBridge & {
  tool: (name: string, args: unknown, run?: string) => Promise<unknown>;
  undo: UndoBridge;
  hide: () => void;
  /** a fix on this panel's screen worked: the log entry of the command it fixed (its duck in wat's terminal hops) */
  fixed?: (entryId: string) => void;
  onAsk: (cb: (req: { question: string | null }) => void) => () => void;
  /** a screen wat draws itself: who holds a port, what a process is (clicked in wat's terminal) */
  onShow?: (cb: (show: unknown) => void) => () => void;
  /** a screen drawn ahead that is no longer wanted */
  onDrop?: (cb: () => void) => () => void;
  /** the tray menu's "Settings…" */
  onSettings?: (cb: () => void) => () => void;
  onWelcome?: (cb: () => void) => () => void;
  stream: (id: string, question: string | null, cb: (ev: AskEvent | { type: "end" }) => void) => () => void;
  /** macOS only (src/main/fda-helper.ts) */
  openFullDiskAccess?: () => Promise<{ ok: boolean; message: string }>;
  /** Your turn: what the shell hook saw in wat's terminal, and the field guide's pledges (src/main/index.ts) */
  practice?: PracticeHost;
  /** this page is the panel docked in wat's terminal window */
  docked?: boolean;
  /** the agent guard: a risky command an agent wants to run, and this panel's answer (src/main/guard.ts) */
  guard?: GuardBridge;
  /** `wat if <command>`: the folder the panel was asked from and its repo, or null (src/main/index.ts) */
  whereAsked?: () => Promise<{ cwd: string; repo: string | null } | null>;
  /** `wat run this`: the steps to run the project in the folder the panel was asked from (src/main/runthis.ts) */
  runThis?: RunThisBridge;
  /** While you were away: the card for a break, and a row's button (src/main/terminal/away-watch.ts) */
  away?: AwayBridge;
  /** share cards: save the PNG this page drew, and copy it (src/main/share.ts) */
  share?: ShareBridge;
  /** Hand it to your agent: null asks which agent would get it; a text is typed into its input, unsent (src/main/terminal/handoff-ipc.ts) */
  handoff?: (text: string | null) => Promise<unknown>;
  /** whether the panel is on screen, now and each time that changes */
  onShown?: (cb: (shown: boolean) => void) => () => void;
};
const bridge = (window as unknown as { wat: Bridge }).wat;
// A fix that worked (useFixed): the duck beside that command in wat's terminal hops too.
window.addEventListener("wat:fixed", (e) => {
  const about = (e as CustomEvent<{ about: string | null }>).detail?.about;
  if (about) bridge.fixed?.(about);
});
// Docked beside the terminal, the panel is that window's right-hand side: square, edge to edge.
if (bridge.docked) document.documentElement.classList.add("wat-docked");
// (out of sight, its loops hold still: away.ts)
holdWhileAway(bridge.onShown);

/** The settings half of the bridge (keys go in, never come back; see src/main/ai/README.md). */
const settings: SettingsBridge = {
  getProviderState: () => bridge.getProviderState(),
  listPresets: () => bridge.listPresets(),
  listModels: (target) => bridge.listModels(target),
  setProvider: (p) => bridge.setProvider(p),
  setKey: (target, key) => bridge.setKey(target, key),
  testProvider: () => bridge.testProvider(),
  detectAgents: () => bridge.detectAgents(),
  commandPlan: (shell) => bridge.commandPlan!(shell),
  installCommand: (shell, token, parts) => bridge.installCommand!(shell, token, parts),
  terminalPrefs: () => bridge.terminalPrefs!(),
  setTerminalPrefs: (patch) => bridge.setTerminalPrefs!(patch),
  terminalLook: () => bridge.terminalLook!(),
  terminalLooks: () => bridge.terminalLooks!(),
  terminalLookFrom: (id) => bridge.terminalLookFrom!(id),
  guardPlan: (scope, agent) => bridge.guardPlan!(scope, agent),
  installGuard: (scope, token, agent) => bridge.installGuard!(scope, token, agent),
  uninstallGuard: (scope, token, agent) => bridge.uninstallGuard!(scope, token, agent),
};

/** The one hand-off call, as the panel's two asks. */
const handoff: HandoffBridge | undefined = bridge.handoff && {
  agent: () => bridge.handoff!(null) as Promise<HandoffAgent | null>,
  hand: (text) => bridge.handoff!(text) as Promise<HandoffResult>,
};

/** Turn the IPC event stream into the async iterable the shared host expects. */
const ask: AskFn = ({ question }, signal) => {
  const queue: (AskEvent | { type: "end" })[] = [];
  let wake: (() => void) | null = null;
  const cancel = bridge.stream(`q_${Date.now()}_${Math.random().toString(36).slice(2)}`, question, (ev) => {
    queue.push(ev);
    wake?.();
  });
  signal.addEventListener("abort", () => {
    cancel();
    queue.push({ type: "end" });
    wake?.();
  });
  return (async function* () {
    for (;;) {
      while (queue.length) {
        const ev = queue.shift()!;
        if (ev.type === "end") return;
        yield ev;
      }
      await new Promise<void>((r) => (wake = r));
    }
  })();
};


function Panel() {
  // (the floating panel comes back to its last screen; the docked one opens on what was just asked)
  const { current, depth, start, startLocal, back, drop, saveState } = useSessions(ask, { persist: !bridge.docked });
  // (with the press each call is part of: the changes of one press are undone together)
  const tools = useMemo(() => Object.fromEntries(TOOL_NAMES.map((n) => [n, (args: Record<string, unknown>) => bridge.tool(n, args, currentChain())])), []);
  // "run this" is wat's own screen (the folder's manifest files, read on this machine, no model);
  // in a folder with nothing wat knows how to run, it is a question like any other.
  const runThis = useRunThis(bridge.runThis);
  const { open: openRunThis, close: closeRunThis } = runThis;
  // back from a break: one card says what happened in the terminal meanwhile (no model)
  const away = useAway(bridge.away);
  const { close: closeAway } = away;
  const ask1 = useCallback(
    async (question: string | null) => {
      closeAway();
      if (asksToRunThis(question) && (await openRunThis())) return;
      closeRunThis();
      // `wat if <command>` that wat can read alone (a git op it can draw, a line the guard knows is
      // risky) is drawn here with no model; anything else is a question like any other.
      const command = asksWhatIf(question);
      const at = command ? await bridge.whereAsked?.().catch(() => null) : null;
      if (command && at?.cwd) return startLocal(question!.trim(), whatIfProgram(command, at));
      // "show me my agents": the agents running here and the keys in their settings, no model
      if (asksAgents(question)) return startLocal(question!.trim(), agentsProgram());
      // "what runs here": what the folder it was asked in runs on its own, no model
      if (asksRunsHere(question)) {
        const here = await bridge.whereAsked?.().catch(() => null);
        if (here?.cwd) return startLocal(question!.trim(), runsProgram(here.cwd));
      }
      // "what changed": what changed in that folder since an agent started there, worth a look, no model
      if (asksWhatChanged(question)) {
        const here = await bridge.whereAsked?.().catch(() => null);
        if (here?.cwd) return startLocal(question!.trim(), whatChangedProgram(here.cwd));
      }
      void start(question);
    },
    [start, startLocal, openRunThis, closeRunThis, closeAway],
  );
  useEffect(() => bridge.onAsk(({ question }) => void ask1(question)), [ask1]);
  useEffect(() => bridge.onDrop?.(drop), [drop]);
  useEffect(
    () =>
      bridge.onShow?.((show) => {
        const local = localProgram(show);
        if (!local) return;
        closeRunThis();
        closeAway();
        startLocal(local.question, local.program);
      }),
    [startLocal, closeRunThis, closeAway],
  );
  useEffect(() => bridge.onSettings?.(() => window.dispatchEvent(new CustomEvent("wat:settings"))), []);
  useEffect(() => bridge.onWelcome?.(() => window.dispatchEvent(new CustomEvent("wat:welcome"))), []);
  const top: TopScreen | null = away.card
    ? { id: away.card.id, label: "while you were away", node: <AwayScreen card={away.card} gone={away.gone} onOpen={(r) => void away.open(r)} onDone={() => (closeAway(), !current && bridge.hide())} />, onClose: closeAway }
    : runThis.state
    ? { id: `runthis:${runThis.state.view.id}`, label: "run this", node: <RunThisScreen state={runThis.state} onRun={(s) => void runThis.run(s)} onSet={runThis.set} onFix={(s) => void runThis.fix(s)} />, onClose: closeRunThis }
    : null;
  return (
    <PanelView session={current} depth={depth} toolProvider={tools} onAsk={(q) => void ask1(q || null)} onBack={back} onHide={bridge.hide} onClose={bridge.docked ? bridge.hide : undefined} onUndo={bridge.undo} onState={saveState} settings={settings} openFullDiskAccess={bridge.openFullDiskAccess} practice={bridge.practice} terminal={bridge.docked} guard={bridge.guard} share={bridge.share} handoff={handoff} top={top} onRunThis={bridge.runThis && bridge.docked ? () => void ask1("run this") : undefined} onAgents={() => void ask1("show me my agents")} />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
