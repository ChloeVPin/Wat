import { ask, askInTerminal, ensureApp, toggle, unavailableMessage, type AskBody } from "./client.ts";
import { captureOutput, detectReader, MAX_OUTPUT_BYTES, shortCmd, terminalName, type CaptureResult, type OutputSource } from "./capture.ts";
import { doctor, status } from "./diagnose.ts";
import { guardLogFile, guideFile, screensDir } from "./paths.ts";
import { rmSync, existsSync } from "node:fs";
import { currentTty, pickEntry, readHistory, type HistoryEntry } from "./history.ts";
import { bashHook } from "./hooks/bash.ts";
import { fishHook } from "./hooks/fish.ts";
import { zshHook } from "./hooks/zsh.ts";
import { GUARD_USAGE, parseGuardArgs, runGuard, type GuardArgs } from "./guard.ts";
import { runCommand, TailBuffer } from "./run.ts";
import { runTrash } from "./trash.ts";
import { initInstructions, parseSetupArgs, runSetup, type SetupArgs, type Shell } from "./setup.ts";

type Env = Record<string, string | undefined>;

export const VERSION: string = typeof __WAT_VERSION__ === "string" ? __WAT_VERSION__ : "0.0.0-dev";

export type Parsed =
  | { kind: "ask"; question: string | null }
  | { kind: "run"; command: string[] }
  | { kind: "init"; shell: Shell }
  | { kind: "init-help" }
  | { kind: "setup"; args: SetupArgs }
  | { kind: "guard"; args: GuardArgs }
  | { kind: "trash"; paths: string[] }
  | { kind: "toggle" }
  | { kind: "status" }
  | { kind: "doctor" }
  | { kind: "forget" }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

/**
 * Anything that isn't exactly a subcommand is a free-text question, so
 * `wat status of my branch` asks, while `wat status` prints status.
 */
export function parseArgs(argv: string[]): Parsed {
  const question = (words: string[]): Parsed => {
    const q = words.join(" ").trim();
    return { kind: "ask", question: q.length > 0 ? q : null };
  };
  if (argv.length === 0) return { kind: "ask", question: null };
  const [first, ...rest] = argv as [string, ...string[]];

  if (first === "--") return question(rest);
  if (rest.length === 0) {
    if (first === "--help" || first === "-h" || first === "help") return { kind: "help" };
    if (first === "--version" || first === "-v" || first === "-V") return { kind: "version" };
    if (first === "toggle" || first === "status" || first === "doctor" || first === "forget") return { kind: first };
    if (first === "init") return { kind: "init-help" };
    if (first === "run") return { kind: "error", message: "usage: wat run -- <command…>" };
  }
  if (first === "init" && rest.length === 1 && (rest[0] === "zsh" || rest[0] === "bash" || rest[0] === "fish")) {
    return { kind: "init", shell: rest[0] };
  }
  if (first === "setup") {
    const args = parseSetupArgs(rest);
    if (args) return { kind: "setup", args };
  }
  // `wat guard …` is only ever the subcommand: an agent's hook must never fall through to a question.
  if (first === "guard" && rest.length > 0 && (rest[0] === "--" || rest[0] === "hook" || rest[0] === "install" || rest[0] === "uninstall")) {
    const args = parseGuardArgs(rest);
    return args ? { kind: "guard", args } : { kind: "error", message: GUARD_USAGE };
  }
  // (with its `--`, so "wat trash is full" stays a question)
  if (first === "trash" && rest[0] === "--" && rest.length > 1) return { kind: "trash", paths: rest.slice(1) };
  if (first === "run" && rest[0] === "--") {
    if (rest.length < 2) return { kind: "error", message: "usage: wat run -- <command…>" };
    return { kind: "run", command: rest.slice(1) };
  }
  if (first.startsWith("-") && first.length > 1) {
    return { kind: "error", message: `unknown option ${first} (try wat --help, or wat -- ${first} … to ask it as a question)` };
  }
  return question(argv);
}

export const HELP = `wat — type it after a terminal error; the wat panel shows a screen that fixes it.

usage
  wat                      ask about the last command that ran in this terminal
  wat <question…>          same, with a question     wat why is port 3000 taken
  cmd 2>&1 | wat [q…]      send cmd's full output (still printed as usual)
  wat run -- <cmd…>        run cmd, keeping its full output for the next wat
  wat run this             what it takes to run the project in this folder, step by step
  wat if <cmd…>            what cmd would do here, read before it runs (nothing runs)

  wat setup                add the shell hook to your rc file (shows the diff, asks first)
  wat init                 print the line to add yourself
  wat init zsh|bash|fish   print the shell hook
  wat toggle               show / hide the panel
  wat status               app, hook and last recorded command
  wat doctor               check the whole setup, including output capture
  wat forget               empty the field guide and what the guard asked about; delete kept screens
  wat guard -- <cmd…>      ask in wat before running a risky cmd: exit 0 go, 2 no, 3 couldn't ask
  wat guard install <agent>    let a coding agent ask wat before risky shell commands (shows what it adds)
  wat guard uninstall <agent>  take that back out     agent: claude, codex, copilot, gemini or cursor
  wat trash -- <path…>     move files or folders to the Trash (what the guard offers instead of rm -rf)
  wat --help | --version

setup (once)
  zsh    eval "$(wat init zsh)"     in ~/.zshrc
  bash   eval "$(wat init bash)"    in ~/.bashrc
  fish   wat init fish | source     in ~/.config/fish/config.fish

notes
  wat never re-runs your command. Output comes from the pipe, from wat run, or
  from tmux, Zellij, kitty, WezTerm, iTerm2 or Terminal.app scrollback.
  A failed command nudges the duck in the menu bar or tray (WAT_NUDGE=0: off).
  Quote questions containing ' or shell characters:  wat "what's eating my disk"
  Quote a command with | & ; > or * in it:  wat if 'curl -fsSL x.sh | sh'
  Files live in $WAT_HOME (default ~/.wat).
`;

/**
 * `wat forget`: the field guide is emptied (its file deleted), and so is the guard's record of the
 * questions it asked (the agents screen's "today the guard asked you about..."), and what wat's
 * terminal kept of each tab's screen for its next launch (its folder). Nothing else depends on any
 * of them.
 */
function forget(env: Env): number {
  const gone = (file: string) => existsSync(file) && (rmSync(file, { force: true }), true);
  const guide = gone(guideFile(env));
  const asked = gone(guardLogFile(env));
  const screens = existsSync(screensDir(env)) && (rmSync(screensDir(env), { recursive: true, force: true }), true);
  const said = [
    guide ? "Field guide emptied. The next fix wat runs starts a new one." : "The field guide is already empty.",
    ...(asked ? ["Deleted the guard's record of the commands it asked you about."] : []),
    ...(screens ? ["Deleted the screens wat's terminal kept for your tabs."] : []),
  ];
  process.stdout.write(said.join("\n") + "\n");
  return 0;
}

function dim(text: string, stream: NodeJS.WriteStream, env: Env): string {
  return stream.isTTY && env.NO_COLOR === undefined && env.TERM !== "dumb" ? `\x1b[2m${text}\x1b[0m` : text;
}

/** Copies stdin to stdout unchanged while remembering its tail. */
function readStdinPassthrough(): Promise<Buffer> {
  return new Promise((resolve) => {
    const tail = new TailBuffer(MAX_OUTPUT_BYTES);
    process.stdout.on("error", () => {}); // reader went away (EPIPE): keep collecting
    process.stdin.on("data", (chunk: Buffer) => {
      tail.push(chunk);
      process.stdout.write(chunk);
    });
    process.stdin.on("end", () => resolve(tail.toBuffer()));
    process.stdin.on("error", () => resolve(tail.toBuffer()));
  });
}

/** `npm test 2>&1 | wat why` → `npm test 2>&1` (also `|&` in bash/zsh and `&|` in fish) */
export function pipedCommand(pending: string | undefined): string | null {
  if (!pending) return null;
  const cmd = pending.replace(/\s*(?:\|&?|&\|)\s*(?:noglob\s+)?wat(?:\s[^|]*)?$/, "").trim();
  return cmd.length > 0 && cmd !== pending.trim() ? cmd : null;
}

const sq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/**
 * `wat if <command>` typed with a |, &&, ||, ;, & or a redirect in it, unquoted: the shell cut the
 * line there, so wat got only the words before it, and the shell runs the rest by itself. The
 * shell hook's copy of the typed line (WAT_PENDING_CMD) still has all of it. Returns the whole
 * command as the question, where the shell cut it, and how to type it quoted; null when the line
 * wasn't cut (or isn't this `wat if`).
 */
export function whatIfLine(question: string | null, pending: string | undefined): { question: string; cut: string; after: string; quoted: string } | null {
  const asked = /^if\s+(\S+)/i.exec(question ?? "");
  const line = /^\s*(?:noglob\s+|command\s+)*wat\s+if\s+([\s\S]+)$/.exec(pending ?? "");
  if (!asked || !line) return null;
  const rest = line[1]!.trim();
  // the typed line must be this one: its first word (unquoted) is the first word wat got
  if (rest.split(/\s+/)[0]!.replace(/['"\\]/g, "") !== asked[1]!.replace(/['"\\]/g, "")) return null;
  let quote: string | null = null;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"') i++;
      continue;
    }
    if (c === "\\") { i++; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    const op = /^(?:&&|\|\||&>|[<>]&[0-9-]|[|;&<>\n])/.exec(rest.slice(i));
    if (op) {
      const command = rest.replace(/\s*\n[\s\S]*$/, "").trim();
      // a redirect names the fd it is for just before it (2>&1): show it whole
      const fd = /[<>]/.test(op[0]![0]!) ? (/(?:^|\s)(\d+)$/.exec(rest.slice(0, i))?.[1] ?? "") : "";
      return { question: `if ${command}`, cut: op[0] === "\n" ? "a new line" : fd + op[0], after: rest.slice(i + op[0].length).trim(), quoted: `wat if ${sq(command)}` };
    }
  }
  return null;
}

/** What wat says on stderr about a `wat if` line the shell cut, and the exit code that keeps the shell from going on where it can. */
export function cutLineNote(w: { cut: string; after: string; quoted: string }): { note: string; code: number } {
  const next = `Next time quote it: ${w.quoted}`;
  if (/^\d*[<>]&/.test(w.cut)) return { code: 0, note: `wat: your shell took ${w.cut} as a redirect for wat itself. The panel shows the whole command. ${next}` };
  if (w.cut === "&&") return { code: 1, note: `wat: your shell cut this line at &&. The panel shows the whole command, and wat exits with 1 so the shell doesn't run what comes after &&. ${next}` };
  if (w.cut === "||") return { code: 0, note: `wat: your shell cut this line at ||. The panel shows the whole command, and wat exits with 0 so the shell doesn't run what comes after ||. ${next}` };
  if (w.cut === "|") return { code: 0, note: `wat: your shell cut this line at |, so what comes after it ran with nothing as input (wat writes nothing into a pipe). The panel shows the whole command. ${next}` };
  if (/^(?:\d*[<>]|&>)$/.test(w.cut)) return { code: 0, note: `wat: your shell read ${w.cut} as a redirect and opened that file before wat ran. The panel shows the whole command. ${next}` };
  return { code: 0, note: `wat: your shell cut this line at ${w.cut} and runs what comes after it by itself once wat is done. The panel shows the whole command. ${next}` };
}

function utf8Tail(buf: Buffer): string {
  let start = 0;
  while (start < buf.length && start < 4 && (buf[start]! & 0xc0) === 0x80) start++;
  return buf.subarray(start).toString("utf8");
}

/** How the user would type `cmd` again to send its full output, or a placeholder. */
function retype(cmd: string): { pipe: string; run: string } {
  const one = cmd.trim();
  const plain = one.length > 0 && one.length <= 40 && !/[\n|&;<>()$`\\]/.test(one);
  return plain ? { pipe: `${one} 2>&1 | wat`, run: `wat run -- ${one}` } : { pipe: "cmd 2>&1 | wat", run: "wat run -- cmd" };
}

/**
 * When wat could not read the output: say so plainly, say what the panel does know,
 * and how to send the full output (never by re-running it behind the user's back).
 */
export function noOutputNotes(entry: HistoryEntry | null, captured: CaptureResult, env: Env): string[] {
  if (!entry) {
    return env.WAT_SHELL_HOOK ? [] : ["wat: no shell hook in this terminal, so wat can't see what just failed. Set it up once: wat setup"];
  }
  if (entry.exit === 0) return [];
  const reader = detectReader(env);
  const name = reader?.name ?? terminalName(env);
  const why = captured.why ?? (name ? `${name} doesn't let wat read its output` : "can't read this terminal's output");
  const r = retype(entry.cmd);
  const lines = [
    `wat: ${why}, so the panel only knows \`${shortCmd(entry.cmd, 40)}\` failed${entry.exit === null ? "" : ` (exit ${entry.exit})`}.`,
    `     For the full output:  ${r.pipe}   or   ${r.run}`,
  ];
  if (captured.fix) lines.push(`     To read it next time: ${captured.fix}`);
  return lines;
}

async function runAsk(asked: string | null, env: Env): Promise<number> {
  // Start looking for the app right away; reading stdin / scrollback overlaps with it.
  const appPromise = ensureApp(env);
  // `wat if <command>` the shell cut short: the panel gets the whole command; and wat never writes
  // into a pipe here (`wat if curl x.sh | sh` must not hand sh anything to run).
  const cut = whatIfLine(asked, env.WAT_PENDING_CMD);
  const question = cut?.question ?? asked;
  const said = cut ? cutLineNote(cut) : null;
  const whatIf = /^if\s/i.test(question ?? "");
  const arrow = () => {
    if (whatIf && !process.stdout.isTTY) return;
    process.stdout.write(dim("wat → panel", process.stdout, env) + "\n");
  };

  let piped: Buffer | null = null;
  if (!process.stdin.isTTY) {
    const data = await readStdinPassthrough();
    if (data.length > 0) piped = data;
  }

  const tty = currentTty();
  const tmuxPane = env.TMUX_PANE ?? null;
  let body: AskBody;
  const notes: string[] = [];

  // In wat's own terminal the app already knows what ran there (its command log), so there is
  // nothing to read here: the ask goes over with the terminal's id and the panel opens in that
  // window. If the app says this isn't that terminal after all, carry on as in any other.
  const session = env.WAT_TERMINAL_SESSION;
  if (session && /^[0-9a-f]{6,32}$/.test(session) && !tmuxPane) {
    const app = await appPromise;
    if (app.runtime) {
      const context = {
        historyId: null, cmd: piped ? pipedCommand(env.WAT_PENDING_CMD) : null, exit: null,
        output: piped ? utf8Tail(piped) : null, outputSource: (piped ? "pipe" : "none") as OutputSource,
        cwd: process.cwd(), tty, tmuxPane, term: "wat", at: new Date().toISOString(),
      };
      let taken = false;
      try {
        taken = await askInTerminal(app.runtime, { question, context, session });
      } catch {
        taken = false; // answered below, the usual way
      }
      if (taken) {
        if (!piped) arrow();
        if (said) process.stderr.write(said.note + "\n");
        return said?.code ?? 0;
      }
    }
  }

  const base = {
    cwd: process.cwd(),
    tty,
    tmuxPane,
    term: env.TERM_PROGRAM ?? env.TERM ?? null,
    at: new Date().toISOString(),
  };

  if (piped) {
    const source: OutputSource = "pipe";
    body = {
      question,
      context: { historyId: null, cmd: pipedCommand(env.WAT_PENDING_CMD), exit: null, output: utf8Tail(piped), outputSource: source, ...base },
    };
  } else {
    const entry = pickEntry(readHistory(env), { tty, tmuxPane });
    const captured = captureOutput(entry, { env, tty });
    // A question about something else ("what's eating my disk") doesn't need the last failure, so
    // no hint about the hook that would have recorded it.
    if (captured.source === "none" && (entry || !question)) notes.push(...noOutputNotes(entry, captured, env).map((n) => dim(n, process.stderr, env)));
    body = {
      question,
      context: {
        historyId: entry?.id ?? null,
        cmd: entry?.cmd ?? null,
        exit: entry?.exit ?? null,
        output: captured.output,
        outputSource: captured.source,
        ...base,
      },
    };
  }

  const app = await appPromise;
  if (!app.runtime) {
    process.stderr.write(unavailableMessage(app, env) + "\n");
    return 2;
  }
  if (app.warning) process.stderr.write(`wat: warning: ${app.warning}\n`);
  await ask(app.runtime, body);
  for (const n of notes) process.stderr.write(n + "\n");
  if (!piped) arrow();
  if (said) process.stderr.write(said.note + "\n");
  return said?.code ?? 0;
}

async function runToggle(env: Env): Promise<number> {
  const app = await ensureApp(env);
  if (!app.runtime) {
    process.stderr.write(unavailableMessage(app, env) + "\n");
    return 2;
  }
  const session = env.WAT_TERMINAL_SESSION;
  await toggle(app.runtime, session && /^[0-9a-f]{6,32}$/.test(session) && !env.TMUX_PANE ? session : undefined);
  return 0;
}

/** Runs the CLI and resolves with the process exit code. */
export async function main(argv: string[], env: Env = process.env): Promise<number> {
  const parsed = parseArgs(argv);
  try {
    switch (parsed.kind) {
      case "help":
        process.stdout.write(HELP);
        return 0;
      case "version":
        process.stdout.write(`${VERSION}\n`);
        return 0;
      case "error":
        process.stderr.write(`wat: ${parsed.message}\n`);
        return 1;
      case "init":
        process.stdout.write(parsed.shell === "zsh" ? zshHook : parsed.shell === "bash" ? bashHook : fishHook);
        return 0;
      case "init-help":
        // Never print instructions into an `eval "$(wat init)"`: they would run as code.
        if (!process.stdout.isTTY) {
          process.stderr.write(initInstructions(env));
          return 1;
        }
        process.stdout.write(initInstructions(env, env.NO_COLOR === undefined && env.TERM !== "dumb"));
        return 0;
      case "setup":
        return runSetup(parsed.args, env);
      case "run":
        return await runCommand(parsed.command, env);
      case "guard":
        return await runGuard(parsed.args, env);
      case "trash":
        return runTrash(parsed.paths, env);
      case "toggle":
        return await runToggle(env);
      case "status":
        return await status(env);
      case "doctor":
        return await doctor(env);
      case "forget":
        return forget(env);
      case "ask":
        return await runAsk(parsed.question, env);
    }
  } catch (err) {
    process.stderr.write(`wat: ${(err as Error).message}\n`);
    return 1;
  }
}
