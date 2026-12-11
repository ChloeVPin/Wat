/**
 * Full Disk Access on macOS, the parts that need no Electron (fda-helper.ts is the window).
 *
 * macOS keeps the Trash behind Full Disk Access, and an app that is already running usually keeps
 * being refused after the switch is turned on, until it starts again (System Settings itself offers
 * "Quit & Reopen"). So wat watches two ways once it has opened the setting: whether it can read the
 * Trash itself, and whether a process it starts fresh can. The second means a restart will do it.
 *
 * Across a restart wat remembers one thing: that it was waiting for this. `~/.wat/fda-resume.json`
 * holds a time and nothing else; what was typed in the panel is never written down. After the
 * restart wat asks a fixed question, the Trash one, and the marker is gone.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Asked again after the restart: always this, never anything the user typed. */
export const RESUME_QUESTION = "what's in my trash";
/** Started by wat for its restart. */
export const RESUME_FLAG = "--fda-resume";
/** How long a marker counts: a restart (by wat, or by System Settings' "Quit & Reopen") happens within this. */
export const RESUME_FOR_MS = 15 * 60_000;

/** macOS 13+ first; the older link still opens the same pane on 12. */
export const FDA_URLS = [
  "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
] as const;

/** The link for this Mac, from os.release() (Darwin 22 is macOS 13, where Settings was redone). */
export const fdaUrl = (darwinRelease: string) => (Number.parseInt(darwinRelease, 10) >= 22 ? FDA_URLS[0] : FDA_URLS[1]);

/** The arguments wat starts again with: the ones it had, marked as this restart, without a one-off show. */
export function restartArgs(argv: string[]): string[] {
  return [...argv.slice(1).filter((a) => a !== RESUME_FLAG && a !== "--show" && a !== "--from-cli"), RESUME_FLAG];
}

export const markerPath = (watHome: string) => path.join(watHome, "fda-resume.json");

export function writeMarker(watHome: string, now = Date.now()) {
  fs.mkdirSync(watHome, { recursive: true, mode: 0o700 });
  const file = markerPath(watHome);
  const tmp = `${file}.${process.pid}.tmp`;
  // A fresh file, never written through a link someone left there.
  fs.writeFileSync(tmp, JSON.stringify({ at: now }), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
}

export function clearMarker(watHome: string) {
  try {
    fs.unlinkSync(markerPath(watHome));
  } catch {
    /* none */
  }
}

/** Whether wat was waiting for Full Disk Access when it last stopped. Reading it removes it. */
export function takeMarker(watHome: string, now = Date.now()): boolean {
  const file = markerPath(watHome);
  let at = NaN;
  try {
    const st = fs.lstatSync(file);
    if (st.isFile() && st.size < 1024) at = Number((JSON.parse(fs.readFileSync(file, "utf8")) as { at?: unknown }).at);
  } catch {
    return false;
  }
  clearMarker(watHome);
  return Number.isFinite(at) && at <= now + 60_000 && now - at < RESUME_FOR_MS;
}

const trashOf = (home: string) => path.join(home, ".Trash");

/** Can this process list the Trash? (names only; nothing in it is opened) */
export function canReadTrash(home: string): boolean {
  try {
    fs.readdirSync(trashOf(home));
    return true;
  } catch {
    return false;
  }
}

/**
 * Can a process wat starts now list the Trash? It runs wat's own binary as Node
 * (ELECTRON_RUN_AS_NODE, the same way the `wat` command does), so macOS judges it as wat.
 */
export function freshProcessCanReadTrash(home: string, exec = process.execPath, timeoutMs = 4_000): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const child = spawn(exec, ["-e", "require('fs').readdirSync(process.argv[1])", trashOf(home)], {
      env: { ELECTRON_RUN_AS_NODE: "1", PATH: process.env.PATH ?? "/usr/bin:/bin" },
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(false);
    }, timeoutMs);
    child.on("error", () => finish(false));
    child.on("exit", (code) => finish(code === 0));
  });
}

/** `/Applications/wat.app` from `/Applications/wat.app/Contents/MacOS/wat`; null when not run from an app bundle. */
export function appBundlePath(execPath: string): string | null {
  const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
  return m ? m[1]! : null;
}

export type Rect = { x: number; y: number; width: number; height: number };
export type Placement = Rect & { side: "left" | "right" | "none" };

/**
 * Where the note goes: beside the Settings window, on whichever side has room (right first), its
 * arrow pointing at the list. With no Settings window on screen: top right of the work area.
 */
/** The note narrowed to fit inside Settings' sidebar (about 220 pt wide in macOS 13 to 26). */
export const COMPACT_SIZE = { width: 206, height: 352 };

export function helperPlacement(settings: Rect | null, workArea: Rect, size: { width: number; height: number }, gap = 4): Placement {
  const { width, height } = size;
  const clampY = (y: number) => Math.round(Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height));
  if (!settings) return { x: workArea.x + workArea.width - width - 16, y: workArea.y + 16, width, height, side: "none" };
  // Level with the list's upper part, where the apps are.
  const y = clampY(settings.y + Math.min(150, settings.height * 0.3));
  const rightX = settings.x + settings.width + gap;
  if (rightX + width <= workArea.x + workArea.width) return { x: Math.round(rightX), y, width, height, side: "right" };
  const leftX = settings.x - width - gap;
  if (leftX >= workArea.x) return { x: Math.round(leftX), y, width, height, side: "left" };
  // No room either side (a small screen): narrowed into Settings' own sidebar, which this needs
  // nothing from, so the list, its switches and its + button stay clear. Its arrow points at the list.
  const c = COMPACT_SIZE;
  const overSidebar = Math.min(Math.max(settings.x + 8, workArea.x), workArea.x + workArea.width - c.width);
  const cy = Math.round(Math.min(Math.max(settings.y + 120, workArea.y), workArea.y + workArea.height - c.height));
  return { x: Math.round(overSidebar), y: cy, width: c.width, height: c.height, side: "left" };
}

/**
 * The System Settings window's bounds, printed as a JSON line every 300 ms by one osascript process.
 * It asks the window server (CGWindowList), which gives any window's owner and bounds without the
 * Accessibility or Automation permissions that scripting System Events or Settings itself would ask for.
 */
export const SETTINGS_WATCHER_JXA = `
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
const out = $.NSFileHandle.fileHandleWithStandardOutput;
function settingsBounds() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  let best = null;
  for (const w of list) {
    const owner = w.kCGWindowOwnerName;
    if ((owner !== 'System Settings' && owner !== 'System Preferences') || w.kCGWindowLayer !== 0) continue;
    const b = w.kCGWindowBounds;
    if (!b || b.Width < 300 || b.Height < 200) continue;
    if (!best || b.Width * b.Height > best.width * best.height) best = { x: b.X, y: b.Y, width: b.Width, height: b.Height };
  }
  return best;
}
for (;;) {
  const line = JSON.stringify({ settings: settingsBounds() }) + '\\n';
  out.writeData($.NSString.alloc.initWithUTF8String(line).dataUsingEncoding($.NSUTF8StringEncoding));
  delay(0.3);
}
`;

/** A watcher line, or null if it isn't one. */
export function parseWatcherLine(line: string): { settings: Rect | null } | null {
  try {
    const v = JSON.parse(line) as { settings?: unknown };
    if (!v || typeof v !== "object" || !("settings" in v)) return null;
    const s = v.settings as Partial<Rect> | null;
    if (s === null) return { settings: null };
    const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n);
    return ok(s.x) && ok(s.y) && ok(s.width) && ok(s.height) ? { settings: { x: s.x!, y: s.y!, width: s.width!, height: s.height! } } : null;
  } catch {
    return null;
  }
}
