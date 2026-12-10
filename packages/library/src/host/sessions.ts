import { useCallback, useEffect, useRef, useState } from "react";
import type { WatContext } from "../context";
import { cleanLang } from "../model";

export type AskEvent =
  | { type: "context"; context: WatContext }
  | { type: "text"; delta: string }
  | { type: "source"; source: "live" | "recorded"; model?: string }
  | { type: "error"; message: string }
  /** the screen text so far, replacing what came before (the guard held a statement back) */
  | { type: "program"; text: string }
  /** the screen failed wat's checks; a corrected one is on its way */
  | { type: "fixing"; problems: string[]; sent?: string }
  /** the corrected (or fallback) screen, complete and checked: it replaces this one */
  | { type: "revision"; text: string; reason: "repair" | "fallback" };

/** How a host (Electron panel, web demo) produces a screen for a question. */
export type AskFn = (req: { question: string | null; context?: WatContext }, signal: AbortSignal) => AsyncIterable<AskEvent>;

export type Session = {
  id: string;
  question: string | null;
  context: WatContext | null;
  raw: string;
  lang: string;
  streaming: boolean;
  source: "live" | "recorded" | null;
  model: string | null;
  error: string | null;
  startedAt: number;
  firstPaintMs: number | null;
  /** opaque Renderer state (selections, toggles) so going back restores the screen as it was */
  state: Record<string, unknown> | undefined;
  /** wat caught a problem in this screen and is redrawing it */
  fixing?: boolean;
  /** what wat sent back to the model to redraw a screen that failed its checks (shown in "What wat sent") */
  resent?: string;
  /** this screen replaced one that failed wat's checks */
  revised?: "repair" | "fallback" | null;
};

const STORE_KEY = "wat.sessions.v1";
const MAX = 12;

function load(): Session[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORE_KEY);
    const list = raw ? (JSON.parse(raw) as Session[]) : [];
    return Array.isArray(list) ? list.map((s) => ({ ...s, streaming: false, fixing: false })).filter((s) => s.lang) : [];
  } catch {
    return [];
  }
}

export function useSessions(ask: AskFn, opts: { persist?: boolean } = {}) {
  const [sessions, setSessions] = useState<Session[]>(() => (opts.persist ? load() : []));
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!opts.persist) return;
    try {
      globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(sessions.filter((s) => !s.streaming).slice(-MAX)));
    } catch {
      /* storage full or unavailable: history just won't survive a restart */
    }
  }, [sessions, opts.persist]);

  const patch = useCallback((id: string, f: (s: Session) => Session) => {
    setSessions((list) => list.map((s) => (s.id === id ? f(s) : s)));
  }, []);

  const start = useCallback(
    async (question: string | null, context?: WatContext) => {
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      let id = `s_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const session: Session = {
        id, question, context: context ?? null, raw: "", lang: "", streaming: true, source: null, model: null, error: null,
        startedAt: performance.now(), firstPaintMs: null, state: undefined,
      };
      setSessions((list) => [...list.filter((s) => s.lang || s.error).slice(-(MAX - 1)), session]);
      try {
        for await (const ev of ask({ question, context }, ctl.signal)) {
          if (ctl.signal.aborted) return;
          if (ev.type === "context") patch(id, (s) => ({ ...s, context: ev.context }));
          else if (ev.type === "source") patch(id, (s) => ({ ...s, source: ev.source, model: ev.model ?? null }));
          else if (ev.type === "error") patch(id, (s) => ({ ...s, error: ev.message }));
          else if (ev.type === "program") patch(id, (s) => ({ ...s, raw: ev.text, lang: cleanLang(ev.text) }));
          else if (ev.type === "fixing") patch(id, (s) => ({ ...s, fixing: true, resent: ev.sent }));
          else if (ev.type === "revision") {
            // A new id, so the panel rubs the failed screen out and draws this one in its place
            // (the back stack doesn't keep the failed one).
            const was = id;
            const next = `${was}r`;
            id = next;
            patch(was, (s) => ({ ...s, id: next, raw: ev.text, lang: cleanLang(ev.text), fixing: false, revised: ev.reason, error: null, state: undefined }));
          } else
            patch(id, (s) => {
              const raw = s.raw + ev.delta;
              return { ...s, raw, lang: cleanLang(raw), firstPaintMs: s.firstPaintMs ?? Math.round(performance.now() - s.startedAt) };
            });
        }
      } catch (e) {
        if (!ctl.signal.aborted) patch(id, (s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      } finally {
        if (!ctl.signal.aborted) patch(id, (s) => ({ ...s, streaming: false }));
      }
    },
    [ask, patch],
  );

  const back = useCallback(() => {
    abort.current?.abort();
    setSessions((list) => (list.length > 1 ? list.slice(0, -1) : list));
  }, []);

  const saveState = useCallback((id: string, state: Record<string, unknown>) => patch(id, (s) => ({ ...s, state })), [patch]);

  return { sessions, current: sessions[sessions.length - 1] ?? null, depth: sessions.length, start, back, saveState };
}
