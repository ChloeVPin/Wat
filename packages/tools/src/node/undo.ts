/**
 * The action log (`$WAT_HOME/actions.jsonl`) and undo.
 *
 * Every successful mutation is appended as `{id, at, tool, args, inverse, run}`. Undo is two
 * steps, as the panel's Ctrl+Z is two presses:
 *
 *   planUndo()   what undo would do now, named exactly ("Put 3 folders back from the Trash?"), or
 *                how to do it by hand where wat can't (a stopped process, a push). Changes nothing.
 *   runUndo(id)  does what that plan said, only if it is still the plan (checked again, and every
 *                inverse checks the world once more right before it acts).
 *   passUndo(id) a change wat can't undo, set aside, so the next plan is the change before it.
 *
 * The changes one button made together (its `run`: the .env fix is undo commit + untrack + ignore)
 * are undone together, newest first. What each kind of change takes to put back, and when it
 * refuses (always saying what to do by hand instead):
 *  - trash_paths: each folder back from exactly where wat put it in the Trash, unless something is
 *    in its place again or it has left the Trash.
 *  - git_undo_commit / git_discard_last / git_pull_rebase: the branch back to the refs/wat/backup
 *    ref, only while HEAD and the index are exactly where wat left them (and, for a discard or a
 *    pull, the tracked files are clean). Otherwise: the steps, naming the backup ref.
 *  - git_revert: the revert commit dropped (git_discard_last, with its own backup), same HEAD rule.
 *  - gitignore_add: the line it added taken out, only while .gitignore is exactly as wat left it.
 *  - git_untrack: the index entry back, only while the path is still untracked.
 *  - git_delete_branches: each branch back at its recorded sha, unless one of that name exists again.
 *  - package_add: `<manager> remove` of exactly the names it added, while they are still declared.
 *  - chmod_exec: the old mode back, only while the file still has the mode wat gave it.
 *  - process_kill: can't be undone. Where the shell history has the command that started it, in the
 *    terminal it ran in, wat offers to type it there again.
 *  - git_push, branches deleted on origin, docker_remove, media_convert: how to by hand.
 *  - command_rerun, docker_start, clipboard_copy, open_url: passed over (nothing to put back).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { redactDeep } from "../redact.ts";
import { assertRepo, watHome } from "./allowlist.ts";
import { restoreText } from "./agents.ts";
import { putAsideBack } from "./autoruns.ts";
import { putBack, putBackProblem, trashHowTo, type TrashItem } from "./disk.ts";
import { octal, packageRemove, restoreMode, tilde } from "./fixes.ts";
import { currentBranch, git, headSha, indexTree, isClean, retrack, unignoreLine, upstreamOf, type Back } from "./git.ts";
import { readHistory, startedToIso, type HistoryEntry } from "./history.ts";
import type { Inverse } from "./inverse.ts";
import { commandRerun } from "./misc.ts";
import { projectName } from "./ports.ts";
import { tmuxPaneFor } from "./terminal.ts";
import { run as exec } from "./exec.ts";

export type { Inverse } from "./inverse.ts";
export type Action = {
  id: string;
  at: string;
  tool: string;
  args: Record<string, unknown>;
  inverse: Inverse | null;
  /** the button run it belonged to: changes made by one press are undone together */
  run?: string;
  /** set by listActions() when a later undo record points at this action */
  undone?: boolean;
};

/** One step of doing it by hand: a sentence, and the exact command when there is one. */
export type UndoStep = { text: string; cmd?: string };

/** What undo would do now. JSON: it crosses to the panel as it is. */
export type UndoPlan = {
  /** the newest action it is about; what runUndo/passUndo are given back ("" when there is nothing) */
  id: string;
  /** run: wat can put it back (a confirm, then it runs); how: it can't, `steps` say how by hand; none: nothing to undo */
  can: "run" | "how" | "none";
  /** the question (run) or the heading (how, none) */
  title: string;
  /** exactly what it names: paths, commits, branches, packages */
  items: string[];
  /** one plain line under them */
  note?: string;
  /** the button's words (run) */
  button?: string;
  /** by hand (how; or, in a run plan, for what it can't do) */
  steps?: UndoStep[];
  /** in a run plan: what can't come back, each with why */
  blocked?: string[];
  /** when the change was made (ISO) */
  at?: string;
  /** what was done, in a few words: "Moved 3 folders to the Trash" */
  did?: string;
};

/** What undo did. */
export type UndoDone = { ok: boolean; title: string; items: string[]; note?: string; steps?: UndoStep[]; message: string };

const BACKUP_REF_RE = /^refs\/wat\/backup\/\d+(?:-\d+)?$/;
const SHA_RE = /^[0-9a-f]{7,64}$/;

const logFile = (home?: string) => path.join(watHome(home), "actions.jsonl");
const newId = () => `a_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// ───────────────────────── the log ─────────────────────────

/** Which button run the tool calls inside `fn` belong to (the panel passes it with each call). */
const runs = new AsyncLocalStorage<string>();
export function inRun<T>(run: string | undefined, fn: () => Promise<T>): Promise<T> {
  return run && /^[\w:.-]{1,80}$/.test(run) ? runs.run(run, fn) : fn();
}

async function append(record: Action, home?: string): Promise<void> {
  const file = logFile(home);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(record) + "\n", { mode: 0o600 });
}

/** Append one mutation to the action log. Arguments are redacted before they are written. */
export async function logAction(tool: string, args: unknown, inverse: Inverse | null, home?: string): Promise<Action> {
  let safeArgs = redactDeep((args ?? {}) as Record<string, unknown>);
  if (tool === "clipboard_copy") safeArgs = { chars: String((args as { text?: string })?.text ?? "").length };
  const run = runs.getStore();
  const record: Action = { id: newId(), at: new Date().toISOString(), tool, args: safeArgs, inverse, ...(run ? { run } : {}) };
  await append(record, home);
  return record;
}

/** Logged mutations, oldest first, each flagged `undone` when it has been reversed (or set aside). */
export async function listActions(home?: string): Promise<Action[]> {
  let text = "";
  try { text = await fs.readFile(logFile(home), "utf8"); } catch { return []; }
  const actions: Action[] = [];
  const undone = new Set<string>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line) as Action;
      if (!o || typeof o.id !== "string" || typeof o.tool !== "string") continue;
      if (o.tool === "undo") { const t = (o.args as { target?: unknown })?.target; if (typeof t === "string") undone.add(t); continue; }
      actions.push({ id: o.id, at: String(o.at ?? ""), tool: o.tool, args: o.args ?? {}, inverse: o.inverse ?? null, ...(typeof o.run === "string" ? { run: o.run } : {}) });
    } catch { /* skip malformed line */ }
  }
  for (const a of actions) a.undone = undone.has(a.id);
  return actions;
}

const passedOver = (a: Action) => !!a.inverse && "kind" in a.inverse && a.inverse.kind === "guidance" && !!a.inverse.skip;

/** The changes the next undo is about: the newest one not undone, and the others its button made with it, newest first. */
async function nextGroup(home?: string): Promise<Action[]> {
  const actions = (await listActions(home)).filter((a) => !a.undone && !passedOver(a));
  const last = actions[actions.length - 1];
  if (!last) return [];
  const group = [last];
  for (let i = actions.length - 2; i >= 0 && last.run; i--) {
    if (actions[i]!.run !== last.run) break;
    group.push(actions[i]!);
  }
  return group;
}

async function markUndone(a: Action, home?: string, by?: "hand"): Promise<void> {
  await append({ id: newId(), at: new Date().toISOString(), tool: "undo", args: { target: a.id, of: a.tool, ...(by ? { by } : {}) }, inverse: null }, home);
}

// ───────────────────────── each kind of change ─────────────────────────

type Applied = { ok: boolean; title: string; items: string[]; note?: string; message: string; steps?: UndoStep[]; partial?: boolean };
/** A change, looked at now: what putting it back would do, or how to do it by hand. */
type Check =
  | { ok: true; line: string; title: string; items: string[]; note?: string; button: string; blocked?: string[]; steps?: UndoStep[]; apply: () => Promise<Applied> }
  | { ok: false; line: string; title: string; items: string[]; steps: UndoStep[] };

const how = (line: string, title: string, steps: UndoStep[], items: string[] = []): Check => ({ ok: false, line, title, items, steps });
const sh = (s: string) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/** The words a change is known by, for "Undo those 2 changes" and for a how-to heading. */
function did(a: Action): string {
  const args = a.args as Record<string, unknown>;
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  switch (a.tool) {
    case "trash_paths": { const n = Array.isArray(args.paths) ? args.paths.length : 0; return `Moved ${plural(n, "folder")} to the Trash`; }
    case "git_undo_commit": return s("mode") === "amend-message" ? "Rewrote the last commit's message" : "Undid the last commit";
    case "git_discard_last": return "Threw away the last commit";
    case "git_revert": return "Reverted a commit";
    case "gitignore_add": return `Added ${s("pattern")} to .gitignore`;
    case "git_untrack": return `Stopped tracking ${s("path")}`;
    case "git_delete_branches": { const n = Array.isArray(args.branches) ? args.branches.length : 0; return args.remote ? `Deleted ${plural(n, "branch", "branches")} on origin` : `Deleted ${plural(n, "branch", "branches")}`; }
    case "git_pull_rebase": return "Pulled and replayed your commits";
    case "git_push": return "Pushed";
    case "package_add": return `Added ${list((Array.isArray(args.names) ? args.names : []).map(String))}`;
    case "chmod_exec": return `Made ${path.basename(s("path"))} runnable`;
    case "process_kill": {
      const inv = a.inverse;
      return inv && "kind" in inv && inv.kind === "process" && inv.name ? `Stopped ${inv.name} (pid ${inv.pid})` : `Stopped pid ${String(args.pid ?? "")}`;
    }
    case "docker_remove": return "Removed Docker images or volumes";
    case "media_convert": return "Converted a clip";
    case "trash_put_back": { const n = path.basename(s("originalPath")); return n ? `Put ${n} back` : "Put a Trash item back"; }
    case "work_save": return "Saved an agent's work to a branch";
    case "agent_key_remove": return `Took a saved key out of ${path.basename(s("file"))}`;
    case "autorun_off": {
      const inv = a.inverse;
      const file = inv && "kind" in inv && (inv.kind === "file-text" || inv.kind === "file-aside") && typeof inv.path === "string" ? path.basename(inv.path) : "";
      if (inv && "kind" in inv && inv.kind === "file-aside") return `Moved ${file || "a file"} aside`;
      const took = inv && "kind" in inv && inv.kind === "file-text" && typeof inv.took === "string" && inv.took ? inv.took : "";
      return took && file ? `Took ${took} out of ${file}` : `Turned off something ${file ? `in ${file}` : "a folder runs"}`;
    }
    default: return a.tool;
  }
}

/** What one press did, oldest first: "Undid the last commit, then stopped tracking .env and added .env to .gitignore". */
function didAll(group: Action[]): string {
  const [first, ...rest] = [...group].reverse().map(did);
  return rest.length ? `${first}, then ${list(rest.map((d) => d.charAt(0).toLowerCase() + d.slice(1)))}` : (first ?? "");
}

async function checkTrash(inv: Extract<Inverse, { kind: "trash" }>, home: string): Promise<Check> {
  const items = Array.isArray(inv.items) ? inv.items.filter((i): i is TrashItem => !!i && typeof i === "object") : [];
  const checked = await Promise.all(items.map(async (i) => ({ i, problem: await putBackProblem(i, home) })));
  const ready = checked.filter((c) => !c.problem).map((c) => c.i);
  const blocked = checked.filter((c) => c.problem).map((c) => `${tilde(String(c.i.from), home)}: ${c.problem}`);
  const many = items.length !== 1;
  const what = (n: number) => (n === 1 ? (ready[0] ? path.basename(ready[0].from) : "it") : `${n} folders`);
  if (!ready.length) {
    const inTrash = checked.some((c) => c.problem !== "it's no longer in the Trash");
    return how(
      `Put ${plural(items.length, "folder")} back from the Trash`,
      inTrash ? `How to get ${many ? "them" : "it"} back` : `${many ? "They're" : "It's"} gone from the Trash`,
      inTrash ? [{ text: trashHowTo(many) }] : [{ text: "The Trash has been emptied since, so there is nothing to put back. A folder like node_modules or .next comes back by running the project's install or build." }],
      blocked,
    );
  }
  return {
    ok: true,
    line: `Put ${plural(ready.length, "folder")} back from the Trash`,
    title: `Put ${what(ready.length)} back from the Trash?`,
    items: ready.map((i) => tilde(i.from, home)),
    note: ready.length === 1 ? "It goes back where it was." : "Each goes back where it was.",
    button: ready.length === 1 ? "Put it back" : "Put them back",
    blocked: blocked.length ? blocked : undefined,
    steps: blocked.length ? [{ text: trashHowTo(blocked.length > 1) }] : undefined,
    apply: async () => {
      const back: string[] = [];
      const left: string[] = [...blocked];
      for (const i of ready) {
        const problem = await putBack(i, home);
        if (problem) left.push(`${tilde(i.from, home)}: ${problem}`);
        else back.push(tilde(i.from, home));
      }
      if (!back.length) return { ok: false, title: "Nothing came back", items: left, message: `Nothing came back: ${left[0]?.split(": ").slice(1).join(": ") ?? "it couldn't be moved"}.`, steps: [{ text: trashHowTo(left.length > 1) }] };
      const all = !left.length;
      return {
        ok: true,
        partial: !all,
        title: back.length === 1 ? `${path.basename(back[0]!)} is back` : `${back.length} folders are back`,
        items: back,
        note: all ? (back.length === 1 ? "Where it was before." : "Each where it was before.") : `${plural(left.length, "folder")} couldn't: ${left.join("; ")}.`,
        steps: all ? undefined : [{ text: trashHowTo(left.length > 1) }],
        message: `Put back ${plural(back.length, "folder")}${all ? "" : `; ${left.length} couldn't come back`}.`,
      };
    },
  };
}

async function commitLine(repo: string, rev: string): Promise<{ short: string; subject: string }> {
  const r = await git(repo, ["log", "-1", "--format=%h%x1f%s", rev, "--"], { readonly: true });
  const [short, subject] = r.ok ? r.stdout.trim().split("\x1f") : ["", ""];
  return { short: short ?? "", subject: subject ?? "" };
}

async function checkGitRef(a: Action, inv: Extract<Inverse, { kind: "git-ref" }>, home: string, newer: Action[] = []): Promise<Check> {
  const amend = a.tool === "git_undo_commit" && (a.args as { mode?: unknown }).mode === "amend-message";
  const line0 = did(a);
  if (!BACKUP_REF_RE.test(inv.ref)) return how(line0, "This one can't be undone", [{ text: "wat's record of its backup isn't one of wat's refs, so wat left it." }]);
  const repo = await assertRepo(inv.repo, home);
  const resolved = await git(repo, ["rev-parse", "--verify", "-q", `${inv.ref}^{commit}`], { readonly: true });
  const target = resolved.stdout.trim();
  if (!resolved.ok || !SHA_RE.test(target)) return how(line0, "This one can't be undone", [{ text: `Its backup ${inv.ref} is gone, so there is nothing left to put back.` }]);
  const { short, subject } = await commitLine(repo, target);
  const [branch, head] = await Promise.all([currentBranch(repo), headSha(repo)]);
  const on = branch || "HEAD";
  const name = path.basename(repo);
  const quoted = `"${subject}"`;
  const kept = `${quoted} is kept at ${inv.ref}.`;

  if (inv.expectHead !== undefined && head !== inv.expectHead) {
    const steps: UndoStep[] = [{ text: `${on} has moved since (you've committed, pulled or switched branch), so wat left it. ${kept}` }];
    if (amend) steps.push({ text: "To give the last commit its old message back:", cmd: `git commit --amend --only -C ${short}` });
    else if (inv.mode === "keep") steps.push({ text: "To go back to before the pull, dropping anything committed since:", cmd: `git reset --keep ${inv.ref}` });
    else steps.push({ text: `To put ${quoted} back on top of what you have now:`, cmd: `git cherry-pick ${short}` });
    return how(line0, `How to undo it by hand`, steps, [`${short} ${subject}`]);
  }
  const needsClean = inv.mode === "ff" || inv.mode === "keep";
  if (needsClean && !(await isClean(repo))) {
    return how(line0, `How to undo it by hand`, [
      { text: `You have changes in ${name} that aren't committed, so wat left it. Commit or stash them, then press undo again. ${kept}` },
      { text: "Or by hand:", cmd: inv.mode === "ff" ? `git merge --ff-only ${inv.ref}` : `git reset --keep ${inv.ref}` },
    ], [`${short} ${subject}`]);
  }
  // A newer change of the same press that puts an index entry back (git_untrack's undo) runs first,
  // so the index is only where wat left it after that: it is checked then, right before this runs.
  const indexComesBack = newer.some((n) => !!n.inverse && "kind" in n.inverse && n.inverse.kind === "git-index" && n.inverse.repo === inv.repo);
  if (inv.expectIndex !== undefined && !indexComesBack && (await indexTree(repo)) !== inv.expectIndex) {
    return how(line0, `How to undo it by hand`, [
      { text: `What's staged in ${name} has changed since, so wat left it. ${kept}` },
      { text: `To bring the commit back and keep what you staged:`, cmd: `git reset --soft ${inv.ref}` },
    ], [`${short} ${subject}`]);
  }

  // Each runs only after the same checks once more (the world can change between the screen and the press).
  const recheck = async (): Promise<string | null> => {
    if (inv.expectHead !== undefined && (await headSha(repo)) !== inv.expectHead) return `${on} moved in the meantime, so wat left it. ${kept}`;
    if (inv.expectIndex !== undefined && (await indexTree(repo)) !== inv.expectIndex) return `What's staged changed in the meantime, so wat left it. ${kept}`;
    if (needsClean && !(await isClean(repo))) return `Files changed in the meantime, so wat left it. ${kept}`;
    return null;
  };
  const refused = (message: string): Applied => ({ ok: false, title: "Nothing changed", items: [], message });
  const gitFailed = (r: { stderr: string }) => refused(`git refused: ${r.stderr.trim().split("\n")[0] || "unknown error"}. ${kept}`);

  if (inv.mode === "keep") {
    const upstream = await upstreamOf(repo);
    const count = async (range: string) => Number((await git(repo, ["rev-list", "--count", range], { readonly: true })).stdout.trim()) || 0;
    // what the pull brought in: on the branch now, not before it, and not your own replayed commits
    const pulled = upstream ? (await count(`${target}..HEAD`)) - (await count(`${upstream}..HEAD`)) : 0;
    return {
      ok: true,
      line: "Go back to before the pull",
      title: "Go back to before the pull?",
      items: [`${on} back to ${short} ${subject}`, ...(pulled > 0 ? [`the ${plural(pulled, "commit")} it pulled leave ${on} (they stay on ${upstream})`] : [])],
      note: "Your files go back with it.",
      button: "Go back",
      apply: async () => {
        const why = await recheck();
        if (why) return refused(why);
        const r = await git(repo, ["reset", "-q", "--keep", inv.ref]);
        if (!r.ok) return gitFailed(r);
        return { ok: true, title: "Back to before the pull", items: [`${on} is at ${short} again`], message: `Back to ${short}, as before the pull.` };
      },
    };
  }
  if (inv.mode === "ff") {
    return {
      ok: true,
      line: `Bring back ${quoted}`,
      title: "Bring back the commit you threw away?",
      items: [`${short} ${subject}`],
      note: `Its changes come back into your files, on ${on}.`,
      button: "Bring it back",
      apply: async () => {
        const why = await recheck();
        if (why) return refused(why);
        const r = await git(repo, ["merge", "--ff-only", "-q", inv.ref]);
        if (!r.ok) return gitFailed(r);
        return { ok: true, title: `${quoted} is back`, items: [`${on} is at ${short} again`], note: "Its changes are in your files.", message: `Restored commit ${short}.` };
      },
    };
  }
  const now = amend ? await commitLine(repo, "HEAD") : null;
  return {
    ok: true,
    line: amend ? `Put back the message ${quoted}` : `Bring back ${quoted}`,
    title: amend ? "Put the old message back?" : `Bring back ${quoted}?`,
    items: amend ? [`was: ${subject}`, `now: ${now?.subject ?? ""}`] : [`${short} ${subject}`],
    note: amend ? "Only the message changes." : `It goes back on ${on}, as it was. Your files aren't touched.`,
    button: amend ? "Put it back" : "Bring it back",
    apply: async () => {
      const why = await recheck();
      if (why) return refused(why);
      const r = head
        ? await git(repo, ["reset", "-q", "--soft", inv.ref])
        : await git(repo, ["update-ref", "-m", "wat undo", "HEAD", target]); // the branch had no commits (its root commit was undone)
      if (!r.ok) return gitFailed(r);
      // mixed: the index went back to the parent; nothing else was staged (expectIndex), so it follows the commit again.
      if (inv.mode === "mixed") await git(repo, ["reset", "-q", "--mixed", target]);
      return amend
        ? { ok: true, title: "The old message is back", items: [subject], message: `Restored commit ${short}.` }
        : { ok: true, title: `${quoted} is back`, items: [`${on} is at ${short} again`], note: inv.mode === "mixed" ? "Its changes are committed again." : undefined, message: `Restored commit ${short}.` };
    },
  };
}

async function checkBranches(inv: Extract<Inverse, { kind: "git-branches" }>, home: string, line: string): Promise<Check> {
  const repo = await assertRepo(inv.repo, home);
  const name = path.basename(repo);
  const ready: Array<{ name: string; sha: string }> = [];
  const blocked: string[] = [];
  for (const b of Array.isArray(inv.branches) ? inv.branches : []) {
    const n = String(b?.name ?? "");
    const valid = n && !n.startsWith("-") && SHA_RE.test(String(b?.sha ?? "")) && (await git(repo, ["check-ref-format", "--branch", n], { readonly: true })).ok;
    if (!valid) blocked.push(`${n || "a branch"}: wat's record of it is broken`);
    else if ((await git(repo, ["rev-parse", "--verify", "-q", `refs/heads/${n}`], { readonly: true })).ok) blocked.push(`${n}: there's a branch with that name again`);
    else if (!(await git(repo, ["cat-file", "-e", `${b.sha}^{commit}`], { readonly: true })).ok) blocked.push(`${n}: its commit ${b.sha.slice(0, 7)} is gone`);
    else ready.push({ name: n, sha: b.sha });
  }
  if (!ready.length) return how(line, "How to undo it by hand", [{ text: `None of them can come back as they were in ${name}.` }], blocked);
  return {
    ok: true,
    line: `Bring back ${plural(ready.length, "branch", "branches")}`,
    title: ready.length === 1 ? `Bring back ${ready[0]!.name}?` : `Bring back ${ready.length} branches?`,
    items: ready.map((b) => `${b.name} at ${b.sha.slice(0, 7)}`),
    note: `In ${name}, each where it was.`,
    button: ready.length === 1 ? "Bring it back" : "Bring them back",
    blocked: blocked.length ? blocked : undefined,
    apply: async () => {
      const back: string[] = [];
      const left: string[] = [...blocked];
      for (const b of ready) {
        // `git branch` without -f refuses a name that exists again
        const r = await git(repo, ["branch", "--", b.name, b.sha]);
        if (r.ok) back.push(b.name);
        else left.push(`${b.name}: ${r.stderr.trim().split("\n")[0] || "git refused"}`);
      }
      if (!back.length) return { ok: false, title: "Nothing came back", items: left, message: `Could not restore ${list(ready.map((b) => b.name))}.` };
      return {
        ok: true,
        partial: left.length > 0,
        title: back.length === 1 ? `${back[0]} is back` : `${back.length} branches are back`,
        items: back,
        note: left.length ? `Not: ${left.join("; ")}.` : undefined,
        message: `Restored ${list(back)}${left.length ? `; could not restore ${list(left.map((l) => l.split(":")[0]!))}` : ""}.`,
      };
    },
  };
}

const fromBack = (line: string, r: Back): Check => {
  const cmds = r.ok ? [] : (r.commands ?? []);
  return how(line, "How to undo it by hand", cmds.length ? [{ text: r.message, cmd: cmds.join(" && ") }] : [{ text: r.message }]);
};

async function checkIgnoreLine(inv: Extract<Inverse, { kind: "gitignore-line" }>, home: string, line: string): Promise<Check> {
  const dry = await unignoreLine(inv, home, true);
  if (!dry.ok) return fromBack(line, dry);
  return {
    ok: true,
    line: `Take ${inv.line} out of .gitignore`,
    title: `Take ${inv.line} back out of .gitignore?`,
    items: [tilde(inv.file, home)],
    note: inv.before === -1 ? "wat made that file just for this line, so it goes." : "Only the line wat added goes.",
    button: "Take it out",
    apply: async () => {
      const r = await unignoreLine(inv, home);
      return r.ok ? { ok: true, title: `${inv.line} is out of .gitignore`, items: [tilde(inv.file, home)], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

async function checkRetrack(inv: Extract<Inverse, { kind: "git-index" }>, home: string, line: string): Promise<Check> {
  const dry = await retrack(inv, home, true);
  if (!dry.ok) return fromBack(line, dry);
  const name = path.basename(inv.repo);
  return {
    ok: true,
    line: `Track ${inv.path} again`,
    title: `Track ${inv.path} again?`,
    items: [`${inv.path} in ${name}`],
    note: "git goes back to tracking it as it was. The file itself isn't touched.",
    button: "Track it again",
    apply: async () => {
      const r = await retrack(inv, home);
      return r.ok ? { ok: true, title: `git tracks ${inv.path} again`, items: [`${inv.path} in ${name}`], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

async function checkPackages(inv: Extract<Inverse, { kind: "package-remove" }>, home: string, line: string): Promise<Check> {
  const dry = await packageRemove(inv, home, true);
  if (!dry.ok) return how(line, "How to undo it by hand", [{ text: dry.message }]);
  const names = dry.names ?? [];
  return {
    ok: true,
    line: `Remove ${list(names)}`,
    title: `Remove ${list(names)} from ${dry.project}?`,
    items: names,
    note: `wat runs ${dry.command} in ${tilde(inv.dir, home)}.`,
    button: "Remove",
    apply: async () => {
      const r = await packageRemove(inv, home);
      return r.ok
        ? { ok: true, title: `${list(r.names ?? names)} ${(r.names ?? names).length === 1 ? "is" : "are"} out of ${r.project ?? dry.project}`, items: r.names ?? names, message: r.message }
        : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

async function checkMode(inv: Extract<Inverse, { kind: "file-mode" }>, home: string, line: string): Promise<Check> {
  const dry = await restoreMode(inv, home, true);
  if (!dry.ok) return how(line, "How to undo it by hand", [{ text: dry.message }, ...(typeof inv.path === "string" ? [{ text: "To take the bit off yourself:", cmd: `chmod u-x ${sh(tilde(inv.path, home))}` }] : [])]);
  const base = path.basename(inv.path);
  return {
    ok: true,
    line: `Take the run bit off ${base}`,
    title: `Take the run bit off ${base}?`,
    items: [`${tilde(inv.path, home)}  ${octal(inv.to)} → ${octal(inv.from)}`],
    note: "It goes back to the mode it had.",
    button: "Take it off",
    apply: async () => {
      const r = await restoreMode(inv, home);
      return r.ok ? { ok: true, title: `${base} is back to ${octal(inv.from)}`, items: [tilde(inv.path, home)], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

async function checkFileText(inv: Extract<Inverse, { kind: "file-text" }>, home: string, line: string, tool = ""): Promise<Check> {
  const dry = await restoreText(inv, home, true);
  const name = typeof inv.path === "string" ? tilde(inv.path, home) : "the file";
  if (!dry.ok) {
    // the file changed since: a plain copy back would undo that too, so compare first
    const copy = typeof inv.backup === "string" ? sh(tilde(inv.backup, home)) : null;
    return how(line, "How to undo it by hand", [
      { text: dry.message },
      ...(copy
        ? [
            { text: "Compare wat's copy of the file as it was with the file now:", cmd: `diff -u ${copy} ${sh(name)}` },
            { text: `Copying it back puts ${tool === "autorun_off" ? "what wat turned off" : "the approval"} back, and undoes everything that changed since:`, cmd: `cp ${copy} ${sh(name)}` },
          ]
        : []),
    ]);
  }
  return {
    ok: true,
    line: `Put ${path.basename(inv.path)} back`,
    title: `Put ${path.basename(inv.path)} back as it was?`,
    items: [name],
    note: tool === "autorun_off" ? "What wat turned off goes back into the file, and runs again." : "The saved approval, key and all, goes back into the file.",
    button: "Put it back",
    apply: async () => {
      const r = await restoreText(inv, home);
      return r.ok ? { ok: true, title: `${path.basename(inv.path)} is as it was`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

async function checkAside(inv: Extract<Inverse, { kind: "file-aside" }>, home: string, line: string): Promise<Check> {
  const dry = await putAsideBack(inv, home, true);
  const name = typeof inv.path === "string" ? tilde(inv.path, home) : "the file";
  if (!dry.ok) {
    const copy = typeof inv.backup === "string" ? sh(tilde(inv.backup, home)) : null;
    return how(line, "How to undo it by hand", [{ text: dry.message }, ...(copy ? [{ text: "wat's copy of the file as it was:", cmd: `cp ${copy} ${sh(name)}` }] : [])]);
  }
  return {
    ok: true,
    line: `Put ${path.basename(inv.path)} back`,
    title: `Put ${path.basename(inv.path)} back?`,
    items: [name],
    note: "It goes back where it was, and runs again.",
    button: "Put it back",
    apply: async () => {
      const r = await putAsideBack(inv, home);
      return r.ok ? { ok: true, title: `${path.basename(inv.path)} is back`, items: [name], message: r.message } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

/** The command that started a stopped process, from the shell history: run in its folder, ended when it was stopped. */
async function startedBy(inv: Extract<Inverse, { kind: "process" }>, home: string): Promise<HistoryEntry | null> {
  if (!inv.cwd || !Number.isFinite(inv.at)) return null;
  const all = await readHistory(home);
  for (let i = all.length - 1; i >= 0; i--) {
    const h = all[i]!;
    if (h.cwd !== inv.cwd || !h.exit || !h.tty) continue;
    const started = Date.parse(startedToIso(h.started));
    const ended = started + (h.duration || 0) * 1000;
    // (the hook records a command when it ends: a stopped server ends just as it is stopped)
    if (Number.isFinite(ended) && ended >= inv.at - 15_000 && ended <= inv.at + 120_000 && started <= inv.at) {
      // Its terminal must be back at a prompt: nothing has run there since.
      if (all.slice(i + 1).some((later) => later.tty === h.tty)) return null;
      return h;
    }
  }
  return null;
}

/** For tmux: is the pane on that tty at a shell prompt (not running something we'd type into)? null when it can't be told. */
async function atPrompt(tty: string): Promise<boolean | null> {
  const pane = await tmuxPaneFor(tty).catch(() => null);
  if (!pane) return null;
  const r = await exec("tmux", ["display-message", "-p", "-t", pane, "#{pane_current_command}"], { timeout: 3_000 });
  if (!r.ok) return null;
  return /^-?(?:zsh|bash|fish|sh|dash|ksh|tcsh|nu)$/.test(r.stdout.trim());
}

async function checkProcess(inv: Extract<Inverse, { kind: "process" }>, home: string, line: string): Promise<Check> {
  const project = inv.cwd ? (await projectName(inv.cwd, home).catch(() => "")) || path.basename(inv.cwd) : "";
  const who = project || inv.name || `pid ${inv.pid}`;
  const where = inv.cwd ? tilde(inv.cwd, home) : "";
  const start = await startedBy(inv, home);
  const free = start ? await atPrompt(start.tty) : null;
  if (start && free !== false) {
    return {
      ok: true,
      line: `Start ${who} again`,
      title: `Start ${who} again?`,
      items: [start.cmd, ...(where ? [`in ${where}`] : [])],
      note: "Stopping it can't be undone, but this types the command that started it into the terminal it ran in.",
      button: "Start it again",
      apply: async () => {
        const r = await commandRerun({ historyId: start.id }, home);
        if (!r.ok) return { ok: false, title: "It didn't start", items: [], message: r.message };
        return r.method === "clipboard"
          ? { ok: true, title: "The command is on your clipboard", items: [r.command], note: r.message, message: r.message }
          : { ok: true, title: `${who} is starting`, items: [r.command], note: `${r.message} Watch that terminal.`, message: r.message };
      },
    };
  }
  const steps: UndoStep[] = [{ text: `A stopped process can't be brought back as it was.${inv.command ? ` To start ${who} again, run this${where ? ` in ${where}` : ""}:` : ""}` }];
  if (inv.command) steps[0]!.cmd = (inv.cwd ? `cd ${sh(where)} && ` : "") + inv.command;
  return how(line, `Stopping ${who} can't be undone`, steps);
}

async function checkToolInverse(a: Action, inv: Extract<Inverse, { tool: string }>, home: string): Promise<Check> {
  const line = did(a);
  if (inv.tool !== "git_discard_last" || typeof inv.args?.repo !== "string") return how(line, "How to undo it by hand", [{ text: "wat can't undo this one itself." }]);
  const repo = await assertRepo(inv.args.repo, home);
  const head = await headSha(repo);
  const { short, subject } = await commitLine(repo, "HEAD");
  if (inv.expectHead !== undefined && head !== inv.expectHead)
    return how(line, "How to undo it by hand", [{ text: `${path.basename(repo)} has moved on since the revert, so wat left it. To revert the revert:`, cmd: `git revert --no-edit ${String(inv.expectHead).slice(0, 7)}` }]);
  return {
    ok: true,
    line: `Take back "${subject}"`,
    title: "Take back the revert?",
    items: [`${short} ${subject}`],
    note: "The revert commit is dropped. A backup of it is kept.",
    button: "Take it back",
    apply: async () => {
      if ((await headSha(repo)) !== inv.expectHead) return { ok: false, title: "Nothing changed", items: [], message: "The repo moved in the meantime, so wat left it." };
      const { createRawNodeTools } = await import("./index.ts");
      const r = await createRawNodeTools({ home }).git_discard_last({ repo });
      return r.ok ? { ok: true, title: "The revert is gone", items: [`${short} ${subject}`], note: `A backup is at ${r.backupRef}.`, message: `Undone. ${r.message}` } : { ok: false, title: "Nothing changed", items: [], message: r.message };
    },
  };
}

/** `newer`: changes of the same press that are undone before this one. */
async function check(a: Action, home: string, newer: Action[] = []): Promise<Check> {
  const inv = a.inverse;
  const line = did(a);
  if (!inv) return how(line, "How to undo it by hand", [{ text: `wat can't undo ${line.toLowerCase()} itself.` }]);
  try {
    if (!("kind" in inv)) return await checkToolInverse(a, inv, home);
    switch (inv.kind) {
      case "trash": return await checkTrash(inv, home);
      case "git-ref": return await checkGitRef(a, inv, home, newer);
      case "git-branches": return await checkBranches(inv, home, line);
      case "gitignore-line": return await checkIgnoreLine(inv, home, line);
      case "git-index": return await checkRetrack(inv, home, line);
      case "package-remove": return await checkPackages(inv, home, line);
      case "file-mode": return await checkMode(inv, home, line);
      case "file-text": return await checkFileText(inv, home, line, a.tool);
      case "file-aside": return await checkAside(inv, home, line);
      case "process": return await checkProcess(inv, home, line);
      case "guidance": {
        const cmds = Array.isArray(inv.commands) ? inv.commands.filter((c) => typeof c === "string") : [];
        const title = a.tool === "git_push" ? "A push can't be taken back" : "How to undo it by hand";
        return how(line, title, cmds.length ? [{ text: inv.message, cmd: cmds.join(" && ") }] : [{ text: inv.message }]);
      }
    }
  } catch (e) {
    return how(line, "How to undo it by hand", [{ text: `wat can't undo it: ${(e as Error).message || "unknown error"}.` }]);
  }
  return how(line, "How to undo it by hand", [{ text: "wat can't undo this one itself." }]);
}

// ───────────────────────── plan, run, pass ─────────────────────────

const NOTHING: UndoPlan = { id: "", can: "none", title: "Nothing to undo", items: [], note: "wat hasn't changed anything that it can put back." };

async function look(home: string): Promise<{ group: Action[]; checks: Check[]; plan: UndoPlan }> {
  const group = await nextGroup(home);
  if (!group.length) return { group, checks: [], plan: NOTHING };
  const checks = await Promise.all(group.map((a, i) => check(a, home, group.slice(0, i))));
  const base = { id: group[0]!.id, at: group[0]!.at, did: didAll(group) };
  if (group.length === 1) {
    const c = checks[0]!;
    return { group, checks, plan: c.ok ? { ...base, can: "run", title: c.title, items: c.items, note: c.note, button: c.button, blocked: c.blocked, steps: c.steps } : { ...base, can: "how", title: c.title, items: c.items, steps: c.steps } };
  }
  // A button's changes together: what can be undone, newest first; what can't, with how.
  const ready = checks.filter((c) => c.ok);
  const stuck = checks.filter((c): c is Extract<Check, { ok: false }> => !c.ok);
  // (what can't go back is named by what was done: "Added .env to .gitignore")
  const blocked = [...group.filter((_, i) => !checks[i]!.ok).map(did), ...ready.flatMap((c) => (c.ok && c.blocked) || [])];
  const steps = [...stuck.flatMap((c) => c.steps), ...ready.flatMap((c) => (c.ok && c.steps) || [])];
  if (!ready.length) return { group, checks, plan: { ...base, can: "how", title: "How to undo it by hand", items: group.map(did), steps } };
  return {
    group,
    checks,
    plan: {
      ...base,
      can: "run",
      title: stuck.length ? `Undo ${ready.length} of those ${group.length} changes?` : `Undo ${group.length === 2 ? "both" : `all ${group.length}`} of those changes?`,
      items: ready.map((c) => c.line),
      note: stuck.length ? "The rest of what that press did goes back, newest first." : "They were made together, so they go back together, newest first.",
      button: "Undo them",
      blocked: blocked.length ? blocked : undefined,
      steps: steps.length ? steps : undefined,
    },
  };
}

const homeOf = (opts: { home?: string }) => opts.home ?? os.homedir();

/** What undo would do now. Changes nothing. Never throws. */
export async function planUndo(opts: { home?: string } = {}): Promise<UndoPlan> {
  try {
    return (await look(homeOf(opts))).plan;
  } catch (e) {
    return { ...NOTHING, title: "Undo couldn't look", note: (e as Error).message || "unknown error" };
  }
}

/**
 * Do what the plan `id` said, if it is still what undo would do (checked again now), newest
 * change first. Never throws.
 */
export async function runUndo(id: string, opts: { home?: string } = {}): Promise<UndoDone> {
  const home = homeOf(opts);
  try {
    const { group, checks, plan } = await look(home);
    if (!group.length) return { ok: false, title: "Nothing to undo", items: [], message: "Nothing to undo." };
    if (plan.id !== id) return { ok: false, title: "That changed", items: [], message: "What undo would do has changed since you looked. Look again before it runs." };
    if (plan.can !== "run") return { ok: false, title: plan.title, items: plan.items, steps: plan.steps, message: (plan.steps ?? []).map((s) => (s.cmd ? `${s.text} ${s.cmd}` : s.text)).join(" ") };
    const done: Applied[] = [];
    for (let i = 0; i < group.length; i++) {
      const c = checks[i]!;
      if (!c.ok) continue;
      const r = await c.apply();
      done.push(r);
      if (r.ok) await markUndone(group[i]!, home);
      else if (group.length > 1) break; // newest first: an older change waits until the newer one is back
    }
    if (group.length === 1) {
      const r = done[0]!;
      return { ok: r.ok, title: r.title, items: r.items, note: r.note, steps: r.steps, message: r.message };
    }
    const good = done.filter((r) => r.ok);
    const all = good.length === group.length && !good.some((r) => r.partial);
    return {
      ok: good.length > 0,
      title: !good.length ? "Nothing changed" : all ? (group.length === 2 ? "Both undone" : `All ${group.length} undone`) : `${good.length} of ${group.length} undone`,
      items: done.map((r) => r.title),
      note: done.filter((r) => !r.ok || r.note).map((r) => (r.ok ? r.note : r.message)).join(" ") || undefined,
      steps: plan.steps,
      message: done.map((r) => r.message).join(" "),
    };
  } catch (e) {
    return { ok: false, title: "Nothing changed", items: [], message: "Could not undo: " + ((e as Error).message || "unknown error") };
  }
}

/** Set aside a change wat can't undo (its plan said how), so the next plan is about the one before it. */
export async function passUndo(id: string, opts: { home?: string } = {}): Promise<UndoPlan> {
  const home = homeOf(opts);
  try {
    const { group, plan } = await look(home);
    if (plan.id === id && plan.can === "how") for (const a of group) await markUndone(a, home, "hand");
    return (await look(home)).plan;
  } catch (e) {
    return { ...NOTHING, title: "Undo couldn't look", note: (e as Error).message || "unknown error" };
  }
}

/** Plan and run in one go (tests, and anything without a screen to confirm on). Never throws. */
export async function undoLast(opts: { home?: string } = {}): Promise<{ ok: boolean; message: string }> {
  const plan = await planUndo(opts);
  if (plan.can === "none") return { ok: false, message: "Nothing to undo." };
  if (plan.can === "how") return { ok: false, message: (plan.steps ?? []).map((s) => (s.cmd ? `${s.text} ${s.cmd}` : s.text)).join(" ") };
  const done = await runUndo(plan.id, opts);
  return { ok: done.ok, message: done.message };
}
