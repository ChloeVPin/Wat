/**
 * What in a line of terminal output can be clicked: a local port, a process id, a file with a
 * line number. Text only, one line at a time; nothing here looks at the machine. Whether a file
 * is really there is asked afterwards (`exists`), so a version number or a clock time that
 * happens to look like `name:12` never becomes a link.
 *
 * Web addresses are not found here (the terminal already links those); they are only stepped
 * around, so the port inside `http://localhost:3000/` stays part of its address.
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)
 */
export type TermLink =
  | { kind: "port"; start: number; end: number; text: string; port: number }
  | { kind: "pid"; start: number; end: number; text: string; pid: number }
  | { kind: "path"; start: number; end: number; text: string; path: string; line: number; col: number | null };

type Span = { start: number; end: number };
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

const URL = /[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>`]+/gi;

/** `localhost:5173`, `127.0.0.1:8080`, `0.0.0.0:3000`, `[::1]:3000`, `*:3000`: this machine, and a port. */
const HOST_PORT = /(?<![\w.-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\*)(:)(\d{2,5})(?![\d.]|:\d)/g;
/** `:::3000` (every address, as Node says it) and a bare `:3000`, standing on their own. */
const BARE_PORT = /(?<![^\s([{"'=,])(?::::|:)(\d{2,5})(?![\w.:-])/g;
/** `port 3000`, `Port: 3000`, `PORT=3000`, `--port 3000`. */
const WORD_PORT = /(?<![\w-])(?:--)?port(?:\s*[:=]\s*|\s+)(\d{2,5})(?![\w.:-]|\s*%)/gi;

/** `pid 1234`, `PID: 1234`, `pid=1234`, `(pid 1234)`. */
const WORD_PID = /(?<![\w-])pid(?:\s*[:=#]\s*|\s+)(\d{2,8})(?![\w.:-])/gi;
/** `kill 1234`, `kill -9 1234`, `kill -TERM 1234`. */
const KILL_PID = /(?<![\w-])kill((?:\s+-[A-Za-z0-9]+)*)\s+(\d{2,8})(?![\w.:-])/g;
/** `[1] 12345`: what a shell prints when a job goes to the background. */
const JOB_PID = /^\[\d+\][+-]?\s+(\d{2,8})\s*$/;

/**
 * A file and where in it: `src/app.ts:12:5`, `./a.py:7`, `/abs/x.rs:3`, `lib/a.ts(12,5)`, and
 * Python's `File "x.py", line 12`. The name needs a folder or an extension, and a letter.
 */
const PATH_COLON = /(?<![\w@./~+-])((?:~|\.{1,2})?\/?[\w@.+-]+(?:\/[\w@.+-]+)*):(\d{1,6})(?::(\d{1,5}))?(?!\w|\.\d|:\d)/g;
const PATH_PAREN = /(?<![\w@./~+-])((?:~|\.{1,2})?\/?[\w@.+-]+(?:\/[\w@.+-]+)*)\((\d{1,6}),(\d{1,5})\)/g;
const PATH_PYTHON = /File "([^"\n]{1,400})", line (\d{1,6})/g;

const fileLike = (p: string) => /[A-Za-z_]/.test(p) && (p.includes("/") || /\.[A-Za-z][\w+-]{0,9}$/.test(p)) && !p.endsWith("/") && !p.endsWith(".") && p.length <= 400;

const portOf = (digits: string): number | null => {
  const n = Number(digits);
  return Number.isInteger(n) && n >= 1 && n <= 65535 && !digits.startsWith("0") ? n : null;
};
const pidOf = (digits: string): number | null => {
  const n = Number(digits);
  return Number.isInteger(n) && n >= 10 && n <= 99_999_999 && !digits.startsWith("0") ? n : null;
};

/**
 * The links in one line, left to right, none overlapping. With `exists`, a file is a link only
 * if it answers true for its path (as written: the caller knows the folder the command ran in).
 */
export function findLinks(line: string, exists?: (path: string) => boolean): TermLink[] {
  if (!line || line.length > 4000) return [];
  const taken: Span[] = [];
  for (const m of line.matchAll(URL)) taken.push({ start: m.index, end: m.index + m[0].length });
  const out: TermLink[] = [];
  const add = (l: TermLink) => {
    if (l.end <= l.start || taken.some((t) => overlaps(t, l))) return;
    taken.push(l);
    out.push(l);
  };

  // Files first: `server.ts:3000` is line 3000 of a file, not a port.
  const path = (name: string, start: number, end: number, ln: string, col: string | undefined) => {
    const lineNo = Number(ln);
    if (!fileLike(name) || lineNo < 1) return;
    if (exists && !exists(name)) return;
    add({ kind: "path", start, end, text: line.slice(start, end), path: name, line: lineNo, col: col ? Number(col) || null : null });
  };
  for (const m of line.matchAll(PATH_PYTHON)) {
    const start = m.index + 6;
    path(m[1]!, start, start + m[1]!.length, m[2]!, undefined);
  }
  for (const m of line.matchAll(PATH_COLON)) path(m[1]!, m.index, m.index + m[0].length, m[2]!, m[3]);
  for (const m of line.matchAll(PATH_PAREN)) path(m[1]!, m.index, m.index + m[0].length, m[2]!, m[3]);

  const port = (digits: string, start: number, end: number) => {
    const n = portOf(digits);
    if (n !== null) add({ kind: "port", start, end, text: line.slice(start, end), port: n });
  };
  for (const m of line.matchAll(HOST_PORT)) port(m[2]!, m.index, m.index + m[0].length);
  for (const m of line.matchAll(BARE_PORT)) port(m[1]!, m.index, m.index + m[0].length);
  for (const m of line.matchAll(WORD_PORT)) port(m[1]!, m.index + m[0].length - m[1]!.length, m.index + m[0].length);

  const pid = (digits: string, end: number) => {
    const n = pidOf(digits);
    if (n !== null) add({ kind: "pid", start: end - digits.length, end, text: digits, pid: n });
  };
  for (const m of line.matchAll(WORD_PID)) pid(m[1]!, m.index + m[0].length);
  for (const m of line.matchAll(KILL_PID)) pid(m[2]!, m.index + m[0].length);
  const job = JOB_PID.exec(line);
  if (job) pid(job[1]!, job.index + job[0].trimEnd().length);

  return out.sort((a, b) => a.start - b.start);
}

/** Every file a line names (before anyone has checked they are there), for asking about them all at once. */
export const pathCandidates = (line: string): string[] => [...new Set(findLinks(line).flatMap((l) => (l.kind === "path" ? [l.path] : [])))];

/**
 * Where in a line a failed command's error line is (the log keeps it trimmed, and cut short when
 * long): the span to underline, or null when this line isn't it.
 */
export function errorSpan(line: string, error: string): { start: number; end: number } | null {
  const want = error.endsWith("…") ? error.slice(0, -1) : error;
  if (want.trim().length < 3) return null;
  const at = line.indexOf(want);
  if (at < 0) return null;
  const end = error.endsWith("…") ? line.trimEnd().length : at + want.length;
  return end > at ? { start: at, end } : null;
}
