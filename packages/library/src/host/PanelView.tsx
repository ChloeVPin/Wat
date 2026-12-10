import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { ChevronLeftIcon } from "lucide-react";
import { cn } from "cn";
import { watLibrary } from "../library";
import { Button } from "../ui/button";
import { draw, InkBox, Sketch } from "../ink/ink";
import { Duck, Eraser, Mascot, type MascotState } from "../ink/art";
import type { Session } from "./sessions";
import { isMutation } from "@wat/tools/specs";
import { Lede, Page, Title, watchTools, type Mood } from "../components/shared";
import { ScreenSkeleton } from "../components/Screen";
import { Settings, type SettingsBridge } from "./Settings";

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

function Trigger({ session }: { session: Session | null }) {
  const last = session?.context?.last;
  const failed = !session?.question && !!last?.cmd && !!last.exit;
  const text = session?.question ?? (failed ? last!.cmd : "");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs" title={(failed ? last!.cmd : text ? `wat ${text}` : undefined) ?? undefined}>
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
      {session.resent && (
        <>
          <p className="mt-3 mb-2 text-xs text-muted-foreground">Its first screen failed wat's checks, so wat sent this back with the same context, and the model redrew it:</p>
          <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all" data-wat-resent="">{session.resent}</pre>
        </>
      )}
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

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const TIPS = [
  "Esc tucks me away.",
  `${MOD}[ goes back a screen.`,
  `${MOD}Z undoes the last thing I did.`,
  "Enter presses the yellow button.",
  "Point at a button and its shell command shows at the bottom.",
  "I never send what's inside your files. Peek at What wat sent.",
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

/** A speech bubble drawn under the duck. */
function Bubble({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute top-11 left-3 z-30 max-w-64 animate-[wat-row-open_220ms_both]" role="status" aria-live="polite">
      <svg viewBox="0 0 20 12" className="ml-3 -mb-px block h-3 w-5" aria-hidden="true">
        <path d="M2 12 Q6 4 4 0 Q10 6 16 12" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      <InkBox fill="none" radius={14} weight={1.5} key={text} className="bg-(--paper) px-3 py-2 text-[15px] leading-snug">
        {text}
      </InkBox>
    </div>
  );
}

type Swap = { from: Session; dir: 1 | -1; scroll: number; height: number };

const HOTKEY = MOD === "⌘" ? "⌥Space" : "Alt+Space";

/**
 * What the panel shows before anything has been asked: three ways in, and nothing else. Until a
 * model is chosen, picking one comes first.
 */
export function Ready({ onPickModel }: { onPickModel?: () => void } = {}) {
  const rows: [string, string][] = [
    ["wat", "after something breaks"],
    ["wat what's eating my disk", "or just ask"],
    [HOTKEY, "or press, anywhere"],
  ];
  return (
    <Page className="pt-4">
      {onPickModel ? (
        <>
          <Title>One thing first.</Title>
          <Lede className="-mt-2">wat needs a model to draw with: an agent you're signed into, or your own key.</Lede>
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="flex min-h-12 items-center justify-between gap-3 px-5 text-left text-[17px] font-semibold" onClick={onPickModel} data-wat-primary="">
            Pick a model
            <span className="text-sm font-normal opacity-60" aria-hidden="true">↵</span>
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
    </Page>
  );
}

const NO_KEY = /no api key/i;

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

/** Crumbs the eraser leaves behind, along the line it rubs. */
function Crumbs({ swap }: { swap: Swap }) {
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => {
        const at = (i + 0.5) / 9;
        const y = swap.dir === 1 ? at * swap.height : (1 - at) * swap.height;
        const x = 18 + ((i * 37 + swap.from.id.length * 11) % 64);
        return <span key={i} className="wat-crumb" style={{ top: y, left: `${x}%`, animationDelay: `${Math.round(at * 470)}ms`, transform: `rotate(${(i * 47) % 90}deg)` }} />;
      })}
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
  if (session !== shown) {
    if (session && shown && session.id !== shown.id && !reducedMotion()) {
      const m = mainRef.current;
      setSwap({ from: shown, dir: p.depth < lastDepth.current ? -1 : 1, scroll: m?.scrollTop ?? 0, height: Math.max(240, m?.clientHeight ?? 600) });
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
    const t = setTimeout(() => setSwap(null), 580);
    return () => clearTimeout(t);
  }, [swap]);
  // In settings the duck is about the settings: a failed screen underneath doesn't worry it.
  const duck = useDuck(settingsOpen ? null : session, command);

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
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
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
        if (settingsOpen) closeSettings();
        else p.onBack();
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
        const primary = root.current?.querySelector<HTMLButtonElement>("[data-current] [data-wat-primary]:not(:disabled)");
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
        <Page role="alert" className="pt-4">
          <header className="flex items-end justify-between gap-3">
            <Title>{who ? `${who} needs a key.` : "wat needs a model."}</Title>
            <svg viewBox="-40 -58 90 62" className="h-14 w-20 shrink-0" aria-hidden="true">
              <Duck mood="wat" seed={31} />
            </svg>
          </header>
          <Lede className="-mt-2">{who ? "Add one in settings and this screen gets drawn." : "An agent you're signed into, or your own API key."}</Lede>
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="flex min-h-12 items-center justify-between gap-3 px-5 text-left text-[17px] font-semibold" onClick={openSettings} data-wat-primary="">
            {who ? "Add a key" : "Pick a model"}
            <span className="text-sm font-normal opacity-60" aria-hidden="true">↵</span>
          </InkBox>
        </Page>
      );
    }
    if (s.error && !s.lang && NO_KEY.test(s.error))
      return (
        <Page role="alert" className="pt-4">
          <Title>wat needs a model key.</Title>
          <Lede>Put one in ~/.wat/config.json, then try again.</Lede>
          <InkBox dashed radius={10} weight={1.3} className="px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre">
            {`{\n  "apiKey": "your key",\n  "model": "model name"\n}`}
          </InkBox>
          <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="min-h-12 self-start px-5 text-[17px] font-semibold" onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="">
            Try again
          </InkBox>
        </Page>
      );
    if (s.error && !s.lang)
      return (
        <Page role="alert" className="pt-6">
          <Title>That screen didn't come out.</Title>
          <Lede>{s.error}</Lede>
          <div className="flex items-center gap-4">
            <InkBox as="button" type="button" fill="hatch" weight={2} radius={12} className="min-h-12 self-start px-5 text-[17px] font-semibold" onClick={() => p.onAsk(s.question ?? "")} data-wat-primary="">
              Try again
            </InkBox>
            {p.settings && (
              <button type="button" className="text-[15px] underline decoration-current/40 underline-offset-4" onClick={openSettings}>
                Change the model
              </button>
            )}
          </div>
        </Page>
      );
    if (s.streaming && !s.lang) return <ScreenSkeleton />;
    return (
      <div className="wat-screen">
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
          <button type="button" className="underline decoration-current/50 underline-offset-4" onClick={() => p.onAsk(s.question ?? "")}>
            Try again
          </button>
        </p>
      )}
      <div className={s.fixing ? "pointer-events-none opacity-40 transition-opacity duration-300" : undefined}>
      <Renderer
        key={s.id}
        library={watLibrary}
        response={s.lang || null}
        isStreaming={s.streaming}
        toolProvider={tools}
        initialState={s.state}
        onStateUpdate={(state) => p.onState?.(s.id, state)}
        // react-lang shows a stock spinner unless given something (null falls through to it).
        // Screens draw their own loading states, so: nothing.
        queryLoader={<></>}
        onError={(errors) => s.id === session?.id && setDataError(errors.length > 0)}
        onAction={(event) => {
          if (event.type === "continue_conversation" && event.humanFriendlyMessage) p.onAsk(event.humanFriendlyMessage);
          else if (event.type === "open_url") void p.toolProvider.open_url?.({ url: String(event.params.url ?? "") }).catch(() => setToast("wat only opens localhost links."));
        }}
      />
      </div>
      </div>
    );
  }

  return (
    <div className="wat-root wat-panel flex h-full flex-col overflow-hidden text-sm" data-theme={p.theme ?? system} ref={root}>
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <filter id="wat-wobble">
          <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" />
        </filter>
      </svg>
      <header className="relative flex h-11 shrink-0 items-center gap-2 px-3">
        {settingsOpen ? (
          <Button type="button" variant="ghost" size="icon-xs" className="-ml-1.5" onClick={() => closeSettings()} aria-label="Back to the screen" title="Back  Esc">
            <ChevronLeftIcon />
          </Button>
        ) : (
          p.depth > 1 && (
            <Button type="button" variant="ghost" size="icon-xs" className="-ml-1.5" onClick={p.onBack} aria-label={`Back (${p.depth - 1} earlier)`} title="Back  ⌘[">
              <ChevronLeftIcon />
            </Button>
          )
        )}
        <button type="button" className="-my-1 -ml-1 shrink-0 rounded-lg" onClick={duck.poke} aria-label="wat's duck. Click for a tip." title="Quack">
          <Mascot state={duck.state} beat={duck.beat} size={44} />
        </button>
        {settingsOpen ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs">
            <span className="text-muted-foreground select-none">wat</span>
            <span>settings</span>
          </span>
        ) : (
          <Trigger session={session} />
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
            className="relative -mr-1.5 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground aria-pressed:text-foreground"
          >
            <Gear />
            {/* a red-pen dot until a model is chosen */}
            {ready === false && !settingsOpen && <span className="absolute top-1 right-0.5 size-2 rounded-full bg-pen" aria-hidden="true" />}
          </button>
        )}
        {duck.tip && <Bubble text={duck.tip} />}
      </header>

      <main className="relative flex-1 overflow-x-hidden overflow-y-auto px-4 pt-2 pb-4 [scrollbar-color:color-mix(in_srgb,var(--ink-soft)_45%,transparent)_transparent] [scrollbar-width:thin]" aria-live="off" ref={mainRef}>
        {settingsOpen && p.settings && (
          <div data-current="" className="animate-[wat-row-open_240ms_both]">
            <Settings bridge={p.settings} readOnly={p.settingsReadOnly} copy={copy} onDone={settingsDone} doneLabel={waiting ? "Try again" : "Back to it"} />
          </div>
        )}
        {/* The screen stays mounted under the settings, so it comes back exactly as it was. */}
        <div hidden={settingsOpen} inert={settingsOpen || undefined}>
        {!session ? (
          <div data-current={!settingsOpen || undefined}>{p.idle ?? <Ready onPickModel={p.settings && ready === false ? openSettings : undefined} />}</div>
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
                  hidden={!current && !leaving}
                  inert={!current || undefined}
                  aria-hidden={!current || undefined}
                  data-current={(current && !settingsOpen) || undefined}
                >
                  <div style={leaving ? { marginTop: -swap!.scroll } : undefined}>{screen(current ? session : s)}</div>
                </div>
              );
            })}
            {swap && (
              <>
                <div className="wat-eraser" aria-hidden="true">
                  <div><Eraser /></div>
                </div>
                <Crumbs swap={swap} />
              </>
            )}
          </div>
        )}
        </div>
      </main>

      {showSent && !settingsOpen && session?.context && <Sent session={session} />}
      <footer className="flex h-9 shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground">
        {settingsOpen ? null : command ? (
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
                  ? `Live${session.firstPaintMs != null ? `, first paint ${(session.firstPaintMs / 1000).toFixed(1)}s` : ""}${session.revised === "repair" ? ", redrawn after a check" : ""}`
                  : "")}
        </span>
          </>
        )}
      </footer>
    </div>
  );
}
