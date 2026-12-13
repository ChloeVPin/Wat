import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Duck, InkBox } from "@wat/library";
import { cachedTools, currentChain, PanelView, ReadCache, useSessions, type AskFn, type DetectedAgent, type SettingsBridge } from "@wat/library/host";
import { browserShare } from "./hostScreens";
import { PRESETS } from "@wat/library/model";
import { createSim, type TermLine } from "./sim";
import { makeAsk } from "./ask";
import { SCENARIOS, type Scenario } from "./scenarios";

type Theme = "light" | "dark";
const systemTheme = (): Theme => (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const params = new URLSearchParams(location.search);
/** How long the panel takes to tuck away: --tuck in demo.css. It stays mounted until it's gone. */
const CLOSE_MS = 300;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const HOTKEY = MAC ? "⌥Space" : "Alt+Space";
const DAY_DUCK = { "--ink": "#262a33", "--hl": "#ffcf33", "--beak": "#f08a24" } as React.CSSProperties;

/** A few agents as the demo machine would find them: what the real settings show, nothing more. */
const DEMO_AGENTS: DetectedAgent[] = [
  { id: "claude", name: "Claude Code", installed: true, path: null, login: "signed-in", signIn: "Run `claude auth login` in a terminal, then try again.", install: "npm i -g @agentclientprotocol/claude-agent-acp" },
  { id: "codex", name: "Codex", installed: true, path: null, login: "unknown", signIn: "Run `codex login` in a terminal, then try again.", install: "npm i -g @agentclientprotocol/codex-acp" },
  { id: "gemini", name: "Gemini CLI", installed: false, path: null, login: "unknown", signIn: "Run `gemini` in a terminal and sign in, then try again.", install: "npm i -g @google/gemini-cli" },
  { id: "opencode", name: "OpenCode", installed: false, path: null, login: "unknown", signIn: "Run `opencode auth login` in a terminal, then try again.", install: "npm i -g opencode-ai" },
  { id: "goose", name: "goose", installed: false, path: null, login: "unknown", signIn: "Run `goose configure` in a terminal, then try again.", install: "brew install block-goose-cli" },
  { id: "qwen", name: "Qwen Code", installed: false, path: null, login: "unknown", signIn: "Run `qwen` in a terminal and sign in, then try again.", install: "npm i -g @qwen-code/qwen-code" },
];
const DEMO_ONLY = "The demo machine can't change who draws its screens.";
// The public repo. Every "Install wat" link reads it.
const REPO_URL = "https://github.com/ChloeVPin/Wat";

/** Settings on the demo machine: everything can be looked at, nothing can be saved. */
function demoSettings(model: () => string | null, recorded: () => boolean): SettingsBridge {
  const state = () => ({
    provider: null,
    active: { kind: "api" as const, preset: null, label: recorded() ? "Recorded screens" : "The demo's hosted model", baseUrl: "", api: "chat" as const, model: recorded() ? "" : (model() ?? "") },
    source: "none" as const, ready: true, problem: null, keySet: false, keySource: null, keyStorage: "keychain" as const,
  });
  return {
    getProviderState: async () => state(),
    listPresets: async () => PRESETS.map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, api: p.api, needsKey: p.needsKey, editableUrl: p.editableUrl, keyUrl: p.keyUrl ?? null, keyEnv: [...p.keyEnv], keySet: false, keySource: null })),
    listModels: async (t) => (t && "agent" in t ? { ok: true, models: [] } : { ok: false, message: "The demo machine has no keys, so it can't list models." }),
    setProvider: async () => ({ ok: false, message: DEMO_ONLY }),
    setKey: async () => ({ ok: false, message: DEMO_ONLY }),
    testProvider: async () => ({ ok: false, ms: 0, message: DEMO_ONLY }),
    detectAgents: async () => DEMO_AGENTS,
  };
}

/**
 * &slow=<ms> (the demo machine's reads take that much longer, sim.ts): the model does too, before
 * its first word, the way a reasoning model thinks. The context still comes at once, so the panel's
 * first frame can be watched for that long.
 */
const THINK = Math.max(0, Number(params.get("slow")) || 0);
/** How long the hosted model may go without a word before the demo offers its recorded screen. */
const SLOW_MS = 6000;

export function App() {
  const [theme, setTheme] = useState<Theme>(() => (params.get("theme") as Theme) || systemTheme());
  const [lines, setLines] = useState<TermLine[]>([]);
  const [cwd, setCwd] = useState("~/code");
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  // Goes up when the panel is summoned with the keys (the duck, ⌥Space), so it takes focus.
  const [summoned, setSummoned] = useState(0);
  // The panel stays mounted while it slides shut, then unmounts so it draws itself in again next time.
  const [linger, setLinger] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const termEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const print = useCallback((more: TermLine[]) => setLines((l) => [...l, ...more].slice(-200)), []);
  const sim = useMemo(() => createSim(print, currentChain), [print]);
  // Recorded from the start with ?recorded, or from the moment someone tired of a slow model asks
  // for the recorded screen instead (below): from then on, every ask replays.
  const recorded = useRef(params.has("recorded"));
  // The reads a screen will most likely make start the moment it is asked, while the model thinks
  // (ask.ts); its Queries take those answers through the same cache, so its buttons wake as soon as
  // its program is whole instead of after the reads it then starts.
  const reads = useMemo(() => new ReadCache(), []);
  const tools = useMemo(() => cachedTools(sim.tools, reads), [sim, reads]);
  const ask = useMemo<AskFn>(() => {
    const live = makeAsk(sim, { reads, thinkMs: THINK });
    const replay = makeAsk(sim, { forceRecorded: true, reads, thinkMs: THINK });
    return (req, signal) => (recorded.current ? replay : live)(req, signal);
  }, [sim, reads]);
  const { current, depth, start, back, saveState } = useSessions(ask);
  // No words after a while from the hosted model: offer the recorded screen for the same ask.
  const [slow, setSlow] = useState(false);
  const waiting = !!current?.streaming && current.firstPaintMs == null && current.source !== "recorded";
  useEffect(() => {
    setSlow(false);
    if (!waiting || recorded.current) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waiting, current?.id]);
  const showRecorded = useCallback(() => {
    recorded.current = true;
    setSlow(false);
    print([{ kind: "dim", text: "Recorded screens from here on. Reload the page for the live model." }]);
    void start(current?.question ?? null);
  }, [current?.question, print, start]);
  // The hosted model's name, as the demo server reports it (recorded replays have none).
  const hosted = useRef<string | null>(null);
  if (current?.source === "live" && current.model) hosted.current = current.model;
  // Whether the screen on show is a replay: then no model drew it, and settings must not say one did.
  const replaying = useRef(false);
  replaying.current = current?.source === "recorded";
  const settings = useMemo(() => demoSettings(() => hosted.current, () => replaying.current), []);

  useEffect(() => {
    termEnd.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  // Arriving (not on a deep link), the terminal already has a bad moment in it, before the first
  // paint: `npm run dev` just failed, so `wat` on its own has something to fix.
  const landing = useRef(!params.has("play") && !params.has("ask"));
  const [hello] = useState(landing.current);
  const [asked, setAsked] = useState(false);
  useLayoutEffect(() => {
    if (!landing.current) return;
    landing.current = false;
    const { cwd: dir, lines: l } = SCENARIOS.find((x) => x.id === "port")!.setup(sim);
    setCwd(dir.replace(sim.HOME, "~"));
    setLines(l);
  }, [sim]);

  // The terminal has the keys from the start, as a real one would: typing `wat` on arrival just
  // works. Not on touch screens, where focusing would throw the keyboard up over the page.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
  }, []);

  // On a narrow screen the panel opens below the terminal and squeezes it: keep its last lines in
  // view (as printing does).
  const termBody = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = termBody.current;
    if (!t) return;
    const ro = new ResizeObserver(() => {
      t.scrollTop = t.scrollHeight;
    });
    ro.observe(t);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (open) {
      setLinger(true);
      return;
    }
    const t = setTimeout(() => setLinger(false), reducedMotion() ? 0 : CLOSE_MS + 40);
    return () => clearTimeout(t);
  }, [open]);

  const hide = useCallback(() => {
    setOpen(false);
    setSummoned(0);
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // The duck and ⌥Space are the desktop hotkey: they show the panel with the keys in it, as the
  // app's window takes focus, or put it away. ⌥Space on a panel showing without the keys (after
  // `wat` in the terminal) hands them over instead, as the app's hotkey does.
  const toggle = useCallback(
    (hotkey = false) => {
      if (open && hotkey && !document.getElementById("demo-side")?.contains(document.activeElement)) return setSummoned((n) => n + 1);
      if (open) return hide();
      setOpen(true);
      setSummoned((n) => n + 1);
      if (!current) void start(null);
    },
    [open, hide, current, start],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "Space") {
        e.preventDefault();
        toggle(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const runWat = useCallback(
    (question: string | null) => {
      setAsked(true);
      print([{ kind: "cmd", text: question ? `wat ${question}` : "wat" }]);
      setOpen(true);
      void start(question);
    },
    [print, start],
  );

  // The pause between a scenario's lines and its `wat`: one at a time, so a second chip picked
  // inside it cancels the first one's ask instead of landing after (or before) its own.
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const play = useCallback(
    (s: Scenario) => {
      clearTimeout(pending.current);
      const { cwd: dir, lines: l } = s.setup(sim);
      setActive(s.id);
      setCwd(dir.replace(sim.HOME, "~"));
      setLines((cur) => [...cur, { kind: "cmd", text: `cd ${dir.replace(sim.HOME, "~")}` }, ...l]);
      pending.current = setTimeout(() => runWat(s.question), l.length ? 650 : 150);
    },
    [sim, runWat],
  );

  // Deep links: ?play=port opens straight into a scenario (used for screenshots and sharing).
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const s = SCENARIOS.find((x) => x.id === (params.get("play") ?? ""));
    if (s) play(s);
    else if (params.has("ask")) runWat(params.get("ask"));
  }, [play, runWat]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    setInput("");
    if (!text) return;
    const m = /^wat(?:\s+(.*))?$/.exec(text);
    if (m) {
      clearTimeout(pending.current);
      setActive(null);
      runWat(m[1]?.trim() || null);
    } else {
      // A few of the commands wat's fixes run can be typed here too (Your turn); anything else isn't on this machine.
      const ran = sim.shell(text);
      if (ran) print([{ kind: "cmd", text }, ...ran.lines]);
      else print([{ kind: "cmd", text }, { kind: "dim", text: "This is a demo machine: only `wat` and a few of the commands its fixes run work here. Try: wat why is my disk full" }]);
    }
  };

  const next = theme === "dark" ? "light" : "dark";

  return (
    <div className="demo demo-shell" data-theme={theme}>
      {/* (an aside, not a header: the panel's own header is the page's banner once it is open) */}
      <aside className="demo-top" aria-label="About this demo">
        <p className="demo-note" role="note">
          <b>Demo machine.</b> Nothing here touches your computer. <a href={REPO_URL} data-repo-link>Install wat</a>
          <span className="demo-wide"> for the real thing</span>.
        </p>
        <button type="button" className="demo-theme" onClick={() => setTheme(next)} aria-label={`Switch to ${next} mode`}>
          {next} mode
        </button>
      </aside>

      <div className={`demo-stage${open ? " is-open" : ""}`}>
        {/* the page's main content until the panel opens (then the panel's <main> is) */}
        <section className="demo-term" role={open ? undefined : "main"} aria-label="Terminal on the demo machine" onClick={() => inputRef.current?.focus()}>
          <div className="demo-term-bar">
            <span className="demo-term-dots" aria-hidden="true">
              <i /><i /><i />
            </span>
            <span className="demo-term-title" aria-hidden="true">{cwd} · zsh</span>
            <button
              type="button"
              className="demo-duck"
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
              aria-label={open ? "Hide wat" : "Open wat"}
              aria-keyshortcuts="Alt+Space"
              aria-controls="demo-side"
            >
              {/* always the daytime duck: yellow with a pencil-dark eye, whatever the page theme */}
              <svg viewBox="-38 -54 84 58" style={DAY_DUCK} aria-hidden="true">
                <Duck seed={11} mood={open ? "happy" : "plain"} />
              </svg>
              <span className="demo-tip" aria-hidden="true">
                {open ? "Hide wat" : "Open wat"} <kbd>{HOTKEY}</kbd>
              </span>
            </button>
          </div>
          <div ref={termBody} className="demo-term-body">
            {hello && (
              <div className="demo-hello">
                <h1 className="demo-hello-title">The terminal was the first chat window.</h1>
                <p>When something breaks, type <b>wat</b>. Something just did:</p>
              </div>
            )}
            {lines.map((l, i) => (
              <div key={i} className={`demo-line is-${l.kind}`}>
                {l.kind === "cmd" && <span className="demo-ps1" aria-hidden="true">% </span>}
                {l.text || " "}
              </div>
            ))}
            <form className="demo-prompt" onSubmit={submit}>
              <label htmlFor="demo-input" className="demo-ps1">%</label>
              <input id="demo-input" ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder={hello && !asked ? "wat" : "wat why is my disk full"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label="Type a wat command" />
              {/* where the keys go: a highlighter ring drawn round the prompt while it has them */}
              <InkBox as="span" aria-hidden="true" animate={false} radius={7} weight={1.4} stroke="rgba(255, 207, 51, 0.7)" className="demo-prompt-ring" />
            </form>
            <div ref={termEnd} />
          </div>
        </section>

        {/* Not a landmark: once open, the panel's own <header> and <main> are the page's banner and
            main content. */}
        <div id="demo-side" className="demo-side" aria-hidden={!open} inert={!open}>
          {(open || linger) && (
            <div className="demo-side-sheet">
              <PanelView
                session={current}
                depth={depth}
                toolProvider={tools}
                theme={theme}
                onAsk={(q) => runWat(q || null)}
                onBack={back}
                onHide={hide}
                onState={saveState}
                onUndo={sim.undo}
                practice={sim.practice}
                share={browserShare}
                summoned={summoned}
                notice={
                  slow ? (
                    <button type="button" className="demo-slow" onClick={showRecorded}>
                      Slow model right now: see the recorded screen
                    </button>
                  ) : null
                }
                settings={settings}
                settingsReadOnly={
                  replaying.current ? (
                    <>This demo replays recorded screens: no model is drawing them right now. Below are the choices you get in the app; nothing here is saved.</>
                  ) : (
                    <>
                      The demo draws with {hosted.current ? <b className="font-mono text-[13px]">{hosted.current}</b> : "its own hosted model"}. Below are the choices you get in the app; nothing here is saved.
                    </>
                  )
                }
              />
              <InkBox aria-hidden="true" radius={13} weight={1.7} className="demo-side-ink" style={{ position: "absolute", inset: 3, pointerEvents: "none" }} />
            </div>
          )}
        </div>
      </div>

      <nav className="demo-chips" aria-label="Bad moments to try">
        <span className="demo-chips-label">try a bad moment</span>
        {SCENARIOS.filter((s) => !s.hidden).map((s) => (
          // The picked chip is scribbled in with highlighter, like the panel's own yellow buttons, in
          // both themes (dark mode lifts the letters off the scribble), so switching theme doesn't
          // ink it again.
          <InkBox
            key={s.id}
            as="button"
            type="button"
            radius={9}
            weight={1.3}
            fill={active === s.id ? "hatch" : "none"}
            className="demo-chip"
            aria-pressed={active === s.id}
            onClick={(e: React.MouseEvent<HTMLElement>) => {
              // on a phone the chips scroll sideways: keep the one you picked in view
              e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
              play(s);
            }}
          >
            {s.chip}
          </InkBox>
        ))}
      </nav>
    </div>
  );
}
