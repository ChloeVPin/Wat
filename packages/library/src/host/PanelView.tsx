import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { cn } from "../cn";
import { watLibrary } from "../library";
import { InkBox, ReturnKey, FINE, MARKER } from "../ink/ink";
import { Duck, Mascot } from "../ink/art";
import type { Session } from "./sessions";
import { isMutation } from "@wat/tools/specs";
import { guideAsk } from "@wat/tools/guide";
import { ActionTools, Lede, MachineHome, MachineOS, onToolEvent, Page, ReadScope, ScreenKey, ShareHost, Title, watchTools } from "../components/shared";
import { ShareCardScreen, useShare, type ShareBridge } from "./ShareCard";
import { ReadingDuck, useElapsed, waitWords } from "./FirstFrame";
import { Settings, type SettingsBridge } from "./Settings";
import { Welcome } from "./Welcome";
import { AskAgain, LookUp } from "../components/FixCard";
import { Practice, type PracticeHost } from "../components/YourTurn";
import { FullDiskAccess, type OpenFullDiskAccess } from "../components/Files";
import { EarlyReads } from "../components/earlyReads";
import { acts, focusOn, keyboardInUse, lastInputWasKey, NAV_KEYS, pressByKey, reveal, setKeyboardInUse, step, stops, typing, useBareScroll, useFocusKeeper, useKeyboardInUse, useKeyGate, useWindowKey } from "./keys";
import { AskField, bumpLoop, KeyLayer, KeySheet } from "./KeyLayer";
import { UndoScreen, useUndo, type UndoBridge } from "./UndoScreen";
import { GuardScreen, useGuard, type GuardBridge } from "./GuardScreen";
import { Receipts, type Origin } from "./Receipts";
import { Trigger, srTitle } from "./panel/Trigger";
import { NO_UNDO, useFixed, Sent } from "./panel/Sent";
import { Handoff, type HandoffBridge } from "./panel/Handoff";
import { useSystemTheme, reducedMotion, seconds, MOD, useDuck, Bubble } from "./panel/duck";
import { frameFor, foundFor, earlyFor } from "./panel/early";
import { CloseCross, BackArrow, Gear } from "./panel/icons";
import { BIG_KEYED, BIG_LABEL, BIG_KEY, BIG_SHORT, Ready } from "./panel/Ready";
import { NO_KEY, judgeFor } from "./panel/judge";
import { useSeenLayout, Rub, Body } from "./panel/Body";
export { Ready } from "./panel/Ready";

export type PanelProps = {
  session: Session | null;
  depth: number;
  toolProvider: Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
  onAsk: (question: string) => void;
  onBack: () => void;
  onHide?: () => void;
  /** Draws a close button in the header (the panel docked in wat's terminal window: it closes the panel, as Esc ends up doing). */
  onClose?: () => void;
  /** Undo what wat changed (Electron: from its log in the main process). Ctrl/Cmd+Z and the footer's Undo show what it would
   *  put back, then do it: the plan is named in full before anything runs. */
  onUndo?: UndoBridge;
  onState?: (id: string, state: Record<string, unknown>) => void;
  theme?: "light" | "dark";
  /** Shown when there is no session yet. */
  idle?: ReactNode;
  /** Choosing the model (Electron: window.wat). Without it there is no settings gear. */
  settings?: SettingsBridge;
  /** Settings can be looked at but not changed (the web demo): this says why. */
  settingsReadOnly?: ReactNode;
  /** Goes up each time the panel is summoned with the keys (the demo's ⌥Space, as the app's hotkey
   *  focuses its window): focus comes into the panel. 0: the keys stay where they are. */
  summoned?: number;
  /** A line above the footer, from the host (the web demo's way out of a slow model). */
  notice?: ReactNode;
  /** macOS: opens Full Disk Access settings with wat's helper beside it, from the Trash screen's button. */
  openFullDiskAccess?: OpenFullDiskAccess;
  /** Your turn: what the shell hook saw in the terminal wat was called from, and the field guide's
   *  pledges (Electron: the main process; the web demo: its demo machine). Without it, no offer and no card. */
  practice?: PracticeHost;
  /** this panel is docked in wat's own terminal window: the key sheet lists that window's keys too */
  terminal?: boolean;
  /** The agent guard (Electron: the main process): a risky command a coding agent wants to run, shown on top of everything until answered. */
  guard?: GuardBridge;
  /** Share cards: a fixed FixCard offers "share card"; the host saves the PNG and copies it (Electron: the main process; the web demo: a download). */
  share?: ShareBridge;
  /** Hand it to your agent: under a failure, a button that types it into the coding agent running in a tab (Electron: the main process; the web demo: its own tabs). */
  handoff?: HandoffBridge;
  /** `wat run this` from the Ready screen's row (a host that can read the folder the panel was asked from). */
  onRunThis?: () => void;
  /** `wat show me my agents` from the Ready screen's row (a host that reads this machine's agents). */
  onAgents?: () => void;
  /** A screen of the host's own on top of the one showing (run this, a share card): Esc and the back arrow close it. */
  top?: TopScreen | null;
  /** What "How wat knows" calls the machine a screen read: "this machine", or "the demo machine" (the web demo's reads are made up). */
  machine?: string;
};
/** `id` changes when the screen becomes another one (the keys wait again); `label` is what the header calls it. */
export type TopScreen = { id: string; label: string; node: ReactNode; onClose: () => void };
const NO_REFRESH: Record<string, number> = {};
/** How long the header's spoken title stays in its live region before it is emptied again. */
const HEARD_MS = 10_000;
const HEAD_BTN = "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground";

/** height: how far the eraser travels (px); ms: how long it takes. */
type Swap = { from: Session; dir: 1 | -1; scroll: number; height: number; ms: number };

export function PanelView(p: PanelProps) {
  const { session } = p;
  const system = useSystemTheme();
  const tools = useMemo(() => watchTools(p.toolProvider, isMutation), [p.toolProvider]);
  // A screen's own look at the machine, outside its program (a reran server coming up): reads only.
  const lookUp = useMemo(
    () => (tool: string, args: Record<string, unknown>) =>
      isMutation(tool) || !p.toolProvider[tool] ? Promise.reject(new Error("Screens can only read here.")) : p.toolProvider[tool]!(args),
    [p.toolProvider],
  );
  // "Ask wat about this one" (a rerun that failed again): a bare `wat`, about the newest failure.
  const onAsk = p.onAsk;
  const askAgain = useMemo(() => () => onAsk(""), [onAsk]);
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
  // A new question puts "What wat sent" away (its redrawn screen, id + "r", is the same question).
  const asked = session?.id.replace(/r$/, "");
  useEffect(() => setShowSent(false), [asked]);

  // "How wat knows" (w): the screen shows where each part of it came from. A new screen puts it away.
  const [knows, setKnows] = useState(false);
  useEffect(() => setKnows(false), [session?.id]);
  // Each screen's Query refresh intervals (their 4th argument, when it is a number), for its receipts.
  const refreshSeen = useRef<Record<string, Record<string, number>>>({});
  const [refreshOf, setRefreshOf] = useState<Record<string, Record<string, number>>>({});
  const parsedFor = (id: string) => (r: { queryStatements?: readonly { statementId: string; refreshAST: unknown }[] } | null) => {
    const every: Record<string, number> = {};
    for (const q of r?.queryStatements ?? []) {
      const a = q.refreshAST as { k?: string; v?: unknown } | null;
      if (a?.k === "Num" && typeof a.v === "number" && a.v > 0) every[q.statementId] = a.v;
    }
    if (JSON.stringify(refreshSeen.current[id] ?? {}) === JSON.stringify(every)) return;
    refreshSeen.current = { ...refreshSeen.current, [id]: every };
    setRefreshOf(refreshSeen.current);
  };

  // Settings sit on top of the screen, which stays mounted underneath and comes back as it was.
  // A new screen arriving (wat typed in a terminal) takes over from them.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The first run: the welcome's few steps (Welcome.tsx) come first, then Settings in its place.
  const [welcome, setWelcome] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const screenScroll = useRef(0);
  const openSettings = () => {
    if (!p.settings || settingsOpen) return;
    screenScroll.current = mainRef.current?.scrollTop ?? 0;
    setShowSent(false);
    setSettingsOpen(true);
  };
  const closeSettings = (focusGear = true) => {
    setSettingsOpen(false);
    setWelcome(false);
    requestAnimationFrame(() => {
      if (mainRef.current) mainRef.current.scrollTop = screenScroll.current;
      if (focusGear) gearRef.current?.focus({ preventScroll: true });
    });
  };
  // (only when the session changes: the panel opened right onto Settings or the welcome keeps them)
  const sessionWas = useRef(session?.id);
  useEffect(() => {
    if (sessionWas.current === session?.id) return;
    sessionWas.current = session?.id;
    setSettingsOpen(false);
    setWelcome(false);
  }, [session?.id]);

  // The keys sheet ("?") sits on top like settings; the ask field ("/") replaces the footer.
  // Each remembers what had focus, to hand it back when it closes.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const askFrom = useRef<Element | null>(null);
  const openSheet = () => {
    setShowSent(false);
    setSheetOpen(true);
    requestAnimationFrame(() => sheetRef.current?.focus({ preventScroll: true }));
  };
  const closeSheet = () => setSheetOpen(false);
  const openAsk = () => {
    if (asking) return;
    askFrom.current = document.activeElement;
    setAsking(true);
  };
  const closeAsk = () => {
    if (!asking) return;
    setAsking(false);
    requestAnimationFrame(() => keeper.restore(askFrom.current));
  };
  useEffect(() => setSheetOpen(false), [session?.id]);
  // The agent guard's question sits on top of everything until it is answered; then a host's own
  // screen, if it has one up. Esc on a question puts the panel away, which hands the question back.
  const guard = useGuard(p.guard);
  // A share card's preview sits on top the same way; another screen arriving puts it away.
  const shared = useShare(p.share, p.session?.context?.home ?? "");
  const closeShare = shared.close;
  const sharedFor = `${p.session?.id ?? ""} ${p.top?.id ?? ""}`;
  useEffect(() => closeShare(), [sharedFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const openShare = p.share ? shared.open : null;
  const top: TopScreen | null = guard.state
    ? {
        id: `guard:${guard.state.view.id}:${guard.state.over ? "over" : "asking"}`,
        label: "guard",
        node: <GuardScreen state={guard.state} onAnswer={guard.answer} onDone={guard.dismiss} />,
        onClose: () => (guard.state?.over ? guard.dismiss() : p.onHide?.()),
      }
    : shared.state
      ? { id: `share:${shared.state.saved?.ok ? "saved" : "preview"}`, label: "share card", node: <ShareCardScreen state={shared.state} onSave={() => void shared.save()} onDone={shared.close} />, onClose: shared.close }
      : (p.top ?? null);
  // Undo sits on top like the keys sheet: what it would put back, then what is back (UndoScreen).
  // The footer offers it once this panel has changed something undo keeps a record of.
  const [undoable, setUndoable] = useState(false);
  useEffect(() => onToolEvent((e) => void (e.ok && !e.note && !NO_UNDO.has(e.tool) && setUndoable(true))), []);
  const undoFrom = useRef<{ el: Element | null; scroll: number }>({ el: null, scroll: 0 });
  // A screen whose change was undone is drawn again from its program, reading the machine afresh:
  // its buttons are as they were before the change, and its lists say what is there now.
  const [redrawn, setRedrawn] = useState<Record<string, number>>({});
  const undo = useUndo(p.onUndo, (d, open) => {
    if (d.ok) {
      setUndoable(false);
      const id = session?.id;
      if (id) setRedrawn((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }));
    }
    // (closed before it finished: the footer says how it went)
    if (!open) setToast(d.message);
  });
  const openUndo = () => {
    if (!p.onUndo) return;
    if (!undo.open) {
      undoFrom.current = { el: document.activeElement, scroll: mainRef.current?.scrollTop ?? 0 };
      requestAnimationFrame(() => void (mainRef.current && (mainRef.current.scrollTop = 0)));
    }
    setSheetOpen(false);
    setShowSent(false);
    undo.press();
  };
  const closeUndo = () => {
    undo.close();
    requestAnimationFrame(() => {
      if (mainRef.current) mainRef.current.scrollTop = undoFrom.current.scroll;
      keeper.restore(undoFrom.current.el);
    });
  };
  // A new question (a wat typed in the terminal while undo is up) is drawn in front: undo gives way,
  // as settings do. (A running undo isn't dropped: it finishes, and the footer says how it went.)
  const putUndoAway = useRef(() => {});
  putUndoAway.current = () => void (undo.open && undo.close());
  useEffect(() => putUndoAway.current(), [asked]);
  useEffect(() => {
    const on = () => openSettings();
    const first = () => (setWelcome(true), openSettings());
    window.addEventListener("wat:settings", on);
    window.addEventListener("wat:welcome", first);
    return () => (window.removeEventListener("wat:settings", on), window.removeEventListener("wat:welcome", first));
  });
  useEffect(() => {
    if (!p.settings || settingsOpen) return;
    let live = true;
    p.settings.getProviderState().then((s) => live && setReady(s.ready), () => {});
    return () => void (live = false);
  }, [p.settings, settingsOpen]);
  // The no-key screen (or any screen that failed before it drew) is waiting on a model: once one
  // is saved, the same question is asked again.
  const waiting = !!session?.error && !session.lang;
  const settingsDone = () => {
    closeSettings(!waiting);
    if (waiting && session) p.onAsk(session.question ?? "");
  };
  // Install lines are copied with the same tool screens use (Electron: the main process's clipboard).
  const copy = useMemo(() => {
    const viaTool = p.toolProvider.clipboard_copy;
    return (text: string): Promise<unknown> => (viaTool ? viaTool({ text }) : navigator.clipboard.writeText(text).then(() => ({ ok: true })));
  }, [p.toolProvider]);

  // When the screen changes, the old one stays mounted for a moment and is rubbed out top to
  // bottom (bottom to top going back) while the new one is drawn in behind the eraser.
  const mainRef = useRef<HTMLElement>(null);
  // A screen reader hears a new screen once, by its title, when it is written (never token by
  // token: <main> isn't live), and not again when the title later changes (its button says that).
  // Said, the line is emptied again (once even a slow reader has had time to speak it), so reading
  // the header line by line doesn't meet the title twice.
  const sid = session?.id;
  const [heard, setHeard] = useState("");
  const writing = !!session?.streaming;
  useEffect(() => {
    setHeard("");
    const el = mainRef.current;
    if (!el || !sid || writing) return;
    let said = 0;
    const look = () => {
      const h = el.querySelector<HTMLElement>(`[data-screen="${CSS.escape(sid)}"] h1`);
      const t = h?.textContent?.replace(/\s+/g, " ").trim();
      if (!t) return;
      setHeard(t);
      watch.disconnect();
      said = window.setTimeout(() => setHeard(""), HEARD_MS);
    };
    const watch = new MutationObserver(look);
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    look();
    return () => {
      watch.disconnect();
      window.clearTimeout(said);
    };
  }, [sid, writing]);
  // A read that failed is said once: when the screen draws its own note about it, the footer
  // doesn't repeat it.
  const [noted, setNoted] = useState(false);
  useEffect(() => {
    const el = mainRef.current;
    if (!dataError || !el || !sid) return setNoted(false);
    const look = () =>
      setNoted([...el.querySelectorAll("[data-wat-read-failed]")].some((n) => n.closest("[data-screen]")?.getAttribute("data-screen") === sid));
    look();
    const watch = new MutationObserver(look);
    watch.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-wat-read-failed"] });
    return () => watch.disconnect();
  }, [dataError, sid]);
  const [shown, setShown] = useState<Session | null>(session);
  const [swap, setSwap] = useState<Swap | null>(null);
  const lastDepth = useRef(p.depth);
  const seen = useSeenLayout(mainRef);
  if (session !== shown) {
    if (session && shown && session.id !== shown.id && !reducedMotion()) {
      // (read from what the observers last saw, not from the page: reading layout here, mid
      // render, made the browser lay the old screen out again just as the swap began)
      const view = Math.max(240, seen.view || 600);
      const scroll = seen.scroll;
      const old = seen.heights.get(shown.id) ?? view;
      // The eraser rubs down to the end of the taller screen (as far as can be seen), not on
      // through the empty paper under a short one; a short wipe is a quicker one.
      const height = Math.round(Math.min(view, Math.max(260, old - scroll, seen.heights.get(session.id) ?? 0) + 20));
      const ms = Math.round(Math.min(520, Math.max(320, 180 + height * 0.55)));
      setSwap({ from: shown, dir: p.depth < lastDepth.current ? -1 : 1, scroll, height, ms });
    } else if (session?.id !== shown?.id) setSwap(null);
    setShown(session);
  }
  useEffect(() => {
    lastDepth.current = p.depth;
  }, [p.depth]);
  useLayoutEffect(() => {
    if (session?.id && mainRef.current) mainRef.current.scrollTop = 0;
  }, [session?.id]);
  useEffect(() => {
    if (!swap) return;
    const t = setTimeout(() => setSwap(null), swap.ms + 60);
    return () => clearTimeout(t);
  }, [swap]);
  // The screen being rubbed out is rubbed out as it was: a still copy of it, taken as the eraser
  // starts. Its own Queries keep answering underneath (it stays mounted for going back), and a
  // late answer ("Port 3000 is free") would otherwise show up on it just as it is erased.
  const frozen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const into = frozen.current;
    const live = into?.nextElementSibling as HTMLElement | null | undefined;
    if (!swap || !into || !live) return;
    const copy = live.cloneNode(true) as HTMLElement;
    copy.inert = true;
    into.replaceChildren(copy);
    live.style.display = "none";
    return () => {
      into.replaceChildren();
      live.style.removeProperty("display");
    };
  }, [swap]);
  // In settings the duck is about the settings: a failed screen underneath doesn't worry it.
  const over = !!top || sheetOpen || undo.open || settingsOpen;
  const duck = useDuck(over ? null : session, command);
  // The first frame is up until the screen takes over (Body): meanwhile the footer says what wat
  // is doing, and nothing about where the screen comes from, which there isn't one to say it of.
  const [handed, setHanded] = useState<ReadonlySet<string>>(() => new Set());
  const handedFor = (id: string) => () =>
    setHanded((h) => {
      if (h.has(id)) return h;
      const next = new Set(h).add(id);
      if (next.size > 40) next.delete(next.values().next().value!);
      return next;
    });
  const firstUp = !!session && !handed.has(session.id) && !(session.error && !session.lang);
  const frame = useMemo(() => (session ? frameFor(session) : null), [session?.question, session?.context, session?.facts]); // eslint-disable-line react-hooks/exhaustive-deps
  const stage = !session?.lang ? "thinking" : session.streaming ? "writing" : "reading";
  const waitedSecs = useElapsed(session?.startedAt ?? 0, firstUp);
  const fixed = useFixed(session?.id ?? null, mainRef, session?.context?.last.historyId);

  // Focus never gets lost: a new screen hands it to its first control, a finished action to the
  // nearest thing still there, and going back to where it was (keys.ts).
  const showing = top ? `top:${top.id}` : sheetOpen ? "keys" : undo.open ? "undo" : settingsOpen ? "settings" : (session?.id ?? "ready");
  const keeper = useFocusKeeper({ root, main: mainRef, screen: showing, depth: p.depth, streaming: !!session?.streaming });
  // Summoned: the keys come back to where they were in the panel, else to the screen's first control.
  const lastIn = useRef<Element | null>(null);
  useEffect(() => {
    const r = root.current;
    const on = (e: FocusEvent) => void (e.target !== mainRef.current && (lastIn.current = e.target as Element));
    r?.addEventListener("focusin", on);
    return () => r?.removeEventListener("focusin", on);
  }, []);
  // Summoned with a key (⌥Space): the keys are driving, so the focus loop and the number badges show
  // at once, on whatever focus lands on. (Summoned with the pointer, they wait for a key, as always.)
  // Only drawing: the key gate still holds back an action key pressed too soon, and a fix still arms first.
  useEffect(() => {
    if (!p.summoned) return;
    if (lastInputWasKey()) setKeyboardInUse(true);
    keeper.restore(lastIn.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.summoned]);
  // Keys that press or ask wait until you have come to the panel on purpose (keys.ts, useKeyGate):
  // typing meant for the terminal, or a key pressed just as a screen lands, does nothing. (The keys
  // sheet coming and going is not a new screen: the same buttons are back.)
  // (each step of undo is a new screen for the keys: its second Ctrl+Z waits like any press)
  const keysLive = useKeyGate({ root, screen: top ? `top:${top.id}` : undo.open ? `undo:${undo.view.phase}` : settingsOpen ? "settings" : (session?.id ?? "ready"), streaming: !!session?.streaming });
  // The drawn focus loop and the number badges show while the keyboard is in use, not the mouse.
  const keys = useKeyboardInUse();
  const bare = useBareScroll(mainRef);
  useEffect(() => {
    const off = () => setKeyboardInUse(false);
    const moved = (e: PointerEvent) => Math.abs(e.movementX) + Math.abs(e.movementY) > 3 && off();
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("pointermove", moved, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", off, true);
      window.removeEventListener("pointermove", moved);
    };
  }, []);

  // Screens on the back stack stay mounted, hidden and inert, so going back returns to exactly
  // what was there: a fix that worked still says so, instead of being rebuilt from live data
  // that now describes the fixed machine (and would offer to kill the server you just started).
  const KEEP = 5;
  const [kept, setKept] = useState<Session[]>(session ? [session] : []);
  if (session && kept.find((k) => k.id === session.id) !== session) {
    // A screen left while still being written was cut off: it is not on the back stack (sessions.ts),
    // so it is not kept either, once it has been rubbed out.
    const stays = (k: Session) => k.id === session.id || k.id === swap?.from.id || !k.streaming;
    const at = kept.findIndex((k) => k.id === session.id);
    if (at >= 0) setKept(kept.map((k, i) => (i === at ? session : k)).filter(stays));
    else {
      const next = [...kept.filter(stays), session];
      while (next.length > KEEP) {
        const drop = next.findIndex((k) => k.id !== session.id && k.id !== swap?.from.id);
        if (drop < 0) break;
        next.splice(drop, 1);
      }
      setKept(next);
    }
  }

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // The panel's keys: one listener for the panel's life, calling this render's handler (see
  // useWindowKey: the first key after the duck dozed off used to wake it and do nothing else).
  const panelKey = useRef<(e: KeyboardEvent) => void>(() => {});
  useWindowKey((e) => panelKey.current(e));
  useLayoutEffect(() => {
    // The panel's own keys (numbers, j/k, ?, /) only act while focus is the panel's: in the web
    // demo the terminal and the page around the panel keep their keys.
    const ours = (t: EventTarget | null) => t === document.body || t === document.documentElement || (t instanceof Node && !!root.current?.contains(t));
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      const scope = ours(e.target);
      const wasKeys = keyboardInUse();
      if (scope && !mod && !e.altKey && NAV_KEYS.has(e.key) && !typing(e.target)) setKeyboardInUse(true);
      if (e.defaultPrevented) return;
      const screenEl = root.current?.querySelector<HTMLElement>("[data-current]") ?? null;
      if (e.key === "Escape") {
        // One step at a time: a button waiting to be confirmed, then whatever sits on top of the
        // screen, then the panel itself.
        if (top) return top.onClose();
        if (sheetOpen) return closeSheet();
        const armed = [...(screenEl?.querySelectorAll<HTMLElement>('[data-phase="confirm"] [data-wat-cancel]') ?? [])];
        if (armed.length) {
          (armed.find((c) => c.closest("[data-phase]")?.contains(document.activeElement)) ?? armed[0]!).click();
          return;
        }
        if (undo.open) return closeUndo();
        if (settingsOpen) welcome ? setWelcome(false) : closeSettings();
        else if (showSent) setShowSent(false);
        else {
          // A Your turn card waiting: "not now" first (the fix is then the yellow one again).
          const turn = screenEl?.querySelector<HTMLElement>('[data-wat-turn]:not([data-wat-turn="away"]) [data-wat-turn-skip]');
          if (turn) turn.click();
          else p.onHide?.();
        }
        return;
      }
      // (a host's screen on top keeps the panel's own layers away until it is closed)
      if (top && ((mod && (e.key === "," || e.key.toLowerCase() === "z")) || e.key === "?" || e.key === "/" || e.key === "g")) return;
      if (mod && e.key === ",") {
        e.preventDefault();
        if (settingsOpen) closeSettings();
        else openSettings();
        return;
      }
      if (mod && e.key === "[") {
        e.preventDefault();
        if (top) top.onClose();
        else if (sheetOpen) closeSheet();
        else if (undo.open) closeUndo();
        else if (settingsOpen) closeSettings();
        else p.onBack();
        return;
      }
      // Ctrl/Cmd+Z: the first shows what undo would put back, naming each thing; the next does it.
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey && !e.altKey && !typing(e.target) && p.onUndo) {
        e.preventDefault();
        if (e.repeat) return;
        openUndo();
        return;
      }
      if (mod || e.altKey || !scope || typing(e.target)) return;
      if (e.key === "?") {
        e.preventDefault();
        if (sheetOpen) closeSheet();
        else openSheet();
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        openAsk();
        return;
      }
      // w: "How wat knows", on or off. It only reads; the screen's own buttons wait until it is off.
      if (e.key === "w") {
        if (over || !session?.lang || session.streaming) return;
        e.preventDefault();
        if (!e.repeat) setKnows((v) => !v);
        return;
      }
      // While wat shows its work the screen is looked at, not used: no key presses anything on it
      // (a focused button outside it, like the footer's, still takes Enter and Space).
      if (knows && !over) {
        const at = e.target instanceof Element ? e.target : null;
        const free = !!at && (!!at.closest("[data-wat-knows-ui]") || (!screenEl?.contains(at) && (at.tagName === "BUTTON" || at.tagName === "A")));
        if (/^[1-9hst]$/.test(e.key) || ((e.key === "Enter" || e.key === " ") && !free)) {
          e.preventDefault();
          return;
        }
      }
      // h: "how?" of the focused button, or of the yellow one when focus is on no button. It only
      // opens wat's notes on the command (it changes nothing), so it is never held back.
      if (e.key === "h") {
        const at = document.activeElement?.closest("[data-wat-howbox]");
        // A Your turn card with its command left out: h writes it in (it is that card's "how?", and
        // the fix under it, focused or not, shows no command while the card waits).
        const blank = screenEl?.querySelector<HTMLElement>('[data-wat-turn]:not([data-wat-turn="away"]) [data-wat-turn-show]');
        if (blank && (!(at && screenEl?.contains(at)) || blank.closest("[data-wat-turn]")!.contains(at))) {
          e.preventDefault();
          if (!e.repeat) blank.click();
          return;
        }
        const box = at && screenEl?.contains(at) ? at : screenEl?.querySelector("[data-wat-primary]")?.closest("[data-wat-howbox]");
        const how = box?.querySelector<HTMLElement>("[data-wat-how]");
        if (!how) return;
        e.preventDefault();
        if (!e.repeat) how.click();
        return;
      }
      // s: a plan's open step, skipped (or a copied one, marked done). It changes nothing on the machine.
      if (e.key === "s") {
        const skip = screenEl?.querySelector<HTMLElement>("[data-wat-skip]:not(:disabled)");
        if (!skip) return;
        e.preventDefault();
        if (!e.repeat) skip.click();
        return;
      }
      // t: "Next time, type it yourself?" under a fix that worked, answered (or the answer taken
      // back). It only writes wat's own field guide; held back like s.
      if (e.key === "t") {
        const pledge = screenEl?.querySelector<HTMLElement>("[data-wat-pledge]");
        if (!pledge) return;
        e.preventDefault();
        if (!e.repeat) pledge.click();
        return;
      }
      // g: the field guide, at the page a fix just drew on when the screen offers one. It only reads.
      if (e.key === "g") {
        if (screenEl?.querySelector("[data-wat-guide]")) return;
        e.preventDefault();
        if (e.repeat) return;
        const page = screenEl?.querySelector("[data-wat-guide-page]")?.getAttribute("data-wat-guide-page") ?? undefined;
        p.onAsk(guideAsk(page));
        return;
      }
      // 1-9 press the numbered buttons (a destructive one only arms: its confirm still asks).
      if (/^[1-9]$/.test(e.key)) {
        const b = acts(screenEl)[Number(e.key) - 1];
        if (!b) return;
        e.preventDefault();
        if (e.repeat) return;
        focusOn(b, mainRef.current);
        pressByKey(b);
        return;
      }
      // ↑/↓ and j/k: row to row and button to button. With nothing to move between, arrows scroll.
      const dir = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
      if (dir) {
        if (!stops(screenEl).length) return;
        e.preventDefault();
        // The first key after the mouse (or after a screen put focus somewhere for you) only shows
        // where focus is; the next one moves it.
        const at = document.activeElement;
        if (!wasKeys && at instanceof HTMLElement && at !== mainRef.current && screenEl?.contains(at)) return reveal(at, mainRef.current);
        const next = step(screenEl, dir, at);
        if (next) focusOn(next, mainRef.current, !e.repeat);
        else bumpLoop(dir);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        // A focused button handles its own Enter; otherwise Enter runs the screen's primary action.
        if (e.target instanceof HTMLElement && (e.target.tagName === "BUTTON" || e.target.tagName === "A")) return;
        const primary = screenEl?.querySelector<HTMLButtonElement>("[data-wat-primary]:not(:disabled)");
        if (primary) {
          e.preventDefault();
          pressByKey(primary);
          primary.focus();
        }
      }
    };
    panelKey.current = onKey;
  });

  function screen(s: Session) {
    if (s.error && !s.lang && NO_KEY.test(s.error) && p.settings) {
      const who = /no api key for (.+?) yet/i.exec(s.error)?.[1];
      return (
        <Page role="alert">
          <header className="flex items-end justify-between gap-3">
            <Title>{who ? `${who} needs a key.` : "wat needs a model."}</Title>
            <svg viewBox="-40 -58 90 62" className="h-14 w-20 shrink-0" aria-hidden="true">
              <Duck mood="wat" seed={31} />
            </svg>
          </header>
          <Lede className="-mt-2">{who ? "Add one in settings and this screen gets drawn." : "An agent you're signed into, or your own API key."}</Lede>
          <InkBox as="button" type="button" fill="hatch" weight={MARKER} radius={12} className={BIG_KEYED} onClick={openSettings} data-wat-primary="" data-wat-act="">
            <span className={BIG_LABEL}>{who ? "Add a key" : "Pick a model"}</span>
            <span className={BIG_KEY} aria-hidden="true"><ReturnKey /></span>
          </InkBox>
        </Page>
      );
    }
    if (s.error && !s.lang && NO_KEY.test(s.error))
      return (
        <Page role="alert">
          <Title>wat needs a model key.</Title>
          <Lede>Put one in ~/.wat/config.json, then try again.</Lede>
          <InkBox dashed radius={10} weight={FINE} className="px-4 py-3 font-mono text-label leading-relaxed whitespace-pre">
            {`{\n  "apiKey": "your key",\n  "model": "model name"\n}`}
          </InkBox>
          <InkBox as="button" type="button" fill="hatch" weight={MARKER} radius={12} className={BIG_SHORT} onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="" data-wat-act="">
            Try again
          </InkBox>
        </Page>
      );
    if (s.error && !s.lang)
      return (
        <Page role="alert">
          <Title>That screen didn't come out.</Title>
          <Lede>{s.error}</Lede>
          <div className="flex items-center gap-4">
            <InkBox as="button" type="button" fill="hatch" weight={MARKER} radius={12} className={BIG_SHORT} onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="" data-wat-act="">
              Try again
            </InkBox>
            {p.settings && (
              <button type="button" className="text-body underline decoration-current/40 underline-offset-4" onClick={openSettings} data-wat-act="">
                Change the model
              </button>
            )}
          </div>
        </Page>
      );
    return (
      <div className="wat-screen relative">
      {/* wat's own check caught a problem: this screen is being redrawn, and the fixed one rubs it out. */}
      {s.fixing && (
        <p className="mb-3 text-body text-pen" role="status" data-wat-fixing="">
          Caught a mistake in this one. Redrawing it…
        </p>
      )}
      {/* The model stopped partway: say so instead of leaving a half-drawn screen unexplained. */}
      {s.error && (
        <p className="mb-3 flex items-baseline gap-2 text-body text-pen" role="alert">
          This screen got cut off.
          <button type="button" className="underline decoration-current/50 underline-offset-4" onClick={() => p.onAsk(s.question ?? "")} data-wat-act="">
            Try again
          </button>
        </p>
      )}
      <Body
        busy={!!s.streaming}
        dim={!!s.fixing}
        frame={frameFor(s)}
        found={foundFor(s)}
        failed={!!s.error}
        painted={s.firstPaintMs != null}
        swapping={!!swap && s.id === session?.id}
        onHanded={handedFor(s.id)}
      >
      <EarlyReads.Provider value={earlyFor(s.reads)}>
      <LookUp.Provider value={lookUp}>
      <Practice.Provider value={p.practice ?? null}>
      <AskAgain.Provider value={askAgain}>
      <FullDiskAccess.Provider value={p.openFullDiskAccess ?? null}>
      <ActionTools.Provider value={judgeFor(s.lang)}>
      <ScreenKey.Provider value={{ id: s.id, redraws: redrawn[s.id] ?? 0 }}>
      <MachineOS.Provider value={s.context?.os ?? ""}>
      <MachineHome.Provider value={s.context?.home ?? ""}>
      <ShareHost.Provider value={s.id === session?.id ? openShare : null}>
      {/* Until the first of the program arrives there is nothing to render: the skeleton above stands in. */}
      {/* Each screen counts its own reads, so it knows when its data is in (shared.tsx, useSettled). */}
      {(s.lang || !s.streaming) && <ReadScope key={`${s.id}:${redrawn[s.id] ?? 0}`} tools={tools} isMutation={isMutation}>{(screenTools) => <Renderer
        library={watLibrary}
        response={s.lang || null}
        isStreaming={s.streaming}
        toolProvider={screenTools}
        initialState={s.state}
        onStateUpdate={(state) => p.onState?.(s.id, state)}
        // react-lang shows a stock spinner unless given something (null falls through to it).
        // Screens draw their own loading states, so: nothing.
        queryLoader={<></>}
        // Only a read that failed is live data missing. A failed action says so on its own button,
        // and the program's own slips are wat's checks' business, not the reader's.
        onError={(errors) => s.id === session?.id && setDataError(errors.some((e) => e.source === "query"))}
        onAction={(event) => {
          if (event.type === "continue_conversation" && event.humanFriendlyMessage) p.onAsk(event.humanFriendlyMessage);
          else if (event.type === "open_url") void p.toolProvider.open_url?.({ url: String(event.params.url ?? "") }).catch(() => setToast("wat only opens localhost links."));
        }}
        onParseResult={parsedFor(s.id)}
      >
        {/* the screen as react-lang draws it, then "How wat knows" over it and under it (Receipts.tsx) */}
        <Renderer.DefaultContent />
        <Receipts
          on={knows && !over && s.id === session?.id && !s.streaming}
          onOff={() => setKnows(false)}
          origin={(s.revised === "fallback" ? "fallback" : s.source ?? "live") as Origin}
          refresh={refreshOf[s.id] ?? NO_REFRESH}
          machine={p.machine}
          onSent={s.context ? () => setShowSent(true) : undefined}
        />
      </Renderer>}</ReadScope>}
      </ShareHost.Provider>
      </MachineHome.Provider>
      </MachineOS.Provider>
      </ScreenKey.Provider>
      </ActionTools.Provider>
      </FullDiskAccess.Provider>
      </AskAgain.Provider>
      </Practice.Provider>
      </LookUp.Provider>
      </EarlyReads.Provider>
      </Body>
      </div>
    );
  }

  return (
    <div className="wat-root wat-panel flex h-full flex-col overflow-hidden text-label" data-theme={p.theme ?? system} data-wat-keys={keysLive ? "live" : "wait"} ref={root}>
      <header className="relative flex h-11 shrink-0 items-center gap-1.5 px-3">
        {top ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]")} onClick={top.onClose} aria-label={guard.state && !guard.state.over ? "Put the panel away" : "Back to the screen"} title="Back  Esc">
            <BackArrow />
          </button>
        ) : sheetOpen ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]")} onClick={closeSheet} aria-label="Back to the screen" title="Back  Esc">
            <BackArrow />
          </button>
        ) : undo.open ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]")} onClick={closeUndo} aria-label="Back to the screen" title="Back  Esc">
            <BackArrow />
          </button>
        ) : settingsOpen ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]")} onClick={() => closeSettings()} aria-label="Back to the screen" title="Back  Esc">
            <BackArrow />
          </button>
        ) : (
          p.depth > 1 && (
            <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_cubic-bezier(0.23,1,0.32,1)_both]")} onClick={p.onBack} aria-label={`Back (${p.depth - 1} earlier)`} title={`Back  ${MOD}[`}>
              <BackArrow />
            </button>
          )
        )}
        {/* (the margin holds room for what the duck draws past its box: the page it reads, the pencil it writes with) */}
        <span className="relative -my-1 -ml-1 mr-1.5 flex shrink-0">
          <button type="button" className="rounded-lg" onClick={duck.poke} aria-label="wat's duck. Click for a tip." title="Quack">
            {/* reading what it was given, until the model starts writing */}
            {firstUp && duck.state === "writing" && !session?.lang ? <ReadingDuck size={44} /> : <Mascot state={duck.state} beat={duck.beat} size={44} />}
          </button>
          {duck.tip && <Bubble text={duck.tip} />}
        </span>
        {over ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-note">
            <span className="text-muted-foreground select-none">wat</span>
            <span>{top ? top.label : sheetOpen ? "keys" : undo.open ? "undo" : welcome ? "welcome" : "settings"}</span>
          </span>
        ) : (
          <Trigger session={session} fixed={fixed} />
        )}
        {/* always there, so what it says next is heard: the wait, then the screen's title, once */}
        <span className="sr-only" role="status">{firstUp ? waitWords(frame, stage, 0) : session?.streaming ? "Writing the screen" : over ? "" : heard}</span>
        {p.settings && (
          <button
            ref={gearRef}
            type="button"
            aria-label={ready === false ? "Settings: no model chosen yet" : "Settings"}
            aria-pressed={settingsOpen}
            title={`Settings  ${MOD},`}
            onClick={() => (settingsOpen ? closeSettings() : openSettings())}
            disabled={!!top}
            className={cn(HEAD_BTN, "relative -mr-1.5 aria-pressed:text-foreground disabled:opacity-30")}
          >
            <Gear />
            {/* a red-pen dot until a model is chosen */}
            {ready === false && !settingsOpen && <span className="absolute top-1 right-0.5 size-2 rounded-full bg-pen" aria-hidden="true" />}
          </button>
        )}
        {p.onClose && (
          <button type="button" aria-label="Close" title="Close  Esc" onClick={() => p.onClose?.()} className={cn(HEAD_BTN, "ml-1.5 -mr-1.5")} data-wat-close="">
            <CloseCross />
          </button>
        )}
      </header>

      {/* Focus waits on <main> while a screen is being drawn (tabIndex -1: not a Tab stop, unless the
          screen scrolls with nothing in it to reach; then a biro line round it while the keys have
          it). Inside it the keyboard's focus is the drawn loop (KeyLayer), not the browser's ring. */}
      <main
        className={cn("relative flex-1 overflow-x-hidden overflow-y-auto px-4 pt-2 pb-4 outline-none [scrollbar-color:color-mix(in_srgb,var(--ink-soft)_45%,transparent)_transparent] [scrollbar-width:thin] [&_:focus-visible]:outline-none [&:has(h1:not(.wat-sr-title,[aria-hidden=true]))_.wat-sr-title]:hidden", bare && keys && "focus-visible:rounded-[11px_8px_12px_9px/9px_12px_8px_11px] focus-visible:[outline:2px_solid_var(--biro)] focus-visible:[outline-offset:-2px]")}
        aria-live="off"
        ref={mainRef}
        tabIndex={bare ? 0 : -1}
      >
        <KeyLayer main={mainRef} on={keys && !asking} />
        {/* The page's heading until the screen has one of its own (while it is being drawn, or cut
            short before its title): what this panel is about. Hidden once there is another h1. */}
        <h1 className="wat-sr-title sr-only">{srTitle(session)}</h1>
        {top && (
          <div data-current="" data-screen={`top:${top.id}`} data-wat-top={top.label} className="animate-[wat-row-open_240ms_both]">
            {top.node}
          </div>
        )}
        {sheetOpen && (
          <div data-current={!top || undefined} hidden={!!top} inert={!!top || undefined} data-screen="keys" className="animate-[wat-row-open_240ms_both] outline-none" ref={sheetRef} tabIndex={-1} role="region" aria-label="Keyboard shortcuts">
            <KeySheet hasUndo={!!p.onUndo} terminal={p.terminal} />
          </div>
        )}
        {undo.open && (
          <div data-current={(!sheetOpen && !top) || undefined} data-screen="undo" className="animate-[wat-row-open_240ms_both]" hidden={sheetOpen || !!top} inert={sheetOpen || !!top || undefined}>
            <UndoScreen view={undo.view} onRun={undo.run} onPass={undo.pass} onClose={closeUndo} copy={copy} mod={MOD} />
          </div>
        )}
        {settingsOpen && p.settings && (
          <div data-current={(!sheetOpen && !undo.open && !top) || undefined} data-screen={welcome ? "welcome" : "settings"} className="animate-[wat-row-open_240ms_both]" hidden={sheetOpen || undo.open || !!top} inert={sheetOpen || undo.open || !!top || undefined}>
            {welcome ? <Welcome key="welcome" bridge={p.settings} onDone={() => setWelcome(false)} /> : <Settings bridge={p.settings} readOnly={p.settingsReadOnly} copy={copy} onDone={settingsDone} doneLabel={waiting ? "Try again" : "Back to it"} />}
          </div>
        )}
        {/* The screen stays mounted under the settings, so it comes back exactly as it was. */}
        <div hidden={over} inert={over || undefined}>
        {!session ? (
          <div data-current={!over || undefined} data-screen="ready">{p.idle ?? <Ready onPickModel={p.settings && ready === false ? openSettings : undefined} onRunThis={p.onRunThis} onAgents={p.onAgents} />}</div>
        ) : (
          <div className={cn("relative", swap && "wat-swap")} data-dir={swap?.dir === -1 ? "back" : undefined} style={swap ? ({ "--vh": `${swap.height}px` } as CSSProperties) : undefined}>
            {/* One shape for every slot, so a screen keeps its state whether it is showing, being
                erased, or waiting on the back stack. */}
            {kept.map((s) => {
              const current = s.id === session.id;
              const leaving = !current && swap?.from.id === s.id;
              return (
                <div
                  key={s.id}
                  className={leaving ? "wat-leaving absolute inset-x-0 top-0" : current && swap ? "wat-arriving" : undefined}
                  style={swap && (leaving || current) ? { animationDuration: `${swap.ms}ms` } : undefined}
                  hidden={!current && !leaving}
                  inert={!current || undefined}
                  aria-hidden={!current || undefined}
                  data-current={(current && !over) || undefined}
                  data-screen={s.id}
                  ref={seen.slot}
                >
                  {leaving && <div ref={frozen} />}
                  <div style={leaving ? { marginTop: -swap!.scroll } : undefined}>{screen(current ? session : s)}</div>
                </div>
              );
            })}
            {swap && <Rub dir={swap.dir} height={swap.height} ms={swap.ms} salt={swap.from.id.length} />}
          </div>
        )}
        </div>
        {p.handoff && !over && session && <Handoff bridge={p.handoff} session={session} main={mainRef} fixed={fixed} copy={copy} />}
        {showSent && !over && session?.context && <Sent session={session} main={mainRef} />}
      </main>

      {p.notice && !over && !asking ? (
        <div className="shrink-0 px-4 pt-1 text-label leading-snug animate-[wat-row-open_220ms_both]" data-wat-notice="">
          {p.notice}
        </div>
      ) : null}
      {asking ? (
        <footer className="shrink-0">
          <AskField
            onClose={closeAsk}
            onAsk={(q) => {
              setAsking(false);
              p.onAsk(q);
            }}
          />
        </footer>
      ) : (
      <footer className="relative flex h-9 shrink-0 items-center gap-2 px-2 text-note text-muted-foreground">
        {over ? null : (
          <>
        {/* The command a button would run, while it is pointed at, the way a browser shows where a
            link goes: a slip just above the footer, so what the footer says stays in view (and Tab
            still reaches What wat sent from the screen's last button). */}
        {command && (
          <code className="pointer-events-none absolute inset-x-2 bottom-full mb-1 truncate rounded-md bg-background px-2 py-1 font-mono text-note text-foreground shadow-[0_0_0_1px_var(--border),0_6px_16px_-8px_rgba(0,0,0,0.35)]" data-wat-command="">
            <span className="opacity-50" aria-hidden="true">$ </span>
            {command}
          </code>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2 max-[400px]:gap-0">
        {session?.context && (
          <button type="button" className="shrink-0 rounded-md px-2 py-1 text-muted-foreground decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:underline aria-expanded:text-foreground" aria-expanded={showSent} aria-controls="wat-sent" onClick={() => setShowSent((v) => !v)}>
            {showSent ? "Hide what wat sent" : "What wat sent"}
          </button>
        )}
        {session?.lang && !session.streaming && (
          <button type="button" className="shrink-0 rounded-md px-2 py-1 text-muted-foreground decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:underline aria-pressed:text-foreground aria-pressed:underline" aria-pressed={knows} onClick={() => setKnows((v) => !v)} title="Where each part of this screen came from  W" aria-keyshortcuts="W" data-wat-knows-ui="" data-wat-knows-toggle="">
            How wat knows
          </button>
        )}
        {p.onUndo && undoable && (
          <button type="button" className="shrink-0 rounded-md px-2 py-1 text-muted-foreground decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:underline" onClick={openUndo} title={`Undo  ${MOD}Z`} aria-keyshortcuts={MOD === "⌘" ? "Meta+Z" : "Control+Z"} data-wat-undo-entry="">
            Undo
          </button>
        )}
        <span className="flex-1" />
        {/* Once the keyboard is in use, where the rest of the keys are. */}
        {keys && !toast && (
          <span className="flex items-center gap-1.5 pr-1" aria-hidden="true">
            <InkBox as="span" radius={4} weight={FINE} seed={77} stroke="var(--ink-soft)" className="px-1.5 font-mono text-note leading-[18px]"><kbd>?</kbd></InkBox>
            keys
          </span>
        )}
        <span role="status" aria-live="polite" className={cn("min-w-0 pr-2 text-right leading-tight text-balance [overflow-wrap:anywhere] line-clamp-2", toast && "animate-[wat-row-open_220ms_both] text-foreground")} key={toast ? `t:${toast}` : "status"}>
          {toast ||
            (firstUp ? (
              // elapsed time only, never progress it can't know; it ticks once a second, so it stays
              // out of what a screen reader reads (the header's status says the same, once)
              <span aria-hidden="true" className="tabular-nums" data-wat-waited="">
                {waitWords(frame, stage, waitedSecs)}
              </span>
            ) : dataError && !noted
              ? "Some live data didn't load."
              : // Where the screen came from, once there is a screen to say it of.
                !session?.lang
                ? ""
                : session.revised === "fallback"
                  ? "Fallback: the model's screen failed wat's checks"
                  : session.source === "recorded"
                    ? <>Recorded<span className="max-[400px]:hidden"> response</span></>
                    : session.source === "local"
                    ? /^FieldGuide\(|= FieldGuide\(/m.test(session.lang) ? "From your field guide, no model" : "Read from this machine, no model"
                    : session.source === "live"
                      ? `Live${session.firstPaintMs != null ? ` · ${seconds(session.firstPaintMs)}` : ""}${session.revised === "repair" ? ", redrawn after a check" : ""}`
                      : "")}
        </span>
        </div>
          </>
        )}
      </footer>
      )}
    </div>
  );
}
