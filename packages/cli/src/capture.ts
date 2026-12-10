import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { captureFile, isSafeId, watHome } from "./paths.ts";
import { isWatInvocation, type HistoryEntry } from "./history.ts";

type Env = Record<string, string | undefined>;

export type OutputSource = "pipe" | "run" | "tmux" | "zellij" | "kitty" | "wezterm" | "iterm" | "terminal" | "none";

export interface CaptureResult {
  output: string | null;
  source: OutputSource;
  /** Why there is no output, in a few words ("kitty remote control is off"). */
  why?: string;
  /** What would make it work next time. */
  fix?: string;
}

export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** set when it never ran or was cut off: "ENOENT", "ETIMEDOUT", … */
  error?: string;
}
export type Exec = (cmd: string, args: string[], timeoutMs: number) => ExecResult;

export interface CaptureOptions {
  env?: Env;
  platform?: NodeJS.Platform;
  exec?: Exec;
  /** The terminal `wat` was typed in; scrollback is only read for a command that ran there. */
  tty?: string | null;
}

/** Most text we ever send to the app. */
export const MAX_OUTPUT_BYTES = 64 * 1024;
const SCROLLBACK_LINES = 200;

export const makeExec = (env: Env): Exec => (cmd, args, timeoutMs) => {
  const r = spawnSync(cmd, args, {
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
  const error = r.error ? ((r.error as NodeJS.ErrnoException).code ?? "ERROR") : undefined;
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ...(error ? { error } : {}) };
};

// CSI, OSC and two-character escape sequences.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

/** Keep the last `maxBytes` bytes of UTF-8 text without cutting a character in half. */
export function tailBytes(text: string, maxBytes: number = MAX_OUTPUT_BYTES): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start++;
  return buf.subarray(start).toString("utf8");
}

export function tailLines(text: string, n: number): string {
  const lines = text.split("\n");
  return lines.length <= n ? text : lines.slice(lines.length - n).join("\n");
}

// ── Finding the last command's output in a screenful of scrollback ──

/** A line where `wat` is the command word: `$ wat`, `❯ wat why did it fail`, `x 2>&1 | wat`. */
const WAT_LINE_RE = /(?:^|[^\w./-])wat(?:\s.*)?$/;
/** Characters a prompt can end with right before the command. */
const BOUNDARY_RE = /[^\w./~-]$/;
const squash = (s: string): string => s.replace(/\s+/g, "");

export interface CommandSpan {
  /** first line of the command as shown on screen */
  start: number;
  /** last line of the command (> start when the terminal wrapped it) */
  end: number;
  /** what came before the command on its line: the prompt */
  prompt: string;
}

/**
 * Where `cmd` was typed: the last line that ends with its first line (after the
 * prompt), or that has it followed by a right-hand prompt, or over which the
 * terminal wrapped it.
 */
export function findCommand(lines: string[], cmd: string, before: number = lines.length): CommandSpan | null {
  const first = cmd.split("\n")[0]!.trim();
  if (first.length < 2) return null;
  const atPrompt = (line: string, at: number): boolean => at === 0 || BOUNDARY_RE.test(line.slice(0, at));

  for (let i = before - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (line.endsWith(first) && atPrompt(line, line.length - first.length)) {
      return { start: i, end: i, prompt: line.slice(0, line.length - first.length) };
    }
  }
  // zsh RPROMPT / fish right prompt: `❯ npm test            ~/app main`
  for (let i = before - 1; i >= 0; i--) {
    const line = lines[i]!;
    const at = line.lastIndexOf(first + "  ");
    if (at >= 0 && atPrompt(line, at) && /^\s{2,}\S/.test(line.slice(at + first.length))) {
      return { start: i, end: i, prompt: line.slice(0, at) };
    }
  }
  // Soft-wrapped across lines by a terminal that does not join them back.
  const want = squash(first);
  if (want.length >= 20) {
    for (let i = before - 2; i >= 0; i--) {
      let joined = squash(lines[i]!);
      for (let k = 1; k <= 6 && i + k < before; k++) {
        joined += squash(lines[i + k]!);
        const at = joined.length - want.length;
        if (joined.endsWith(want) && at < squash(lines[i]!).length && at >= 0) {
          const cut = lines[i]!.indexOf(first.slice(0, 8));
          return { start: i, end: i + k, prompt: cut > 0 ? lines[i]!.slice(0, cut) : "" };
        }
      }
    }
  }
  return null;
}

export interface Extracted {
  text: string;
  /** whether the command line itself was found (so the text starts there) */
  found: boolean;
}

/**
 * Best-effort clean-up of terminal scrollback down to the last command's output:
 * from the line where `cmd` was typed to the next prompt, without the line on which
 * `wat` itself was typed, a repeated prompt header, or anything typed after.
 */
export function lastCommandOutput(text: string, cmd: string | null = null): Extracted {
  const lines = stripAnsi(text).replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  const trimEnd = (): void => {
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  };
  trimEnd();
  if (lines.length > 0 && WAT_LINE_RE.test(lines[lines.length - 1]!)) {
    lines.pop();
    trimEnd();
  }
  const span = cmd ? findCommand(lines, cmd) : null;
  if (!span) return { text: lines.join("\n"), found: false };

  let end = lines.length;
  // The output stops at the next prompt: a later line that starts with the same prompt and
  // is a `wat` typed earlier, an empty Enter, or a command the hook never records (` secret`).
  // Only a distinctive prompt (`~/app ❯`) ends it on any command: `$ ` also starts lines
  // that tools print themselves (yarn's `$ vite build`).
  const prompt = span.prompt;
  const bare = prompt.trimEnd();
  if (bare.length > 0) {
    for (let j = span.end + 1; j < end; j++) {
      const line = lines[j]!;
      if (line === bare) {
        end = j;
        break;
      }
      if (!line.startsWith(prompt)) continue;
      const rest = line.slice(prompt.length);
      if (rest.startsWith(" ") || rest.startsWith("\t") || isWatInvocation(rest) || bare.trim().length >= 3) {
        end = j;
        break;
      }
    }
  }
  // Two-line prompts print their first line again before the next command.
  const header = span.start > 0 ? lines[span.start - 1]! : "";
  while (end > span.end + 1 && lines[end - 1] === "") end--;
  if (header.trim().length > 0 && end > span.end + 1 && lines[end - 1] === header) end--;
  while (end > span.end + 1 && lines[end - 1] === "") end--;
  return { text: lines.slice(span.start, end).join("\n"), found: true };
}

/** Kept for callers that only want the text. */
export function cleanScrollback(text: string, entryCmd: string | null = null): string {
  return lastCommandOutput(text, entryCmd).text;
}

// ── Sources ──

/** (1) Output saved by `wat run` for this exact history entry. */
export function readRunCapture(entry: HistoryEntry | null, env: Env = process.env): string | null {
  if (!entry || !isSafeId(entry.id)) return null;
  let fd: number;
  try {
    fd = openSync(captureFile(entry.id, env), "r");
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - MAX_OUTPUT_BYTES - 4096);
    const buf = Buffer.alloc(size - start);
    const n = readSync(fd, buf, 0, buf.length, start);
    return tailBytes(stripAnsi(buf.subarray(0, n).toString("utf8")));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** What a scrollback reader got: the raw text, or why not and how to fix it. */
export type ReadResult = { ok: true; text: string } | { ok: false; why: string; fix?: string };

export interface Reader {
  source: Exclude<OutputSource, "pipe" | "run" | "none">;
  /** Human name, as the user knows the terminal. */
  name: string;
  /** How wat reads it, for `wat doctor`. */
  via: string;
  /** What it takes to make it work, for `wat doctor` (null: nothing). */
  needs: string | null;
  read(env: Env, exec: Exec): ReadResult;
}

const firstLine = (s: string): string => s.trim().split("\n")[0]?.trim() ?? "";
const failed = (what: string, r: ExecResult): string =>
  r.error === "ENOENT" ? `\`${what.split(" ")[0]}\` is not on PATH`
  : r.status === null ? `${what} did not answer`
  : `${what} failed${firstLine(r.stderr) ? `: ${firstLine(r.stderr).slice(0, 160)}` : ""}`;

/** Try each candidate binary in turn; one that is not installed moves on to the next. */
function execFirst(exec: Exec, bins: string[], args: string[], timeoutMs: number): ExecResult {
  let last: ExecResult = { status: null, stdout: "", stderr: "", error: "ENOENT" };
  for (const bin of bins) {
    last = exec(bin, args, timeoutMs);
    if (last.error !== "ENOENT") return last;
  }
  return last;
}

export const tmux: Reader = {
  source: "tmux",
  name: "tmux",
  via: "tmux capture-pane",
  needs: null,
  read(env, exec) {
    const args = ["capture-pane", "-p", "-J", "-S", `-${SCROLLBACK_LINES}`];
    if (env.TMUX_PANE) args.push("-t", env.TMUX_PANE);
    const r = exec("tmux", args, 2000);
    if (r.status !== 0) return { ok: false, why: failed("tmux capture-pane", r), fix: "make sure `tmux` is on PATH" };
    return { ok: true, text: r.stdout };
  },
};

const ZELLIJ_FIX = "update Zellij";
export const zellij: Reader = {
  source: "zellij",
  name: "Zellij",
  via: "zellij action dump-screen",
  needs: null,
  read(env, exec) {
    // Zellij 0.44 and newer: the pane wat was typed in, straight to stdout.
    const pane = env.ZELLIJ_PANE_ID && /^\d+$/.test(env.ZELLIJ_PANE_ID) ? ["--pane-id", env.ZELLIJ_PANE_ID] : [];
    const now = exec("zellij", ["action", "dump-screen", "--full", ...pane], 3000);
    if (now.status === 0) return { ok: true, text: now.stdout };
    if (now.error === "ENOENT") return { ok: false, why: "the `zellij` command is not on PATH", fix: "add Zellij's directory to PATH" };
    if (now.status === null) return { ok: false, why: failed("zellij action dump-screen", now) };

    // Older Zellij only writes the focused pane to a file: a private one under $WAT_HOME, removed right after.
    const dir = join(watHome(env), "tmp");
    const file = join(dir, `zellij-${process.pid}-${Date.now()}.txt`);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch {
      return { ok: false, why: `can't write to ${dir}` };
    }
    try {
      const r = exec("zellij", ["action", "dump-screen", "--full", file], 3000);
      if (r.status !== 0) return { ok: false, why: failed("zellij action dump-screen", r), fix: ZELLIJ_FIX };
      // The server writes the dump, possibly just after the client has exited: wait for it to settle,
      // 800 ms by the clock (a busy machine stretches each 25 ms nap).
      let last = -1;
      for (const until = Date.now() + 800; ; ) {
        let size = -1;
        try {
          size = statSync(file).size;
        } catch {
          /* not yet */
        }
        if (size > 0 && size === last) return { ok: true, text: readFileSync(file, "utf8") };
        last = size;
        if (Date.now() >= until) break;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
      if (last > 0) return { ok: true, text: readFileSync(file, "utf8") };
      return { ok: false, why: "zellij did not write the screen dump", fix: ZELLIJ_FIX };
    } finally {
      try {
        unlinkSync(file);
      } catch {
        /* never written */
      }
    }
  },
};

const KITTY_FIX = "add  allow_remote_control yes  to kitty.conf, then restart kitty";
export const kitty: Reader = {
  source: "kitty",
  name: "kitty",
  via: "kitty @ get-text",
  needs: "allow_remote_control yes  in kitty.conf",
  read(env, exec) {
    const args = ["@", "get-text", "--extent", "all"];
    if (env.KITTY_WINDOW_ID && /^\d+$/.test(env.KITTY_WINDOW_ID)) args.push("--match", `id:${env.KITTY_WINDOW_ID}`);
    const bins = ["kitty", ...(process.platform === "darwin" ? ["/Applications/kitty.app/Contents/MacOS/kitty"] : [])];
    const r = execFirst(exec, bins, args, 2500);
    if (r.status === 0) return { ok: true, text: tailLines(r.stdout.replace(/\s+$/, ""), SCROLLBACK_LINES * 2) };
    if (r.error === "ENOENT") return { ok: false, why: "the `kitty` command is not on PATH", fix: "add kitty's directory to PATH" };
    if (r.status === null || /remote control|allow_remote_control|timed out/i.test(r.stderr)) {
      return { ok: false, why: "kitty remote control is off", fix: KITTY_FIX };
    }
    return { ok: false, why: failed("kitty @ get-text", r), fix: KITTY_FIX };
  },
};

export const wezterm: Reader = {
  source: "wezterm",
  name: "WezTerm",
  via: "wezterm cli get-text",
  needs: null,
  read(env, exec) {
    const args = ["cli", "get-text", `--start-line=-${SCROLLBACK_LINES}`];
    if (env.WEZTERM_PANE && /^\d+$/.test(env.WEZTERM_PANE)) args.push("--pane-id", env.WEZTERM_PANE);
    // WezTerm tells its panes where it lives; on macOS the CLI is not on PATH by default.
    const gui = env.WEZTERM_EXECUTABLE;
    const bins = ["wezterm", ...(gui && gui.startsWith("/") ? [join(dirname(gui), "wezterm")] : [])];
    const r = execFirst(exec, bins, args, 2500);
    if (r.status === 0) return { ok: true, text: r.stdout };
    if (r.error === "ENOENT") return { ok: false, why: "the `wezterm` command is not on PATH", fix: "add WezTerm's directory to PATH" };
    if (/unrecognized subcommand|unexpected argument/i.test(r.stderr)) return { ok: false, why: "this WezTerm has no `cli get-text`", fix: "update WezTerm (20230320 or newer)" };
    return { ok: false, why: failed("wezterm cli get-text", r) };
  },
};

const appleScript = (source: "iterm" | "terminal", name: string, app: string, script: string): Reader => ({
  source,
  name,
  via: "AppleScript",
  needs: "Automation permission (macOS asks once)",
  read(_env, exec) {
    const r = exec("osascript", ["-e", script], 4000);
    if (r.status === 0) return { ok: true, text: tailLines(r.stdout.replace(/\s+$/, ""), SCROLLBACK_LINES + 1) };
    if (r.stderr.includes("-1743")) {
      return { ok: false, why: `not allowed to read ${name}'s scrollback`, fix: `System Settings → Privacy & Security → Automation → allow your terminal to control ${app}` };
    }
    return { ok: false, why: failed("osascript", r) };
  },
});

export const iterm = appleScript("iterm", "iTerm2", "iTerm", 'tell application "iTerm2" to tell current session of current window to get contents');
export const terminalApp = appleScript("terminal", "Terminal", "Terminal", 'tell application "Terminal" to get history of selected tab of front window');

/** Every reader, in the order `wat doctor` lists them. */
export const READERS: Reader[] = [tmux, zellij, kitty, wezterm, iterm, terminalApp];

/**
 * The reader for the terminal `wat` runs in. Multiplexers come first: inside tmux the
 * outer terminal only shows tmux's own drawing of the screen.
 */
export function detectReader(env: Env, platform: NodeJS.Platform = process.platform): Reader | null {
  if (env.TMUX) return tmux;
  if (env.ZELLIJ !== undefined && env.ZELLIJ_SESSION_NAME) return zellij;
  if (env.KITTY_WINDOW_ID) return kitty;
  if (env.WEZTERM_PANE !== undefined || env.TERM_PROGRAM === "WezTerm") return wezterm;
  if (platform === "darwin" && env.TERM_PROGRAM === "iTerm.app") return iterm;
  if (platform === "darwin" && env.TERM_PROGRAM === "Apple_Terminal") return terminalApp;
  return null;
}

const TERMINAL_NAMES: Record<string, string> = {
  vscode: "VS Code's terminal",
  ghostty: "Ghostty",
  WarpTerminal: "Warp",
  Hyper: "Hyper",
  Tabby: "Tabby",
  rio: "Rio",
  "iTerm.app": "iTerm2",
  Apple_Terminal: "Terminal",
};

/** A name for a terminal wat cannot read, for honest messages. */
export function terminalName(env: Env): string | null {
  if (env.TERM_PROGRAM && TERMINAL_NAMES[env.TERM_PROGRAM]) return TERMINAL_NAMES[env.TERM_PROGRAM]!;
  if (env.TERM === "alacritty" || env.ALACRITTY_WINDOW_ID) return "Alacritty";
  if (env.TERM === "xterm-ghostty" || env.GHOSTTY_RESOURCES_DIR) return "Ghostty";
  if (env.KONSOLE_VERSION) return "Konsole";
  if (env.VTE_VERSION) return "this terminal";
  return null;
}

/**
 * Finds the failed command's output without ever re-running it:
 * `wat run` capture → multiplexer or terminal scrollback → none.
 */
export function captureOutput(entry: HistoryEntry | null, opts: CaptureOptions = {}): CaptureResult {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const exec = opts.exec ?? makeExec(env);
  const cmd = entry?.cmd ?? null;

  const saved = readRunCapture(entry, env);
  if (saved !== null) return { output: saved, source: "run" };

  // A command from another terminal is not on this screen; this screen would be the wrong output.
  if (entry?.tty && opts.tty && entry.tty !== opts.tty) {
    return { output: null, source: "none", why: "it ran in another terminal" };
  }

  const reader = detectReader(env, platform);
  if (!reader) return { output: null, source: "none" };
  const r = reader.read(env, exec);
  if (!r.ok) return { output: null, source: "none", why: r.why, ...(r.fix ? { fix: r.fix } : {}) };
  const { text } = lastCommandOutput(r.text, cmd);
  return text.length > 0 ? { output: tailBytes(text), source: reader.source } : { output: null, source: "none", why: "its output is no longer on screen" };
}

/** A command short enough to quote back in one line. */
export function shortCmd(cmd: string, max = 48): string {
  const flat = cmd.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

