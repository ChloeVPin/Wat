/**
 * Driving the user's terminal: type a command into it, or read what is on screen.
 * tmux first (works on every OS), then iTerm2 / Terminal.app via AppleScript on macOS,
 * then the clipboard. Commands are always passed as argv (`on run argv`), never
 * interpolated into a script or shell string.
 */
import { run, runWithInput, which } from "./exec.ts";

export type TerminalMethod = "tmux" | "iterm" | "terminal" | "clipboard";
export type SendResult = { ok: boolean; method: TerminalMethod; message: string };

const normTty = (tty: string) => (tty.startsWith("/dev/") ? tty : `/dev/${tty}`);
const validTty = (tty?: string): string | undefined =>
  tty && /^(?:\/dev\/)?[A-Za-z0-9/]+$/.test(tty) && tty !== "not a tty" ? normTty(tty) : undefined;

/** tmux pane id showing this tty; with no tty, the pane this process runs in (if any). */
export async function tmuxPaneFor(tty?: string): Promise<string | null> {
  if (!which("tmux")) return null;
  const t = validTty(tty);
  if (t) {
    // space-separated: tmux rewrites control characters such as tabs in -F output
    const r = await run("tmux", ["list-panes", "-a", "-F", "#{pane_id} #{pane_tty}"], { timeout: 3_000 });
    if (r.ok) {
      for (const line of r.stdout.split("\n")) {
        const [paneId, paneTty] = line.trim().split(" ");
        if (paneTty === t && paneId && /^%\d+$/.test(paneId)) return paneId;
      }
    }
    return null; // a tty was given and it is not a tmux pane: do not type into some other pane
  }
  if (process.env.TMUX) {
    const pane = process.env.TMUX_PANE;
    if (pane && /^%\d+$/.test(pane)) return pane;
    const r = await run("tmux", ["display-message", "-p", "#{pane_id}"], { timeout: 3_000 });
    const id = r.stdout.trim();
    if (r.ok && /^%\d+$/.test(id)) return id;
  }
  return null;
}

// argv: 1 = text, 2 = tty ("" → frontmost). Returns "ok" | "not-running" | "no-session".
const ITERM_SEND = `
on run argv
  set theText to item 1 of argv
  set theTty to item 2 of argv
  if application "iTerm2" is not running then return "not-running"
  tell application "iTerm2"
    if theTty is not "" then
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (tty of s) is theTty then
              tell s to write text theText
              return "ok"
            end if
          end repeat
        end repeat
      end repeat
      return "no-session"
    end if
    if (count of windows) is 0 then return "no-session"
    tell current session of current window to write text theText
    return "ok"
  end tell
end run`;

const TERMINAL_SEND = `
on run argv
  set theText to item 1 of argv
  set theTty to item 2 of argv
  if application "Terminal" is not running then return "not-running"
  tell application "Terminal"
    if theTty is not "" then
      repeat with w in windows
        repeat with t in tabs of w
          if (tty of t) is theTty then
            do script theText in t
            return "ok"
          end if
        end repeat
      end repeat
      return "no-session"
    end if
    if (count of windows) is 0 then return "no-session"
    do script theText in selected tab of front window
    return "ok"
  end tell
end run`;

const ITERM_READ = `
on run argv
  set theTty to item 1 of argv
  if application "iTerm2" is not running then return ""
  tell application "iTerm2"
    if theTty is not "" then
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (tty of s) is theTty then return contents of s
          end repeat
        end repeat
      end repeat
      return ""
    end if
    if (count of windows) is 0 then return ""
    return contents of current session of current window
  end tell
end run`;

const TERMINAL_READ = `
on run argv
  set theTty to item 1 of argv
  if application "Terminal" is not running then return ""
  tell application "Terminal"
    if theTty is not "" then
      repeat with w in windows
        repeat with t in tabs of w
          if (tty of t) is theTty then return history of t
        end repeat
      end repeat
      return ""
    end if
    if (count of windows) is 0 then return ""
    return history of selected tab of front window
  end tell
end run`;

async function osa(script: string, argv: string[], timeout = 5_000): Promise<string | null> {
  // `--` is not understood by osascript; arguments after the script are passed to `on run argv` verbatim.
  const r = await run("osascript", ["-e", script, ...argv], { timeout });
  return r.ok ? r.stdout.replace(/\n$/, "") : null;
}

/** Puts text on the clipboard; false when it couldn't. The app passes Electron's own, so no helper process outlives it. */
export type Copy = (text: string) => boolean | Promise<boolean>;

/** Copy text to the system clipboard. False when no clipboard tool is available. */
export async function copyToClipboard(text: string): Promise<boolean> {
  const candidates: Array<[string, string[]]> =
    process.platform === "darwin" ? [["pbcopy", []]]
    : process.platform === "win32" ? [["clip", []]]
    : [
        ...(process.env.WAYLAND_DISPLAY ? ([["wl-copy", []]] as Array<[string, string[]]>) : []),
        ["xclip", ["-selection", "clipboard"]],
        ["xsel", ["--clipboard", "--input"]],
        ...(process.env.WAYLAND_DISPLAY ? [] : ([["wl-copy", []]] as Array<[string, string[]]>)),
      ];
  for (const [cmd, args] of candidates) {
    if (!which(cmd)) continue;
    if (await runWithInput(cmd, args, text)) return true;
  }
  return false;
}

/**
 * Type `cmd` + Enter into the user's terminal. Falls back to copying it to the clipboard;
 * the result always says which method was used.
 */
export async function sendToTerminal(cmd: string, opts: { tty?: string; copy?: Copy } = {}): Promise<SendResult> {
  if (!cmd.trim() || /[\0\r\n]/.test(cmd)) {
    return { ok: false, method: "clipboard", message: "Refusing to send an empty or multi-line command." };
  }
  const tty = validTty(opts.tty);

  const pane = await tmuxPaneFor(opts.tty);
  if (pane) {
    const a = await run("tmux", ["send-keys", "-t", pane, "-l", "--", cmd], { timeout: 3_000 });
    if (a.ok) {
      const b = await run("tmux", ["send-keys", "-t", pane, "Enter"], { timeout: 3_000 });
      if (b.ok) return { ok: true, method: "tmux", message: "Sent to your tmux pane." };
    }
  }

  if (process.platform === "darwin") {
    const viaIterm = await osa(ITERM_SEND, [cmd, tty ?? ""]);
    if (viaIterm === "ok") return { ok: true, method: "iterm", message: "Sent to iTerm." };
    const viaTerminal = await osa(TERMINAL_SEND, [cmd, tty ?? ""]);
    if (viaTerminal === "ok") return { ok: true, method: "terminal", message: "Sent to Terminal." };
    if (tty) {
      // The recorded tab is gone; fall back to whatever is frontmost.
      if ((await osa(ITERM_SEND, [cmd, ""])) === "ok") return { ok: true, method: "iterm", message: "Sent to the front iTerm window." };
      if ((await osa(TERMINAL_SEND, [cmd, ""])) === "ok") return { ok: true, method: "terminal", message: "Sent to the front Terminal window." };
    }
  }

  if (await (opts.copy ?? copyToClipboard)(cmd)) {
    return { ok: true, method: "clipboard", message: "Couldn't reach your terminal, so the command is on your clipboard. Paste it to run." };
  }
  return { ok: false, method: "clipboard", message: "Couldn't reach your terminal and no clipboard tool is available. Copy the command manually." };
}

const lastLines = (text: string, n: number) => text.replace(/\s+$/, "").split("\n").slice(-n).join("\n");

/**
 * What is currently on the user's terminal (about the last 200 lines). The text is raw:
 * callers must pass it through `redact()` before it leaves the machine.
 */
export async function captureTerminal(opts: { tty?: string } = {}): Promise<{ text: string; method: "tmux" | "iterm" | "terminal" } | null> {
  const tty = validTty(opts.tty);
  const pane = await tmuxPaneFor(opts.tty);
  if (pane) {
    const r = await run("tmux", ["capture-pane", "-p", "-S", "-200", "-t", pane], { timeout: 3_000 });
    if (r.ok && r.stdout.trim()) return { text: lastLines(r.stdout, 200), method: "tmux" };
  }
  if (process.platform === "darwin") {
    for (const t of tty ? [tty, ""] : [""]) {
      const a = await osa(ITERM_READ, [t]);
      if (a && a.trim()) return { text: lastLines(a, 200), method: "iterm" };
      const b = await osa(TERMINAL_READ, [t]);
      if (b && b.trim()) return { text: lastLines(b, 200), method: "terminal" };
    }
  }
  return null;
}
