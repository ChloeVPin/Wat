/**
 * wat's terminal window: a dark terminal, and wat's panel on its right edge when it is called.
 *
 * Two pages share the window and nothing else. The terminal page (src/renderer/terminal.ts,
 * preload term.ts) can talk to its shell and to nothing more. The panel is the same page the
 * floating panel shows, in a view of its own with the panel's preload: it can name wat's typed
 * tools and cannot reach the shell. A generated screen is drawn in that view only.
 *
 * Opening the panel grows the window to the right (geometry.ts) and the view slides in over the
 * new room; closing it takes the room back.
 *
 * The window holds several shells, one per tab (tabs.ts). Each is its own pty with its own command
 * log; the page says which one is in front. Which tabs were open, and in which folders, is saved
 * when they change and read back once, at the first window of the next launch.
 *
 * It has no title bar (chrome.ts): the terminal's own background runs to the top edge, and the
 * tab strip, or a slim band with one tab, moves the window. How the terminal looks (its colours,
 * font, cursor, a see-through background) is the person's (prefs.ts, themes.ts), and changes
 * live; the panel keeps its own look.
 */
import { app, BrowserWindow, clipboard, ipcMain, nativeTheme, screen, shell, systemPreferences, WebContentsView, type Rectangle, type WebContents } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writePrivate } from "../private-file";
import { editorStart, resolveShown } from "./editor";
import { collapse, expand, onScreen, panelWidth, type Expansion } from "./geometry";
import type { CommandEntry, LogEvent, SaidEvent } from "./log";
import { barHeight, chromeKind, dockOverlay, dockTop, lightsAt, LIGHTS_WIDTH, overlayOf, seeThrough, windowChrome } from "./chrome";
import { monospaceFonts } from "./fonts";
import type { TerminalPrefs } from "./prefs";
import { lookOf, THEMES, themeOf, WAT_THEME, type TermLook } from "./themes";
import { redactCommand } from "@wat/tools/redact";
import { serviceKeeper, type ServiceAction } from "./services";
import { savePaste } from "./pastes";
import { keepScreens } from "./screens";
import { startSession, type TermSession } from "./session";
import { isProgram, startDir, terminalEnv, userShell } from "./shells";
import { panesIn } from "./panes";
import { MAX_TABS, parseTabs, readStrip, savedStrip, serializeTabs, type SavedWindow, type StripTab } from "./tabs";

const MIN = { width: 420, height: 240 };
const DEFAULT = { width: 900, height: 580 };
/** wat's own terminal ink, the window's colour while its page loads unless another theme is chosen. */
export const TERMINAL_BG = WAT_THEME.background;
const KIND = chromeKind(process.platform);

type Host = {
  /** out/: the preloads, the renderer, the icon */
  dir: string;
  watHome: string;
  /** the app's own data folder: where the open tabs are remembered */
  userData: string;
  prefs: () => TerminalPrefs;
  /** a command started or ended in a tab; what this returns is told to the terminal's page with it */
  onCommand?: (s: TermSession, ev: Extract<LogEvent, { type: "start" | "end" }>) => Record<string, unknown>;
  /** a program in a tab said what it is doing (status.ts), or the tab's shell came back to its prompt; `null`: the tab's shell ended */
  onSaid?: (s: TermSession, ev: SaidEvent | null) => void;
  /** a port or a pid in the output was clicked: the panel shows who that is (reads only) */
  showLocal?: (show: { kind: "port"; port: number } | { kind: "process"; pid: number }) => void;
  /** the duck beside a failed command was clicked, or its key pressed */
  openCaught?: (entryId: string) => boolean;
  /** the duck beside a finished clone was clicked, or its key pressed: the panel shows what the new folder runs on its own */
  openClone?: (entryId: string) => boolean;
  /** the terminal window opened or closed (macOS shows the app in the Dock while it is open) */
  onWindow?: (open: boolean) => void;
  /** the panel in the window was closed (Esc, its close button) */
  onDockClosed?: () => void;
  /** a line of the palette: the panel asks what `wat <question>` typed in this tab would (null: `wat` on its own) */
  ask?: (s: TermSession, question: string | null) => void;
  /** lines selected in a pane, asked about (⌘. with a selection, or the right-click menu) */
  askAbout?: (s: TermSession, text: string, cwd: string) => void;
  /** the palette's Settings line */
  openSettings?: () => void;
  /** the questions asked of the panel lately, newest first, for the palette */
  recent?: () => string[];
};
let host: Host | null = null;
let win: BrowserWindow | null = null;
let view: WebContentsView | null = null;
let viewLoaded = false;
let open = false;
let grown: Expansion | null = null;
/** the window was made transparent (a see-through background asked for when it opened) */
let transparentWin = false;
/** how high the bar along the top is, as the page last said (the tab strip, or the slim band) */
let bar = 0;
/** Windows: the window's background is acrylic (see-through, blurred) */
let acrylic = false;
/**
 * The window's own colour, as last set. Set again only when it changes: on Linux, setting it on a
 * transparent window (even to clear) stops the page from showing under the window's buttons.
 */
let windowBg: string | null = null;
/** macOS: the blur behind the window is on (vibrancy) */
let vibrancy = false;
/** while the window's own resize is animating (macOS), the panel keeps this x */
let pinned: { x: number; until: number } | null = null;
let slide: NodeJS.Timeout | null = null;
const sessions = new Map<string, TermSession>();
/** the session of the tab in front */
let shown: TermSession | null = null;
/** the tabs, left to right, as the page last said (each one's shell in front, and its panes), and what each shell is titled */
let strip: StripTab[] = [];
const titles = new Map<string, string>();
/** shells ended by wat itself (their page loaded again, their window closed): their end closes nothing */
const retired = new Set<string>();
/** last launch's tabs: read once, at this launch's first window, and handed to its page once */
let restoreRead = false;
/** what each pane last showed, kept for the next launch (screens.ts) */
let screens: ReturnType<typeof keepScreens> | null = null;
export const screensSwitched = () => screens?.switched();
let pendingRestore: SavedWindow | null = null;
let restoring: SavedWindow | null = null;

const stateFile = () => path.join(host!.watHome, "terminal.json");
type Saved = { bounds?: Partial<Rectangle>; cwd?: string };
function readState(): Saved {
  try {
    const o = JSON.parse(fs.readFileSync(stateFile(), "utf8")) as Saved;
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}
let saving: NodeJS.Timeout | null = null;
function saveState(now = false) {
  if (saving) clearTimeout(saving);
  saving = null;
  const write = () => {
    saving = null;
    if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return saveCwd();
    // what is remembered is the terminal on its own, without the room the panel added
    const b = grown && open ? collapse(win.getBounds(), grown, MIN.width) : win.getBounds();
    try {
      writePrivate(stateFile(), JSON.stringify({ bounds: b, cwd: shown?.log.cwd || readState().cwd }));
    } catch {
      /* remembered next time */
    }
  };
  if (now) write();
  else saving = setTimeout(write, 400);
}
function saveCwd() {
  const cwd = shown?.log.cwd;
  if (!cwd) return;
  try {
    writePrivate(stateFile(), JSON.stringify({ ...readState(), cwd }));
  } catch {
    /* remembered next time */
  }
}

// ── the tabs that were open (tabs.ts): folders and titles only ──
const tabsFile = () => path.join(host!.userData, "terminal-tabs.json");
const isDir = (p: string) => fs.statSync(p).isDirectory();
function readTabs(): SavedWindow | null {
  if (host!.prefs().freshStart) return null;
  try {
    return parseTabs(fs.readFileSync(tabsFile(), "utf8"), isDir)[0] ?? null;
  } catch {
    return null;
  }
}
/** The open shells in the page's order, tab by tab and pane by pane (a shell the page hasn't listed yet goes last). */
function openTabs(): TermSession[] {
  const order = strip.flatMap((t) => (t.panes ? panesIn(t.panes) : [t.id]));
  const listed = order.map((id) => sessions.get(id)).filter((s): s is TermSession => !!s);
  return [...listed, ...[...sessions.values()].filter((s) => !order.includes(s.id))];
}
let savingTabs: NodeJS.Timeout | null = null;
function saveTabs(now = false) {
  if (savingTabs) clearTimeout(savingTabs);
  savingTabs = null;
  // (the app is quitting and its shells are being ended: what was open is already written down)
  if (ending) return;
  const write = () => {
    savingTabs = null;
    if (!host) return;
    try {
      // (a fresh start remembers nothing)
      if (host.prefs().freshStart) return fs.rmSync(tabsFile(), { force: true });
      const saved = savedStrip(strip, openTabs().map((s) => s.id), (id) => sessions.get(id)?.log.cwd ?? "", (id) => titles.get(id) ?? "", shown?.id ?? null);
      writePrivate(tabsFile(), serializeTabs([saved]));
    } catch {
      /* remembered next time */
    }
  };
  if (now) write();
  else savingTabs = setTimeout(write, 300);
}

const reducedMotion = () => process.platform !== "linux" && !!systemPreferences.getAnimationSettings?.().prefersReducedMotion;
const still = () => process.env.WAT_NO_MOTION === "1" || reducedMotion();

/** Where the shell scripts are: files a shell can read, so never inside app.asar. */
function scriptsDir(): string | null {
  const dir = app.isPackaged ? path.join(process.resourcesPath, "shell") : path.join(host!.dir, "shell");
  return fs.existsSync(path.join(dir, "wat.zsh")) ? dir : null;
}
/** The `wat` command this terminal's `wat` runs: the app's own (packaged), or the checkout's. */
export function cliPath(): string | null {
  const candidates = app.isPackaged ? [path.join(process.resourcesPath, "cli", "wat")] : [process.env.WAT_TERMINAL_CLI ?? "", path.resolve(host!.dir, "../../../packages/cli/bin/wat.mjs")];
  for (const c of candidates) {
    try {
      if (c && fs.statSync(c).isFile()) return c;
    } catch {
      /* the next one */
    }
  }
  return null;
}

// ── the window ──
export function terminalWindow(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}
export const terminalVisible = () => !!terminalWindow()?.isVisible() && !terminalWindow()!.isMinimized();
export const terminalFocused = () => !!terminalWindow()?.isFocused();

function createWindow(): BrowserWindow {
  const saved = onScreen(readState().bounds, screen.getAllDisplays().map((d) => d.workArea), MIN);
  if (!restoreRead) {
    restoreRead = true;
    pendingRestore = readTabs();
    screens?.begin(pendingRestore);
  }
  // No title bar (chrome.ts); see-through when the settings say so as it opens.
  const chrome = windowChrome(process.platform, host!.prefs());
  transparentWin = chrome.transparent;
  acrylic = chrome.options.backgroundMaterial === "acrylic";
  windowBg = chrome.options.backgroundColor ?? null;
  vibrancy = !!chrome.options.vibrancy;
  bar = 0;
  win = new BrowserWindow({
    ...(saved ?? DEFAULT),
    minWidth: MIN.width, minHeight: MIN.height, show: false, title: "wat",
    autoHideMenuBar: true,
    ...chrome.options,
    ...(process.platform === "linux" ? { icon: path.join(host!.dir, "assets", "icon.png") } : {}),
    webPreferences: { preload: path.join(host!.dir, "term-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const w = win;
  if (process.platform !== "darwin") w.removeMenu();
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // A panel opened while the page was still loading (the first run's Settings): the page hears of
  // it once it can, before it measures itself for the shell.
  const tellLayout = () => !w.isDestroyed() && w.webContents.send("term:layout", { panel: open && view ? view.getBounds().width : 0 });
  w.webContents.on("did-finish-load", tellLayout);
  // Full screen: no window buttons to leave room for, and no band with one tab.
  const screenChanged = () => (tellChrome(w), layout(), paintButtons(w));
  w.on("enter-full-screen", screenChanged);
  w.on("leave-full-screen", screenChanged);
  // (the system turned light or dark: the panel follows it, and so do the buttons on its paper)
  const themed = () => open && paintButtons(w);
  nativeTheme.on("updated", themed);
  w.on("closed", () => nativeTheme.off("updated", themed));
  void w.loadFile(path.join(host!.dir, "renderer", "terminal.html"));
  w.once("ready-to-show", () => w.show());
  w.on("resize", () => (layout(), saveState()));
  w.on("move", () => saveState());
  // macOS: the app's menu would take Cmd+W for the whole window. In the terminal it closes a tab
  // (the page asks first when something is still running there).
  w.webContents.on("before-input-event", (e, input) => {
    if (process.platform !== "darwin" || input.type !== "keyDown" || !input.meta || input.control || input.alt || input.shift || input.key.toLowerCase() !== "w") return;
    e.preventDefault();
    w.webContents.send("term:key", "close-tab");
  });
  w.on("close", () => (saveState(true), saveTabs(true)));
  w.on("closed", () => {
    if (slide) clearInterval(slide);
    slide = null;
    if (savingTabs) clearTimeout(savingTabs);
    savingTabs = null;
    for (const s of sessions.values()) (retired.add(s.id), s.kill());
    sessions.clear();
    strip = [];
    titles.clear();
    shown = null;
    win = null;
    view = null;
    viewLoaded = false;
    open = false;
    grown = null;
    bar = 0;
    host?.onWindow?.(false);
  });
  // The panel's page, loaded now so the first `wat` finds it ready.
  createView(w);
  host?.onWindow?.(true);
  return w;
}

/** Show the terminal (opening it if there is none) and give it the keys. */
export function showTerminal(): BrowserWindow {
  const w = terminalWindow() ?? createWindow();
  if (w.isMinimized()) w.restore();
  if (w.webContents.isLoading() && !w.isVisible()) w.once("ready-to-show", () => (w.focus(), w.webContents.focus()));
  else {
    w.show();
    w.focus();
    if (!open) w.webContents.focus();
  }
  return w;
}
export function hideTerminal() {
  terminalWindow()?.hide();
}

// ── the panel, docked in the window ──
function createView(w: BrowserWindow) {
  view = new WebContentsView({
    // (not slowed down while hidden: a failed command's screen is drawn there before it is shown)
    webPreferences: { preload: path.join(host!.dir, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, additionalArguments: ["--wat-docked"] },
  });
  const v = view;
  viewLoaded = false;
  v.setVisible(false);
  // The panel never navigates and never opens windows; generated screens cannot change that.
  v.webContents.on("will-navigate", (e) => e.preventDefault());
  v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  v.webContents.once("did-finish-load", () => (viewLoaded = true));
  // (the page hears whether it is on screen once it has loaded, and each time that changes: showView)
  v.webContents.on("did-finish-load", () => v.webContents.send("wat:shown", open && view === v));
  let revived = 0;
  v.webContents.on("render-process-gone", (_e, d) => {
    if (d.reason === "clean-exit" || v.webContents.isDestroyed() || Date.now() - revived < 10_000) return;
    revived = Date.now();
    v.webContents.reload();
  });
  w.contentView.addChildView(v);
  const top = viewTop(w);
  v.setBounds({ x: 0, y: top, width: panelWidth(w.getContentBounds().width), height: Math.max(0, w.getContentBounds().height - top) });
  void v.webContents.loadFile(path.join(host!.dir, "renderer", "index.html"));
}

/** The panel's view shown or put away, and its page told: out of sight, its loops hold still (renderer/away.ts). */
function showView(v: WebContentsView, on: boolean) {
  v.setVisible(on);
  if (!v.webContents.isDestroyed()) v.webContents.send("wat:shown", on);
}

/** The docked panel's page, for the checks that only it may call the panel's IPC. */
export const dockContents = (): WebContents | null => (view && !view.webContents.isDestroyed() ? view.webContents : null);
export const dockOpen = () => open;
export const dockFocused = () => open && !!dockContents()?.isFocused();

/** Send to the terminal's own page (it hears only about its own shells). */
export function sendToTerminal(channel: string, ...args: unknown[]) {
  const w = terminalWindow();
  if (w && !w.webContents.isDestroyed()) w.webContents.send(channel, ...args);
}

/** Send to the docked panel's page, once it has loaded. */
export function sendToDock(channel: string, payload?: unknown) {
  const wc = dockContents();
  if (!wc) return;
  if (viewLoaded && !wc.isLoading()) wc.send(channel, payload);
  else wc.once("did-finish-load", () => wc.send(channel, payload));
}

/**
 * Where the panel's view starts from the top. Linux and Windows draw the window's own buttons over
 * the top-right corner, over every view: there the panel starts under them, so its own buttons
 * (settings, close) are never covered (chrome.ts).
 */
const viewTop = (w: BrowserWindow) => dockTop(KIND, w.isFullScreen());

function layout() {
  const w = terminalWindow();
  if (!w || !view || !open) return;
  const { width, height } = w.getContentBounds();
  const pw = panelWidth(width);
  const top = viewTop(w);
  if (pinned && Date.now() > pinned.until) pinned = null;
  view.setBounds({ x: pinned ? pinned.x : width - pw, y: top, width: pw, height: Math.max(0, height - top) });
  w.webContents.send("term:layout", { panel: Math.min(pw, width) });
}

/**
 * Open the panel on the window's right edge. `focus: false` (`wat` typed in the terminal) leaves
 * the keys in the terminal, as the floating panel leaves them in yours.
 */
export function openDock({ focus = true }: { focus?: boolean } = {}) {
  const w = showOrKeep();
  if (!view) createView(w);
  const v = view!;
  if (open) {
    if (focus) v.webContents.focus();
    return;
  }
  open = true;
  if (slide) clearInterval(slide);
  slide = null;
  const before = w.getBounds();
  const fixed = w.isMaximized() || w.isFullScreen();
  const work = screen.getDisplayMatching(before).workArea;
  grown = expand(before, work, { fixed });
  const content = w.getContentBounds();
  const finalWidth = content.width + grown.grew;
  const pw = panelWidth(finalWidth);
  const top = viewTop(w);
  const height = Math.max(0, content.height - top);
  const mac = process.platform === "darwin";
  // The terminal's page learns its new right edge first: its text never reflows into room the panel takes.
  // (and how long the view slides in for: the panel's paper above it slides in with it)
  w.webContents.send("term:layout", { panel: pw, slideIn: still() || (mac && grown.grew > 0) ? 0 : OPEN_MS });
  paintButtons(w);
  w.setMinimumSize(Math.min(MIN.width + pw, finalWidth), MIN.height);
  if (grown.grew > 0) {
    if (mac && !still()) {
      // macOS animates the window itself: the panel sits where the new room will be and is uncovered
      pinned = { x: finalWidth - pw, until: Date.now() + 400 };
      v.setBounds({ x: finalWidth - pw, y: top, width: pw, height });
      showView(v, true);
      w.setBounds(grown.bounds, true);
      setTimeout(layout, 420);
    } else w.setBounds(grown.bounds);
  }
  if (!(mac && grown.grew > 0 && !still())) {
    showView(v, true);
    if (still()) v.setBounds({ x: finalWidth - pw, y: top, width: pw, height });
    else slideView(v, finalWidth, finalWidth - pw, top, pw, height, OPEN_MS);
  }
  if (focus) v.webContents.focus();
  saveState();
}

/** Close the panel: the window gets back what opening it added, and the terminal the keys. */
export function closeDock() {
  const w = terminalWindow();
  if (!w || !view || !open) return;
  open = false;
  if (slide) clearInterval(slide);
  slide = null;
  const v = view;
  const e = grown;
  grown = null;
  pinned = null;
  const { width } = w.getContentBounds();
  const { width: pw, y: top, height } = v.getBounds();
  const finish = () => {
    if (open || w.isDestroyed()) return;
    showView(v, false);
    w.setMinimumSize(MIN.width, MIN.height);
    w.webContents.send("term:layout", { panel: 0 });
    paintButtons(w);
    if (e && e.grew > 0 && !w.isMaximized() && !w.isFullScreen()) w.setBounds(collapse(w.getBounds(), e, MIN.width), process.platform === "darwin" && !still());
    saveState();
  };
  w.webContents.focus();
  host?.onDockClosed?.();
  if (still()) return finish();
  if (process.platform === "darwin" && e && e.grew > 0) {
    // the window closes over the panel
    w.setMinimumSize(MIN.width, MIN.height);
    w.webContents.send("term:layout", { panel: 0 });
    w.setBounds(collapse(w.getBounds(), e, MIN.width), true);
    setTimeout(() => !open && !w.isDestroyed() && showView(v, false), 300);
    saveState();
    return;
  }
  // (the panel's paper above the view slides out with it; the terminal keeps its width until the view is gone)
  w.webContents.send("term:layout", { panel: pw, slideOut: CLOSE_MS });
  slideView(v, width - pw, width, top, pw, height, CLOSE_MS, finish);
}

/** How long the panel's view slides in and out for (an ease-out; terminal.css slides the paper above it alike). */
const OPEN_MS = 170;
const CLOSE_MS = 120;

/** Slide the panel's view between two x positions (the window itself doesn't move). */
function slideView(v: WebContentsView, from: number, to: number, y: number, width: number, height: number, ms: number, then?: () => void) {
  const t0 = Date.now();
  v.setBounds({ x: from, y, width, height });
  slide = setInterval(() => {
    const t = Math.min(1, (Date.now() - t0) / ms);
    const eased = 1 - (1 - t) ** 3;
    if (v.webContents.isDestroyed()) {
      clearInterval(slide!);
      slide = null;
      return;
    }
    v.setBounds({ x: Math.round(from + (to - from) * eased), y, width, height });
    if (t >= 1) {
      clearInterval(slide!);
      slide = null;
      then ? then() : layout();
    }
  }, 1000 / 60);
}

// ── the frame and the look (chrome.ts, themes.ts) ──
/** What the page needs to lay out its bar: whose window buttons, and whether it is full screen. */
function chromeState(w: BrowserWindow | null) {
  const fullscreen = !!w && !w.isDestroyed() && w.isFullScreen();
  return { kind: KIND, fullscreen, lights: KIND === "mac" && !fullscreen ? LIGHTS_WIDTH : 0 };
}
function tellChrome(w: BrowserWindow) {
  if (!w.isDestroyed()) w.webContents.send("term:chrome", chromeState(w));
}
/** The look for the settings as they are now, as this window can show it. */
function currentLook(): TermLook {
  const prefs = host!.prefs();
  return lookOf(prefs, !!terminalWindow() && seeThrough(process.platform, transparentWin, prefs));
}
/**
 * Linux and Windows: the window's buttons, in the colours of what they sit on. While the panel is
 * open that is the panel's paper (chrome.ts), by day or at night as the system is; otherwise the
 * terminal's band.
 */
function paintButtons(w: BrowserWindow, t = currentLook().theme) {
  if (KIND !== "overlay" || w.isDestroyed()) return;
  try {
    w.setTitleBarOverlay(open && !w.isFullScreen() ? dockOverlay(nativeTheme.shouldUseDarkColors) : overlayOf(t));
  } catch {
    /* a platform without them */
  }
}

/**
 * The settings changed (Settings): the window and every tab take the new look at once. What the
 * window does itself: its own colour (shown while it resizes), the colours of its buttons
 * (Linux, Windows), the blur behind it (macOS vibrancy, Windows acrylic).
 */
export function applyLook() {
  const w = terminalWindow();
  if (!w || !host) return;
  const prefs = host.prefs();
  const look = currentLook();
  const t = look.theme;
  const clear = look.opacity < 1;
  const paint = (color: string) => {
    if (color !== windowBg) w.setBackgroundColor((windowBg = color));
  };
  try {
    if (process.platform === "darwin") {
      const vibrant = clear && prefs.blur;
      if (vibrant !== vibrancy) w.setVibrancy((vibrancy = vibrant) ? "under-window" : null);
      paint(transparentWin || vibrant ? "#00000000" : t.background);
    } else if (process.platform === "win32") {
      // (acrylic: Windows 11 blurs what shows through, and changes it live; a solid one is the theme's colour)
      if (clear !== acrylic) {
        w.setBackgroundMaterial((acrylic = clear) ? "acrylic" : "none");
        // (acrylic clears the window's colour itself)
        windowBg = null;
      }
      if (!clear) paint(t.background);
      paintButtons(w, t);
    } else {
      // (a transparent window stays clear: the page draws its own background, as solid as it is asked)
      paint(transparentWin ? "#00000000" : t.background);
      paintButtons(w, t);
    }
  } catch {
    /* a platform without one of these: the page's own colours still change */
  }
  w.webContents.send("term:look", look);
}

/**
 * For Settings: the presets, and what this window can show at once. A see-through background is
 * live on Windows, and on macOS with blur; otherwise (and on Linux) the window has to have been
 * opened see-through, and the change shows the next time it opens.
 */
export function terminalLookInfo() {
  const w = terminalWindow();
  const live = (blur: boolean) => !w || seeThrough(process.platform, transparentWin, { blur });
  return {
    platform: process.platform,
    presets: THEMES.map((t) => ({ id: t.id, name: t.name, background: t.background, foreground: t.foreground, cursor: t.cursor, palette: t.palette, light: t.light })),
    custom: (() => {
      const p = host?.prefs();
      if (!p?.colors) return null;
      const t = themeOf({ theme: "custom", colors: p.colors });
      return { id: "custom", name: t.name, background: t.background, foreground: t.foreground, cursor: t.cursor, palette: t.palette, light: t.light };
    })(),
    seeThroughNow: { blur: live(true), solid: live(false) },
    /** blur behind a see-through background is a setting on macOS only (Windows always blurs) */
    blur: process.platform === "darwin",
    /** an X11 desktop needs a compositor for it */
    compositorNeeded: process.platform === "linux" && process.env.XDG_SESSION_TYPE === "x11",
    fonts: monospaceFonts(),
  };
}

function showOrKeep(): BrowserWindow {
  const w = terminalWindow();
  if (w && w.isVisible() && !w.isMinimized()) return w;
  return showTerminal();
}

// ── a file in the output, clicked: the person's editor at that line (editor.ts), else the system's way ──
/** Where a bare editor name is looked for besides PATH (an app opened from the Dock has a short one). */
const EDITOR_DIRS = () => ["/usr/local/bin", "/opt/homebrew/bin", path.join(os.homedir(), ".local/bin"), "/snap/bin", "/usr/bin"];
let lastOpened: { file: string; line: number; col: number | null; with: string; args: string[] } | null = null;
const isFile = async (p: string) => {
  try {
    return (await fs.promises.stat(p)).isFile();
  } catch {
    return false;
  }
};
async function openFile(file: string, line: number, col: number | null) {
  if (!(await isFile(file))) return;
  const start = editorStart(process.env, { path: file, line, col }, isProgram, EDITOR_DIRS());
  lastOpened = { file, line, col, with: start?.name ?? "system", args: start?.args ?? [] };
  if (start) {
    try {
      // the editor's own program, started directly with arguments built in editor.ts: no shell
      const child = spawn(start.bin, start.args, { detached: true, stdio: "ignore", cwd: path.dirname(file), env: terminalEnv(process.env, {}) });
      child.on("error", () => void shell.openPath(file));
      child.unref();
      return;
    } catch {
      /* the system's way instead */
    }
  }
  void shell.openPath(file);
}

// ── sessions ──
export const terminalSession = (id: string): TermSession | null => sessions.get(id) ?? null;
/** The session whose log holds this command (ids are `t_<session>_<n>`). */
export function sessionOfCommand(commandId: string): { session: TermSession; entry: CommandEntry } | null {
  const m = /^t_([0-9a-f]+)_\d+$/.exec(commandId);
  const session = m ? sessions.get(m[1]!) : undefined;
  const entry = session?.log.find(commandId);
  return session && entry ? { session, entry } : null;
}
export const shownSession = (): TermSession | null => shown;
/** The pids of the tabs' shells. */
export const terminalShells = (): number[] => [...sessions.values()].map((s) => s.pid);

/** Every shell that has not been heard to exit yet, whether or not its window is still there. */
const living = new Set<TermSession>();
let ending = false;
export const terminalsLiving = () => living.size;
/**
 * The app is about to quit: what is open is written down for next time, then every shell is ended
 * and waited for. The pty's native side reports each exit back into JavaScript from a thread of its
 * own, and one that lands while the app is being torn down brings the whole process down with an
 * error instead of a clean exit; so no shell is left to end during the teardown.
 */
export async function endTerminals(): Promise<void> {
  if (terminalWindow()) {
    saveState(true);
    saveTabs(true);
  }
  ending = true;
  const all = [...living];
  for (const s of all) retired.add(s.id);
  await Promise.all(all.map((s) => s.end()));
  // (one turn more: the exit of each has now been delivered and handled)
  await new Promise((r) => setImmediate(r));
}

/** A page that loads (again): the shells an earlier load of it started are ended, and it starts over. */
/** The long-running things the tabs started (services.ts), for the strip at the bottom of the page. */
let keeper: ReturnType<typeof serviceKeeper> | null = null;
/** wat's Stop is ending this pid (the panel's confirm): its service is "stopped", not crashed. `false`: it didn't after all. */
export const serviceKilled = (pid: number, yes: boolean) => keeper?.killed(pid, yes);

function init() {
  keeper?.reset();
  for (const s of sessions.values()) (retired.add(s.id), s.kill());
  sessions.clear();
  strip = [];
  titles.clear();
  shown = null;
  restoring = pendingRestore;
  pendingRestore = null;
  return { platform: process.platform, home: os.homedir(), restore: restoring ? { titles: restoring.tabs.map((t) => t.title), active: restoring.active, panes: restoring.tabs.map((t) => t.panes ?? null), screens: restoring.tabs.map((t) => t.screen ?? null) } : null, maxTabs: MAX_TABS, chrome: chromeState(terminalWindow()), look: currentLook() };
}

/**
 * One more shell, for a new tab. Where it starts: a remembered tab's folder (`restore`, by its
 * place in what `init` returned), else the folder of the tab it was opened from (`like`), else
 * where the last terminal was (home on a fresh start).
 */
function start(wc: WebContents, size: { cols?: unknown; rows?: unknown }, opts: { restore?: unknown; like?: unknown; cwd?: unknown; screen?: unknown }) {
  if (sessions.size >= MAX_TABS) throw new Error("too many tabs");
  const remembered = typeof opts.restore === "number" ? restoring?.tabs[opts.restore] : undefined;
  const from = typeof opts.like === "string" ? sessions.get(opts.like)?.log.cwd : undefined;
  // (a tab reopened: the folder it was in, if that is still a folder)
  const asked = typeof opts.cwd === "string" && opts.cwd.length < 4096 ? opts.cwd : undefined;
  const cwd = startDir(remembered?.cwd ?? asked ?? from ?? (host!.prefs().freshStart ? null : readState().cwd));
  const send = (channel: string, ...args: unknown[]) => !wc.isDestroyed() && wc.send(channel, ...args);
  const s = startSession({
    shell: userShell(), scripts: scriptsDir(), cli: cliPath(), cwd, env: process.env,
    cols: size.cols as number, rows: size.rows as number, version: app.getVersion(), locale: app.getLocale(),
    sink: {
      data: (chunk) => send("term:data", s.id, chunk),
      event: (ev: LogEvent) => {
        if (ev.type === "cwd") return saveTabs(), send("term:cwd", s.id, ev.cwd);
        if (ev.type !== "start" && ev.type !== "end") return host?.onSaid?.(s, ev);
        // the window marks a failed command; the command line itself is already on its screen
        const more = host?.onCommand?.(s, ev) ?? {};
        keeper?.changed(s, ev.type === "end" ? ev.entry : undefined);
        send("term:command", s.id, { ...more, type: ev.type, id: ev.entry.id, exit: ev.entry.exitCode, command: ev.entry.command.slice(0, 200) });
      },
      exit: (code) => {
        living.delete(s);
        host?.onSaid?.(s, null);
        if (retired.delete(s.id)) return;
        screens?.gone(s.id);
        sessions.delete(s.id);
        titles.delete(s.id);
        strip = strip.filter((t) => t.id !== s.id);
        if (shown === s) {
          saveCwd();
          shown = null;
        }
        saveTabs();
        keeper?.changed();
        send("term:exit", s.id, code);
        // the last shell ended (`exit`, Ctrl+D): so does its window, as in any terminal
        const w = terminalWindow();
        if (w && w.webContents === wc) setTimeout(() => !w.isDestroyed() && sessions.size === 0 && w.close(), 60);
      },
    },
  });
  sessions.set(s.id, s);
  living.add(s);
  // (a pane brought back: the screen kept for its old shell is its new shell's now)
  screens?.moved(opts.screen, s.id);
  if (remembered) titles.set(s.id, remembered.title);
  shown ??= s;
  saveTabs();
  return { id: s.id, nonce: s.nonce, shell: path.basename(s.shell), integrated: s.kind !== "other", platform: process.platform, home: os.homedir(), cwd };
}

/** The terminal page's own channel: only that page may use it. */
export function initTerminal(h: Host) {
  host = h;
  const fromTerminal = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => {
    const w = terminalWindow();
    return !!w && e.sender === w.webContents;
  };
  const session = (id: unknown) => (typeof id === "string" ? sessions.get(id) : undefined);
  const record = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  screens = keepScreens({ ipc: ipcMain, dir: path.join(h.watHome, "screens"), on: () => h.prefs().restoreScreens && !h.prefs().freshStart, page: (sender) => sender === terminalWindow()?.webContents, live: (id) => sessions.has(id) });
  keeper = serviceKeeper({
    tabs: openTabs,
    send: (chips) => sendToTerminal("term:services", chips),
    home: os.homedir(),
    showLocal: (show) => host?.showLocal?.(show),
    openCaught: (id) => void host?.openCaught?.(id),
    front: (tab) => sendToTerminal("term:front", tab),
    redact: (c) => redactCommand(c).text,
    open: (url) => void shell.openExternal(url),
  });
  // A chip's button in the services strip: the page names the chip and the button, nothing else.
  ipcMain.on("term:service", (e, id: unknown, action: unknown) => {
    if (!fromTerminal(e) || typeof id !== "string" || id.length > 80) return;
    if (action === "open" || action === "stop" || action === "restart" || action === "dismiss" || action === "fix") keeper?.act(id, action as ServiceAction);
  });
  ipcMain.handle("term:init", (e) => {
    if (!fromTerminal(e)) throw new Error("unknown sender");
    return init();
  });
  // How high the bar along the top is now (the tab strip, or the band with one tab): the traffic
  // lights are kept centred on it.
  ipcMain.on("term:bar", (e, height: unknown) => {
    const w = terminalWindow();
    if (!w || !fromTerminal(e) || typeof height !== "number" || !Number.isInteger(height) || height < 0 || height > 64 || height === bar) return;
    bar = height;
    if (process.platform === "darwin" && height > 0) w.setWindowButtonPosition(lightsAt(height));
  });
  ipcMain.handle("term:start", (e, size: unknown, opts: unknown) => {
    if (!fromTerminal(e)) throw new Error("unknown sender");
    const started = start(e.sender, record(size), record(opts));
    e.sender.send("term:layout", { panel: open && view ? view.getBounds().width : 0 });
    return started;
  });
  // A tab was closed: its shell ends (and what it was running with it, as when a terminal closes).
  ipcMain.on("term:close", (e, id: unknown) => {
    if (fromTerminal(e)) session(id)?.kill();
  });
  // Which tab is in front: `wat` from the tray or a question typed in the panel is about that one.
  ipcMain.on("term:active", (e, id: unknown) => {
    const s = fromTerminal(e) ? session(id) : undefined;
    if (!s || s === shown) return;
    shown = s;
    saveTabs();
  });
  // Which of the files a line of output names are really there, from the folder its command ran in
  // (so only those become links). Names in, yes or no out; nothing is read.
  ipcMain.handle("term:links:exist", async (e, cwd: unknown, list: unknown) => {
    if (!fromTerminal(e)) throw new Error("unknown sender");
    if (!Array.isArray(list)) return [];
    return Promise.all(list.slice(0, 32).map((p) => {
      const file = resolveShown(p, cwd, os.homedir());
      return file ? isFile(file) : false;
    }));
  });
  // A link in the output was clicked. A port or a pid: wat's panel shows who that is. A file: the
  // person's editor opens it at that line. Each is checked again here; nothing is typed anywhere.
  ipcMain.on("term:link", (e, id: unknown, link: unknown) => {
    if (!fromTerminal(e) || !session(id)) return;
    const l = record(link);
    const whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
    if (l.kind === "port" && whole(l.port, 1, 65535)) host?.showLocal?.({ kind: "port", port: l.port });
    else if (l.kind === "pid" && whole(l.pid, 1, 99_999_999)) host?.showLocal?.({ kind: "process", pid: l.pid });
    else if (l.kind === "path" && whole(l.line, 1, 9_999_999)) {
      const file = resolveShown(l.path, l.cwd, os.homedir());
      if (file) void openFile(file, l.line, whole(l.col, 1, 99_999) ? l.col : null);
    }
  });
  // The duck beside a failed command, or its key: the panel opens on that command's screen. Only
  // for a command in one of this window's own logs, and it asks what `wat` typed there would.
  ipcMain.on("term:catch:open", (e, id: unknown) => {
    if (fromTerminal(e) && typeof id === "string" && sessionOfCommand(id)) host?.openCaught?.(id);
  });
  // The duck beside a clone that ended well, or its key: the panel shows what the new folder runs
  // on its own. Only for a clone this window's own logs ran and wat read (index.ts keeps which).
  ipcMain.on("term:clone:open", (e, id: unknown) => {
    if (fromTerminal(e) && typeof id === "string" && sessionOfCommand(id)) host?.openClone?.(id);
  });
  // The palette (renderer/palette.ts): the questions asked lately, and a line picked there, which asks
  // what `wat <question>` typed in that tab would. Nothing is typed into its shell.
  ipcMain.handle("term:palette:recent", (e) => {
    if (!fromTerminal(e)) throw new Error("unknown sender");
    return host?.recent?.() ?? [];
  });
  ipcMain.on("term:palette:ask", (e, id: unknown, question: unknown) => {
    const s = fromTerminal(e) ? session(id) : undefined;
    // eslint-disable-next-line no-control-regex
    const bad = typeof question !== "string" || !question.trim() || question.length > 500 || /[\u0000-\u001f\u007f]/.test(question);
    if (s && (question === null || !bad)) host?.ask?.(s, question === null ? null : (question as string).trim());
  });
  ipcMain.on("term:ask:selection", (e, id: unknown, text: unknown, cwd: unknown) => {
    const s = fromTerminal(e) ? session(id) : undefined;
    if (!s || typeof text !== "string" || !text.trim() || typeof cwd !== "string" || cwd.length > 4096) return;
    // the end of a long selection, as a caught failure keeps the end of its output
    host?.askAbout?.(s, text.length > 8_000 ? text.slice(-8_000) : text, cwd);
  });
  ipcMain.on("term:palette:settings", (e) => {
    if (fromTerminal(e)) host?.openSettings?.();
  });
  // The tabs, left to right, their panes and their titles (remembered for the next launch; see tabs.ts).
  ipcMain.on("term:tabs", (e, list: unknown) => {
    if (!fromTerminal(e)) return;
    strip = readStrip(list, (id) => sessions.has(id));
    for (const t of strip) if (t.title !== null) titles.set(t.id, t.title);
    saveTabs();
  });
  ipcMain.on("term:write", (e, id: unknown, data: unknown) => {
    if (fromTerminal(e) && typeof data === "string") session(id)?.write(data);
  });
  ipcMain.on("term:resize", (e, id: unknown, cols: unknown, rows: unknown) => {
    if (fromTerminal(e)) session(id)?.resize(cols as number, rows as number);
  });
  ipcMain.on("term:ack", (e, id: unknown, chars: unknown) => {
    if (fromTerminal(e)) session(id)?.ack(chars as number);
  });
  ipcMain.handle("term:clipboard:read", (e) => {
    if (!fromTerminal(e)) throw new Error("unknown sender");
    return clipboard.readText();
  });
  // ⌘V / Ctrl+Shift+V with a picture and no text on the clipboard: saved (pastes.ts), its path typed.
  ipcMain.handle("term:clipboard:picture", (e) => {
    if (!fromTerminal(e) || !host) throw new Error("unknown sender");
    return savePaste(path.join(host.watHome, "pastes"), clipboard.readImage());
  });
  ipcMain.on("term:clipboard:write", (e, text: unknown) => {
    if (fromTerminal(e) && typeof text === "string" && text.length <= 5_000_000) clipboard.writeText(text);
  });
  ipcMain.on("term:selection:write", (e, text: unknown) => {
    if (process.platform === "linux" && fromTerminal(e) && typeof text === "string" && text.length <= 5_000_000) clipboard.writeText(text, "selection");
  });
  // A link in the output, on a Ctrl/Cmd+click: web links only, in the user's browser.
  ipcMain.on("term:open", (e, url: unknown) => {
    if (!fromTerminal(e) || typeof url !== "string" || url.length > 2000) return;
    try {
      const u = new URL(url);
      if (u.protocol === "http:" || u.protocol === "https:") void shell.openExternal(u.href);
    } catch {
      /* not a URL */
    }
  });
}

/** For the checks (evals/electron-e2e.cjs): what the terminal's logs hold. */
(globalThis as { __watTerminal?: unknown }).__watTerminal = {
  services: () => keeper?.list() ?? [],
  sessions: () => openTabs().map((s) => ({ id: s.id, pid: s.pid, tty: s.tty, kind: s.kind, cwd: s.log.cwd, busy: s.log.busy, entries: s.log.entries(), active: s === shown, title: titles.get(s.id) ?? "" })),
  tabsFile: () => (host ? tabsFile() : null),
  opened: () => lastOpened,
  dock: () => ({ open, bounds: view && open ? view.getBounds() : null, window: terminalWindow()?.getBounds() ?? null, content: terminalWindow()?.getContentBounds() ?? null }),
  chrome: () => {
    const w = terminalWindow();
    return { ...chromeState(w), transparent: transparentWin, bar, solo: barHeight(KIND, 1, !!w?.isFullScreen()), top: w ? viewTop(w) : null, lightsAt: w && process.platform === "darwin" ? w.getWindowButtonPosition() : null };
  },
  look: () => (host && terminalWindow() ? currentLook() : null),
};
