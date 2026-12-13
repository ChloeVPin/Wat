import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("../bin/wat.mjs", import.meta.url));
export const HOOK_DIR = fileURLToPath(new URL("../src/hooks/", import.meta.url));

const dirs: string[] = [];

export function tmpDir(prefix = "wat-test-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

export function cleanupTmp(): void {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

export function has(bin: string): boolean {
  return spawnSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" }).status === 0;
}

/**
 * Environment for a child `wat`: no terminal/tmux/app settings leaking in from the developer's shell.
 * TMUX_TMPDIR stays: it is the tests' private socket dir (tmux-dir.ts), not the developer's. Nor
 * the coding agents' own config folders: `wat guard install` would write to the developer's.
 */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/^(WAT_|TMUX(?!_TMPDIR$)|TERM_PROGRAM|PROMPT_COMMAND|FORCE_COLOR|NO_COLOR|KITTY_|WEZTERM_|ZELLIJ|ITERM_|ZDOTDIR|XDG_CONFIG_HOME|CLAUDE_CONFIG_DIR$|CODEX_HOME$|COPILOT_HOME$|GEMINI_CLI_HOME$)/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runCli(
  args: string[],
  opts: { env?: Record<string, string>; input?: string | Buffer; cwd?: string } = {},
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: opts.env ?? cleanEnv(),
      cwd: opts.cwd,
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout!.on("data", (c: Buffer) => out.push(c));
    child.stderr!.on("data", (c: Buffer) => err.push(c));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }),
    );
    if (opts.input !== undefined) child.stdin!.end(opts.input);
  });
}

export interface Seen {
  method: string;
  url: string;
  auth: string | undefined;
  body: unknown;
}

export interface FakeApp {
  port: number;
  token: string;
  seen: Seen[];
  /** Extra routes ("POST /guard") and what they answer; `delayMs` holds the answer back. */
  replies: Record<string, { status?: number; body: unknown; delayMs?: number }>;
  /** Writes `<home>/runtime.json` pointing at this server. */
  writeRuntime(home: string, overrides?: Record<string, unknown>, mode?: number): void;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

/** A stand-in for the desktop app's local HTTP API. */
export async function fakeApp(token = "tok_test_123"): Promise<FakeApp> {
  const seen: Seen[] = [];
  const replies: FakeApp["replies"] = {};
  const server: Server = createServer((req, res) => {
    void readBody(req).then((text) => {
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization, body });
      res.setHeader("Content-Type", "application/json");
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.statusCode = 401;
        res.end('{"ok":false}');
        return;
      }
      const route = `${req.method} ${req.url}`;
      const extra = replies[route];
      if (extra) {
        res.statusCode = extra.status ?? 200;
        setTimeout(() => res.end(typeof extra.body === "string" ? extra.body : JSON.stringify(extra.body)), extra.delayMs ?? 0);
        return;
      }
      if (route === "GET /health" || route === "POST /ask" || route === "POST /toggle" || route === "POST /nudge") {
        res.end('{"ok":true}');
      } else {
        res.statusCode = 404;
        res.end('{"ok":false}');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    token,
    seen,
    replies,
    writeRuntime(home, overrides = {}, mode = 0o600) {
      const file = join(home, "runtime.json");
      writeFileSync(file, JSON.stringify({ port, token, pid: process.pid, ...overrides }), { mode });
      chmodSync(file, mode);
    },
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
