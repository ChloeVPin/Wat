/**
 * The only place child processes are started. Always execFile/spawn with an argument
 * array (never a shell string) and always with a timeout.
 */
import { execFile, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";

export type RunResult = { ok: boolean; code: number; stdout: string; stderr: string; timedOut: boolean; missing: boolean };
export type RunOpts = { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; maxBuffer?: number };

/** Run a program. Never throws: failures come back as `ok: false`. */
export function run(cmd: string, args: string[], opts: RunOpts = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    try {
      execFile(
        cmd,
        args,
        {
          cwd: opts.cwd,
          timeout: opts.timeout ?? 10_000,
          killSignal: "SIGKILL",
          maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
          env: { ...process.env, LC_ALL: "C", LANG: "C", ...opts.env },
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
          resolve({
            ok: !e,
            code: !e ? 0 : typeof e.code === "number" ? e.code : -1,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? "") || (e && typeof e.code !== "number" ? e.message : ""),
            timedOut: !!e?.killed,
            missing: e?.code === "ENOENT",
          });
        },
      );
    } catch (e) {
      resolve({ ok: false, code: -1, stdout: "", stderr: (e as Error).message, timedOut: false, missing: false });
    }
  });
}

/** Run a program feeding `input` on stdin; output is ignored (clipboard tools daemonize). */
export function runWithInput(cmd: string, args: string[], input: string, timeout = 5_000): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    } catch { resolve(false); return; }
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } finish(false); }, timeout);
    child.on("error", () => finish(false));
    child.on("exit", (code) => finish(code === 0));
    child.stdin?.on("error", () => { /* EPIPE */ });
    child.stdin?.end(input);
  });
}

/** Locate an executable on PATH without running anything. */
export function which(name: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, name);
    try { accessSync(p, constants.X_OK); return p; } catch { /* next */ }
  }
  return null;
}

/** Run `fn` over `items` with at most `limit` in flight. Order of results matches input. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
