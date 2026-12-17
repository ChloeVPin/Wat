/**
 * The field guide: a record of the commands this person has met through wat. One page per tool,
 * one entry per note (notes.ts) a wat button ran, with how often and what it did the last time.
 *
 * Browser-safe: the shape, the parse, and how a successful tool call becomes an entry. Where it is
 * kept is the host's business: `$WAT_HOME/field-guide.json` on the desktop (node/guide.ts, written
 * only by the main process after a change worked), localStorage in the web demo. The model never
 * writes it; a screen reads it through the `field_guide` read tool.
 *
 * Privacy: command shapes (note ids), counts, dates, a folder's name and one result line. No
 * arguments beyond what that line already says.
 */
import { z } from "zod/v4";
import { noteById, noteForCall, notesFor, type Facts, type Note, type PageId } from "./notes.ts";
import { SHELL_NOTES } from "./shell.ts";
import { redact } from "./redact.ts";

export const GuideEntry = z.object({
  /** note id: "git.pull-rebase" */
  id: z.string().min(1).max(80),
  /** times a wat button ran it */
  runs: z.number().int().min(0),
  /** times the person typed it and the shell hook saw it exit 0 (Your turn: practice.ts) */
  typed: z.number().int().min(0).default(0),
  firstAt: z.string(),
  lastAt: z.string(),
  /** first time typed: the stamp's date */
  typedAt: z.string().optional(),
  /** one line: what it did the last time, from the tool's own result */
  lastDid: z.string().max(200).default(""),
  /** the folder's name it ran in */
  lastIn: z.string().max(120).default(""),
});
export type GuideEntry = z.infer<typeof GuideEntry>;

export const Guide = z.object({
  v: z.literal(1),
  /** ISO date of the first entry ("" while empty) */
  since: z.string().default(""),
  entries: z.array(GuideEntry).max(500),
  /** note ids the person said they'd type next time (Your turn) */
  pledges: z.array(z.string()).max(500).default([]),
  /** note id -> times the offer was shown and left alone (stops at 3) */
  passed: z.record(z.string(), z.number()).default({}),
});
export type Guide = z.infer<typeof Guide>;

export const emptyGuide = (): Guide => ({ v: 1, since: "", entries: [], pledges: [], passed: {} });

/** The Query default a screen writes for it. */
export const GUIDE_DEFAULT = '{v: 1, since: "", entries: [], pledges: [], passed: {}}';

export class GuideError extends Error {
  /** "newer": made by a newer wat (left as it is); "corrupt": not a field guide (set aside by the host) */
  constructor(message: string, readonly kind: "newer" | "corrupt") {
    super(message);
  }
}

/** A field guide from its stored text. Throws GuideError when it isn't one. */
export function parseGuide(text: string): Guide {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new GuideError("it isn't valid JSON", "corrupt");
  }
  const v = (raw as { v?: unknown } | null)?.v;
  if (typeof v === "number" && v > 1) throw new GuideError(`it was written by a newer wat (version ${v})`, "newer");
  const parsed = Guide.safeParse(raw);
  if (!parsed.success) throw new GuideError(`it doesn't look like a field guide (${parsed.error.issues[0]?.path.join(".") || "top"}: ${parsed.error.issues[0]?.message ?? "?"})`, "corrupt");
  // One entry per note: a hand-edited file with two of the same keeps the first.
  const seen = new Set<string>();
  return { ...parsed.data, entries: parsed.data.entries.filter((e) => !seen.has(e.id) && seen.add(e.id)) };
}

/* ---- Pages ------------------------------------------------------------------------------------ */

export type GuidePage = { id: PageId; name: string; about: string };

/** The sketchbook's pages, in the cover's order. */
export const GUIDE_PAGES: GuidePage[] = [
  { id: "git", name: "git", about: "Every version of your project, and who has which." },
  { id: "ports", name: "ports & processes", about: "What is running, and where it listens." },
  { id: "node", name: "node & npm", about: "The runtime, and the packages a project asks for." },
  { id: "docker", name: "docker", about: "Boxes that run the same everywhere." },
  { id: "files", name: "files & disk", about: "Where things are, and who may run them." },
  { id: "ffmpeg", name: "ffmpeg", about: "Turns one kind of video into another." },
];
export const GUIDE_PAGE_IDS = GUIDE_PAGES.map((p) => p.id) as [PageId, ...PageId[]];
/** Pages with no command a wat button runs: they appear once something on them is met (typed by hand, later). */
export const MORE_PAGES: GuidePage[] = [
  { id: "python", name: "python", about: "The interpreter, and the packages a project needs." },
  { id: "system", name: "system", about: "The machine itself: its programs and where they live." },
  { id: "shell", name: "shell", about: "The prompt you type into, and how it finds things." },
];
export const pageOf = (id: string): GuidePage | undefined => GUIDE_PAGES.find((p) => p.id === id) ?? MORE_PAGES.find((p) => p.id === id);

/** An entry's note, whichever list it is in: a tool's (wat runs it) or a shell note (copied or typed). */
export function guideNote(id: string): (Facts & { tool?: string; parts?: Note["parts"] }) | undefined {
  const n = noteById(id);
  if (n) return n;
  const sh = SHELL_NOTES.find((x) => x.id === id);
  return sh ? { id: sh.id, page: sh.page, canon: sh.canon, reads: sh.reads, changes: sh.changes, undo: sh.undo, also: sh.also } : undefined;
}

export type Platform = "mac" | "linux" | "other";
/** Notes that only run on one platform: the other's is never counted as a command to meet. */
const ONLY_ON: Record<string, Platform> = { "docker.start-mac": "mac", "docker.start-linux": "linux" };
export const onPlatform = (id: string, platform: Platform) => !ONLY_ON[id] || ONLY_ON[id] === platform || (platform === "other" && ONLY_ON[id] === "linux");

/** The commands a page can hold: the notes of the tools wat runs, on this platform. */
export function pageNotes(page: PageId, platform: Platform): string[] {
  return GUIDE_NOTE_IDS.filter((id) => noteById(id)!.page === page && onPlatform(id, platform));
}
/** Every note a wat button can run, in notes.ts order. */
const GUIDE_NOTE_IDS = [...new Set(["process_kill", "git_pull_rebase", "git_push", "git_undo_commit", "git_revert", "git_untrack", "gitignore_add", "git_delete_branches", "package_add", "docker_start", "docker_remove", "chmod_exec", "trash_paths", "work_save", "agent_key_remove", "autorun_off", "file_put_back", "media_convert"].flatMap((t) => notesFor(t).map((n) => n.id)))];

/* ---- Writing ---------------------------------------------------------------------------------- */

/**
 * The note a successful call of a write tool ran, or null: copies, opened pages and reruns of the
 * person's own command meet nothing (wat didn't run a command of its own).
 */
export function guideNoteFor(tool: string, args: unknown, platform: Platform): string | null {
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (tool === "docker_start") return platform === "mac" ? "docker.start-mac" : "docker.start-linux";
  // (volumes alone: `docker volume rm` has no note)
  if (tool === "docker_remove") return Array.isArray(a.images) && a.images.length ? "docker.image-rm" : null;
  const byCall = noteForCall(tool, args);
  if (byCall) return byCall;
  const notes = notesFor(tool);
  return notes.length === 1 && GUIDE_NOTE_IDS.includes(notes[0]!.id) ? notes[0]!.id : null;
}

/** What it did, as one line fit to keep: the tool's own words, redacted, home as ~, no longer than a line. */
export function didLine(message: string, home?: string): string {
  let line = (message ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (home && home.length > 1) line = line.split(home).join("~");
  line = redact(line).text.replace(/\s+/g, " ").trim();
  return line.length > 140 ? line.slice(0, 139).trimEnd() + "…" : line;
}

/** A folder's name to show, never a path; the home folder is "~". */
export function folderName(dir: string, home?: string): string {
  const d = (dir ?? "").replace(/[\\/]+$/, "");
  if (!d || (home && d === home.replace(/[\\/]+$/, ""))) return d ? "~" : "";
  const base = d.split(/[\\/]/).pop() ?? "";
  return base.slice(0, 80);
}

/** Said when a tool's result has no words of its own. */
const DID: Record<string, string> = {
  "ports.kill": "Stopped a process.",
  "git.pull-rebase": "Brought in origin's commits.",
  "git.push": "Pushed your commits.",
  "git.reset-soft": "Undid the last commit; the changes stayed staged.",
  "git.reset-mixed": "Undid the last commit; the changes stayed in your files.",
  "git.amend": "Rewrote the last commit's message.",
  "git.revert": "Added a commit that reverses one.",
  "git.rm-cached": "Stopped tracking a file; it stayed on disk.",
  "git.ignore": "Added a line to .gitignore.",
  "git.branch-d": "Deleted merged branches.",
  "git.push-delete": "Deleted merged branches on origin.",
  "node.add": "Added a package.",
  "docker.start-mac": "Started Docker.",
  "docker.start-linux": "Started Docker.",
  "docker.image-rm": "Removed unused images.",
  "files.chmod": "Made a script runnable.",
  "files.trash": "Moved folders to the Trash.",
  "git.save-work": "Saved an agent's work to a branch.",
  "files.key-out": "Took a saved key out of a file.",
  "files.autorun-off": "Turned off something a folder runs on its own.",
  "files.put-back": "Put a file an agent changed back as it was.",
  "ffmpeg.gif": "Made a GIF.",
};

export type Met = { id: string; did: string; in: string; at: string };

/** What one successful tool call adds to the guide, or null when it meets nothing. */
export function metBy(tool: string, args: unknown, out: unknown, where: { platform: Platform; home?: string; cwd?: string; at?: string }): Met | null {
  const o = (out && typeof out === "object" ? out : {}) as { ok?: unknown; message?: unknown; method?: unknown };
  if (o.ok === false) return null;
  const id = guideNoteFor(tool, args, where.platform);
  if (!id) return null;
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const dir = typeof a.repo === "string" ? a.repo : typeof a.cwd === "string" ? a.cwd : typeof a.path === "string" ? a.path.replace(/[\\/][^\\/]*$/, "") : where.cwd ?? "";
  const said = typeof o.message === "string" ? didLine(o.message, where.home) : "";
  return { id, did: said || DID[id] || "", in: folderName(dir, where.home), at: where.at ?? new Date().toISOString() };
}

/** The guide with one more run of `met`. */
export function recordMet(g: Guide, met: Met): Guide {
  const at = met.at;
  const i = g.entries.findIndex((e) => e.id === met.id);
  const was = i >= 0 ? g.entries[i]! : null;
  const entry: GuideEntry = was
    ? { ...was, runs: was.runs + 1, lastAt: at, lastDid: met.did || was.lastDid, lastIn: met.in || was.lastIn }
    : { id: met.id, runs: 1, typed: 0, firstAt: at, lastAt: at, lastDid: met.did, lastIn: met.in };
  const entries = i >= 0 ? g.entries.map((e, k) => (k === i ? entry : e)) : [...g.entries, entry];
  return { ...g, since: g.since || at.slice(0, 10), entries };
}

/** How many times, in words: once, twice, 3 times. */
export const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
/** Second, Third, then 4th, 5th, ... */
export const nth = (n: number) => (n === 2 ? "Second" : n === 3 ? "Third" : `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`);

/* ---- Opening it ------------------------------------------------------------------------------- */

/** What `g`, the Home row and the after-fix line ask: drawn by wat from the guide, no model. */
export const GUIDE_ASK = "open my field guide";
export const guideAsk = (page?: string) => (page && pageOf(page) ? `${GUIDE_ASK} at ${page}` : GUIDE_ASK);

/** The screen for one of those asks (openui-lang), or null for any other question. */
export function guideProgram(question: string | null | undefined): string | null {
  const q = (question ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  const m = /^(?:open (?:my |the )?)?field guide(?: at (\w+))?$/.exec(q);
  if (!m) return null;
  const page = m[1] && pageOf(m[1]) ? m[1] : null;
  if (m[1] && !page) return null;
  return [
    "root = Screen([fg])",
    `fg = FieldGuide(g${page ? `, "${page}"` : ""})`,
    `g = Query("field_guide", {}, ${GUIDE_DEFAULT})`,
  ].join("\n");
}
