import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { captureFile, isSafeId } from "./paths.ts";
import type { HistoryEntry } from "./history.ts";

type Env = Record<string, string | undefined>;

export type OutputSource = "pipe" | "run" | "tmux" | "iterm" | "terminal" | "none";

export interface CaptureResult {
  output: string | null;
  source: OutputSource;
  /** One-line explanation to show the user (stderr), e.g. a permission problem. */
  note?: string;
}

export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type Exec = (cmd: string, args: string[], timeoutMs: number) => ExecResult;

export interface CaptureOptions {
  env?: Env;
  platform?: NodeJS.Platform;
  exec?: Exec;
}

/** Most text we ever send to the app. */
export const MAX_OUTPUT_BYTES = 64 * 1024;
const SCROLLBACK_LINES = 200;

const makeExec = (env: Env): Exec => (cmd, args, timeoutMs) => {
  const r = spawnSync(cmd, args, {
    env: env as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
const defaultExec: Exec = makeExec(process.env);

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

/** A line where `wat` is the command word: `$ wat`, `❯ wat why did it fail`, `x 2>&1 | wat`. */
const WAT_LINE_RE = /(?:^|[^\w./-])wat(?:\s.*)?$/;

/**
 * Best-effort clean-up of terminal scrollback: drop the trailing prompt line on
 * which `wat` itself was typed, and when the failing command can be found, start there.
 */
export function cleanScrollback(text: string, entryCmd: string | null = null): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length > 0 && WAT_LINE_RE.test(lines[lines.length - 1]!)) {
    lines.pop();
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  }
  const first = entryCmd?.split("\n")[0]?.trim() ?? "";
  if (first.length >= 2) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i]!.endsWith(first)) {
        lines.splice(0, i);
        break;
      }
    }
  }
  return lines.join("\n");
}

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

/** (2) The visible pane plus 200 lines of scrollback from tmux. */
export function captureTmux(pane: string | null, entryCmd: string | null = null, exec: Exec = defaultExec): string | null {
  const args = ["capture-pane", "-p", "-J", "-S", `-${SCROLLBACK_LINES}`];
  if (pane) args.push("-t", pane);
  const r = exec("tmux", args, 2000);
  if (r.status !== 0) return null;
  const cleaned = cleanScrollback(r.stdout, entryCmd);
  return cleaned.length > 0 ? tailBytes(cleaned) : null;
}

const MAC_TERMINALS = {
  "iTerm.app": {
    source: "iterm",
    name: "iTerm2",
    script: 'tell application "iTerm2" to tell current session of current window to get contents',
  },
  Apple_Terminal: {
    source: "terminal",
    name: "Terminal",
    script: 'tell application "Terminal" to get history of selected tab of front window',
  },
} as const;

export type MacTerminal = keyof typeof MAC_TERMINALS;

export function macTerminal(env: Env): MacTerminal | null {
  const t = env.TERM_PROGRAM;
  return t === "iTerm.app" || t === "Apple_Terminal" ? t : null;
}

/** (3) iTerm2 / Terminal.app scrollback via AppleScript. */
export function captureMacTerminal(which: MacTerminal, entryCmd: string | null = null, exec: Exec = defaultExec): CaptureResult | null {
  const t = MAC_TERMINALS[which];
  const r = exec("osascript", ["-e", t.script], 4000);
  if (r.status !== 0) {
    if (r.stderr.includes("-1743")) {
      return {
        output: null,
        source: "none",
        note: `wat: not allowed to read ${t.name} scrollback — enable it in System Settings → Privacy & Security → Automation`,
      };
    }
    return null;
  }
  const cleaned = cleanScrollback(tailLines(r.stdout.replace(/\s+$/, ""), SCROLLBACK_LINES + 1), entryCmd);
  return cleaned.length > 0 ? { output: tailBytes(cleaned), source: t.source } : null;
}

/**
 * Finds the failed command's output without ever re-running it:
 * `wat run` capture → tmux → iTerm2 / Terminal.app → none.
 */
export function captureOutput(entry: HistoryEntry | null, opts: CaptureOptions = {}): CaptureResult {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const exec = opts.exec ?? makeExec(env);
  const cmd = entry?.cmd ?? null;

  const saved = readRunCapture(entry, env);
  if (saved !== null) return { output: saved, source: "run" };

  if (env.TMUX) {
    const out = captureTmux(env.TMUX_PANE ?? null, cmd, exec);
    if (out !== null) return { output: out, source: "tmux" };
  }

  let note: string | undefined;
  const mac = platform === "darwin" ? macTerminal(env) : null;
  if (mac && !env.TMUX) {
    const r = captureMacTerminal(mac, cmd, exec);
    if (r?.output != null) return r;
    note = r?.note;
  }

  return { output: null, source: "none", ...(note ? { note } : {}) };
}
