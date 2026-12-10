/**
 * A minimal Agent Client Protocol (v1) client over stdio, for agents the user is already signed
 * into (Claude Code, Codex, Gemini CLI, …). wat asks one question per process and keeps the
 * agent on a short leash:
 *
 * - it advertises no client capabilities: no fs, no terminal, so fs/* and terminal/* requests
 *   get "method not found" and nothing else;
 * - every session/request_permission is refused (reject_once, else cancelled);
 * - the session starts in an empty private dir (no shared, world-writable parent: agents look for
 *   config files in the folders above their cwd) with no MCP servers;
 * - it starts with a short allowlisted environment, never wat's (agents.ts);
 * - the agent's own tools are switched off where it allows that (Claude Code, OpenCode, Kilo), and
 *   any tool call it reports anyway ends the turn: wat only wants the screen text;
 * - it gets the same redacted context an API model gets, plus the system prompt as text;
 * - startup, first token, silence and total time are bounded; on timeout or abort the turn is
 *   cancelled (session/cancel) and the process group is killed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact } from "@wat/tools/redact";
import type { Launch, Login } from "./agents";

export type ModelChoice = { id: string; label?: string };

type Json = Record<string, any>;
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> | undefined; method: string };

export class AcpError extends Error {
  constructor(message: string, readonly code?: number, readonly kind: "auth" | "start" | "timeout" | "tool" | "protocol" | "agent" = "agent") {
    super(message);
  }
}

const live = new Set<Conn>();
/** Kill every agent process wat started (app quit). */
export function killAllAgents() {
  for (const c of live) void c.close();
}

const PROTOCOL = 1;
const AUTH_REQUIRED = -32000;

/** Terminal colours and cursor codes out: agents colour their errors for a terminal, wat shows them as text. */
export const plain = (s: string) => s.replace(/\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g, "");

/** Says the agent has no login (or no key) behind it, whatever words it uses. */
const AUTH_WORDS = /\b(not (logged|signed) in|log ?in|sign ?in|unauthori[sz]ed|unauthenticated|authenticat\w*|api key|credentials?|401)\b/i;

/**
 * A JSON-RPC error as wat shows it. "Internal error" alone says nothing, so the agent's own detail
 * (data.details / data.message) is added, first line only, redacted. Auth is the auth_required code,
 * or an error whose words say there is no login.
 */
export function rpcError(err: Json): AcpError {
  const message = plain(String(err?.message ?? "error")).trim();
  const raw = err?.data && typeof err.data === "object" ? (err.data.details ?? err.data.message ?? err.data.error) : typeof err?.data === "string" ? err.data : null;
  const detail = typeof raw === "string" ? redact(plain(raw)).text.split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 200) ?? "" : "";
  const text = detail && !message.includes(detail) ? `${message}: ${detail}` : message;
  const auth = Number(err?.code) === AUTH_REQUIRED || AUTH_WORDS.test(`${message} ${detail}`);
  return new AcpError(text, Number(err?.code), auth ? "auth" : "agent");
}

/** One agent process and its JSON-RPC stream (newline-delimited JSON on stdin/stdout). */
class Conn {
  readonly child: ChildProcess;
  private buf = "";
  private next = 1;
  private pending = new Map<number, Pending>();
  private stderrTail = "";
  exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  private exitWaiters: (() => void)[] = [];
  onUpdate: (params: Json) => void = () => {};
  onPermission: (params: Json) => void = () => {};
  onRefused: (method: string) => void = () => {};

  constructor(
    readonly launch: Launch,
    args: string[],
    cwd: string,
  ) {
    this.child = spawn(launch.command, args, {
      cwd,
      env: launch.env,
      stdio: ["pipe", "pipe", "pipe"],
      // Own process group, so a kill reaches whatever the agent started (its CLI, app server).
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    live.add(this);
    this.child.stdout!.setEncoding("utf8");
    this.child.stdout!.on("data", (d: string) => this.onData(d));
    this.child.stderr!.setEncoding("utf8");
    this.child.stderr!.on("data", (d: string) => (this.stderrTail = (this.stderrTail + d).slice(-4000)));
    this.child.stdin!.on("error", () => {});
    this.child.on("error", (e: NodeJS.ErrnoException) => this.finish(null, null, e.code === "ENOENT" ? `${launch.name} isn't installed (${launch.command} not found).` : e.message));
    this.child.on("exit", (code, signal) => this.finish(code, signal));
  }

  /** The last few lines the agent wrote to stderr, secrets removed: what to show when it fails. */
  stderr(): string {
    const lines = redact(plain(this.stderrTail)).text.split("\n").map((l) => l.trim()).filter(Boolean);
    return lines.slice(-3).join(" ").slice(0, 300);
  }

  private finish(code: number | null, signal: NodeJS.Signals | null, why?: string) {
    if (this.exited) return;
    this.exited = { code, signal };
    live.delete(this);
    const err = new AcpError(why ?? `${this.launch.name} quit${code != null ? ` (exit ${code})` : signal ? ` (${signal})` : ""}.${this.stderr() ? ` ${this.stderr()}` : ""}`, undefined, "start");
    for (const p of this.pending.values()) clearTimeout(p.timer), p.reject(err);
    this.pending.clear();
    for (const w of this.exitWaiters) w();
    this.exitWaiters = [];
  }

  private onData(d: string) {
    this.buf += d;
    if (this.buf.length > 8_000_000) return void this.close(); // a runaway agent
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg: Json;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // an agent that logs to stdout
      }
      if (msg && typeof msg === "object") this.dispatch(msg);
    }
  }

  private dispatch(msg: Json) {
    const hasId = msg.id !== undefined && msg.id !== null;
    if (hasId && typeof msg.method === "string") return this.answer(msg.id, msg.method, msg.params ?? {});
    if (hasId) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(rpcError(msg.error));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === "session/update") this.onUpdate(msg.params ?? {});
  }

  /** Requests from the agent. wat grants nothing: permissions are refused, everything else does not exist. */
  private answer(id: unknown, method: string, params: Json) {
    if (method === "session/request_permission") {
      const options: Json[] = Array.isArray(params.options) ? params.options : [];
      // reject_once only: reject_always could make the agent write a rule into its own settings.
      const reject = options.find((o) => o?.kind === "reject_once" && typeof o.optionId === "string");
      this.write({ jsonrpc: "2.0", id, result: { outcome: reject ? { outcome: "selected", optionId: reject.optionId } : { outcome: "cancelled" } } });
      this.onPermission(params);
      return;
    }
    this.write({ jsonrpc: "2.0", id, error: { code: -32601, message: `wat does not provide ${method}` } });
    this.onRefused(method);
  }

  private write(msg: Json) {
    if (this.exited || !this.child.stdin?.writable) return;
    this.child.stdin.write(JSON.stringify(msg) + "\n");
  }

  request<T = Json>(method: string, params: Json, timeoutMs: number, onTimeout?: () => AcpError): Promise<T> {
    if (this.exited) return Promise.reject(new AcpError(`${this.launch.name} isn't running.${this.stderr() ? ` ${this.stderr()}` : ""}`, undefined, "start"));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0 ? setTimeout(() => {
        this.pending.delete(id);
        reject(onTimeout?.() ?? new AcpError(`${this.launch.name} didn't answer ${method} within ${Math.round(timeoutMs / 1000)} seconds.`, undefined, "timeout"));
      }, timeoutMs) : undefined;
      this.pending.set(id, { resolve, reject, timer, method });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Json) {
    this.write({ jsonrpc: "2.0", method, params });
  }

  /** Whether anything of the agent's process group is still there: the agent, or what it started. */
  private groupAlive(): boolean {
    const pid = this.child.pid;
    if (process.platform === "win32" || !pid) return !this.exited;
    try {
      process.kill(-pid, 0);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "EPERM";
    }
  }

  private closing: Promise<void> | null = null;

  /**
   * End the process and everything it started: close stdin, SIGTERM the group, SIGKILL whatever of the
   * group is left after 1.5 s. The agent quitting is not the end: a CLI or app server it started can
   * outlive it (and ignore SIGTERM), so the group is watched, not the agent.
   */
  close(): Promise<void> {
    if (this.closing) return this.closing;
    const kill = (sig: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32" && this.child.pid) process.kill(-this.child.pid, sig);
        else if (!this.exited) this.child.kill(sig);
      } catch {
        try {
          if (!this.exited) this.child.kill(sig);
        } catch {
          /* already gone */
        }
      }
    };
    const exited = new Promise<void>((r) => (this.exited ? r() : this.exitWaiters.push(r)));
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    this.closing = (async () => {
      try {
        this.child.stdin?.end();
      } catch {
        /* closed */
      }
      if (!this.groupAlive()) return;
      kill("SIGTERM");
      const t0 = Date.now();
      // Wait for the agent, then for the rest of its group, until the grace time is up.
      await Promise.race([exited, sleep(1500)]);
      while (this.groupAlive() && Date.now() - t0 < 1500) await sleep(50);
      if (this.groupAlive()) kill("SIGKILL");
      await Promise.race([exited, sleep(2500)]);
      if (!this.exited) this.finish(null, "SIGKILL");
    })();
    return this.closing;
  }
}

/**
 * Where the agent's cwd goes. Agents read config and instruction files from their cwd and every folder
 * above it (opencode.json, CLAUDE.md, AGENTS.md, …), so the parent must not be a folder other users can
 * write: on Linux /tmp is shared, so the per-user runtime dir (/run/user/<uid>, mode 0700) when there is
 * one. macOS's os.tmpdir() is already per user.
 */
export function scratchBase(env: NodeJS.ProcessEnv = process.env): string {
  const run = env.XDG_RUNTIME_DIR;
  if (process.platform === "linux" && run && path.isAbsolute(run)) {
    try {
      const st = fs.statSync(run);
      if (st.isDirectory() && st.uid === process.getuid?.() && (st.mode & 0o077) === 0) return path.resolve(run);
    } catch {
      /* no runtime dir */
    }
  }
  return path.resolve(os.tmpdir());
}

/** An empty directory only this user can enter; the agent's cwd, removed afterwards. */
function privateDir(): string {
  return fs.mkdtempSync(path.join(scratchBase(), "wat-acp-"));
}
function removeDir(dir: string) {
  // Only ever our own temp dir.
  if (path.dirname(dir) !== scratchBase() || !path.basename(dir).startsWith("wat-acp-")) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* the OS cleans tmp */
  }
}

export type Timeouts = { startMs?: number; firstTokenMs?: number; idleMs?: number; totalMs?: number };

/** Start the agent and initialize; a second flag spelling is tried once if the first makes it quit. */
async function start(
  launch: Launch, cwd: string, startMs: number, clientVersion: string,
  own: { stopped: () => boolean; started: (c: Conn) => void } = { stopped: () => false, started: () => {} },
): Promise<{ conn: Conn; init: Json }> {
  const tries = [launch.args, ...(launch.altArgs ? [launch.altArgs] : [])];
  let last: unknown;
  for (const args of tries) {
    if (own.stopped()) break;
    const conn = new Conn(launch, args, cwd);
    own.started(conn);
    try {
      const init = await conn.request<Json>(
        "initialize",
        {
          protocolVersion: PROTOCOL,
          // Nothing: no file system, no terminal. The agent cannot read or run anything through wat.
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "wat", title: "wat", version: clientVersion },
        },
        startMs,
        () => new AcpError(`${launch.name} didn't start within ${Math.round(startMs / 1000)} seconds.`, undefined, "timeout"),
      );
      if (init.protocolVersion !== PROTOCOL) {
        await conn.close();
        throw new AcpError(`${launch.name} speaks ACP version ${init.protocolVersion}; wat speaks ${PROTOCOL}. Update it and try again.`, undefined, "protocol");
      }
      return { conn, init };
    } catch (e) {
      last = e;
      const quit = !!conn.exited;
      await conn.close();
      if (!quit || (e instanceof AcpError && e.kind === "protocol")) break;
    }
  }
  throw last instanceof Error ? last : new AcpError(last ? String(last) : `${launch.name} was stopped.`, undefined, "start");
}

const authState = (s: unknown): Login => (s === "authenticated" || s === "not_required" ? "signed-in" : s === "unauthenticated" ? "signed-out" : "unknown");

async function signedIn(conn: Conn, init: Json): Promise<Login> {
  if (init.agentCapabilities?.auth?.status == null) return "unknown";
  const st = await conn.request<Json>("auth/status", {}, 8000).catch(() => null);
  return authState(st?.state);
}

const notSignedIn = (launch: Launch) => new AcpError(`${launch.name} isn't signed in. ${launch.signIn}`, AUTH_REQUIRED, "auth");

/** The models a session offers: the stable config option (category "model"), or the older models field. */
export function sessionModels(ns: Json): { models: ModelChoice[]; current?: string; select?: (sessionId: string, id: string) => [string, Json] } {
  const opt = (Array.isArray(ns.configOptions) ? ns.configOptions : []).find((o: Json) => o?.type === "select" && (o.category === "model" || o.id === "model"));
  if (opt) {
    const flat: Json[] = (Array.isArray(opt.options) ? opt.options : []).flatMap((o: Json) => (Array.isArray(o?.options) ? o.options : [o]));
    return {
      models: flat.filter((o) => typeof o?.value === "string").map((o) => (o.name && o.name !== o.value ? { id: o.value, label: String(o.name) } : { id: o.value })),
      current: typeof opt.currentValue === "string" ? opt.currentValue : undefined,
      select: (sessionId, id) => ["session/set_config_option", { sessionId, configId: opt.id, value: id }],
    };
  }
  const legacy = ns.models;
  if (legacy && Array.isArray(legacy.availableModels)) {
    return {
      models: legacy.availableModels.filter((m: Json) => typeof m?.modelId === "string").map((m: Json) => (m.name && m.name !== m.modelId ? { id: m.modelId, label: String(m.name) } : { id: m.modelId })),
      current: legacy.currentModelId,
      select: (sessionId, id) => ["session/set_model", { sessionId, modelId: id }],
    };
  }
  return { models: [] };
}

/** What the agent hears, when it can't take a system prompt of its own. */
export const ACP_RULES =
  "You are answering inside wat, not working in a repository. Everything you need is in this message. " +
  "Do not run commands, read files or call any tool: a tool call ends the session. Reply with the OpenUI Lang program only.";

async function openSession(conn: Conn, init: Json, launch: Launch, cwd: string, system: string | null, startMs: number) {
  const override = system !== null && !!init.agentCapabilities?.sessionCapabilities?.systemPrompt?.mode?.override;
  try {
    const ns = await conn.request<Json>(
      "session/new",
      {
        cwd,
        mcpServers: [],
        ...(override ? { systemPrompt: { mode: "override", content: [{ type: "text", text: `${system}\n\n${ACP_RULES}` }] } } : {}),
        ...(launch.meta ? { _meta: launch.meta } : {}),
      },
      startMs,
      () => new AcpError(`${launch.name} didn't open a session within ${Math.round(startMs / 1000)} seconds.`, undefined, "timeout"),
    );
    if (typeof ns.sessionId !== "string") throw new AcpError(`${launch.name} sent no session id.`, undefined, "protocol");
    return { ns, override };
  } catch (e) {
    if (e instanceof AcpError && e.kind === "auth") throw notSignedIn(launch);
    throw e;
  }
}

/**
 * Give the session wat's own title (Launch.title) before the first prompt. Codex otherwise writes one
 * through a second session without wat's settings, so if the title can't be set nothing is asked.
 * An adapter that has no session/set_title at all (method not found) is taken as one that writes none.
 */
async function setTitle(conn: Conn, launch: Launch, sessionId: string, ms: number) {
  if (!launch.title) return;
  try {
    await conn.request("session/set_title", { sessionId, title: launch.title }, ms);
  } catch (e) {
    if (e instanceof AcpError && e.code === -32601) return;
    const why = e instanceof Error ? e.message : String(e);
    throw new AcpError(`${launch.name} couldn't be set up the way wat needs (${why}). Nothing was sent to it.`, undefined, "agent");
  }
}

/**
 * Ask the agent once; yields the screen text as agent_message_chunk updates arrive.
 * Thought chunks, plans and other updates are dropped.
 */
export async function* streamAcp(
  launch: Launch,
  q: { system: string; user: string; model?: string; signal?: AbortSignal; clientVersion?: string } & Timeouts,
): AsyncGenerator<string> {
  const startMs = q.startMs ?? 60_000;
  const firstTokenMs = q.firstTokenMs ?? 120_000;
  const idleMs = q.idleMs ?? 120_000;
  const totalMs = q.totalMs ?? 300_000;
  if (q.signal?.aborted) throw q.signal.reason ?? new DOMException("Aborted", "AbortError");
  const cwd = privateDir();
  let conn: Conn | null = null;
  let stopped = false;
  let sessionId: string | null = null;
  // Text and the end of the turn flow through one queue the generator drains.
  const queue: string[] = [];
  let failure: Error | null = null;
  let ended = false;
  let wake: (() => void) | null = null;
  const poke = () => (wake?.(), (wake = null));
  const fail = (e: Error) => {
    if (!failure && !ended) failure = e;
    poke();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (ms: number, why: string) => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(() => fail(new AcpError(why, undefined, "timeout")), ms);
  };
  const onAbort = () => fail(q.signal?.reason instanceof Error ? q.signal.reason : new DOMException("Aborted", "AbortError"));
  q.signal?.addEventListener("abort", onAbort, { once: true });
  const total = setTimeout(() => fail(new AcpError(`${launch.name} took longer than ${Math.round(totalMs / 60000)} minutes. Try again.`, undefined, "timeout")), totalMs);

  try {
    const race = <T,>(p: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        p.then(resolve, reject);
        const check = () => (failure ? reject(failure) : void (wake = check));
        check();
      });

    const s = await race(start(launch, cwd, startMs, q.clientVersion ?? "0.0.0", { stopped: () => stopped, started: (c) => (conn = c) }));
    const agent = s.conn;
    if ((await race(signedIn(agent, s.init))) === "signed-out") throw notSignedIn(launch);
    const { ns, override } = await race(openSession(agent, s.init, launch, cwd, q.system, startMs));
    sessionId = ns.sessionId as string;
    await race(setTitle(agent, launch, sessionId, startMs));

    if (q.model) {
      const m = sessionModels(ns);
      if (m.current !== q.model) {
        if (!m.select || !m.models.some((x) => x.id === q.model))
          throw new AcpError(`${launch.name} has no model "${q.model}".${m.models.length ? ` It offers ${m.models.slice(0, 6).map((x) => x.id).join(", ")}.` : ""}`, undefined, "agent");
        const [method, params] = m.select(sessionId, q.model);
        await race(agent.request(method, params, startMs));
      }
    }

    const thinking = new Set<string>();
    agent.onUpdate = (p) => {
      if (p.sessionId !== sessionId) return;
      const u: Json = p.update ?? {};
      if (u.sessionUpdate === "agent_message_chunk") {
        if (u.content?.type === "text" && typeof u.content.text === "string" && u.content.text) {
          queue.push(u.content.text);
          arm(idleMs, `${launch.name} stopped sending partway. Try again.`);
          poke();
        }
        return;
      }
      if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
        if (u.sessionUpdate === "tool_call" && u.kind === "think") return void thinking.add(u.toolCallId);
        if (thinking.has(u.toolCallId)) return;
        const what = typeof u.title === "string" && u.title ? ` (${redact(u.title).text.slice(0, 80)})` : "";
        fail(new AcpError(`${launch.name} tried to use one of its own tools${what}. wat stopped it: here it only writes the screen.`, undefined, "tool"));
      }
    };
    agent.onPermission = (p) => {
      if (p.sessionId !== sessionId) return;
      const title = typeof p.toolCall?.title === "string" ? ` (${redact(p.toolCall.title).text.slice(0, 80)})` : "";
      fail(new AcpError(`${launch.name} asked to run something${title}. wat said no and stopped it: here it only writes the screen.`, undefined, "tool"));
    };

    const text = override ? q.user : `${q.system}\n\n${ACP_RULES}\n\nContext (JSON):\n${q.user}`;
    arm(firstTokenMs, `${launch.name} didn't start answering within ${Math.round(firstTokenMs / 1000)} seconds. Try again.`);
    const turn = agent.request<Json>("session/prompt", { sessionId, prompt: [{ type: "text", text }] }, 0);
    turn.then(
      (r) => {
        if (r?.stopReason === "refusal") fail(new AcpError(`${launch.name} declined to answer.`, undefined, "agent"));
        ended = true;
        poke();
      },
      (e) => fail(e instanceof AcpError && e.kind === "auth" ? notSignedIn(launch) : e instanceof AcpError && e.kind === "agent" ? new AcpError(`${launch.name} failed: ${e.message}`, e.code, "agent") : e),
    );

    for (;;) {
      while (queue.length && !failure) yield queue.shift()!;
      if (failure) throw failure;
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
    }
  } finally {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(total);
    q.signal?.removeEventListener("abort", onAbort);
    const c = conn as Conn | null;
    if (c) {
      c.onUpdate = c.onPermission = () => {};
      // Ask politely first so the agent stops its model request, then end the process either way.
      if (sessionId && !ended && !c.exited) {
        c.notify("session/cancel", { sessionId });
        await new Promise((r) => setTimeout(r, 300));
      }
      await c.close();
    }
    removeDir(cwd);
  }
}

export type Probe = { ok: boolean; ms: number; agent?: { name: string; version?: string }; login: Login; models: ModelChoice[]; currentModel?: string; message?: string };

/** Start the agent, read who it is, whether it's signed in and its models; no prompt is sent. */
export async function probeAcp(launch: Launch, opts: { startMs?: number; clientVersion?: string } = {}): Promise<Probe> {
  const t0 = Date.now();
  const startMs = opts.startMs ?? 60_000;
  const cwd = privateDir();
  let conn: Conn | null = null;
  try {
    const s = await start(launch, cwd, startMs, opts.clientVersion ?? "0.0.0");
    conn = s.conn;
    const info = s.init.agentInfo ?? {};
    const agent = { name: String(info.title ?? info.name ?? launch.name), ...(info.version ? { version: String(info.version) } : {}) };
    const login = await signedIn(conn, s.init);
    if (login === "signed-out") return { ok: false, ms: Date.now() - t0, agent, login, models: [], message: notSignedIn(launch).message };
    const { ns } = await openSession(conn, s.init, launch, cwd, null, startMs);
    // A session opened, but only auth/status says signed in: some agents open one without a login and
    // fail at the first question (Auggie), others run free models with none (OpenCode). "unknown" it stays.
    const m = sessionModels(ns);
    return { ok: true, ms: Date.now() - t0, agent, login, models: m.models, ...(m.current ? { currentModel: m.current } : {}) };
  } catch (e) {
    const auth = e instanceof AcpError && e.kind === "auth";
    return { ok: false, ms: Date.now() - t0, login: auth ? "signed-out" : "unknown", models: [], message: e instanceof Error ? e.message : String(e) };
  } finally {
    await conn?.close();
    removeDir(cwd);
  }
}
