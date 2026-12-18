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
import { errorSpan, findLinks, pathCandidates, type TermLink } from "../main/terminal/links";
import { cwdFromOsc7 } from "../main/terminal/marks";
import { remembered as rememberClosed, replayText, screenLines, type ClosedTab } from "../main/terminal/closed";
import { cycleTab, moveTab, tabForKey, tabTitle } from "../main/terminal/tabs";
import { lookOf, mix, WAT_THEME, type TermLook } from "../main/terminal/themes";
import { DEFAULT_PREFS } from "../main/terminal/prefs";
import { ruleInk, stroke, svg, tabInk } from "./term-ink";
import { mountServices, type Chip, type ChipAction } from "./term-services";
import { mountUpdateNote } from "./term-update";
import { mountStatus, statusWords, tabSeen } from "./term-status";
import { mountPalette } from "./palette";
import { mountDrop, pasteInto } from "./term-drop";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string; cwd: string };
/** The window's frame (chrome.ts): whose buttons are where, full screen or not, how far the traffic lights reach. */
type Chrome = { kind: ChromeKind; fullscreen: boolean; lights: number };
type Init = { platform: string; home: string; restore: { titles: string[]; active: number } | null; maxTabs: number; chrome: Chrome; look: TermLook };
type CommandEvent = { type: "start" | "end"; id: string; exit: number | null; command: string; caught?: boolean; errorLine?: string };
type DuckState = "drawing" | "ready" | "idle";
/** A clone that ended well, read: what the duck beside it says, and whether it squeaked. */
type CloneRead = { id: string; says: string; loud: boolean; n: number };
type Bridge = {
  platform: string;
  init: () => Promise<Init>;
  start: (size: { cols: number; rows: number }, opts?: { restore?: number; like?: string; cwd?: string }) => Promise<Started>;
  close: (id: string) => void;
  active: (id: string) => void;
  tabs: (list: { id: string; title: string }[]) => void;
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
  onFront: (cb: (id: string) => void) => () => void;
  onKey: (cb: (key: string) => void) => () => void;
  onServices: (cb: (chips: Chip[]) => void) => () => void;
  service: (id: string, action: ChipAction) => void;
  recent: () => Promise<string[]>;
  ask: (id: string, question: string | null) => void;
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

/**
 * A failed command's mark in the gutter: the stroke of red pen beside its prompt and, when wat
 * caught it, the duck. The shell's own mark (in the output) says where; the main process says,
 * a moment before or after, whether it was caught and which command of the log it is.
 */
type Failure = {
  code: number; spots: Spot[]; entry?: string; caught?: boolean; state: DuckState;
  /** its output, from its prompt to where it ended, and the line of it that says what went wrong (a link) */
  from?: IMarker; to?: IMarker; line?: string;
};
/** One place a failure is marked: beside its prompt, and, when that has scrolled away by the time it ends, where its output ended. */
type Spot = { deco: IDecoration; el?: HTMLElement; duck?: HTMLButtonElement; tail: boolean };

// ── tabs: each its own shell, its own screen ──
type Tab = {
  /** this page's own number for the tab (its shell's id comes later) */
  key: number;
  pane: HTMLDivElement;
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
  button: HTMLDivElement;
  label: HTMLSpanElement;
};
let tabs: Tab[] = [];
let active: Tab | null = null;
let home = "";
let maxTabs = 12;
let nextKey = 1;
const bySession = new Map<string, Tab>();
/** the size the settings say, and the size now (the zoom keys change it for this window only) */
let baseSize = look.fontSize;
let fontSize = baseSize;

const titleOf = (t: Tab) => (t.cwd ? tabTitle(t.cwd, home) : t.remembered || t.said || "shell");
const where = (t: Tab) => (home && (t.cwd === home || t.cwd.startsWith(home + "/")) ? "~" + t.cwd.slice(home.length) : t.cwd);

/** The window's title, and what the checks read: all about the tab in front. */
function reflect() {
  const t = active;
  document.title = t ? t.said || (t.cwd ? `${where(t)} — wat` : "wat") : "wat";
  const d = root.dataset;
  d.watTabs = String(tabs.length);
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
  for (const [i, t] of tabs.entries()) {
    const title = titleOf(t);
    t.label.textContent = title;
    t.button.setAttribute("aria-selected", String(t === active));
    t.button.tabIndex = t === active ? 0 : -1;
    t.button.dataset.state = t.running !== null ? "running" : t.failed ? "failed" : "idle";
    const state = statusWords(t.button) || (t.running !== null ? `running ${t.running}` : t.failed ? `last command failed (exit ${t.lastExit})` : "");
    t.button.title = [t.cwd ? where(t) : title, state, i < 8 ? keys.tab.replace("1–9", String(i + 1)) : ""].filter(Boolean).join(" · ");
    t.button.setAttribute("aria-label", [title, state].filter(Boolean).join(", "));
    if (strip.children[i] !== t.button) strip.insertBefore(t.button, strip.children[i] ?? null);
  }
  api.tabs(tabs.filter((t) => t.session).map((t) => ({ id: t.session!.id, title: titleOf(t) })));
  reflect();
  refitSoon();
}

function activate(t: Tab, focus = true) {
  if (!tabs.includes(t)) return;
  if (active !== t) {
    askClose(null);
    active = t;
    for (const o of tabs) o.pane.hidden = o !== t;
    if (t.session) api.active(t.session.id);
    drawStrip();
    refit();
  }
  tabSeen(t.session?.id ?? null);
  if (focus && root.dataset.watPanel !== "open") t.term.focus();
}

function makeTab(remembered = ""): Tab {
  const pane = document.createElement("div");
  pane.className = "pane";
  host.append(pane);
  const term = new Terminal({
    allowProposedApi: true,
    fontSize,
    fontWeight: "400",
    fontWeightBold: "700",
    cursorInactiveStyle: "outline",
    scrollback: 10_000,
    macOptionClickForcesSelection: true,
    drawBoldTextInBrightColors: false,
    ...termOptions(look),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  // A link in the output opens on Ctrl+click (Cmd+click on a Mac), in the browser: a plain click
  // stays a click in the terminal.
  term.loadAddon(
    new WebLinksAddon((e, url) => (mac ? e.metaKey : e.ctrlKey) && api.open(url), {
      hover: (_e, _text, at) => hint(term, { x: at.start.x, y: at.start.y }, { x: at.end.x, y: at.end.y }, `${mac ? "⌘" : "Ctrl+"}click to open in your browser`),
      leave: () => hint(term, null),
    }),
  );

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

  const t: Tab = { key: nextKey++, pane, term, fit, gl: null, session: null, cwd: "", said: "", remembered, running: null, failed: false, commands: 0, lastCommand: "", lastExit: null, marked: [], heard: [], failures: [], regions: [], dir: "", files: new Map(), ducks: new Map(), lastCaught: null, okMarks: [], okIds: [], okSeen: 0, okHeard: 0, clones: new Map(), lastClone: null, lastDuck: null, button, label };
  button.dataset.key = String(t.key);
  button.addEventListener("click", (e) => (e.target === x ? closeTab(t) : activate(t)));
  button.addEventListener("auxclick", (e) => e.button === 1 && closeTab(t));
  button.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") activate(t);
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const to = tabs[cycleTab(tabs.length, tabs.indexOf(t), e.key === "ArrowRight" ? 1 : -1)]!;
      activate(to, false);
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

  term.attachCustomKeyEventHandler((e) => termKey(t, e));
  // X11's own way: what is selected can be pasted with the middle button.
  let selecting: number | undefined;
  if (!mac)
    term.onSelectionChange(() => {
      window.clearTimeout(selecting);
      selecting = window.setTimeout(() => term.hasSelection() && api.writeSelection(term.getSelection()), 200);
    });
  term.onResize(({ cols, rows }) => t.session && api.resize(t.session.id, cols, rows));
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

// ── links in the output (links.ts): a port, a pid, a file with a line, a failed command's error line ──
type Cell = { x: number; row: number };
/** The whole line a row belongs to (a long line wraps over several rows), and the cell of each of its characters. */
function lineAt(term: Terminal, row: number): { text: string; cells: Cell[]; first: number; last: number } | null {
  const b = term.buffer.active;
  let first = row;
  while (first > 0 && b.getLine(first)?.isWrapped) first--;
  let last = row;
  while (last + 1 < b.length && b.getLine(last + 1)?.isWrapped) last++;
  if (last - first > 40) return null;
  let text = "";
  const cells: Cell[] = [];
  for (let r = first; r <= last; r++) {
    const line = b.getLine(r);
    if (!line) return null;
    for (let x = 0; x < term.cols; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const chars = cell.getChars() || " ";
      text += chars;
      for (let i = 0; i < chars.length; i++) cells.push({ x, row: r });
    }
  }
  return { text, cells, first, last };
}
const SAYS = {
  port: (l: Extract<TermLink, { kind: "port" }>) => `port ${l.port}: click to see who holds it`,
  pid: (l: Extract<TermLink, { kind: "pid" }>) => `pid ${l.pid}: click to see what it is`,
  path: (l: Extract<TermLink, { kind: "path" }>) => `click to open at line ${l.line} in your editor`,
};
async function linksAt(t: Tab, y: number) {
  const { term } = t;
  // a full-screen program that reads the mouse keeps its clicks
  if (!t.session || term.modes.mouseTrackingMode !== "none") return undefined;
  const at = lineAt(term, y - 1);
  if (!at || !at.text.trim()) return undefined;
  const cwd = [...t.regions].reverse().find((r) => !r.marker.isDisposed && r.marker.line >= 0 && r.marker.line <= at.first)?.cwd ?? (t.dir || t.cwd);
  // Files: only the ones that are there, from the folder the command ran in.
  const now = Date.now();
  const key = (p: string) => `${cwd}\n${p}`;
  const unknown = pathCandidates(at.text).filter((p) => (t.files.get(key(p))?.at ?? 0) < now - 5000).slice(0, 32);
  if (unknown.length && cwd) {
    const there = await api.linksExist(cwd, unknown).catch(() => [] as boolean[]);
    unknown.forEach((p, i) => t.files.set(key(p), { ok: !!there[i], at: now }));
    if (t.files.size > 400) for (const k of [...t.files.keys()].slice(0, 200)) t.files.delete(k);
  }
  type Found = { start: number; end: number; text: string; says: string; go: () => void };
  const found: Found[] = findLinks(at.text, (p) => !!t.files.get(key(p))?.ok).map((l) => ({
    start: l.start, end: l.end, text: l.text,
    says: l.kind === "port" ? SAYS.port(l) : l.kind === "pid" ? SAYS.pid(l) : SAYS.path(l),
    go: () => api.link(t.session!.id, l.kind === "port" ? { kind: "port", port: l.port } : l.kind === "pid" ? { kind: "pid", pid: l.pid } : { kind: "path", cwd, path: l.path, line: l.line, col: l.col }),
  }));
  // The line of a failed command that says what went wrong: wat's fix for it.
  const failed = t.failures.find((f) => f.entry && f.line && f.from && f.to && !f.from.isDisposed && !f.to.isDisposed && f.from.line <= at.first && at.last <= f.to.line);
  const span = failed ? errorSpan(at.text, failed.line!) : null;
  if (failed && span) {
    // (a port or a file inside that line keeps its own link; the rest of the line is the fix's)
    const free = found.every((l) => l.end <= span.start || l.start >= span.end);
    if (free) found.push({ ...span, text: at.text.slice(span.start, span.end), says: "click for wat's fix", go: () => api.openCaught(failed.entry!) });
  }
  return found
    .filter((l) => at.cells[l.start] && at.cells[l.end - 1] && at.cells[l.start]!.row <= y - 1 && at.cells[l.end - 1]!.row >= y - 1)
    .map((l) => {
      const a = at.cells[l.start]!;
      const z = at.cells[l.end - 1]!;
      const range = { start: { x: a.x + 1, y: a.row + 1 }, end: { x: z.x + 1, y: z.row + 1 } };
      const top = () => term.buffer.active.viewportY;
      return {
        range, text: l.text,
        decorations: { pointerCursor: true, underline: false },
        // (a click, not the end of a drag that selected text)
        activate: (e: MouseEvent) => e.button === 0 && !term.hasSelection() && (hint(term, null), l.go()),
        hover: () => hint(term, { x: range.start.x, y: range.start.y - top() }, { x: range.end.x, y: range.end.y - top() }, l.says),
        leave: () => hint(term, null),
      };
    });
}

/**
 * What a link under the pointer looks like: a stroke of the duck's yellow drawn under it by hand,
 * and a line above saying what a click does. `from` and `to` are cells of the visible screen
 * (1-based, inclusive); null takes it away.
 */
let hinted: HTMLElement | null = null;
function hint(term: Terminal, from: { x: number; y: number } | null, to?: { x: number; y: number }, says?: string) {
  hinted?.remove();
  hinted = null;
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  if (!from || !to || !screen) return;
  const w = screen.clientWidth / term.cols;
  const h = screen.clientHeight / term.rows;
  const box = document.createElement("div");
  box.className = "wat-link";
  for (let y = from.y; y <= to.y; y++) {
    const x0 = y === from.y ? from.x : 1;
    const x1 = y === to.y ? to.x : term.cols;
    const width = Math.max(4, (x1 - x0 + 1) * w);
    const points: [number, number][] = [];
    const steps = Math.max(2, Math.round(width / 28));
    for (let i = 0; i <= steps; i++) points.push([(i / steps) * width, 3]);
    const line = svg("under", `0 0 ${width.toFixed(1)} 6`, [{ d: stroke(points, x0 * 31 + y * 7 + Math.round(width), 0.7) }]);
    line.style.cssText = `left:${((x0 - 1) * w).toFixed(1)}px;top:${(y * h - 4).toFixed(1)}px;width:${width.toFixed(1)}px`;
    box.append(line);
  }
  if (says) {
    const tip = document.createElement("div");
    tip.className = "tip";
    tip.textContent = says;
    const above = from.y > 2;
    tip.style.cssText = `left:${Math.max(0, Math.min((from.x - 1) * w, screen.clientWidth - 280)).toFixed(1)}px;${above ? `bottom:${(screen.clientHeight - (from.y - 1) * h + 3).toFixed(1)}px` : `top:${(to.y * h + 6).toFixed(1)}px`}`;
    box.append(tip);
  }
  screen.append(box);
  hinted = box;
}

// ── the duck beside a failed command wat caught ──
const DUCK =
  '<svg viewBox="-34 -53 81 57" aria-hidden="true"><path class="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z"/><path class="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z"/><path class="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z"/><circle class="eye" cx="22" cy="-39" r="3.4"/></svg>';
const duckSays = (f: Failure) =>
  f.state === "ready" ? `wat has the fix drawn. Click, or ${keys.fix}` : f.state === "drawing" ? `wat is drawing the fix. Click, or ${keys.fix}` : `wat caught this (exit ${f.code}). Click, or ${keys.fix}`;
/** Put the duck on a caught failure's mark, once the mark is on the page. */
function dress(f: Failure) {
  if (!f.entry || !f.caught) return;
  for (const spot of f.spots) {
    if (!spot.el) continue;
    if (!spot.duck) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wat-duck";
      b.tabIndex = -1;
      b.innerHTML = DUCK;
      // (a press on the duck is not a press in the terminal: the keys stay where they are until it opens)
      b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
      b.addEventListener("click", (e) => (e.stopPropagation(), f.entry && api.openCaught(f.entry)));
      spot.duck = b;
    }
    if (spot.duck.parentElement !== spot.el) spot.el.append(spot.duck);
    spot.el.classList.add("wat-caught");
    spot.el.dataset.watEntry = f.entry;
    spot.duck.dataset.state = f.state;
    spot.duck.title = duckSays(f);
    spot.duck.setAttribute("aria-label", duckSays(f));
  }
}
/** A mark and the news of its command, matched. */
type Heard = { id: string; exit: number; caught: boolean; line?: string };
function claim(t: Tab, f: Failure, h: Heard) {
  if (!h.caught && !h.line) return;
  f.entry = h.id;
  f.line = h.line;
  f.caught = h.caught;
  if (!h.caught) return;
  const told = early.get(h.id);
  if (told) (f.state = told), early.delete(h.id);
  t.ducks.set(h.id, f);
  t.lastCaught = h.id;
  t.lastDuck = "caught";
  if (t.ducks.size > 60) t.ducks.delete(t.ducks.keys().next().value!);
  dress(f);
  if (t === active) root.dataset.watCaught = h.id;
}
/** how far wat is with a screen, heard before the duck it belongs to was there */
const early = new Map<string, DuckState>();

// ── the duck beside a clone whose new folder runs things on its own, or an agent that changed things ──
/**
 * A clone ended well and wat read the new folder (index.ts): the duck stands beside the clone's
 * prompt, wide-eyed and squeaking when something there starts as soon as the folder is opened or
 * an agent starts in it, calm otherwise. Clicking it, or the fix key, opens what it found.
 * The same duck stands beside a coding agent that stopped, when something it changed deserves a
 * look (wide-eyed for a new script that runs on its own or a key in a file).
 */
function standByClone(t: Tab, read: CloneRead) {
  if (t.clones.has(read.id)) return;
  // (the shell's mark and the log's news of the same command, paired by how many ended well before it)
  const k = t.okIds.find((o) => o.id === read.id)?.k;
  const marker = t.okMarks.find((o) => o.k === k)?.marker;
  if (!marker || marker.isDisposed) return;
  const deco = t.term.registerDecoration({ marker, x: 0, width: 1 });
  if (!deco) return;
  const says = `${read.says} Click, or ${keys.fix}, to see ${read.n === 1 ? "it" : "them"}.`;
  const c: { read: CloneRead; deco: IDecoration; duck?: HTMLButtonElement } = { read, deco };
  t.clones.set(read.id, c);
  if (t.clones.size > 20) {
    const [old] = t.clones.keys();
    t.clones.get(old!)?.deco.dispose();
    t.clones.delete(old!);
  }
  t.lastClone = read.id;
  t.lastDuck = "clone";
  deco.onRender((el) => {
    el.classList.add("wat-cloned");
    el.dataset.watEntry = read.id;
    if (!c.duck) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wat-duck";
      b.tabIndex = -1;
      b.innerHTML = DUCK;
      b.dataset.state = read.loud ? "alert" : "calm";
      b.title = says;
      b.setAttribute("aria-label", says);
      b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
      b.addEventListener("click", (e) => (e.stopPropagation(), api.openClone(read.id)));
      c.duck = b;
    }
    if (c.duck.parentElement !== el) el.append(c.duck);
  });
  deco.onDispose(() => {
    if (t.clones.get(read.id) === c) t.clones.delete(read.id);
    if (t.lastClone === read.id) t.lastClone = null;
  });
  if (read.loud) squeak();
  if (t === active) root.dataset.watCloned = read.id;
}

/** A rubber duck's squeak, made here (no sound file): two short chirps that rise and fall. */
let squeaks = 0;
let audio: AudioContext | null = null;
function squeak() {
  squeaks++;
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const now = audio.currentTime + 0.02;
    for (const [at, low, high] of [[0, 820, 1480], [0.17, 900, 1620]] as const) {
      const o = audio.createOscillator();
      const tone = audio.createBiquadFilter();
      const g = audio.createGain();
      o.type = "square";
      tone.type = "lowpass";
      tone.frequency.value = 3200;
      o.frequency.setValueAtTime(low, now + at);
      o.frequency.exponentialRampToValueAtTime(high, now + at + 0.06);
      o.frequency.exponentialRampToValueAtTime(low * 0.92, now + at + 0.13);
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(0.07, now + at + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.14);
      o.connect(tone).connect(g).connect(audio.destination);
      o.start(now + at);
      o.stop(now + at + 0.15);
    }
  } catch {
    // no sound on this machine: the duck still stands there
  }
}

/**
 * xterm's WebGL renderer, or its DOM one. WebGL draws a solid box behind dim, italic and
 * overlined text whatever the theme's background, so a see-through background is drawn by the DOM.
 */
function renderWith(t: Tab, l: TermLook) {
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

/** Open one more tab and its shell (at `at` in the strip, else last). The pane is in front while it is measured. */
async function addTab(opts: { restore?: number; like?: string; remembered?: string; cwd?: string; replay?: string; at?: number } = {}): Promise<Tab | null> {
  if (tabs.length >= maxTabs) return null;
  const t = makeTab(opts.remembered);
  tabs.splice(Math.min(opts.at ?? tabs.length, tabs.length), 0, t);
  active = t;
  for (const o of tabs) o.pane.hidden = o !== t;
  drawStrip();
  t.term.open(t.pane);
  // (a tab reopened: its old lines, dimmed, before anything its new shell says)
  if (opts.replay) t.term.write(opts.replay);
  renderWith(t, look);
  refit();
  let s: Started;
  try {
    s = await api.start({ cols: t.term.cols, rows: t.term.rows }, { restore: opts.restore, like: opts.like, cwd: opts.cwd });
  } catch {
    dropTab(t);
    return null;
  }
  t.session = s;
  t.cwd = s.cwd;
  bySession.set(s.id, t);
  // (in case the size changed while the shell was starting)
  api.resize(s.id, t.term.cols, t.term.rows);
  if (active === t) api.active(s.id);
  drawStrip();
  if (active === t && root.dataset.watPanel !== "open") t.term.focus();
  return t;
}
const newTab = () => void addTab({ like: active?.session?.id });

// Tabs closed lately (closed.ts), newest first, in this page's memory only.
let closed: ClosedTab[] = [];
/** ⌘⇧T, or the palette's line: the tab closed last, again: a new shell in its folder, its old lines dimmed above. */
function reopen() {
  const c = closed[0];
  if (!c || tabs.length >= maxTabs) return;
  closed = closed.slice(1);
  void addTab({ cwd: c.cwd, remembered: c.title, replay: replayText(c), at: c.at });
}

/** Take a tab off the page (its shell has ended, or never started). */
function dropTab(t: Tab) {
  const at = tabs.indexOf(t);
  if (at < 0) return;
  tabs.splice(at, 1);
  if (t.session) bySession.delete(t.session.id);
  t.button.remove();
  t.term.dispose();
  t.pane.remove();
  if (active === t) {
    active = null;
    askClose(null);
    const next = tabs[Math.min(at, tabs.length - 1)];
    if (next) activate(next);
  }
  drawStrip();
}

/** Close a tab: at once when its shell is idle, after asking when something is still running there. */
function closeTab(t: Tab, sure = false) {
  if (t.running !== null && !sure) return askClose(t);
  askClose(null);
  if (!t.session) return dropTab(t);
  // (what was typed at the prompt was never run: the prompt's line is not kept)
  const lines = screenLines(t.term.buffer.normal);
  closed = rememberClosed(closed, { cwd: t.cwd, title: titleOf(t), lines: t.running === null ? lines.slice(0, -1) : lines, running: t.running, at: tabs.indexOf(t) });
  api.close(t.session.id);
}

// The question before a tab with something running is closed: a line under the strip, two buttons.
let asking: Tab | null = null;
const ask = document.getElementById("ask")!;
function askClose(t: Tab | null) {
  const was = !ask.hidden;
  asking = t;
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
  asking = t;
  ask.hidden = false;
  const said = document.createElement("span");
  said.className = "said";
  const cmd = document.createElement("code");
  cmd.textContent = t.running!.length > 48 ? t.running!.slice(0, 47) + "…" : t.running || "A command";
  said.append(cmd, " is still running here. Closing the tab ends it.");
  const yes = document.createElement("button");
  yes.type = "button";
  yes.className = "yes";
  yes.textContent = "Close the tab";
  yes.addEventListener("click", () => closeTab(t, true));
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
    if (active?.lastDuck === "clone" && active.lastClone) api.openClone(active.lastClone);
    else if (active?.lastCaught) api.openCaught(active.lastCaught);
  }
  else if (k.do === "new-tab") newTab();
  else if (k.do === "reopen") reopen();
  else if (k.do === "close-tab") active && closeTab(active);
  else if (k.do === "tab") {
    const at = tabForKey(tabs.length, k.digit);
    if (at !== null) activate(tabs[at]!);
  } else if (active && tabs.length > 1) activate(tabs[cycleTab(tabs.length, tabs.indexOf(active), k.by)]!);
}
window.addEventListener("keydown", windowKey, true);
api.onKey((key) => key === "close-tab" && active && closeTab(active));
api.onAlert((_id, alert) => {
  root.dataset.watAlerts = String((Number(root.dataset.watAlerts) || 0) + 1);
  root.dataset.watLastAlert = String(alert?.title ?? "").slice(0, 200);
});
api.onFront((id) => {
  const t = tabs.find((o) => o.session?.id === id);
  if (t) activate(t);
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
mountDrop(api, host, () => (active ? { pane: active.pane, term: active.term } : null));
const zoom = (to: number) => {
  fontSize = Math.max(8, Math.min(32, to));
  for (const t of tabs) t.term.options.fontSize = fontSize;
  refit();
};
function termKey(t: Tab, e: KeyboardEvent): boolean {
  if (e.type !== "keydown") return true;
  const { term } = t;
  const key = e.key.toLowerCase();
  const swallow = () => (e.preventDefault(), false);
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

// ── size: the tab in front fits its pane; the others fit when they come forward ──
let fitting: number | undefined;
const refit = () => {
  window.clearTimeout(fitting);
  fitting = undefined;
  const t = active;
  if (!t || !t.term.element || t.pane.clientWidth < 20 || t.pane.clientHeight < 20) return;
  t.fit.fit();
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
/** Linux and Windows: how much of the top-right corner the window's buttons take (Electron draws them over the page). */
function controlsWidth(): number {
  const wco = (navigator as unknown as { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect: () => DOMRect } }).windowControlsOverlay;
  if (!wco?.visible) return 0;
  const r = wco.getTitlebarAreaRect();
  return r.width > 0 ? Math.max(0, Math.round(window.innerWidth - r.x - r.width)) : 0;
}
/** The bar: its height, room for the window's buttons, and where it may move the window. Main hears its height. */
function layoutBar() {
  const h = barHeight(chrome.kind, tabs.length, chrome.fullscreen);
  const s = stage.style;
  s.setProperty("--strip", `${h}px`);
  s.setProperty("--lights", `${chrome.lights}px`);
  s.setProperty("--controls", `${controlsWidth()}px`);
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
  s.setProperty("--term-dim", wat ? "#8f8d85" : mix(t.foreground, t.background, 0.58));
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
  for (const t of tabs) {
    Object.assign(t.term.options, termOptions(l));
    t.term.options.fontSize = fontSize;
    renderWith(t, l);
  }
  refit();
}
api.onLook(applyLook);

// ── the services strip: what the tabs have running, along the bottom ──
const services = mountServices({
  el: document.getElementById("services")!,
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
mountStatus({ tabOf: (id) => bySession.get(id) ?? null, activeId: () => active?.session?.id ?? null, redraw: drawStrip });

// ── the palette (palette.ts): everything wat can do; a line asks what `wat ...` typed in this tab would ──
const palette = mountPalette({
  el: document.getElementById("palette")!,
  mac,
  recent: () => api.recent(),
  run: (r) => ("window" in r ? reopen() : "settings" in r ? api.settings() : active?.session && api.ask(active.session.id, r.ask)),
  reopen: () => closed[0]?.title ?? null,
  closed: () => active?.term.focus(),
});

/** For the checks (evals, packaged-e2e): what is on a terminal's screen, as text. */
const text = (t: Tab | null = active) => {
  if (!t) return "";
  const b = t.term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  return lines.join("\n").replace(/\n+$/, "");
};
(window as unknown as { __watTerm: unknown }).__watTerm = {
  text: () => text(),
  textOf: (i: number) => text(tabs[i] ?? null),
  tabs: () => tabs.map((t) => ({ id: t.session?.id ?? null, title: titleOf(t), cwd: t.cwd, state: t.button.dataset.state, agent: t.button.dataset.agent ?? null, tip: t.button.title, active: t === active, caught: t.lastCaught, ducks: [...t.ducks].map(([id, f]) => ({ id, state: f.state, shown: f.spots.some((x) => !!x.duck?.isConnected) })), clones: [...t.clones].map(([id, c]) => ({ id, says: c.read.says, loud: c.read.loud, shown: !!c.duck?.isConnected })) })),
  squeaks: () => squeaks,
  look: () => {
    const o = active?.term.options;
    return { theme: look.theme.id, opacity: look.opacity, font: look.fontFamily, options: o ? { theme: { ...o.theme }, fontFamily: o.fontFamily, fontSize: o.fontSize, lineHeight: o.lineHeight, cursorStyle: o.cursorStyle, cursorBlink: o.cursorBlink, allowTransparency: o.allowTransparency } : null };
  },
  services: () => services.list(),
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
      if (asking === t) askClose(null);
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
    const last = tabs.length === 1;
    dropTab(t);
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
    for (let i = 0; i < again.titles.length; i++) await addTab({ restore: i, remembered: again.titles[i] });
    const front = tabs[Math.min(again.active, tabs.length - 1)];
    if (front) activate(front);
  }
  if (!tabs.length) await addTab();
  window.addEventListener("focus", () => root.dataset.watPanel !== "open" && !asking && !palette.isOpen() && active?.term.focus());
  root.dataset.watReady = "1";
}
void main();
