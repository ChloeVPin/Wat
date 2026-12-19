import { homedir } from "node:os";
import { join } from "node:path";

type Env = Record<string, string | undefined>;

/** `$WAT_HOME`, default `~/.wat`. */
export function watHome(env: Env = process.env): string {
  const override = env.WAT_HOME;
  return override && override.length > 0 ? override : join(homedir(), ".wat");
}

export function runtimeFile(env: Env = process.env): string {
  return join(watHome(env), "runtime.json");
}

export function historyFile(env: Env = process.env): string {
  return join(watHome(env), "history.jsonl");
}

/** The field guide (the panel writes it; `wat forget` deletes it). */
export function guideFile(env: Env = process.env): string {
  return join(watHome(env), "field-guide.json");
}

/** What the agent guard asked today, for the agents screen (the panel writes it; `wat forget` deletes it). */
export function guardLogFile(env: Env = process.env): string {
  return join(watHome(env), "guard-log.jsonl");
}

/** What wat's terminal showed in each tab, kept for its next launch (the app writes it; `wat forget` deletes it). */
export function screensDir(env: Env = process.env): string {
  return join(watHome(env), "screens");
}

export function captureDir(env: Env = process.env): string {
  return join(watHome(env), "capture");
}

/** Ids come from files other processes write; never let one escape the capture dir. */
export function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9_.-]{1,128}$/.test(id) && !id.startsWith(".");
}

export function captureFile(id: string, env: Env = process.env): string {
  if (!isSafeId(id)) throw new Error(`unsafe capture id: ${id}`);
  return join(captureDir(env), `${id}.log`);
}

export function lastOutputFile(env: Env = process.env): string {
  return join(watHome(env), "last-output.log");
}
