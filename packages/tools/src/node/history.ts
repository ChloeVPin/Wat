/** Shell history recorded by the wat shell hook: `$WAT_HOME/history.jsonl`. */
import fs from "node:fs/promises";
import path from "node:path";
import { redact, redactCommand } from "../redact.ts";
import type { ToolOutput } from "../specs.ts";
import { watHome } from "./allowlist.ts";
import { firstErrorLine } from "../practice.ts";

export type HistoryEntry = {
  id: string; cmd: string; cwd: string; exit: number;
  /** as recorded: unix seconds, unix ms or an ISO string */
  started: number | string;
  /** seconds */
  duration: number;
  tty: string;
  /** the tmux pane it was typed in ("" outside tmux) */
  tmuxPane: string;
};

const MAX_HISTORY_BYTES = 512 * 1024;
const TAIL_LINES = 200;
const TAIL_BYTES = 8 * 1024;

async function readTail(file: string, maxBytes: number): Promise<string | null> {
  let fh: fs.FileHandle | undefined;
  try {
    fh = await fs.open(file, "r");
    const { size } = await fh.stat();
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    let text = buf.toString("utf8");
    if (size > len) text = text.slice(text.indexOf("\n") + 1); // drop the partial first line
    return text;
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

export function startedToIso(started: number | string | undefined): string {
  if (typeof started === "number" && Number.isFinite(started) && started > 0) {
    return new Date(started < 1e11 ? started * 1000 : started).toISOString();
  }
  if (typeof started === "string" && started) {
    if (/^\d+(\.\d+)?$/.test(started)) return startedToIso(Number(started));
    const t = Date.parse(started);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  return "";
}

/** All recorded commands, oldest first. Malformed lines are skipped. */
export async function readHistory(home?: string): Promise<HistoryEntry[]> {
  const text = await readTail(path.join(watHome(home), "history.jsonl"), MAX_HISTORY_BYTES);
  if (!text) return [];
  const out: HistoryEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      if (!o || typeof o.cmd !== "string" || !o.cmd.trim()) continue;
      const started = typeof o.started === "number" || typeof o.started === "string" ? o.started : 0;
      out.push({
        id: typeof o.id === "string" && o.id ? o.id : `h_${started}`,
        cmd: o.cmd,
        cwd: typeof o.cwd === "string" ? o.cwd : "",
        exit: typeof o.exit === "number" ? o.exit : Number(o.exit) || 0,
        started,
        duration: typeof o.duration === "number" ? o.duration : Number(o.duration) || 0,
        tty: typeof o.tty === "string" ? o.tty : "",
        tmuxPane: typeof o.tmuxPane === "string" ? o.tmuxPane : "",
      });
    } catch { /* skip */ }
  }
  return out;
}

/** Most recent entry with this id. */
export async function findHistory(id: string, home?: string): Promise<HistoryEntry | null> {
  const all = await readHistory(home);
  for (let i = all.length - 1; i >= 0; i--) if (all[i]!.id === id) return all[i]!;
  return null;
}

const isWatCommand = (cmd: string) => /^\s*(?:\S*\/)?wat(?:\s|$)/.test(cmd);

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** Strip escape codes, keep the last 200 lines / 8KB, redact. */
export function tailOutput(raw: string): string {
  let text = raw.replace(ANSI_RE, "").replace(/\r\n/g, "\n").replace(/[^\n]*\r(?!\n)/g, "");
  text = text.replace(/\n+$/, "");
  let lines = text.split("\n");
  if (lines.length > TAIL_LINES) lines = lines.slice(-TAIL_LINES);
  text = lines.join("\n");
  if (Buffer.byteLength(text) > TAIL_BYTES) {
    const buf = Buffer.from(text);
    text = buf.subarray(buf.length - TAIL_BYTES).toString("utf8");
    const nl = text.indexOf("\n");
    if (nl >= 0 && nl < text.length - 1) text = text.slice(nl + 1);
    text = text.replace(/^�+/, "");
  }
  return redact(text).text;
}

export async function lastContext(home?: string): Promise<ToolOutput<"last_context">> {
  const all = await readHistory(home);
  let entry: HistoryEntry | undefined;
  for (let i = all.length - 1; i >= 0; i--) {
    if (!isWatCommand(all[i]!.cmd)) { entry = all[i]; break; }
  }
  if (!entry) return { historyId: "", cmd: "", exit: 0, cwd: "", output: "", at: "", captured: false };

  const wh = watHome(home);
  let raw: string | null = null;
  if (/^[A-Za-z0-9_.:-]+$/.test(entry.id)) raw = await readTail(path.join(wh, "capture", `${entry.id}.log`), 256 * 1024);
  if (raw === null) raw = await readTail(path.join(wh, "last-output.log"), 256 * 1024);
  return {
    historyId: entry.id,
    cmd: redactCommand(entry.cmd).text,
    exit: entry.exit,
    cwd: entry.cwd,
    output: raw === null ? "" : tailOutput(raw),
    at: startedToIso(entry.started),
    captured: raw !== null,
  };
}

/** A terminal, as the shell hook names it: its tty and, inside tmux, its pane. */
export type Terminal = { tty: string | null; tmuxPane: string | null };

/** Whether a recorded line was typed in `t` (the same rule `wat` uses to find its own terminal's last command). */
export function inTerminal(e: Pick<HistoryEntry, "tty" | "tmuxPane">, t: Terminal): boolean {
  if (t.tmuxPane) return e.tmuxPane === t.tmuxPane && (!t.tty || !e.tty || e.tty === t.tty);
  return !!t.tty && e.tty === t.tty;
}

export { firstErrorLine };

/**
 * What the shell hook recorded in terminal `t` after `since` (ms), oldest first, as Your turn reads
 * it: the command line (redacted), its exit and when. The hook records a line once it has ended.
 * Output is only there when something captured it (`wat run`, or wat's own capture for that line):
 * then its first error line comes too, else none. Nothing without a terminal to match.
 */
export async function seenSince(since: number, t: Terminal, home?: string): Promise<{ id: string; cmd: string; exit: number; at: number; cwd: string; line?: string }[]> {
  if (!t.tty && !t.tmuxPane) return [];
  const all = await readHistory(home);
  const out = [];
  for (const e of all) {
    const at = Date.parse(startedToIso(e.started));
    if (!(at > since) || isWatCommand(e.cmd) || !inTerminal(e, t)) continue;
    let line: string | undefined;
    if (e.exit !== 0 && /^[A-Za-z0-9_.:-]+$/.test(e.id)) {
      const raw = await readTail(path.join(watHome(home), "capture", `${e.id}.log`), 64 * 1024);
      if (raw) line = firstErrorLine(tailOutput(raw)) || undefined;
    }
    out.push({ id: e.id, cmd: redactCommand(e.cmd).text, exit: e.exit, at, cwd: e.cwd, ...(line ? { line } : {}) });
  }
  return out.slice(-20);
}
