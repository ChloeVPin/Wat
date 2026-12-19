/**
 * What ran in one of wat's terminals: each command, where, when, how it ended and what it printed.
 *
 * Built from the shell's marks (marks.ts), so nothing here guesses from the screen: the command is
 * the line the shell says it ran, the exit code is the one the shell reports, and the output is
 * what arrived between the two. Marks count only when they carry this session's own id (the
 * shell learns it at start and keeps it to itself), so a program's output can't fake a command.
 * Kept in memory only, bounded, and the output is stored without escape codes and with secrets
 * redacted. This is what `wat` typed in the terminal sends as context.
 */
import { redact } from "@wat/tools/redact";
import { mayBeWatcher, watcherSays } from "@wat/tools/restarts";
import { MarkParser, type Mark } from "./marks";

export type CommandEntry = {
  id: string;
  /** the command line, as the shell ran it */
  command: string;
  cwd: string;
  /** ms since the epoch */
  startedAt: number;
  endedAt: number | null;
  /** null: still running, or the shell never said (it was killed, or replaced by exec) */
  exitCode: number | null;
  /** bounded, without escape codes, secrets redacted */
  output: string;
  running: boolean;
  /** it drew on the alternate screen at some point: a full-screen program (an editor, a pager), not a job with output */
  altScreen: boolean;
  /** lines its watcher printed (restarts.ts): the program crashed, or was restarted for a change. Counted as they come, so none is missed as the output scrolls on */
  crashes?: number;
  reloads?: number;
};

export type LogEvent = { type: "start"; entry: CommandEntry } | { type: "end"; entry: CommandEntry } | { type: "cwd"; cwd: string } | SaidEvent;
/** What a program in the tab said about itself (marks.ts, status.ts); `prompt`: a new shell prompt began. */
export type SaidEvent = { type: "status"; body: string } | { type: "notify"; code: "9" | "777"; body: string } | { type: "bell" } | { type: "prompt" };

const MAX_ENTRIES = 200;
/** Raw output kept while a command runs (its tail). */
const MAX_RAW = 256 * 1024;
const MAX_LINES = 400;
const MAX_BYTES = 32 * 1024;
const MAX_TYPED = 8 * 1024;
const MAX_COMMAND = 4096;

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[PX^_][^\x1b]*(?:\x1b\\)?|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]+[0-~]|\x1b[0-~]/g;
// eslint-disable-next-line no-control-regex
const ALT_SCREEN = /\x1b\[\?(?:1049|1047|47)([hl])/g;
// eslint-disable-next-line no-control-regex
const PASTE_MODE = /\x1b\[\?2004([hl])/g;
// eslint-disable-next-line no-control-regex
const PARTIAL_ESCAPE = /\x1b(?:\[(?:\?\d{0,4})?)?$/;

/** Terminal output as the text a person would have read: no escape codes, overwritten lines resolved. */
export function plainText(raw: string): string {
  let text = raw.replace(ESCAPES, "").replace(/\r+\n/g, "\n");
  if (text.includes("\x08")) {
    // a backspace takes back the character before it (as the shell echoes an edit)
    let prev;
    do {
      prev = text;
      text = text.replace(/[^\x08\n]\x08/g, "");
    } while (text !== prev);
    text = text.replace(/\x08/g, "");
  }
  // a carriage return starts the line again (progress bars): what was written last stays
  text = text.replace(/[^\n]*\r(?!\n)/g, "");
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

/** The last lines of a command's output, bounded and redacted. */
export function boundOutput(raw: string): string {
  let lines = plainText(raw).replace(/\n+$/, "").split("\n");
  if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
  let text = lines.join("\n");
  if (Buffer.byteLength(text) > MAX_BYTES) {
    const buf = Buffer.from(text);
    text = buf.subarray(buf.length - MAX_BYTES).toString("utf8");
    const nl = text.indexOf("\n");
    if (nl >= 0 && nl < text.length - 1) text = text.slice(nl + 1);
    text = text.replace(/^�+/, "");
  }
  return redact(text).text;
}

/** `wat`, `wat why`, `noglob wat`, `./bin/wat`: wat's own line is never "the last command". */
export const isWatLine = (cmd: string): boolean => /^\s*(?:noglob\s+)?(?:\S*\/)?wat(?:\s|$)/.test(cmd);

/** `npm test 2>&1 | wat why` → `npm test 2>&1` (also `|&`, and fish's `&|`); null when nothing is piped into wat. */
export function pipedInto(cmd: string): string | null {
  const head = cmd.replace(/\s*(?:\|&?|&\|)\s*(?:noglob\s+)?wat(?:\s[^|]*)?$/, "").trim();
  return head.length > 0 && head !== cmd.trim() ? head : null;
}

/**
 * The command whose output holds lines selected in the terminal, newest first (the running one
 * included): the one whose kept output has the selection's longest line in it. Null when no kept
 * output has it (it scrolled out of what the log keeps, or it was the prompt itself).
 */
export function printedBy(entries: CommandEntry[], selected: string): CommandEntry | null {
  const line = selected
    .split("\n")
    .map((l) => l.trim())
    .reduce((a, b) => (b.length > a.length ? b : a), "");
  if (line.length < 4) return null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (!isWatLine(e.command) && e.output.includes(line)) return e;
  }
  return null;
}

type Running = { entry: CommandEntry; raw: string; alt: boolean; carry: string; line: string; paste: boolean };

export class CommandLog {
  private readonly parser = new MarkParser();
  private readonly done: CommandEntry[] = [];
  private running: Running | null = null;
  private state: "start" | "prompt" | "input" | "running" = "start";
  /** what was echoed since the prompt ended (only read when the shell didn't say what it ran) */
  private typed = "";
  private seq = 0;
  private dir: string;
  private readonly now: () => number;

  constructor(private readonly opts: { session: string; nonce?: string | null; cwd?: string; now?: () => number }) {
    this.dir = opts.cwd ?? "";
    this.now = opts.now ?? Date.now;
  }

  /** The folder the shell last said it is in. */
  get cwd(): string {
    return this.dir;
  }
  /** A command is running: keys typed now go to it, not to the shell. */
  get busy(): boolean {
    return this.state === "running";
  }
  /** The shell has drawn its prompt and waits for a line (its mark at the prompt's end). */
  get ready(): boolean {
    return this.state === "input";
  }
  /** Something is typed at the prompt and not yet run. */
  get typing(): boolean {
    return this.state === "input" && plainText(this.typed).trim().length > 0;
  }
  /** The shell prints marks (false: a shell wat has no script for, or one whose startup files turned them off). */
  get integrated(): boolean {
    return this.state !== "start";
  }
  /** The program running now asked for bracketed paste (ESC[?2004h): a paste reaches it whole, newlines and all, never as Enter. */
  get pasting(): boolean {
    return !!this.running?.paste;
  }

  /** Feed what the pty printed. Returns what happened, in order. */
  push(chunk: string): LogEvent[] {
    const out: LogEvent[] = [];
    for (const m of this.parser.push(chunk)) this.take(m, out);
    return out;
  }

  /** Every command, oldest first; the running one last. */
  entries(): CommandEntry[] {
    return this.running ? [...this.done, this.view(this.running)] : [...this.done];
  }
  find(id: string): CommandEntry | null {
    return this.entries().find((e) => e.id === id) ?? null;
  }
  /** The last command that ended and wasn't wat itself. */
  last(): CommandEntry | null {
    for (let i = this.done.length - 1; i >= 0; i--) if (!isWatLine(this.done[i]!.command)) return this.done[i]!;
    return null;
  }
  /** The command running now (as `wat` sees itself, or what it was piped from). */
  current(): CommandEntry | null {
    return this.running ? this.view(this.running) : null;
  }

  private view(r: Running): CommandEntry {
    return { ...r.entry, output: boundOutput(r.raw) };
  }

  private mine(aid: string | null): boolean {
    return !this.opts.nonce || aid === this.opts.nonce;
  }

  private take(m: Mark, out: LogEvent[]) {
    switch (m.type) {
      case "text":
        if (this.running) this.append(this.running, m.text);
        else if (this.state === "input" && this.typed.length < MAX_TYPED) this.typed += m.text;
        return;
      case "cwd":
        // (the shell says where it is at each prompt; a running program's own OSC 7 is not the shell's)
        if (this.state !== "running" && m.path !== this.dir) {
          this.dir = m.path;
          out.push({ type: "cwd", cwd: m.path });
        }
        return;
      case "prompt":
        if (!this.mine(m.aid)) return;
        // back at a prompt with a command still open: the shell never said how it ended
        if (this.running) this.end(null, out);
        this.state = "prompt";
        this.typed = "";
        out.push({ type: "prompt" });
        return;
      case "status":
      case "notify":
      case "bell":
        out.push(m);
        return;
      case "input":
        if (!this.mine(m.aid) || this.state === "running") return;
        // (a prompt drawn again, after a resize or an async theme, says B again and echoes the line again)
        this.typed = "";
        this.state = "input";
        return;
      case "run": {
        if (!this.mine(m.aid)) return;
        if (this.running) {
          // said twice (a shell that prints its own marks too): the first one stands
          if (m.command && !this.running.entry.command) this.running.entry.command = m.command.slice(0, MAX_COMMAND);
          return;
        }
        const command = (m.command ?? typedLine(this.typed)).slice(0, MAX_COMMAND);
        this.start(command, out);
        return;
      }
      case "done": {
        if (!this.mine(m.aid)) return;
        if (this.running) return this.end(m.exit, out);
        // The shell reports an end without having said a command started (an older bash without
        // the hook for it): what was echoed since the prompt is the line, then its output.
        if (this.state === "input" && m.exit !== null) {
          const text = plainText(this.typed);
          const nl = text.indexOf("\n");
          const command = (nl < 0 ? text : text.slice(0, nl)).trim();
          if (command) {
            this.start(command.slice(0, MAX_COMMAND), out);
            if (nl >= 0) this.append(this.running!, text.slice(nl + 1));
            this.end(m.exit, out);
          }
        }
        this.state = "prompt";
        this.typed = "";
        return;
      }
    }
  }

  private start(command: string, out: LogEvent[]) {
    const entry: CommandEntry = { id: `t_${this.opts.session}_${++this.seq}`, command, cwd: this.dir, startedAt: this.now(), endedAt: null, exitCode: null, output: "", running: true, altScreen: false };
    this.running = { entry, raw: "", alt: false, carry: "", line: "", paste: false };
    this.state = "running";
    this.typed = "";
    out.push({ type: "start", entry: { ...entry } });
  }

  private end(exit: number | null, out: LogEvent[]) {
    const r = this.running!;
    this.running = null;
    this.state = "prompt";
    const entry: CommandEntry = { ...r.entry, endedAt: this.now(), exitCode: exit, output: boundOutput(r.raw), running: false };
    this.done.push(entry);
    if (this.done.length > MAX_ENTRIES) this.done.splice(0, this.done.length - MAX_ENTRIES);
    out.push({ type: "end", entry });
  }

  /** A full-screen program (an editor, a pager) draws on the alternate screen: that is not output to keep. */
  private append(r: Running, text: string) {
    let data = r.carry + text;
    r.carry = "";
    const cut = PARTIAL_ESCAPE.exec(data);
    if (cut) {
      r.carry = data.slice(cut.index);
      data = data.slice(0, cut.index);
    }
    PASTE_MODE.lastIndex = 0;
    for (let m; (m = PASTE_MODE.exec(data)); ) r.paste = m[1] === "h";
    let at = 0;
    let kept = "";
    ALT_SCREEN.lastIndex = 0;
    for (let m; (m = ALT_SCREEN.exec(data)); ) {
      if (!r.alt) kept += data.slice(at, m.index);
      r.alt = m[1] === "h";
      if (r.alt) r.entry.altScreen = true;
      at = m.index + m[0].length;
    }
    if (!r.alt) kept += data.slice(at);
    if (!kept) return;
    this.watcher(r, kept);
    r.raw += kept;
    if (r.raw.length > MAX_RAW * 1.25) {
      r.raw = r.raw.slice(-MAX_RAW);
      const nl = r.raw.indexOf("\n");
      if (nl >= 0) r.raw = r.raw.slice(nl + 1);
    }
  }

  /** Each whole line as it comes: does its watcher say the program crashed, or that it restarts it for a change? */
  private watcher(r: Running, text: string) {
    const all = r.line + text;
    const cut = all.lastIndexOf("\n");
    r.line = (cut < 0 ? all : all.slice(cut + 1)).slice(-2000);
    if (cut < 0 || !mayBeWatcher(all)) return;
    for (const l of all.slice(0, cut).split("\n")) {
      const said = watcherSays(plainText(l.replace(/\r+$/, "")));
      if (said === "crash") r.entry.crashes = (r.entry.crashes ?? 0) + 1;
      else if (said === "reload") r.entry.reloads = (r.entry.reloads ?? 0) + 1;
    }
  }
}

/** What was typed at a prompt, read back from its echo: best effort, for a shell that didn't say. */
function typedLine(echo: string): string {
  return plainText(echo).split("\n").map((l) => l.trimEnd()).filter(Boolean).join("\n").trim();
}
