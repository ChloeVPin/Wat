import { useCallback, useEffect, useRef, useState } from "react";
import type { WatContext } from "../context";
import { cleanLang } from "../model";
import { guideProgram } from "@wat/tools/guide";
import type { Look, ReadNote } from "./firstFacts";

export type AskEvent =
  | { type: "context"; context: WatContext }
  /** the first of the context, as soon as it is known (the desktop app sends it before the slower
   *  git and project facts): the same redacted question and command the model will be sent */
  | { type: "facts"; question: string | null; last: WatContext["last"] }
  /** a read wat started for this ask while the model thinks (reads.ts): once when it goes out, again with its answer */
  | { type: "read"; read: ReadNote }
  /** something wat looked at on the disk itself for the first frame (a package's folder, a script's mode) */
  | { type: "look"; look: Look }
  | { type: "text"; delta: string }
  | { type: "source"; source: "live" | "recorded" | "local"; model?: string }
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
  /** the question and command of `context`, before the rest of it has been gathered; the panel's
   *  first frame is drawn from it */
  facts?: { question: string | null; last: WatContext["last"] } | null;
  /** reads started for this ask while the model thinks, out or back, in the order they went out (the first frame says what came back) */
  reads?: ReadNote[];
  /** what wat looked at on the disk for the first frame */
  looks?: Look[];
  raw: string;
  lang: string;
  streaming: boolean;
  /** local: drawn by wat itself from a fixed program (the field guide), no model */
  source: "live" | "recorded" | "local" | null;
  model: string | null;
  error: string | null;
  startedAt: number;
  /** when the first real words of this screen were on show (Screen.tsx says so), from the ask: not
   *  the first byte of program, which may only draw a skeleton. Null until then, and for a screen
   *  restored from an earlier run. */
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

/**
 * The event a screen sends (from its root element, bubbling) once the first real words of it are on
 * show; `screen` is the id of the slot it is drawn in (the panel's data-screen), when it has one.
 */
export const WORDS_EVENT = "wat:words";
export type WordsDetail = { screen: string | null };

export function useSessions(ask: AskFn, opts: { persist?: boolean } = {}) {
  const [sessions, setSessions] = useState<Session[]>(() => (opts.persist ? load() : []));
  const abort = useRef<AbortController | null>(null);
  /** the screen asked for in this page that hasn't shown its first words yet, and when it was asked */
  const awaiting = useRef<{ id: string; startedAt: number } | null>(null);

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

  // First paint is the moment the screen's own words are on show, timed where they are drawn. A
  // screen from another ask (one rubbed out, or kept on the back stack) can't set it.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const shown = (e: Event) => {
      const want = awaiting.current;
      const screen = (e as CustomEvent<WordsDetail>).detail?.screen ?? null;
      if (!want || (screen !== null && screen !== want.id)) return;
      awaiting.current = null;
      const ms = Math.round(performance.now() - want.startedAt);
      patch(want.id, (s) => (s.firstPaintMs == null ? { ...s, firstPaintMs: ms } : s));
    };
    document.addEventListener(WORDS_EVENT, shown);
    return () => document.removeEventListener(WORDS_EVENT, shown);
  }, [patch]);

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
      awaiting.current = { id, startedAt: session.startedAt };
      // A screen still being written when a new ask comes in was cut off (its stream is aborted
      // above and never finishes): it would wait on the back stack as a skeleton forever. Only
      // finished screens stay to go back to.
      setSessions((list) => [...list.filter((s) => (s.lang || s.error) && !s.streaming).slice(-(MAX - 1)), session]);
      // The field guide opens without a model: its screen is a fixed program, read from the guide.
      const local = guideProgram(question);
      if (local) {
        patch(id, (s) => ({ ...s, raw: local, lang: local, source: "local", streaming: false }));
        return;
      }
      try {
        for await (const ev of ask({ question, context }, ctl.signal)) {
          if (ctl.signal.aborted) return;
          if (ev.type === "context") patch(id, (s) => ({ ...s, context: ev.context }));
          else if (ev.type === "facts") patch(id, (s) => ({ ...s, facts: { question: ev.question, last: ev.last } }));
          else if (ev.type === "read") {
            const same = (r: ReadNote) => r.tool === ev.read.tool && JSON.stringify(r.args) === JSON.stringify(ev.read.args);
            patch(id, (s) => {
              const list = s.reads ?? [];
              const at = list.findIndex(same);
              return { ...s, reads: at < 0 ? [...list, ev.read].slice(0, 8) : list.map((r, i) => (i === at ? ev.read : r)) };
            });
          } else if (ev.type === "look") patch(id, (s) => ({ ...s, looks: [...(s.looks ?? []), ev.look].slice(0, 4) }));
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
            if (awaiting.current?.id === was) awaiting.current = { ...awaiting.current, id: next };
            patch(was, (s) => ({ ...s, id: next, raw: ev.text, lang: cleanLang(ev.text), fixing: false, revised: ev.reason, error: null, state: undefined }));
          } else
            patch(id, (s) => {
              const raw = s.raw + ev.delta;
              return { ...s, raw, lang: cleanLang(raw) };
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

  /** A screen wat draws itself from a fixed program (local.ts): no model, nothing sent anywhere. */
  const startLocal = useCallback((question: string, program: string) => {
    abort.current?.abort();
    abort.current = null;
    const id = `s_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startedAt = performance.now();
    awaiting.current = { id, startedAt };
    setSessions((list) => [
      ...list.filter((s) => (s.lang || s.error) && !s.streaming).slice(-(MAX - 1)),
      { id, question, context: null, raw: program, lang: program, streaming: false, source: "local", model: null, error: null, startedAt, firstPaintMs: null, state: undefined },
    ]);
  }, []);

  const back = useCallback(() => {
    abort.current?.abort();
    setSessions((list) => (list.length > 1 ? list.slice(0, -1) : list));
  }, []);

  /** Stop the screen being drawn and take it off: it was drawn ahead and is no longer wanted. */
  const drop = useCallback(() => {
    abort.current?.abort();
    awaiting.current = null;
    setSessions((list) => list.filter((s) => !s.streaming));
  }, []);

  const saveState = useCallback((id: string, state: Record<string, unknown>) => patch(id, (s) => ({ ...s, state })), [patch]);

  return { sessions, current: sessions[sessions.length - 1] ?? null, depth: sessions.length, start, startLocal, back, drop, saveState };
}
