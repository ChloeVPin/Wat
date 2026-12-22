// wat's terminal page: xterm.js drawing what the user's shells print, one per tab (the shells
// themselves run in the main process, src/main/terminal). This page can reach its shells, the
// clipboard and nothing else.
import "@fontsource-variable/jetbrains-mono/wght.css";
import "@fontsource-variable/jetbrains-mono/wght-italic.css";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import { Terminal, type IDecoration, type IMarker, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { barHeight, dockTop, type ChromeKind } from "../main/terminal/chrome";
import { keyNames, terminalKey } from "../main/terminal/keys";
import { cwdFromOsc7 } from "../main/terminal/marks";
import { remembered as rememberClosed, replayText, screenLines, type ClosedTab } from "../main/terminal/closed";
import { canSplit, clampRatio, closePane, mapTree, nextPane, panesIn, rectsOf, splitPane, type Direction, type PaneTree, type Split } from "../main/terminal/panes";
import type { SavedPane } from "../main/terminal/tabs";
import { cycleTab, moveTab, tabForKey, tabTitle } from "../main/terminal/tabs";
import { dimOf, lookOf, mix, WAT_THEME, type TermLook } from "../main/terminal/themes";
import { DEFAULT_PREFS } from "../main/terminal/prefs";
import { ruleInk, tabInk } from "./term-ink";
import { mountServices, type Chip, type ChipAction } from "./term-services";
import { mountPeek, type Peeked, type Restarted } from "./term-peek";
import { mountUpdateNote } from "./term-update";
import { mountStatus, statusWords, tabSeen } from "./term-status";
import { mountPalette } from "./palette";
import { mountDrop, pasteInto } from "./term-drop";
import { makeDucks, type CloneRead, type DuckState, type Failure, type Heard, type Spot } from "./term-ducks";
import { makeLinks } from "./term-links";
import { askAboutSelection } from "./term-ask";
import { makeRestore, type Bring } from "./term-restore";
import { mountFind } from "./term-find";
import { mountMenu } from "./term-menu";
import { lineKey } from "../main/terminal/line-keys";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string; cwd: string };
/** The window's frame (chrome.ts): whose buttons are where, full screen or not, how far the traffic lights reach. */
type Chrome = { kind: ChromeKind; fullscreen: boolean; lights: number };
type Init = { platform: string; home: string; restore: { titles: string[]; active: number; panes?: (PaneTree<SavedPane> | null)[]; screens?: (string | null)[] } | null; maxTabs: number; chrome: Chrome; look: TermLook };
type CommandEvent = { type: "start" | "end"; id: string; exit: number | null; command: string; caught?: boolean; errorLine?: string };
type Bridge = {
  platform: string;
  init: () => Promise<Init>;
  start: (size: { cols: number; rows: number }, opts?: { restore?: number; like?: string; cwd?: string; screen?: string }) => Promise<Started>;
  screen: (id: string) => Promise<unknown>;
  keepScreens: (list: { id: string; text: string; cols: number; rows: number; at: number }[]) => void;
  keepScreensNow: (list: { id: string; text: string; cols: number; rows: number; at: number }[]) => void;
  close: (id: string) => void;
  active: (id: string) => void;
  tabs: (list: { id: string; title: string; panes?: PaneTree<string> }[]) => void;
  write: (id: string, data: string) => void;
  resize: (id: string, cols: number, rows: number) => void;
  ack: (id: string, chars: number) => void;
  onData: (cb: (id: string, chunk: string) => void) => () => void;
  onExit: (cb: (id: string, code: number) => void) => () => void;
  onCwd: (cb: (id: string, cwd: string) => void) => () => void;
  onCommand: (cb: (id: string, ev: CommandEvent) => void) => () => void;
  onLayout: (cb: (layout: { panel: number; slideIn?: number; slideOut?: number }) => void) => () => void;
  onChrome: (cb: (chrome: Chrome) => void) => () => void;
  onLook: (cb: (look: TermLook) => void) => () => void;
  bar: (height: number) => void;
  linksExist: (cwd: string, paths: string[]) => Promise<boolean[]>;
  link: (id: string, link: { kind: "port"; port: number } | { kind: "pid"; pid: number } | { kind: "path"; cwd: string; path: string; line: number; col: number | null }) => void;
  openCaught: (commandId: string) => void;
  onCatch: (cb: (id: string, ev: { id: string; state: DuckState }) => void) => () => void;
  openClone: (commandId: string) => void;
  onClone: (cb: (id: string, ev: CloneRead) => void) => () => void;
  onAlert: (cb: (id: string, alert: { title: string }) => void) => () => void;
  onFront: (cb: (id: string, keys?: boolean) => void) => () => void;
  onKey: (cb: (key: string) => void) => () => void;
  onServices: (cb: (chips: Chip[]) => void) => () => void;
  service: (id: string, action: ChipAction) => void;
  servicePeek: (id: string) => Promise<Peeked | null>;
  serviceAsk: (id: string) => void;
  serviceRestart: (id: string) => Promise<Restarted>;
  recent: () => Promise<string[]>;
  ask: (id: string, question: string | null) => void;
  askAbout: (id: string, text: string, cwd: string) => void;
  settings: () => void;
  readClipboard: () => Promise<string>;
  pastePicture: () => Promise<string | null>;
  pathOf: (file: File) => string;
  writeClipboard: (text: string) => void;
  writeSelection: (text: string) => void;
  open: (url: string) => void;
};
const api = (window as unknown as { watTerm: Bridge }).watTerm;
const mac = api.platform === "darwin";
const keys = keyNames(mac);
const { linksAt, hint } = makeLinks(api);
const { dress, claim, early, standByClone, squeaks } = makeDucks({ api, keys, front: (t) => t === active });

// ── how it looks (themes.ts, prefs.ts): wat's ink by default, the person's theme, font and cursor once main says ──
/** wat's own font, and what stands in for a font that isn't installed */
const FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';
let look: TermLook = lookOf(DEFAULT_PREFS, false);
const fontOf = (l: TermLook) => (l.fontFamily ? `"${l.fontFamily}", ${FONT}` : FONT);
const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
/** xterm's colours for a look. See-through: xterm draws no background of its own, the page's shows. */
function themeFor(l: TermLook): ITheme {
  const t = l.theme;
  const sel = t.selection.length === 9 ? t.selection : t.selection + "cc";
  return {
    background: l.opacity < 1 ? t.background + "00" : t.background,
    foreground: t.foreground,
    cursor: t.cursor,
    cursorAccent: t.cursorAccent,
    selectionBackground: sel,
    selectionInactiveBackground: sel.slice(0, 7) + (t.id === WAT_THEME.id ? "26" : "66"),
    scrollbarSliderBackground: t.foreground + "22",
    scrollbarSliderHoverBackground: t.foreground + "3a",
    scrollbarSliderActiveBackground: t.foreground + "55",
    ...Object.fromEntries(ANSI.map((name, i) => [name, t.palette[i]])),
  };
}
/** What xterm takes from a look. */
const termOptions = (l: TermLook) => ({ theme: themeFor(l), fontFamily: fontOf(l), lineHeight: l.lineHeight, cursorStyle: l.cursorStyle, cursorBlink: l.cursorBlink, allowTransparency: l.opacity < 1 });

const root = document.documentElement;
const stage = document.getElementById("stage")!;
const host = document.getElementById("terminal")!;
const strip = document.getElementById("tabs")!;


// ── tabs and their panes (panes.ts): each pane its own shell, its own screen; a tab is one pane or several ──
type Pane = {
  /** this page's own number for the pane (its shell's id comes later) */
  key: number;
  /** the pane, and the box in it that xterm draws in (the pane's padding is a gutter for the duck) */
  el: HTMLDivElement;
  box: HTMLDivElement;
  term: Terminal;
  fit: FitAddon;
  /** xterm's WebGL renderer, while it draws this tab (else its DOM one) */
  gl: WebglAddon | null;
  session: Started | null;
  cwd: string;
  /** what the shell set as its title */
  said: string;
  /** what the tab was called when it was last open, until its shell says where it is */
  remembered: string;
  running: string | null;
  failed: boolean;
  commands: number;
  lastCommand: string;
  lastExit: number | null;
  prompt?: IMarker;
  /** failed commands the shell has marked, not yet matched with the news of how they ended, and the other way round */
  marked: Failure[];
  heard: Heard[];
  /** the last failed commands, for their error lines */
  failures: Failure[];
  /** where each command's output starts, and the folder it ran in (a file it names is looked for there) */
  regions: { marker: IMarker; cwd: string }[];
  /** the folder the shell last said it is in, as this page read it from the output itself */
  dir: string;
  /** whether files the output named are there: asked once, kept a few seconds */
  files: Map<string, { ok: boolean; at: number }>;
  /** caught failures by their command's id; the last one is what the duck's key opens */
  ducks: Map<string, Failure>;
  lastCaught: string | null;
  /** commands that ended well, in order: their prompt's place (from the shell's mark) and their id (from the log), paired by count */
  okMarks: { k: number; marker: IMarker }[];
  okIds: { k: number; id: string }[];
  okSeen: number;
  okHeard: number;
  /** clones read, by their command's id: the duck beside each */
  clones: Map<string, { read: CloneRead; deco: IDecoration; duck?: HTMLButtonElement }>;
  lastClone: string | null;
  /** which duck the fix key opens: the last one to appear */
  lastDuck: "caught" | "clone" | null;
  /** the dim line under a screen brought back (term-restore.ts): only what is below it is this shell's output */
  floor?: IMarker;
  tab: Tab;
};
type Tab = {
  key: number;
  /** where its panes are laid out (in #terminal; hidden while another tab is in front) */
  el: HTMLDivElement;
  root: PaneTree<Pane>;
  /** the pane in front in this tab: what its button says, where the keys go when it comes forward */
  focus: Pane;
  button: HTMLDivElement;
  label: HTMLSpanElement;
};
let tabs: Tab[] = [];
/** the pane in front, in the tab in front */
let active: Pane | null = null;
const allPanes = () => tabs.flatMap((t) => panesIn(t.root));
// ── what each pane showed, kept for the next launch and brought back (term-restore.ts) ──
const restore = makeRestore({ api, panes: allPanes });
let home = "";
let maxTabs = 12;
let nextKey = 1;
const bySession = new Map<string, Pane>();
/** the size the settings say, and the size now (the zoom keys change it for this window only) */
let baseSize = look.fontSize;
let fontSize = baseSize;

const titleOf = (t: Pane) => (t.cwd ? tabTitle(t.cwd, home) : t.remembered || t.said || "shell");
const where = (t: Pane) => (home && (t.cwd === home || t.cwd.startsWith(home + "/")) ? "~" + t.cwd.slice(home.length) : t.cwd);

/** The window's title, and what the checks read: all about the tab in front. */
function reflect() {
  const t = active;
  document.title = t ? t.said || (t.cwd ? `${where(t)} — wat` : "wat") : "wat";
  const d = root.dataset;
  d.watTabs = String(tabs.length);
  d.watPanes = String(t ? panesIn(t.tab.root).length : 0);
  if (!t) return;
  if (t.session) d.watShell = t.session.shell;
  if (t.running === null) delete d.watRunning;
  else d.watRunning = t.running;
  d.watCommands = String(t.commands);
  d.watLastCommand = t.lastCommand;
  d.watLastExit = t.lastExit === null ? "" : String(t.lastExit);
  d.watCaught = t.lastCaught ?? "";
  d.watPrompt = t.prompt ? "1" : "";
}

/** The strip is drawn again from the tabs; main hears their order and titles (for the next launch). */
function drawStrip() {
  const many = tabs.length > 1;
  strip.hidden = !many;
  layoutBar();
  for (const [i, tab] of tabs.entries()) {
    const t = tab.focus;
    // (the tab says what its pane in front says; it is running while any of its panes is)
    const busy = panesIn(tab.root).find((o) => o.running !== null)?.running ?? null;
    const title = titleOf(t);
    tab.label.textContent = title;
    tab.button.setAttribute("aria-selected", String(tab === active?.tab));
    tab.button.tabIndex = tab === active?.tab ? 0 : -1;
    tab.button.dataset.state = busy !== null ? "running" : t.failed ? "failed" : "idle";
    const state = statusWords(tab.button) || (busy !== null ? `running ${busy}` : t.failed ? `last command failed (exit ${t.lastExit})` : "");
    tab.button.title = [t.cwd ? where(t) : title, state, i < 8 ? keys.tab.replace("1–9", String(i + 1)) : ""].filter(Boolean).join(" · ");
    tab.button.setAttribute("aria-label", [title, state].filter(Boolean).join(", "));
    if (strip.children[i] !== tab.button) strip.insertBefore(tab.button, strip.children[i] ?? null);
  }
  api.tabs(tabs.filter((t) => t.focus.session).map((t) => ({ id: t.focus.session!.id, title: titleOf(t.focus), ...("split" in t.root ? { panes: mapTree(t.root, (p) => p.session?.id ?? "") } : {}) })));
  reflect();
  refitSoon();
}

/** Bring a pane forward: its tab in front, the keys to it. */
function activate(t: Pane, focus = true) {
  if (!tabs.includes(t.tab) || !panesIn(t.tab.root).includes(t)) return;
  if (active !== t) {
    if (asking && asking.p !== t) askClose(null);
    active = t;
    t.tab.focus = t;
    for (const o of tabs) o.el.hidden = o !== t.tab;
    for (const o of panesIn(t.tab.root)) o.el.classList.toggle("focused", o === t);
    if (t.session) api.active(t.session.id);
    drawStrip();
    refit();
  }
  tabSeen(t.session?.id ?? null);
  if (focus && root.dataset.watPanel !== "open") t.term.focus();
}

function makeTab(remembered = ""): Tab {
  const el = document.createElement("div");
  el.className = "tab-panes";
  host.append(el);
  const button = document.createElement("div");
  button.className = "tab";
  button.setAttribute("role", "tab");
  button.draggable = true;
  const dot = document.createElement("span");
  dot.className = "dot";
  const label = document.createElement("span");
  label.className = "name";
  const x = document.createElement("button");
  x.type = "button";
  x.className = "x";
  x.tabIndex = -1;
  x.textContent = "×";
  x.setAttribute("aria-label", "Close tab");
  x.title = `Close tab (${keys.closeTab})`;
  button.append(tabInk(nextKey * 13), dot, label, x);

  const t = { key: nextKey++, el, button, label } as Tab;
  t.focus = makePane(t, remembered);
  t.root = { pane: t.focus };
  button.dataset.key = String(t.key);
  button.addEventListener("click", (e) => (e.target === x ? closeTab(t) : activate(t.focus)));
  button.addEventListener("auxclick", (e) => e.button === 1 && closeTab(t));
  button.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") activate(t.focus);
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const to = tabs[cycleTab(tabs.length, tabs.indexOf(t), e.key === "ArrowRight" ? 1 : -1)]!;
      activate(to.focus, false);
      to.button.focus();
    } else return;
    e.preventDefault();
  });
  // dragged onto another tab, it takes that tab's place
  button.addEventListener("dragstart", (e) => {
    dragging = t;
    e.dataTransfer?.setData("text/plain", "");
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    button.classList.add("dragging");
  });
  button.addEventListener("dragend", () => {
    dragging = null;
    button.classList.remove("dragging");
  });
  button.addEventListener("dragover", (e) => {
    if (!dragging || dragging === t) return;
    e.preventDefault();
    const from = tabs.indexOf(dragging);
    const to = tabs.indexOf(t);
    if (from < 0 || to < 0) return;
    tabs = moveTab(tabs, from, to);
    drawStrip();
  });
  button.addEventListener("drop", (e) => e.preventDefault());
  return t;
}

function makePane(tab: Tab, remembered = ""): Pane {
  const el = document.createElement("div");
  el.className = "pane";
  const box = document.createElement("div");
  box.className = "pane-box";
  el.append(box);
  const term = new Terminal({
    allowProposedApi: true,
    fontSize,
    fontWeight: "400",
    fontWeightBold: "700",
    cursorInactiveStyle: "outline",
    scrollback: 10_000,
    macOptionClickForcesSelection: true,
    rightClickSelectsWord: true,
    drawBoldTextInBrightColors: false,
    ...termOptions(look),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  // A link in the output opens on Ctrl+click (Cmd+click on a Mac), in the browser: a plain click
  // stays a click in the terminal. (Not one in a screen brought back: its line is known from the hover.)
  let webAt = 0;
  term.loadAddon(
    new WebLinksAddon((e, url) => (mac ? e.metaKey : e.ctrlKey) && restore.live(t, webAt) && api.open(url), {
      hover: (_e, _text, at) => restore.live(t, (webAt = at.start.y - 1)) && hint(term, { x: at.start.x, y: at.start.y }, { x: at.end.x, y: at.end.y }, `${mac ? "⌘" : "Ctrl+"}click to open in your browser`),
      leave: () => hint(term, null),
    }),
  );

  const t: Pane = { key: nextKey++, el, box, term, fit, gl: null, session: null, cwd: "", said: "", remembered, running: null, failed: false, commands: 0, lastCommand: "", lastExit: null, marked: [], heard: [], failures: [], regions: [], dir: "", files: new Map(), ducks: new Map(), lastCaught: null, okMarks: [], okIds: [], okSeen: 0, okHeard: 0, clones: new Map(), lastClone: null, lastDuck: null, tab };
  term.attachCustomKeyEventHandler((e) => termKey(t, e));
  restore.watch(t);
  // X11's own way: what is selected can be pasted with the middle button.
  let selecting: number | undefined;
  if (!mac)
    term.onSelectionChange(() => {
      window.clearTimeout(selecting);
      selecting = window.setTimeout(() => term.hasSelection() && api.writeSelection(term.getSelection()), 200);
    });
  // (a selection is kept as rows, and a reflow moves the lines under it: one that no longer covers what was selected goes)
  let wide = term.cols;
  term.onResize(({ cols, rows }) => (cols !== wide && term.hasSelection() && term.clearSelection(), (wide = cols), t.session && api.resize(t.session.id, cols, rows)));
  term.onData((d) => t.session && api.write(t.session.id, d));
  term.onBinary((d) => t.session && api.write(t.session.id, d));
  term.onTitleChange((said) => ((t.said = said.trim().slice(0, 200)), t === active && reflect()));

  // The shell's marks: a failed command gets a stroke of red pen beside its prompt.
  term.parser.registerOscHandler(133, (data) => {
    const [kind, ...rest] = data.split(";");
    if (!t.session || !rest.includes(`aid=${t.session.nonce}`)) return false;
    if (kind === "A") {
      const first = !t.prompt;
      t.prompt = term.registerMarker(0);
      // (the shell has read its startup files and is at its first prompt: what is typed now is typed there)
      if (first && t === active) reflect();
    } else if (kind === "C") {
      const marker = term.registerMarker(0);
      if (marker) t.regions.push({ marker, cwd: t.dir || t.cwd });
      if (t.regions.length > 300) t.regions.shift()?.marker.dispose();
    } else if (kind === "D") {
      const code = Number(rest[0]);
      if (code === 0 && t.prompt && !t.prompt.isDisposed && rest[0] !== "") {
        if (t.okMarks.push({ k: ++t.okSeen, marker: t.prompt }) > 12) t.okMarks.shift();
      }
      if (Number.isInteger(code) && code !== 0 && code !== 130) {
        const f: Failure = { code, spots: [], state: "idle", from: t.prompt, to: term.registerMarker(0) };
        if (t.failures.push(f) > 30) t.failures.shift();
        const mark = (marker: IMarker | undefined, tail: boolean) => {
          const deco = marker && !marker.isDisposed ? term.registerDecoration({ marker, x: 0, width: 1 }) : undefined;
          if (!deco) return;
          const spot: Spot = { deco, tail };
          f.spots.push(spot);
          deco.onRender((el) => {
            el.classList.add(tail ? "wat-failed-tail" : "wat-failed");
            if (!tail) el.title = `exit ${code}`;
            spot.el = el;
            dress(f);
          });
          deco.onDispose(() => {
            f.spots = f.spots.filter((x) => x !== spot);
            if (!f.spots.length && f.entry) t.ducks.delete(f.entry);
          });
        };
        mark(t.prompt, false);
        // A long failure has pushed its own prompt off the top: the duck also stands where the output ended.
        const b = term.buffer.active;
        if (t.prompt && !t.prompt.isDisposed && t.prompt.line < b.baseY) mark(term.registerMarker(b.cursorX === 0 && b.cursorY > 0 ? -1 : 0), true);
        const at = t.heard.findIndex((h) => h.exit === code);
        if (at >= 0) claim(t, f, t.heard.splice(at, 1)[0]!);
        else if (t.marked.push(f) > 8) t.marked.shift();
      }
      t.prompt = undefined;
    }
    return false;
  });
  term.parser.registerOscHandler(7, (data) => {
    const dir = cwdFromOsc7(data);
    if (dir) t.dir = dir;
    return false;
  });
  term.registerLinkProvider({ provideLinks: (y, done) => void linksAt(t, y).then(done, () => done(undefined)) });
  return t;
}
let dragging: Tab | null = null;

/**
 * xterm's WebGL renderer, or its DOM one. WebGL draws a solid box behind dim, italic and
 * overlined text whatever the theme's background, so a see-through background is drawn by the DOM.
 */
function renderWith(t: Pane, l: TermLook) {
  const want = l.opacity >= 1;
  if (want && !t.gl) {
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => {
        gl.dispose();
        if (t.gl === gl) t.gl = null;
      });
      t.term.loadAddon(gl);
      t.gl = gl;
    } catch {
      /* no WebGL here: xterm draws with the DOM instead */
    }
  } else if (!want && t.gl) {
    t.gl.dispose();
    t.gl = null;
  }
}

// ── laying a tab's panes out: nested rows and columns, a line between two halves that drags ──
const MIN_PANE = { right: 220, down: 90 };
function layout(t: Tab) {
  const rects = rectsOf(t.root);
  const build = (n: PaneTree<Pane>): HTMLElement => {
    if ("pane" in n) {
      const r = rects.get(n.pane)!;
      n.pane.el.classList.toggle("inner-x", r.x > 0);
      n.pane.el.classList.toggle("inner-y", r.y > 0);
      return n.pane.el;
    }
    const box = document.createElement("div");
    box.className = "split";
    box.dataset.dir = n.split;
    const a = build(n.a);
    const b = build(n.b);
    const size = () => ((a.style.flex = `${n.ratio} 1 0`), (b.style.flex = `${1 - n.ratio} 1 0`));
    size();
    const line = document.createElement("div");
    line.className = "divider";
    line.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const move = (ev: PointerEvent) => {
        n.ratio = clampRatio(n.split === "right" ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height);
        size();
        refitSoon();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", () => (window.removeEventListener("pointermove", move), drawStrip()), { once: true });
    });
    box.append(a, line, b);
    return box;
  };
  const top = build(t.root);
  top.style.flex = "";
  t.el.replaceChildren(top);
  t.el.dataset.split = "split" in t.root ? "1" : "";
  for (const o of panesIn(t.root)) o.el.classList.toggle("focused", o === t.focus);
}

/** A pane's shell: started (in a remembered tab's folder, the folder of the pane `like`, or `cwd`), drawn, told its size. */
async function startPane(t: Pane, opts: { restore?: number; like?: string; cwd?: string; replay?: string } & Bring): Promise<boolean> {
  t.term.open(t.box);
  // (clicked, or a file dropped on it: this pane is in front)
  t.term.textarea?.addEventListener("focus", () => active !== t && activate(t, false));
  // (a tab reopened: its old lines, dimmed, before anything its new shell says)
  if (opts.replay) t.term.write(opts.replay);
  // (a tab brought back, or reopened: what it showed, a dim line, then its new shell)
  await restore.bring(t, opts);
  renderWith(t, look);
  refit();
  let s: Started;
  try {
    s = await api.start({ cols: t.term.cols, rows: t.term.rows }, { restore: opts.restore, like: opts.like, cwd: opts.cwd, screen: opts.screen });
  } catch {
    dropPane(t);
    return false;
  }
  t.session = s;
  t.cwd = s.cwd;
  bySession.set(s.id, t);
  // (in case the size changed while the shell was starting)
  api.resize(s.id, t.term.cols, t.term.rows);
  if (active === t) api.active(s.id);
  drawStrip();
  if (active === t && root.dataset.watPanel !== "open") t.term.focus();
  return true;
}

/** Open one more tab and its shell (at `at` in the strip, else last); a remembered split tab with its panes. */
async function addTab(opts: { restore?: number; like?: string; remembered?: string; cwd?: string; replay?: string; at?: number; panes?: PaneTree<SavedPane> } & Bring = {}): Promise<Tab | null> {
  const n = opts.panes ? panesIn(opts.panes).length : 1;
  if (allPanes().length + n > maxTabs) return null;
  const t = makeTab(opts.remembered);
  tabs.splice(Math.min(opts.at ?? tabs.length, tabs.length), 0, t);
  // (a split tab: a pane for each saved one, each in its folder; the one in the tab's folder in front)
  const saved = opts.panes ? panesIn(opts.panes) : [];
  if (opts.panes) {
    const made = new Map(saved.map((p, i) => [p, i === 0 ? t.focus : makePane(t, opts.remembered)] as const));
    t.root = mapTree(opts.panes, (p) => made.get(p)!);
    t.focus = made.get(saved.find((p) => p.cwd === opts.cwd) ?? saved[0]!)!;
  }
  active = t.focus;
  for (const o of tabs) o.el.hidden = o !== t;
  layout(t);
  drawStrip();
  if (!opts.panes) return (await startPane(t.focus, opts)) ? t : null;
  const panes = panesIn(t.root);
  for (let i = 0; i < panes.length; i++) await startPane(panes[i]!, { cwd: saved[i]!.cwd, screen: saved[i]!.screen });
  return tabs.includes(t) ? t : null;
}
const newTab = () => void addTab({ like: active?.session?.id });

/** ⌘D / ⌘⇧D (Ctrl+Shift+O / Ctrl+Shift+E elsewhere): the pane in front split in two, the new half a shell in its folder. */
async function split(dir: Split) {
  const p = active;
  if (!p || allPanes().length >= maxTabs || !canSplit(p.tab.root, p)) return;
  // (each half keeps room for a terminal worth having)
  if ((dir === "right" ? p.el.clientWidth : p.el.clientHeight) < 2 * MIN_PANE[dir]) return;
  const t = p.tab;
  const q = makePane(t);
  t.root = splitPane(t.root, p, dir, q);
  active = t.focus = q;
  layout(t);
  drawStrip();
  await startPane(q, { like: p.session?.id });
}
/** To the pane that way, in the tab in front. */
function toPane(dir: Direction) {
  const q = active && nextPane(active.tab.root, active, dir);
  if (q) activate(q);
}

// Tabs closed lately (closed.ts), newest first, in this page's memory only.
let closed: ClosedTab[] = [];
/** ⌘⇧T, or the palette's line: the tab closed last, again: a new shell in its folder, what it showed above. */
function reopen() {
  const c = closed[0];
  if (!c || allPanes().length >= maxTabs) return;
  closed = closed.slice(1);
  void addTab({ cwd: c.cwd, remembered: c.title, at: c.at, ...(c.screen ? { shown: { screen: c.screen, note: replayText({ lines: [], running: c.running }) } } : { replay: replayText(c) }) });
}

/** Take a pane off the page (its shell has ended, or never started): the other half of its split takes its place. */
function dropPane(p: Pane) {
  const t = p.tab;
  // (the pane beside it comes forward)
  const near = (["left", "up", "right", "down"] as const).map((d) => nextPane(t.root, p, d)).find(Boolean) ?? null;
  const rest = closePane(t.root, p);
  if (p.session) bySession.delete(p.session.id);
  p.term.dispose();
  p.el.remove();
  if (asking?.p === p) askClose(null);
  if (!rest) return dropTab(t);
  t.root = rest;
  if (t.focus === p) t.focus = near ?? panesIn(rest)[0]!;
  layout(t);
  if (active === p) {
    active = null;
    activate(t.focus);
  } else drawStrip();
}

/** Take a tab off the page, once its last pane is gone. */
function dropTab(t: Tab) {
  const at = tabs.indexOf(t);
  if (at < 0) return;
  tabs.splice(at, 1);
  t.button.remove();
  t.el.remove();
  if (active?.tab === t) {
    active = null;
    askClose(null);
    const next = tabs[Math.min(at, tabs.length - 1)];
    if (next) activate(next.focus);
  }
  drawStrip();
}

/** Close a tab and every pane in it: at once when they are idle, after asking when something is still running in one. */
function closeTab(t: Tab, sure = false) {
  const panes = panesIn(t.root);
  const busy = panes.find((o) => o.running !== null);
  if (busy && !sure) return askClose(busy, "tab");
  askClose(null);
  const f = t.focus;
  // (what was typed at the prompt was never run: the prompt's line is not kept)
  const lines = screenLines(f.term.buffer.normal);
  if (f.session) closed = rememberClosed(closed, { cwd: f.cwd, title: titleOf(f), lines: f.running === null ? lines.slice(0, -1) : lines, running: f.running, at: tabs.indexOf(t), screen: restore.snapshot(f) ?? undefined });
  for (const p of panes) p.session ? api.close(p.session.id) : dropPane(p);
}
/** ⌘W (Ctrl+Shift+W): the pane in front, and its tab with it when it is the last one. */
function closeFront(sure = false) {
  const p = active;
  if (!p) return;
  if (panesIn(p.tab.root).length === 1) return closeTab(p.tab, sure);
  if (p.running !== null && !sure) return askClose(p, "pane");
  askClose(null);
  if (p.session) api.close(p.session.id);
  else dropPane(p);
}

// The question before a pane or a tab with something running is closed: a line under the strip, two buttons.
let asking: { p: Pane; what: "tab" | "pane" } | null = null;
const ask = document.getElementById("ask")!;
function askClose(t: Pane | null, what: "tab" | "pane" = "tab") {
  const was = !ask.hidden;
  asking = t && { p: t, what };
  ask.hidden = !t;
  ask.replaceChildren();
  if (!t) {
    if (was) {
      stage.style.setProperty("--ask", "0px");
      refit();
    }
    return void (active && root.dataset.watPanel !== "open" && active.term.focus());
  }
  activate(t, false);
  ask.hidden = false;
  const said = document.createElement("span");
  said.className = "said";
  const cmd = document.createElement("code");
  cmd.textContent = t.running!.length > 48 ? t.running!.slice(0, 47) + "…" : t.running || "A command";
  said.append(cmd, ` is still running here. Closing the ${what} ends it.`);
  const yes = document.createElement("button");
  yes.type = "button";
  yes.className = "yes";
  yes.textContent = `Close the ${what}`;
  yes.addEventListener("click", () => (what === "tab" ? closeTab(t.tab, true) : closeFront(true)));
  const no = document.createElement("button");
  no.type = "button";
  no.className = "no";
  no.textContent = "Keep it";
  no.addEventListener("click", () => askClose(null));
  ask.append(said, yes, no);
  stage.style.setProperty("--ask", `${ask.offsetHeight}px`);
  refit();
  yes.focus();
}
ask.addEventListener("keydown", (e) => {
  if (e.key === "Escape") (e.preventDefault(), askClose(null));
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") (e.preventDefault(), (ask.querySelector<HTMLElement>(document.activeElement?.classList.contains("yes") ? ".no" : ".yes"))?.focus());
});

// ── the window's own keys (keys.ts): never the shell's ──
function windowKey(e: KeyboardEvent) {
  const k = terminalKey(e, mac);
  if (!k) return;
  e.preventDefault();
  e.stopPropagation();
  if (k.do === "palette") return palette.toggle();
  palette.close(false);
  if (k.do === "fix") {
    // with lines selected, the key asks about them (term-ask.ts); otherwise it opens the last duck's screen
    if (active && askAboutSelection(api, active)) return;
    if (active?.lastDuck === "clone" && active.lastClone) api.openClone(active.lastClone);
    else if (active?.lastCaught) api.openCaught(active.lastCaught);
  }
  else if (k.do === "new-tab") newTab();
  else if (k.do === "reopen") reopen();
  else if (k.do === "close-tab") closeFront();
  else if (k.do === "split") void split(k.dir);
  else if (k.do === "pane") toPane(k.dir);
  else if (k.do === "find") find.open(active);
  else if (k.do === "find-next") find.step(active, k.by);
  else if (k.do === "tab") {
    const at = tabForKey(tabs.length, k.digit);
    if (at !== null) activate(tabs[at]!.focus);
  } else if (active && tabs.length > 1) activate(tabs[cycleTab(tabs.length, tabs.indexOf(active.tab), k.by)]!.focus);
}
window.addEventListener("keydown", windowKey, true);
api.onKey((key) => key === "close-tab" && closeFront());
api.onAlert((_id, alert) => {
  root.dataset.watAlerts = String((Number(root.dataset.watAlerts) || 0) + 1);
  root.dataset.watLastAlert = String(alert?.title ?? "").slice(0, 200);
});
// (keys: a hand-off to an agent, whose next Enter is the person's own, there; also with the panel open)
api.onFront((id, keys) => {
  const t = bySession.get(id);
  if (t) activate(t);
  if (t && keys === true) t.term.focus();
});
document.getElementById("new-tab")!.addEventListener("click", newTab);
document.getElementById("new-tab")!.title = `New tab (${keys.newTab})`;
strip.prepend(ruleInk(5));

// ── copy and paste ──
const copy = (term: Terminal) => {
  const text = term.getSelection();
  if (text) api.writeClipboard(text);
};
const paste = (term: Terminal) => pasteInto(api, term);
mountDrop(api, host, (at) => {
  const el = at instanceof Element ? at.closest(".pane") : null;
  const p = (el && allPanes().find((o) => o.el === el && !o.tab.el.hidden)) || active;
  return p ? { pane: p.el, term: p.term } : null;
});
const zoom = (to: number) => {
  fontSize = Math.max(8, Math.min(32, to));
  for (const t of allPanes()) t.term.options.fontSize = fontSize;
  refit();
};
function termKey(t: Pane, e: KeyboardEvent): boolean {
  if (e.type !== "keydown") return true;
  const { term } = t;
  const key = e.key.toLowerCase();
  const swallow = () => (e.preventDefault(), false);
  // (the Mac's line keys, line-keys.ts: typed as the shell reads them)
  const line = lineKey(e, mac);
  if (line) return term.input(line), swallow();
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return true;
    if (key === "c") return term.hasSelection() ? (copy(term), swallow()) : true;
    if (key === "v") return void paste(term), swallow();
    if (key === "k") return term.clear(), swallow();
    if (key === "a") return term.selectAll(), swallow();
    if (key === "=" || key === "+") return zoom(fontSize + 1), swallow();
    if (key === "-") return zoom(fontSize - 1), swallow();
    if (key === "0") return zoom(baseSize), swallow();
    return true;
  }
  // Linux: Ctrl+C is the shell's, so copy and paste take Shift, as in every terminal there.
  if (e.ctrlKey && e.shiftKey && !e.altKey) {
    if (key === "c") return copy(term), swallow();
    if (key === "v") return void paste(term), swallow();
    if (key === "a") return term.selectAll(), swallow();
    if (key === "+" || key === "=") return zoom(fontSize + 1), swallow();
  }
  if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === "Insert") return void paste(term), swallow();
  if (e.ctrlKey && !e.shiftKey && !e.altKey) {
    if (e.key === "Insert") return copy(term), swallow();
    if (key === "=" || key === "+") return zoom(fontSize + 1), swallow();
    if (key === "-") return zoom(fontSize - 1), swallow();
    if (key === "0") return zoom(baseSize), swallow();
  }
  return true;
}

// ── size: the panes of the tab in front fit their places; the other tabs' fit when they come forward ──
let fitting: number | undefined;
const refit = () => {
  window.clearTimeout(fitting);
  fitting = undefined;
  for (const t of active ? panesIn(active.tab.root) : []) if (t.term.element && t.box.clientWidth >= 20 && t.box.clientHeight >= 20) t.fit.fit();
};
// (after a pause: a window being dragged, or wat's panel sliding in, settles first)
const refitSoon = () => {
  window.clearTimeout(fitting);
  fitting = window.setTimeout(refit, 70);
};
new ResizeObserver(refitSoon).observe(host);
api.onLayout(({ panel, slideIn, slideOut }) => {
  stage.style.setProperty("--panel", `${Math.max(0, Math.round(panel))}px`);
  // (how long the panel's view slides for: the panel's paper above it, #dock-cap, goes with it)
  if (slideIn !== undefined) root.style.setProperty("--cap-in", `${Math.max(0, slideIn)}ms`);
  if (slideOut !== undefined) root.style.setProperty("--cap-out", `${Math.max(0, slideOut)}ms`);
  root.dataset.watPanel = panel <= 0 ? "closed" : slideOut !== undefined ? "leaving" : "open";
  if (!panel && !asking) active?.term.focus();
});

// ── no title bar (chrome.ts): the bar along the top, and the window's own buttons ──
let chrome: Chrome = { kind: mac ? "mac" : "overlay", fullscreen: false, lights: 0 };
let barSaid = -1;
/** Linux and Windows: how much of each top corner the window's buttons take (Electron draws them over the page; on Linux, on the side the desktop has them). */
function controlsRoom(): { left: number; right: number } {
  const wco = (navigator as unknown as { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect: () => DOMRect } }).windowControlsOverlay;
  if (!wco?.visible) return { left: 0, right: 0 };
  const r = wco.getTitlebarAreaRect();
  return r.width > 0 ? { left: Math.max(0, Math.round(r.x)), right: Math.max(0, Math.round(window.innerWidth - r.x - r.width)) } : { left: 0, right: 0 };
}
/** The bar: its height, room for the window's buttons, and where it may move the window. Main hears its height. */
function layoutBar() {
  const h = barHeight(chrome.kind, tabs.length, chrome.fullscreen);
  const s = stage.style;
  const room = controlsRoom();
  s.setProperty("--strip", `${h}px`);
  s.setProperty("--lights", `${chrome.lights || room.left}px`);
  s.setProperty("--controls", `${room.right}px`);
  // (where the panel's view starts at the top, the bar under it moves nothing)
  s.setProperty("--bar-end", dockTop(chrome.kind, chrome.fullscreen) > 0 ? "0px" : "var(--panel)");
  // (the panel's paper above its view, as high as the view starts down: none on macOS or in full screen)
  s.setProperty("--dock-cap", `${dockTop(chrome.kind, chrome.fullscreen)}px`);
  root.dataset.watBar = String(h);
  if (h !== barSaid) api.bar((barSaid = h));
  band();
}
/** The band under Linux's and Windows' window buttons: solid where they show and the background is see-through (terminal.css). */
function band() {
  root.dataset.watBand = chrome.kind === "overlay" && !chrome.fullscreen && look.opacity < 1 ? "solid" : "";
}
(navigator as unknown as { windowControlsOverlay?: EventTarget }).windowControlsOverlay?.addEventListener("geometrychange", () => layoutBar());
api.onChrome((c) => {
  chrome = c;
  layoutBar();
  refitSoon();
});

/** A look (Settings changed it, or the page just loaded): the page's colours, and every tab's. */
function paint(l: TermLook) {
  const t = l.theme;
  const wat = t.id === WAT_THEME.id;
  const s = root.style;
  const clear = l.opacity < 1;
  s.setProperty("--term-bg", t.background);
  s.setProperty("--term-chalk", t.foreground);
  s.setProperty("--term-dim", wat ? "#8f8d85" : dimOf(t.foreground, t.background));
  s.setProperty("--term-raise", wat ? "#1d1c1a" : mix(t.foreground, t.background, 0.05));
  s.setProperty("--term-tip", wat ? "#232220" : mix(t.foreground, t.background, 0.09));
  s.setProperty("--term-fill", clear ? t.background + Math.round(l.opacity * 255).toString(16).padStart(2, "0") : t.background);
  s.setProperty("--term-cover", clear ? "transparent" : t.background);
  s.colorScheme = t.light ? "light" : "dark";
  const d = root.dataset;
  d.watTheme = t.id;
  d.watOpacity = String(l.opacity);
  d.watFont = l.fontFamily;
}
function applyLook(l: TermLook) {
  const sized = l.fontSize !== look.fontSize;
  look = l;
  paint(l);
  band();
  if (sized) baseSize = fontSize = l.fontSize;
  for (const t of allPanes()) {
    Object.assign(t.term.options, termOptions(l));
    t.term.options.fontSize = fontSize;
    renderWith(t, l);
  }
  refit();
}
api.onLook(applyLook);

// ── the services strip: what the tabs have running, along the bottom ──
const peek = mountPeek({ host: stage, peek: api.servicePeek, ask: api.serviceAsk, restart: api.serviceRestart, closed: () => active?.term.focus() });
const services = mountServices({
  el: document.getElementById("services")!,
  peek,
  resized: (h) => (stage.style.setProperty("--services", `${h}px`), refit()),
  act: (id, action) => api.service(id, action),
  front: (id) => {
    const t = bySession.get(id);
    if (t) activate(t);
  },
  atPrompt: (id) => bySession.get(id)?.running === null,
});
api.onServices((chips) => services.set(chips));

// ── "wat 0.1.7 is out" (term-update.ts): one quiet line at the right of the band along the top ──
mountUpdateNote(stage);
// ── agents tap you (term-status.ts): a duck on a tab whose agent waits on you, a dot on one that is done ──
mountStatus({ tabOf: (id) => bySession.get(id)?.tab ?? null, activeId: () => active?.session?.id ?? null, redraw: drawStrip });

// ── find (term-find.ts) in the pane in front, and the right-click menu (term-menu.ts) on the pane right-clicked ──
const find = mountFind({ mac });
mountMenu({ host, paneAt: (at) => allPanes().find((o) => o.el.contains(at)) ?? null, find: (p) => (activate(p), find.open(p)), split: (p, dir) => (activate(p), void split(dir)), ask: (p) => (activate(p), void askAboutSelection(api, p)) });

// ── the palette (palette.ts): everything wat can do; a line asks what `wat ...` typed in this tab would ──
const palette = mountPalette({
  el: document.getElementById("palette")!,
  mac,
  recent: () => api.recent(),
  panes: true,
  find: true,
  run: (r) => ("window" in r ? (r.window === "find" ? find.open(active) : r.window === "reopen" ? reopen() : void split(r.window === "split-right" ? "right" : "down")) : "settings" in r ? api.settings() : active?.session && api.ask(active.session.id, r.ask)),
  reopen: () => closed[0]?.title ?? null,
  closed: () => active?.term.focus(),
});

/** For the checks (evals, packaged-e2e): what is on a terminal's screen, as text. */
const text = (t: Pane | null = active) => {
  if (!t) return "";
  const b = t.term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n").replace(/\n+$/, "");
};
(window as unknown as { __watTerm: unknown }).__watTerm = {
  text: () => text(),
  textOf: (i: number) => text(tabs[i]?.focus ?? null),
  tabs: () => tabs.map(({ focus: t, button, root: r }) => ({ id: t.session?.id ?? null, title: titleOf(t), cwd: t.cwd, state: button.dataset.state, agent: button.dataset.agent ?? null, tip: button.title, active: t.tab === active?.tab, panes: panesIn(r).length, caught: t.lastCaught, ducks: [...t.ducks].map(([id, f]) => ({ id, state: f.state, shown: f.spots.some((x) => !!x.duck?.isConnected) })), clones: [...t.clones].map(([id, c]) => ({ id, says: c.read.says, loud: c.read.loud, shown: !!c.duck?.isConnected })) })),
  /** the panes of the tab in front: where each is on the page, and its screen */
  panes: () => (active ? panesIn(active.tab.root) : []).map((t) => { const r = t.el.getBoundingClientRect(); return { id: t.session?.id ?? null, cwd: t.cwd, focused: t === active, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), cols: t.term.cols, rows: t.term.rows, text: text(t) }; }),
  squeaks,
  look: () => {
    const o = active?.term.options;
    return { theme: look.theme.id, opacity: look.opacity, font: look.fontFamily, options: o ? { theme: { ...o.theme }, fontFamily: o.fontFamily, fontSize: o.fontSize, lineHeight: o.lineHeight, cursorStyle: o.cursorStyle, cursorBlink: o.cursorBlink, allowTransparency: o.allowTransparency } : null };
  },
  services: () => services.list(),
  peek: () => peek.state(),
  palette: () => palette.view(),
  closed: () => closed.map((c) => ({ cwd: c.cwd, title: c.title, lines: c.lines.length, running: c.running, at: c.at })),
  get term() { return active?.term; },
  get session() { return active?.session ?? null; },
};

async function main() {
  // The font first: xterm measures its cells once, and must measure the real one.
  const asked = api.init().then((init) => {
    // (the colours at once, before the font is in)
    chrome = init.chrome;
    applyLook(init.look);
    layoutBar();
    return init;
  });
  const [init] = await Promise.all([
    asked,
    Promise.race([
      Promise.all([document.fonts.load(`400 13px "JetBrains Mono Variable"`), document.fonts.load(`700 13px "JetBrains Mono Variable"`), document.fonts.load(`italic 400 13px "JetBrains Mono Variable"`)]),
      new Promise((r) => setTimeout(r, 1500)),
    ]).catch(() => {}),
  ]);
  home = init.home;
  maxTabs = init.maxTabs;
  api.onData((id, chunk) => {
    const t = bySession.get(id);
    // (a shell that has gone still has its last words acknowledged)
    if (t) t.term.write(chunk, () => api.ack(id, chunk.length));
    else api.ack(id, chunk.length);
  });
  api.onCwd((id, dir) => {
    const t = bySession.get(id);
    if (!t) return;
    t.cwd = dir;
    drawStrip();
  });
  api.onCommand((id, ev) => {
    const t = bySession.get(id);
    if (!t) return;
    if (ev.type === "start") t.running = ev.command;
    else {
      t.running = null;
      t.commands++;
      t.lastCommand = ev.command;
      t.lastExit = ev.exit;
      t.failed = ev.exit !== null && ev.exit !== 0 && ev.exit !== 130;
      if (ev.exit === 0 && t.okIds.push({ k: ++t.okHeard, id: ev.id }) > 12) t.okIds.shift();
      if (asking?.p === t) askClose(null);
      if (t.failed) {
        const h: Heard = { id: ev.id, exit: ev.exit!, caught: !!ev.caught, line: ev.errorLine };
        const at = t.marked.findIndex((f) => f.code === h.exit);
        if (at >= 0) claim(t, t.marked.splice(at, 1)[0]!, h);
        else if (t.heard.push(h) > 8) t.heard.shift();
      }
    }
    drawStrip();
  });
  api.onCatch((id, ev) => {
    const t = bySession.get(id);
    const f = t?.ducks.get(ev.id);
    if (!t) return;
    if (!f) return void early.set(ev.id, ev.state), void (early.size > 20 && early.delete(early.keys().next().value!));
    f.state = ev.state;
    dress(f);
  });
  api.onClone((id, read) => {
    const t = bySession.get(id);
    if (t) standByClone(t, read);
  });
  api.onExit((id, code) => {
    const t = bySession.get(id);
    if (!t) return;
    const last = allPanes().length === 1;
    dropPane(t);
    if (!last) return;
    // (the window closes with its last shell; this shows only if it can't)
    const p = document.createElement("p");
    p.id = "gone";
    p.textContent = `The shell ended${code ? ` (exit ${code})` : ""}.`;
    stage.append(p);
  });
  // Last launch's tabs, each in its folder; else one.
  const again = init.restore;
  if (again && again.titles.length) {
    for (let i = 0; i < again.titles.length; i++) {
      const panes = again.panes?.[i];
      await addTab(panes ? { panes, remembered: again.titles[i], cwd: undefined } : { restore: i, remembered: again.titles[i], screen: again.screens?.[i] ?? undefined });
    }
    const front = tabs[Math.min(again.active, tabs.length - 1)];
    if (front) activate(front.focus);
  }
  if (!tabs.length) await addTab();
  window.addEventListener("focus", () => root.dataset.watPanel !== "open" && !asking && !palette.isOpen() && !find.isOpen() && !peek.isOpen() && active?.term.focus());
  root.dataset.watReady = "1";
}
void main();
