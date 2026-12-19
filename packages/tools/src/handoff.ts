/**
 * Hand it to your agent: the few lines wat gives a coding agent when a failure is too big for one
 * of its buttons. Pure. Built from what wat sent the model (the command, the exit code, the folder,
 * the output or the lines selected) and the screen's own words (its title, the line under it, a
 * file and line it names). Every piece goes through the same redactor as what wat sends a model,
 * home folders are ~, and only the lines that matter go in: 15 at most.
 *
 * The panel types the result into an agent's input or copies it; `forInput` is what the main
 * process does to it before a byte reaches a terminal.
 */
import { redact, redactCommand } from "./redact.ts";
import { cut, plain, tildeHome } from "./sharecard.ts";

/** What a screen was asked about: the part of what wat sent the model that a hand-off needs. */
export type HandoffContext = {
  question: string | null;
  last: { cmd: string | null; exit: number | null; cwd: string; output: string | null; outputSource: string };
  home?: string;
};
export type HandoffAsk = HandoffContext & {
  /** the screen's title, and the line under it: wat's reading */
  title?: string;
  lede?: string;
  /** the screen's own words: a file and line named there comes first */
  screen?: string;
};

/** The most output lines a hand-off carries, and how long each may be. */
export const MAX_LINES = 15;
const LINE_CHARS = 240;
const READING_CHARS = 400;

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
/** A line that says something went wrong. */
const ERROR_WORD = /\b(?:errors?|fail(?:ed|ure|s)?|fatal|exception|panic(?:ked)?|cannot|can't|couldn't|unable|denied|refused|not found|no such|undefined|invalid|unexpected|missing|traceback|rejected|abort(?:ed)?)\b/i;
/** …or says it in capitals or a mark: `ERR_PNPM_…`, `EADDRINUSE`, `⨯`. */
const ERROR_MARK = /ERR[!_]|[✗✘⨯]|\bE[A-Z]{3,}\b/;
const errorish = (line: string) => ERROR_WORD.test(line) || ERROR_MARK.test(line);
/** A stack frame: JavaScript's `at …`, Python's `File "…"`. */
const FRAME = /^\s*(?:at\s|File ")/;
/** Frames from a library or the runtime itself (or code with no file): the first frame outside them is the one that matters. */
const LIBRARY = /node_modules|node:internal|(?:^|[\s(])internal\/|site-packages|\(<anonymous>\)|\bat <anonymous>\s*$|\/usr\/lib\//;

/** What a screen is about, for a hand-off: a command that failed, lines asked about, or neither (no button then). */
export function handoffAbout(ctx: HandoffContext | null | undefined): "failure" | "selection" | null {
  if (!ctx || ctx.question) return null;
  const last = ctx.last;
  if (last.outputSource === "selection" && last.output?.trim()) return "selection";
  if (last.exit !== null && last.exit !== 0 && (last.cmd || last.output)) return "failure";
  return null;
}

/** One line as an agent should read it: no colour codes or control characters, tabs as spaces, no trailing space. */
const tidyLine = (line: string) => line.replace(/\t/g, "  ").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, "").trimEnd();

/**
 * The lines of `output` that matter, 15 at most: from the first one that reads as an error (or the
 * file and line just above it), and the last such line too when they are far apart; a long run of
 * stack frames cut to the first few outside libraries. With no error line, the last lines. Lines
 * asked about (`all`) are taken as they are, from the top.
 */
export function errorLines(output: string, max = MAX_LINES, all = false): string[] {
  const lines = output.replace(ANSI, "").split("\n").map(tidyLine).filter((l) => l.trim());
  // (frames: three at most in a row, the program's own first)
  const kept: string[] = [];
  for (let i = 0; i < lines.length; ) {
    if (!FRAME.test(lines[i]!)) {
      kept.push(lines[i++]!);
      continue;
    }
    let j = i;
    while (j < lines.length && FRAME.test(lines[j]!)) j++;
    const run = lines.slice(i, j);
    if (run.length <= 3) kept.push(...run);
    else {
      const own = run.filter((l) => !LIBRARY.test(l));
      kept.push(...(own.length ? own : run).slice(0, own.length ? 3 : 2), "    …");
    }
    i = j;
  }
  const long = kept.map((l) => cut(l, LINE_CHARS));
  if (all) return long.length <= max ? long : [...long.slice(0, max - 1), "…"];
  const hits = long.flatMap((l, i) => (l !== "    …" && errorish(l) ? [i] : []));
  if (!hits.length) return long.slice(-max);
  // (from the first error line, or from a file and line just above it: where Node says it threw;
  // the progress lines before it are left out)
  const above = Math.max(0, hits[0]! - 3);
  const at = long.slice(above, hits[0]).findIndex((l) => AT_LINE.test(l));
  const first = at >= 0 ? above + at : hits[0]!;
  const last = hits[hits.length - 1]!;
  if (last < first + max) return long.slice(first, first + max);
  const head = Math.ceil((max - 1) / 2);
  return [...long.slice(first, first + head), "…", ...long.slice(last - (max - 1 - head) + 1, last + 1)];
}

const PATH_LINE = /(?<![\w@./~+:-])((?:~|\.{1,2})?\/?[\w@.+-]+(?:\/[\w@.+-]+)*\.[A-Za-z][\w]{0,9}):(\d{1,6})(?::\d{1,5})?(?![\w.]|:\d)/g;
const PY_LINE = /File "([^"\n]{1,400})", line (\d{1,6})/g;
/** A line that names a file and line (not global: for test()). */
const AT_LINE = new RegExp(PATH_LINE.source);

/**
 * The first file and line in `texts` (the screen's words first, then the output) that is the
 * program's own: not a library's or the runtime's, and not a web address. Made relative to `cwd`
 * when it is inside it.
 */
export function whereIn(texts: Array<string | null | undefined>, cwd = ""): string | null {
  for (const t of texts) {
    if (!t) continue;
    const found = [...t.matchAll(PATH_LINE), ...t.matchAll(PY_LINE)].sort((a, b) => a.index! - b.index!);
    for (const m of found) {
      const file = m[1]!;
      if (LIBRARY.test(file) || /^node:/.test(file) || !/[A-Za-z]/.test(file)) continue;
      const dir = cwd.replace(/\/+$/, "");
      const rel = dir && file.startsWith(`${dir}/`) ? file.slice(dir.length + 1) : file.replace(/^\.\//, "");
      return `${rel}:${m[2]}`;
    }
  }
  return null;
}

/** The command as typed with every secret in it marked (each part of a chain too), ~ for home: the marks say what wat sent the model. */
const commandOf = (cmd: string, home?: string) =>
  tildeHome(
    redactCommand(plain(cmd.replace(/^\s*\$\s+/, "")))
      .text.split(/(\s*(?:&&|\|\||;|\|)\s*)/)
      .map((p, i) => (i % 2 ? p : redactCommand(p).text))
      .join(""),
    home,
  );
/** Redacted, ~ for home, one line. */
const clean = (text: string | null | undefined, home?: string) => tildeHome(redact(plain(text ?? "")).text, home);
const sentence = (text: string) => (/[.!?…:]$/.test(text) ? text : `${text}.`);

/**
 * The hand-off itself, as a person would ask:
 *
 *   `pnpm build` failed in ~/code/shop (exit 1):
 *   <the lines that matter>
 *   wat thinks: <the screen's title>. <the line under it>
 *   It points at app/checkout/page.tsx:42.
 *   Can you fix it?
 */
export function handoffPrompt(ask: HandoffAsk): string {
  const { last, home } = ask;
  const selection = handoffAbout(ask) === "selection";
  const where = clean(last.cwd, home);
  const command = last.cmd ? commandOf(last.cmd, home) : "";
  const at = where ? ` in ${where}` : "";
  const exit = last.exit !== null && last.exit !== 0 ? ` (exit ${last.exit})` : "";
  const opening = selection
    ? `I selected these lines${command ? ` from \`${command}\`` : ""}${at}:`
    : command
      ? `\`${command}\` failed${at}${exit}:`
      : `A command failed${at}${exit}:`;
  // (the output redacted whole first: a private key's lines are one secret)
  const output = redact((last.output ?? "").replace(ANSI, "")).text;
  const lines = errorLines(output, MAX_LINES, selection).map((l) => tildeHome(redact(l).text, home));
  const title = clean(ask.title, home);
  const lede = clean(ask.lede, home);
  const reading = cut([title && sentence(title), lede && lede !== title ? sentence(lede) : ""].filter(Boolean).join(" "), READING_CHARS);
  const file = whereIn([ask.screen, last.output], last.cwd);
  const fileLine = file ? clean(file, home) : "";
  const text = [
    opening,
    ...lines,
    reading ? `wat thinks: ${reading}` : "",
    fileLine ? `It points at ${fileLine}.` : "",
    selection ? "Can you take a look?" : "Can you fix it?",
  ]
    .filter(Boolean)
    .join("\n");
  // (and once more whole, as the main process does before it types it: copied or typed, the same words)
  return redact(text).text;
}

/** The longest hand-off the main process types. */
export const MAX_HANDOFF = 8000;

/**
 * What may reach an agent's input: newlines, and no other control character (no carriage return,
 * no escape, no tab), nothing past MAX_HANDOFF. A paste's own end marker can't be spelled inside it.
 */
export function forInput(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_HANDOFF);
}

/**
 * The bytes typed into an agent's input for `text`, never an Enter: one bracketed paste when the
 * program has asked for those (its newlines then stay in the paste), else one line with spaces for
 * the newlines, which a program without them would take as Enter. Empty for nothing to type.
 */
export function handoffKeys(text: string, bracketed: boolean): string {
  const t = forInput(text);
  if (!t) return "";
  return bracketed ? `\x1b[200~${t}\x1b[201~` : t.replace(/\n+/g, " ");
}
