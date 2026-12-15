/**
 * The guard's day: a line for each question the agent guard put on the panel, so the agents screen
 * can say what it stopped today. Only the app's main process writes it, when a question is over.
 *
 *   ~/.wat/guard-log.jsonl (mode 600)
 *   {"at":"2026-12-18T10:42:07.000Z","agent":"claude","cwd":"/Users/sam/code/api","command":"git push --force origin main","end":"safe"}
 *
 * The command is the one the panel showed: secrets redacted (redact.ts), cut to 200 characters.
 * Nothing else about the question is kept. Lines older than two days go on the next write, and at
 * most 400 are kept. `wat forget` deletes the file with the field guide.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redactCommand } from "../redact.ts";
import { GUARD_ENDS, type GuardEnd, type GuardLine } from "../agents.ts";
import { watHome } from "./allowlist.ts";

export { GUARD_ENDS, type GuardEnd, type GuardLine };

const KEEP_MS = 2 * 24 * 3600_000;
const KEEP_LINES = 400;
const COMMAND_CHARS = 200;
const KINDS = new Set(["claude", "codex", "copilot", "gemini", "cursor"]);

export const guardLogFile = (home?: string) => path.join(watHome(home), "guard-log.jsonl");

/** One line of the file, checked field by field; null when it isn't one. */
export function readGuardLine(text: string): GuardLine | null {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  const r = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  if (typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) return null;
  if (typeof r.agent !== "string" || !KINDS.has(r.agent)) return null;
  if (typeof r.cwd !== "string" || !path.isAbsolute(r.cwd)) return null;
  if (typeof r.command !== "string" || r.command.length > COMMAND_CHARS) return null;
  if (typeof r.end !== "string" || !(GUARD_ENDS as readonly string[]).includes(r.end)) return null;
  return { at: r.at, agent: r.agent as GuardLine["agent"], cwd: r.cwd, command: r.command, end: r.end as GuardEnd };
}

/** The lines kept now, oldest first (a missing or unreadable file is no lines). */
export async function readGuardLog(home?: string, now = Date.now()): Promise<GuardLine[]> {
  const text = await fs.readFile(guardLogFile(home), "utf8").catch(() => "");
  return text
    .split("\n")
    .map(readGuardLine)
    .filter((l): l is GuardLine => !!l && now - Date.parse(l.at) < KEEP_MS);
}

/** Add one question's end. The command is redacted again and cut here, whatever the caller did. */
export async function recordGuard(line: { agent: GuardLine["agent"]; cwd: string; command: string; end: GuardEnd; at?: number }, home?: string): Promise<void> {
  if (!KINDS.has(line.agent) || !path.isAbsolute(line.cwd) || !(GUARD_ENDS as readonly string[]).includes(line.end)) return;
  const now = line.at ?? Date.now();
  const flat = redactCommand(line.command).text.replace(/\s+/g, " ").trim();
  const command = flat.length > COMMAND_CHARS ? `${flat.slice(0, COMMAND_CHARS - 1)}…` : flat;
  // the agents screen sees a process's real folder; an agent may report it through a symlink
  const cwd = await fs.realpath(line.cwd).catch(() => line.cwd);
  const next: GuardLine = { at: new Date(now).toISOString(), agent: line.agent, cwd, command, end: line.end };
  const kept = [...(await readGuardLog(home, now)), next].slice(-KEEP_LINES);
  const file = guardLogFile(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString("hex")}`;
  await fs.writeFile(tmp, kept.map((l) => JSON.stringify(l)).join("\n") + "\n", { mode: 0o600, flag: "wx" });
  try {
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}
