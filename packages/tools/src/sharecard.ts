/**
 * Share cards: what goes on the 1200×630 picture of a fix, decided here before anything is drawn.
 * Pure. Every string on a card passes through this: secrets out (the same redactor as everything
 * wat shows or sends), home folders written as ~, control characters and colour codes dropped,
 * and each line cut to what fits. The drawing (the library's shareCard.ts) draws these strings
 * and no others.
 */
import { redact, redactCommand } from "./redact.ts";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

export type ShareInput = {
  /** fixed: a fix wat ran. typed: one the person typed themselves (Your turn). */
  kind: "fixed" | "typed";
  /** what was wrong, as the screen titled it: "Port 3000 is taken" */
  problem: string;
  /** the line of output that said so */
  error?: string;
  /** what is true now: "Stopped old-landing", "Fixed" */
  fixed: string;
  /** the command that did it */
  command?: string;
  home?: string;
  /** when (the stamp on a typed card); an ISO date */
  at?: string;
};
export type ShareCard = {
  kind: "fixed" | "typed";
  /** the small line above the title */
  label: string;
  problem: string;
  /** at most two lines of the error, in mono */
  error: string[];
  fixed: string;
  /** one line, in mono, without its "$ " */
  command: string;
  /** "BY HAND · DEC 12" on a typed card */
  stamp: string | null;
};

const LIMITS = { problem: 64, errorLine: 62, errorLines: 2, fixed: 70, command: 66 };
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** Colour codes, control characters and runs of blank space out; one line. */
export function plain(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Home folders as ~: the one given, and any /Users/<name> or /home/<name> (a name is nobody else's business either). */
export function tildeHome(text: string, home = ""): string {
  let out = text;
  const h = home.replace(/\/+$/, "");
  if (h.length > 1) out = out.split(h).join("~");
  return out.replace(/(?<![\w.~-])\/(?:Users|home)\/[^/\s:'"`)]+/g, "~");
}

/** Cut to `max` characters with an ellipsis; `middle` keeps the start and the end. */
export function cut(text: string, max: number, middle = false): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  if (!middle) return `${chars.slice(0, max - 1).join("").trimEnd()}…`;
  const head = Math.ceil((max - 1) * 0.62), tail = max - 1 - head;
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - tail).join("")}`;
}

/** Cut a command to `max` characters between its words: whole words from the start, then an ellipsis. A first word longer than the line is cut where it must be. */
export function cutWords(text: string, max: number): string {
  if ([...text].length <= max) return text;
  let out = "";
  for (const word of text.split(" ")) {
    const next = out ? `${out} ${word}` : word;
    if ([...next].length > max - 2) break;
    out = next;
  }
  return out ? `${out} …` : cut(text, max);
}

const MARK = String.raw`["']?\[redacted:[a-z0-9-]+\]["']?`;
const ASSIGNED_MARK_RE = new RegExp(String.raw`(^|[\s;&|(])((?:export\s+)?[A-Za-z_][A-Za-z0-9_]*)=${MARK}(?=\s|$|[;&|)])`, "g");

/**
 * The command as a card shows it. Redacted whole, then each part between `&&`, `||`, `;` and `|`
 * again as a command of its own, so an assignment in the middle (`kill 1 && API_KEY=… npm start`)
 * gets the same care as one at the start. An assignment whose value was taken out reads `NAME=…`,
 * and the command it was set for stays.
 */
export function cardCommand(command: string, home?: string): string {
  const whole = redactCommand(plain(command.replace(/^\s*\$\s+/, ""))).text;
  const parts = whole.split(/(\s*(?:&&|\|\||;|\|)\s*)/);
  const each = parts.map((p, i) => (i % 2 ? p : redactCommand(p).text)).join("");
  return tildeHome(each.replace(ASSIGNED_MARK_RE, "$1$2=…"), home);
}

/** Break one line into at most `lines` of at most `width` characters, at spaces where it can; the last ends in an ellipsis if more is left. */
export function wrap(text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest && out.length < lines) {
    if ([...rest].length <= width) {
      out.push(rest);
      rest = "";
      break;
    }
    const chars = [...rest];
    if (out.length === lines - 1) {
      out.push(cut(rest, width));
      rest = "";
      break;
    }
    const head = chars.slice(0, width + 1).join("");
    const at = head.lastIndexOf(" ");
    const take = at > width * 0.5 ? at : width;
    out.push(chars.slice(0, take).join("").trimEnd());
    rest = chars.slice(take).join("").trimStart();
  }
  return out;
}

const clean = (text: string | undefined, home: string | undefined) => tildeHome(redact(plain(text ?? "")).text, home);

/** The card for a fix: every string cleaned, redacted and cut to fit. */
export function buildShareCard(input: ShareInput): ShareCard {
  const typed = input.kind === "typed";
  const command = cutWords(cardCommand(input.command ?? "", input.home), LIMITS.command);
  const when = input.at ? new Date(input.at) : null;
  const stamp = typed ? `BY HAND${when && !Number.isNaN(when.getTime()) ? ` · ${MONTHS[when.getUTCMonth()]} ${when.getUTCDate()}` : ""}` : null;
  return {
    kind: typed ? "typed" : "fixed",
    label: typed ? "fixed by hand, with wat watching" : "fixed with wat",
    problem: cut(clean(input.problem, input.home) || "Something broke", LIMITS.problem),
    error: wrap(clean(input.error, input.home), LIMITS.errorLine, LIMITS.errorLines),
    fixed: cut(clean(input.fixed, input.home) || "Fixed", LIMITS.fixed),
    command,
    stamp,
  };
}

/** Every string a card shows, for a check that none of them holds what it shouldn't. */
export const cardText = (c: ShareCard): string => [c.label, c.problem, ...c.error, c.fixed, c.command, c.stamp ?? ""].join("\n");

/** `wat-card-20261212-103007.png`: the name a card is saved under (the time, nothing from the card). */
export function cardFileName(at: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `wat-card-${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}.png`;
}

/** The width and height a PNG's header declares; null for anything that is not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || SIG.some((b, i) => bytes[i] !== b)) return null;
  if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== "IHDR") return null;
  const u32 = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
  return { width: u32(16), height: u32(20) };
}
/** A share card's PNG and nothing else: the right size, under 6 MB. */
export const isCardPng = (bytes: Uint8Array): boolean => {
  const s = pngSize(bytes);
  return !!s && s.width === CARD_WIDTH && s.height === CARD_HEIGHT && bytes.length <= 6 * 1024 * 1024;
};
