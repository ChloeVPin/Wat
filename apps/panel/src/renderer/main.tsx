import "@wat/library/jitless";
import { StrictMode, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { PanelView, useSessions, type AskEvent, type AskFn } from "@wat/library/host";
import { TOOL_NAMES } from "@wat/tools/specs";
import "./panel.css";

type Bridge = {
  tool: (name: string, args: unknown) => Promise<unknown>;
  undo: () => Promise<{ ok: boolean; message: string }>;
  hide: () => void;
  onAsk: (cb: (req: { question: string | null }) => void) => () => void;
  stream: (id: string, question: string | null, cb: (ev: AskEvent | { type: "end" }) => void) => () => void;
};
const bridge = (window as unknown as { wat: Bridge }).wat;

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

function Idle() {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-xl font-semibold tracking-tight">wat is ready</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">Run a command, and when it goes wrong type wat in the same terminal. Or ask: wat "what's eating my disk".</p>
    </div>
  );
}

function Panel() {
  const { current, depth, start, back, saveState } = useSessions(ask, { persist: true });
  const tools = useMemo(() => Object.fromEntries(TOOL_NAMES.map((n) => [n, (args: Record<string, unknown>) => bridge.tool(n, args)])), []);
  useEffect(() => bridge.onAsk(({ question }) => void start(question)), [start]);
  return <PanelView session={current} depth={depth} toolProvider={tools} onAsk={(q) => void start(q || null)} onBack={back} onHide={bridge.hide} onUndo={bridge.undo} onState={saveState} idle={<Idle />} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>,
);
