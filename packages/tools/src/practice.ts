/**
 * Your turn: after wat ran a command, the person may say they'll type it themselves next time.
 * The next time the same fix comes up, the panel waits while they type it in their own terminal,
 * and reads what the shell hook recorded: the command line, how it exited, which terminal, when.
 * wat runs nothing; it only reads.
 *
 * Browser-safe. What a recorded command means for the card (`hear`), and the field guide's
 * bookkeeping for it: the pledge, offers passed over, commands typed by hand. Everything here is
 * worked out from the note (notes.ts) and the recorded line; the model is never asked.
 */
import { matchNote, noteById, segmentsOf, type Note } from "./notes.ts";
import { folderName, type Guide, type GuideEntry } from "./guide.ts";

/** Typed by hand this many times, a command stops getting the card and the offer; passed over this many times, the offer stops. */
export const RETIRE = 3;

/**
 * Commands wat will offer to let the person type: not where a typo can lose work or wat couldn't
 * undo it (reset, rm --cached, push --delete, image rm, the Trash), nor a writing of `>>` (one `>`
 * empties .gitignore), nor ffmpeg (too long to be a fair ask).
 */
const NOT_PRACTISED = new Set(["git.reset-soft", "git.reset-mixed", "git.rm-cached", "git.push-delete", "git.ignore", "docker.image-rm", "files.trash", "ffmpeg.gif"]);
export const practicable = (id: string): boolean => !!noteById(id)?.parts.length && !NOT_PRACTISED.has(id);

/**
 * What wat adds around a command when it runs it that the person's own terminal doesn't, said on
 * the card so typing it yourself is not mistaken for the same thing.
 */
const BY_HAND: Record<string, string> = {
  "git.pull-rebase": "Typed by hand, nothing saves a backup ref first: wat makes one only when it runs this itself.",
  "git.push": "Typed by hand, nothing checks the commits for secret-looking files first: wat does that only when it runs this itself.",
};
export const byHandSkips = (id: string): string | undefined => BY_HAND[id];

/* ---- The field guide's side ------------------------------------------------------------------- */

const entryOf = (g: Guide, id: string): GuideEntry | undefined => g.entries.find((e) => e.id === id);
export const typedCount = (g: Guide, id: string) => entryOf(g, id)?.typed ?? 0;
export const isPledged = (g: Guide, id: string) => g.pledges.includes(id);

/** Whether the quiet "Next time, type it yourself?" line shows under a fix that ran this command. */
export function offerShows(g: Guide, id: string): boolean {
  return practicable(id) && typedCount(g, id) < RETIRE && ((g.passed[id] ?? 0) < RETIRE || isPledged(g, id));
}

/** Whether the next fix that runs this command waits for the person to type it. */
export function cardShows(g: Guide, id: string): boolean {
  return practicable(id) && isPledged(g, id) && typedCount(g, id) < RETIRE;
}

/** The guide with the pledge made (`on`) or taken back. */
export function setPledge(g: Guide, id: string, on: boolean): Guide {
  if (!practicable(id)) return g;
  const pledges = g.pledges.filter((p) => p !== id);
  return { ...g, pledges: on ? [...pledges, id] : pledges };
}

/** The offer showed and the screen went without an answer. */
export function passOffer(g: Guide, id: string): Guide {
  if (!practicable(id) || isPledged(g, id)) return g;
  return { ...g, passed: { ...g.passed, [id]: Math.min(RETIRE, (g.passed[id] ?? 0) + 1) } };
}

export type Typed = { id: string; at: string; in: string; did?: string };

/** The guide with one more command typed by hand: counted, the first one dated, the pledge kept. */
export function recordTyped(g: Guide, t: Typed): Guide {
  if (!practicable(t.id)) return g;
  const i = g.entries.findIndex((e) => e.id === t.id);
  const was = i >= 0 ? g.entries[i]! : null;
  const entry: GuideEntry = was
    ? { ...was, typed: was.typed + 1, typedAt: was.typedAt ?? t.at, lastAt: t.at, lastIn: t.in || was.lastIn, lastDid: t.did || was.lastDid }
    : { id: t.id, runs: 0, typed: 1, firstAt: t.at, lastAt: t.at, typedAt: t.at, lastDid: t.did ?? "", lastIn: t.in };
  const entries = i >= 0 ? g.entries.map((e, k) => (k === i ? entry : e)) : [...g.entries, entry];
  return { ...g, since: g.since || t.at.slice(0, 10), entries, pledges: g.pledges.filter((p) => p !== t.id) };
}

/** Where a command typed by hand was typed, as the guide keeps it: the folder's name. */
export const typedIn = (cwd: string, home?: string) => folderName(cwd, home);

/* ---- What the hook saw ------------------------------------------------------------------------ */

/** The line of a command's output to show under "You ran …": the first that reads like an error, else the last. */
export function firstErrorLine(output: string): string {
  const lines = output.split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /\b(?:error|fatal|failed|denied|not found|no such|cannot|can't|refused|rejected)\b/i.test(l)) ?? lines[lines.length - 1] ?? "";
  return line.length > 160 ? line.slice(0, 159) + "…" : line;
}

/** One line the shell hook recorded in the terminal wat was called from. `line`: the first error line of its output, when wat has it. */
export type Seen = { id: string; cmd: string; exit: number; at: number; cwd?: string; line?: string };

/**
 * What a recorded line means for a Your turn card.
 *   typed   the command, as the button would run it, and it exited 0
 *   failed  the command, as the button would run it, and it exited non-zero
 *   wrong   the command's shape with another value in a slot only the machine knows (another pid)
 *   missed  the same program (and verb), a part of the command left out
 * null: it isn't about this command at all, and the card says nothing about it.
 */
export type Heard =
  | { state: "typed"; ran: string; exit: number }
  | { state: "failed"; ran: string; exit: number }
  | { state: "wrong"; ran: string; exit: number; slot: string; want: string; got: string }
  | { state: "missed"; ran: string; exit: number; missing: string };

/** Slots whose value is the person's own choice: any value is the right one. */
const FREE = new Set(["message", "unit"]);

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const tidy = (s: string) => words(s).join(" ");
const slots = (groups: Record<string, string | undefined>): Record<string, string> => {
  const g: Record<string, string> = {};
  for (const [k, v] of Object.entries(groups)) if (v !== undefined) g[k.replace(/2$/, "")] = v;
  return g;
};
const fill = (text: string, g: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => g[k] ?? `<${k}>`);
/** A part that is only a slot ("{pid}", "{pm}"): the machine knows it, so the card writes it in. */
export const machineKnown = (text: string) => /^\{\w+\}$/.test(text.trim());

/**
 * The segment of a button's command that the person is asked to type: the first one the note's
 * shape fits (a rerun after it is theirs already). null when the command can't be paired with it,
 * or a slot isn't known yet ("kill <pid>" while the port is still being read).
 */
export function askedSegment(command: string, note: Note): string | null {
  for (const seg of segmentsOf(command)) {
    const hit = matchNote(note.tool, tidy(seg));
    if (hit?.note.id === note.id) return /<\w+>/.test(seg) ? null : tidy(seg);
  }
  return null;
}

/** What `entry` means for a card waiting for `asked` (askedSegment) to be typed. */
export function hear(noteId: string, asked: string, entry: Pick<Seen, "cmd" | "exit">): Heard | null {
  const note = noteById(noteId);
  if (!note || !practicable(noteId)) return null;
  const want = matchNote(note.tool, asked);
  if (!want || want.note.id !== noteId) return null;
  const w = slots(want.groups);
  const exit = entry.exit;
  // Each && segment of what was typed, in order: the first one that is about this command decides.
  for (const seg of segmentsOf(entry.cmd).map(tidy)) {
    const hit = matchNote(note.tool, seg);
    if (hit && hit.note.id === noteId) {
      const g = slots(hit.groups);
      const off = Object.keys(w).find((k) => !FREE.has(k) && k in g && g[k] !== w[k]);
      if (off) return { state: "wrong", ran: seg, exit, slot: off, want: w[off]!, got: g[off]! };
      return exit === 0 ? { state: "typed", ran: seg, exit } : { state: "failed", ran: seg, exit };
    }
    const missing = missingPart(note, w, seg);
    if (missing) return { state: "missed", ran: seg, exit, missing };
  }
  return null;
}

/**
 * The first part of the command (a flag, or the verb) that `typed` leaves out, when `typed` is the
 * same program and, for a command with a verb, the same verb. "" when it isn't that command at all.
 */
function missingPart(note: Note, w: Record<string, string>, typed: string): string {
  const t = words(typed);
  const parts = note.parts.map((p) => ({ ...p, words: words(fill(p.text, w)) }));
  const program = parts[0]?.words[0];
  if (!program || t[0] !== program) return "";
  const has = (ws: string[]) => ws.every((x) => t.includes(x));
  const verb = parts.find((p) => p.role === "verb");
  if (verb && !has(verb.words)) return "";
  const gap = parts.find((p) => (p.role === "flag" || p.role === "verb" || p.role === "op") && !has(p.words));
  return gap ? gap.words.join(" ") : "";
}

/** The coaching line under "You ran …", from the note and what was typed; never from the model. */
export function coachLine(h: Heard, opts: { port?: boolean } = {}): string {
  if (h.state === "missed") return `Close. The missing part is ${h.missing}.`;
  if (h.state === "failed") return "That was the right command. It failed for another reason.";
  if (h.state === "typed") return "";
  const v = h.want;
  switch (h.slot) {
    case "pid":
      return h.exit === 0 ? `That stopped pid ${h.got}, not the one wat found. ${opts.port ? "The pid on the port" : "That one"} is ${v}.` : `Nothing stopped. ${opts.port ? "The pid on the port" : "The pid to stop"} is ${v}.`;
    case "pm":
      return `This project uses ${v}, not ${h.got}.`;
    case "verb":
      return `wat's fix runs ${v} there.`;
    case "pkg":
      return `That's another package. This one needs ${v}.`;
    case "file":
      return `That's another file. The one to fix is ${v}.`;
    case "sha":
      return `That's another commit. The one to reverse is ${v}.`;
    case "branch":
      return `Those aren't the same branches. wat's fix deletes ${v}.`;
    default:
      return `wat's fix has ${v} there.`;
  }
}
