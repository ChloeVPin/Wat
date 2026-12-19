import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Duck, InkBox } from "@wat/library";
import { useAway, agentsProgram, asksAgents, asksRunsHere, asksToRunThis, asksWhatChanged, asksWhatIf, cachedTools, currentChain, localProgram, PanelView, ReadCache, runsProgram, RunThisScreen, whatChangedProgram, ShareCardScreen, useRunThis, useSessions, useShare, whatIfProgram, type AskFn, type GuardBridge, type GuardChoice, type GuardOver, type GuardView, type RunThisBridge, type RunThisEvent, type TopScreen, useWindowKey } from "@wat/library/host";
import { browserShare, guardExample } from "./hostScreens";
import { createSim, type TermLine } from "./sim";
import { makeAsk } from "./ask";
import { SCENARIOS, type Scenario } from "./scenarios";
import { AGENT_AFTER, AGENT_LINES, AGENT_TABS, CHANGED_LINES, CLONE_LINES, CODEX_AFTER, CODEX_LINES, CRASH_CMD, CRASH_LINES, CRASH_OUT, DIVERGED_LINES, DIVERGED_OUT, DOCS_LINES, FEATURES, FEATURES_0_1_3, FEATURES_0_1_4, FEATURES_0_1_5, FEATURES_0_1_6, FEATURES_0_1_7, FEATURES_0_1_8, LANDING_LINES, LINK_LINES, REOPEN_LINES, RESTART_DOWN, RESTART_UP, runThisPlan, SHARE_CARD, stepOutput, TAP_LINES, TAP_SAYS, type Feature } from "./features";
import { SHOW_0_1_3, SHOW_0_1_4, SHOW_0_1_5, SHOW_0_1_6, SHOW_0_1_7, SHOW_0_1_8 } from "./landing/release";
import { askAbout, pressOn, SELECT_CMD, SELECT_ERROR, SELECT_LATER, SELECT_UP, selectLines } from "./select-sim";
import { usePeekScene } from "./peek";
import { HANDOFF_AGENT, HANDOFF_BUILD, HANDOFF_CMD, HANDOFF_OUT, HANDOFF_WEB, handoffHost } from "./handoff-sim";
import { Lines, Services, squeak, TabStrip, useFixedDuck, type Line, type Svc, type SvcAction, type TermLink } from "./term";
import { STRANGER } from "./runs-sim";
import { AWAY_WEB_LINES, awayEvents, awayTop, useDemoAway } from "./away-sim";
import { cloneSays, runsLoud } from "@wat/tools/autoruns";
import { agentSays } from "@wat/tools/changes";
import { remember, type PaletteRun } from "@wat/tools/palette";
import { Palette } from "./palette";
import { Shelf } from "./chips";
import { demoSettings, paintTerminal } from "./demo-settings";
import { closedTab, dropped, pasted, reopenedLines, type ClosedTab } from "./term-more";
import { reducedMotion, scrollWithin, systemTheme, type Theme } from "./page";

const params = new URLSearchParams(location.search);
/** How long the panel takes to tuck away: --tuck in demo.css. It stays mounted until it's gone. */
const CLOSE_MS = 300;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const HOTKEY = MAC ? "⌥Space" : "Alt+Space";
/** The key that opens the fix wat drew for the last failure it caught, as in the app. */
const FIX_KEY = MAC ? "⌘." : "Ctrl+.";
const UNDO_KEY = MAC ? "⌘Z" : "Ctrl+Z";
const KEYS = { "{fix}": FIX_KEY, "{undo}": UNDO_KEY, "{palette}": MAC ? "⌘P" : "Ctrl+Shift+P", "{split}": MAC ? "⌘D" : "Ctrl+Shift+O" };
/** The palette's key, as the app's (keys.ts): Cmd+P on a Mac, Ctrl+Shift+P elsewhere, where Ctrl+P is the shell's. */
const paletteKey = (e: KeyboardEvent) => e.key.toLowerCase() === "p" && !e.altKey && (MAC ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey && !e.metaKey);
const DAY_DUCK = { "--ink": "#262a33", "--hl": "#ffcf33", "--beak": "#f08a24" } as React.CSSProperties;

// The public repo. Every "Install wat" link reads it.
const REPO_URL = "https://github.com/ChloeVPin/Wat";

/**
 * &slow=<ms> (the demo machine's reads take that much longer, sim.ts): the model does too, before
 * its first word, the way a reasoning model thinks. The context still comes at once, so the panel's
 * first frame can be watched for that long.
 */
const THINK = Math.max(0, Number(params.get("slow")) || 0);
/** How long the hosted model may go without a word before the demo offers its recorded screen. */
const SLOW_MS = 6000;

/** One tab of the demo terminal: its own lines and folder. `busy`: the command still running in it (no prompt until it ends). */
type Tab = { id: string; cwd: string; lines: Line[]; busy: string | null; failed: boolean; tap?: string | null; side?: Pane };
/** A split tab's first half (the demo splits a tab once): what it showed, dimmed, beside or above the new shell. */
type Pane = { lines: Line[]; busy: string | null; dir: "right" | "down" };
const MAIN = "t1";
const MAX_TABS = 6;
const tabName = (cwd: string) => cwd.split("/").filter(Boolean).pop() ?? "~";
const DEFAULT_HINT = "Pick something below and see what wat does, or type in the terminal.";
/** The chips' features: the newest release's first once it is out (or with ?next). */
const ALL_FEATURES = [...(SHOW_0_1_8 ? FEATURES_0_1_8 : []), ...(SHOW_0_1_7 ? FEATURES_0_1_7 : []), ...(SHOW_0_1_6 ? FEATURES_0_1_6 : []), ...(SHOW_0_1_5 ? FEATURES_0_1_5 : []), ...(SHOW_0_1_4 ? FEATURES_0_1_4 : []), ...(SHOW_0_1_3 ? FEATURES_0_1_3 : []), ...FEATURES];
/** The newest release's features (with ?next, 0.1.8's before it is out): their chips are tagged "new". */
const NEWEST = SHOW_0_1_8 && FEATURES_0_1_8.length ? FEATURES_0_1_8 : SHOW_0_1_7 ? FEATURES_0_1_7 : SHOW_0_1_6 ? FEATURES_0_1_6 : SHOW_0_1_5 ? FEATURES_0_1_5 : SHOW_0_1_4 ? FEATURES_0_1_4 : FEATURES_0_1_3;
/** The agents' own tabs (0.1.4's chips): never a shell to play a scenario in. */
const AGENT_TAB_IDS = AGENT_TABS.map((a) => a.id);
/** Servers the demo page starts itself (a fresh clone's, a restarted api) get pids from here. */
let nextPid = 81200;

export function App() {
  const [theme, setTheme] = useState<Theme>(() => (params.get("theme") as Theme) || systemTheme());
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  // Goes up when the panel is summoned with the keys (the duck, ⌥Space), so it takes focus.
  const [summoned, setSummoned] = useState(0);
  // The panel stays mounted while it slides shut, then unmounts so it draws itself in again next time.
  const [linger, setLinger] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [hint, setHint] = useState(DEFAULT_HINT);
  // The palette (palette.tsx): open or not, the questions asked lately (newest first), and a count
  // that goes up when one of its lines opens Settings.
  const [palette, setPalette] = useState(false);
  const [dropping, setDropping] = useState(false);
  // Goes up when the keys go to the prompt once it is drawn (a new tab, a new half, a path typed there).
  const [promptAt, setPromptAt] = useState(0);
  const [askedLately, setAskedLately] = useState<string[]>([]);
  const [settingsAt, setSettingsAt] = useState(0);
  const [welcomeAt, setWelcomeAt] = useState(0);
  const termEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The tabs live in a ref (what prints next depends on what was printed a moment ago, within one
  // click), and the page is drawn again whenever they change.
  const store = useRef<Tab[]>([
    { id: MAIN, cwd: "~/code", lines: [], busy: null, failed: false },
    { id: "docs", cwd: "~/code/docs", lines: [], busy: "pnpm dev", failed: false },
  ]);
  const [, redraw] = useState(0);
  const setTabs = useCallback((fn: (tabs: Tab[]) => Tab[]) => {
    store.current = fn(store.current);
    redraw((n) => n + 1);
  }, []);
  const patchTab = useCallback((id: string, fn: (t: Tab) => Partial<Tab>) => setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...fn(t) } : t))), [setTabs]);
  const [front, setFrontState] = useState(MAIN);
  const frontRef = useRef(MAIN);
  const setFront = useCallback((id: string) => {
    frontRef.current = id;
    setFrontState(id);
  }, []);
  /** the tab wat was last asked from: what its fixes type goes there */
  const watTab = useRef(MAIN);
  const seq = useRef(0);
  // Recorded from the start with ?recorded, or from the moment someone tired of a slow model asks
  // for the recorded screen instead (below): from then on, every ask replays.
  const recorded = useRef(params.has("recorded"));
  /** The failure wat caught last: its duck stands beside that line until another command runs there. */
  const caught = useRef<{ tab: string; key: string; ask: string | null; local?: { question: string; program: string } } | null>(null);

  const print = useCallback(
    (more: TermLine[], to?: string, ask: string | null = null, once = false) => {
      const id = to ?? watTab.current;
      const tab = store.current.find((t) => t.id === id);
      if (!tab) return;
      const dir = tabName(tab.cwd);
      const lines: Line[] = more.map((l) => ({ ...l, key: `l${++seq.current}`, dir: l.kind === "cmd" ? ((l as Line).dir ?? dir) : undefined }));
      // A command whose output has an error in it failed: red pen in the gutter. The last one in
      // the batch is the one wat catches (never `wat` itself).
      let cmd: Line | null = null;
      let ran: Line | null = null;
      for (const l of lines) {
        if (l.kind === "cmd") {
          cmd = /^wat(\s|$)/.test(l.text) ? null : l;
          ran = cmd ?? ran;
        } else if (l.kind === "err" && cmd) cmd.failed = true;
      }
      const duck = ran?.failed ? ran : null;
      if (duck) {
        duck.duck = recorded.current ? "drawing" : "caught";
        caught.current = { tab: id, key: duck.key, ask };
        const key = duck.key;
        // (drawn ahead while the error is read: a recorded screen is ready in a moment)
        if (recorded.current) setTimeout(() => patchTab(id, (t) => ({ lines: t.lines.map((l) => (l.key === key && l.duck ? { ...l, duck: "ready" } : l)) })), 900);
      } else if (ran && caught.current?.tab === id) caught.current = null;
      const plain = (l: Line): Line => (l.duck ? { ...l, duck: undefined } : l);
      // `once` (a chip's scene): if the tab already ends with these very lines (the arrival's failed
      // `npm run dev`, or the same chip picked twice), they are shown once, not again under themselves.
      const rest = (old: Line[]) => {
        const tail = old.slice(-more.length);
        return once && more.length > 0 && tail.length === more.length && tail.every((l, i) => l.kind === more[i]!.kind && l.text === more[i]!.text) ? old.slice(0, -more.length) : old;
      };
      setTabs((ts) =>
        ts.map((t) =>
          t.id === id
            ? { ...t, failed: ran ? !!ran.failed : t.failed, lines: [...(ran ? rest(t.lines).map(plain) : rest(t.lines)), ...lines].slice(-300) }
            : duck ? { ...t, lines: t.lines.map(plain) } : t,
        ),
      );
    },
    [setTabs, patchTab],
  );
  const sim = useMemo(() => createSim((lines) => print(lines), currentChain), [print]);
  // The reads a screen will most likely make start the moment it is asked, while the model thinks
  // (ask.ts); its Queries take those answers through the same cache, so its buttons wake as soon as
  // its program is whole instead of after the reads it then starts.
  const reads = useMemo(() => new ReadCache(), []);
  const tools = useMemo(() => cachedTools(sim.tools, reads), [sim, reads]);
  /** the next ask is for a screen wat drew ahead (a caught failure's): a recording comes whole */
  const ahead = useRef(false);
  /** the next ask replays its recording even with a live model (a chip that needs a screen it knows: the one that updates itself) */
  const replayNext = useRef(false);
  const ask = useMemo<AskFn>(() => {
    const live = makeAsk(sim, { reads, thinkMs: THINK });
    const replay = makeAsk(sim, { forceRecorded: true, reads, thinkMs: THINK });
    const drawn = makeAsk(sim, { forceRecorded: true, reads, instant: true });
    return (req, signal) => {
      const now = ahead.current;
      const once = replayNext.current;
      ahead.current = false;
      replayNext.current = false;
      return (recorded.current || once ? (now ? drawn : replay) : live)(req, signal);
    };
  }, [sim, reads]);
  const { current, depth, start, startLocal, back, saveState } = useSessions(ask);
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
  const win = useRef<HTMLDivElement>(null);
  const settings = useMemo(() => demoSettings(() => hosted.current, () => replaying.current, (p) => win.current && paintTerminal(win.current, p), MAC), []);

  const tab = store.current.find((t) => t.id === front) ?? store.current[0]!;
  useEffect(() => {
    termEnd.current?.scrollIntoView({ block: "end" });
  }, [tab.lines, front]);

  // &still (the visual check): every animation at its last frame, as in the gallery.
  useEffect(() => {
    if (params.has("still")) document.documentElement.setAttribute("data-still", "");
  }, []);

  // Arriving (not on a deep link), the terminal already has a bad moment in it, before the first
  // paint: `npm run dev` just failed, so `wat` on its own has something to fix.
  const landing = useRef(!params.has("play") && !params.has("ask"));
  const [hello] = useState(landing.current);
  const [asked, setAsked] = useState(false);
  const seeded = useRef(false);
  useLayoutEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    print(DOCS_LINES, "docs");
    if (!landing.current) return;
    const { cwd: dir, lines: l } = SCENARIOS.find((x) => x.id === "port")!.setup(sim);
    patchTab(MAIN, () => ({ cwd: dir.replace(sim.HOME, "~") }));
    print(l, MAIN);
  }, [sim, print, patchTab]);

  // The terminal has the keys from the start, as a real one would: typing `wat` on arrival just
  // works. Not on touch screens, where focusing would throw the keyboard up over the page.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
  }, []);

  // On a narrow screen the panel opens below the terminal and squeezes it: keep its last lines in
  // view (as printing does).
  const termBody = useRef<HTMLDivElement>(null);
  const duckPress = useMemo(() => pressOn(() => termBody.current), []);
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

  /* ── the agent guard: a question from the "agent" in a tab, answered in the panel ── */
  const guarding = useRef<{ view: GuardView | null; after: typeof AGENT_AFTER; asks: Set<(v: GuardView) => void>; overs: Set<(o: { id: string; how: GuardOver }) => void> }>({ view: null, after: AGENT_AFTER, asks: new Set(), overs: new Set() });
  const endGuard = useCallback(
    (how: GuardOver, movedOn = false) => {
      const g = guarding.current;
      const view = g.view;
      if (!view) return;
      g.view = null;
      for (const cb of g.overs) cb({ id: view.id, how });
      print(movedOn ? [{ kind: "dim", text: `  ↳ (something else was picked on the demo page: ${view.agent} stopped waiting, and nothing ran)` }] : g.after[how.by === "click" ? how.choice : "closed"], "shop");
      patchTab("shop", () => ({ busy: null }));
    },
    [print, patchTab],
  );
  const guard = useMemo<GuardBridge>(
    () => ({
      current: async () => guarding.current.view,
      answer: async (id: string, choice: GuardChoice) => {
        if (guarding.current.view?.id !== id) return false;
        endGuard({ by: "click", choice });
        return true;
      },
      onAsk: (cb) => (guarding.current.asks.add(cb), () => void guarding.current.asks.delete(cb)),
      onOver: (cb) => (guarding.current.overs.add(cb), () => void guarding.current.overs.delete(cb)),
    }),
    [endGuard],
  );

  /* ── wat run this: a plan for the fresh clone, each step typed into its tab on a click ── */
  const plan = useRef<ReturnType<typeof runThisPlan> | null>(null);
  const stepSubs = useRef(new Set<(ev: RunThisEvent) => void>());
  const [extra, setExtra] = useState<Svc[]>([]);
  const runBridge = useMemo<RunThisBridge>(() => {
    const say = (ev: RunThisEvent) => stepSubs.current.forEach((cb) => cb(ev));
    return {
      plan: async () => (store.current.find((t) => t.id === watTab.current)?.cwd.endsWith("/storefront") ? (plan.current ??= runThisPlan(1)) : null),
      run: async (planId, stepId) => {
        const p = plan.current;
        const step = p?.steps.find((s) => s.id === stepId);
        const t = store.current.find((x) => x.id === "storefront");
        if (!p || p.id !== planId || !step?.command || !t) return { ok: false, reason: "wat couldn't reach the terminal." };
        if (t.busy) return { ok: false, reason: `The terminal is busy with ${t.busy}.` };
        setFront("storefront");
        print([{ kind: "cmd", text: step.command }], "storefront");
        patchTab("storefront", () => ({ busy: step.command }));
        const port = sim.state.ports.some((x) => x.port === 3000) ? 3001 : 3000;
        const { lines, ms } = stepOutput(step.kind, port);
        setTimeout(() => say({ plan: planId, step: stepId, state: "running", exitCode: null }), 250);
        setTimeout(() => {
          if (plan.current?.id !== planId) return;
          print(lines, "storefront");
          if (step.long) {
            // the dev server stays up in its tab: its chip joins the strip
            const pid = nextPid++;
            sim.state.ports.push({ port, free: false, pid, command: "node /Users/sam/code/storefront/node_modules/.bin/next dev", cwd: `${sim.CODE}/storefront`, project: "storefront", startedAt: new Date().toISOString(), uptimeSec: 0, rssBytes: 131e6, user: "sam", isDocker: false });
            setExtra((list) => [...list.filter((s) => s.id !== "storefront"), { id: "storefront", tab: "storefront", kind: "server", name: "storefront", port, status: "up", exitCode: null, startedAt: Date.now(), pid, command: step.command!, cwd: "~/code/storefront" }]);
            return;
          }
          patchTab("storefront", () => ({ busy: null }));
          say({ plan: planId, step: stepId, state: "ok", exitCode: 0 });
        }, ms);
        return { ok: true };
      },
      copy: async (_plan, stepId) => {
        const text = plan.current?.steps.find((s) => s.id === stepId)?.command;
        return text ? navigator.clipboard.writeText(text).then(() => true, () => false) : false;
      },
      fix: async () => false,
      onStep: (cb) => (stepSubs.current.add(cb), () => void stepSubs.current.delete(cb)),
    };
  }, [sim, print, patchTab, setFront]);
  const runThis = useRunThis(runBridge);
  const { open: openRunThis, close: closeRunThis } = runThis;
  /* ── a share card of its own (the chip): the same preview a fixed FixCard's link opens ── */
  const card = useShare(browserShare, sim.HOME);
  const closeCard = card.close;
  // Back from a break (away-sim.tsx): the card's buttons front a tab, or open the failure's fix.
  const awayDemo = useDemoAway((ev) => store.current.some((t) => t.id === ev.session) && (setFront(ev.session), ev.kind === "failed" && openFix(false), true));
  const away = useAway(awayDemo.bridge);
  const closeTops = useCallback(() => {
    closeRunThis();
    closeCard();
    away.close();
  }, [closeRunThis, closeCard, away.close]);

  const hide = useCallback(() => {
    setOpen(false);
    setSummoned(0);
    // (a guard question put away unanswered goes back to the agent's own prompt)
    endGuard({ by: "closed" });
    inputRef.current?.focus({ preventScroll: true });
  }, [endGuard]);

  // "run this" is wat's own screen (the folder's manifest files, no model); anywhere else on the
  // demo machine it is a question like any other.
  const ask1 = useCallback(
    async (question: string | null) => {
      if (asksToRunThis(question) && (await openRunThis())) return;
      closeTops();
      // `wat if <command>`: drawn here with no model, as the app does, in the folder of the tab it was asked from
      const command = asksWhatIf(question);
      const tab = command ? store.current.find((t) => t.id === watTab.current) : null;
      if (command && tab) {
        const cwd = tab.cwd.replace(/^~(?=\/|$)/, sim.HOME);
        const repo = Object.keys(sim.state.repos).find((p) => cwd === p || cwd.startsWith(`${p}/`)) ?? null;
        return startLocal(question!.trim(), whatIfProgram(command, { cwd, repo }));
      }
      // "show me my agents": wat's own screen, as in the app
      if (asksAgents(question)) return startLocal(question!.trim(), agentsProgram());
      // "what runs here" (0.1.5): what the tab's folder runs on its own, as in the app
      const here = SHOW_0_1_5 && asksRunsHere(question) ? store.current.find((t) => t.id === watTab.current) : null;
      if (here) return startLocal(question!.trim(), runsProgram(here.cwd.replace(/^~(?=\/|$)/, sim.HOME)));
      // "what changed" (0.1.6): what Claude Code changed in the tab's folder, worth a look, as in the app
      const there = SHOW_0_1_6 && asksWhatChanged(question) ? store.current.find((t) => t.id === watTab.current) : null;
      if (there) return startLocal(question!.trim(), whatChangedProgram(there.cwd.replace(/^~(?=\/|$)/, sim.HOME)));
      void start(question);
    },
    [start, startLocal, openRunThis, closeTops, sim],
  );
  /** A screen wat draws itself, no model asked: who holds a port, what a process is. */
  const showLocal = useCallback(
    (show: { kind: "port"; port: number } | { kind: "process"; pid: number }) => {
      const local = localProgram(show);
      if (!local) return;
      closeTops();
      startLocal(local.question, local.program);
      setOpen(true);
    },
    [startLocal, closeTops],
  );

  // The duck and ⌥Space are the desktop hotkey: they show the panel with the keys in it, as the
  // app's window takes focus, or put it away. ⌥Space on a panel showing without the keys (after
  // `wat` in the terminal) hands them over instead, as the app's hotkey does.
  const toggle = useCallback(
    (hotkey = false) => {
      if (open && hotkey && !document.getElementById("demo-side")?.contains(document.activeElement)) return setSummoned((n) => n + 1);
      if (open) return hide();
      setOpen(true);
      setSummoned((n) => n + 1);
      if (!current && !runThis.state && !card.state && !guarding.current.view) void start(null);
    },
    [open, hide, current, start, runThis.state, card.state],
  );

  // The fix for a failure wat caught (its duck, or Ctrl/Cmd+.): the panel opens on it. Asked once:
  // the same duck again just shows the screen that is already there.
  // (a screen redrawn after a failed first try keeps its id with an "r" added: still the same ask)
  const sameScreen = (id: string | undefined, first: string) => !!id && id.startsWith(first) && /^r*$/.test(id.slice(first.length));
  const fixShown = useRef<{ key: string; session: string | null } | null>(null);
  if (fixShown.current && fixShown.current.session === null && current) fixShown.current.session = current.id;
  useFixedDuck(caught, fixShown, patchTab);
  const openFix = useCallback(
    (byKey: boolean) => {
      const c = caught.current;
      if (!c) return;
      watTab.current = c.tab;
      setFront(c.tab);
      setOpen(true);
      if (byKey) setSummoned((n) => n + 1);
      // (the duck beside a clone: what the new folder runs on its own, read here with no model)
      if (c.local) {
        closeTops();
        fixShown.current = { key: c.key, session: null };
        return startLocal(c.local.question, c.local.program);
      }
      const shown = fixShown.current;
      if (shown?.key === c.key && shown.session && sameScreen(current?.id, shown.session) && !runThis.state && !card.state) return;
      closeTops();
      fixShown.current = { key: c.key, session: null };
      ahead.current = true;
      void start(c.ask);
    },
    [current?.id, start, startLocal, setFront, closeTops, runThis.state, card.state],
  );

  /**
   * `git clone` of the made-up starter kit (0.1.5), typed or from its chip: the folder arrives as a
   * clone leaves it, wat reads it as the app does after a clone ends well, and the duck stands
   * beside the clone, wide-eyed and squeaking when something there runs as soon as the folder is
   * opened or an agent starts in it. The duck, or its key, opens what it found.
   */
  const cloneHere = useCallback(
    (text: string, to: string, hint?: string) => {
      if (!/\bkit-maintainer\/starter-kit(?:\.git)?\/?$/.test(text.trim())) {
        return print([{ kind: "cmd", text }, { kind: "dim", text: `(the demo machine can clone one repo, a made-up one built like the AI Hulud ones: git clone ${STRANGER.url})` }], to);
      }
      // (into the tab's folder; cloned there before, the demo machine starts it over, so the scene can be seen again)
      const parent = (store.current.find((t) => t.id === to)?.cwd ?? "~/code").replace(/^~(?=\/|$)/, sim.HOME);
      sim.runs.clone(parent, true);
      print([
        { kind: "cmd", text },
        { kind: "out", text: `Cloning into '${STRANGER.name}'...` },
        { kind: "out", text: "remote: Enumerating objects: 214, done." },
        { kind: "out", text: "Receiving objects: 100% (214/214), 7.31 MiB | 9.80 MiB/s, done." },
        { kind: "out", text: "Resolving deltas: 100% (61/61), done." },
      ], to);
      sim.record(`h_${Date.now()}_k1`, text.trim(), parent, 0, "");
      const folder = `${parent}/${STRANGER.name}`;
      const read = sim.runs.read(folder);
      const key = [...(store.current.find((t) => t.id === to)?.lines ?? [])].reverse().find((l) => l.kind === "cmd" && l.text === text)?.key;
      if (!read.items.length || !key) return;
      const loud = read.items.some(runsLoud);
      const says = cloneSays(STRANGER.name, read.items);
      // (a moment, as the app's read takes one: the clone's last line is on screen first)
      setTimeout(() => {
        // (not if the clone has scrolled away, or another command ran after it)
        const lines = store.current.find((t) => t.id === to)?.lines ?? [];
        const at = lines.findIndex((l) => l.key === key);
        if (at < 0 || lines.slice(at + 1).some((l) => l.kind === "cmd")) return;
        patchTab(to, (t) => ({ lines: t.lines.map((l) => (l.key === key ? { ...l, duck: loud ? "alert" : "calm", says } : l)) }));
        caught.current = { tab: to, key, ask: null, local: { question: "what runs here", program: runsProgram(folder) } };
        if (loud) squeak();
        setHint(hint ?? `The duck looked inside ${STRANGER.name} before anything in it ran. Click it, or press ${FIX_KEY}.`);
      }, reducedMotion() ? 0 : 450);
    },
    [print, patchTab, sim],
  );

  /**
   * Claude Code quits in a tab (0.1.6): wat reads what it changed in the folder since it started, as
   * the app does when an agent's command ends, and the duck stands beside the agent's command,
   * wide-eyed and squeaking when a key or something that runs on its own stood out. The duck, or its
   * key, opens what it changed.
   */
  const agentDone = useCallback(
    (to: string) => {
      patchTab(to, () => ({ busy: null }));
      const folder = (store.current.find((t) => t.id === to)?.cwd ?? "~/code/api").replace(/^~(?=\/|$)/, sim.HOME);
      const read = sim.changed.read(folder);
      const key = [...(store.current.find((t) => t.id === to)?.lines ?? [])].reverse().find((l) => l.kind === "cmd" && l.text === "claude")?.key;
      if (!read.items.length || !key) return;
      const loud = read.items.some((i) => i.kinds[0] === "runs" || i.kinds[0] === "key");
      const says = agentSays(read.since.who, read.files, read.items.length);
      patchTab(to, (t) => ({ lines: t.lines.map((l) => (l.key === key ? { ...l, duck: loud ? "alert" : "calm", says } : l)) }));
      caught.current = { tab: to, key, ask: null, local: { question: "what changed", program: whatChangedProgram(folder, read.since.key.replace(/^agent:/, "")) } };
      if (loud) squeak();
    },
    [patchTab, sim],
  );

  useWindowKey((e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "Space") {
      e.preventDefault();
      toggle(true);
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "." && SHOW_0_1_7 && askAbout(termBody.current, store.current.find((t) => t.id === frontRef.current), sim, runWat)) {
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "." && caught.current) {
      e.preventDefault();
      openFix(true);
    } else if (SHOW_0_1_6 && paletteKey(e) && !e.repeat) {
      e.preventDefault();
      if (palette) closePalette(true);
      else setPalette(true);
    }
  });
  /** `refocus`: the keys go back to the prompt (or the lines, while a command runs), before the box goes */
  const closePalette = (refocus: boolean) => {
    if (refocus) (inputRef.current ?? termBody.current)?.focus({ preventScroll: true });
    setPalette(false);
  };
  // (Settings from the palette: the panel's own listener is there once the panel is)
  useEffect(() => void (settingsAt && window.dispatchEvent(new CustomEvent("wat:settings"))), [settingsAt]);
  useEffect(() => void (welcomeAt && window.dispatchEvent(new CustomEvent("wat:welcome"))), [welcomeAt]);
  useLayoutEffect(() => void (promptAt && inputRef.current?.focus({ preventScroll: true })), [promptAt]);

  const runWat = useCallback(
    (question: string | null, from = frontRef.current, quiet = false) => {
      setAsked(true);
      if (question) setAskedLately((list) => remember(list, question));
      watTab.current = from;
      if (!quiet) print([{ kind: "cmd", text: question ? `wat ${question}` : "wat" }, { kind: "dim", text: "wat → panel" }], from);
      setOpen(true);
      void ask1(question);
    },
    [print, ask1],
  );

  /** A plain shell tab to play a scenario in: the one in front if it is at a prompt, else the first. */
  const shellTab = useCallback(() => {
    const t = store.current.find((x) => x.id === frontRef.current);
    if (t && !t.busy && !["shop", "storefront", "api", "docs", "landing", ...AGENT_TAB_IDS].includes(t.id)) return t.id;
    setFront(MAIN);
    return MAIN;
  }, [setFront]);
  const cd = useCallback(
    (id: string, dir: string) => {
      const to = dir.replace(sim.HOME, "~");
      const t = store.current.find((x) => x.id === id);
      if (!t || t.cwd === to) return;
      print([{ kind: "cmd", text: `cd ${to}` }], id);
      patchTab(id, () => ({ cwd: to }));
    },
    [sim, print, patchTab],
  );

  // The pause between a scenario's lines and its `wat`: one at a time, so a second chip picked
  // inside it cancels the first one's ask instead of landing after (or before) its own.
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // (a chip's later step, after its screen is drawn: cancelled by the next chip or `wat`, as above)
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const play = useCallback(
    (s: Scenario) => {
      clearTimeout(pending.current);
      clearTimeout(later.current);
      // (an agent still waiting for an answer is a scene of its own: picking another one hands its question back)
      endGuard({ by: "closed" }, true);
      const { cwd: dir, lines: l } = s.setup(sim);
      const id = shellTab();
      setActive(s.id);
      setHint(DEFAULT_HINT);
      cd(id, dir);
      print(l, id, s.question, true);
      pending.current = setTimeout(() => runWat(s.question, id), l.length ? 650 : 150);
    },
    [sim, runWat, shellTab, cd, print, endGuard],
  );

  /** A tab of a feature's own, in front and as it was at the start. */
  const featureTab = useCallback(
    (id: string, cwd: string, busy: string | null) => {
      setTabs((ts) => [...ts.filter((t) => t.id !== id), { id, cwd, lines: [], busy, failed: false }]);
      setFront(id);
    },
    [setTabs, setFront],
  );
  const peek = usePeekScene({ sim, tabs: store, print, patchTab, featureTab, setExtra, setHint, runWat, later });
  const guardN = useRef(0);
  const planN = useRef(1);
  /** old-landing on port 3000, as the demo machine starts (a chip that is about it puts it back, and nothing else on 3000). */
  const oldLanding = useCallback(() => {
    sim.state.ports = sim.state.ports.filter((p) => p.port !== 3000 || p.project === "old-landing");
    if (!sim.state.ports.some((p) => p.port === 3000)) sim.state.ports.unshift({ port: 3000, free: false, pid: 48211 + nextPid++ - 81200, command: "node /Users/sam/code/old-landing/node_modules/.bin/next dev", cwd: `${sim.CODE}/old-landing`, project: "old-landing", startedAt: new Date(Date.now() - 3 * 86400000).toISOString(), uptimeSec: 3 * 86400, rssBytes: 184e6, user: "sam", isDocker: false });
    return sim.state.ports.find((p) => p.port === 3000)!;
  }, [sim]);
  /** api's dev server on 8787, the one Claude Code started (the crash chip takes it down; the agents' chips put it back). */
  const apiServer = useCallback(() => {
    if (sim.state.ports.some((p) => p.pid === 60233)) return;
    sim.state.ports = sim.state.ports.filter((p) => p.port !== 8787);
    sim.state.ports.push({ port: 8787, free: false, pid: 60233, command: "node /Users/sam/code/api/node_modules/.bin/tsx watch src/server.ts", cwd: `${sim.CODE}/api`, project: "api", startedAt: new Date(Date.now() - 26 * 3600e3).toISOString(), uptimeSec: 26 * 3600, rssBytes: 142e6, user: "sam", isDocker: false });
  }, [sim]);
  // Hand it to your agent (0.1.8, handoff-sim.ts): the agent in a tab here gets the problem in its input, unsent.
  const handoff = useMemo(() => (SHOW_0_1_8 ? handoffHost({ tabs: () => store.current, asked: () => watTab.current, patch: patchTab, front: setFront, hint: setHint, hide }) : undefined), [patchTab, setFront, hide]);
  // The screen on show, for a chip that waits until it is drawn.
  const shown = useRef(current);
  shown.current = current;
  const tryFeature = useCallback(
    (f: Feature) => {
      clearTimeout(pending.current);
      clearTimeout(later.current);
      if (f.id !== "guard" && f.id !== "codex") endGuard({ by: "closed" }, true);
      setActive(f.id);
      setHint(f.hint.replace(/\{\w+\}/g, (k) => KEYS[k as keyof typeof KEYS] ?? k));
      if (f.id === "catch") {
        // (the squatter is back on 3000 if an earlier fix stopped it)
        if (!sim.state.ports.some((p) => p.port === 3000)) sim.state.ports.unshift({ port: 3000, free: false, pid: 48211 + nextPid++ - 81200, command: "node /Users/sam/code/old-landing/node_modules/.bin/next dev", cwd: `${sim.CODE}/old-landing`, project: "old-landing", startedAt: new Date(Date.now() - 3 * 86400000).toISOString(), uptimeSec: 3 * 86400, rssBytes: 184e6, user: "sam", isDocker: false });
        const { cwd: dir, lines } = SCENARIOS.find((x) => x.id === "port")!.setup(sim);
        const id = shellTab();
        cd(id, dir);
        print(lines, id, null, true);
      } else if (f.id === "link") {
        const id = shellTab();
        cd(id, `${sim.CODE}/new-app`);
        print(LINK_LINES, id);
      } else if (f.id === "guard" || f.id === "codex") {
        endGuard({ by: "gone" });
        const codex = f.id === "codex";
        featureTab("shop", "~/code/shop", codex ? "codex" : "claude");
        print(codex ? CODEX_LINES : AGENT_LINES, "shop");
        const view = { ...guardExample(codex ? "codex" : "push")!.view, id: `g_demo_${++guardN.current}` };
        // (the agent "thinks" for a moment before it asks to run the command)
        pending.current = setTimeout(() => {
          closeTops();
          guarding.current.view = view;
          guarding.current.after = codex ? CODEX_AFTER : AGENT_AFTER;
          for (const cb of guarding.current.asks) cb(view);
          watTab.current = "shop";
          setOpen(true);
        }, 500);
      } else if (f.id === "runthis") {
        plan.current = runThisPlan(++planN.current);
        const up = sim.state.ports.find((p) => p.project === "storefront");
        if (up) sim.state.ports = sim.state.ports.filter((p) => p !== up);
        setExtra((list) => list.filter((s) => s.id !== "storefront"));
        featureTab("storefront", "~/code", null);
        print(CLONE_LINES, "storefront");
        patchTab("storefront", () => ({ cwd: "~/code/storefront" }));
        pending.current = setTimeout(() => runWat("run this", "storefront"), 650);
      } else if (f.id === "crash") {
        const api = `${sim.CODE}/api`;
        sim.state.ports = sim.state.ports.filter((p) => p.port !== 8787);
        delete sim.state.projects[api]?.deps.ioredis;
        featureTab("api", "~/code/api", null);
        print(CRASH_LINES, "api");
        sim.record(`h_${Date.now()}_s1`, CRASH_CMD, api, 1, CRASH_OUT);
        setExtra((list) => [...list.filter((s) => s.id !== "api"), { id: "api", tab: "api", kind: "server", name: "api", port: 8787, status: "crashed", exitCode: 1, startedAt: Date.now(), pid: null, command: CRASH_CMD, cwd: "~/code/api" }]);
      } else if (f.id === "draw-git" || f.id === "what-if") {
        // the api repo two commits ahead of origin and three behind, as git status says
        sim.shapeApi("push");
        const api = `${sim.CODE}/api`;
        const id = shellTab();
        cd(id, api);
        print(DIVERGED_LINES, id, null, true);
        sim.record(`h_${Date.now()}_g1`, "git status", api, 0, DIVERGED_OUT);
        pending.current = setTimeout(() => runWat(f.id === "draw-git" ? "show me my git" : "if git push --force", id), 650);
      } else if (f.id === "agents" || f.id === "agent-key") {
        // The three agents as the story starts, each in a tab of its own behind the one wat is asked
        // from. (The guard's and the crash's tabs are other stories: they go.)
        sim.agents.reset();
        apiServer();
        setExtra((list) => list.filter((s) => s.id !== "api"));
        setTabs((ts) => [...ts.filter((t) => t.id !== "shop" && t.id !== "api" && !AGENT_TAB_IDS.includes(t.id)), ...AGENT_TABS.map((a) => ({ id: a.id, cwd: a.cwd, lines: [], busy: a.busy, failed: false }))]);
        for (const a of AGENT_TABS) print(a.lines, a.id);
        const id = shellTab();
        cd(id, sim.CODE);
        const before = shown.current?.id ?? null;
        pending.current = setTimeout(() => runWat("show me my agents", id), 650);
        if (f.id === "agent-key") {
          // once the screen is drawn, its keys come into view
          const until = Date.now() + 30_000;
          const drawn = () => {
            const c = shown.current;
            const keys = document.querySelector<HTMLElement>("main [data-current] [data-agent-keys]");
            if (c && c.id !== before && !c.streaming && keys) later.current = setTimeout(() => scrollWithin(keys), 400);
            else if (Date.now() < until) later.current = setTimeout(drawn, 250);
          };
          later.current = setTimeout(drawn, 900);
        }
      } else if (f.id === "clone") {
        // Sam clones a stranger's starter kit in ~/code: the clone, then the duck (cloneHere)
        const id = shellTab();
        cd(id, sim.CODE);
        pending.current = setTimeout(() => cloneHere(`git clone ${STRANGER.url}`, id, f.hint.replace("{fix}", FIX_KEY)), 650);
      } else if (f.id === "changed") {
        // Claude Code in api, asked to fix the flaky webhook test: it quits, then the duck (agentDone)
        sim.changed.reset();
        setExtra((list) => list.filter((s) => s.id !== "api"));
        featureTab("api", "~/code/api", "claude");
        print(CHANGED_LINES, "api");
        pending.current = setTimeout(() => agentDone("api"), reducedMotion() ? 0 : 900);
      } else if (f.id === "tap") {
        // Claude Code in api asks before it goes on, while Sam is in the first tab: a duck on api's tab
        featureTab("api", "~/code/api", "claude");
        print(TAP_LINES, "api");
        shellTab();
        pending.current = setTimeout(() => patchTab("api", () => ({ tap: TAP_SAYS })), reducedMotion() ? 0 : 900);
      } else if (f.id === "drop") {
        // a screenshot dragged in from the Desktop: the prompt it lands at is ringed, then its path is typed there
        setFront(shellTab());
        setInput("");
        setDropping(true);
        pending.current = setTimeout(() => (setDropping(false), typeIn(dropped(["Screenshot 2026-12-18 at 10.42.07.png"]))), reducedMotion() ? 0 : 700);
      } else if (f.id === "split") {
        // docs' dev server, and a shell beside it in its folder (a split docs tab is put back first)
        if (!store.current.some((t) => t.id === "docs")) (featureTab("docs", "~/code/docs", "pnpm dev"), print(DOCS_LINES, "docs"));
        patchTab("docs", (t) => (t.side ? { lines: t.side.lines, busy: t.side.busy, side: undefined } : {}));
        setFront("docs");
        setInput("");
        splitTab("right");
      } else if (f.id === "reopen") {
        // the api tab, closed a moment after the chip opens it (Reopen closed tab, in the palette, brings it back)
        featureTab("api", "~/code/api", null);
        setInput("");
        print(REOPEN_LINES, "api");
        pending.current = setTimeout(() => (closeTab("api"), shellTab(), setPromptAt((n) => n + 1)), reducedMotion() ? 0 : 900);
      } else if (f.id === "select") {
        // shop's dev server, still up, and a webhook that failed in it: those lines selected, for {fix}
        featureTab("shop", "~/code/shop", SELECT_CMD);
        (print(SELECT_UP, "shop"), print(SELECT_LATER, "shop"));
        const pick = (n: number) => void (termBody.current && !selectLines(termBody.current, SELECT_ERROR, 2) && n > 0 && (later.current = setTimeout(pick, 100, n - 1)));
        later.current = setTimeout(pick, reducedMotion() ? 0 : 400, 40);
      } else if (f.id === "away") {
        // Sam was away 42 minutes: web's two jobs finished, npm install failed in dashboard, Claude Code asks in api
        const node = SCENARIOS.find((x) => x.id === "node-version")!.setup(sim);
        (featureTab("web", "~/code/web", null), print(AWAY_WEB_LINES, "web"));
        (featureTab("api", "~/code/api", "claude"), print(TAP_LINES, "api"), patchTab("api", () => ({ tap: TAP_SAYS })));
        (featureTab("dashboard", "~/code/dashboard", null), print(node.lines, "dashboard", null, true));
        setFront(MAIN);
        pending.current = setTimeout(() => (setOpen(true), awayDemo.show(awayEvents(Date.now(), node.lines[0]!.text), Date.now())), reducedMotion() ? 0 : 700);
      } else if (f.id === "peek") {
        peek.start();
      } else if (f.id === "handoff") {
        // Claude Code open in shop, and the build it broke failing in apps/web: the duck, then Hand to Claude Code
        featureTab("shop", "~/code/shop", "claude");
        print(HANDOFF_AGENT, "shop");
        const id = shellTab();
        (cd(id, HANDOFF_WEB), print(HANDOFF_BUILD, id, null, true), sim.record(`h_${Date.now()}_h1`, HANDOFF_CMD, HANDOFF_WEB, 1, HANDOFF_OUT));
      } else if (f.id === "welcome") {
        // the first run's welcome, beside the terminal (demo-settings.ts)
        setOpen(true);
        setWelcomeAt((n) => n + 1);
      } else if (f.id === "knows" || f.id === "live") {
        const holder = oldLanding();
        const port = SCENARIOS.find((x) => x.id === "port")!;
        if (f.id === "knows") {
          play(port);
        } else {
          // old-landing's server in a tab of its own, behind; the fix is the recorded one, which reads the port again every 3 s
          setTabs((ts) => [...ts.filter((t) => t.id !== "landing"), { id: "landing", cwd: "~/code/old-landing", lines: [], busy: "npm run dev", failed: false }]);
          print(LANDING_LINES, "landing");
          replayNext.current = true;
          const before = shown.current?.id ?? null;
          play(port);
          // Once the fix is drawn, and read for a moment, old-landing is stopped in its tab (not from wat).
          const stop = () => {
            if (!sim.state.ports.some((p) => p.pid === holder.pid)) return;
            sim.state.ports = sim.state.ports.filter((p) => p.pid !== holder.pid);
            setFront("landing");
            print([{ kind: "dim", text: "^C" }], "landing");
            patchTab("landing", () => ({ busy: null }));
            setHint("old-landing was stopped in its own tab. The screen reads port 3000 again every 3 s: in a moment the card says so, with no click.");
          };
          const until = Date.now() + 30_000;
          const drawn = () => {
            const c = shown.current;
            if (c && c.id !== before && !c.streaming) later.current = setTimeout(stop, 2500);
            else if (Date.now() < until) later.current = setTimeout(drawn, 250);
          };
          later.current = setTimeout(drawn, 900);
        }
        setActive(f.id);
        setHint(f.hint);
      } else {
        runThis.close();
        card.open(SHARE_CARD);
        setOpen(true);
      }
    },
    [sim, shellTab, cd, print, endGuard, featureTab, closeTops, patchTab, runWat, runThis, card, oldLanding, apiServer, play, setTabs, setFront, cloneHere, agentDone, peek.start],
  );

  // Deep links: ?play=port opens straight into a scenario (used for screenshots and sharing).
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const id = params.get("play") ?? "";
    const s = SCENARIOS.find((x) => x.id === id);
    const f = ALL_FEATURES.find((x) => x.id === id);
    if (s) play(s);
    else if (f) tryFeature(f);
    else if (params.has("ask")) runWat(params.get("ask"));
  }, [play, runWat, tryFeature]);

  /* ── the services strip: what the tabs have running ── */
  const [now, setNow] = useState(() => Date.now());
  const services: Svc[] = [];
  for (const p of sim.state.ports) {
    const mine = extra.find((s) => s.pid === p.pid);
    if (mine) continue;
    // the docs server in its tab, and any server a fix started from the first tab (their pids count up from 70630)
    if (p.pid === 61904 && store.current.some((t) => t.id === "docs" && (t.busy || t.side?.busy))) services.push({ id: "docs", tab: "docs", kind: "server", name: "docs", port: p.port, status: "up", exitCode: null, startedAt: Date.parse(p.startedAt), pid: p.pid, command: "pnpm dev", cwd: "~/code/docs" });
    else if (p.pid >= 70630 && p.pid < 81200) services.push({ id: `p${p.pid}`, tab: MAIN, kind: "server", name: p.project, port: p.port, status: "up", exitCode: null, startedAt: Date.parse(p.startedAt), pid: p.pid, command: "npm run dev", cwd: p.cwd.replace(sim.HOME, "~") });
  }
  services.push(...extra);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      const alive = (pid: number | null) => pid !== null && sim.state.ports.some((p) => p.pid === pid);
      // a server stopped from the panel: its chip goes, and its tab is at a prompt again
      const docs = store.current.find((x) => x.id === "docs");
      if (docs?.busy && !alive(61904)) {
        print([{ kind: "dim", text: "(stopped from wat's panel)" }], "docs");
        patchTab("docs", () => ({ busy: null }));
      }
      // (split, it runs in the tab's first half)
      if (docs?.side?.busy && !alive(61904)) patchTab("docs", (t) => ({ side: { ...t.side!, busy: null, lines: [...t.side!.lines, { kind: "dim", text: "(stopped from wat's panel)", key: `l${++seq.current}` }] } }));
      // an agent stopped from the panel: its tab is at a prompt again
      for (const a of AGENT_TABS) {
        if (store.current.find((x) => x.id === a.id)?.busy && !sim.agents.find(a.pid)) {
          print([{ kind: "err", text: "Terminated" }, { kind: "dim", text: "(stopped from wat's panel)" }], a.id);
          patchTab(a.id, () => ({ busy: null }));
        }
      }
      // (old-landing's tab, the 0.1.3 chip's: stopped there, its tab is already at a prompt)
      if (store.current.find((x) => x.id === "landing")?.busy && !sim.state.ports.some((p) => p.project === "old-landing")) {
        print([{ kind: "dim", text: "(stopped from wat's panel)" }], "landing");
        patchTab("landing", () => ({ busy: null }));
      }
      setExtra((list) => {
        const gone = list.filter((s) => s.status === "up" && !alive(s.pid));
        if (!gone.length) return list;
        for (const s of gone) {
          print([{ kind: "dim", text: "(stopped from wat's panel)" }], s.tab);
          patchTab(s.tab, () => ({ busy: null }));
        }
        return list.filter((s) => !gone.includes(s));
      });
    }, 1000);
    return () => clearInterval(t);
  }, [sim, print, patchTab]);
  const onService = useCallback(
    (id: string, action: SvcAction) => {
      const s = services.find((x) => x.id === id);
      if (!s) return;
      if (action !== "dismiss") setFront(s.tab);
      if (action === "open") print([{ kind: "dim", text: `(the demo machine would open http://localhost:${s.port} in your browser)` }], s.tab);
      else if (action === "stop" && s.port !== null) {
        watTab.current = s.tab;
        showLocal({ kind: "port", port: s.port });
      } else if (action === "dismiss") setExtra((list) => list.filter((x) => x.id !== id));
      else if (action === "fix") {
        // (the crash is the last thing that happened on the demo machine again, so `wat` is about it)
        sim.record(`h_${Date.now()}_s2`, s.command, `${sim.CODE}/api`, s.exitCode ?? 1, CRASH_OUT);
        const line = [...(store.current.find((t) => t.id === s.tab)?.lines ?? [])].reverse().find((l) => l.failed);
        caught.current = { tab: s.tab, key: line?.key ?? id, ask: null };
        openFix(false);
      } else if (action === "restart") {
        // Types the tab's own command back. It comes up if what stopped it is fixed.
        const fixed = "ioredis" in (sim.state.projects[`${sim.CODE}/api`]?.deps ?? {});
        print(fixed ? RESTART_UP : RESTART_DOWN, s.tab);
        if (!fixed) return void sim.record(`h_${Date.now()}_s3`, s.command, `${sim.CODE}/api`, 1, CRASH_OUT);
        const pid = nextPid++;
        sim.state.ports.push({ port: 8787, free: false, pid, command: "node /Users/sam/code/api/node_modules/.bin/tsx watch src/server.ts", cwd: `${sim.CODE}/api`, project: "api", startedAt: new Date().toISOString(), uptimeSec: 0, rssBytes: 142e6, user: "sam", isDocker: false });
        sim.record(`h_${Date.now()}_s4`, s.command, `${sim.CODE}/api`, 0, "api listening on http://localhost:8787");
        patchTab(s.tab, () => ({ busy: s.command }));
        setExtra((list) => list.map((x) => (x.id === id ? { ...x, status: "up", exitCode: null, pid, startedAt: Date.now() } : x)));
        setHint("api is up again: its chip counts on, with Open and Stop.");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [services.map((s) => `${s.id}${s.status}`).join(), sim, print, patchTab, setFront, showLocal, openFix],
  );

  const onLink = useCallback(
    (l: TermLink) => {
      watTab.current = frontRef.current;
      if (l.kind === "port") showLocal({ kind: "port", port: l.port });
      else if (l.kind === "pid") showLocal({ kind: "process", pid: l.pid });
      else print([{ kind: "dim", text: `(the demo machine would open ${l.path} at line ${l.line} in your editor)` }], frontRef.current);
    },
    [showLocal, print],
  );
  const onDuck = useCallback(
    (key: string, byKey: boolean) => {
      if (caught.current?.key !== key) return;
      openFix(byKey);
    },
    [openFix],
  );

  /** A dropped file's path, or a pasted picture's, typed at the prompt: nothing runs until Enter. */
  const typeIn = (text: string) => {
    setInput((i) => i + (i && !i.endsWith(" ") ? " " : "") + text);
    setPromptAt((n) => n + 1);
  };
  /** A new tab (a closed one again: in its folder and its place, its last lines dimmed above the prompt). */
  const newTab = (c?: ClosedTab) => {
    const id = `n${++seq.current}`;
    const t: Tab = { id, cwd: c?.cwd ?? "~/code", lines: c ? reopenedLines(c).map((l) => ({ ...l, key: `l${++seq.current}` })) : [], busy: null, failed: false };
    setTabs((ts) => (c ? [...ts.slice(0, c.at), t, ...ts.slice(c.at)] : [...ts, t]));
    setFront(id);
    setPromptAt((n) => n + 1);
  };
  // Tabs closed lately (closed.ts), newest first: the palette's Reopen closed tab opens the first.
  const closed = useRef<ClosedTab[]>([]);
  const reopenTab = () => {
    const [c, ...rest] = closed.current;
    if (!c || store.current.length >= MAX_TABS) return;
    closed.current = rest;
    newTab(c);
  };
  /** The tab in front in two: the new half a shell in the same folder, with the keys. */
  const splitTab = (dir: Pane["dir"]) => {
    const t = store.current.find((x) => x.id === frontRef.current);
    if (!t || t.side) return;
    patchTab(t.id, () => ({ side: { lines: t.lines, busy: t.busy, dir }, lines: [], busy: null, failed: false }));
    setPromptAt((n) => n + 1);
  };
  const closeTab = (id: string) => {
    const at = store.current.findIndex((t) => t.id === id);
    if (at >= 0) closed.current = closedTab(closed.current, store.current[at]!, tabName(store.current[at]!.cwd), at);
    if (caught.current?.tab === id) caught.current = null;
    setExtra((list) => list.filter((s) => s.tab !== id || s.status === "up"));
    setTabs((ts) => ts.filter((t) => t.id !== id));
    if (frontRef.current === id) setFront((store.current[at] ?? store.current[at - 1] ?? store.current[0])!.id);
  };

  /** `wat ...` typed at the prompt, or its line in the palette: the same thing. */
  const typedWat = (question: string | null) => {
    clearTimeout(pending.current);
    clearTimeout(later.current);
    setActive(null);
    runWat(question);
  };
  const runPalette = (r: PaletteRun) => {
    if ("ask" in r) return typedWat(r.ask);
    if ("window" in r) return r.window === "reopen" ? reopenTab() : splitTab(r.window === "split-right" ? "right" : "down");
    setOpen(true);
    setSummoned((n) => n + 1);
    setSettingsAt((n) => n + 1);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    setInput("");
    if (!text) return;
    const m = /^wat(?:\s+(.*))?$/.exec(text);
    if (m) {
      typedWat(m[1]?.trim() || null);
    } else if (SHOW_0_1_5 && /^(?:git\s+clone|gh\s+repo\s+clone)(?:\s|$)/.test(text)) {
      cloneHere(text, front);
    } else {
      // A few of the commands wat's fixes run can be typed here too (Your turn); anything else isn't on this machine.
      const ran = sim.shell(text);
      if (ran) print([{ kind: "cmd", text }, ...ran.lines], front);
      else print([{ kind: "cmd", text }, { kind: "dim", text: "This is a demo machine: only `wat` and a few of the commands its fixes run work here. Try: wat why is my disk full" }], front);
    }
  };

  const next = theme === "dark" ? "light" : "dark";
  const top: TopScreen | null = awayTop(away, () => (away.close(), setOpen(false))) ?? (runThis.state
    ? { id: `runthis:${runThis.state.view.id}`, label: "run this", node: <RunThisScreen state={runThis.state} onRun={(s) => void runThis.run(s)} onSet={runThis.set} onFix={() => {}} />, onClose: closeRunThis }
    : card.state
      ? { id: `share:${card.state.saved?.ok ? "saved" : "preview"}`, label: "share card", node: <ShareCardScreen state={card.state} onSave={() => void card.save()} onDone={closeCard} />, onClose: closeCard }
      : null);

  return (
    <div className="demo demo-shell" data-theme={theme}>
      {/* (an aside, not a header: the panel's own header is the page's banner once it is open) */}
      <aside className="demo-top" aria-label="About this demo">
        <p className="demo-note" role="note">
          <b>Demo machine.</b> A simulated terminal: nothing here runs a real command or touches your computer. <a href={REPO_URL} data-repo-link>Install wat</a>
          <span className="demo-wide"> for the real thing</span>.
        </p>
        <button type="button" className="demo-theme" onClick={() => setTheme(next)} aria-label={`Switch to ${next} mode`}>
          {next} mode
        </button>
      </aside>

      <div className={`demo-stage${open ? " is-open" : ""}`}>
        {/* wat's window: the terminal, and the panel docked on its right when it is open (the window grows to make room) */}
        <div className="demo-win" ref={win}>
          {/* the page's main content until the panel opens (then the panel's <main> is) */}
          <section className="demo-term" onDragOver={(e) => e.dataTransfer.types.includes("Files") && (e.preventDefault(), setDropping(true))} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)} onDrop={(e) => (e.preventDefault(), setDropping(false), typeIn(dropped([...e.dataTransfer.files].map((f) => f.name))))} role={open ? undefined : "main"} aria-label="wat's terminal on the demo machine" aria-keyshortcuts={MAC ? "Meta+P" : "Control+Shift+P"} onClick={() => !window.getSelection()?.toString() && inputRef.current?.focus()}>
            <div className="demo-term-bar">{!(hello && tab.id === MAIN) && <h1 className="sr-only">wat's terminal on the demo machine</h1>}
              <span className="demo-term-dots" aria-hidden="true">
                <i /><i /><i />
              </span>
              <TabStrip
                tabs={store.current.map((t) => ({ id: t.id, title: tabName(t.cwd), state: t.busy ? "running" : t.failed ? "failed" : "idle", closable: !t.busy && !t.side?.busy && store.current.length > 1 && t.id !== MAIN, tap: t.tap }))}
                front={tab.id}
                onFront={setFront}
                onClose={closeTab}
                onNew={newTab}
                canNew={store.current.length < MAX_TABS}
              />
              <button
                type="button"
                className="demo-duck"
                onPointerDown={duckPress.down}
                onClick={(e) => {
                  e.stopPropagation();
                  // with lines selected in the tab in front, the duck asks about those (select-sim.ts pressOn)
                  if (!open && SHOW_0_1_7 && askAbout(termBody.current, store.current.find((t) => t.id === frontRef.current), sim, runWat, duckPress.take())) return;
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
            <div className="demo-panes" data-dir={tab.side?.dir}>
            {tab.side && (
              <div className="demo-term-body demo-pane-was" aria-label="The other half of this tab">
                <Lines lines={tab.side.lines} fixKey={FIX_KEY} onDuck={onDuck} onLink={onLink} />
              </div>
            )}
            <div ref={termBody} id="demo-term-body" className="demo-term-body" data-drop={dropping || undefined} role="tabpanel" tabIndex={0} aria-labelledby={`demo-tab-${tab.id}`}>
              {hello && tab.id === MAIN && (
                <div className="demo-hello">
                  <h1 className="demo-hello-title">The terminal was the first chat window.</h1>
                  <p>
                    This one is wat's own, simulated. A command just failed in it: click the duck beside it, or type <b>wat</b>.
                  </p>
                </div>
              )}
              <Lines lines={tab.lines} fixKey={FIX_KEY} onDuck={onDuck} onLink={onLink} />
              {tab.busy ? (
                <div className="demo-line demo-cursor" aria-hidden="true">
                  <i />
                </div>
              ) : (
                <form className="demo-prompt" onSubmit={submit}>
                  <label htmlFor="demo-input" className="demo-ps1">
                    {tabName(tab.cwd)} $
                  </label>
                  <input id="demo-input" ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder={hello && !asked ? "wat" : "wat why is my disk full"} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label="Type a wat command" onPaste={(e) => [...e.clipboardData.files].some((f) => f.type.startsWith("image/")) && (e.preventDefault(), typeIn(pasted()))} />
                  {/* where the keys go: a highlighter ring drawn round the prompt while it has them */}
                  <InkBox as="span" aria-hidden="true" animate={false} radius={7} weight={1.2} stroke="rgba(255, 201, 40, 0.55)" className="demo-prompt-ring" />
                </form>
              )}
              <div ref={termEnd} />
            </div>
            </div>
            <Services list={services} now={now} onAct={onService} onPeek={peek.open} peeked={peek.id} />
            {peek.box(services, now)}
            {palette && <Palette mac={MAC} recent={askedLately} reopen={closed.current[0]?.title ?? null} panes={!tab.side} onRun={runPalette} onClose={closePalette} />}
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
                  machine="the demo machine"
                  theme={theme}
                  onAsk={(q) => runWat(q || null, watTab.current)}
                  onBack={back}
                  onHide={hide}
                  onClose={hide}
                  onState={saveState}
                  onUndo={sim.undo}
                  practice={sim.practice}
                  share={browserShare}
                  guard={guard}
                  handoff={handoff}
                  top={top}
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
      </div>

      <Shelf
        active={active}
        hint={hint}
        chips={[
          ...ALL_FEATURES.map((f) => ({ id: f.id, chip: f.chip, go: () => tryFeature(f), isNew: NEWEST.includes(f) })),
          ...SCENARIOS.filter((s) => !s.hidden).map((s) => ({ id: s.id, chip: s.chip, go: () => play(s) })),
        ]}
      />
    </div>
  );
}
