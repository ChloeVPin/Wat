/**
 * What wat already knows the moment it is asked, before any model has said a word: the one error
 * line it would circle, and what kind of screen a question will most likely get. Local, pure and
 * cheap (no DOM, no Node): the panel draws its first frame from it, and the Electron main process
 * plans its read prefetch with it.
 *
 * Everything here reads only the context the model is also sent (the command, its exit code, the
 * redacted output tail, the question). Nothing in it claims anything about the answer: the line is
 * the output's own words, and an intent only picks the shape of the skeleton.
 */

/** ANSI escapes: CSI (colours, cursor moves), OSC (titles, links) and the two-byte ones. */
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
/** Read at most this much of the end of an output (the context sends a tail of ~6 kB anyway). */
const MAX_CHARS = 64_000;
const MAX_LINES = 400;
/** A line longer than this is shown as a window around what is circled. */
const SHOW_CHARS = 150;

/**
 * Output as lines a person reads: escapes gone, CRLF and a progress bar's carriage returns
 * resolved (what is left on screen is the last thing written over the line), tabs and runs of
 * alignment spaces collapsed, blank lines dropped.
 */
export function outputLines(output: string | null | undefined): string[] {
  if (!output) return [];
  const text = (output.length > MAX_CHARS ? output.slice(-MAX_CHARS) : output).replace(ANSI, "").replace(/\r\n/g, "\n");
  const lines: string[] = [];
  for (const raw of text.split("\n").slice(-MAX_LINES)) {
    const shown = raw.split("\r").filter((s) => s.trim()).pop() ?? "";
    const line = shown.replace(CONTROL, "").replace(/\t/g, " ").trim().replace(/ {2,}/g, " ");
    if (line) lines.push(line);
  }
  return lines;
}

/** Codes a wrapper prints after the real failure (npm/pnpm saying a script failed): the cause is elsewhere. */
const WRAPPER_CODE = /^(?:ELIFECYCLE|ERR_PNPM_RECURSIVE_\w+|ERR_PNPM_\w*FIRST_FAIL)$/;
/** Lines that only say that something failed, or where its log went. */
const NOISE =
  /\bELIFECYCLE\b|ERR_PNPM_RECURSIVE|Command failed with exit code|exited with (?:exit )?code \d|A complete log of this run|Log files were not written|For more info|^npm (?:ERR!|error)\s*$|^npm (?:ERR!|error) (?:errno|code ELIFECYCLE|path|command|syscall|A complete log)|\b0 errors?\b|\bno errors?\b|^Node\.js v\d/i;
/** All-caps words starting with E that are not error codes. */
const NOT_CODES = new Set([
  "ERROR", "ERRORS", "EXIT", "EXITED", "EXPECTED", "EXAMPLE", "EXAMPLES", "ENTER", "EVENT", "EVENTS", "EXPORT", "EXPORTS", "ELSE", "EACH",
  "EMPTY", "ENABLE", "ENABLED", "EDIT", "ENGINE", "ENGINES", "ENV", "EXEC", "EXTRA", "END", "ENDS", "EVERY", "EXACT", "EXTERNAL", "EXPERIMENTAL",
  "EST", "EDT", "EET", "EEST", "EUR", "ETA", "EOL", "EULA", "ESM", "ESLINT", "ESBUILD", "EXE", "ENOUGH", "ETC", "EMAIL", "ENTRY",
]);
const CODE = /\b(E[A-Z][A-Z0-9_]{2,24}|E\d{3}|ERR_[A-Z0-9_]{3,48})\b/g;

/** Words that say what went wrong, most specific first: the part of a line that gets circled. */
const PHRASES: RegExp[] = [
  /\b[A-Z][A-Za-z]*(?:Error|Exception)\b/,
  /\bTS\d{4,5}\b/,
  /cannot find (?:module|package)|command not found|permission denied|operation not permitted|no such file or directory|address already in use|is already in use|connection refused|cannot connect|could not resolve|can't resolve|failed to resolve|not found|segmentation fault|out of memory|timed out/i,
  /\b(?:fatal|panic|rejected|denied|refused)\b/i,
  /\b(?:error|failed|failure|exception|cannot|can't|aborted|abort)\b/i,
];
/** A line that reads as a failure: the first of these, when no code names one. */
const FAILURE_LINE = /error|fatal|fail(?:ed|ure)?|panic|exception|denied|not found|cannot|can't|refused|rejected|aborted|segmentation fault|timed out/i;

export type ErrorLine = {
  /** the line as shown: tidied, and cut to a window around the mark when it is long */
  line: string;
  /** the part of `line` to circle; "" when nothing in it says what went wrong */
  mark: string;
  /** how it was found */
  by: "code" | "words" | "last";
};

function codesIn(line: string): string[] {
  return [...line.matchAll(CODE)].map((m) => m[1]!).filter((c) => !NOT_CODES.has(c));
}

/** The line cut to SHOW_CHARS, keeping the mark in view. */
function windowed(line: string, mark: string): string {
  if (line.length <= SHOW_CHARS) return line;
  const at = mark ? line.indexOf(mark) : -1;
  if (at < 0) return line.slice(0, SHOW_CHARS - 1).trimEnd() + "…";
  const from = Math.max(0, Math.min(at - 40, line.length - SHOW_CHARS));
  const to = Math.min(line.length, from + SHOW_CHARS);
  return (from > 0 ? "…" : "") + line.slice(from, to).trim() + (to < line.length ? "…" : "");
}

function markIn(line: string): string {
  for (const re of PHRASES) {
    const m = re.exec(line);
    if (m) return m[0];
  }
  return "";
}

/**
 * The one line of a failed command's output that wat circles while it waits: the first line with
 * an error code (EADDRINUSE, ENOENT, E404, ERR_...; codes a wrapper adds after the fact, like
 * ELIFECYCLE, only when there is nothing else), else the first line that reads as a failure, else
 * the last line. Read from the redacted output the model is sent, never from anything else.
 */
export function errorLine(output: string | null | undefined): ErrorLine | null {
  const lines = outputLines(output);
  if (!lines.length) return null;
  const quiet = lines.filter((l) => !NOISE.test(l));
  // A code: errno-style before ERR_ ones, a wrapper's only as a last resort.
  for (const want of [(c: string) => c.startsWith("E") && !c.startsWith("ERR_") && !WRAPPER_CODE.test(c), (c: string) => !WRAPPER_CODE.test(c)]) {
    for (const line of quiet) {
      const code = codesIn(line).find(want);
      if (code) return { line: windowed(line, code), mark: code, by: "code" };
    }
  }
  const failing = quiet.find((l) => FAILURE_LINE.test(l));
  if (failing) {
    const mark = markIn(failing);
    return { line: windowed(failing, mark), mark, by: "words" };
  }
  for (const line of lines) {
    const code = codesIn(line)[0];
    if (code) return { line: windowed(line, code), mark: code, by: "code" };
  }
  const last = lines[lines.length - 1]!;
  return { line: windowed(last, ""), mark: last.length <= 48 ? last : "", by: "last" };
}

/* ---- What a question is most likely about ---------------------------------------------- */

export type Intent = "disk" | "ports" | "port" | "branches" | "undo" | "standup" | "media" | "docker";

const INTENTS: [Intent, RegExp][] = [
  ["disk", /\b(?:disk|storage|space|node_modules|caches?|bloat(?:ed)?|gigs?|eating)\b/i],
  ["ports", /\b(?:ports?|running|servers?|listening|localhost|processes)\b/i],
  ["branches", /\bbranch(?:es)?\b/i],
  ["undo", /\b(?:undo|uncommit|revert|amend)\b|\bcommitted\b.*\b(?:\.env|secret|key|mistake|wrong)\b/i],
  ["standup", /\b(?:yesterday|standup|stand-up|last (?:week|friday|workday))\b|\bwhat did i (?:do|work|ship)\b/i],
  ["media", /\b(?:gif|mov|mp4|m4v|mkv|webm|video|recording|screencast)\b/i],
  ["docker", /\b(?:docker|containers?)\b/i],
];
/** One port, named: "kill whatever is on 5173", "why is port 4321 busy". */
const ONE_PORT = /\b(?:port|on|kill|stop|free)\b[^\d\n]{0,24}\b(\d{3,5})\b(?![-/.]\d)|(?:localhost|127\.0\.0\.1|0\.0\.0\.0)?:(\d{3,5})\b/i;

/** A port number a person could mean (not a year in a sentence, not 0). */
function portNumber(s: string | undefined): number | null {
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

/** The port a question names, if it names one. */
export function questionPort(question: string | null | undefined): number | null {
  const m = question ? ONE_PORT.exec(question) : null;
  return m ? portNumber(m[1] ?? m[2]) : null;
}

/**
 * What a question is about, when that is plain: exactly one kind of screen fits it. Two at once
 * ("free disk space and delete merged branches") or none ("clean up") is not plain: null.
 */
export function intentOf(question: string | null | undefined): Intent | null {
  const q = (question ?? "").trim();
  if (!q) return null;
  const hits = INTENTS.filter(([, re]) => re.test(q)).map(([i]) => i);
  if (questionPort(q) !== null) {
    // One named port is its own screen; asking about it may say "running" or "server" too.
    const rest = hits.filter((h) => h !== "ports");
    return rest.length ? null : "port";
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** The port a failure is about: the line that says it is in use, then where it says which port. */
export function errorPort(output: string | null | undefined): number | null {
  const lines = outputLines(output);
  const inUse = lines.find((l) => /EADDRINUSE|address already in use|is already in use|port \d{2,5} is (?:busy|taken|in use)/i.test(l));
  if (!inUse) return null;
  const m = /\bport:? (\d{2,5})\b/i.exec(inUse) ?? /:(\d{2,5})\s*$/.exec(inUse) ?? /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|::):(\d{2,5})\b/.exec(inUse);
  if (m) return portNumber(m[1]);
  // node prints the port on its own line further down ("  port: 3000")
  for (const l of lines) {
    const p = /^port:? (\d{2,5}),?$/i.exec(l);
    if (p) return portNumber(p[1]);
  }
  return null;
}

/* ---- The first frame ------------------------------------------------------------------- */

type Last = { cmd: string | null; exit: number | null; output: string | null };

export type FirstFrame =
  /** a command failed: its line, if any output was captured */
  | { kind: "failure"; cmd: string; exit: number; error: ErrorLine | null; port: number | null }
  /** `wat <question>`: the question, and the screen it most likely gets */
  | { kind: "question"; question: string; intent: Intent | null; port: number | null }
  /** a bare `wat` with nothing failing: the machine today */
  | { kind: "home" };

/**
 * What the panel can draw before the model has written anything. A failure is what the header
 * already calls one: no question, a command, a non-zero exit.
 */
export function firstFrameOf(question: string | null | undefined, last: Last | null | undefined): FirstFrame | null {
  const q = (question ?? "").trim();
  if (q) return { kind: "question", question: q, intent: intentOf(q), port: questionPort(q) };
  if (!last) return null;
  if (last.cmd && last.exit) return { kind: "failure", cmd: last.cmd, exit: last.exit, error: errorLine(last.output), port: errorPort(last.output) };
  return { kind: "home" };
}
