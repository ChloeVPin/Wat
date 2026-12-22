import { app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, screen, shell, systemPreferences, Tray } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { canReadTrash, clearMarker, fdaUrl, RESUME_FLAG, RESUME_QUESTION, takeMarker, writeMarker } from "./fda";
import { startFdaHelper } from "./fda-helper";
import { createGuardedNodeTools, createNodeTools, findHistory, inRun, passInGuide, passUndo, planUndo, pledgeInGuide, recordToolRun, runUndo, seenSince, inTerminal, typedInGuide } from "@wat/tools/node";
import { matchNote, noteById, segmentsOf } from "@wat/tools/notes";
import { practicable } from "@wat/tools/practice";
import { isMutation, TOOL_NAMES, type ToolImpls } from "@wat/tools/specs";
import { systemPrompt, watGuard } from "@wat/library/prompt";
import { fallbackProgram, repairMessage } from "@wat/library/guard";
import { killAllAgents } from "./ai/acp";
import { answerScreen, forScreens, type HarnessEvent } from "./ai/harness";
import { Providers, type KeyTarget } from "./ai/providers";
import { electronCipher, Secrets } from "./ai/secrets";
import { buildContext, type CliContext } from "./context";
import { lookMode, lookModule, plannedLooks, planReads, ReadCache, readKey, type Planned } from "./prefetch";
import { giveBackRoom, makeRoom } from "./room";
import { clearNotice, nudgeRoute, watchTray } from "./nudge";
import { commandPlan, installCommand } from "./command";
import { GuardDesk, readGuardAsk } from "./guard";
import { agentHome, agentStarted, allRiskFacts, folderAutoruns, guardPlan, hookFile, installGuard, noPlan, recordGuard, repoRoot, runThisPlan, shellQuote, uninstallGuard, whatChanged, type GuardScope } from "@wat/tools/node";
import { isAgentId, type AgentId } from "@wat/tools/agent-hooks";
import { cloneSays, runsLoud } from "@wat/tools/autoruns";
import { clonedFolder } from "./terminal/clone";
import { agentOf } from "./terminal/agentrun";
import { agentSays } from "@wat/tools/changes";
import { remember } from "@wat/tools/palette";
import { RunThisDesk } from "./runthis";
import { saveShareCard, shareWhere, type ShareHost } from "./share";
import { trustSystemCAs } from "./trust";
import { writePrivate } from "./private-file";
import { firstErrorLine } from "@wat/tools/practice";
import { redactCommand } from "@wat/tools/redact";
import { alertText, shouldNotify } from "./terminal/alerts";
import { worthCatching } from "./terminal/catch";
import { isWatLine, pipedInto, printedBy, type CommandEntry, type CommandLog, type LogEvent } from "./terminal/log";
import { startLooks } from "./terminal/looks/ipc";
import { LOOK_KEYS, terminalPrefs, withTerminalPrefs } from "./terminal/prefs";
import { startUpdateCheck, updateAsked, updateSwitched } from "./update-run";
import { gone as tabGone, heard as tabSaid, startAgentTaps } from "./agent-taps";
import { noteChanged, noteEnd, noteTap, startAway } from "./terminal/away-watch";
import { startTermMenu } from "./terminal/menu-ipc";
import { startHandoff } from "./terminal/handoff-ipc";
import { sameTty, type TermSession } from "./terminal/session";
import { applyLook, cliPath, closeDock, dockContents, dockFocused, dockOpen, endTerminals, hideTerminal, initTerminal, openDock, screensSwitched, sendToDock, sendToTerminal, serviceKilled, terminalShells, sessionOfCommand, showTerminal, shownSession, terminalFocused, terminalSession, terminalVisible, terminalWindow, terminalsLiving, terminalLookInfo } from "./terminal/window";

const WAT_HOME = process.env.WAT_HOME || path.join(os.homedir(), ".wat");
const RUNTIME = path.join(WAT_HOME, "runtime.json");
const CONFIG = path.join(WAT_HOME, "config.json");
const SECRETS = path.join(WAT_HOME, "secrets.json");
const WIDTH = 440;

type Config = { hotkey?: string; baseUrl?: string; apiKey?: string; model?: string; roots?: string[]; makeRoom?: boolean; terminal?: unknown };
const readConfig = (): Config => {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  } catch {
    return {};
  }
};

// (wat itself and everything it started are never listed as servers, or stopped)
// Copies go through Electron's own clipboard: no xsel or xclip process left holding it after wat quits.
const copy = (text: string) =>
  clipboard.writeText(text).then(() => clipboard.readText()).then((now) => now === text, () => false);
/**
 * A rerun of a command from wat's own terminal is typed into that terminal: the line the button
 * shows, at the prompt, after the click. While something is still running there, typing would
 * feed it rather than the shell, so the command goes to the clipboard instead and the result says so.
 */
const ownTerminal = {
  find: (id: string) => {
    const hit = sessionOfCommand(id);
    return hit ? { cmd: hit.entry.command } : null;
  },
  send: async (id: string, command: string) => {
    const hit = sessionOfCommand(id);
    if (hit?.session.typeLine(command)) return { ok: true, method: "terminal" as const, message: "Typed into wat's terminal." };
    const why = hit ? "Something is still running in wat's terminal" : "That terminal is closed";
    return (await copy(command))
      ? { ok: true, method: "clipboard" as const, message: `${why}, so the command is on your clipboard. Paste it to run.` }
      : { ok: false, method: "clipboard" as const, message: `${why}. Copy the command and run it yourself.` };
  },
};
const typed = createNodeTools({ own: process.pid, guests: terminalShells, clipboard: copy, terminal: ownTerminal });
const guarded = createGuardedNodeTools({ own: process.pid, guests: terminalShells, clipboard: copy, terminal: ownTerminal });
/** Reads started while the model thinks, for the screen to take (prefetch.ts). WAT_PREFETCH=0 turns it off. */
const reads = new ReadCache();
const PREFETCH = process.env.WAT_PREFETCH !== "0";
/** The real-app e2e checks what was read when, and from where; nothing else does. Tools and arguments only, never answers. */
(globalThis as { __watReads?: unknown }).__watReads = reads.log;
/** Tools for the first look at the context: none answer, so it has only what the CLI sent (the facts). */
const NOT_YET = new Proxy({}, { get: () => () => Promise.reject(new Error("not yet")) }) as ToolImpls;
let win: BrowserWindow | null = null;
/**
 * What `wat` last sent, per panel: the floating one (asked from the user's own terminal) and the
 * one docked in wat's terminal window (asked there, with that terminal's command log).
 */
type Surface = "float" | "dock";
const lastCliOf: Record<Surface, CliContext | null> = { float: null, dock: null };
/** the terminal session the docked panel was last asked from */
let dockSession: string | null = null;
/** the last `wat …` typed in a tab of wat's terminal: which tab, in which folder, when */
let dockAsked: { session: string; cwd: string; at: number } | null = null;
let system = "";
const streams = new Map<string, AbortController>();
/** The questions asked of either panel lately, newest first: the terminal's palette lists them. Kept in memory, never written down. */
let askedLately: string[] = [];
const heard = (question: string | null) => void (question && (askedLately = remember(askedLately, question)));

/* A failure that wat has already fixed must not come back. When an action works while the
 * panel is explaining a failed command (an ask with no question), that history entry is marked
 * handled; a later bare `wat` then shows the machine instead of the old failure. */
const HANDLED = path.join(WAT_HOME, "handled.json");
const explaining: Record<Surface, string | null> = { float: null, dock: null };
const handled = new Set<string>(readJson<string[]>(HANDLED, []));
function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function markHandled(historyId: string) {
  handled.add(historyId);
  const keep = [...handled].slice(-50);
  try {
    writePrivate(HANDLED, JSON.stringify(keep));
  } catch {
    /* in memory is enough for this run */
  }
}

/** Which model answers (an API provider or a signed-in ACP agent); keys stay in this process. Needs app ready. */
let providers: Providers | null = null;
// The OS's CAs are read on the first call, which is as the panel loads (wat:ai:state). On a Mac that
// read is slow and blocks this process, so it must not wait for the first screen or guard question.
const ai = () => (
  trustSystemCAs(), // the OS's CAs too (trust.ts); a no-op after the first call
  (providers ??= new Providers({ configFile: CONFIG, secrets: new Secrets(SECRETS, electronCipher(safeStorage)), clientVersion: app.getVersion() }))
);

/** Where the panel sits: docked to the right edge of the display the pointer is on. */
function dock() {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const margin = 12;
  const width = win?.getBounds().width && win.isVisible() ? win.getBounds().width : WIDTH;
  return { x: workArea.x + workArea.width - width - margin, y: workArea.y + margin, width, height: workArea.height - margin * 2 };
}
const reducedMotion = () => process.platform !== "linux" && !!systemPreferences.getAnimationSettings?.().prefersReducedMotion;
// macOS animates setBounds natively; elsewhere the panel simply appears.
const slides = () => process.platform === "darwin" && !reducedMotion();
const roomWanted = () => process.env.WAT_MAKE_ROOM !== "0" && readConfig().makeRoom !== false;

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH, height: 800, show: false, frame: false, resizable: true, minWidth: 380, maxWidth: 640,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, hasShadow: true,
    // (Linux: square, as the panel has always been there; Electron 43 began rounding them)
    roundedCorners: process.platform !== "linux",
    // `wat` leaves the keys in the terminal (see show): the first click on the panel then has to
    // press what it lands on, not just bring the panel forward (macOS).
    acceptFirstMouse: true,
    ...(process.platform === "darwin" ? { vibrancy: "sidebar" as const, visualEffectState: "active" as const, backgroundColor: "#00000000" } : { backgroundColor: "#171612" }),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The panel never navigates and never opens windows; generated screens cannot change that.
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void win.loadFile(path.join(__dirname, "renderer", "index.html"));
  // (the page hears when it is shown and put away: out of sight, its loops hold still, renderer/away.ts)
  const w = win, tell = () => !w.isDestroyed() && w.webContents.send("wat:shown", w.isVisible());
  w.on("show", tell), w.on("hide", tell), w.webContents.on("did-finish-load", tell);
  // Stay warm: if the renderer ever dies, load it again now rather than when `wat` next needs it
  // (at most once every 10 s, so a renderer that dies on load can't spin).
  let revived = 0;
  win.webContents.on("render-process-gone", (_e, d) => {
    if (d.reason === "clean-exit" || !win || win.isDestroyed() || Date.now() - revived < 10_000) return;
    revived = Date.now();
    win.webContents.reload();
  });
  win.on("closed", () => (win = null));
}

let hiding: NodeJS.Timeout | null = null;
/**
 * Bring the panel in. `focus: false` (an ask from the terminal) leaves the keys where they were: you
 * typed `wat` in a terminal and may still be typing there, so the panel shows without taking focus
 * (macOS keeps the terminal key with showInactive) and nothing you type goes astray into it. You come
 * to it on purpose: a click (it presses what it lands on), or the hotkey, which then focuses it. The
 * hotkey, the tray and settings are asks of the panel itself, and focus it.
 */
function show({ focus = true }: { focus?: boolean } = {}) {
  clearNotice();
  if (!win) createWindow();
  if (hiding) clearTimeout(hiding), (hiding = null);
  const at = dock();
  let focusLater = false;
  if (win!.isVisible()) {
    win!.setBounds(at);
  } else {
    // Slide in from the screen edge while the terminal (if it's in the way) narrows to make room.
    if (slides()) {
      win!.setBounds({ ...at, x: at.x + at.width + 24 });
      win!.showInactive();
      win!.setBounds(at, true);
    } else {
      win!.setBounds(at);
      win!.showInactive();
    }
    // Focused only once the app in front (the terminal to narrow) has been read: focus first and
    // wat itself would be in front (macOS).
    if (roomWanted()) {
      focusLater = focus;
      // (not if it was put away meanwhile: on macOS focus() would bring it back)
      makeRoom(at.x, at.y, at.y + at.height, () => focus && win?.isVisible() && !hiding && win.focus());
    }
  }
  if (focus && !focusLater) win!.focus();
}
function hide() {
  if (!win?.isVisible() || hiding) return;
  guardDesk.closed("float");
  if (roomWanted()) giveBackRoom();
  if (!slides()) return void win.hide();
  const at = win.getBounds();
  win.setBounds({ ...at, x: at.x + at.width + 24 }, true);
  hiding = setTimeout(() => {
    hiding = null;
    win?.hide();
    if (win) win.setBounds(at);
  }, 260);
}
/**
 * The installed `wat` command, when it is ours but out of date: an AppImage replaced in place (the
 * script in ~/.local/bin keeps the old hooks), or an app that moved. Checked once at start; the
 * first time the panel is opened by hand it opens on Settings, where "wat in your terminal" says
 * what Replace would change. Nothing is replaced without that click.
 */
let replaceOffer = false;
function checkCommand() {
  try {
    replaceOffer = app.isPackaged && commandPlan().link.state === "stale";
  } catch {
    replaceOffer = false;
  }
}
/** Opened by hand (tray, hotkey, the app's icon): wat's terminal, with Settings beside it once if the command is stale. */
function showByHand() {
  showTerminal();
  if (!replaceOffer) return;
  replaceOffer = false;
  openSettings("dock");
}
const floating = () => !!win?.isVisible() && !hiding;
/** The tray: puts away whichever of wat is showing (the floating panel first), else shows the terminal. */
const toggle = () => (floating() ? hide() : terminalVisible() ? hideTerminal() : showByHand());
/** `wat toggle` from the user's own terminal: the floating panel, as before. */
const toggleFloating = () => {
  if (floating()) return hide();
  if (!replaceOffer) return show();
  replaceOffer = false;
  openSettings("float");
};
/**
 * The hotkey. A floating panel that is showing: the keys go to it, or it hides if it has them
 * (as before). Otherwise it is the terminal's: shown, or brought forward, or, when it is already
 * in front, the keys go to its panel if that is open without them, else it hides.
 */
const summon = () => {
  if (floating()) return win!.isFocused() ? hide() : win!.focus();
  if (!terminalVisible()) return showByHand();
  if (!terminalFocused()) return void showTerminal();
  if (dockOpen() && !dockFocused()) return openDock({ focus: true });
  hideTerminal();
};

/** The duck in the menu bar (tray on Linux and Windows): click it to show or hide the panel. */
let tray: Tray | null = null;
function createTray() {
  const mac = process.platform === "darwin";
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", mac ? "trayTemplate.png" : "tray.png"));
  if (icon.isEmpty()) return;
  if (mac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  const hotkey = readConfig().hotkey || "Alt+Space";
  const tip = `wat  (${hotkey.replace("Alt", mac ? "⌥" : "Alt").replace("+", "")})`;
  tray.setToolTip(tip);
  watchTray(tray, icon, tip);
  const menu = Menu.buildFromTemplate([
    { label: "Show wat", accelerator: hotkey, click: () => showByHand() },
    { label: "Settings…", click: () => openSettings() },
    { type: "separator" },
    { label: "Quit wat", role: "quit" },
  ]);
  tray.on("click", toggle);
  if (mac) tray.on("right-click", () => tray?.popUpContextMenu(menu));
  // Some Linux trays only ever open a menu, never send a click.
  else tray.setContextMenu(Menu.buildFromTemplate([{ label: "Show or hide wat", click: toggle }, { label: "Settings…", click: () => openSettings() }, { type: "separator" }, { label: "Quit wat", role: "quit" }]));
}

/** The first run: the welcome's few steps beside the terminal, then Settings in their place (Welcome.tsx). */
function openWelcome() {
  openDock();
  sendToDock("wat:welcome");
}

/** Settings (choosing the model): beside the terminal when that is what is open, else in the floating panel. */
function openSettings(where: Surface = terminalVisible() ? "dock" : "float") {
  if (where === "dock") {
    openDock();
    return sendToDock("wat:settings");
  }
  show();
  const send = () => win?.webContents.send("wat:settings");
  if (win?.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
}

// ── CLI bridge: 127.0.0.1 only, random port, bearer token in a 0600 file ──
function startBridge() {
  const token = crypto.randomBytes(32).toString("hex");
  const server = http.createServer((req, res) => {
    const reply = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const given = Buffer.from(req.headers.authorization ?? "");
    const want = Buffer.from(`Bearer ${token}`);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return reply(401, { ok: false });
    if (req.headers.origin) return reply(403, { ok: false }); // browsers are never a client
    if (req.method === "GET" && req.url === "/health") return reply(200, { ok: true });
    if (req.method === "POST" && req.url === "/toggle") {
      // `wat toggle` in wat's own terminal (it sends that terminal's id) is about the panel there.
      let body = "";
      req.on("data", (c) => {
        body += c;
        if (body.length > 2000) req.destroy();
      });
      req.on("end", () => {
        let session: unknown;
        try {
          session = body ? (JSON.parse(body) as { session?: unknown }).session : undefined;
        } catch {
          session = undefined;
        }
        if (typeof session === "string" && terminalSession(session) && terminalVisible()) dockOpen() ? closeDock() : openDock();
        else toggleFloating();
        reply(200, { ok: true });
      });
      return;
    }
    // A command failed in a hooked terminal: the duck in the menu bar shows it noticed (see nudge.ts).
    if (req.method === "POST" && req.url === "/nudge") return nudgeRoute(req, reply, path.join(WAT_HOME, "history.jsonl"), () => !!win?.isVisible());
    if (req.method === "POST" && req.url === "/guard") return guardRoute(req, res, reply);
    if (req.method === "POST" && req.url === "/ask") {
      let body = "";
      req.on("data", (c) => {
        body += c;
        if (body.length > 400_000) req.destroy();
      });
      req.on("end", () => {
        try {
          const { question, context, session } = JSON.parse(body) as { question: string | null; context: CliContext; session?: unknown };
          const q = typeof question === "string" ? question.slice(0, 500) : null;
          if (typeof session === "string") {
            // `wat` typed in wat's own terminal: the panel opens in that window, with that
            // terminal's command log. Anywhere else that carries the id (a tmux pane or another
            // terminal started from it) is not that terminal: the CLI then asks as it always did.
            const s = terminalSession(session);
            if (!s || !terminalWindow() || (s.tty && context?.tty && !sameTty(s.tty, context.tty))) return reply(409, { ok: false, reason: "not wat's terminal" });
            askInTerminal(s, q, context);
            return reply(200, { ok: true, where: "terminal" });
          }
          lastCliOf.float = context;
          heard(q);
          show({ focus: false });
          const send = () => win?.webContents.send("wat:ask", { question: q });
          if (win?.webContents.isLoading()) win.webContents.once("did-finish-load", send);
          else send();
          reply(200, { ok: true });
        } catch {
          reply(400, { ok: false });
        }
      });
      return;
    }
    reply(404, { ok: false });
  });
  server.listen(0, "127.0.0.1", () => {
    const port = (server.address() as { port: number }).port;
    // the token: a fresh 0600 file renamed into place, never written or chmodded through a symlink
    writePrivate(RUNTIME, JSON.stringify({ port, token, pid: process.pid }));
  });
  app.on("will-quit", () => {
    try {
      fs.unlinkSync(RUNTIME);
    } catch {
      /* already gone */
    }
  });
}

/* ── The agent guard (guard.ts) ────────────────────────────────────────────────────────────────
 * `wat guard`, run by a coding agent's hook before a risky command, asks here and waits. The
 * question goes on the panel of the wat terminal the agent runs in (that tab comes to the front),
 * or on the floating panel for an agent in any other terminal. Neither takes the keys: Allow is a
 * click (or its number key, once you have come to the panel), never the key you were already typing.
 */
/** The command that runs this wat's CLI, for a hook or for the agent to type: quoted for a shell. Null when there is none that stays put. */
function watCommand(): string | null {
  if (process.env.WAT_GUARD_SELF) return process.env.WAT_GUARD_SELF;
  // An AppImage's files move with each run: the script Settings wrote in ~/.local/bin is its command.
  if (app.isPackaged && process.env.APPIMAGE) {
    try {
      return commandPlan().link.state === "ours" ? shellQuote(commandPlan().link.path) : null;
    } catch {
      return null;
    }
  }
  const cli = cliPath();
  return cli ? shellQuote(cli) : null;
}
const guardDesk: GuardDesk<Surface> = new GuardDesk<Surface>({
  home: os.homedir(),
  timeoutSec: () => terminalPrefs(readConfig()).guardTimeoutSec,
  wat: watCommand,
  facts: (risks, cwd) => allRiskFacts(risks, cwd, os.homedir()),
  show(view, session) {
    clearNotice();
    if (session && terminalSession(session) && terminalVisible()) {
      sendToTerminal("term:front", session);
      openDock({ focus: false });
      sendToDock("wat:guard", view);
      return "dock";
    }
    show({ focus: false });
    if (!win) return null;
    // (a page still loading asks for the waiting question itself once it is up: wat:guard:current)
    if (!win.webContents.isLoading()) win.webContents.send("wat:guard", view);
    return "float";
  },
  over(where, id, how) {
    if (where === "dock") sendToDock("wat:guard:over", { id, how });
    else win?.webContents.send("wat:guard:over", { id, how });
  },
  // the agents screen's "what the guard asked about today" (~/.wat/guard-log.jsonl, mode 600)
  record(r) {
    void recordGuard(r, os.homedir()).catch(() => {});
  },
});
function guardRoute(req: http.IncomingMessage, res: http.ServerResponse, reply: (code: number, body: unknown) => void) {
  let body = "";
  req.on("data", (c) => {
    body += c;
    if (body.length > 400_000) req.destroy();
  });
  req.on("end", () => {
    let asked: ReturnType<typeof readGuardAsk> = null;
    try {
      asked = readGuardAsk(JSON.parse(body));
    } catch {
      asked = null;
    }
    if (!asked) return reply(400, { ok: false });
    // The agent stopped waiting (killed, or its own timeout): the question comes off the panel.
    const gone = new Promise<void>((r) => res.on("close", () => res.writableFinished || r()));
    void guardDesk.ask(asked, gone).then((a) => res.destroyed || reply(200, { ok: true, ...a }));
  });
}
(globalThis as { __watGuard?: unknown }).__watGuard = () => ({ waiting: guardDesk.waiting(), dock: guardDesk.current("dock"), float: guardDesk.current("float") });

/**
 * `wat` typed in wat's terminal. What the model is told comes from that terminal's command log:
 * the last command that ended there (never wat's own line), where it ran, its exit code and what
 * it printed, already without escape codes and with secrets redacted. Output piped into wat
 * (`cmd 2>&1 | wat`) is the output instead, as from any terminal. The panel opens beside the
 * terminal and the keys stay in the terminal.
 */
function terminalContext(s: TermSession, sent?: CliContext, about?: CommandEntry): CliContext {
  const here = { tty: s.tty, tmuxPane: null, term: "wat" };
  const cwd = (typeof sent?.cwd === "string" && sent.cwd) || about?.cwd || s.log.cwd || os.homedir();
  const piped = sent?.outputSource === "pipe" && typeof sent.output === "string" && sent.output ? sent.output : null;
  const last = about ?? s.log.last();
  const running = s.log.current();
  // Lines selected in the terminal and asked about (⌘. or the right-click menu): those lines are the
  // output, and the command that printed them, when the log still holds it, is the command.
  if (sent?.outputSource === "selection" && typeof sent.output === "string" && sent.output)
    return { historyId: null, cmd: about?.command ?? null, exit: about && !about.running ? about.exitCode : null, cwd, output: sent.output, outputSource: "selection", ...here, at: new Date().toISOString() };
  return piped
    ? { historyId: null, cmd: (running && pipedInto(running.command)) ?? null, exit: null, cwd, output: piped, outputSource: "pipe", ...here, at: new Date().toISOString() }
    : last
      ? { historyId: last.id, cmd: last.command, exit: last.exitCode, cwd, output: last.output || null, outputSource: last.output ? "terminal" : "none", ...here, at: new Date(last.endedAt ?? last.startedAt).toISOString() }
      : { historyId: null, cmd: null, exit: null, cwd, output: null, outputSource: "none", ...here, at: new Date().toISOString() };
}
function askInTerminal(s: TermSession, question: string | null, sent: CliContext | undefined, about?: CommandEntry) {
  heard(question);
  // A bare `wat` after a failure wat already caught: its screen is drawn (or being drawn) behind
  // the terminal, from this same context. Show that one instead of asking twice.
  const last = s.log.last();
  if (question === null && sent?.outputSource !== "pipe" && sent?.outputSource !== "selection" && last && !!last.exitCode && !dockOpen() && drawnFor(last.id) && !handled.has(last.id)) {
    clearNotice();
    return openDock({ focus: false });
  }
  lastCliOf.dock = terminalContext(s, sent, about);
  dockSession = s.id;
  dockAsked = { session: s.id, cwd: typeof sent?.cwd === "string" ? sent.cwd : "", at: Date.now() };
  clearNotice();
  openDock({ focus: false });
  sendToDock("wat:ask", { question });
}

/** What `wat <question>` typed at a tab's prompt sends with it (packages/cli/src/main.ts): the folder, nothing piped. The palette's lines send the same. */
const typedIn = (s: TermSession): CliContext => ({ historyId: null, cmd: null, exit: null, output: null, outputSource: "none", cwd: s.log.cwd, tty: s.tty, tmuxPane: null, term: "wat", at: new Date().toISOString() });

/* ── Auto-catch ────────────────────────────────────────────────────────────────────────────────
 * A command fails in wat's terminal (terminal/catch.ts says which failures count): a duck appears
 * beside its prompt, and its fix screen is drawn at once in the window's panel, which stays
 * hidden. The ask is the one a bare `wat` typed there would make: the same context from the same
 * log entry, through the same stream below, to the same model. Nothing more is ever sent, and
 * with "draw ahead" off (Settings) nothing is sent until the duck is opened.
 *
 * One drawing is kept: the most recent failure's. A command that starts while it is still being
 * drawn cancels it (the screen would be about something already left behind); a finished one
 * stays until the next failure replaces it. The duck, or its key, opens the panel on that screen
 * if it is still the one drawn, and asks afresh otherwise.
 */
/** What the docked panel's page is showing: the stream that drew it, and the log entry a bare ask was about. */
let dockDrawing: { stream: string; entry: string | null; done: boolean } | null = null;
/** the failure wat last caught, per terminal session */
const caughtIn = new Map<string, string>();
let catching: NodeJS.Timeout | null = null;
/** How many screens were asked for ahead of a `wat` (for the checks). */
let drawnAhead = 0;
const drawnFor = (entryId: string) => dockDrawing?.entry === entryId;
const tellDuck = (entryId: string, state: "drawing" | "ready" | "idle" | "fixed") => {
  const hit = sessionOfCommand(entryId);
  if (hit) sendToTerminal("term:catch", hit.session.id, { id: entryId, state });
};
/** Stop a screen that is still being drawn behind the terminal, and take it off the hidden panel. */
function cancelDrawing() {
  if (catching) clearTimeout(catching);
  catching = null;
  const d = dockDrawing;
  if (!d || d.done || dockOpen()) return;
  dockDrawing = null;
  streams.get(d.stream)?.abort();
  sendToDock("wat:drop");
  if (d.entry) tellDuck(d.entry, "idle");
}
/** A command started or ended in one of wat's terminals. What it returns goes to that terminal's page with the event. */
function onTerminalCommand(s: TermSession, ev: Extract<LogEvent, { type: "start" | "end" }>): Record<string, unknown> {
  const entry = ev.entry;
  // (a step of `wat run this` typed into this tab: its screen hears how it went)
  const stepped = runThisDesk.onCommand(s.id, ev);
  if (stepped) sendToDock("wat:runthis:step", stepped);
  if (ev.type === "start") {
    if (!isWatLine(entry.command)) cancelDrawing();
    noteAgentStart(entry);
    return {};
  }
  const prefs = terminalPrefs(readConfig());
  tellFinished(s, entry, prefs);
  noteEnd(s.id, entry, prefs.autoCatch && worthCatching(entry), prefs.notifyAfterSec);
  void checkClone(s, entry, prefs);
  void checkAgent(s, entry, prefs);
  if (!worthCatching(entry)) return {};
  // (its error line is a link in the terminal, whether or not wat catches failures by itself)
  const errorLine = firstErrorLine(entry.output);
  if (!prefs.autoCatch) return { errorLine };
  caughtIn.set(s.id, entry.id);
  // Drawn ahead only where a bare `wat` would have a model to ask, and never over a panel that is open.
  if (prefs.drawAhead && !dockOpen() && ai().resolve().kind !== "none") {
    if (catching) clearTimeout(catching);
    // (a moment first: lines pasted together each end in turn, and only the last is worth drawing)
    catching = setTimeout(() => {
      catching = null;
      if (dockOpen() || caughtIn.get(s.id) !== entry.id || !terminalSession(s.id) || s.log.busy) return;
      drawnAhead++;
      lastCliOf.dock = terminalContext(s, undefined, entry);
      dockSession = s.id;
      dockDrawing = null;
      sendToDock("wat:ask", { question: null });
    }, 250);
  }
  return { caught: true, errorLine };
}
/**
 * A long command ended while the person was somewhere else: one system notification says so
 * (the rule, and the words, are terminal/alerts.ts). It carries the command line with secrets taken
 * out, how it ended and the folder; none of its output. Clicking it brings wat's terminal forward on
 * that command's tab, and, where the command failed and wat caught it, opens the panel on its fix.
 */
type Alert = { title: string; body: string; session: string; entry: string; failed: boolean; shown: boolean; click: () => void };
const alerts: Alert[] = [];
/** (held so a notification still on screen is not collected, and its click lost) */
const liveAlerts = new Set<Notification>();
function tellFinished(s: TermSession, entry: CommandEntry, prefs: ReturnType<typeof terminalPrefs>) {
  const when = { notify: prefs.notify, notifyAfterSec: prefs.notifyAfterSec, focused: terminalFocused(), visible: terminalVisible() && shownSession() === s };
  if (!shouldNotify(entry, when)) return;
  const { title, body } = alertText(entry, os.homedir());
  const click = () => {
    if (!terminalSession(s.id)) return void showTerminal();
    showTerminal();
    sendToTerminal("term:front", s.id);
    if (entry.exitCode !== 0 && caughtIn.get(s.id) === entry.id) openCaught(entry.id);
  };
  const alert: Alert = { title, body, session: s.id, entry: entry.id, failed: entry.exitCode !== 0, shown: false, click };
  alerts.push(alert);
  if (alerts.length > 20) alerts.shift();
  // (the terminal's page hears that its command was announced; it counts them for the checks)
  sendToTerminal("term:alert", s.id, { title });
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: false });
    liveAlerts.add(n);
    const done = () => liveAlerts.delete(n);
    n.on("click", () => (done(), click()));
    n.on("close", done);
    n.on("failed", done);
    n.show();
    alert.shown = true;
    setTimeout(done, 10 * 60_000).unref();
  } catch {
    // no notification service on this desktop: the terminal still shows how the command ended
  }
}
(globalThis as { __watAlerts?: unknown }).__watAlerts = {
  sent: () => alerts.map(({ click: _click, ...a }) => a),
  click: (i: number) => alerts[i]?.click(),
};
/**
 * A `git clone` (or `gh repo clone`) ended well in wat's terminal: the new folder is read for what
 * it runs on its own (the same read as `wat what runs here`, on this machine, with no model), and
 * when it runs anything the duck stands beside the clone, squeaking when something there starts
 * as soon as the folder is opened or an agent starts in it. Clicking the duck opens that page.
 * Nothing is turned off from here: each card's own button does that, after asking.
 */
const clonesRead = new Map<string, { session: string; show: { kind: "runs"; path: string } | { kind: "changed"; path: string; start: string } }>();
async function checkClone(s: TermSession, entry: CommandEntry, prefs: ReturnType<typeof terminalPrefs>) {
  if (!prefs.checkClones || entry.exitCode !== 0) return;
  const folder = clonedFolder(entry.command, entry.cwd, os.homedir());
  if (!folder) return;
  const read = await folderAutoruns({ path: folder }, os.homedir()).catch(() => null);
  if (!read?.items.length || !terminalSession(s.id)) return;
  const top = read.top || folder;
  clonesRead.set(entry.id, { session: s.id, show: { kind: "runs", path: top } });
  if (clonesRead.size > 20) clonesRead.delete(clonesRead.keys().next().value!);
  sendToTerminal("term:clone", s.id, { id: entry.id, says: cloneSays(path.basename(top), read.items), loud: read.items.some(runsLoud), n: read.items.length });
}
function openClone(entryId: string): boolean {
  const c = clonesRead.get(entryId);
  if (!c || !terminalSession(c.session)) return false;
  showLocal(c.show);
  return true;
}
/**
 * A coding agent started in wat's terminal (`claude`, `codex`, `gemini`…): wat keeps how its folder
 * is then (read only, on this machine), and when the agent stops reads what changed since. When
 * something deserves a look the same duck stands beside the agent's line, saying how many, and
 * clicking it opens that page. Nothing is put back from here: each card's own button does that.
 */
const agentStarts = new Map<string, Promise<{ start: string; who: string; folder: string } | null>>();
function noteAgentStart(entry: CommandEntry) {
  const who = agentOf(entry.command);
  if (!who || !terminalPrefs(readConfig()).checkAgents) return;
  agentStarts.set(entry.id, agentStarted(entry.cwd, who).then((start) => (start ? { start, who, folder: entry.cwd } : null), () => null));
  if (agentStarts.size > 20) agentStarts.delete(agentStarts.keys().next().value!);
}
async function checkAgent(s: TermSession, entry: CommandEntry, prefs: ReturnType<typeof terminalPrefs>) {
  const started = agentStarts.get(entry.id);
  if (!started) return;
  agentStarts.delete(entry.id);
  const st = await started;
  if (!st || !prefs.checkAgents) return;
  const read = await whatChanged({ path: st.folder, start: st.start }, os.homedir()).catch(() => null);
  if (!read?.items.length || !terminalSession(s.id)) return;
  clonesRead.set(entry.id, { session: s.id, show: { kind: "changed", path: read.top || st.folder, start: st.start } });
  if (clonesRead.size > 20) clonesRead.delete(clonesRead.keys().next().value!);
  noteChanged(s.id, entry.id, st.who, read.files, read.items.length, read.top || st.folder);
  const loud = read.items.some((i) => i.kinds[0] === "runs" || i.kinds[0] === "key");
  sendToTerminal("term:clone", s.id, { id: entry.id, says: agentSays(st.who, read.files, read.items.length), loud, n: read.items.length });
}
/**
 * A port or a pid clicked in the terminal's output: the panel opens on a screen wat draws itself
 * (library/host/local.ts), from that one number. It reads who holds the port, or what the process
 * is; no model is asked and nothing changes. Stopping the process is a button there, which asks first.
 */
function showLocal(show: { kind: "port"; port: number } | { kind: "process"; pid: number } | { kind: "runs"; path: string } | { kind: "changed"; path: string; start: string }) {
  clearNotice();
  if (catching) clearTimeout(catching);
  catching = null;
  // (the panel no longer shows a failure's screen: a drawing in progress stops, its duck is a plain duck)
  const d = dockDrawing;
  dockDrawing = null;
  if (d && !d.done) streams.get(d.stream)?.abort();
  if (d?.entry) tellDuck(d.entry, "idle");
  openDock({ focus: true });
  sendToDock("wat:show", show);
}
/** The duck was clicked, or its key pressed: the panel opens on that failure's screen. */
function openCaught(entryId: string): boolean {
  const hit = sessionOfCommand(entryId);
  if (!hit || hit.entry.running) return false;
  clearNotice();
  if (catching) clearTimeout(catching);
  catching = null;
  if (!(drawnFor(entryId) && !handled.has(entryId))) {
    lastCliOf.dock = terminalContext(hit.session, undefined, hit.entry);
    dockSession = hit.session.id;
    dockDrawing = null;
    sendToDock("wat:ask", { question: null });
  }
  openDock({ focus: true });
  return true;
}
(globalThis as { __watCatch?: unknown }).__watCatch = () => ({ caught: Object.fromEntries(caughtIn), drawing: dockDrawing, drawnAhead });
/** The docked panel asked on its own (opened from the tray, a question typed in it): the terminal beside it is the context. */
function dockContext(): CliContext | null {
  if (lastCliOf.dock && dockSession && terminalSession(dockSession)) return lastCliOf.dock;
  const s = shownSession();
  if (!s) return lastCliOf.dock;
  dockSession = s.id;
  return (lastCliOf.dock = terminalContext(s));
}

// ── IPC: the renderer can only name a tool from the contract; args are zod-validated in guard() ──
/** Which of wat's two panels is asking; anything else is refused. */
function fromPanel(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): Surface {
  if (win && e.sender === win.webContents) return "float";
  if (e.sender === dockContents()) return "dock";
  throw new Error("unknown sender");
}

// ── `wat run this` (runthis.ts): the plan is read and kept here; a click types one of its steps ──
const runThisDesk = new RunThisDesk({ plan: (dir) => runThisPlan(dir), home: os.homedir(), quote: shellQuote });
/** The folder a question was asked from, and its repo: `wat if <command>` reads the command there. */
ipcMain.handle("wat:where", async (e) => {
  const surface = fromPanel(e);
  let cwd = "";
  if (surface === "float") cwd = lastCliOf.float?.cwd ?? "";
  else {
    // the same choice as `wat run this`: the tab `wat if` was typed in a moment ago, else the tab in front
    const typed = dockAsked && Date.now() - dockAsked.at < 5000 ? dockAsked : null;
    const s = (typed && terminalSession(typed.session)) || shownSession();
    cwd = (s && typed?.session === s.id && typed.cwd) || s?.log.cwd || "";
  }
  if (!cwd || !path.isAbsolute(cwd)) return null;
  return { cwd, repo: await repoRoot(cwd).catch(() => null) };
});
ipcMain.handle("wat:runthis:plan", async (e) => {
  const surface = fromPanel(e);
  if (surface === "float") return runThisDesk.open(lastCliOf.float?.cwd ?? "", null);
  // `wat run this` typed in a tab a moment ago: that tab, and the folder the command was typed in
  // (the tab's log hears of a `cd` on the same line only at its next prompt). Asked from the panel
  // itself: the tab in front.
  const typed = dockAsked && Date.now() - dockAsked.at < 5000 ? dockAsked : null;
  const s = (typed && terminalSession(typed.session)) || shownSession();
  if (!s) return null;
  dockSession = s.id;
  return runThisDesk.open((typed?.session === s.id && typed.cwd) || s.log.cwd, s.id);
});
ipcMain.handle("wat:runthis:run", (e, plan: unknown, step: unknown) => {
  if (fromPanel(e) !== "dock" || typeof plan !== "string" || typeof step !== "string") return { ok: false, reason: "Steps are typed only into wat's own terminal." };
  const s = dockSession ? terminalSession(dockSession) : null;
  const what = s ? runThisDesk.line(plan, step, s.log.cwd) : null;
  if (!s || !what || what.session !== s.id) return { ok: false, reason: "That terminal tab is gone. Ask again from the tab you want." };
  if (s.log.busy) return { ok: false, reason: "That tab is running something. Wait for it or stop it (Ctrl+C), then click again." };
  sendToTerminal("term:front", s.id);
  if (!s.typeLine(what.line)) return { ok: false, reason: "wat couldn't type into that tab." };
  runThisDesk.typed(plan, step, s.id, what.line);
  return { ok: true };
});
ipcMain.handle("wat:runthis:copy", (e, plan: unknown, step: unknown) => {
  fromPanel(e);
  const command = runThisDesk.command(plan, step);
  return command ? copy(command) : false;
});
ipcMain.handle("wat:runthis:fix", (e, plan: unknown, step: unknown) => {
  if (fromPanel(e) !== "dock") return false;
  const entry = runThisDesk.entryOf(plan, step);
  return entry ? openCaught(entry) : false;
});

// ── Share cards (share.ts): the PNG the panel drew is checked, saved and copied here ──
const shareHost: ShareHost = {
  // The system's Downloads folder. (Where the system names none, Electron says the home folder: a
  // Downloads folder in it, then.) WAT_DOWNLOADS, a full path, is used instead when it is set: macOS
  // answers for the signed-in user whatever $HOME says, so a check that runs in a scratch home
  // names its own folder and nothing lands in the real one.
  downloads: () => {
    const own = process.env.WAT_DOWNLOADS;
    if (own && path.isAbsolute(own)) return path.resolve(own);
    const d = app.getPath("downloads");
    return path.resolve(d) === path.resolve(os.homedir()) ? path.join(os.homedir(), "Downloads") : d;
  },
  home: os.homedir(),
  ask: () => terminalPrefs(readConfig()).shareAsk,
  choose: async (suggested) => {
    const parent = terminalVisible() ? terminalWindow() : win;
    const opts = { title: "Save the share card", defaultPath: suggested, filters: [{ name: "PNG", extensions: ["png"] }] };
    const r = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    return r.canceled || !r.filePath ? null : r.filePath;
  },
  exists: (file) => fs.existsSync(file),
  write: (file, bytes) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  },
  copy: async (bytes) => {
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (image.isEmpty()) return false;
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(image.toPNG())], { type: "image/png" }) })]);
    return true;
  },
};
ipcMain.handle("wat:share:where", (e) => (fromPanel(e), shareWhere(shareHost)));
ipcMain.handle("wat:share:save", (e, png: unknown) => (fromPanel(e), saveShareCard(shareHost, png)));

const LAUNCH = Date.now().toString(36);
ipcMain.handle("wat:tool", async (e, name: unknown, args: unknown, run: unknown) => {
  const surface = fromPanel(e);
  if (typeof name !== "string" || !(TOOL_NAMES as string[]).includes(name)) throw new Error("unknown tool");
  const a = (args ?? {}) as Record<string, unknown>;
  let out: unknown;
  // A program wat's Stop is about to end: a service of the terminal's strip that it is will read
  // "stopped", not crashed (said before the kill: its command ends while the kill is still looking).
  const stopping = name === "process_kill" && typeof a.pid === "number" ? a.pid : null;
  if (stopping !== null) serviceKilled(stopping, true);
  if (isMutation(name)) {
    // Nothing read before a change is served after it (nor anything read while it ran).
    reads.mutated(name);
    try {
      // `run`: the press of a button this call is part of; the changes of one press are undone together.
      // (the renderer counts its presses from 1 each launch, so each launch's are told apart)
      out = await inRun(typeof run === "string" && /^[\w-]{1,40}$/.test(run) ? `${LAUNCH}:${run}` : undefined, () => guarded[name](a));
    } catch (e) {
      if (stopping !== null) serviceKilled(stopping, false);
      throw e;
    } finally {
      reads.mutated(name);
    }
    if (stopping !== null && (out as { ok?: unknown })?.ok === false) serviceKilled(stopping, false);
  } else {
    // A read the screen asks for that started while the model was thinking: its answer, once.
    // (If that read failed, this one goes to the machine itself.)
    // (in wat's terminal, "the last command" is that terminal's, from its log)
    const log = surface === "dock" && name === "last_context" ? dockLog() : null;
    if (log) out = terminalLastContext(log);
    else {
      const early = reads.take(name, a);
      out = early ? await early.catch(() => guarded[name](a)) : await guarded[name](a);
    }
  }
  // The field guide: a change that worked and ran one of wat's noted commands draws a line on its
  // page. Written here, in the main process, before the screen hears it worked (so the screen's
  // "New in your field guide" line reads the count that includes it). Never fails the change.
  if (isMutation(name)) await recordToolRun(name, a, out, { cwd: lastCliOf[surface]?.cwd });
  // Opening a URL or copying text looks at the problem; it does not fix it.
  const fixing = explaining[surface];
  if (fixing && isMutation(name) && name !== "open_url" && name !== "clipboard_copy" && (out as { ok?: unknown })?.ok !== false) markHandled(fixing);
  // WAT_DEBUG=1 prints every tool call; arguments are paths, pids and names, never file contents.
  if (process.env.WAT_DEBUG) console.log("[wat] tool", name, JSON.stringify(args).slice(0, 300), "->", JSON.stringify(out).slice(0, 300));
  return out;
});

/** The command log of the terminal the docked panel was asked from, while that terminal is open. */
const dockLog = (): CommandLog | null => (dockSession ? (terminalSession(dockSession)?.log ?? null) : null);
/** `last_context` for wat's terminal: its log's last command, as the tool reports the hook's. */
function terminalLastContext(log: CommandLog) {
  const e = log.last();
  if (!e) return { historyId: "", cmd: "", exit: 0, cwd: "", output: "", at: "", captured: false };
  return { historyId: e.id, cmd: redactCommand(e.command).text, exit: e.exitCode ?? 0, cwd: e.cwd, output: e.output, at: new Date(e.startedAt).toISOString(), captured: true };
}

// Undo is two steps, as Ctrl+Z is two presses: what it would do (named exactly; changes nothing), then
// doing exactly that plan, if it is still the plan. Undo decides what it undoes from its own log;
// the renderer only says "that one" by the id it was shown.
ipcMain.handle("wat:undo:plan", async (e) => (fromPanel(e), planUndo()));
ipcMain.handle("wat:undo:run", async (e, id: unknown) => {
  fromPanel(e);
  if (typeof id !== "string") throw new Error("bad undo id");
  reads.mutated("undo");
  try {
    return await runUndo(id);
  } finally {
    reads.mutated("undo");
  }
});
ipcMain.handle("wat:undo:pass", async (e, id: unknown) => {
  fromPanel(e);
  if (typeof id !== "string") throw new Error("bad undo id");
  return passUndo(id);
});

/* Your turn (packages/tools/src/practice.ts). The panel reads what the shell hook recorded in the
 * terminal wat was last called from (never another one), and keeps the field guide's pledges, offers
 * passed over and commands typed by hand. None of it is a tool: nothing on the machine changes, the
 * model can't put it in a program, and wat runs nothing. A command counts as typed only if the hook
 * recorded it in that terminal, it ended with exit 0, and it is the note's command. */
const practiceTerminal = () => {
  const cli = lastCliOf.float;
  return cli && cli.historyId && (cli.tty || cli.tmuxPane) ? { tty: cli.tty, tmuxPane: cli.tmuxPane } : null;
};
/* Asked from wat's own terminal, the same reading comes from that terminal's command log instead
 * of the hook's record: the lines that ended there after the card appeared, and nothing else. */
const practiceLog = () => (lastCliOf.dock?.historyId ? dockLog() : null);
const practiceId = (id: unknown): string => {
  if (typeof id !== "string" || !practicable(id)) throw new Error("not a command wat asks you to type");
  return id;
};
const countedTyped = new Set<string>();
ipcMain.handle("wat:practice:can", (e) => (fromPanel(e) === "dock" ? !!practiceLog() : !!practiceTerminal()));
ipcMain.handle("wat:practice:seen", async (e, since: unknown) => {
  if (fromPanel(e) === "dock") {
    const log = practiceLog();
    if (!log || typeof since !== "number" || !Number.isFinite(since)) return null;
    return log.entries().filter((c) => !c.running && c.exitCode !== null && c.startedAt > since && !isWatLine(c.command)).slice(-20).map((c) => {
      const line = c.exitCode !== 0 ? firstErrorLine(c.output) : "";
      return { id: c.id, cmd: redactCommand(c.command).text, exit: c.exitCode!, at: c.startedAt, cwd: c.cwd, ...(line ? { line } : {}) };
    });
  }
  const t = practiceTerminal();
  if (!t || typeof since !== "number" || !Number.isFinite(since)) return null;
  return seenSince(since, t);
});
ipcMain.handle("wat:practice:pledge", async (e, id: unknown, on: unknown) => (fromPanel(e), pledgeInGuide(practiceId(id), on === true)));
ipcMain.handle("wat:practice:pass", async (e, id: unknown) => (fromPanel(e), passInGuide(practiceId(id))));
ipcMain.handle("wat:practice:typed", async (e, id: unknown, entryId: unknown) => {
  const surface = fromPanel(e);
  const note = noteById(practiceId(id))!;
  if (surface === "dock") {
    const c = typeof entryId === "string" ? (practiceLog()?.find(entryId) ?? null) : null;
    if (!c || c.running || c.exitCode !== 0 || !segmentsOf(c.command).some((s) => matchNote(note.tool, s.trim().split(/\s+/).join(" "))?.note.id === note.id))
      throw new Error("wat didn't see that command end well in your terminal");
    if (countedTyped.has(c.id)) return null;
    countedTyped.add(c.id);
    return typedInGuide(note.id, c.cwd);
  }
  const t = practiceTerminal();
  const entry = t && typeof entryId === "string" ? await findHistory(entryId) : null;
  const here = !!entry && inTerminal(entry, t!);
  if (!entry || !here || entry.exit !== 0 || !segmentsOf(entry.cmd).some((s) => matchNote(note.tool, s.trim().split(/\s+/).join(" "))?.note.id === note.id))
    throw new Error("wat didn't see that command end well in your terminal");
  // One recorded line counts once, however often the panel reports it.
  if (countedTyped.has(entry.id)) return null;
  countedTyped.add(entry.id);
  return typedInGuide(note.id, entry.cwd);
});

/* Full Disk Access (macOS): the Trash screen's button. Opens the setting and puts the note beside
 * it (fda-helper.ts); from the panel only, and only on a click there (Files.tsx). Nothing on disk
 * changes, so it is not a tool: the model can't put it in a program, and undo has nothing to do. */
ipcMain.handle("wat:fda:open", async (e) => {
  fromPanel(e);
  if (process.platform !== "darwin") return { ok: false, message: "Full Disk Access is a macOS setting." };
  try {
    await shell.openExternal(fdaUrl(os.release()));
  } catch {
    return { ok: false, message: "Couldn't open System Settings. Open it, then Privacy & Security → Full Disk Access." };
  }
  try {
    // So a restart from Settings itself ("Quit & Reopen") also comes back to the Trash.
    writeMarker(WAT_HOME);
  } catch {
    /* the note still restarts wat with the flag */
  }
  startFdaHelper({ home: os.homedir(), watHome: WAT_HOME, outDir: __dirname, askAgain: () => askTrashAgain() });
  return { ok: true, message: "Opened Full Disk Access." };
});

/** Ask the Trash question again (Full Disk Access just came on): the fixed question, nothing typed. */
function askTrashAgain() {
  show();
  const send = () => win?.webContents.send("wat:ask", { question: RESUME_QUESTION });
  if (!win || win.webContents.isLoading()) win?.webContents.once("did-finish-load", send);
  else send();
}

ipcMain.on("wat:hide", (e) => {
  if (win && e.sender === win.webContents) hide();
  else if (e.sender === dockContents()) closeDock();
});

ipcMain.on("wat:stream", async (e, id: string, question: string | null) => {
  let surface: Surface;
  try {
    surface = fromPanel(e);
  } catch {
    return;
  }
  const lastCli = surface === "dock" ? dockContext() : lastCliOf.float;
  heard(question);
  const send = (ev: unknown) => !e.sender.isDestroyed() && e.sender.send(`wat:stream:${id}`, ev);
  const ctl = new AbortController();
  streams.set(id, ctl);
  // (which failure the docked panel's screen is about, when it is a bare ask: see Auto-catch)
  const drawing: NonNullable<typeof dockDrawing> | null = surface === "dock" ? { stream: id, entry: question === null && lastCli?.historyId && !handled.has(lastCli.historyId) ? lastCli.historyId : null, done: false } : null;
  if (drawing) {
    // (the screen this one replaces is gone from the panel: its duck is a plain duck again)
    if (dockDrawing?.entry && dockDrawing.entry !== drawing.entry) tellDuck(dockDrawing.entry, "idle");
    dockDrawing = drawing;
  }
  if (drawing?.entry) tellDuck(drawing.entry, "drawing");
  try {
    const blank: CliContext = { historyId: null, cmd: null, exit: null, cwd: lastCli?.cwd ?? os.homedir(), output: null, outputSource: "none", tty: lastCli?.tty ?? null, tmuxPane: lastCli?.tmuxPane ?? null, term: lastCli?.term ?? null, at: new Date().toISOString() };
    const cli: CliContext = lastCli && !(question === null && lastCli.historyId && handled.has(lastCli.historyId)) ? lastCli : blank;
    explaining[surface] = question === null && cli.exit ? cli.historyId : null;
    reads.begin(id);
    // What the panel can draw at once (its first frame): the question and the command, redacted
    // exactly as the model gets them, before the git and project facts are read.
    const facts = await buildContext(question, cli, NOT_YET);
    send({ type: "facts", question: facts.question, last: facts.last });
    // The reads its screen most likely makes, started now, while the model thinks (prefetch.ts): only
    // reads, with arguments from the context. A screen's Query takes the answer once it asks; the
    // first frame says what came back, the moment it does. Never sent to the model.
    const told = new Set<string>();
    const read = ({ tool, args }: Planned, via = guarded) => {
      if (!PREFETCH || ctl.signal.aborted) return;
      const p = reads.prefetch(tool, args, via[tool] as (a: Record<string, unknown>) => Promise<unknown>, id);
      const key = readKey(tool, args);
      if (!p || !key || told.has(key)) return;
      told.add(key);
      send({ type: "read", read: { tool, args } });
      p.then(
        (out) => send({ type: "read", read: { tool, args, out } }),
        (e) => send({ type: "read", read: { tool, args, error: e instanceof Error ? e.message : String(e) } }),
      );
    };
    // (what the question and the command alone say to read: who holds the port in the error, ...)
    for (const r of planReads(facts)) read(r);
    // What only the disk itself can say, looked at here: a package the failure couldn't find, a script's mode.
    if (PREFETCH) {
      const want = plannedLooks(facts.last);
      for (const look of [want.module ? lookModule(want.module, facts.last.cwd) : null, want.script ? lookMode(want.script, facts.last.cwd) : null])
        if (look) send({ type: "look", look });
    }
    // The rest of the context. Its own reads (the toolchain, git) go through the same cache, so a
    // screen that asks for them again gets them at once instead of reading twice.
    const viaCache = new Proxy(typed, {
      get: (t, name: string) => (a: Record<string, unknown>) =>
        isMutation(name) ? Promise.reject(new Error("not here")) : (reads.prefetch(name, a, t[name as keyof typeof t] as (x: Record<string, unknown>) => Promise<unknown>, id) ?? t[name as keyof typeof t](a as never)),
    }) as typeof typed;
    const context = await buildContext(question, cli, PREFETCH ? viaCache : typed);
    send({ type: "context", context });
    const provider = ai().resolve();
    if (provider.kind === "none") throw new Error(provider.problem);
    // (and what the whole context says: the toolchain for a Node failure, the repo for a push)
    for (const r of planReads(context)) read(r);
    system ||= systemPrompt();
    // The screen is said to be live only once the model has answered: a request that fails before
    // a word (no key, rate limited, unreachable) is an error screen, not a live one.
    let announced = false;
    const emit = (ev: HarnessEvent) => {
      if (!announced) {
        announced = true;
        send({ type: "source", source: "live", model: provider.label });
      }
      send(ev);
    };
    // The same redacted context either way: an API model or an ACP agent sees exactly what "What wat sent" shows.
    // The harness gates the program as it streams (nothing unsafe reaches the renderer), checks it whole, and
    // gives a failing screen one repair round, then a fallback: never a broken screen (see ai/harness.ts).
    const r = await answerScreen({
      stream: (sys, user, signal) => ai().stream(provider.kind === "api" ? { ...provider, cfg: forScreens(provider.cfg, process.env) } : provider, sys, user, signal),
      system, user: JSON.stringify(context), context, guard: watGuard(), signal: ctl.signal,
      emit, repairMessage, fallback: fallbackProgram,
    });
    if (process.env.WAT_DEBUG) console.log("[wat] screen", r.outcome, JSON.stringify(r.ms), r.outcome === "ok" ? "" : r.first.report.problems.slice(0, 4).join(" | "));
  } catch (err) {
    if (!ctl.signal.aborted) send({ type: "error", message: err instanceof Error ? err.message : String(err) });
  } finally {
    streams.delete(id);
    if (drawing && dockDrawing === drawing) {
      drawing.done = true;
      if (drawing.entry) tellDuck(drawing.entry, ctl.signal.aborted ? "idle" : "ready");
      if (ctl.signal.aborted) dockDrawing = null;
    }
    send({ type: "end" });
  }
});
ipcMain.on("wat:cancel", (_e, id: string) => streams.get(id)?.abort());
/** A fix on a panel's screen worked: the duck beside that command in wat's terminal hops once. */
// (only the duck of the failure the docked screen was drawn for: a port's Stop or a typed question is no one's fix)
ipcMain.on("wat:fixed", (e, entryId: unknown) => void (e.sender === dockContents() && typeof entryId === "string" && entryId.length < 200 && dockDrawing?.entry === entryId && tellDuck(entryId, "fixed")));

// ── Settings: the renderer chooses a provider and hands over keys, but never gets a key back ──
const target = (t: unknown): KeyTarget => {
  const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
  return { preset: String(o.preset ?? "") as KeyTarget["preset"], ...(typeof o.baseUrl === "string" ? { baseUrl: o.baseUrl.slice(0, 500) } : {}) };
};
ipcMain.handle("wat:ai:state", (e) => (fromPanel(e), ai().state()));
ipcMain.handle("wat:ai:presets", (e) => (fromPanel(e), ai().presets()));
ipcMain.handle("wat:ai:agents", (e) => (fromPanel(e), ai().agents()));
ipcMain.handle("wat:ai:set-provider", (e, p: unknown) => (fromPanel(e), ai().setProvider(p)));
ipcMain.handle("wat:ai:set-key", (e, t: unknown, key: unknown) => {
  fromPanel(e);
  if (key !== null && typeof key !== "string") return { ok: false, message: "A key is text." };
  return ai().setKey(target(t), key);
});
ipcMain.handle("wat:ai:test", (e) => (fromPanel(e), ai().test()));
ipcMain.handle("wat:ai:models", (e, t: unknown) => {
  fromPanel(e);
  const o = (t && typeof t === "object" ? t : null) as Record<string, unknown> | null;
  if (!o) return ai().models();
  if (typeof o.agent === "string") return ai().models({ agent: o.agent });
  const api = o.api === "anthropic" || o.api === "responses" || o.api === "chat" ? o.api : undefined;
  return ai().models({ ...target(o), ...(api ? { api } : {}) });
});

// ── wat's terminal (Settings): its own few switches, kept in config.json beside the rest ──
// (with when the update check last asked, which Settings shows under its switch: not a setting)
ipcMain.handle("wat:terminal:prefs", (e) => (fromPanel(e), { ...terminalPrefs(readConfig()), updateAsked: updateAsked() }));
ipcMain.handle("wat:terminal:set-prefs", (e, patch: unknown) => {
  fromPanel(e);
  const next = withTerminalPrefs(readConfig(), patch);
  writePrivate(CONFIG, JSON.stringify(next, null, 2));
  // (the terminal's look changes at once: its colours, font and cursor in every tab)
  if (patch && typeof patch === "object" && LOOK_KEYS.some((k) => k in patch)) applyLook();
  if (patch && typeof patch === "object" && "updateCheck" in patch) updateSwitched();
  // (screens are no longer kept: every one kept is deleted at once)
  if (patch && typeof patch === "object" && ("restoreScreens" in patch || "freshStart" in patch)) screensSwitched();
  return { ...next.terminal, updateAsked: updateAsked() };
});
// How the terminal looks: the presets, and what this window can show at once.
ipcMain.handle("wat:terminal:look", (e) => (fromPanel(e), terminalLookInfo()));
// "Use my … settings" (terminal/looks/): other terminals' configs are read (only read), and what wat
// would take from each is handed back to be shown and saved through set-prefs like any other change.
const readSmallFile = (file: string): string | null => {
  try {
    const st = fs.statSync(file);
    return st.isFile() && st.size <= 256 * 1024 ? fs.readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
};
startLooks({ fromPanel, read: readSmallFile, prefs: () => terminalPrefs(readConfig()), dark: () => nativeTheme.shouldUseDarkColors });

// ── The agent guard: the panel's answer, and the hook in each agent's own config file (Settings shows the file and the JSON first) ──
ipcMain.handle("wat:guard:current", (e) => guardDesk.current(fromPanel(e)));
ipcMain.handle("wat:guard:answer", (e, id: unknown, choice: unknown) => guardDesk.answer(id, choice, fromPanel(e)));
/** The agent's hook file for a scope: yours, or the project of the terminal tab in front (its folder's `.claude/settings.json`, `.codex/hooks.json`…). */
const guardFile = (scope: unknown, agent: unknown): { agent: AgentId; scope: GuardScope; file: string | null } => {
  const sc: GuardScope = scope === "project" ? "project" : "user";
  const id: AgentId = isAgentId(agent) ? agent : "claude";
  return { agent: id, scope: sc, file: hookFile(id, sc, { home: os.homedir(), env: process.env, project: shownSession()?.log.cwd ?? null }) };
};
const guardSetup = (scope: unknown, agent: unknown) => {
  const { agent: id, scope: sc, file } = guardFile(scope, agent);
  // (whether the agent has run here: its own folder in your home. The first run's welcome lists only those.)
  const here = fs.existsSync(agentHome(id, { home: os.homedir(), env: process.env }));
  if (!file) return { ...noPlan(id, sc, "Open a tab of wat's terminal in the project first."), here };
  const wat = watCommand();
  const plan = { ...guardPlan(id, file, sc, wat, os.homedir()), here };
  return !wat && !plan.problem ? { ...plan, problem: "Put wat in your terminal first (above): the hook needs a wat command that stays where it is." } : plan;
};
ipcMain.handle("wat:guard:plan", (e, scope: unknown, agent: unknown) => (fromPanel(e), guardSetup(scope, agent)));
ipcMain.handle("wat:guard:install", (e, scope: unknown, token: unknown, agent: unknown) => {
  fromPanel(e);
  const { agent: id, scope: sc, file } = guardFile(scope, agent);
  if (!file) return { ok: false, message: "No project folder.", plan: guardSetup(scope, agent) };
  return installGuard(id, file, sc, watCommand(), token, os.homedir());
});
ipcMain.handle("wat:guard:uninstall", (e, scope: unknown, token: unknown, agent: unknown) => {
  fromPanel(e);
  const { agent: id, scope: sc, file } = guardFile(scope, agent);
  if (!file) return { ok: false, message: "No project folder.", plan: guardSetup(scope, agent) };
  return uninstallGuard(id, file, sc, watCommand(), token, os.homedir());
});

// ── "wat in your terminal" (Settings, installed app only): shows what it would change, then does that ──
ipcMain.handle("wat:command:plan", (e, shell: unknown) => (fromPanel(e), commandPlan(shell)));
ipcMain.handle("wat:command:install", (e, shell: unknown, token: unknown, parts: unknown) => (fromPanel(e), installCommand(shell, token, parts)));

/**
 * The installed app, opened by hand (not by `wat` from another terminal, which passes --from-cli
 * and wants the keys left where they are): wat's terminal. The first time, with the welcome beside
 * it (the look, your other terminal's settings, the agent guard), then Settings: who draws the
 * screens, and putting `wat` in your other terminals.
 */
function openedByHand() {
  const seen = path.join(WAT_HOME, "opened");
  if (fs.existsSync(seen)) return showByHand();
  replaceOffer = false; // the first time is Settings anyway
  showTerminal();
  openWelcome();
  try {
    writePrivate(seen, "");
  } catch {
    /* settings again next time */
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_e, argv) => argv.includes("--from-cli") || showByHand());
  void app.whenReady().then(() => {
    if (process.platform === "darwin") app.dock?.hide();
    // wat's terminal (terminal/window.ts). On macOS the app is in the Dock while that window is
    // open, and a menu-bar app again once it is closed.
    initTerminal({
      dir: __dirname,
      watHome: WAT_HOME,
      userData: app.getPath("userData"),
      prefs: () => terminalPrefs(readConfig()),
      onCommand: onTerminalCommand,
      onSaid: (s, ev) => (ev ? tabSaid(s, ev) : tabGone(s.id)),
      openCaught,
      openClone,
      showLocal,
      onDockClosed: () => void guardDesk.closed("dock"),
      ask: (s, question) => askInTerminal(s, question, typedIn(s)),
      askAbout: (s, text, cwd) => {
        const from = printedBy(s.log.entries(), text);
        askInTerminal(s, null, { ...typedIn(s), cwd: from?.cwd || cwd || s.log.cwd, output: text, outputSource: "selection" }, from ?? undefined);
      },
      openSettings: () => openSettings("dock"),
      recent: () => askedLately,
      onWindow: (open) => {
        if (process.platform !== "darwin") return;
        if (open) void app.dock?.show();
        else app.dock?.hide();
      },
    });
    app.on("activate", () => showByHand());
    createTray();
    startBridge();
    checkCommand();
    // "wat 0.1.7 is out" (update.ts): once a day while Settings' switch is on, one ask of GitHub; the note is in the terminal's top band.
    // Agents tap you (agent-taps.ts): a tab says when its program waits on you or is done.
    startAgentTaps({ looking: (s) => terminalFocused() && terminalVisible() && shownSession() === s, notify: () => terminalPrefs(readConfig()).notify, tell: (id, st) => (sendToTerminal("term:status", id, st), noteTap(id, st)), front: (id) => (showTerminal(), sendToTerminal("term:front", id)), fromTerminal: (e) => e.sender === terminalWindow()?.webContents, session: (id) => terminalSession(id) });
    // While you were away (terminal/away-watch.ts): back from a break, one card beside the terminal says what happened there.
    startAway({ on: () => terminalPrefs(readConfig()).away, focused: terminalFocused, home: os.homedir(), show: (card) => (openDock({ focus: false }), sendToDock("wat:away", card)), front: (id) => !!terminalSession(id) && (showTerminal(), sendToTerminal("term:front", id), true), fixable: (entry) => [...caughtIn.values()].includes(entry), fix: (entry) => void openCaught(entry), changed: (entry) => void openClone(entry), fromDock: (e) => fromPanel(e) === "dock" });
    startUpdateCheck({ home: WAT_HOME, version: app.getVersion(), packaged: app.isPackaged, env: process.env, on: () => terminalPrefs(readConfig()).updateCheck, tell: (note) => sendToTerminal("term:update", note), fromTerminal: (e) => e.sender === terminalWindow()?.webContents });
    // The terminal's right-click menu (terminal/menu-ipc.ts): the system's own, on the pane right-clicked.
    startTermMenu({ window: terminalWindow, fromTerminal: (e) => e.sender === terminalWindow()?.webContents });
    // Hand it to your agent (terminal/handoff-ipc.ts): a failure typed into a coding agent's input in a tab, unsent.
    startHandoff({ from: fromPanel, cwd: (surface) => lastCliOf[surface]?.cwd ?? "", home: os.homedir() });
    const hotkey = readConfig().hotkey || "Alt+Space";
    if (!globalShortcut.register(hotkey, summon)) console.warn(`wat: could not register ${hotkey}`);
    // Started again for Full Disk Access (fda-helper.ts), or by Settings' "Quit & Reopen" while wat waited for it.
    const resumed = takeMarker(WAT_HOME) && canReadTrash(os.homedir());
    if (process.argv.includes(RESUME_FLAG) || resumed) {
      clearMarker(WAT_HOME);
      askTrashAgain();
    } else if (process.argv.includes("--show")) show();
    else if (process.argv.includes("--terminal")) {
      showByHand();
      // (the first run's welcome, asked for by the checks: e2e-tier3.cjs)
      if (process.argv.includes("--welcome")) openWelcome();
    }
    else if (app.isPackaged && !process.argv.includes("--from-cli")) openedByHand();
    // The floating panel, hidden and kept warm, made once wat's terminal is on its way when that is what opens.
    if (!win) createWindow();
    // The panel is already loading, hidden. Once it has, build what the first ask would otherwise
    // build on its critical path (~40 ms): the screen guard, and Node's fetch (loaded lazily on first
    // use; a data: URL exercises it without touching the network).
    win?.webContents.once("did-finish-load", () =>
      setTimeout(() => {
        watGuard();
        trustSystemCAs();
        void fetch("data:,").then((r) => r.text()).catch(() => {});
      }, 500),
    );
    // Debug aid for headless checks: WAT_DEBUG_SHOT=/path.png captures the panel a few seconds after each ask.
    if (process.env.WAT_DEBUG_SHOT) setInterval(() => void win?.webContents.capturePage().then((img) => fs.writeFileSync(process.env.WAT_DEBUG_SHOT!, img.toPNG())), 2500);
  });
  app.on("window-all-closed", () => {
    /* keep running in the background; the CLI, the tray and the hotkey bring wat back */
  });
  // Quitting with shells open: they are ended first, and the app quits once each is gone (see
  // endTerminals). However the quit was asked for: the tray, Cmd+Q, a signal, a log-out.
  let shellsEnded = false;
  app.on("before-quit", (e) => {
    if (shellsEnded || !terminalsLiving()) return;
    e.preventDefault();
    void endTerminals().catch(() => {}).then(() => {
      shellsEnded = true;
      app.quit();
    });
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    killAllAgents();
  });
}
void shell;
