import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { ChevronLeftIcon } from "lucide-react";
import { watLibrary } from "../library";
import { Button } from "../ui/button";
import { Scribble } from "../ink/ink";
import { Duck } from "../ink/art";
import type { Session } from "./sessions";
import { isMutation } from "@wat/tools/specs";
import { watchTools } from "../components/shared";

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

function Trigger({ session }: { session: Session | null }) {
  const last = session?.context?.last;
  const failed = !session?.question && !!last?.cmd && !!last.exit;
  const text = session?.question ?? (failed ? last!.cmd : "");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs" title={(failed ? last!.cmd : text ? `wat ${text}` : undefined) ?? undefined}>
      <svg viewBox="-36 -56 82 60" className="h-5 w-7 shrink-0" aria-hidden="true"><Duck seed={11} /></svg>
      <span className="text-muted-foreground select-none">{failed ? "$" : "wat"}</span>
      <span className="truncate">{text}</span>
      {failed && <span className="shrink-0 font-sans text-[13px] font-semibold text-pen">exit {last!.exit}</span>}
    </span>
  );
}

/** Pretty-print the context and highlight every redaction marker so it is obvious what was withheld. */
function Sent({ session }: { session: Session }) {
  const json = useMemo(() => JSON.stringify(session.context, null, 2), [session.context]);
  const parts = json.split(/(\[redacted:[a-z0-9-]+\])/gi);
  const redactions = parts.filter((_, i) => i % 2 === 1).length;
  return (
    <div className="max-h-[45%] overflow-auto border-t bg-muted/40 px-4 py-3" id="wat-sent" role="region" aria-label="What wat sent to the model">
      <p className="mb-2 text-xs text-muted-foreground">
        This is everything the model saw. {redactions ? `${redactions} secret-looking ${redactions === 1 ? "value was" : "values were"} removed first.` : "File contents are never included."}
      </p>
      <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-xs bg-warn/25 px-0.5 text-foreground">{p}</mark> : p))}</pre>
    </div>
  );
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable);

function useSystemTheme(): "light" | "dark" {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark ? "dark" : "light";
}

export function PanelView(p: PanelProps) {
  const { session } = p;
  const system = useSystemTheme();
  const tools = useMemo(() => watchTools(p.toolProvider, isMutation), [p.toolProvider]);
  const root = useRef<HTMLDivElement>(null);
  const [showSent, setShowSent] = useState(false);
  const [toast, setToast] = useState("");
  const [dataError, setDataError] = useState(false);
  const [command, setCommand] = useState("");
  useEffect(() => {
    const on = (e: Event) => setCommand(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("wat:command", on);
    return () => window.removeEventListener("wat:command", on);
  }, []);

  useEffect(() => {
    setDataError(false);
    setCommand("");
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
    <div className="wat-root wat-panel flex h-full flex-col overflow-hidden text-sm" data-theme={p.theme ?? system} ref={root}>
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <filter id="wat-wobble">
          <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" />
        </filter>
      </svg>
      <header className="flex h-11 shrink-0 items-center gap-2 px-4">
        {p.depth > 1 && (
          <Button type="button" variant="ghost" size="icon-xs" className="-ml-1.5" onClick={p.onBack} aria-label={`Back (${p.depth - 1} earlier)`} title="Back  ⌘[">
            <ChevronLeftIcon />
          </Button>
        )}
        <Trigger session={session} />
        {session?.streaming && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <Scribble size={13} color="currentColor" />
            Writing
          </span>
        )}
      </header>

      <main className="flex-1 overflow-y-auto px-4 pt-2 pb-4" aria-live="off">
        {!session ? (
          p.idle
        ) : session.error && !session.lang ? (
          <div className="flex flex-col gap-3" role="alert">
            <h1 className="text-xl font-semibold tracking-tight">wat couldn't build this screen</h1>
            <p className="text-sm text-muted-foreground">{session.error}</p>
            <Button type="button" variant="outline" className="self-start" onClick={() => p.onAsk(session.question ?? "")}>
              Try again
            </Button>
          </div>
        ) : (
          <Renderer
            key={session.id}
            library={watLibrary}
            response={session.lang || null}
            isStreaming={session.streaming}
            toolProvider={tools}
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
      <footer className="flex h-9 shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground">
        {command ? (
          <code className="truncate px-2 font-mono text-[11px] text-foreground"><span className="opacity-50">$ </span>{command}</code>
        ) : (
          <>
        {session?.context && (
          <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" aria-expanded={showSent} aria-controls="wat-sent" onClick={() => setShowSent((v) => !v)}>
            {showSent ? "Hide what wat sent" : "What wat sent"}
          </Button>
        )}
        <span className="flex-1" />
        <span role="status" aria-live="polite" className={toast ? "pr-2 text-foreground" : "pr-2"}>
          {toast ||
            (dataError
              ? "Some live data didn't load."
              : session?.source === "recorded"
                ? "Recorded response"
                : session?.source === "live"
                  ? `Live${session.firstPaintMs != null ? `, first paint ${(session.firstPaintMs / 1000).toFixed(1)}s` : ""}`
                  : "")}
        </span>
          </>
        )}
      </footer>
    </div>
  );
}
