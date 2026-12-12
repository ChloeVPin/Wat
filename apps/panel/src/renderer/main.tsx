import "@wat/library/jitless";
import { StrictMode, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { currentChain, localProgram, PanelView, useSessions, type AskEvent, type AskFn, type GuardBridge, type PracticeHost, type SettingsBridge, type UndoBridge } from "@wat/library/host";
import { TOOL_NAMES } from "@wat/tools/specs";
import "./panel.css";

type Bridge = SettingsBridge & {
  tool: (name: string, args: unknown, run?: string) => Promise<unknown>;
  undo: UndoBridge;
  hide: () => void;
  onAsk: (cb: (req: { question: string | null }) => void) => () => void;
  /** a screen wat draws itself: who holds a port, what a process is (clicked in wat's terminal) */
  onShow?: (cb: (show: unknown) => void) => () => void;
  /** a screen drawn ahead that is no longer wanted */
  onDrop?: (cb: () => void) => () => void;
  /** the tray menu's "Settings…" */
  onSettings?: (cb: () => void) => () => void;
  stream: (id: string, question: string | null, cb: (ev: AskEvent | { type: "end" }) => void) => () => void;
  /** macOS only (src/main/fda-helper.ts) */
  openFullDiskAccess?: () => Promise<{ ok: boolean; message: string }>;
  /** Your turn: what the shell hook saw in wat's terminal, and the field guide's pledges (src/main/index.ts) */
  practice?: PracticeHost;
  /** this page is the panel docked in wat's terminal window */
  docked?: boolean;
  /** the agent guard: a risky command an agent wants to run, and this panel's answer (src/main/guard.ts) */
  guard?: GuardBridge;
};
const bridge = (window as unknown as { wat: Bridge }).wat;
// Docked beside the terminal, the panel is that window's right-hand side: square, edge to edge.
if (bridge.docked) document.documentElement.classList.add("wat-docked");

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
  guardPlan: (scope) => bridge.guardPlan!(scope),
  installGuard: (scope, token) => bridge.installGuard!(scope, token),
  uninstallGuard: (scope, token) => bridge.uninstallGuard!(scope, token),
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
  useEffect(() => bridge.onAsk(({ question }) => void start(question)), [start]);
  useEffect(() => bridge.onDrop?.(drop), [drop]);
  useEffect(
    () =>
      bridge.onShow?.((show) => {
        const local = localProgram(show);
        if (local) startLocal(local.question, local.program);
      }),
    [startLocal],
  );
  useEffect(() => bridge.onSettings?.(() => window.dispatchEvent(new CustomEvent("wat:settings"))), []);
  return <PanelView session={current} depth={depth} toolProvider={tools} onAsk={(q) => void start(q || null)} onBack={back} onHide={bridge.hide} onClose={bridge.docked ? bridge.hide : undefined} onUndo={bridge.undo} onState={saveState} settings={settings} openFullDiskAccess={bridge.openFullDiskAccess} practice={bridge.practice} terminal={bridge.docked} guard={bridge.guard} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
