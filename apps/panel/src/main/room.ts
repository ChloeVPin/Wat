/**
 * macOS: when the panel slides in over a terminal, the terminal's front window narrows so the
 * panel sits beside it instead of on top of it, and widens back when the panel hides.
 *
 * Only the front window of a known terminal app is touched, only its right edge moves, and it
 * is only put back if nobody moved it in the meantime. Off with `"makeRoom": false` in
 * ~/.wat/config.json or WAT_MAKE_ROOM=0. Needs macOS's Automation permission for the terminal
 * (asked once by macOS); without it this quietly does nothing.
 */
import { execFile } from "node:child_process";

const SCRIPTABLE = new Set(["Terminal", "iTerm2"]);
const TERMINALS = new Set([...SCRIPTABLE, "Ghostty", "WezTerm", "wezterm-gui", "Warp", "Alacritty", "kitty", "Hyper", "Tabby", "Rio"]);
const GAP = 12;
const MIN_WIDTH = 520;
const STEPS = 9;

type Bounds = [number, number, number, number]; // left, top, right, bottom
let moved: { app: string; from: Bounds; to: Bounds } | null = null;
let busy: Promise<void> = Promise.resolve();

function osa(script: string): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("osascript", ["-e", script], { timeout: 3000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim()))),
  );
}

const quote = (s: string) => `"${s.replace(/[\\"]/g, "")}"`;

async function frontApp(): Promise<string> {
  return osa('tell application "System Events" to get name of first application process whose frontmost is true');
}

async function readBounds(app: string): Promise<Bounds | null> {
  const out = SCRIPTABLE.has(app)
    ? await osa(`tell application ${quote(app)} to get bounds of front window`)
    : await osa(`tell application "System Events" to tell process ${quote(app)} to get {position, size} of front window`);
  const n = out.split(/[,\s]+/).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  // System Events gives position and size; the scriptable apps give edges.
  return SCRIPTABLE.has(app) ? [n[0], n[1], n[2], n[3]] : [n[0], n[1], n[0] + n[2], n[1] + n[3]];
}

/** Moves the right edge from one x to another in a few eased steps, in one osascript run. */
function slide(app: string, b: Bounds, toRight: number): Promise<string> {
  const xs = Array.from({ length: STEPS }, (_, i) => {
    const t = (i + 1) / STEPS;
    const eased = 1 - (1 - t) ** 3;
    return Math.round(b[2] + (toRight - b[2]) * eased);
  });
  const list = `{${xs.join(", ")}}`;
  const script = SCRIPTABLE.has(app)
    ? `tell application ${quote(app)}
  set w to front window
  repeat with r in ${list}
    set bounds of w to {${b[0]}, ${b[1]}, r, ${b[3]}}
    delay 0.012
  end repeat
end tell`
    : `tell application "System Events" to tell process ${quote(app)}
  set w to front window
  repeat with r in ${list}
    set size of w to {r - ${b[0]}, ${b[3] - b[1]}}
    delay 0.012
  end repeat
end tell`;
  return osa(script);
}

/**
 * Call as the panel appears; `panelLeft` is the panel's left edge in screen points. The terminal is
 * found by being the app in front, so a panel that takes the keys must wait for that to be read:
 * `then` runs once it has been (at most 300 ms on), and is where the panel takes focus.
 */
export function makeRoom(panelLeft: number, panelTop: number, panelBottom: number, then: () => void = () => {}): void {
  let done = false;
  const go = () => {
    if (!done) (done = true), then();
  };
  if (process.platform !== "darwin") return go();
  const cap = setTimeout(go, 300);
  busy = busy.then(async () => {
    try {
      const app = await frontApp().finally(() => (clearTimeout(cap), go()));
      if (!TERMINALS.has(app)) return;
      const b = await readBounds(app);
      if (!b) return;
      const [left, top, right, bottom] = b;
      const overlapsY = top < panelBottom && bottom > panelTop;
      const target = panelLeft - GAP;
      if (!overlapsY || right <= target || left >= panelLeft || target - left < MIN_WIDTH) return;
      await slide(app, b, target);
      moved = { app, from: b, to: [left, top, target, bottom] };
    } catch {
      /* no permission, no window, or not a terminal: leave everything as it was */
    }
  });
}

/** Call as the panel hides: widens the terminal back, unless it was moved or resized since. */
export function giveBackRoom(): void {
  if (process.platform !== "darwin") return;
  busy = busy.then(async () => {
    const m = moved;
    moved = null;
    if (!m) return;
    try {
      const now = await readBounds(m.app);
      if (!now || now.some((v, i) => Math.abs(v - m.to[i]) > 2)) return;
      await slide(m.app, now, m.from[2]);
    } catch {
      /* the window is gone or permission was revoked */
    }
  });
}
