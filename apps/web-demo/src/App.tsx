import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelView, useSessions } from "@wat/library/host";
import { createSim, type TermLine } from "./sim";
import { makeAsk } from "./ask";
import { SCENARIOS, type Scenario } from "./scenarios";

type Theme = "light" | "dark";
const systemTheme = (): Theme => (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const params = new URLSearchParams(location.search);

export function App() {
  const [theme, setTheme] = useState<Theme>(() => (params.get("theme") as Theme) || systemTheme());
  const [lines, setLines] = useState<TermLine[]>([]);
  const [cwd, setCwd] = useState("~/code");
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const termEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const print = useCallback((more: TermLine[]) => setLines((l) => [...l, ...more].slice(-200)), []);
  const sim = useMemo(() => createSim(print), [print]);
  const ask = useMemo(() => makeAsk(sim, { forceRecorded: params.has("recorded") }), [sim]);
  const { current, depth, start, back, saveState } = useSessions(ask);

  useEffect(() => {
    termEnd.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  const runWat = useCallback(
    (question: string | null) => {
      print([{ kind: "cmd", text: question ? `wat ${question}` : "wat" }]);
      setOpen(true);
      void start(question);
    },
    [print, start],
  );

  const play = useCallback(
    (s: Scenario) => {
      const { cwd: dir, lines: l } = s.setup(sim);
      setCwd(dir.replace(sim.HOME, "~"));
      setLines((cur) => [...cur, { kind: "dim", text: `cd ${dir.replace(sim.HOME, "~")}` }, ...l]);
      setTimeout(() => runWat(s.question), l.length ? 650 : 150);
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
    if (m) runWat(m[1]?.trim() || null);
    else print([{ kind: "cmd", text }, { kind: "dim", text: "This is a demo machine: only `wat` runs here. Try: wat what's eating my disk" }]);
  };

  return (
    <div className="demo" data-theme={theme}>
      <div className="demo-banner" role="note">
        <span>
          <strong>Demo machine.</strong> Nothing here touches your computer. <a href="https://github.com/" data-repo-link>Install wat</a> for the real thing.
        </span>
        <button type="button" className="demo-theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>
          {theme === "dark" ? "Light" : "Dark"}
        </button>
      </div>

      <div className="demo-stage">
        <section className="demo-term" aria-label="Terminal on the demo machine" onClick={() => inputRef.current?.focus()}>
          <div className="demo-term-bar" aria-hidden="true">
            <i /><i /><i />
            <span>{cwd} · zsh</span>
          </div>
          <div className="demo-term-body">
            {lines.length === 0 && (
              <div className="demo-hello">
                <p className="demo-hello-title">The terminal was the first chat window.</p>
                <p>Every error is a wall of text. Type <b>wat</b> and get the one screen that fixes it, with real buttons. Pick a bad moment below, or type your own.</p>
              </div>
            )}
            {lines.map((l, i) => (
              <div key={i} className={`demo-line is-${l.kind}`}>
                {l.kind === "cmd" && <span className="demo-ps1" aria-hidden="true">❯ </span>}
                {l.text || "\u00a0"}
              </div>
            ))}
            <form className="demo-prompt" onSubmit={submit}>
              <label htmlFor="demo-input" className="demo-ps1">❯</label>
              <input id="demo-input" ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder="wat what's running" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label="Type a wat command" />
            </form>
            <div ref={termEnd} />
          </div>
          <div className="demo-chips" role="group" aria-label="Bad moments to try">
            {SCENARIOS.map((s) => (
              <button key={s.id} type="button" onClick={(e) => { e.stopPropagation(); play(s); }}>
                {s.chip}
              </button>
            ))}
          </div>
        </section>

        <aside className={`demo-panel ${open ? "is-open" : ""}`} aria-label="wat panel" aria-hidden={!open}>
          {open && (
            <PanelView
              session={current}
              depth={depth}
              toolProvider={sim.tools}
              theme={theme}
              onAsk={(q) => runWat(q || null)}
              onBack={back}
              onHide={() => setOpen(false)}
              onState={saveState}
              onUndo={async () => ({ ok: true, message: "On your machine ⌘Z reverses the last action. The demo machine resets on reload." })}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
