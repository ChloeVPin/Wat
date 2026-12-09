import { appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readSync, readlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname } from "node:path";
import { isatty } from "node:tty";
import { historyFile } from "./paths.ts";

type Env = Record<string, string | undefined>;

/** One line of `$WAT_HOME/history.jsonl` — written by the shell hook and by `wat run`. */
export interface HistoryEntry {
  id: string;
  cmd: string;
  cwd: string;
  exit: number | null;
  /** epoch milliseconds */
  started: number;
  /** milliseconds */
  duration: number;
  tty: string | null;
  tmuxPane: string | null;
  /** present only on entries appended by `wat run` */
  source?: "run";
}

const READ_TAIL_BYTES = 256 * 1024;

/** Words that may precede the real command word. */
const PREFIX_WORDS = new Set(["noglob", "command", "exec", "builtin", "nocorrect", "time", "sudo", "env", "npx"]);

/**
 * True when a recorded command line is itself a wat invocation (`wat`, `wat why?`,
 * `npm test 2>&1 | wat`, `wat run -- …`). Those are skipped when looking for
 * "the command the user is asking about".
 */
export function isWatInvocation(cmd: string): boolean {
  for (const segment of cmd.split(/\|\||&&|\|&|[|;&\n]/)) {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < words.length) {
      const w = words[i]!;
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIX_WORDS.has(w)) i++;
      else break;
    }
    const word = (words[i] ?? "").replace(/^["']|["']$/g, "");
    const name = basename(word);
    if (name === "wat" || name === "wat.mjs") return true;
  }
  return false;
}

function parseLine(line: string): HistoryEntry | null {
  if (!line.startsWith("{")) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.cmd !== "string") return null;
  return {
    id: o.id,
    cmd: o.cmd,
    cwd: typeof o.cwd === "string" ? o.cwd : "",
    exit: typeof o.exit === "number" ? o.exit : null,
    started: typeof o.started === "number" ? o.started : 0,
    duration: typeof o.duration === "number" ? o.duration : 0,
    tty: typeof o.tty === "string" ? o.tty : null,
    tmuxPane: typeof o.tmuxPane === "string" ? o.tmuxPane : null,
    ...(o.source === "run" ? { source: "run" as const } : {}),
  };
}

/** Entries in file order (oldest first). Reads only the tail of the file; bad lines are skipped. */
export function readHistory(env: Env = process.env): HistoryEntry[] {
  let fd: number;
  try {
    fd = openSync(historyFile(env), "r");
  } catch {
    return [];
  }
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - READ_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    const n = readSync(fd, buf, 0, buf.length, start);
    const lines = buf.subarray(0, n).toString("utf8").split("\n");
    if (start > 0) lines.shift(); // first line is probably cut in half
    const out: HistoryEntry[] = [];
    for (const line of lines) {
      const entry = parseLine(line);
      if (entry) out.push(entry);
    }
    return out;
  } catch {
    return [];
  } finally {
    closeSync(fd);
  }
}

export interface Where {
  tty: string | null;
  tmuxPane: string | null;
}

/**
 * The last recorded command that isn't a wat invocation. Entries from the
 * terminal `wat` was typed in win over newer entries from other terminals.
 */
export function pickEntry(entries: HistoryEntry[], where: Where = { tty: null, tmuxPane: null }): HistoryEntry | null {
  const candidates = entries.filter((e) => !isWatInvocation(e.cmd));
  if (candidates.length === 0) return null;
  const here = (e: HistoryEntry): boolean =>
    (where.tmuxPane !== null && e.tmuxPane === where.tmuxPane && (where.tty === null || e.tty === null || e.tty === where.tty)) ||
    (where.tmuxPane === null && where.tty !== null && e.tty === where.tty);
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (here(candidates[i]!)) return candidates[i]!;
  }
  return candidates[candidates.length - 1]!;
}

/** Last entry written by the shell hook (as opposed to `wat run`), if any. */
export function lastHookEntry(entries: HistoryEntry[]): HistoryEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]!.source !== "run") return entries[i]!;
  }
  return null;
}

export function appendEntry(entry: HistoryEntry, env: Env = process.env): void {
  const file = historyFile(env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
}

export function newHistoryId(now: number = Date.now()): string {
  return `h_${now}_${Math.floor(Math.random() * 32768)}`;
}

/** The controlling terminal's device path (same string the hook records), or null. */
export function currentTty(): string | null {
  for (const fd of [0, 2, 1]) {
    let tty = false;
    try {
      tty = isatty(fd);
    } catch {
      tty = false;
    }
    if (!tty) continue;
    if (process.platform === "linux") {
      try {
        const p = readlinkSync(`/proc/self/fd/${fd}`);
        if (p.startsWith("/dev/")) return p;
      } catch {
        // fall through to tty(1)
      }
    }
    const r = spawnSync("tty", [], { stdio: [fd, "pipe", "ignore"], encoding: "utf8", timeout: 1000 });
    const name = (r.stdout ?? "").trim();
    if (r.status === 0 && name.startsWith("/dev/")) return name;
  }
  return null;
}
