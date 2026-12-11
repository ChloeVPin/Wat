/**
 * The yellow note beside System Settings while you give wat Full Disk Access (macOS).
 *
 * It follows the Settings window (fda.ts reads its bounds from the window server, which needs no
 * permission), offers wat.app to drag into the list, and watches for the switch: when wat itself
 * can read the Trash it closes and asks again; when only a freshly started wat could, it restarts
 * wat, which then asks again (index.ts, RESUME_FLAG). It never presses anything in Settings.
 *
 * Every button in it is a plain click: the window takes focus and the first click (acceptFirstMouse),
 * it is opaque (no transparent pixels to click through), and nothing in it is a drag region.
 */
import { app, BrowserWindow, ipcMain, nativeImage, screen } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import {
  appBundlePath, canReadTrash, clearMarker, freshProcessCanReadTrash, helperPlacement, parseWatcherLine, restartArgs, SETTINGS_WATCHER_JXA, writeMarker, type Placement, type Rect,
} from "./fda";

export const HELPER_SIZE = { width: 300, height: 268 };
/** Taller by the wat.app tile when there is one to drag (a packaged app). */
const canDrag = () => app.isPackaged && !!appBundlePath(process.execPath);
const helperSize = () => (canDrag() ? { width: HELPER_SIZE.width, height: HELPER_SIZE.height + 50 } : HELPER_SIZE);
/** It gives up after this: nobody is still in Settings. */
const GIVE_UP_MS = 15 * 60_000;

type Options = {
  home: string;
  watHome: string;
  /** wat can read the Trash now: ask about it again. */
  askAgain: () => void;
  /** Where index.html, the preload and the icon are (out/). */
  outDir: string;
};

type Helper = { win: BrowserWindow; watcher: ChildProcess | null; timers: NodeJS.Timeout[]; opts: Options; last: Placement | null; ending: boolean };
let helper: Helper | null = null;

/** State the note shows: which side its arrow points to, whether the app can be dragged, what it is doing. */
export type HelperState = { side: Placement["side"]; draggable: boolean; status: "waiting" | "restarting" | "done" };

export function fdaHelperOpen() {
  return !!helper && !helper.win.isDestroyed();
}

export function startFdaHelper(opts: Options) {
  if (fdaHelperOpen()) {
    helper!.win.showInactive();
    return;
  }
  const win = new BrowserWindow({
    ...helperSize(),
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    roundedCorners: true,
    acceptFirstMouse: true,
    focusable: true,
    backgroundColor: "#ffd23f",
    title: "wat: Full Disk Access",
    webPreferences: { preload: path.join(opts.outDir, "fda-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(false);
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const h: Helper = { win, watcher: null, timers: [], opts, last: null, ending: false };
  helper = h;
  win.on("closed", () => stop(h));

  // Until the watcher reports, top right of the screen the pointer is on.
  place(h, null);
  void win.loadFile(path.join(opts.outDir, "fda-helper", "index.html"));
  win.webContents.once("did-finish-load", () => {
    send(h, "waiting");
    win.showInactive();
  });

  if (process.platform === "darwin") watchSettings(h);
  watchAccess(h);
  h.timers.push(setTimeout(() => close(h), GIVE_UP_MS));
}

function send(h: Helper, status: HelperState["status"]) {
  if (h.win.isDestroyed()) return;
  const state: HelperState = { side: h.last?.side ?? "none", draggable: canDrag(), status };
  h.win.webContents.send("fda:state", state);
}

function place(h: Helper, settings: Rect | null) {
  if (h.win.isDestroyed()) return;
  const display = settings ? screen.getDisplayMatching(settings) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const p = helperPlacement(settings, display.workArea, helperSize());
  const moved = !h.last || p.x !== h.last.x || p.y !== h.last.y || p.width !== h.last.width;
  const flipped = !h.last || p.side !== h.last.side;
  h.last = p;
  if (moved) h.win.setBounds({ x: p.x, y: p.y, width: p.width, height: p.height });
  if (flipped) send(h, "waiting");
}

/** One osascript for the note's whole life, printing the Settings window's bounds as it moves. */
function watchSettings(h: Helper) {
  const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", SETTINGS_WATCHER_JXA], { stdio: ["ignore", "pipe", "ignore"] });
  h.watcher = child;
  let buf = "";
  let missing = 0;
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = parseWatcherLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      if (!line) continue;
      // Settings briefly gone (switching panes, a sheet): stay put for a moment before parking.
      if (!line.settings && ++missing < 4) continue;
      if (line.settings) missing = 0;
      place(h, line.settings);
    }
    if (buf.length > 10_000) buf = "";
  });
  child.on("error", () => {});
}

/** Once a second: can wat read the Trash itself? Every three: could a wat started now? */
function watchAccess(h: Helper) {
  let tick = 0;
  let probing = false;
  const timer = setInterval(() => {
    if (h.ending) return;
    if (canReadTrash(h.opts.home)) return succeed(h);
    if (++tick % 3 || probing) return;
    probing = true;
    void freshProcessCanReadTrash(h.opts.home)
      .then((fresh) => fresh && !h.ending && restart(h))
      .finally(() => (probing = false));
  }, 1000);
  h.timers.push(timer);
}

function succeed(h: Helper) {
  h.ending = true;
  clearMarker(h.opts.watHome);
  send(h, "done");
  setTimeout(() => {
    close(h);
    h.opts.askAgain();
  }, 700);
}

/** Start wat again: macOS gives a new process the access it just granted. */
export function restartWat(watHome: string) {
  try {
    writeMarker(watHome);
  } catch {
    /* the flag alone still asks again */
  }
  app.relaunch({ args: restartArgs(process.argv) });
  app.exit(0);
}

function restart(h: Helper) {
  h.ending = true;
  send(h, "restarting");
  setTimeout(() => restartWat(h.opts.watHome), 900);
}

function close(h: Helper) {
  stop(h);
  if (!h.win.isDestroyed()) h.win.destroy();
}

function stop(h: Helper) {
  for (const t of h.timers) clearTimeout(t);
  h.timers = [];
  if (h.watcher && h.watcher.exitCode === null) h.watcher.kill();
  h.watcher = null;
  if (helper === h) helper = null;
}

export function stopFdaHelper() {
  if (helper) close(helper);
}

// ── the note's three buttons; each only from the note itself ──
const fromHelper = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!helper && !helper.win.isDestroyed() && e.sender === helper.win.webContents;

ipcMain.on("fda:not-now", (e) => {
  if (!fromHelper(e)) return;
  clearMarker(helper!.opts.watHome);
  close(helper!);
});

ipcMain.on("fda:reopen", (e) => {
  if (!fromHelper(e)) return;
  const h = helper!;
  if (canReadTrash(h.opts.home)) return succeed(h);
  restart(h);
});

ipcMain.on("fda:drag", (e) => {
  if (!fromHelper(e)) return;
  const bundle = app.isPackaged ? appBundlePath(process.execPath) : null;
  if (!bundle) return;
  const icon = nativeImage.createFromPath(path.join(helper!.opts.outDir, "assets", "icon.png")).resize({ width: 64, height: 64 });
  e.sender.startDrag({ file: bundle, icon });
});
