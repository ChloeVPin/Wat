import { spawn, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { runtimeFile, watHome } from "./paths.ts";
import type { OutputSource } from "./capture.ts";

type Env = Record<string, string | undefined>;

/** `$WAT_HOME/runtime.json`, written by the running app. */
export interface Runtime {
  port: number;
  token: string;
  pid: number;
}

export interface AskContext {
  historyId: string | null;
  cmd: string | null;
  exit: number | null;
  cwd: string;
  output: string | null;
  outputSource: OutputSource;
  tty: string | null;
  tmuxPane: string | null;
  term: string | null;
  /** ISO timestamp */
  at: string;
}

export interface AskBody {
  question: string | null;
  context: AskContext;
  /** wat's own terminal (WAT_TERMINAL_SESSION): the app opens its panel in that window, with that terminal's command log */
  session?: string;
}

/** The only host the bearer token is ever sent to. */
export const APP_HOST = "127.0.0.1";

export function assertLoopback(host: string): void {
  if (host !== APP_HOST) throw new Error(`refusing to send the wat token to ${host} (only ${APP_HOST} is allowed)`);
}

export interface RuntimeRead {
  runtime: Runtime | null;
  /** Why there is no usable runtime, or a non-fatal problem (permissions). */
  warning?: string;
}

export function readRuntime(env: Env = process.env): RuntimeRead {
  const file = runtimeFile(env);
  let text: string;
  let mode: number;
  try {
    mode = statSync(file).mode & 0o777;
    text = readFileSync(file, "utf8");
  } catch {
    return { runtime: null };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { runtime: null, warning: `${file} is not valid JSON` };
  }
  if (typeof raw !== "object" || raw === null) return { runtime: null, warning: `${file} is malformed` };
  const o = raw as Record<string, unknown>;
  for (const key of ["host", "hostname", "url"]) {
    const v = o[key];
    if (v !== undefined && v !== APP_HOST) {
      return { runtime: null, warning: `${file} points at ${String(v)}; wat only talks to ${APP_HOST}` };
    }
  }
  const { port, token, pid } = o;
  if (
    typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535 ||
    typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token) ||
    typeof pid !== "number" || !Number.isInteger(pid) || pid < 1
  ) {
    return { runtime: null, warning: `${file} is malformed` };
  }
  const runtime: Runtime = { port, token, pid };
  if (process.platform !== "win32" && (mode & 0o077) !== 0) {
    return {
      runtime,
      warning: `${file} has mode 0${mode.toString(8)} — other users can read the app token (expected 0600)`,
    };
  }
  return { runtime };
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface Response {
  status: number;
  body: string;
}

/** One authenticated request to the app. Never follows redirects, never leaves loopback. */
export function request(
  rt: Runtime,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  timeoutMs = 5000,
  host: string = APP_HOST,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    try {
      assertLoopback(host);
    } catch (err) {
      reject(err);
      return;
    }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), "utf8");
    const req = httpRequest(
      {
        host,
        port: rt.port,
        method,
        path,
        agent: false,
        headers: {
          Authorization: `Bearer ${rt.token}`,
          ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timed out after ${timeoutMs} ms`)));
    req.on("error", reject);
    req.end(payload ?? undefined);
  });
}

function isOk(res: Response): boolean {
  if (res.status !== 200) return false;
  try {
    return (JSON.parse(res.body) as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

export async function health(rt: Runtime, timeoutMs = 800): Promise<boolean> {
  try {
    return isOk(await request(rt, "GET", "/health", undefined, timeoutMs));
  } catch {
    return false;
  }
}

async function post(rt: Runtime, path: string, body?: unknown): Promise<void> {
  const res = await request(rt, "POST", path, body);
  if (!isOk(res)) throw new Error(`the wat app answered ${path} with HTTP ${res.status}`);
}

export function ask(rt: Runtime, body: AskBody): Promise<void> {
  return post(rt, "/ask", body);
}

/**
 * Ask from inside wat's own terminal. True: the app took it there. False: the app says this is
 * not that terminal (a tmux pane or another terminal started from it carries the same id), or
 * it is an app from before it had a terminal; the caller then asks the way it does anywhere else.
 */
export async function askInTerminal(rt: Runtime, body: AskBody & { session: string }): Promise<boolean> {
  const res = await request(rt, "POST", "/ask", body);
  if (res.status === 409) return false;
  if (!isOk(res)) throw new Error(`the wat app answered /ask with HTTP ${res.status}`);
  try {
    return (JSON.parse(res.body) as { where?: unknown }).where === "terminal";
  } catch {
    return false;
  }
}

export function toggle(rt: Runtime, session?: string): Promise<void> {
  return post(rt, "/toggle", session ? { session } : undefined);
}

export interface Probe {
  runtime: Runtime | null;
  reachable: boolean;
  warning?: string;
}

/** Is the app up right now? (runtime.json readable, pid alive, /health ok.) Never launches. */
export async function probeApp(env: Env = process.env): Promise<Probe> {
  const { runtime, warning } = readRuntime(env);
  const base = warning ? { warning } : {};
  if (!runtime) return { runtime: null, reachable: false, ...base };
  if (!pidAlive(runtime.pid)) return { runtime, reachable: false, ...base };
  return { runtime, reachable: await health(runtime), ...base };
}

/**
 * What a started app inherits: not the packaged `wat` command's Node mode (an Electron app would
 * start as plain Node), and not an AppImage's own mount (the app's AppImage sets up its own).
 */
export function appEnv(env: Env): Env {
  const out = { ...env };
  for (const k of ["ELECTRON_RUN_AS_NODE", "WAT_APPIMAGE_CLI", "APPDIR", "APPIMAGE", "ARGV0", "OWD"]) delete out[k];
  return out;
}

/** Starts the app in the background. Returns false when there is no way to start it here. */
export function launchApp(env: Env = process.env, platform: NodeJS.Platform = process.platform): boolean {
  const custom = env.WAT_APP_CMD;
  if (custom && custom.trim().length > 0) {
    const child = spawn("sh", ["-c", custom], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
    return true;
  }
  // The installed app's own `wat` command (resources/cli/wat) says which app it came with: the
  // executable, the AppImage, or the macOS .app. `--from-cli` keeps the panel hidden until the ask.
  const bundled = env.WAT_APP;
  if (bundled && bundled.startsWith("/")) {
    if (platform === "darwin") {
      // `open` starts the app through Launch Services (so it, not the terminal, is the app asking for
      // macOS permissions), with the login session's environment rather than this shell's. Hand it
      // where this `wat` looks for it, or a WAT_HOME set in the shell would have the app answer where
      // `wat` never looks. (Nothing secret goes on this command line.) Older `open`s lack --env.
      const opened = (extra: string[]) => spawnSync("open", ["-g", "-a", bundled, ...extra, "--args", "--from-cli"], { stdio: "ignore", timeout: 5000, env: appEnv(env) }).status === 0;
      return opened(["--env", `WAT_HOME=${watHome(env)}`]) || opened([]);
    }
    const child = spawn(bundled, ["--from-cli"], { detached: true, stdio: "ignore", cwd: env.HOME || "/", env: appEnv(env) });
    child.on("error", () => {});
    child.unref();
    return true;
  }
  if (platform === "darwin") {
    const r = spawnSync("open", ["-ga", "wat"], { stdio: "ignore", timeout: 5000 });
    return r.status === 0;
  }
  return false;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface EnsureResult {
  runtime: Runtime | null;
  /** Whether a launch was attempted (so the message can say what happened). */
  launched: boolean;
  warning?: string;
}

/** Returns a reachable app, launching it and waiting up to ~8 s if needed. */
export async function ensureApp(env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<EnsureResult> {
  const first = await probeApp(env);
  const base = first.warning && first.runtime ? { warning: first.warning } : {};
  if (first.reachable && first.runtime) return { runtime: first.runtime, launched: false, ...base };

  if (!launchApp(env, platform)) return { runtime: null, launched: false, ...(first.warning ? { warning: first.warning } : {}) };

  const budget = Number(env.WAT_LAUNCH_TIMEOUT_MS) > 0 ? Number(env.WAT_LAUNCH_TIMEOUT_MS) : 8000;
  const deadline = Date.now() + budget;
  let last: Probe = first;
  while (Date.now() < deadline) {
    await sleep(150);
    last = await probeApp(env);
    if (last.reachable && last.runtime) {
      return { runtime: last.runtime, launched: true, ...(last.warning ? { warning: last.warning } : {}) };
    }
  }
  return { runtime: null, launched: true, ...(last.warning ? { warning: last.warning } : {}) };
}

/** The one-screen "start the app" message (exit code 2). */
export function unavailableMessage(result: EnsureResult, env: Env = process.env): string {
  const lines = ["wat: can't reach the wat app.", ""];
  if (result.launched) {
    lines.push("  Tried to start it, but it didn't come up within a few seconds.");
  } else {
    lines.push("  The panel lives in the wat desktop app, and it isn't running.");
  }
  if (result.warning) lines.push(`  (${result.warning})`);
  lines.push(
    "",
    "  → Start the wat app, then run `wat` again.",
    "  → Or set WAT_APP_CMD to a command that starts it, and wat will launch it for you.",
    "  → `wat doctor` shows what is and isn't working.",
    "",
    `  Looking for: ${runtimeFile(env)}`,
  );
  return lines.join("\n");
}
