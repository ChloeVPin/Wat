import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { watLibrary } from "../library";
import type { Session } from "./sessions";

export type PanelProps = {
  session: Session | null;
  depth: number;
  toolProvider: Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
  onAsk: (question: string) => void;
  onBack: () => void;
  onHide?: () => void;
  onUndo?: () => Promise<{ ok: boolean; message: string }>;
  onState?: (id: string, state: Record<string, unknown>) => void;
  theme?: "light" | "dark";
  /** Shown when there is no session yet. */
  idle?: ReactNode;
};

function Trigger({ session }: { session: Session }) {
  const last = session.context?.last;
  if (session.question) {
    return (
      <span className="wat-trigger" title={`wat ${session.question}`}>
        <span className="wat-trigger-prompt">wat</span>
        <span className="wat-trigger-text">{session.question}</span>
      </span>
    );
  }
  if (last?.cmd && last.exit) {
    return (
      <span className="wat-trigger" title={last.cmd}>
        <span className="wat-trigger-prompt">$</span>
        <span className="wat-trigger-text">{last.cmd}</span>
        <span className="wat-exit">exit {last.exit}</span>
      </span>
    );
  }
  return (
    <span className="wat-trigger">
      <span className="wat-trigger-prompt">wat</span>
    </span>
  );
}

/** Pretty-print the context and highlight every redaction marker so it is obvious what was withheld. */
function Sent({ session }: { session: Session }) {
  const json = useMemo(() => JSON.stringify(session.context, null, 2), [session.context]);
  const parts = json.split(/(\[redacted:[a-z0-9-]+\])/gi);
  const redactions = parts.filter((_, i) => i % 2 === 1).length;
  return (
    <div className="wat-sent" id="wat-sent" role="region" aria-label="What wat sent to the model">
      <p>
        This is everything the model saw. {redactions ? `${redactions} secret-looking ${redactions === 1 ? "value was" : "values were"} removed first.` : "File contents are never included."}
      </p>
      <pre>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</pre>
    </div>
  );
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable);

export function PanelView(p: PanelProps) {
  const { session } = p;
  const root = useRef<HTMLDivElement>(null);
  const [showSent, setShowSent] = useState(false);
  const [toast, setToast] = useState("");
  const [dataError, setDataError] = useState(false);

  useEffect(() => {
    setDataError(false);
  }, [session?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") {
        if (showSent) setShowSent(false);
        else p.onHide?.();
        return;
      }
      if (mod && e.key === "[") {
        e.preventDefault();
        p.onBack();
        return;
      }
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey && !typing(e.target) && p.onUndo) {
        e.preventDefault();
        void p.onUndo().then((r) => setToast(r.message));
        return;
      }
      if (e.key === "Enter" && !mod && !e.shiftKey && !typing(e.target)) {
        // A focused button handles its own Enter; otherwise Enter runs the screen's primary action.
        if (e.target instanceof HTMLElement && (e.target.tagName === "BUTTON" || e.target.tagName === "A")) return;
        const primary = root.current?.querySelector<HTMLButtonElement>("[data-wat-primary]:not(:disabled)");
        if (primary) {
          e.preventDefault();
          primary.click();
          primary.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="wat-root wat-panel" data-theme={p.theme} ref={root}>
      <header className="wat-bar">
        {p.depth > 1 && (
          <button type="button" className="wat-back" onClick={p.onBack} aria-label={`Back (${p.depth - 1} earlier)`} title="Back  ⌘[">
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {p.depth - 1}
          </button>
        )}
        {session ? <Trigger session={session} /> : <span className="wat-trigger"><span className="wat-trigger-prompt">wat</span></span>}
        {session?.streaming && (
          <span className="wat-live" role="status">
            <i aria-hidden="true" />
            writing
          </span>
        )}
      </header>

      <main className="wat-body" aria-live="off">
        {!session ? (
          p.idle
        ) : session.error && !session.lang ? (
          <div className="wat-problem" role="alert">
            <h1 className="wat-title">wat couldn't build this screen</h1>
            <p className="wat-lede">{session.error}</p>
            <div className="wat-actions">
              <div className="wat-run wat-run--secondary">
                <div className="wat-run-row">
                  <button type="button" className="wat-btn" onClick={() => p.onAsk(session.question ?? "")}>
                    Try again
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <Renderer
            key={session.id}
            library={watLibrary}
            response={session.lang || null}
            isStreaming={session.streaming}
            toolProvider={p.toolProvider}
            initialState={session.state}
            onStateUpdate={(state) => p.onState?.(session.id, state)}
            queryLoader={null}
            onError={(errors) => setDataError(errors.length > 0)}
            onAction={(event) => {
              if (event.type === "continue_conversation" && event.humanFriendlyMessage) p.onAsk(event.humanFriendlyMessage);
              else if (event.type === "open_url") void p.toolProvider.open_url?.({ url: String(event.params.url ?? "") }).catch(() => setToast("wat only opens localhost links."));
            }}
          />
        )}
      </main>

      {showSent && session?.context && <Sent session={session} />}
      <footer className="wat-foot">
        {session?.context && (
          <button type="button" className="wat-link" aria-expanded={showSent} aria-controls="wat-sent" onClick={() => setShowSent((v) => !v)}>
            {showSent ? "Hide what wat sent" : "What wat sent"}
          </button>
        )}
        <span className="wat-foot-spacer" />
        <span role="status" aria-live="polite" className={toast ? "wat-toast" : undefined}>
          {toast ||
            (dataError
              ? "Some live data didn't load."
              : session?.source === "recorded"
                ? "recorded response"
                : session?.source === "live"
                  ? `live${session.firstPaintMs != null ? ` · first paint ${(session.firstPaintMs / 1000).toFixed(1)}s` : ""}`
                  : "")}
        </span>
      </footer>
    </div>
  );
}
