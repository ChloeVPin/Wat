/**
 * What each pane of wat's terminal last showed, kept for the next launch (Settings: "Bring back
 * what was on screen"). The terminal's page serializes a pane's screen with its colours
 * (renderer/term-restore.ts) when the app quits, when its window closes, and at most once a minute
 * while the pane changes. Here it is checked, its keys hidden (redact(), as for anything that leaves
 * the machine), cut to size and written to ~/.wat/screens/<id>.screen, where <id> is the id of the
 * pane's shell, the one terminal-tabs.json keeps for that tab or pane (tabs.ts). The next launch
 * reads back only the screens of the tabs it reopens; a tab that is closed takes its screen with it.
 *
 * The folder only you can open (700), each file only you can read (600): a line saying when, at
 * what size, then the screen's text. At most 1,000 lines and 200 KB a pane, 5 MB in all. Anything
 * older than 7 days is deleted when wat starts. A full-screen program's screen (the alternate
 * buffer) is never kept.
 *
 * (No Electron here: window.ts hands in its IPC, and the tests use this file as it is.)
 */
import fs from "node:fs";
import path from "node:path";
import { redact } from "@wat/tools/redact";
import { writePrivate } from "../private-file";
import { panesIn } from "./panes";
import { isShellId, MAX_TABS, type SavedWindow } from "./tabs";

export const MAX_LINES = 1000;
export const MAX_BYTES = 200 * 1024;
export const ALL_BYTES = 5 * 1024 * 1024;
export const KEEP_MS = 7 * 24 * 3600_000;
/** room in a file for its first line, and for the colours carried over a cut */
const HEAD_BYTES = 1024;

export type Screen = { text: string; cols: number; rows: number; at: number };

/** wat's own files here: a screen, and what a write that never finished left (private-file.ts) */
const OURS = /^([0-9a-f]{6,32})\.screen(\.\d+\.[0-9a-f]+\.tmp)?$/;
const fileOf = (dir: string, id: string) => path.join(dir, `${id}.screen`);
const whole = (n: unknown, min: number, max: number, fallback: number) => (typeof n === "number" && Number.isInteger(n) && n >= min && n <= max ? n : fallback);

// ── the text ──
// What a kept screen holds besides its characters: colours and styles (SGR), and the cursor moves
// and erases the page's serializer writes between them. Everything else of the old screen goes:
// titles, the clipboard (OSC 52), modes, any other escape sequence or control character.
const KEPT = /^\x1b\[[0-9;]{0,64}[mABCDX]$/;
// eslint-disable-next-line no-control-regex
const TOKEN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]P^_X][\s\S]*?(?:\x07|\x1b\\|$)|\x1b[ -/]*[0-~]?|[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;
/** A switch to the alternate screen (vim, less, htop): it and all after it are left out. */
const ALT = /\x1b\[\?(?:1049|1047|47)h/;

/** A screen's text with nothing in it but characters, line breaks and the sequences above. */
export function cleanText(text: string): string {
  const alt = text.search(ALT);
  return (alt >= 0 ? text.slice(0, alt) : text).replace(TOKEN, (m) => (KEPT.test(m) ? m : ""));
}

type Piece = { raw: string; plain: string };
/** The cells a sequence covers: a move right is blank cells, the rest none. */
const cells = (n: string, f: string) => (f === "C" ? " ".repeat(Math.min(Number(n) || 1, 1000)) : "");
/** Text in pieces: each character as itself, each sequence as the cells it covers. */
function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  for (const m of text.matchAll(/\x1b\[([0-9;]*)([A-Za-z])|[\s\S]/gu)) out.push({ raw: m[0], plain: m[2] === undefined ? m[0] : cells(m[1]!, m[2]) });
  return out;
}
const plainOf = (text: string) => text.replace(/\x1b\[([0-9;]*)([A-Za-z])/g, (_m, n: string, f: string) => cells(n, f));
const isStyle = (raw: string) => /^\x1b\[[0-9;]*m$/.test(raw);

/**
 * `text` with what `hide` changes in its characters changed, its sequences kept around it.
 * redact() reads text, and a screen's text has sequences between its characters: a key right after
 * a colour change (`\e[32msk_live_…`) has no word boundary before it, and an `API_KEY=…` line that
 * starts with one is not at the start of its line. So the characters are read with the sequences
 * taken out, and what changed is put back between the sequences that were around it: the hidden
 * part is drawn in the colour it starts in, and the colours after it are as they were.
 */
function hideIn(text: string, hide: (plain: string) => string): string {
  const plain = plainOf(text);
  const hidden = hide(plain);
  if (hidden === plain) return text;
  const all = pieces(text);
  // (the same before the first change and after the last)
  let a = 0;
  while (a < plain.length && a < hidden.length && plain[a] === hidden[a]) a++;
  let b = 0;
  while (b < plain.length - a && b < hidden.length - a && plain[plain.length - 1 - b] === hidden[hidden.length - 1 - b]) b++;
  const starts: number[] = [];
  let at = 0;
  for (const p of all) (starts.push(at), (at += p.plain.length));
  // whole pieces before the change and after it stay as they were; those it touches are replaced
  let i = 0;
  while (i < all.length && starts[i]! + all[i]!.plain.length <= a) i++;
  let j = all.length;
  while (j > i && starts[j - 1]! >= plain.length - b) j--;
  const from = i < all.length ? starts[i]! : plain.length;
  const to = j < all.length ? starts[j]! : plain.length;
  const middle = all.slice(i, j).filter((p) => isStyle(p.raw)).map((p) => p.raw).join("");
  const raw = (ps: Piece[]) => ps.map((p) => p.raw).join("");
  return raw(all.slice(0, i)) + hidden.slice(from, hidden.length - (plain.length - to)) + middle + raw(all.slice(j));
}

// (as redact() finds them)
const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_KEY = "[redacted:private-key]";
/** Private keys' blocks, each hidden whole; and one the screen's first line cut into (only its base64 lines are above its END line), hidden from the top. */
function hideBlocks(plain: string): string {
  const out = plain.replace(PEM, PEM_KEY);
  const end = PEM_END.exec(out);
  if (!end || !out.slice(0, end.index).split("\n").every((l) => /^[A-Za-z0-9+/=]*$/.test(l.trim()))) return out;
  return PEM_KEY + out.slice(end.index + end[0].length);
}

/**
 * A screen's text with its keys hidden. Private keys' blocks first, each whole; then line by line,
 * so a line keeps its colours around what was hidden in it; then the whole once more, for anything
 * else redact() finds over several lines (its lines are then drawn in one colour).
 */
export function hideKeys(text: string): string {
  const redacted = (p: string) => redact(p).text;
  const lines = hideIn(text, hideBlocks).split("\r\n").map((line) => hideIn(line, redacted)).join("\r\n");
  return hideIn(lines, redacted);
}

/** The colours and styles in force at the end of `text`: those set since the last reset. */
function carried(text: string): string {
  const styles = text.match(/\x1b\[[0-9;]*m/g) ?? [];
  let from = 0;
  styles.forEach((s, i) => /^\x1b\[(?:0?(?:;|m))/.test(s) && (from = i));
  const out = styles.slice(from).join("");
  return out.length <= HEAD_BYTES / 2 ? out : "";
}

/** The last lines of a screen's text that fit: MAX_LINES lines and MAX_BYTES at most, the colours in force where it is cut carried over. */
export function fitText(text: string, lines = MAX_LINES, bytes = MAX_BYTES - HEAD_BYTES): string {
  const rows = text.split("\r\n");
  let from = Math.max(0, rows.length - lines);
  let size = rows.slice(from).reduce((n, r) => n + Buffer.byteLength(r) + 2, 0);
  while (from < rows.length && size > bytes) size -= Buffer.byteLength(rows[from++]!) + 2;
  if (from >= rows.length) return "";
  return from === 0 ? text : carried(rows.slice(0, from).join("\r\n")) + rows.slice(from).join("\r\n");
}

// ── the files ──
/** The folder, only you can open it; false when it is something else (a link, a file, someone else's). */
function privateDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) return false;
    if (st.mode & 0o077) fs.chmodSync(dir, 0o700);
    return true;
  } catch {
    return false;
  }
}

/** Keeps a pane's screen: its keys hidden, cut to size. Nothing to keep (an empty screen) deletes what was kept. Whether a file was written. */
export function saveScreen(dir: string, id: string, s: { text: string; cols?: unknown; rows?: unknown; at?: unknown }, now = Date.now()): boolean {
  if (!isShellId(id) || typeof s.text !== "string" || s.text.length > 4 * MAX_BYTES) return false;
  const text = fitText(hideKeys(cleanText(s.text)));
  if (!plainOf(text).trim()) {
    dropScreen(dir, id);
    return false;
  }
  if (!privateDir(dir)) return false;
  // (when it was shown: the page says, for a screen brought back that nothing was added to since)
  const at = typeof s.at === "number" && Number.isFinite(s.at) && s.at <= now && now - s.at < KEEP_MS ? Math.round(s.at) : now;
  writePrivate(fileOf(dir, id), `${JSON.stringify({ v: 1, at, cols: whole(s.cols, 2, 1000, 80), rows: whole(s.rows, 1, 500, 24) })}\n${text}`);
  return true;
}

/** A kept screen, read as carefully as it was written; null when there is none, or it is older than 7 days (then it goes). */
export function readScreen(dir: string, id: string, now = Date.now()): Screen | null {
  if (!isShellId(id)) return null;
  const file = fileOf(dir, id);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const body = fs.readFileSync(file, "utf8");
    const nl = body.indexOf("\n");
    const head = JSON.parse(body.slice(0, nl)) as { v?: unknown; at?: unknown; cols?: unknown; rows?: unknown };
    if (nl < 0 || head?.v !== 1 || typeof head.at !== "number" || !Number.isFinite(head.at)) return null;
    if (now - head.at > KEEP_MS || now - st.mtimeMs > KEEP_MS) return dropScreen(dir, id), null;
    const text = cleanText(body.slice(nl + 1));
    return plainOf(text).trim() ? { text, cols: whole(head.cols, 2, 1000, 80), rows: whole(head.rows, 1, 500, 24), at: Math.min(head.at, now) } : null;
  } catch {
    return null;
  }
}

/** A pane brought back has a new shell: what was kept for the old one is the new one's now. */
export function moveScreen(dir: string, from: string, to: string): void {
  if (!isShellId(from) || !isShellId(to) || from === to) return;
  try {
    fs.renameSync(fileOf(dir, from), fileOf(dir, to));
  } catch {
    /* nothing was kept for it */
  }
}

export function dropScreen(dir: string, id: string): void {
  if (isShellId(id)) fs.rmSync(fileOf(dir, id), { force: true });
}

/** Every screen kept, and the folder. */
export function forgetScreens(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Deletes what is not kept: screens older than 7 days, those not in `keep` (when it is given), what
 * a write left half done; then the oldest, while all of them come to more than 5 MB. Only wat's own
 * files: anything else in the folder stays.
 */
export function pruneScreens(dir: string, now = Date.now(), keep?: ReadonlySet<string>): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const left: { file: string; size: number; at: number }[] = [];
  for (const name of names) {
    const m = OURS.exec(name);
    if (!m) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile()) continue;
      const age = now - st.mtimeMs;
      if (m[2] ? age > 60_000 : age > KEEP_MS || (keep && !keep.has(m[1]!))) fs.unlinkSync(file);
      else if (!m[2]) left.push({ file, size: st.size, at: st.mtimeMs });
    } catch {
      /* gone already */
    }
  }
  let total = left.reduce((n, f) => n + f.size, 0);
  for (const f of left.sort((x, y) => x.at - y.at)) {
    if (total <= ALL_BYTES) break;
    fs.rmSync(f.file, { force: true });
    total -= f.size;
  }
}

// ── the terminal page's channels, and what window.ts says about its shells ──
type IpcEvent = { sender: unknown; returnValue?: unknown };
type Ipc = {
  on(channel: string, f: (e: IpcEvent, ...args: unknown[]) => void): unknown;
  handle(channel: string, f: (e: IpcEvent, ...args: unknown[]) => unknown): unknown;
};

/**
 * `on`: screens are kept (the switch is on and Fresh start is off). `page`: whether a sender is the
 * terminal's page. `live`: a shell of the window's that is still open (only an open shell's screen
 * is written). Anything older than 7 days goes now.
 */
export function keepScreens(o: { ipc: Ipc; dir: string; on: () => boolean; page: (sender: unknown) => boolean; live: (id: string) => boolean; now?: () => number }) {
  const now = o.now ?? Date.now;
  /** the screens the tabs being reopened may read back, each once */
  let wanted = new Set<string>();
  pruneScreens(o.dir, now());
  const save = (list: unknown) => {
    if (!o.on() || !Array.isArray(list)) return;
    for (const x of list.slice(0, MAX_TABS)) {
      const s = (x && typeof x === "object" ? x : {}) as { id?: unknown; text?: unknown; cols?: unknown; rows?: unknown; at?: unknown };
      if (!isShellId(s.id) || !o.live(s.id) || typeof s.text !== "string") continue;
      try {
        saveScreen(o.dir, s.id, { text: s.text, cols: s.cols, rows: s.rows, at: s.at }, now());
      } catch {
        /* kept the next time */
      }
    }
    pruneScreens(o.dir, now());
  };
  o.ipc.on("term:screens", (e, list) => o.page(e.sender) && save(list));
  // (the page is closing: it waits for this answer, so all it sent is written before it goes)
  o.ipc.on("term:screens:now", (e, list) => {
    try {
      if (o.page(e.sender)) save(list);
    } finally {
      e.returnValue = true;
    }
  });
  o.ipc.handle("term:screen", (e, id) => {
    if (!o.page(e.sender)) throw new Error("unknown sender");
    return o.on() && isShellId(id) && wanted.has(id) ? readScreen(o.dir, id, now()) : null;
  });
  return {
    /** The tabs this launch reopens were read: their screens may be read back, and every other one goes. */
    begin(saved: SavedWindow | null) {
      const ids = (saved?.tabs ?? []).flatMap((t) => [t.screen, ...(t.panes ? panesIn(t.panes).map((p) => p.screen) : [])]);
      wanted = new Set(o.on() ? ids.filter(isShellId) : []);
      pruneScreens(o.dir, now(), wanted);
    },
    /** A pane brought back started its new shell (`from` is the old one's id). */
    moved(from: unknown, to: string) {
      if (isShellId(from) && wanted.delete(from) && o.on()) moveScreen(o.dir, from, to);
    },
    /** A shell ended for good (its tab or pane was closed, or it exited): its screen goes. */
    gone(id: string) {
      dropScreen(o.dir, id);
    },
    /** A setting changed: when screens are no longer kept, every one is deleted at once. */
    switched() {
      if (o.on()) return;
      wanted.clear();
      forgetScreens(o.dir);
    },
  };
}
