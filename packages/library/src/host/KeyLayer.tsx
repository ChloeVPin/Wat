// What the keyboard adds to the panel, drawn: the biro loop around what has focus, numbered
// badges on the buttons 1-9 press (both only while the keyboard is in use), the sheet of keys
// behind "?", and the one-line ask field behind "/". The logic is in keys.ts.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { FocusLoop, InkBox, KeyBadge, ReturnKey, FINE, PEN } from "../ink/ink";
import { Duck } from "../ink/art";
import { Page, Title } from "../components/shared";
import { acts, usable } from "./keys";

type Loop = { x: number; y: number; w: number; h: number; radius: number };
type Badge = { n: number; x: number; y: number };
/** `gen` counts the loop's appearances: each one is inked on afresh, while moving it just glides. */
type Layer = { loop: Loop | null; badges: Badge[]; gen: number };
const EMPTY: Layer = { loop: null, badges: [], gen: 0 };

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
const sameLoop = (a: Loop | null, b: Loop | null) =>
  a === b || (!!a && !!b && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h) && a.radius === b.radius);
const sameLayer = (a: Layer, b: Layer) =>
  sameLoop(a.loop, b.loop) && a.badges.length === b.badges.length && a.badges.every((x, i) => x.n === b.badges[i]!.n && near(x.x, b.badges[i]!.x) && near(x.y, b.badges[i]!.y));

/** Bump the loop against the end of the list: there's nothing further that way. */
export const bumpLoop = (dir: 1 | -1) => window.dispatchEvent(new CustomEvent("wat:bump", { detail: dir }));

/**
 * Lives inside the panel's scrolling <main>, so everything on it scrolls with the screen. Positions
 * are read from the page after layout, and kept up while anything moves (rows folding away, the
 * eraser swapping screens, the sticky button on the disk screen).
 */
export function KeyLayer({ main, on }: { main: RefObject<HTMLElement | null>; on: boolean }) {
  const [layer, setLayer] = useState<Layer>(EMPTY);
  const self = useRef<HTMLDivElement>(null);
  const loopRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const m = main.current;
    if (!on || !m) return void setLayer((cur) => (cur.loop || cur.badges.length ? { ...EMPTY, gen: cur.gen } : cur));
    let raf = 0;
    let until = 0;
    const measure = () => {
      raf = 0;
      const mr = m.getBoundingClientRect();
      const ox = m.scrollLeft - mr.left;
      const oy = m.scrollTop - mr.top;
      const screen = m.querySelector("[data-current]");
      const a = document.activeElement as HTMLElement | null;
      let loop: Loop | null = null;
      // Not around a whole screen or sheet that holds focus for a moment (tabIndex -1 containers).
      const container = !!a && a.tabIndex < 0 && !a.matches("input,button,select,textarea,a[href],[role=slider]");
      if (a && a !== m && !container && m.contains(a) && usable(a) && !self.current?.contains(a)) {
        // Around the row when the row has just the one control (a checkbox); around the control
        // itself when there's a choice in the row (Open or Stop), so it's clear which one Enter presses.
        const row = a.closest<HTMLElement>("[data-wat-row]");
        const one = !!row && [...row.querySelectorAll<HTMLElement>("input,button,select,textarea,a[href]")].filter(usable).length === 1;
        const t = one ? row! : a;
        const r = t.getBoundingClientRect();
        if (r.width && r.height) {
          // A row already has air above and below inside it; buttons get a little room around them.
          const [px, py] = one ? [8, 1] : r.height >= 40 ? [6, 6] : [5, 3];
          loop = { x: r.left + ox - px, y: r.top + oy - py, w: r.width + px * 2, h: r.height + py * 2, radius: one ? 12 : r.height >= 40 ? 17 : 9 };
        }
      }
      // No numbers while one screen is being rubbed out for the next: they'd float over the eraser.
      const badges = m.querySelector(".wat-swap") ? [] : acts(screen).map((el, i) => {
        const r = el.getBoundingClientRect();
        return { n: i + 1, x: r.left + ox - 10, y: r.top + oy - 10 };
      });
      setLayer((cur) => {
        const next = { loop, badges, gen: cur.gen + (loop && !cur.loop ? 1 : 0) };
        return sameLayer(cur, next) ? cur : next;
      });
      if (performance.now() < until) raf = requestAnimationFrame(measure);
    };
    // Keep measuring for a moment after anything changes: CSS animations move things without telling anyone.
    const kick = (ms = 700) => {
      until = Math.max(until, performance.now() + ms);
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    const mo = new MutationObserver((recs) => {
      if (recs.some((r) => !self.current?.contains(r.target))) kick();
    });
    mo.observe(m, { subtree: true, childList: true, attributes: true, characterData: true });
    const ro = new ResizeObserver(() => kick(200));
    ro.observe(m);
    const onScroll = () => kick(120);
    const onFocus = () => kick(400);
    m.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onFocus);
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      m.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocus);
      window.removeEventListener("resize", onScroll);
    };
  }, [on, main]);

  useEffect(() => {
    const on = (e: Event) => {
      const dir = (e as CustomEvent<number>).detail;
      loopRef.current?.animate([{ transform: "none" }, { transform: `translateY(${dir * 4}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    };
    window.addEventListener("wat:bump", on);
    return () => window.removeEventListener("wat:bump", on);
  }, []);

  const { loop, badges, gen } = layer;
  return (
    <div ref={self} className="pointer-events-none absolute top-0 left-0 z-20 size-0" aria-hidden="true" data-wat-keylayer="">
      {loop && (
        <div
          key={gen}
          className="absolute top-0 left-0 transition-[transform,width,height] duration-150 ease-out motion-reduce:transition-none"
          style={{ transform: `translate(${loop.x}px, ${loop.y}px)`, width: loop.w, height: loop.h }}
          data-wat-loop=""
        >
          <div ref={loopRef} className="size-full">
            <FocusLoop w={Math.round(loop.w)} h={Math.round(loop.h)} radius={loop.radius} animate />
          </div>
        </div>
      )}
      {badges.map((b) => (
        <div key={b.n} className="absolute top-0 left-0" style={{ transform: `translate(${b.x}px, ${b.y}px)` }} data-wat-badge={b.n}>
          <KeyBadge n={b.n} />
        </div>
      ))}
    </div>
  );
}

/* ---- The sheet of keys ("?") ---------------------------------------------------------------- */

export const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
export const ALT = MOD === "⌘" ? "⌥" : "Alt";

/** One key, drawn: a little inked keycap. */
export function Keycap({ children, seed }: { children: ReactNode; seed?: number }) {
  return (
    <InkBox radius={6} weight={FINE} seed={seed} className="inline-flex h-7 min-w-7 shrink-0 items-center justify-center px-1.5 font-mono text-label leading-none">
      <kbd className="font-mono">{children}</kbd>
    </InkBox>
  );
}

const Or = () => <span className="px-0.5 text-label text-muted-foreground">or</span>;
const To = () => <span className="text-label text-muted-foreground">–</span>;

export function KeySheet({ hasUndo, terminal }: { hasUndo: boolean; terminal?: boolean }) {
  let seed = 300;
  const k = (...keys: string[]) => keys.map((s) => <Keycap key={s} seed={seed++}>{s}</Keycap>);
  type Line = [ReactNode, string];
  const onScreen: Line[] = [
    [<>{k("1")}<To />{k("9")}</>, "press that button"],
    [<>{k("↑", "↓")}<Or />{k("j", "k")}</>, "move"],
    [k("Space"), "tick or untick"],
    [<Keycap key="enter" seed={seed++}><ReturnKey label="Enter" /></Keycap>, "the yellow button"],
    [k("h"), "how? for that button's command"],
    [k("s"), "skip a plan's step"],
    [k("t"), "type it yourself next time"],
    [k("g"), "your field guide"],
    [k("w"), "where each part came from"],
    [k("Esc"), "cancel, not now, close"],
  ];
  const anywhere: Line[] = [
    [k("/"), "ask wat, right here"],
    [k(MOD, "["), "back a screen"],
    ...(hasUndo ? [[k(MOD, "Z"), "undo wat's last change: shows what comes back, again does it"] as Line] : []),
    [k(MOD, ","), "settings"],
    [k(ALT, "Space"), "show or hide, anywhere"],
    [k("?"), "this sheet"],
  ];
  // wat's own terminal (the panel docked in its window): the window's keys. The palette, a new tab and
  // closing one take Shift off a Mac, where Ctrl+P, Ctrl+T and Ctrl+W are the shell's.
  const mac = MOD === "⌘";
  const inTerminal: Line[] = [
    [k(MOD, "."), "the fix for the failed command wat caught"],
    [mac ? k(MOD, "P") : k(MOD, "Shift", "P"), "everything wat can do"],
    [mac ? k(MOD, "T") : k(MOD, "Shift", "T"), "a new tab"],
    [mac ? k(MOD, "W") : k(MOD, "Shift", "W"), "close the tab (asks if something is running)"],
    [<>{k(MOD, "1")}<To />{k("9")}</>, "go to that tab"],
    [k("Ctrl", "Tab"), "the next tab"],
  ];
  const line = ([keys, what]: Line) => (
    <div key={what} className="contents">
      <dt className="flex items-center gap-1.5">{keys}</dt>
      <dd className="text-body leading-snug text-muted-foreground">{what}</dd>
    </div>
  );
  return (
    <Page className="pt-4" aria-labelledby="wat-keys-title">
      <header className="flex items-end justify-between gap-3">
        <Title id="wat-keys-title">Keys</Title>
        <svg viewBox="-40 -58 100 62" className="-mb-1 h-12 w-20 shrink-0" aria-hidden="true">
          <Duck mood="happy" pose="pencil" seed={33} />
        </svg>
      </header>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2.5">
        {onScreen.map(line)}
        <div className="col-span-2 h-3" aria-hidden="true" />
        {anywhere.map(line)}
        {terminal && (
          <>
            <div className="col-span-2 pt-3 text-label font-semibold tracking-wide text-muted-foreground" data-wat-terminal-keys="">In wat's terminal</div>
            {inTerminal.map(line)}
          </>
        )}
      </dl>
      {/* The rule the keys keep (keys.ts, useKeyGate; RunButton), in one line. */}
      <p className="text-body leading-snug text-muted-foreground text-pretty" data-wat-key-rule="">
        Keys wait until you've stopped typing. Anything but a copy takes two presses.
      </p>
    </Page>
  );
}

/* ---- The ask field ("/") ------------------------------------------------------------------- */

/**
 * One line at the bottom of the panel to ask wat something without going back to the terminal.
 * Enter asks and the answer is a new screen (it is not a chat: the field closes); Esc closes it.
 */
export function AskField({ onAsk, onClose }: { onAsk: (q: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="w-full animate-[wat-row-open_200ms_cubic-bezier(0.23,1,0.32,1)_both] px-2.5 pt-1.5 pb-2.5"
      role="search"
      aria-label="Ask wat"
      onSubmit={(e) => {
        e.preventDefault();
        const q = text.trim();
        if (q) onAsk(q);
      }}
    >
      <InkBox radius={11} weight={PEN} className="flex h-11 items-center gap-2.5 px-3.5 font-mono text-label" seed={808}>
        <span className="shrink-0 text-muted-foreground select-none" aria-hidden="true">wat</span>
        <input
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          onBlur={() => !text.trim() && onClose()}
          className="h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground/55 focus-visible:outline-none"
          placeholder="what's eating my disk"
          aria-label="Ask wat"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          maxLength={500}
        />
        <span className="shrink-0 font-sans text-label text-muted-foreground" aria-hidden="true"><ReturnKey /></span>
      </InkBox>
    </form>
  );
}
