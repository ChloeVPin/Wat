// The panel, driven from the keyboard. No JSX here: what can be reached and in what order, where
// focus goes when the screen under it changes, and whether the keyboard is in use right now (the
// drawn focus loop and the number badges only show while it is). The drawing is in KeyLayer.tsx.
//
// Screens mark what the keys reach with two attributes, so the model's programs need to know
// nothing about any of this:
//   data-wat-act   a button that does something: numbered 1-9 in reading order
//   data-wat-row   a list row: ↑/↓ and j/k move through rows and acts; focus goes to its first control
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

/* ---- Is the keyboard driving? ------------------------------------------------------------
 * On with a key that moves or presses something, off as soon as the pointer is used. */
let inUse = false;
const subs = new Set<() => void>();
export function setKeyboardInUse(on: boolean): void {
  if (inUse === on) return;
  inUse = on;
  subs.forEach((f) => f());
}
export const keyboardInUse = (): boolean => inUse;
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export function useKeyboardInUse(): boolean {
  return useSyncExternalStore(subscribe, keyboardInUse, () => false);
}

/* Whether the last thing the person did was a key (⌥Space summoning the panel) or the pointer (a
 * click on the duck). Heard from the moment this module loads, so a key that brings the panel up
 * before it is mounted counts. */
let lastByKey = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => void (lastByKey = !e.repeat || lastByKey), true);
  window.addEventListener("pointerdown", () => void (lastByKey = false), true);
}
export const lastInputWasKey = (): boolean => lastByKey;

/* ---- Listening for keys on the window ---------------------------------------------------------
 * A keydown listener on the window, added once (and again only when `on` or `capture` change),
 * that calls the handler from the latest render. Adding the listener again on every render loses
 * keys. A key can re-render the panel on its way: an earlier listener changes state (the key gate
 * becoming ready, the duck waking up), and React draws that before the next listener runs. A
 * listener taken off then never runs for that key, and the one put back in its place doesn't
 * either. Esc with a receipt pinned went past How wat knows and put the whole panel away. */
export function useWindowKey(handler: (e: KeyboardEvent) => void, o: { capture?: boolean; on?: boolean } = {}): void {
  const latest = useRef(handler);
  useLayoutEffect(() => void (latest.current = handler));
  const { capture = false, on = true } = o;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => latest.current(e);
    window.addEventListener("keydown", onKey, capture);
    return () => window.removeEventListener("keydown", onKey, capture);
  }, [on, capture]);
}

/** Keys that mean "I'm using the keyboard to get around" (typing a letter in a field doesn't). */
export const NAV_KEYS = new Set(["Tab", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", " ", "Escape", "Home", "End", "j", "k", "h", "s", "t", "g", "w", "?", "/", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);

/* ---- Keys meant for somewhere else never act -------------------------------------------------
 * The panel appears while you are typing in a terminal. Keys that press something (Enter, Space,
 * 1-9, s), ask something (/) or undo (Ctrl/Cmd+Z) only do so once you have come to the panel on purpose:
 *   - not in the first 600 ms after the panel appears, or 400 ms after its screen arrives, finishes
 *     drawing or changes what can be pressed (or the window, or the panel on a page, takes focus);
 *   - not as part of a run of keys (each under 250 ms after the last) that began before then;
 *   - not within a second of a letter typed where it types nothing (you think you're in a terminal);
 *   - never on key repeat.
 * Skipping a plan's step (s), saying you'll type a command yourself (t) and How wat knows (w) wait the same way: they change
 * nothing on the machine, but a stray s, t or w from a terminal must not answer for you. Moving (Tab, arrows, j/k), "how?" (h), the keys sheet (?) and Esc are always live.
 * Keys typed into a text field are the field's, and are never held back. */
export const GATE = { shown: 600, changed: 400, burst: 250, stray: 1000 } as const;
const ACTION_KEYS = new Set(["Enter", " ", "/", "s", "t", "w", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
/** Printable keys the panel has a use for: anything else typed outside a field is typing meant elsewhere. */
const PANEL_CHARS = new Set(["j", "k", "h", "s", "t", "g", "w", "?", "/", " ", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "OS", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "Dead", "Unidentified"]);

export type GateKey = {
  key: string;
  /** ms, any clock, as long as every call uses the same one (the panel uses performance.now(): event.timeStamp can run on another clock) */
  time: number;
  repeat?: boolean;
  /** Ctrl, Cmd or Alt held: a shortcut, never a press or a letter */
  mod?: boolean;
  /** the key went to a text field: it types there, and is that field's business */
  inField?: boolean;
};
export type KeyGate = {
  /** the panel came into view */
  shown(t: number): void;
  /** the screen arrived, finished drawing or changed what can be pressed; or the window took focus */
  changed(t: number): void;
  /** the pointer went down in the panel: you are here on purpose (the appear wait and earlier typing no longer count) */
  engaged(t: number): void;
  /** every keydown, in order; false: this key must do nothing */
  key(k: GateKey): boolean;
  /** from when an action key pressed on its own would act (later typing can push it back) */
  readyAt(): number;
};

export function createKeyGate(): KeyGate {
  let shownUntil = 0;
  let changedUntil = 0;
  let burstStart = -Infinity;
  let last = -Infinity;
  let strayAt = -Infinity;
  const settled = () => Math.max(shownUntil, changedUntil);
  return {
    shown: (t) => void (shownUntil = Math.max(shownUntil, t + GATE.shown)),
    changed: (t) => void (changedUntil = Math.max(changedUntil, t + GATE.changed)),
    engaged: (t) => {
      shownUntil = Math.min(shownUntil, t);
      strayAt = -Infinity;
      last = -Infinity;
    },
    readyAt: () => Math.max(settled(), strayAt + GATE.stray),
    key(k) {
      if (MODIFIERS.has(k.key)) return true;
      if (k.time - last >= GATE.burst) burstStart = k.time;
      last = k.time;
      const printable = k.key.length === 1 || k.key === "Backspace" || k.key === "Delete";
      if (!k.mod && !k.inField && printable && !PANEL_CHARS.has(k.key)) strayAt = k.time;
      // Ctrl/Cmd+Z undoes what wat did, so it waits like a key that presses (it is a terminal's suspend key too).
      const acts = k.mod ? k.key.toLowerCase() === "z" : ACTION_KEYS.has(k.key);
      if (k.inField || !acts) return true;
      if (k.repeat) return false;
      const ready = settled();
      return k.time >= ready && burstStart >= ready && k.time - strayAt >= GATE.stray;
    },
  };
}

/* ---- Presses that came from a key -------------------------------------------------------------
 * A press made with a key (the panel's 1-9 and Enter, or the browser's own Enter and Space on a
 * focused button) may have been meant for a terminal, so a button that would change the machine
 * only arms on one (RunButton). A screen reader's press (VoiceOver, NVDA's browse mode, TalkBack)
 * comes with no key the page sees, and counts as a click: it is not told by the click itself
 * (both have no mouse clicks counted, event.detail 0), but by whether a key just pressed it. */
let pressing: EventTarget | null = null;
let clearing = 0;
/** `el` was pressed by a key, for the click that follows in this same task. */
function markKeyPress(el: EventTarget | null): void {
  pressing = el;
  if (typeof window === "undefined") return;
  window.clearTimeout(clearing);
  clearing = window.setTimeout(() => void (pressing = null), 0);
}
/** Press `el` for a key (1-9, Enter): the click it gets is known to be a key's. */
export function pressByKey(el: HTMLElement): void {
  markKeyPress(el);
  try {
    el.click();
  } finally {
    pressing = null;
  }
}
/** Whether the click `el` is getting right now was made by a key, not a pointer or assistive tech. */
export function pressedByKey(el: EventTarget | null): boolean {
  return !!el && pressing === el;
}
/** The browser's own key presses on a focused button: Enter clicks on keydown, Space on keyup. */
function onKeyPress(e: KeyboardEvent): void {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
  if ((e.type === "keydown" && e.key === "Enter") || (e.type === "keyup" && e.key === " ")) markKeyPress(e.target);
}

const NOT_TEXT = new Set(["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image"]);
/** True where a key types text (so j, 1 and / are letters there, not shortcuts). A checkbox is not a text field. */
export function typing(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && !NOT_TEXT.has((el as HTMLInputElement).type);
}

/**
 * The gate, wired to the panel: it hears every key first (capture), and a key it holds back does
 * nothing at all, the browser's own Enter or Space on a focused button included. Returns whether a
 * key pressed now would act (the panel marks it as data-wat-keys, for checks).
 */
export function useKeyGate(o: { root: RefObject<HTMLElement | null>; screen: string; streaming: boolean }): boolean {
  const gate = useRef<KeyGate | null>(null);
  gate.current ??= createKeyGate();
  const [ready, setReady] = useState(false);
  const timer = useRef(0);
  const sync = useRef(() => {});
  sync.current = () => {
    window.clearTimeout(timer.current);
    const wait = gate.current!.readyAt() - performance.now();
    setReady(wait <= 0);
    if (wait > 0) timer.current = window.setTimeout(() => sync.current(), Math.ceil(wait) + 5);
  };
  const changed = () => (gate.current!.changed(performance.now()), sync.current());

  // A new screen, or the one there finishing its stream.
  useEffect(changed, [o.screen, o.streaming]);

  useEffect(() => {
    const g = gate.current!;
    const r = o.root.current;
    const now = () => performance.now();
    g.shown(now());
    sync.current();
    const ours = (t: EventTarget | null) => t === document.body || t === document.documentElement || (t instanceof Node && !!r?.contains(t));
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const ok = g.key({ key: e.key, time: now(), repeat: e.repeat, mod: e.ctrlKey || e.metaKey || e.altKey, inField: typing(e.target) });
      sync.current();
      if (ok || !ours(e.target)) return;
      // Held back: no press, no tick, no ask, from the panel or from the browser.
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onVisible = () => document.visibilityState === "visible" && (g.shown(now()), sync.current());
    const onFocus = () => (g.changed(now()), sync.current());
    // Keys handed over from outside the panel on the same page (the demo's terminal), as a window
    // coming into focus is in the app.
    const onIn = (e: FocusEvent) => {
      const from = e.relatedTarget;
      if (from instanceof Node && !r?.contains(from) && ours(e.target)) (g.changed(now()), sync.current());
    };
    const onDown = (e: PointerEvent) => r?.contains(e.target as Node) && (g.engaged(now()), sync.current());
    // What can be pressed changed under the keys: buttons came, went, or were turned on or off.
    let raf = 0;
    let was = "";
    const look = () => {
      raf = 0;
      const screen = r?.querySelector("[data-current]");
      // The keys sheet over a screen puts it away, it doesn't change it: the same buttons come back.
      if (screen?.getAttribute("data-screen") === "keys" || screen?.closest("[hidden]")) return;
      const sig = `${screen?.getAttribute("data-screen") ?? ""}:${[...(screen?.querySelectorAll<HTMLElement>("[data-wat-act]") ?? [])].map((el) => (usable(el) && live(el) ? 1 : 0)).join("")}`;
      if (sig !== was && was) (g.changed(now()), sync.current());
      was = sig;
    };
    const mo = new MutationObserver(() => void (raf ||= requestAnimationFrame(look)));
    if (r) mo.observe(r, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "hidden", "inert", "data-current"] });
    look();
    window.addEventListener("keydown", onKey, true);
    // (after the gate: a key it held back has already stopped here, and presses nothing)
    window.addEventListener("keydown", onKeyPress, true);
    window.addEventListener("keyup", onKeyPress, true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("focusin", onIn);
    window.addEventListener("pointerdown", onDown, true);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mo.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(timer.current);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onKeyPress, true);
      window.removeEventListener("keyup", onKeyPress, true);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("focusin", onIn);
      window.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready;
}

/** Can be focused and seen right now: connected, enabled, not inert, hidden or rubbed out. */
export function usable(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.isConnected) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.closest("[inert],[hidden],[aria-hidden='true']")) return false;
  return el.getClientRects().length > 0;
}
const live = (el: HTMLElement) => el.getAttribute("aria-disabled") !== "true";

const CONTROL = "input,button,select,textarea,a[href],[tabindex]";
/** Where focus goes for a stop: an act is itself; a row is its first control. */
export function targetOf(stop: HTMLElement): HTMLElement | null {
  if (stop.hasAttribute("data-wat-act")) return usable(stop) ? stop : null;
  for (const c of stop.querySelectorAll<HTMLElement>(CONTROL)) if (c.tabIndex >= 0 && usable(c)) return c;
  return null;
}

/** Everything ↑/↓ visit, in reading order: rows, and acts that aren't inside a row. */
export function stops(screen: Element | null): HTMLElement[] {
  if (!screen) return [];
  return [...screen.querySelectorAll<HTMLElement>("[data-wat-row],[data-wat-act]")].filter(
    (el) => !(el.hasAttribute("data-wat-act") && el.parentElement?.closest("[data-wat-row]")) && targetOf(el) !== null,
  );
}

/** The buttons 1-9 press, in reading order. Finished ones ("Deleted") are skipped. */
export function acts(screen: Element | null): HTMLElement[] {
  if (!screen) return [];
  return [...screen.querySelectorAll<HTMLElement>("[data-wat-act]")].filter((el) => usable(el) && live(el)).slice(0, 9);
}

/** The stop (row or act) an element belongs to. */
export const stopOf = (el: Element | null): HTMLElement | null =>
  (el?.closest("[data-wat-row]") as HTMLElement | null) ?? (el?.closest("[data-wat-act]") as HTMLElement | null) ?? null;

/** The next control down (or up) from `from`; null at the end of the screen. */
export function step(screen: Element | null, dir: 1 | -1, from: Element | null): HTMLElement | null {
  const list = stops(screen);
  if (!list.length) return null;
  const at = from ? list.findIndex((s) => s === from || s.contains(from)) : -1;
  if (at >= 0) {
    const next = list[at + dir];
    return next ? targetOf(next) : null;
  }
  // From somewhere that isn't a stop (a link, the page itself): the first stop past it.
  if (from && screen!.contains(from) && from !== screen) {
    const ahead = list.filter((s) => from.compareDocumentPosition(s) & (dir === 1 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING));
    const s = dir === 1 ? ahead[0] : ahead[ahead.length - 1];
    return s ? targetOf(s) : null;
  }
  return targetOf(dir === 1 ? list[0]! : list[list.length - 1]!);
}

/**
 * A screen that scrolls with nothing in it Tab can reach (a drawing, a long answer): then <main>
 * itself is a Tab stop, so the keys can still scroll it. Otherwise focus only ever waits there.
 */
export function useBareScroll(main: RefObject<HTMLElement | null>): boolean {
  const [bare, setBare] = useState(false);
  useEffect(() => {
    const m = main.current;
    if (!m) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const screen = m.querySelector("[data-current]");
      const reach = !!screen && [...screen.querySelectorAll<HTMLElement>(CONTROL)].some((c) => c.tabIndex >= 0 && usable(c));
      setBare(!reach && m.scrollHeight > m.clientHeight + 1);
    };
    const kick = () => void (raf ||= requestAnimationFrame(check));
    check();
    const mo = new MutationObserver(kick);
    mo.observe(m, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "hidden", "inert", "tabindex", "data-current"] });
    const ro = new ResizeObserver(kick);
    ro.observe(m);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
    };
  }, [main]);
  return bare;
}

/** The control a screen opens on: its yellow button, else the first thing that can be done. */
export function firstControl(screen: Element | null): HTMLElement | null {
  if (!screen) return null;
  for (const el of screen.querySelectorAll<HTMLElement>("[data-wat-primary]")) if (usable(el) && live(el)) return el;
  for (const s of stops(screen)) {
    const t = targetOf(s);
    if (t && live(t)) return t;
  }
  return null;
}

/** Scroll the panel just enough to show `el`, clear of a sticky footer (the disk screen's button). */
export function reveal(el: HTMLElement, scroller: HTMLElement | null, smooth = true): void {
  if (!scroller) return;
  const m = scroller.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  let top = m.top;
  let bottom = m.bottom;
  for (const s of scroller.querySelectorAll<HTMLElement>(".sticky")) {
    if (s.contains(el) || !usable(s)) continue;
    const sr = s.getBoundingClientRect();
    if (sr.height > m.height / 2) continue;
    if (sr.bottom >= m.bottom - 2 && sr.top < m.bottom) bottom = Math.min(bottom, sr.top);
    else if (sr.top <= m.top + 2 && sr.bottom > m.top) top = Math.max(top, sr.bottom);
  }
  const pad = 14;
  const by = r.bottom + pad > bottom ? r.bottom + pad - bottom : r.top - pad < top ? r.top - pad - top : 0;
  if (!by) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  scroller.scrollBy({ top: by, behavior: smooth && !reduce ? "smooth" : "auto" });
}

/** Focus without the browser's own jump, then scroll the panel the drawn way. */
export function focusOn(el: HTMLElement, scroller: HTMLElement | null, smooth = true): void {
  el.focus({ preventScroll: true });
  reveal(el, scroller, smooth);
}

/* ---- Focus never gets lost -----------------------------------------------------------------
 * A screen swap hides the old screen, a finished fix rubs out its buttons, a stopped server's row
 * folds away: each of those drops focus on the floor. The keeper picks it up again, on the
 * nearest thing still there, or the new screen's first control once it has one. It only acts
 * while focus belongs to the panel, so it never pulls focus out of a terminal or another app. */

type Spot = { screen: string; index: number };

/** The longest focus waits for a screen to stop moving before it is put down anyway. */
const SETTLE_MAX_MS = 1200;
/** Whether something on the screen is still on its way somewhere (a fold, an unfold, a row rubbed
 *  out): a running animation or transition that ends. Ones that never end (a pulse, the duck) don't count. */
function moving(el: Element | null): boolean {
  if (!el || typeof el.getAnimations !== "function") return false;
  return el.getAnimations({ subtree: true }).some((a) => a.playState === "running" && Number.isFinite(Number(a.effect?.getComputedTiming().endTime)));
}

export function useFocusKeeper(o: {
  root: RefObject<HTMLElement | null>;
  main: RefObject<HTMLElement | null>;
  /** id of what the panel shows now: a session id, or "settings", "keys", "ready" */
  screen: string;
  /** how many screens deep: a new screen asked for is deeper (or as deep, once the stack is full) */
  depth: number;
  /** the screen is still being written: its buttons aren't ready to take focus */
  streaming: boolean;
}): { park: () => void; restore: (el: Element | null) => void } {
  const { root, main, screen } = o;
  const memory = useRef(new Map<string, HTMLElement>());
  const lastSpot = useRef<Spot | null>(null);
  const lastEl = useRef<HTMLElement | null>(null);
  /** focus is the panel's: it is in the panel, or was until its element went away */
  const owned = useRef(false);
  /** a screen waiting for its first control to take focus */
  const waiting = useRef<string | null>(null);
  const streaming = useRef(o.streaming);
  streaming.current = o.streaming;
  const shown = useRef(screen);
  shown.current = screen;
  const prev = useRef<{ screen: string; depth: number } | null>(null);
  const timer = useRef(0);

  const current = () => root.current?.querySelector<HTMLElement>("[data-current]") ?? null;
  const parked = () => {
    const a = document.activeElement;
    return !a || a === document.body || a === main.current || !a.isConnected || !!(a as HTMLButtonElement).disabled || !!a.closest("[inert]");
  };
  const park = () => {
    const m = main.current;
    owned.current = true;
    if (m && document.activeElement !== m) m.focus({ preventScroll: true });
  };

  /** Once the screen has been quiet for a beat (buttons enable and selections seed just after the
   *  data lands), focus its first control, unless something else took focus in the meantime. */
  const settle = () => {
    window.clearTimeout(timer.current);
    if (!waiting.current) return;
    timer.current = window.setTimeout(() => {
      if (waiting.current !== shown.current || streaming.current || !owned.current || !parked()) return;
      const c = firstControl(current());
      if (!c) return;
      waiting.current = null;
      focusOn(c, main.current, false);
    }, 140);
  };
  const wait = () => {
    park();
    waiting.current = shown.current;
    settle();
  };
  /** Back to an element that had focus (closing the ask field or the keys sheet), or the screen's first control. */
  const restore = (el: Element | null) => {
    if (usable(el) && current()?.contains(el)) return focusOn(el, main.current, false);
    const c = firstControl(current());
    if (c) return focusOn(c, main.current, false);
    wait();
  };

  // A different screen. One that was just asked for takes focus while the keys are the panel's;
  // asked from outside it (`wat` in a terminal, the demo's terminal), the keys stay where they are,
  // as the real window leaves them in the terminal. Going back returns to where focus was on that screen.
  useEffect(() => {
    const before = prev.current;
    prev.current = { screen, depth: o.depth };
    if (screen === "settings") return; // settings puts focus on its own first choice
    // In a frame on another page (the landing page's), the keys are that page's until someone is in the frame.
    if (window.parent !== window && !document.hasFocus()) return;
    const a = document.activeElement;
    const ours = owned.current || !a || a === document.body || !!root.current?.contains(a);
    const revision = !!before && screen === `${before.screen}r`;
    const fresh = !before || (!revision && o.depth >= before.depth && before.screen !== "settings" && before.screen !== "keys" && before.screen !== "undo");
    if (!ours) return;
    const remembered = memory.current.get(screen);
    if (!fresh && usable(remembered)) {
      owned.current = true;
      waiting.current = null;
      return focusOn(remembered, main.current, false);
    }
    if (!fresh && current()?.contains(document.activeElement) && !parked()) return;
    wait();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  useEffect(() => {
    if (!o.streaming) settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.streaming]);

  useEffect(() => {
    const r = root.current;
    if (!r) return;
    const onIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (!(el instanceof HTMLElement) || !r.contains(el)) return void (owned.current = false);
      owned.current = true;
      if (el === main.current) return;
      lastEl.current = el;
      // Something focused on purpose (by the user, or a screen): nothing is waiting any more.
      waiting.current = null;
      const id = el.closest("[data-screen]")?.getAttribute("data-screen");
      if (!id) return;
      memory.current.set(id, el);
      const stop = stopOf(el);
      lastSpot.current = { screen: id, index: stop ? stops(current()).indexOf(stop) : -1 };
    };
    // Focus dropped on the floor (its element was removed, disabled or made inert): pick it up,
    // on the stop that took the old one's place, else the screen's first control.
    let raf = 0;
    let later = 0;
    // Picked up once the screen has stopped moving (rows folding away, a fix's lines unfolding):
    // focus put on a control while the layout shifts is drawn where the control is about to leave.
    // Meanwhile it waits on <main>, so the keys still reach the panel.
    const pickUp = (since: number) => {
      window.clearTimeout(later);
      if (!owned.current || !parked()) return;
      const screenEl = current();
      if (moving(screenEl) && performance.now() - since < SETTLE_MAX_MS) {
        park();
        later = window.setTimeout(() => pickUp(since), 60);
        return;
      }
      const spot = lastSpot.current;
      if (spot && spot.screen === shown.current) {
        const list = stops(screenEl);
        const near = spot.index >= 0 && list.length ? targetOf(list[Math.min(spot.index, list.length - 1)]!) : null;
        const c = near ?? firstControl(screenEl);
        if (c) return focusOn(c, main.current, false);
      }
      wait();
    };
    const check = () => {
      raf = 0;
      if (!owned.current || !parked() || document.activeElement === main.current) return;
      // Still there and usable: the user clicked somewhere blank, which is theirs to do.
      if (usable(lastEl.current) && lastEl.current !== document.activeElement && !lastEl.current.closest("[inert]")) return;
      pickUp(performance.now());
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(check);
      if (waiting.current) settle();
    };
    const mo = new MutationObserver(schedule);
    mo.observe(r, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "inert", "hidden", "aria-hidden", "aria-disabled", "class"] });
    // Pressing anywhere outside the panel hands focus over (the demo's terminal, another app's window).
    const onDown = (e: PointerEvent) => {
      if (!r.contains(e.target as Node)) owned.current = false;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("focusin", onIn);
    // Losing focus to nowhere (blur with no new target) is what a removed or inert element does.
    r.addEventListener("focusout", schedule);
    return () => {
      mo.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(later);
      window.clearTimeout(timer.current);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("focusin", onIn);
      r.removeEventListener("focusout", schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { park, restore };
}
