/**
 * wat's shell notes: the hand-written dictionary behind "how?" for commands wat only copies or
 * opens (a copy button's text, an open_url button), where no tool's own note applies.
 *
 * Each note is a command's fixed words (its head), the flags wat has notes on, and its arguments.
 * A segment is explained only when every word in it is accounted for: one flag wat has no note on
 * and the segment is drawn whole, saying which flag, never a guess. Every flag here was checked
 * against the program's own --help, man page or documentation before it was written down.
 *
 * Like notes.ts: no model writes any of this, and opening a fold reads only this module.
 */
import type { Part, PageId } from "./notes.ts";
import type { Tok, Arg, ShellNote } from "./shell/types.ts";
import { NOT_RUN, NOTHING } from "./shell/common.ts";
import { JS_NOTES } from "./shell/js.ts";
import { PYTHON_NOTES } from "./shell/python.ts";
import { SYSTEM_NOTES } from "./shell/system.ts";
import { GIT_NOTES } from "./shell/git.ts";
import { DOCKER_NOTES } from "./shell/docker.ts";
import { FILES_NOTES } from "./shell/files.ts";
export type { Flag, Arg, ShellNote } from "./shell/types.ts";

/** Every note, in the order they are tried. */
export const SHELL_NOTES: ShellNote[] = [...JS_NOTES, ...PYTHON_NOTES, ...SYSTEM_NOTES, ...GIT_NOTES, ...DOCKER_NOTES, ...FILES_NOTES];


/* ── what isn't a command ── */
export const TEXT_NOTES = {
  url: {
    id: "text.url", page: "shell" as PageId, canon: "a web address",
    says: "a web address: copied, not run",
    reads: NOTHING, changes: "only your clipboard", undo: NOT_RUN,
  },
  path: {
    id: "text.path", page: "shell" as PageId, canon: "a path",
    says: "where a file or folder is: copied, not run",
    reads: NOTHING, changes: "only your clipboard", undo: NOT_RUN,
  },
  open: {
    id: "shell.open-url", page: "shell" as PageId, canon: "open <url>",
    says: "your browser opens this address",
    reads: NOTHING, changes: "nothing: a browser tab opens", undo: "close the tab",
    also: "wat opens local addresses only (localhost), in your default browser.",
  },
};

/* ── the joins and prefixes ── */
export type Join = "&&" | "||" | ";" | "|";
export const JOINS: Record<Join, string> = {
  "&&": "then, only if that worked",
  "||": "or, if that failed",
  ";": "then, whether or not that worked",
  "|": "and pass its output into",
};
export const SUDO: Part = { text: "sudo", role: "verb", says: "run the rest as the administrator; it asks your password", without: "it runs as you" };
export const SUDO_ASIDE = "wat itself never runs `sudo`: a command with it is yours to run.";
export const COPIED_ASIDE = "wat only copies this. Nothing runs until you paste it in your terminal.";
export const BLANK_ASIDE = (b: string) => `\`${b}\` is a blank: fill it in before you run it.`;
const REDIRECTS: Record<string, string> = {
  "2>&1": "errors go where the output goes",
  ">/dev/null": "throw the output away",
  "2>/dev/null": "throw the error messages away",
  "&>/dev/null": "throw all its output away",
};

/* ── reading a command ── */

/** A word as written (quotes kept) and as the shell reads it. */
export type Word = { raw: string; value: string };

/**
 * A command split at its top-level && || ; | (and newlines), outside quotes. null when it can't be
 * read safely: an unclosed quote, $( ), a backtick, a lone & (run in the background).
 */
export function splitShell(command: string): Array<{ text: string; join?: Join }> | null {
  const out: Array<{ text: string; join?: Join }> = [];
  let cur = "";
  let join: Join | undefined;
  let q: '"' | "'" | null = null;
  const s = command.trim();
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === "\\" && q === '"' && i + 1 < s.length) { cur += c + s[++i]; continue; }
      if (c === q) q = null;
      cur += c;
      continue;
    }
    if (c === "\\" && i + 1 < s.length) { cur += c + s[++i]; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === "`" || (c === "$" && s[i + 1] === "(")) return null;
    const two = s.slice(i, i + 2);
    let op: Join | null = null;
    if (two === "&&" || two === "||") op = two;
    else if (c === ";" || c === "\n") op = ";";
    else if (c === "|") op = "|";
    else if (c === "&" && s[i + 1] !== ">" && s[i - 1] !== ">") return null;
    if (op) {
      if (!cur.trim()) return null;
      out.push({ text: cur.trim(), ...(join ? { join } : {}) });
      cur = "";
      join = op;
      if (two === "&&" || two === "||") i++;
      continue;
    }
    cur += c;
  }
  if (q || !cur.trim()) return out.length && !q && !cur.trim() && join === ";" ? out : null;
  out.push({ text: cur.trim(), ...(join ? { join } : {}) });
  return out;
}

/** One segment's words, quotes kept as written. null on anything wat won't read: < > other than a known redirect or a <blank>. */
export function wordsOf(segment: string): Word[] | null {
  const words: Word[] = [];
  let raw = "";
  let value = "";
  let q: '"' | "'" | null = null;
  let any = false;
  const flush = () => {
    if (any) words.push({ raw, value });
    raw = ""; value = ""; any = false;
  };
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i]!;
    if (q) {
      raw += c;
      if (c === q) q = null;
      else if (c === "\\" && q === '"' && i + 1 < segment.length) { raw += segment[++i]; value += segment[i]; }
      else value += c;
      continue;
    }
    if (/\s/.test(c) || (c === "\\" && segment[i + 1] === "\n")) { if (c === "\\") i++; flush(); continue; }
    any = true;
    if (c === '"' || c === "'") { q = c; raw += c; continue; }
    if (c === "\\" && i + 1 < segment.length) { raw += c + segment[++i]; value += segment[i]; continue; }
    raw += c;
    value += c;
  }
  if (q) return null;
  flush();
  // Rejoin "> /dev/null" written with a space.
  for (let i = 0; i < words.length - 1; i++)
    if (/^(?:\d|&)?>$/.test(words[i]!.raw) && words[i + 1]!.raw === "/dev/null") words.splice(i, 2, { raw: `${words[i]!.raw}/dev/null`, value: `${words[i]!.value}/dev/null` });
  for (const w of words) {
    const quoted = /^['"]/.test(w.raw);
    if (!quoted && /[<>]/.test(w.raw) && !REDIRECTS[w.raw] && !isBlank(w)) return null;
  }
  return words;
}

/** <pkg>, <pid>: a blank the person fills in. */
const isBlank = (w: Word) => /^<[\w.-]+>$/.test(w.raw);

const tokFits = (t: Tok, w: Word) => (typeof t === "string" ? w.value === t && !/^['"]/.test(w.raw) : t.test(w.value));

export type ShellPart = Part & { unknown?: boolean };
export type ShellHit =
  | { note: ShellNote; parts: ShellPart[]; blanks: string[]; none: string[] }
  | { miss: string; of: string };

/**
 * One segment (no joins) against the notes. A hit: every word explained. A miss: the head is a
 * note's but a word in it isn't (`miss` names it). null: no note starts this way.
 */
export function matchShell(segment: string): ShellHit | null {
  const words = wordsOf(segment);
  if (!words || !words.length) return null;
  const pre: ShellPart[] = [];
  let i = 0;
  if (words[i]?.raw === "sudo") { pre.push(SUDO); i++; }
  const sets: string[] = [];
  while (i < words.length && /^[A-Za-z_]\w*=/.test(words[i]!.raw) && i < words.length - 1) sets.push(words[i++]!.raw);
  if (sets.length) pre.push({ text: sets.join(" "), role: "value", says: "a setting, for this one run only" });
  const post: ShellPart[] = [];
  let end = words.length;
  while (end > i + 1 && REDIRECTS[words[end - 1]!.raw]) {
    post.unshift({ text: words[end - 1]!.raw, role: "op", says: REDIRECTS[words[end - 1]!.raw]! });
    end--;
  }
  const body = words.slice(i, end);
  // The notes whose head fits, longest head first: a longer head's miss beats a shorter one's hit
  // (`pnpm add --foo` is pnpm add's, never "a script called add").
  const fits: Array<{ note: ShellNote; n: number }> = [];
  for (const note of SHELL_NOTES)
    for (const h of note.head) if (h.length <= body.length && h.every((t, k) => tokFits(t, body[k]!))) fits.push({ note, n: h.length });
  if (!fits.length) return null;
  const longest = Math.max(...fits.map((f) => f.n));
  let miss: { miss: string; of: string } | null = null;
  for (const { note, n } of fits.filter((f) => f.n === longest)) {
    const r = fit(note, body, n);
    if ("parts" in r) {
      const blanks = body.filter(isBlank).map((w) => w.raw);
      return { note, parts: [...pre, ...r.parts, ...post], blanks, none: r.none };
    }
    miss ??= { miss: r.miss, of: body.slice(0, n).map((w) => w.raw).join(" ") };
  }
  return miss;
}

function saysFor(a: Arg, w: Word): string | null {
  if (typeof a.says !== "string") return isBlank(w) ? null : a.says[w.value] ?? null;
  if (isBlank(w)) return a.says;
  return !a.re || a.re.test(w.value) ? a.says : null;
}

/** The words after a note's head, read against its flags and arguments. */
function fit(note: ShellNote, body: Word[], n: number): { parts: ShellPart[]; none: string[] } | { miss: string } {
  const head = body.slice(0, n).map((w) => w.raw).join(" ");
  const parts: ShellPart[] = [{ text: head, role: n === 1 ? "program" : "verb", says: note.says, ...(note.without ? { without: note.without } : {}) }];
  const seen = new Set<string>();
  const pos: Array<{ w: Word; at: number }> = [];
  const required = (note.args ?? []).filter((a) => !a.opt).length;
  for (let k = n; k < body.length; k++) {
    const w = body[k]!;
    // Everything after the arguments a note needs is the program's own (a script's, a file's).
    if (note.rest?.all && pos.length >= required && (required > 0 || !note.args?.length)) {
      parts.push({ text: body.slice(k).map((x) => x.raw).join(" "), role: "value", says: note.rest.says });
      break;
    }
    if (w.raw === "--") {
      if (!note.rest) return { miss: "--" };
      parts.push({ text: body.slice(k).map((x) => x.raw).join(" "), role: "value", says: note.rest.says });
      break;
    }
    const flag = note.flags?.find((f) => f.f.some((t) => tokFits(t, w)));
    if (flag) {
      seen.add(w.value);
      let text = w.raw;
      if (flag.v) {
        const next = body[k + 1];
        if (next && (flag.v.test(next.value) || isBlank(next))) { text += ` ${next.raw}`; k++; }
        else if (!flag.vOpt) return { miss: w.raw };
      }
      parts.push({ text, role: "flag", says: flag.says, ...(flag.without ? { without: flag.without } : {}) });
      continue;
    }
    if (/^-./.test(w.raw)) return { miss: w.raw };
    pos.push({ w, at: parts.length });
    parts.push({ text: w.raw, role: "value", says: "" });
  }
  if (note.need && !note.need.some((f) => seen.has(f))) return { miss: "" };
  // Positional words to arguments, in order: optional ones take a word only when there are words to spare.
  const args = note.args ?? [];
  if (!args.length && pos.length && !note.rest?.all) return { miss: pos[0]!.w.raw };
  if (pos.length < required) return { miss: "" };
  let p = 0;
  const owner: number[] = [];
  args.forEach((a, ai) => {
    const reqAfter = args.slice(ai + 1).filter((x) => !x.opt).length;
    const spare = pos.length - p - reqAfter;
    const take = a.many ? (a.opt ? Math.max(0, spare) : Math.max(1, spare)) : a.opt ? (spare > 0 ? 1 : 0) : 1;
    for (let t = 0; t < take && p < pos.length; t++) owner[p++] = ai;
  });
  if (p < pos.length) return { miss: pos[p]!.w.raw };
  for (let k = 0; k < pos.length; k++) {
    const a = args[owner[k]!]!;
    const says = saysFor(a, pos[k]!.w);
    if (says === null) return { miss: pos[k]!.w.raw };
    Object.assign(parts[pos[k]!.at]!, { says, ...(a.without ? { without: a.without } : {}) });
  }
  // Words of one argument side by side are one part.
  const merged: ShellPart[] = [];
  for (let k = 0; k < parts.length; k++) {
    const prev = merged.at(-1);
    const pk = pos.findIndex((x) => x.at === k);
    const prevK = pos.findIndex((x) => x.at === k - 1);
    if (prev && pk >= 0 && prevK >= 0 && owner[pk] === owner[prevK]) prev.text += ` ${parts[k]!.text}`;
    else merged.push({ ...parts[k]! });
  }
  const none = args.flatMap((a, ai) => (a.none && !owner.includes(ai) ? [a.none] : []));
  return { parts: merged, none };
}

/** The whole text, when it is one web address or one path and not a command. */
export function textNote(text: string): { note: typeof TEXT_NOTES.url; part: ShellPart } | null {
  const t = text.trim();
  if (/^https?:\/\/\S+$/.test(t)) return { note: TEXT_NOTES.url, part: { text: t, role: "value", says: TEXT_NOTES.url.says } };
  if (/^(?:~|\/)[^\s;&|<>$`'"]*$/.test(t) || /^(['"])(?:~|\/)[^'"]*\1$/.test(t)) return { note: TEXT_NOTES.path, part: { text: t, role: "value", says: TEXT_NOTES.path.says } };
  return null;
}
