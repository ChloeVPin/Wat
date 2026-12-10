import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Renderer } from "@openuidev/react-lang";
import { cn } from "cn";
import { watLibrary } from "../library";
import { draw, InkBox, ReturnKey, Sketch, SOFT, Strike } from "../ink/ink";
import { Duck, Eraser, Mascot, ReadyScene, type MascotState } from "../ink/art";
import type { Session } from "./sessions";
import { isMutation } from "@wat/tools/specs";
import { ActionTools, actionInfo, Lede, mutationTools, onToolEvent, Page, ReadScope, Title, watchTools, type ActionInfo, type Mood } from "../components/shared";
import { ScreenSkeleton } from "../components/Screen";
import { Settings, type SettingsBridge } from "./Settings";
import { acts, focusOn, keyboardInUse, NAV_KEYS, reveal, setKeyboardInUse, step, stops, typing, useFocusKeeper, useKeyboardInUse, useKeyGate } from "./keys";
import { AskField, bumpLoop, KeyLayer, KeySheet } from "./KeyLayer";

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
  /** Choosing the model (Electron: window.wat). Without it there is no settings gear. */
  settings?: SettingsBridge;
  /** Settings can be looked at but not changed (the web demo): this says why. */
  settingsReadOnly?: ReactNode;
};

/** `fixed`: a fix on the screen worked, so the exit code is history, struck through in pencil. */
function Trigger({ session, fixed }: { session: Session | null; fixed: boolean }) {
  const last = session?.context?.last;
  const failed = !session?.question && !!last?.cmd && !!last.exit;
  const text = session?.question ?? (failed ? last!.cmd : "");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs" title={(failed ? last!.cmd : text ? `wat ${text}` : undefined) ?? undefined}>
      <span className="text-muted-foreground select-none">{failed ? "$" : "wat"}</span>
      <span className="truncate">{text}</span>
      {failed &&
        (fixed ? (
          <span className="shrink-0 font-sans text-[13px] font-semibold text-muted-foreground" data-wat-exit="fixed">
            <Strike color={SOFT}>exit {last!.exit}</Strike>
            <span className="sr-only">, fixed since</span>
          </span>
        ) : (
          <span className="shrink-0 font-sans text-[13px] font-semibold text-pen" data-wat-exit="">exit {last!.exit}</span>
        ))}
    </span>
  );
}

/** Tools that look or hand something over: running one fixes nothing. */
const LOOKS = new Set(["clipboard_copy", "open_url"]);

/**
 * Whether the screen on show has been fixed: a step that changed the machine worked while it was
 * the screen, and the screen itself now says so (its page turned data-tone="ok", the way FixCard
 * does once its fix worked). A copy, an opened page, or a fix that failed halfway is not that.
 */
function useFixed(id: string | null, main: React.RefObject<HTMLElement | null>): boolean {
  const [acted, setActed] = useState<ReadonlySet<string>>(() => new Set());
  const current = useRef(id);
  current.current = id;
  useEffect(
    () =>
      onToolEvent((e) => {
        const at = current.current;
        if (at && e.ok && !e.note && !LOOKS.has(e.tool)) setActed((s) => (s.has(at) ? s : new Set(s).add(at)));
      }),
    [],
  );
  const [ok, setOk] = useState(false);
  const did = !!id && acted.has(id);
  useEffect(() => {
    const m = main.current;
    if (!did || !m || !id) return setOk(false);
    const read = () => setOk(m.querySelector(`[data-screen="${CSS.escape(id)}"] [data-tone]`)?.getAttribute("data-tone") === "ok");
    read();
    const mo = new MutationObserver(read);
    mo.observe(m, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tone"] });
    return () => mo.disconnect();
  }, [did, id, main]);
  return did && ok;
}

/**
 * What the model was sent, under the screen in the same scroll: opening it pushes nothing out of
 * reach and covers nothing (the screen is still there above it). Pretty-printed, with every
 * redaction marker highlighted so it is obvious what was withheld.
 */
function Sent({ session, main }: { session: Session; main: React.RefObject<HTMLElement | null> }) {
  const json = useMemo(() => JSON.stringify(session.context, null, 2), [session.context]);
  const parts = json.split(/(\[redacted:[a-z0-9-]+\])/gi);
  const redactions = parts.filter((_, i) => i % 2 === 1).length;
  // fixed seed: the same pencil line every time it opens
  const rule = useMemo(() => [draw.line(0, 3, 400, 3.6, { seed: 71, roughness: 0.7, bowing: 0.6, strokeWidth: 1.3, stroke: "color-mix(in srgb, var(--ink) 55%, transparent)" })], []);
  const box = useRef<HTMLElement>(null);
  // Opening it brings it into view, with the end of the screen still showing above the line.
  useLayoutEffect(() => {
    const m = main.current;
    const b = box.current;
    if (!m || !b || b.offsetTop < m.scrollTop + m.clientHeight * 0.7) return;
    m.scrollTo({ top: b.offsetTop - Math.min(96, m.clientHeight * 0.2), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [main]);
  return (
    <section ref={box} className="relative mt-8 animate-[wat-drawer-in_200ms_cubic-bezier(0.2,0.7,0.2,1)_both] pt-4" id="wat-sent" role="region" aria-label="What wat sent to the model">
      {/* a pencil line across the page, not a hairline border */}
      <svg viewBox="0 0 400 6" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -top-[3px] h-1.5 w-full overflow-visible [&_path]:[vector-effect:non-scaling-stroke]" aria-hidden="true">
        <Sketch shapes={rule} />
      </svg>
      <div>
        <p className="mb-2 text-[13px] leading-snug text-muted-foreground text-pretty">
          Everything the model saw from your machine. Plus wat's own instructions, the same for everyone.{" "}
          {redactions ? `${redactions} secret-looking ${redactions === 1 ? "value was" : "values were"} taken out first. ` : ""}File contents are never sent.
        </p>
        <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-xs bg-warn/25 px-0.5 text-foreground">{p}</mark> : p))}</pre>
        {session.resent && (
          <>
            <p className="mt-3 mb-2 text-[13px] leading-snug text-muted-foreground text-pretty">Its first screen failed wat's checks, so wat sent this back with the same context, and the model redrew it:</p>
            <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" data-wat-resent="">{session.resent}</pre>
          </>
        )}
      </div>
    </section>
  );
}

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

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
// One line each: the bubble sits in the header, beside the duck.
const TIPS = [
  "Esc tucks me away.",
  `${MOD}[ goes back a screen.`,
  `${MOD}Z undoes what I just did.`,
  "Enter presses the yellow button.",
  "? shows every key.",
  "/ asks me something, right here.",
  "Point at a button to see its command.",
  "I never send what's in your files.",
  "Quack.",
];

/** The duck in the corner: what it is doing says what wat is doing. Click it for a tip. */
function useDuck(session: Session | null, command: string): { state: MascotState; beat: number; poke: () => void; tip: string } {
  const [mood, setMood] = useState<{ m: Mood | null; beat: number }>({ m: null, beat: 0 });
  const [dozing, setDozing] = useState(false);
  const [tip, setTip] = useState<{ i: number; on: boolean }>({ i: -1, on: false });
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<Mood>).detail;
      setMood((cur) => (m === "calm" ? { m: null, beat: cur.beat } : { m, beat: cur.beat + 1 }));
    };
    window.addEventListener("wat:mood", on);
    return () => window.removeEventListener("wat:mood", on);
  }, []);
  // The panel coming back into view is a hello: one hop.
  useEffect(() => {
    const on = () => document.visibilityState === "visible" && setMood((cur) => ({ m: "happy", beat: cur.beat + 1 }));
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  useEffect(() => {
    if (!mood.m) return;
    const t = setTimeout(() => setMood((cur) => ({ m: null, beat: cur.beat })), mood.m === "look" ? 4000 : 1500);
    return () => clearTimeout(t);
  }, [mood.beat, mood.m]);
  useEffect(() => {
    let t = setTimeout(() => setDozing(true), 45_000);
    const wake = () => {
      setDozing(false);
      clearTimeout(t);
      t = setTimeout(() => setDozing(true), 45_000);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, []);
  useEffect(() => {
    if (!tip.on) return;
    const t = setTimeout(() => setTip((x) => ({ ...x, on: false })), 4200);
    return () => clearTimeout(t);
  }, [tip]);

  const failed = !!session?.error;
  const state: MascotState = session?.streaming
    ? "writing"
    : mood.m === "happy" || mood.m === "worried"
      ? mood.m
      : failed
        ? "worried"
        : mood.m === "look" || command
          ? "look"
          : dozing
            ? "asleep"
            : "idle";
  return {
    state,
    beat: mood.beat,
    tip: tip.on ? TIPS[tip.i % TIPS.length] : "",
    poke: () => {
      setTip((x) => ({ i: x.i + 1, on: true }));
      setMood((cur) => ({ m: "happy", beat: cur.beat + 1 }));
    },
  };
}

/**
 * A speech bubble coming out of the duck's beak: in the header, to its right, over the trigger for
 * the few seconds it shows. The tail is drawn over the bubble's outline, so the two are one shape.
 */
function Bubble({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute top-1/2 left-full z-30 ml-2 flex -translate-y-1/2 origin-left animate-[wat-bubble-in_220ms_cubic-bezier(0.3,0.7,0.3,1.15)_both] items-center" role="status" aria-live="polite">
      <InkBox fill="none" radius={13} weight={1.5} key={text} className="bg-(--paper) px-3 py-1.5 w-max max-w-[calc(100vw-9rem)] text-[15px] leading-snug text-balance">
        {text}
      </InkBox>
      <svg viewBox="0 0 12 14" className="absolute top-1/2 -left-[9px] h-3.5 w-3 -translate-y-1/2" aria-hidden="true">
        <path d="M12 2 Q6 6 0 5.5 Q6 9 12 12" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/**
 * Whether the program so far draws anything of the screen: root's Screen([...]) and at least one of
 * the components it holds. Until then the panel can only show its loading lines (the guard holds a
 * statement back until it is whole, so a long FixCard(...) can take seconds to land after the
 * model's first word).
 */
function screenDrawn(lang: string): boolean {
  const root = /^\s*root\s*=\s*Screen\(\s*\[([^\]]*)/m.exec(lang);
  if (!root) return false;
  const kids = root[1].split(",").map((k) => k.trim()).filter(Boolean);
  // a component written inline (Screen([FixCard(...)])) is drawn as it streams
  if (kids.some((k) => !/^[$A-Za-z_][\w$]*$/.test(k))) return true;
  return kids.some((k) => new RegExp(`^\\s*${k.replace(/\$/g, "\\$")}\\s*=`, "m").test(lang));
}

/**
 * How long a screen has been on its way with nothing of it on show, in whole seconds, once that
 * is long enough to wonder whether anything is happening: a reasoning model can think for half a
 * minute before it writes a word. `writing`: the model has started (wat is waiting for the first
 * real words of the screen: a screen built from live data has none until its program is whole and
 * its Queries have run). 0 otherwise.
 */
function useWaited(session: Session | null): { secs: number; writing: boolean } {
  // Until the screen's first words are on show (sessions.ts times that); a session nothing times
  // (the gallery's) counts until its screen component is in the program.
  const shown = session?.firstPaintMs != null || (!session?.startedAt && screenDrawn(session?.lang ?? ""));
  const waiting = !!session?.streaming && !session.error && !shown;
  const id = session?.id;
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    setSecs(0);
    if (!waiting) return;
    const since = performance.now();
    const t = setInterval(() => setSecs(Math.floor((performance.now() - since) / 1000)), 1000);
    return () => clearInterval(t);
  }, [waiting, id]);
  // A ticking count is motion: the gallery's frozen renders (html[data-still]) leave it out.
  const still = typeof document !== "undefined" && document.documentElement.hasAttribute("data-still");
  return { secs: waiting && secs >= 3 && !still ? secs : 0, writing: !!session?.lang };
}

/** A back arrow, drawn: fixed seed, so it never jitters. */
function BackArrow() {
  const shapes = useMemo(
    () => [
      draw.path("M17.5 11.2 C13 11 9 11.1 5 11", { seed: 61, roughness: 0.5, bowing: 0.6, strokeWidth: 1.8, stroke: "currentColor" }),
      draw.path("M10 5.6 L4.6 11 L10 16.4", { seed: 62, roughness: 0.45, bowing: 0.3, strokeWidth: 1.8, stroke: "currentColor" }),
    ],
    [],
  );
  return (
    <svg viewBox="0 0 22 22" width={20} height={20} className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/** Header buttons share one look: 32px to hit, soft until pointed at. */
const HEAD_BTN = "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground";

/** height: how far the eraser travels (px); ms: how long it takes. */
type Swap = { from: Session; dir: 1 | -1; scroll: number; height: number; ms: number };

const HOTKEY = MOD === "⌘" ? "⌥Space" : "Alt+Space";

/**
 * What the panel shows before anything has been asked: three ways in, the duck at its notebook,
 * and where the keys are. Until a model is chosen, picking one comes first.
 */
export function Ready({ onPickModel }: { onPickModel?: () => void } = {}) {
  // Once the keyboard is in use the footer says where the keys are; one hint is enough.
  const keys = useKeyboardInUse();
  const rows: [string, string][] = [
    ["wat", "after something breaks"],
    // No apostrophe: typed into zsh or bash as shown, "what's" would leave an open quote.
    ["wat why is my disk full", "or just ask"],
    [HOTKEY, "or press, anywhere"],
  ];
  return (
    <Page>
      {onPickModel ? (
        <>
          <Title>One thing first.</Title>
          <Lede className="-mt-2">wat needs a model to draw with: an agent you're signed into, or your own key.</Lede>
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="flex min-h-12 items-center justify-between gap-3 px-5 text-left text-[17px] font-semibold" onClick={onPickModel} data-wat-primary="" data-wat-act="">
            Pick a model
            <span className="text-sm font-normal opacity-60" aria-hidden="true"><ReturnKey /></span>
          </InkBox>
        </>
      ) : (
        <Title>Ready when you are.</Title>
      )}
      <ul className={cn("flex flex-col gap-3", onPickModel && "pt-3 opacity-60")}>
        {rows.map(([cmd, hint], i) => (
          <li key={cmd} className="flex items-center gap-3">
            <InkBox radius={8} weight={1.3} className="shrink-0 px-2.5 py-1 font-mono text-[13px]" seed={40 + i}>
              {i < 2 && <span className="text-muted-foreground select-none">$ </span>}
              {cmd}
            </InkBox>
            <span className="text-[15px] text-muted-foreground">{hint}</span>
          </li>
        ))}
      </ul>
      <ReadyScene className="mt-4" />
      <p className={cn("flex items-center gap-1.5 text-[13px] text-muted-foreground", keys && "invisible")}>
        <InkBox radius={4} weight={1.1} seed={78} stroke="var(--ink-soft)" className="px-1.5 font-mono text-[11px] leading-[18px]"><kbd>?</kbd></InkBox>
        for keys
      </p>
    </Page>
  );
}

const NO_KEY = /no api key/i;

/** For each program, what its buttons' actions run (a RunButton asks before it changes the machine from a key). */
const judged = new Map<string, (action: unknown) => ActionInfo>();
function judgeFor(lang: string): (action: unknown) => ActionInfo {
  let j = judged.get(lang);
  if (!j) {
    let tools: Map<string, string> | null = null;
    j = (action) => actionInfo(action, (tools ??= mutationTools(lang)));
    judged.set(lang, j);
    if (judged.size > 12) judged.delete(judged.keys().next().value!);
  }
  return j;
}

/** A cog, drawn. Seven teeth, fixed seed, so it never jitters. */
function Gear({ size = 20 }: { size?: number }) {
  const shapes = useMemo(() => {
    const n = 7;
    const pts: string[] = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const d = Math.PI / n;
      for (const [r, t] of [[6.6, a - d * 0.95], [9.4, a - d * 0.5], [9.4, a + d * 0.5], [6.6, a + d * 0.95]] as const)
        pts.push(`${(11 + r * Math.cos(t)).toFixed(2)} ${(11 + r * Math.sin(t)).toFixed(2)}`);
    }
    return [
      draw.path(`M${pts.join("L")}Z`, { seed: 51, roughness: 0.45, bowing: 0.4, strokeWidth: 1.6, stroke: "currentColor" }),
      draw.circle(11, 11, 6, { seed: 52, roughness: 0.3, strokeWidth: 1.5, stroke: "currentColor" }),
    ];
  }, []);
  return (
    <svg viewBox="0 0 22 22" width={size} height={size} className="overflow-visible" aria-hidden="true">
      <Sketch shapes={shapes} />
    </svg>
  );
}

/**
 * What the eraser needs when the screen changes, as the page was last laid out: how tall <main>
 * is, how far it is scrolled, and how tall each screen was when last on show (going back, the
 * eraser knows where the screen it uncovers ends). Observers keep it current after each layout,
 * so starting a swap reads nothing from the page. Slots join with ref={seen.slot}.
 */
function useSeenLayout(main: RefObject<HTMLElement | null>) {
  const [seen] = useState(() => {
    const heights = new Map<string, number>();
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            for (const e of entries) {
              const h = e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height;
              const id = (e.target as HTMLElement).dataset.screen;
              if (!id) seen.view = h;
              // a hidden screen measures 0: keep how tall it was when it was showing
              else if (h > 0) {
                heights.delete(id);
                heights.set(id, h);
                if (heights.size > 24) heights.delete(heights.keys().next().value!);
              }
            }
          });
    const seen = {
      view: 0,
      scroll: 0,
      heights,
      ro,
      slot: (el: HTMLElement | null) => {
        if (!el || !ro) return;
        ro.observe(el);
        return () => ro.unobserve(el);
      },
    };
    return seen;
  });
  useEffect(() => {
    const m = main.current;
    if (!m) return;
    seen.ro?.observe(m);
    const onScroll = () => {
      seen.scroll = m.scrollTop;
    };
    m.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      seen.ro?.unobserve(m);
      m.removeEventListener("scroll", onScroll);
    };
  }, [main, seen]);
  return seen;
}

/** Crumbs the eraser leaves behind, along the line it rubs. */
function Crumbs({ swap }: { swap: Swap }) {
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => {
        const at = (i + 0.5) / 9;
        const y = swap.dir === 1 ? at * swap.height : (1 - at) * swap.height;
        const x = 18 + ((i * 37 + swap.from.id.length * 11) % 64);
        return <span key={i} className="wat-crumb" style={{ top: y, left: `${x}%`, animationDelay: `${Math.round(at * swap.ms * 0.9)}ms`, transform: `rotate(${(i * 47) % 90}deg)` }} />;
      })}
    </>
  );
}

/**
 * A screen's body. While it streams in, the panel's skeleton stays up until the Renderer has
 * drawn something, so there is never a blank frame between the two; when that first thing is the
 * Renderer's own copy of the same skeleton (Screen.tsx), it takes over as it is: already drawn,
 * pulsing in step (styles.css, .wat-handoff), instead of being inked on a second time.
 */
function Body({ busy, dim, children }: { busy: boolean; dim: boolean; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const held = useRef<HTMLDivElement>(null);
  // Loading lines that take over from the panel's skeleton come already drawn (styles.css), and
  // stay that way once the stream ends, so they are never drawn a second time.
  const [tookOver, setTookOver] = useState(busy);
  if (busy && !tookOver) setTookOver(true);
  useLayoutEffect(() => {
    const b = body.current;
    const k = held.current;
    if (!b || !k) return;
    const since = performance.now();
    let gone = false;
    // (the skeleton's own strokes end their draw-on too: only its fade counts)
    const faded = (e: AnimationEvent) => {
      if (e.target !== k || !gone) return;
      k.hidden = true;
      k.removeEventListener("animationend", faded);
    };
    // These observers run before paint, so the hand-over lands in one frame. The
    // panel's skeleton leaves the flow where it stands (the screen takes its place) and fades out
    // over what is arriving: a screen's own loading lines need a frame to measure themselves, and
    // this way that frame is never blank.
    const sync = () => {
      // drawn: something you can see, and no loading line still waiting to measure itself
      const unmeasured = [...b.querySelectorAll(".animate-pulse > svg")].some((svg) => !svg.querySelector("path"));
      const drawn = b.offsetHeight > 0 && !unmeasured && !!(b.querySelector("path, img") || b.textContent?.trim());
      if (drawn === gone) return;
      gone = drawn;
      if (drawn) {
        b.style.setProperty("--held", `${-Math.round(performance.now() - since)}ms`);
        // The same skeleton, from the Screen: it simply takes over (two of them would double the lines).
        if (b.querySelector('[aria-label="Building the screen"]')) return void (k.hidden = true);
        Object.assign(k.style, { position: "absolute", left: "0", right: "0", top: `${k.offsetTop}px`, pointerEvents: "none", animation: "wat-fade-out 220ms ease-out forwards" });
        k.addEventListener("animationend", faded);
      } else {
        k.removeAttribute("style");
        k.hidden = false;
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(b);
    const mo = new MutationObserver(sync);
    mo.observe(b, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      k.removeEventListener("animationend", faded);
    };
  }, [busy]);
  return (
    <>
      {/* (one wrapper deeper than the Renderer's root, so styles.css's "no 70% fade" rule leaves its pulse alone) */}
      {busy && (
        <div ref={held}>
          <div>
            <ScreenSkeleton />
          </div>
        </div>
      )}
      <div ref={body} className={cn(dim && "pointer-events-none opacity-40 transition-opacity duration-300", tookOver && "wat-handoff")}>
        {children}
      </div>
    </>
  );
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
  // A new question puts "What wat sent" away (its redrawn screen, id + "r", is the same question).
  const asked = session?.id.replace(/r$/, "");
  useEffect(() => setShowSent(false), [asked]);

  // Settings sit on top of the screen, which stays mounted underneath and comes back as it was.
  // A new screen arriving (wat typed in a terminal) takes over from them.
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    requestAnimationFrame(() => {
      if (mainRef.current) mainRef.current.scrollTop = screenScroll.current;
      if (focusGear) gearRef.current?.focus({ preventScroll: true });
    });
  };
  useEffect(() => setSettingsOpen(false), [session?.id]);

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
  useEffect(() => {
    const on = () => openSettings();
    window.addEventListener("wat:settings", on);
    return () => window.removeEventListener("wat:settings", on);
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
  // In settings the duck is about the settings: a failed screen underneath doesn't worry it.
  const duck = useDuck(settingsOpen || sheetOpen ? null : session, command);
  const waited = useWaited(session);
  const fixed = useFixed(session?.id ?? null, mainRef);

  // Focus never gets lost: a new screen hands it to its first control, a finished action to the
  // nearest thing still there, and going back to where it was (keys.ts).
  const showing = sheetOpen ? "keys" : settingsOpen ? "settings" : (session?.id ?? "ready");
  const keeper = useFocusKeeper({ root, main: mainRef, screen: showing, depth: p.depth, streaming: !!session?.streaming });
  // Keys that press or ask wait until you have come to the panel on purpose (keys.ts, useKeyGate):
  // typing meant for the terminal, or a key pressed just as a screen lands, does nothing. (The keys
  // sheet coming and going is not a new screen: the same buttons are back.)
  const keysLive = useKeyGate({ root, screen: settingsOpen ? "settings" : (session?.id ?? "ready"), streaming: !!session?.streaming });
  // The drawn focus loop and the number badges show while the keyboard is in use, not the mouse.
  const keys = useKeyboardInUse();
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
    const at = kept.findIndex((k) => k.id === session.id);
    if (at >= 0) setKept(kept.map((k, i) => (i === at ? session : k)));
    else {
      const next = [...kept, session];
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

  useEffect(() => {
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
        if (sheetOpen) return closeSheet();
        const armed = [...(screenEl?.querySelectorAll<HTMLElement>('[data-phase="confirm"] [data-wat-cancel]') ?? [])];
        if (armed.length) {
          (armed.find((c) => c.closest("[data-phase]")?.contains(document.activeElement)) ?? armed[0]!).click();
          return;
        }
        if (settingsOpen) closeSettings();
        else if (showSent) setShowSent(false);
        else p.onHide?.();
        return;
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        if (settingsOpen) closeSettings();
        else openSettings();
        return;
      }
      if (mod && e.key === "[") {
        e.preventDefault();
        if (sheetOpen) closeSheet();
        else if (settingsOpen) closeSettings();
        else p.onBack();
        return;
      }
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey && !typing(e.target) && p.onUndo) {
        e.preventDefault();
        void p.onUndo().then((r) => setToast(r.message));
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
      // 1-9 press the numbered buttons (a destructive one only arms: its confirm still asks).
      if (/^[1-9]$/.test(e.key)) {
        const b = acts(screenEl)[Number(e.key) - 1];
        if (!b) return;
        e.preventDefault();
        if (e.repeat) return;
        focusOn(b, mainRef.current);
        b.click();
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
          primary.click();
          primary.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="flex min-h-12 items-center justify-between gap-3 px-5 text-left text-[17px] font-semibold" onClick={openSettings} data-wat-primary="" data-wat-act="">
            {who ? "Add a key" : "Pick a model"}
            <span className="text-sm font-normal opacity-60" aria-hidden="true"><ReturnKey /></span>
          </InkBox>
        </Page>
      );
    }
    if (s.error && !s.lang && NO_KEY.test(s.error))
      return (
        <Page role="alert">
          <Title>wat needs a model key.</Title>
          <Lede>Put one in ~/.wat/config.json, then try again.</Lede>
          <InkBox dashed radius={10} weight={1.3} className="px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre">
            {`{\n  "apiKey": "your key",\n  "model": "model name"\n}`}
          </InkBox>
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="min-h-12 self-start px-5 text-[17px] font-semibold" onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="" data-wat-act="">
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
            <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="min-h-12 self-start px-5 text-[17px] font-semibold" onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="" data-wat-act="">
              Try again
            </InkBox>
            {p.settings && (
              <button type="button" className="text-[15px] underline decoration-current/40 underline-offset-4" onClick={openSettings} data-wat-act="">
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
        <p className="mb-3 text-[15px] text-pen" role="status" data-wat-fixing="">
          Caught a mistake in this one. Redrawing it…
        </p>
      )}
      {/* The model stopped partway: say so instead of leaving a half-drawn screen unexplained. */}
      {s.error && (
        <p className="mb-3 flex items-baseline gap-2 text-[15px] text-pen" role="alert">
          This screen got cut off.
          <button type="button" className="underline decoration-current/50 underline-offset-4" onClick={() => p.onAsk(s.question ?? "")} data-wat-act="">
            Try again
          </button>
        </p>
      )}
      <Body busy={!!s.streaming} dim={!!s.fixing}>
      <ActionTools.Provider value={judgeFor(s.lang)}>
      {/* Until the first of the program arrives there is nothing to render: the skeleton above stands in. */}
      {/* Each screen counts its own reads, so it knows when its data is in (shared.tsx, useSettled). */}
      {(s.lang || !s.streaming) && <ReadScope key={s.id} tools={tools} isMutation={isMutation}>{(screenTools) => <Renderer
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
      />}</ReadScope>}
      </ActionTools.Provider>
      </Body>
      </div>
    );
  }

  return (
    <div className="wat-root wat-panel flex h-full flex-col overflow-hidden text-sm" data-theme={p.theme ?? system} data-wat-keys={keysLive ? "live" : "wait"} ref={root}>
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <filter id="wat-wobble">
          <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" />
        </filter>
      </svg>
      <header className="relative flex h-11 shrink-0 items-center gap-1.5 px-3">
        {sheetOpen ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_ease-out_both]")} onClick={closeSheet} aria-label="Back to the screen" title="Back  Esc">
            <BackArrow />
          </button>
        ) : settingsOpen ? (
          <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_ease-out_both]")} onClick={() => closeSettings()} aria-label="Back to the screen" title="Back  Esc">
            <BackArrow />
          </button>
        ) : (
          p.depth > 1 && (
            <button type="button" className={cn(HEAD_BTN, "-mr-1 -ml-2 animate-[wat-head-in_200ms_ease-out_both]")} onClick={p.onBack} aria-label={`Back (${p.depth - 1} earlier)`} title={`Back  ${MOD}[`}>
              <BackArrow />
            </button>
          )
        )}
        <span className="relative -my-1 -ml-1 flex shrink-0">
          <button type="button" className="rounded-lg" onClick={duck.poke} aria-label="wat's duck. Click for a tip." title="Quack">
            <Mascot state={duck.state} beat={duck.beat} size={44} />
          </button>
          {duck.tip && <Bubble text={duck.tip} />}
        </span>
        {settingsOpen || sheetOpen ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs">
            <span className="text-muted-foreground select-none">wat</span>
            <span>{sheetOpen ? "keys" : "settings"}</span>
          </span>
        ) : (
          <Trigger session={session} fixed={fixed} />
        )}
        {session?.streaming && <span className="sr-only" role="status">Writing the screen</span>}
        {p.settings && (
          <button
            ref={gearRef}
            type="button"
            aria-label={ready === false ? "Settings: no model chosen yet" : "Settings"}
            aria-pressed={settingsOpen}
            title={`Settings  ${MOD},`}
            onClick={() => (settingsOpen ? closeSettings() : openSettings())}
            className={cn(HEAD_BTN, "relative -mr-1.5 aria-pressed:text-foreground")}
          >
            <Gear />
            {/* a red-pen dot until a model is chosen */}
            {ready === false && !settingsOpen && <span className="absolute top-1 right-0.5 size-2 rounded-full bg-pen" aria-hidden="true" />}
          </button>
        )}
      </header>

      {/* Focus waits on <main> while a screen is being drawn (tabIndex -1: never a Tab stop). Inside
          it the keyboard's focus is the drawn loop (KeyLayer), not the browser's ring. */}
      <main
        className="relative flex-1 overflow-x-hidden overflow-y-auto px-4 pt-2 pb-4 outline-none [scrollbar-color:color-mix(in_srgb,var(--ink-soft)_45%,transparent)_transparent] [scrollbar-width:thin] [&_:focus-visible]:outline-none"
        aria-live="off"
        ref={mainRef}
        tabIndex={-1}
      >
        <KeyLayer main={mainRef} on={keys && !asking} />
        {sheetOpen && (
          <div data-current="" data-screen="keys" className="animate-[wat-row-open_240ms_both] outline-none" ref={sheetRef} tabIndex={-1} role="region" aria-label="Keyboard shortcuts">
            <KeySheet hasUndo={!!p.onUndo} />
          </div>
        )}
        {settingsOpen && p.settings && (
          <div data-current={!sheetOpen || undefined} data-screen="settings" className="animate-[wat-row-open_240ms_both]" hidden={sheetOpen} inert={sheetOpen || undefined}>
            <Settings bridge={p.settings} readOnly={p.settingsReadOnly} copy={copy} onDone={settingsDone} doneLabel={waiting ? "Try again" : "Back to it"} />
          </div>
        )}
        {/* The screen stays mounted under the settings, so it comes back exactly as it was. */}
        <div hidden={settingsOpen || sheetOpen} inert={settingsOpen || sheetOpen || undefined}>
        {!session ? (
          <div data-current={(!settingsOpen && !sheetOpen) || undefined} data-screen="ready">{p.idle ?? <Ready onPickModel={p.settings && ready === false ? openSettings : undefined} />}</div>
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
                  data-current={(current && !settingsOpen && !sheetOpen) || undefined}
                  data-screen={s.id}
                  ref={seen.slot}
                >
                  <div style={leaving ? { marginTop: -swap!.scroll } : undefined}>{screen(current ? session : s)}</div>
                </div>
              );
            })}
            {swap && (
              <>
                <div className="wat-eraser" style={{ animationDuration: `${swap.ms}ms` }} aria-hidden="true">
                  <div>
                    {/* set down at the start of the line and lifted off at the end, not popped in and out */}
                    <div style={{ animation: `wat-eraser-lift ${swap.ms}ms linear both` }}>
                      <Eraser />
                    </div>
                  </div>
                </div>
                <Crumbs swap={swap} />
              </>
            )}
          </div>
        )}
        </div>
        {showSent && !settingsOpen && !sheetOpen && session?.context && <Sent session={session} main={mainRef} />}
      </main>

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
      <footer className="flex h-9 shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground">
        {settingsOpen || sheetOpen ? null : command ? (
          <code className="truncate px-2 font-mono text-[11px] text-foreground"><span className="opacity-50">$ </span>{command}</code>
        ) : (
          <>
        {session?.context && (
          <button type="button" className="shrink-0 rounded-md px-2 py-1 text-muted-foreground decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:underline aria-expanded:text-foreground" aria-expanded={showSent} aria-controls="wat-sent" onClick={() => setShowSent((v) => !v)}>
            {showSent ? "Hide what wat sent" : "What wat sent"}
          </button>
        )}
        <span className="flex-1" />
        {/* Once the keyboard is in use, where the rest of the keys are. */}
        {keys && !toast && (
          <span className="flex items-center gap-1.5 pr-1" aria-hidden="true">
            <InkBox radius={4} weight={1.1} seed={77} stroke="var(--ink-soft)" className="px-1.5 font-mono text-[11px] leading-[18px]"><kbd>?</kbd></InkBox>
            keys
          </span>
        )}
        <span role="status" aria-live="polite" className={cn("min-w-0 pr-2 text-right leading-tight text-balance [overflow-wrap:anywhere] line-clamp-2", toast && "animate-[wat-row-open_220ms_both] text-foreground")} key={toast ? `t:${toast}` : "status"}>
          {toast ||
            (waited.secs ? (
              // ticks once a second, so it stays out of what a screen reader reads ("Writing the screen" covers it)
              <span aria-hidden="true" className="tabular-nums" data-wat-waited="">
                {waited.writing ? "Writing the screen" : "Waiting on the model"}, {waited.secs}s
              </span>
            ) : dataError
              ? "Some live data didn't load."
              : // Where the screen came from, once there is a screen to say it of.
                !session?.lang
                ? ""
                : session.revised === "fallback"
                  ? "Fallback: the model's screen failed wat's checks"
                  : session.source === "recorded"
                    ? "Recorded response"
                    : session.source === "live"
                      ? `Live${session.firstPaintMs != null ? `, first paint ${(session.firstPaintMs / 1000).toFixed(1)}s` : ""}${session.revised === "repair" ? ", redrawn after a check" : ""}`
                      : "")}
        </span>
          </>
        )}
      </footer>
      )}
    </div>
  );
}
