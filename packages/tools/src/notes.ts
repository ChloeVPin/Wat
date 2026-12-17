/**
 * wat's notes: the hand-written dictionary behind "how?" (the drawn command breakdown under every
 * ActionButton).
 *
 * One entry per command a tool in specs.ts really runs. Keyed by tool (and, where a tool runs
 * different commands, by the command's shape), never by asking a model: the parts, what each says
 * and what would happen without it are written here, by a person, and checked against the tool's
 * implementation (node/*). Opening a fold reads this module and nothing else: no tool call, no
 * model call.
 *
 * Values that differ per run (a pid, a package, a file) are slots: `{pid}`. They are filled from the
 * button's own command, which the guard checks against the same `shape` (guard.ts), so the command
 * a button shows is the command its tool runs. A command that doesn't fit is never explained.
 *
 * In `also`, text in `backticks` is a command or a number, drawn in the mono font.
 *
 * A button that only copies or opens (clipboard_copy, open_url) changes nothing itself: what it
 * shows is drawn from the shell notes instead (shell.ts), one note per command and flag, with the
 * same rule: a word wat has no note on is never guessed.
 */

import { COPIED_ASIDE, BLANK_ASIDE, JOINS, matchShell, splitShell, SUDO_ASIDE, TEXT_NOTES, textNote, type Join } from "./shell.ts";

export type PageId = "git" | "docker" | "node" | "ports" | "files" | "ffmpeg" | "python" | "system" | "shell";

export type Role = "program" | "verb" | "flag" | "value" | "op";

export type Part = {
  /** as drawn: "--rebase", "{pid}" (a slot), "u+x" */
  text: string;
  role: Role;
  /** what this part means */
  says: string;
  /** what would happen without it (or with the other spelling) */
  without?: string;
};

/** What the fold says under the drawing: a tool's note or a shell note alike. */
export type Facts = { id: string; page: PageId; canon: string; reads: string; changes: string; undo: string; also?: string; more?: Part[] };

export type Note = {
  /** stable id: "git.pull-rebase" */
  id: string;
  page: PageId;
  /** the tool that runs it */
  tool: string;
  /** the command with its slots as words: "kill <pid>" */
  canon: string;
  /** every exact spelling the tool can run, when there is more than one (the guard names them all) */
  spellings?: string[];
  /** matches one && segment of a button's command; named groups fill the slots */
  shape: RegExp;
  /** at most four: what the drawing labels. None: the tool runs no shell command. */
  parts: Part[];
  /** the rest, listed under "N more parts" */
  more?: Part[];
  reads: string;
  changes: string;
  /** "Ctrl+Z" reads "⌘Z" on macOS (undoText) */
  undo: string;
  /** one more true thing wat does around it */
  also?: string;
};

export const NOTES: Note[] = [
  /* ── ports & processes ── */
  {
    id: "ports.kill", page: "ports", tool: "process_kill", canon: "kill <pid>",
    shape: /^kill (?<pid>\d+|<pid>)$/,
    parts: [
      { text: "kill", role: "program", says: "asks a process to quit" },
      { text: "{pid}", role: "value", says: "which one: its process id" },
    ],
    reads: "nothing",
    changes: "one process stops; what it hadn't saved is gone",
    undo: "can't be undone; start it again",
    also: "Plain kill is the polite one: the process may tidy up first. wat refuses system processes and other people's.",
  },
  /* ── git ── */
  {
    id: "git.pull-rebase", page: "git", tool: "git_pull_rebase", canon: "git pull --rebase",
    shape: /^git pull --rebase$/,
    parts: [
      { text: "git", role: "program", says: "the version keeper" },
      { text: "pull", role: "verb", says: "fetch origin's new commits" },
      { text: "--rebase", role: "flag", says: "then replay yours on top", without: "git merges instead, or stops to ask" },
    ],
    reads: "the remote, over the network",
    changes: "your branch: your commits get new ids",
    undo: "Ctrl+Z puts the branch back",
    also: "wat saves a backup ref first, and stops if you have uncommitted changes.",
  },
  {
    id: "git.push", page: "git", tool: "git_push", canon: "git push",
    shape: /^git push$/,
    parts: [
      { text: "git", role: "program", says: "the version keeper" },
      { text: "push", role: "verb", says: "send your commits to the remote" },
    ],
    reads: "your branch and its upstream",
    changes: "the remote: your commits leave this machine",
    undo: "a push can't be taken back",
    also: "Never `--force`. wat refuses if a commit adds a secret-looking file.",
  },
  {
    id: "git.reset-soft", page: "git", tool: "git_undo_commit", canon: "git reset --soft HEAD~1",
    shape: /^git reset --soft HEAD~1$/,
    parts: [
      { text: "git reset", role: "verb", says: "move the branch to another commit" },
      { text: "--soft", role: "flag", says: "keep your changes, still staged", without: "they stay, but unstaged" },
      { text: "HEAD~1", role: "value", says: "to the commit before the last" },
    ],
    reads: "the last commit",
    changes: "the branch tip; no file on disk changes",
    undo: "Ctrl+Z brings the commit back",
  },
  {
    id: "git.reset-mixed", page: "git", tool: "git_undo_commit", canon: "git reset HEAD~1",
    shape: /^git reset HEAD~1$/,
    parts: [
      { text: "git reset", role: "verb", says: "move the branch to another commit; with no flag, changes stay but unstaged" },
      { text: "HEAD~1", role: "value", says: "to the commit before the last" },
    ],
    reads: "the last commit",
    changes: "the branch tip and the staging area; no file changes",
    undo: "Ctrl+Z brings the commit back",
  },
  {
    id: "git.amend", page: "git", tool: "git_undo_commit", canon: "git commit --amend -m <message>",
    shape: /^git commit --amend -m (?<message>.+)$/,
    parts: [
      { text: "git commit", role: "verb", says: "record a commit" },
      { text: "--amend", role: "flag", says: "replace the last one instead", without: "a second commit is added" },
      { text: "-m {message}", role: "value", says: "with this message" },
    ],
    reads: "the last commit",
    changes: "the last commit gets a new message and a new id",
    undo: "Ctrl+Z puts the old commit back",
  },
  {
    id: "git.revert", page: "git", tool: "git_revert", canon: "git revert --no-edit <commit>",
    shape: /^git revert --no-edit (?<sha>[0-9a-f]{7,40})$/,
    parts: [
      { text: "git revert", role: "verb", says: "add a commit that reverses one" },
      { text: "--no-edit", role: "flag", says: "keep git's own message", without: "git opens your editor first" },
      { text: "{sha}", role: "value", says: "the commit to reverse" },
    ],
    reads: "that commit's changes",
    changes: "one new commit; history stays as it was",
    undo: "Ctrl+Z removes the new commit",
  },
  {
    id: "git.rm-cached", page: "git", tool: "git_untrack", canon: "git rm --cached <file>",
    shape: /^git rm --cached (?<file>\S+)$/,
    parts: [
      { text: "git rm", role: "verb", says: "take a file out of git" },
      { text: "--cached", role: "flag", says: "only in git: the file stays", without: "the file is deleted from disk too" },
      { text: "{file}", role: "value", says: "this file" },
    ],
    reads: "git's index",
    changes: "git stops tracking the file; the file is untouched",
    undo: "Ctrl+Z tracks it again",
  },
  {
    id: "git.ignore", page: "git", tool: "gitignore_add", canon: "echo <pattern> >> .gitignore",
    shape: /^echo (?<pattern>\S+) >> \.gitignore$/,
    parts: [
      { text: "echo {pattern}", role: "verb", says: "write this one line" },
      { text: ">>", role: "op", says: "onto the end of the file", without: "a single > replaces the whole file" },
      { text: ".gitignore", role: "value", says: "git's list of files to leave alone" },
    ],
    reads: ".gitignore",
    changes: "one line added to .gitignore",
    undo: "Ctrl+Z takes the line out",
    also: "wat skips it if the line is already there.",
  },
  {
    id: "git.branch-d", page: "git", tool: "git_delete_branches", canon: "git branch -d <branch>",
    shape: /^git branch -d (?<branch>\S+(?: \S+)*)$/,
    parts: [
      { text: "git branch", role: "verb", says: "list or change branches" },
      { text: "-d", role: "flag", says: "delete, only if it is merged", without: "-D deletes unmerged work too; wat never does" },
      { text: "{branch}", role: "value", says: "the branch to delete" },
    ],
    reads: "which branches are merged",
    changes: "the branch name goes; its commits stay in the branch it was merged into",
    undo: "Ctrl+Z brings the branch back",
  },
  {
    id: "git.push-delete", page: "git", tool: "git_delete_branches", canon: "git push origin --delete <branch>",
    shape: /^git push origin --delete (?<branch>\S+)$/,
    parts: [
      { text: "git push", role: "verb", says: "send a change to a remote" },
      { text: "origin", role: "value", says: "the remote you cloned from" },
      { text: "--delete {branch}", role: "flag", says: "the change: remove this branch there", without: "it would push the branch instead" },
    ],
    reads: "what origin has merged",
    changes: "the branch is gone from origin, for everyone",
    undo: "can't be undone from here; push it again",
  },
  /* ── node & npm ── */
  {
    id: "node.add", page: "node", tool: "package_add", canon: "pnpm add <package>",
    spellings: ["npm install <package>", "pnpm add <package>", "yarn add <package>", "bun add <package>"],
    // as package_add runs it (fixes.ts, addCommand): the manager, its add verb, -D for a dev one, the names
    shape: /^(?<pm>pnpm|yarn|bun) (?<verb>add(?: -D| --dev)?) (?<pkg>[^\s-]\S*(?: [^\s-]\S*)*)$|^(?<pm2>npm) (?<verb2>install(?: --save-dev)?) (?<pkg2>[^\s-]\S*(?: [^\s-]\S*)*)$/,
    parts: [
      { text: "{pm}", role: "program", says: "this project's package manager", without: "another one would write a second lockfile" },
      { text: "{verb}", role: "verb", says: "download it and list it in package.json" },
      { text: "{pkg}", role: "value", says: "the package the error named" },
    ],
    reads: "the npm registry, over the network",
    changes: "package.json, the lockfile and node_modules",
    undo: "Ctrl+Z removes the package again",
    also: "wat picks the manager from the lockfile, never from a guess.",
  },
  /* ── docker ── */
  {
    id: "docker.start-mac", page: "docker", tool: "docker_start", canon: "open -a Docker",
    shape: /^open -a Docker$/,
    parts: [
      { text: "open", role: "program", says: "macOS: open something" },
      { text: "-a", role: "flag", says: "an app, by name", without: "open looks for a file called Docker" },
      { text: "Docker", role: "value", says: "Docker Desktop, which runs the daemon" },
    ],
    reads: "nothing",
    changes: "Docker Desktop starts; no project file changes",
    undo: "quit Docker Desktop to stop it",
    also: "No sudo. wat then waits up to 60 s for the daemon to answer.",
  },
  {
    id: "docker.start-linux", page: "docker", tool: "docker_start", canon: "systemctl --user start docker-desktop",
    shape: /^systemctl --user start (?<unit>docker(?:-desktop)?(?:\.service)?)$/,
    parts: [
      { text: "systemctl", role: "program", says: "talks to the service manager" },
      { text: "--user", role: "flag", says: "your own services", without: "system services, which need sudo" },
      { text: "start {unit}", role: "verb", says: "start this service now" },
    ],
    reads: "nothing",
    changes: "the Docker service starts; no project file changes",
    undo: "systemctl --user stop docker-desktop",
    also: "No sudo. wat then waits up to 60 s for the daemon to answer.",
  },
  {
    id: "docker.image-rm", page: "docker", tool: "docker_remove", canon: "docker image rm <image>",
    shape: /^docker image rm (?<image>\S+)$/,
    parts: [
      { text: "docker image", role: "verb", says: "work with built images" },
      { text: "rm", role: "verb", says: "remove one" },
      { text: "{image}", role: "value", says: "which image, by id" },
    ],
    reads: "the image list",
    changes: "the image is deleted; it can be pulled or built again",
    undo: "can't be undone; pull or build it again",
    also: "docker refuses if a container still uses the image.",
  },
  /* ── files & disk ── */
  {
    id: "files.chmod", page: "files", tool: "chmod_exec", canon: "chmod u+x <file>",
    shape: /^chmod u\+x (?<file>\S+)$/,
    parts: [
      { text: "chmod", role: "program", says: "change who may do what to a file" },
      { text: "u+x", role: "flag", says: "you (u) may (+) run it (x)", without: "+x alone lets everyone run it" },
      { text: "{file}", role: "value", says: "this one file" },
    ],
    reads: "the file's current mode",
    changes: "one permission bit on one file",
    undo: "Ctrl+Z puts the old mode back",
    also: "Regular files inside your code folders only; never `777`.",
  },
  {
    // No shell command: wat asks the OS to move folders to the Trash, never rm.
    id: "files.trash", page: "files", tool: "trash_paths", canon: "move to the Trash",
    shape: /^$/,
    parts: [],
    reads: "the folders you ticked",
    changes: "they move to the Trash; nothing is deleted",
    undo: "Ctrl+Z puts them back",
  },
  {
    // No shell command: git writes the copy from an index of its own, so the agent's files, index and branch stay as they are.
    id: "git.save-work", page: "git", tool: "work_save", canon: "copy the work to a new branch",
    shape: /^$/,
    parts: [],
    reads: "the files the agent changed and hasn't committed",
    changes: "one new branch, wat/saved/…, with a copy of them; the agent's folder isn't touched",
    undo: "delete the branch: git branch -D and its name",
    also: "The agent keeps working. Its branch, its index and its files are exactly as they were.",
  },
  {
    // No shell command: wat edits the one entry in the agent's settings file, after keeping a copy.
    id: "files.key-out", page: "files", tool: "agent_key_remove", canon: "take the key out of the file",
    shape: /^$/,
    parts: [],
    reads: "the agent's settings file",
    changes: "the one saved approval with the key in it comes out; a copy of the file goes to ~/.wat/backups",
    undo: "Ctrl+Z puts the file back, if nothing has changed it since",
    also: "The key still works until you replace it. Taking it out stops it from spreading.",
  },
  {
    // No shell command: wat takes the one entry out of the file (or moves the file aside), after keeping a copy.
    id: "files.autorun-off", page: "files", tool: "autorun_off", canon: "turn off what the folder runs on its own",
    shape: /^$/,
    parts: [],
    reads: "the folder's own file that sets it up",
    changes: "that one entry comes out of the file, every other byte as it was (a Cursor rule, a git hook or .envrc moves whole into ~/.wat/backups); a copy goes to ~/.wat/backups first",
    undo: "Ctrl+Z puts it back, if nothing has changed the file since",
    also: "git sees the change like any other: git diff shows it, and a commit would keep it.",
  },
  {
    // No shell command: wat writes the file's text as it was, moves a new file aside, or makes a deleted one again, after keeping a copy.
    id: "files.put-back", page: "files", tool: "file_put_back", canon: "put one changed file back as it was",
    shape: /^$/,
    parts: [],
    reads: "the file as it was when the agent started (or where the branch left main), and as it is now",
    changes: "that one file: its old text written back, a file that is new moved into ~/.wat/backups, or a deleted file made again; a copy of it now goes to ~/.wat/backups first",
    undo: "Ctrl+Z brings the changed file back, if nothing has changed it since",
    also: "git sees the change like any other: git diff shows it, and a commit would keep it.",
  },
  /* ── ffmpeg ── */
  {
    id: "ffmpeg.gif", page: "ffmpeg", tool: "media_convert", canon: "ffmpeg -i <clip> … <clip>.gif",
    // as media_convert runs it (media.ts): the fps and scale filter is in the command, whatever else is
    shape: /^(?=.*?(?<filter>fps=\d+,scale=[^,\s\]]+))ffmpeg\b.* -i (?<input>\S+) .*?(?<output>\S+\.gif)$/,
    parts: [
      { text: "ffmpeg", role: "program", says: "the video converter" },
      { text: "-i {input}", role: "flag", says: "read this clip" },
      { text: "{filter}", role: "value", says: "fewer frames, smaller picture", without: "full size: a far bigger file" },
      { text: "{output}", role: "value", says: "write a new file" },
    ],
    more: [
      { text: "-n", role: "flag", says: "never overwrite a file that exists" },
      { text: "-ss / -t", role: "flag", says: "start at, and for how long (when you trim)" },
      { text: "palettegen", role: "value", says: "pick the 256 colours a GIF may use" },
      { text: "paletteuse", role: "value", says: "redraw each frame in those colours" },
      { text: "-loop 0", role: "flag", says: "loop for ever" },
    ],
    reads: "the clip",
    changes: "one new file beside it; the clip is untouched",
    undo: "delete the new file",
  },
];

/** A command the person ran themselves, typed back unchanged (command_rerun): never taken apart. */
export const YOURS = "your command, typed back as you ran it";
/** VAR=value in front of a rerun (command_rerun's env). */
export const SETTING = "a setting, for this one run only";
export const SETTING_PORT = "the app picks its usual port";
export const UNKNOWN = "wat has no notes on this one, so it won't guess.";

/** The tools a button's change steps run that are not explained: they change nothing on disk. */
const QUIET = new Set(["clipboard_copy", "open_url"]);

/** `missing`: the one word in it wat has no note on (a flag), and `of` the command it belongs to. */
export type DrawnPart = Part & { unknown?: boolean; missing?: string; of?: string };
/** `join`: how it follows the segment before it (&&, ||, ;, |). */
export type Drawn = { parts: DrawnPart[]; note?: Facts; yours?: boolean; join?: Join };
export type Explained = {
  segments: Drawn[];
  /** the first segment wat has notes on: its facts are the ones shown */
  note: Facts | null;
  /** notes: some of it is explained (a note, or the person's own command); none: nothing is */
  source: "notes" | "none";
  /** true things about the button as a whole: it only copies, a sudo in it, a blank to fill in */
  asides?: string[];
  /** the program of the first part wat has no notes on: where "--help" is asked */
  ask?: string;
};
export { JOINS, type Join };

const fill = (text: string, groups: Record<string, string | undefined>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => groups[k] ?? groups[`${k}2`] ?? `<${k}>`);

/** The notes a tool has; [] for a tool wat has none on. */
export const notesFor = (tool: string): Note[] => NOTES.filter((n) => n.tool === tool);

/** The note whose shape fits one && segment run by `tool`, with its slots. */
export function matchNote(tool: string, segment: string): { note: Note; groups: Record<string, string | undefined> } | null {
  for (const n of notesFor(tool)) {
    const m = n.shape.exec(segment);
    if (m) return { note: n, groups: { ...(m.groups ?? {}) } };
  }
  return null;
}

/**
 * The note a call must be shown as, where its arguments decide which command the tool runs
 * (git_undo_commit's mode, git_delete_branches' remote); null when any of the tool's notes will do.
 */
export function noteForCall(tool: string, args: unknown): string | null {
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (tool === "git_undo_commit") return a.mode === "soft" ? "git.reset-soft" : a.mode === "mixed" ? "git.reset-mixed" : a.mode === "amend-message" ? "git.amend" : null;
  if (tool === "git_delete_branches") return a.remote === true ? "git.push-delete" : a.remote === false || a.remote === undefined ? "git.branch-d" : null;
  return null;
}

/** A command split into its && segments. */
export const segmentsOf = (command: string): string[] => command.split(/\s*&&\s*/).map((s) => s.trim()).filter(Boolean);

/**
 * Which segments of a command each change step owns, in order: segment i belongs to tool i. A rerun
 * at the end owns everything after the steps before it (the person's own command may hold && of
 * its own: "cd api && npm run dev"). null when they can't be paired.
 */
export function pairSegments(segs: string[], tools: string[]): Array<{ tool: string; text: string }> | null {
  if (!tools.length) return null;
  if (segs.length === tools.length) return segs.map((text, i) => ({ tool: tools[i]!, text }));
  if (tools.at(-1) === "command_rerun" && segs.length > tools.length) {
    const head = tools.length - 1;
    return [...segs.slice(0, head).map((text, i) => ({ tool: tools[i]!, text })), { tool: "command_rerun", text: segs.slice(head).join(" && ") }];
  }
  return null;
}

/** The tools a button's steps run that "how?" explains: its changes, without copy and open. */
export const explainedTools = (tools: string[]): string[] => tools.filter((t) => !QUIET.has(t));

/**
 * A button's command, taken apart. `tools`: the tools its action's change steps run, in order (from
 * the program, never guessed). A command_rerun segment is the person's own; any other segment is
 * drawn from the note whose shape it fits, or left whole and unexplained.
 */
export function explain(command: string, tools: string[]): Explained {
  const changes = explainedTools(tools);
  // A button that only copies or opens: what it shows is drawn from the shell notes.
  if (tools.length && !changes.length) return explainQuiet(command, tools);
  // A tool with no shell command at all (trash_paths): its facts, no drawing.
  const silent = changes.length === 1 ? notesFor(changes[0]!).find((n) => !n.parts.length) : undefined;
  if (silent) return { segments: [], note: silent, source: "notes" };
  const segs = segmentsOf(command);
  const paired = pairSegments(segs, changes) ?? segs.map((text) => ({ tool: "", text }));
  let first: Note | null = null;
  const segments: Drawn[] = paired.map(({ tool, text }) => {
    if (tool === "command_rerun") {
      const env = /^((?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+)(.+)$/.exec(text);
      if (!env) return { yours: true, parts: [{ text, role: "program", says: YOURS }] };
      const sets = env[1]!.trim();
      const port = sets.split(/\s+/).length === 1 && /^PORT=/.test(sets);
      return { yours: true, parts: [{ text: sets, role: "value", says: SETTING, ...(port ? { without: SETTING_PORT } : {}) }, { text: env[2]!, role: "program", says: YOURS }] };
    }
    const hit = matchNote(tool, text);
    if (!hit || !hit.note.parts.length) return { parts: [{ text, role: "program", says: "", unknown: true }] };
    first ??= hit.note;
    const g = hit.groups;
    if (g.pm2) g.pm = g.pm2;
    if (g.verb2) g.verb = g.verb2;
    return { note: hit.note, parts: hit.note.parts.map((p) => ({ ...p, text: fill(p.text, g) })) };
  });
  // Nothing in it wat knows: the command whole, once, and no guess.
  if (segments.every((s) => s.parts.every((p) => p.unknown))) return { segments: [{ parts: [{ text: segs.join(" && "), role: "program", says: "", unknown: true }] }], note: null, source: "none" };
  return { segments, note: first, source: "notes" };
}

/** The program a command runs, after any sudo and VAR=value in front: what `--help` is asked of. */
export const programOf = (command: string): string => command.replace(/^(?:sudo\s+)?(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*/, "").split(/\s+/)[0] ?? "";

const whole = (text: string): Drawn => ({ parts: [{ text, role: "program", says: "", unknown: true }] });

/**
 * A copy or open button's command, taken apart from the shell notes (shell.ts). Each segment is
 * explained only when every word in it is in a note; one that isn't is drawn whole and says so,
 * naming the flag when that is all that's missing.
 */
function explainQuiet(command: string, tools: string[]): Explained {
  const text = command.trim();
  if (tools.every((t) => t === "open_url")) {
    const m = /^open (https?:\/\/\S+)$/.exec(text);
    if (!m) return { segments: [whole(text)], note: null, source: "none", ask: programOf(text) };
    const o = TEXT_NOTES.open;
    return {
      segments: [{ note: o, parts: [{ text: "open", role: "program", says: "wat hands it to your browser" }, { text: m[1]!, role: "value", says: "this address" }] }],
      note: o, source: "notes",
    };
  }
  const t = textNote(text);
  if (t) return { segments: [{ note: t.note, parts: [t.part] }], note: t.note, source: "notes" };
  const asides = [COPIED_ASIDE];
  const split = splitShell(text);
  if (!split) return { segments: [whole(text)], note: null, source: "none", asides, ask: programOf(text) };
  let first: Facts | null = null;
  let ask: string | undefined;
  const blanks = new Set<string>();
  let sudo = false;
  const segments: Drawn[] = split.map(({ text: seg, join }) => {
    const j = join ? { join } : {};
    const hit = matchShell(seg);
    if (hit && "note" in hit) {
      first ??= hit.note;
      hit.blanks.forEach((b) => blanks.add(b));
      if (hit.parts[0]?.text === "sudo") sudo = true;
      asides.push(...hit.none);
      return { note: hit.note, parts: hit.parts, ...j };
    }
    ask ??= programOf(seg);
    if (hit && hit.miss) return { parts: [{ text: seg, role: "program", says: "", unknown: true, missing: hit.miss, of: hit.of }], ...j };
    return { ...whole(seg), ...j };
  });
  if (sudo) asides.push(SUDO_ASIDE);
  blanks.forEach((b) => asides.push(BLANK_ASIDE(b)));
  if (segments.every((s) => s.parts.every((p) => p.unknown)))
    return { segments: segments.length === 1 ? [{ parts: segments[0]!.parts }] : [whole(text)], note: null, source: "none", asides, ask };
  return { segments, note: first, source: "notes", asides, ...(ask ? { ask } : {}) };
}

/** A note's undo line as this machine says it: "Ctrl+Z" is "⌘Z" on macOS. */
export const undoText = (note: Facts, mac: boolean): string => (mac ? note.undo.replace("Ctrl+Z", "⌘Z") : note.undo);

export const noteById = (id: string): Note | undefined => NOTES.find((n) => n.id === id);
