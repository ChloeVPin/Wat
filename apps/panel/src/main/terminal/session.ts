/**
 * One shell in wat's terminal: a pty in the main process, its command log (log.ts), and the
 * stream of what it prints, batched for the window that shows it.
 *
 * The shell is the user's, started by the user opening the terminal. wat writes to it only what
 * the user types or pastes there, and, after a click on a button that shows the exact command, a
 * rerun (see `typeLine`). Nothing a model writes reaches it.
 */
import crypto from "node:crypto";
import type * as Pty from "node-pty";
import { CommandLog, type LogEvent } from "./log";
import { shellStart, type ShellKind } from "./shells";

// The pty is a native module (node-pty), loaded when the first terminal opens: an app that only
// ever answers `wat` from another terminal never loads it.
const nodePty = (): typeof Pty => require("node-pty") as typeof Pty;

/** Printed but not yet drawn by the window: above this the shell's output is paused, below `LOW` it resumes. */
const HIGH = 2 * 1024 * 1024;
const LOW = 256 * 1024;

export type SessionSink = {
  data: (chunk: string) => void;
  event: (ev: LogEvent) => void;
  exit: (code: number, signal: number | undefined) => void;
};

export type TermSession = {
  readonly id: string;
  /** what the shell's marks carry; the window uses it to tell the shell's marks from a program's */
  readonly nonce: string;
  readonly kind: ShellKind;
  readonly shell: string;
  /** the pty's device, as `tty` prints it inside (null where the platform doesn't say) */
  readonly tty: string | null;
  readonly pid: number;
  readonly log: CommandLog;
  readonly alive: boolean;
  /** keys from the window */
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** the window drew this many characters */
  ack(chars: number): void;
  /** Type one command line and Enter at the prompt. False (and nothing typed) while a command is running. */
  typeLine(line: string): boolean;
  kill(): void;
};

export function startSession(o: {
  shell: string;
  scripts: string | null;
  cli: string | null;
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  version?: string;
  locale?: string;
  sink: SessionSink;
}): TermSession {
  const id = crypto.randomBytes(5).toString("hex");
  const nonce = crypto.randomBytes(12).toString("hex");
  const start = shellStart({ shell: o.shell, scripts: o.scripts, env: o.env, platform: o.platform, session: id, nonce, cli: o.cli, version: o.version, locale: o.locale });
  const cols = clamp(o.cols, 2, 1000, 80);
  const rows = clamp(o.rows, 1, 500, 24);
  const p = nodePty().spawn(start.file, start.args, { name: "xterm-256color", cols, rows, cwd: o.cwd, env: start.env });
  const log = new CommandLog({ session: id, nonce: start.kind === "other" ? null : nonce, cwd: o.cwd });
  let alive = true;
  let buf = "";
  let timer: NodeJS.Timeout | null = null;
  let unacked = 0;
  let paused = false;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!buf) return;
    const chunk = buf;
    buf = "";
    unacked += chunk.length;
    o.sink.data(chunk);
    if (!paused && unacked > HIGH) {
      paused = true;
      p.pause();
    }
  };
  p.onData((d) => {
    const events = log.push(d);
    buf += d;
    if (events.length) {
      // (what was printed before a command ended reaches the window before the news that it ended)
      flush();
      for (const ev of events) o.sink.event(ev);
    } else if (buf.length > 64 * 1024) flush();
    else timer ??= setTimeout(flush, 4);
  });
  p.onExit(({ exitCode, signal }) => {
    alive = false;
    flush();
    o.sink.exit(exitCode, signal);
  });
  const ptyName = (p as unknown as { ptsName?: string; _pty?: string }).ptsName ?? (p as unknown as { _pty?: string })._pty;
  return {
    id, nonce, kind: start.kind, shell: o.shell, log, pid: p.pid,
    tty: typeof ptyName === "string" && ptyName.startsWith("/dev/") ? ptyName : null,
    get alive() {
      return alive;
    },
    write(data) {
      if (alive && typeof data === "string" && data.length <= 1_000_000) p.write(data);
    },
    resize(c, r) {
      if (!alive) return;
      try {
        p.resize(clamp(c, 2, 1000, cols), clamp(r, 1, 500, rows));
      } catch {
        /* the shell went away between the check and the call */
      }
    },
    ack(chars) {
      if (!Number.isFinite(chars) || chars <= 0) return;
      unacked = Math.max(0, unacked - chars);
      if (paused && unacked < LOW) {
        paused = false;
        if (alive) p.resume();
      }
    },
    typeLine(line) {
      if (!alive || log.busy || !line.trim() || /[\0\r\n\x1b]/.test(line)) return false;
      // Something half-typed at the prompt would run glued to the command: clear the line first
      // (Ctrl+E, Ctrl+U), as the person would.
      p.write(`${log.typing ? "\x05\x15" : ""}${line}\r`);
      return true;
    },
    kill() {
      if (!alive) return;
      try {
        p.kill();
      } catch {
        /* already gone */
      }
    },
  };
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

/** `/dev/pts/3` and `pts/3` are the same terminal. */
export const sameTty = (a: string, b: string): boolean => a.replace(/^\/dev\//, "") === b.replace(/^\/dev\//, "");
