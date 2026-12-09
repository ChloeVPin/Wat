/** Shell history recorded by the wat shell hook: `$WAT_HOME/history.jsonl`. */
import fs from "node:fs/promises";
import path from "node:path";
import { redact, redactCommand } from "../redact.ts";
import type { ToolOutput } from "../specs.ts";
import { watHome } from "./allowlist.ts";

export type HistoryEntry = {
  id: string; cmd: string; cwd: string; exit: number;
  /** as recorded: unix seconds, unix ms or an ISO string */
  started: number | string;
  /** seconds */
  duration: number;
  tty: string;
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
