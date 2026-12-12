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
import { keyNames, terminalKey } from "../main/terminal/keys";
import { cycleTab, moveTab, tabForKey, tabTitle } from "../main/terminal/tabs";
import { ruleInk, tabInk } from "./term-ink";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string; cwd: string };
type Init = { platform: string; home: string; restore: { titles: string[]; active: number } | null; maxTabs: number };
type CommandEvent = { type: "start" | "end"; id: string; exit: number | null; command: string; caught?: boolean };
type DuckState = "drawing" | "ready" | "idle";
type Bridge = {
  platform: string;
  init: () => Promise<Init>;
  start: (size: { cols: number; rows: number }, opts?: { restore?: number; like?: string }) => Promise<Started>;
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
  onLayout: (cb: (layout: { panel: number }) => void) => () => void;
  openCaught: (commandId: string) => void;
  onCatch: (cb: (id: string, ev: { id: string; state: DuckState }) => void) => () => void;
  onKey: (cb: (key: string) => void) => () => void;
  readClipboard: () => Promise<string>;
  writeClipboard: (text: string) => void;
  writeSelection: (text: string) => void;
  open: (url: string) => void;
};
const api = (window as unknown as { watTerm: Bridge }).watTerm;
const mac = api.platform === "darwin";
const keys = keyNames(mac);

/** wat's ink and paper, at night: the page is ink, the text chalk, the cursor the duck's yellow. */
const theme: ITheme = {
  background: "#141413",
  foreground: "#e9e7dd",
  cursor: "#ffc928",
  cursorAccent: "#141413",
  selectionBackground: "#ffc92847",
  selectionInactiveBackground: "#ffc92826",
  scrollbarSliderBackground: "#e9e7dd22",
  scrollbarSliderHoverBackground: "#e9e7dd3a",
  scrollbarSliderActiveBackground: "#e9e7dd55",
  black: "#201f1d",
  red: "#ff7a66",
  green: "#6fcf97",
  yellow: "#ffc928",
  blue: "#8aa2ff",
  magenta: "#d9a0e6",
  cyan: "#7fd1c7",
  white: "#d4d2c8",
  brightBlack: "#77756d",
  brightRed: "#ff9d8c",
  brightGreen: "#93e0b2",
  brightYellow: "#ffdb6b",
  brightBlue: "#adbdff",
  brightMagenta: "#e8bdf1",
  brightCyan: "#a6e3db",
  brightWhite: "#fbfaf6",
};
const FONT = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace';
const SIZE = 13;

const root = document.documentElement;
const stage = document.getElementById("stage")!;
const host = document.getElementById("terminal")!;
const strip = document.getElementById("tabs")!;

/**
 * A failed command's mark in the gutter: the stroke of red pen beside its prompt and, when wat
 * caught it, the duck. The shell's own mark (in the output) says where; the main process says,
 * a moment before or after, whether it was caught and which command of the log it is.
 */
type Failure = { code: number; spots: Spot[]; entry?: string; state: DuckState };
/** One place a failure is marked: beside its prompt, and, when that has scrolled away by the time it ends, where its output ended. */
type Spot = { deco: IDecoration; el?: HTMLElement; duck?: HTMLButtonElement; tail: boolean };

// ── tabs: each its own shell, its own screen ──
type Tab = {
  /** this page's own number for the tab (its shell's id comes later) */
  key: number;
  pane: HTMLDivElement;
  term: Terminal;
  fit: FitAddon;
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
  heard: { id: string; exit: number; caught: boolean }[];
  /** caught failures by their command's id; the last one is what the duck's key opens */
  ducks: Map<string, Failure>;
  lastCaught: string | null;
  button: HTMLDivElement;
  label: HTMLSpanElement;
};
let tabs: Tab[] = [];
let active: Tab | null = null;
let home = "";
let maxTabs = 12;
let nextKey = 1;
const bySession = new Map<string, Tab>();
let fontSize = SIZE;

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
}

/** The strip is drawn again from the tabs; main hears their order and titles (for the next launch). */
function drawStrip() {
  const many = tabs.length > 1;
  strip.hidden = !many;
  stage.style.setProperty("--strip", many ? "34px" : "0px");
  for (const [i, t] of tabs.entries()) {
    const title = titleOf(t);
    t.label.textContent = title;
    t.button.setAttribute("aria-selected", String(t === active));
    t.button.tabIndex = t === active ? 0 : -1;
    t.button.dataset.state = t.running !== null ? "running" : t.failed ? "failed" : "idle";
    const state = t.running !== null ? `running ${t.running}` : t.failed ? `last command failed (exit ${t.lastExit})` : "";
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
  if (focus && root.dataset.watPanel !== "open") t.term.focus();
}

function makeTab(remembered = ""): Tab {
  const pane = document.createElement("div");
  pane.className = "pane";
  host.append(pane);
  const term = new Terminal({
    allowProposedApi: true,
    fontFamily: FONT,
    fontSize,
    lineHeight: 1.3,
    fontWeight: "400",
    fontWeightBold: "700",
    cursorBlink: false,
    cursorStyle: "block",
    cursorInactiveStyle: "outline",
    scrollback: 10_000,
    macOptionClickForcesSelection: true,
    drawBoldTextInBrightColors: false,
    theme,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  // A link in the output opens on Ctrl+click (Cmd+click on a Mac), in the browser: a plain click
  // stays a click in the terminal.
  term.loadAddon(new WebLinksAddon((e, url) => (mac ? e.metaKey : e.ctrlKey) && api.open(url)));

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

  const t: Tab = { key: nextKey++, pane, term, fit, session: null, cwd: "", said: "", remembered, running: null, failed: false, commands: 0, lastCommand: "", lastExit: null, marked: [], heard: [], ducks: new Map(), lastCaught: null, button, label };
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
    if (kind === "A") t.prompt = term.registerMarker(0);
    else if (kind === "D") {
      const code = Number(rest[0]);
      if (Number.isInteger(code) && code !== 0 && code !== 130) {
        const f: Failure = { code, spots: [], state: "idle" };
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
  return t;
}
let dragging: Tab | null = null;

// ── the duck beside a failed command wat caught ──
const DUCK =
  '<svg viewBox="-34 -53 81 57" aria-hidden="true"><path class="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z"/><path class="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z"/><path class="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z"/><circle class="eye" cx="22" cy="-39" r="3.4"/></svg>';
const duckSays = (f: Failure) =>
  f.state === "ready" ? `wat has the fix drawn. Click, or ${keys.fix}` : f.state === "drawing" ? `wat is drawing the fix. Click, or ${keys.fix}` : `wat caught this (exit ${f.code}). Click, or ${keys.fix}`;
/** Put the duck on a caught failure's mark, once the mark is on the page. */
function dress(f: Failure) {
  if (!f.entry) return;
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
function claim(t: Tab, f: Failure, h: { id: string; exit: number; caught: boolean }) {
  if (!h.caught) return;
  f.entry = h.id;
  const told = early.get(h.id);
  if (told) (f.state = told), early.delete(h.id);
  t.ducks.set(h.id, f);
  t.lastCaught = h.id;
  if (t.ducks.size > 60) t.ducks.delete(t.ducks.keys().next().value!);
  dress(f);
  if (t === active) root.dataset.watCaught = h.id;
}
/** how far wat is with a screen, heard before the duck it belongs to was there */
const early = new Map<string, DuckState>();

/** Open one more tab and its shell. The pane is in front while it is measured. */
async function addTab(opts: { restore?: number; like?: string; remembered?: string } = {}): Promise<Tab | null> {
  if (tabs.length >= maxTabs) return null;
  const t = makeTab(opts.remembered);
  tabs.push(t);
  active = t;
  for (const o of tabs) o.pane.hidden = o !== t;
  drawStrip();
  t.term.open(t.pane);
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    t.term.loadAddon(gl);
  } catch {
    /* no WebGL here: xterm draws with the DOM instead */
  }
  refit();
  let s: Started;
  try {
    s = await api.start({ cols: t.term.cols, rows: t.term.rows }, { restore: opts.restore, like: opts.like });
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
  if (t.session) api.close(t.session.id);
  else dropTab(t);
}

// The question before a tab with something running is closed: a line under the strip, two buttons.
let asking: Tab | null = null;
const ask = document.getElementById("ask")!;
function askClose(t: Tab | null) {
  asking = t;
  ask.hidden = !t;
  ask.replaceChildren();
  if (!t) return void (active && root.dataset.watPanel !== "open" && active.term.focus());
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
  if (k.do === "fix") active?.lastCaught && api.openCaught(active.lastCaught);
  else if (k.do === "new-tab") newTab();
  else if (k.do === "close-tab") active && closeTab(active);
  else if (k.do === "tab") {
    const at = tabForKey(tabs.length, k.digit);
    if (at !== null) activate(tabs[at]!);
  } else if (active && tabs.length > 1) activate(tabs[cycleTab(tabs.length, tabs.indexOf(active), k.by)]!);
}
window.addEventListener("keydown", windowKey, true);
api.onKey((key) => key === "close-tab" && active && closeTab(active));
document.getElementById("new-tab")!.addEventListener("click", newTab);
document.getElementById("new-tab")!.title = `New tab (${keys.newTab})`;
strip.prepend(ruleInk(5));

// ── copy and paste ──
const copy = (term: Terminal) => {
  const text = term.getSelection();
  if (text) api.writeClipboard(text);
};
const paste = async (term: Terminal) => {
  const text = await api.readClipboard();
  if (text) term.paste(text);
};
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
    if (key === "0") return zoom(SIZE), swallow();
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
    if (key === "0") return zoom(SIZE), swallow();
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
api.onLayout(({ panel }) => {
  stage.style.setProperty("--panel", `${Math.max(0, Math.round(panel))}px`);
  root.dataset.watPanel = panel > 0 ? "open" : "closed";
  if (!panel && !asking) active?.term.focus();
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
  tabs: () => tabs.map((t) => ({ id: t.session?.id ?? null, title: titleOf(t), cwd: t.cwd, state: t.button.dataset.state, active: t === active, caught: t.lastCaught, ducks: [...t.ducks].map(([id, f]) => ({ id, state: f.state, shown: f.spots.some((x) => !!x.duck?.isConnected) })) })),
  get term() { return active?.term; },
  get session() { return active?.session ?? null; },
};

async function main() {
  // The font first: xterm measures its cells once, and must measure the real one.
  const [init] = await Promise.all([
    api.init(),
    Promise.race([
      Promise.all([document.fonts.load(`400 ${SIZE}px "JetBrains Mono Variable"`), document.fonts.load(`700 ${SIZE}px "JetBrains Mono Variable"`), document.fonts.load(`italic 400 ${SIZE}px "JetBrains Mono Variable"`)]),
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
      if (asking === t) askClose(null);
      if (t.failed) {
        const h = { id: ev.id, exit: ev.exit!, caught: !!ev.caught };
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
  window.addEventListener("focus", () => root.dataset.watPanel !== "open" && !asking && active?.term.focus());
  root.dataset.watReady = "1";
}
void main();
