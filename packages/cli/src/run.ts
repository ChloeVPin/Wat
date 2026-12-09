import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { join } from "node:path";
import { appendEntry, currentTty, newHistoryId, type HistoryEntry } from "./history.ts";
import { captureDir, captureFile, lastOutputFile, watHome } from "./paths.ts";

type Env = Record<string, string | undefined>;

/** `wat run` keeps at most this much output (the tail). */
export const MAX_CAPTURE_BYTES = 256 * 1024;
const KEEP_CAPTURES = 30;

/** Collects chunks, remembering only the last `max` bytes. */
export class TailBuffer {
  private chunks: Buffer[] = [];
  private size = 0;
  constructor(private readonly max: number = MAX_CAPTURE_BYTES) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.chunks.length > 1 && this.size - this.chunks[0]!.length >= this.max) {
      this.size -= this.chunks.shift()!.length;
    }
  }

  get truncated(): boolean {
    return this.size > this.max;
  }

  toBuffer(): Buffer {
    const all = Buffer.concat(this.chunks);
    return all.length > this.max ? all.subarray(all.length - this.max) : all;
  }
}

/** Renders argv the way a user would have typed it. */
export function shellQuote(args: string[]): string {
  return args.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(" ");
}

function pruneCaptures(env: Env): void {
  try {
    const dir = captureDir(env);
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(KEEP_CAPTURES)) unlinkSync(join(dir, f));
  } catch {
    // best effort
  }
}

function saveCapture(id: string, data: Buffer, env: Env): void {
  mkdirSync(watHome(env), { recursive: true, mode: 0o700 });
  mkdirSync(captureDir(env), { recursive: true, mode: 0o700 });
  writeFileSync(captureFile(id, env), data, { mode: 0o600 });
  writeFileSync(lastOutputFile(env), data, { mode: 0o600 });
  pruneCaptures(env);
}

/**
 * `wat run -- <cmd…>`: runs the command, shows its output as usual, and keeps a
 * copy so a following `wat` has the full output. Resolves with the exit code to use.
 */
export function runCommand(argv: string[], env: Env = process.env): Promise<number> {
  return new Promise((resolve) => {
    const started = Date.now();
    const id = newHistoryId(started);
    const tail = new TailBuffer();
    const childEnv: Env = { ...env };
    if (process.stdout.isTTY && childEnv.FORCE_COLOR === undefined && childEnv.NO_COLOR === undefined) {
      childEnv.FORCE_COLOR = "1";
    }

    let done = false;
    const finish = (exit: number): void => {
      if (done) return;
      done = true;
      const entry: HistoryEntry = {
        id,
        cmd: shellQuote(argv),
        cwd: process.cwd(),
        exit,
        started,
        duration: Date.now() - started,
        tty: currentTty(),
        tmuxPane: env.TMUX_PANE ?? null,
        source: "run",
      };
      try {
        saveCapture(id, tail.toBuffer(), env);
        appendEntry(entry, env);
      } catch (err) {
        process.stderr.write(`wat run: could not save output: ${(err as Error).message}\n`);
      }
      resolve(exit);
    };

    const child = spawn(argv[0]!, argv.slice(1), { stdio: ["inherit", "pipe", "pipe"], env: childEnv as NodeJS.ProcessEnv });

    // Ctrl-C reaches the child through the terminal's process group; we just must
    // outlive it. Signals aimed only at us are passed on.
    const onInt = (): void => {};
    const forward = (sig: NodeJS.Signals) => (): void => {
      child.kill(sig);
    };
    const onTerm = forward("SIGTERM");
    const onHup = forward("SIGHUP");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    process.on("SIGHUP", onHup);
    const cleanup = (): void => {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      process.off("SIGHUP", onHup);
    };

    process.stdout.on("error", () => {});
    process.stderr.on("error", () => {});
    child.stdout!.on("data", (c: Buffer) => {
      tail.push(c);
      process.stdout.write(c);
    });
    child.stderr!.on("data", (c: Buffer) => {
      tail.push(c);
      process.stderr.write(c);
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      cleanup();
      const notFound = err.code === "ENOENT";
      const msg = notFound ? `wat run: command not found: ${argv[0]}\n` : `wat run: ${err.message}\n`;
      tail.push(Buffer.from(msg));
      process.stderr.write(msg);
      finish(notFound ? 127 : 126);
    });

    // 'close' fires after both pipes have drained, so nothing is lost.
    child.on("close", (code, signal) => {
      cleanup();
      const signo = signal ? (osConstants.signals[signal] ?? 0) : 0;
      finish(code ?? 128 + signo);
    });
  });
}
