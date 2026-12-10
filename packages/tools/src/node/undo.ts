/**
 * The action log (`$WAT_HOME/actions.jsonl`) and undo.
 *
 * Every successful mutation is appended as `{id, at, tool, args, inverse}`. `undoLast()`
 * reverses the most recent action that has not been undone yet, but only when that can be
 * done without losing anything; otherwise it explains what to do by hand.
 *
 * Limitations (by design, to never destroy work):
 *  - git_undo_commit "mixed": the commit is restored with `reset --soft <backup>`. The index is
 *    re-synced to the restored commit only if nothing else was staged in the meantime; otherwise
 *    it is left exactly as it was and `git status` will show the difference.
 *  - git_discard_last: restored by fast-forwarding to the backup ref, only when the tree is clean
 *    and no new commit was made since. (Fast-forward gives the same result as a hard reset to the
 *    backup in that situation without being able to drop anything.)
 *  - git_pull_rebase: the branch goes back to the backup ref with `git reset --keep`, only when the
 *    tracked files are clean and no commit was made since (keep never touches uncommitted work).
 *  - package_add: `<manager> remove` of exactly the names it added, while they are still declared.
 *  - chmod_exec: the old mode back, only while the file still has the mode wat gave it.
 *  - trash_paths, process_kill, docker_remove, command_rerun, git_push: guidance only.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { redactDeep } from "../redact.ts";
import { assertRepo, watHome } from "./allowlist.ts";
import { packageRemove, restoreMode } from "./fixes.ts";
import { git, headSha, isClean } from "./git.ts";
import type { Inverse } from "./inverse.ts";

export type { Inverse } from "./inverse.ts";
export type Action = {
  id: string;
  at: string;
  tool: string;
  args: Record<string, unknown>;
  inverse: Inverse | null;
  /** set by listActions() when a later undo record points at this action */
  undone?: boolean;
};

const BACKUP_REF_RE = /^refs\/wat\/backup\/\d+(?:-\d+)?$/;
const SHA_RE = /^[0-9a-f]{7,64}$/;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const logFile = (home?: string) => path.join(watHome(home), "actions.jsonl");
const newId = () => `a_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;

async function append(record: Action, home?: string): Promise<void> {
  const file = logFile(home);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(record) + "\n", { mode: 0o600 });
}

/** Append one mutation to the action log. Arguments are redacted before they are written. */
export async function logAction(tool: string, args: unknown, inverse: Inverse | null, home?: string): Promise<Action> {
  let safeArgs = redactDeep((args ?? {}) as Record<string, unknown>);
  if (tool === "clipboard_copy") safeArgs = { chars: String((args as { text?: string })?.text ?? "").length };
  const record: Action = { id: newId(), at: new Date().toISOString(), tool, args: safeArgs, inverse };
  await append(record, home);
  return record;
}

/** Logged mutations, oldest first, each flagged `undone` when it has been reversed. */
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
      actions.push({ id: o.id, at: String(o.at ?? ""), tool: o.tool, args: o.args ?? {}, inverse: o.inverse ?? null });
    } catch { /* skip malformed line */ }
  }
  for (const a of actions) a.undone = undone.has(a.id);
  return actions;
}

type UndoResult = { ok: boolean; message: string };
const fail = (message: string): UndoResult => ({ ok: false, message });

async function checkHead(repo: string, expectHead: string | undefined): Promise<string | null> {
  if (expectHead === undefined) return null;
  const head = await headSha(repo);
  return head === expectHead ? null : "The repo has moved on since that action, so it was not undone automatically.";
}

async function undoGitRef(inv: Extract<Inverse, { kind: "git-ref" }>, home?: string): Promise<UndoResult> {
  if (!BACKUP_REF_RE.test(inv.ref)) return fail("The recorded backup ref is not one of wat's.");
  const repo = await assertRepo(inv.repo, home);
  const resolved = await git(repo, ["rev-parse", "--verify", "-q", `${inv.ref}^{commit}`], { readonly: true });
  const target = resolved.stdout.trim();
  if (!resolved.ok || !SHA_RE.test(target)) return fail(`The backup ${inv.ref} no longer exists.`);
  const hint = ` Your commit is still safe at ${inv.ref}.`;
  const moved = await checkHead(repo, inv.expectHead);
  if (moved) return fail(moved + hint);

  if (inv.mode === "keep") {
    if (!(await isClean(repo))) return fail("You have uncommitted changes; commit or stash them, then undo again." + hint);
    // --keep moves the branch and the files it changed, and refuses if that would touch local edits.
    const r = await git(repo, ["reset", "-q", "--keep", inv.ref]);
    if (!r.ok) return fail("Could not go back: " + (r.stderr.trim().split("\n")[0] ?? "git refused") + "." + hint);
    return { ok: true, message: `Back to ${target.slice(0, 7)}, as before the pull.` };
  }

  if (inv.mode === "ff") {
    if (!(await isClean(repo))) return fail("You have uncommitted changes; commit or stash them, then undo again." + hint);
    const r = await git(repo, ["merge", "--ff-only", "-q", inv.ref]);
    if (!r.ok) return fail("Could not restore the commit: " + (r.stderr.trim().split("\n")[0] ?? "git refused") + "." + hint);
    return { ok: true, message: `Restored commit ${target.slice(0, 7)}.` };
  }

  const head = await headSha(repo);
  const r = head
    ? await git(repo, ["reset", "-q", "--soft", inv.ref])
    : await git(repo, ["update-ref", "-m", "wat undo", "HEAD", target]); // branch has no commits (root commit was undone)
  if (!r.ok) return fail("Could not restore the commit: " + (r.stderr.trim().split("\n")[0] ?? "git refused") + "." + hint);

  if (inv.mode === "mixed") {
    // The index still describes the commit's parent. If that is all it holds (nothing was staged
    // since), pointing it at the restored commit loses nothing. Otherwise leave it alone.
    const [index, parent] = await Promise.all([
      git(repo, ["write-tree"], { readonly: true }),
      git(repo, ["rev-parse", "--verify", "-q", `${target}~1^{tree}`], { readonly: true }),
    ]);
    const parentTree = parent.ok ? parent.stdout.trim() : EMPTY_TREE;
    if (index.ok && index.stdout.trim() === parentTree) await git(repo, ["reset", "-q", "--mixed", target]);
    else return { ok: true, message: `Restored commit ${target.slice(0, 7)}. You had staged other changes meanwhile, so the index was left as it is; check git status.` };
  }
  return { ok: true, message: `Restored commit ${target.slice(0, 7)}.` };
}

async function undoBranches(inv: Extract<Inverse, { kind: "git-branches" }>, home?: string): Promise<UndoResult> {
  const repo = await assertRepo(inv.repo, home);
  const restored: string[] = [];
  const failed: string[] = [];
  for (const b of inv.branches) {
    const validName = typeof b.name === "string" && !b.name.startsWith("-") && (await git(repo, ["check-ref-format", "--branch", b.name], { readonly: true })).ok;
    if (!validName || !SHA_RE.test(b.sha)) { failed.push(String(b.name)); continue; }
    // `git branch` without -f refuses to move a branch that exists again
    const r = await git(repo, ["branch", "--", b.name, b.sha]);
    (r.ok ? restored : failed).push(b.name);
  }
  if (!restored.length) return fail(`Could not restore ${failed.join(", ")}.`);
  return { ok: true, message: `Restored ${restored.join(", ")}${failed.length ? `; could not restore ${failed.join(", ")}` : ""}.` };
}

async function runInverse(inv: Inverse, home?: string): Promise<UndoResult> {
  if ("kind" in inv) {
    if (inv.kind === "guidance") return fail(inv.message);
    if (inv.kind === "git-ref") return undoGitRef(inv, home);
    if (inv.kind === "git-branches") return undoBranches(inv, home);
    if (inv.kind === "package-remove") return packageRemove(inv, home);
    if (inv.kind === "file-mode") return restoreMode(inv, home);
    return fail("This action can't be undone automatically.");
  }
  if (typeof inv.args?.repo === "string") {
    const repo = await assertRepo(inv.args.repo, home);
    const moved = await checkHead(repo, inv.expectHead);
    if (moved) return fail(moved);
  }
  const { createRawNodeTools } = await import("./index.ts");
  const { TOOLS } = await import("../specs.ts");
  const spec = (TOOLS as Record<string, { input: { safeParse(a: unknown): { success: boolean; data?: unknown } } }>)[inv.tool];
  const impl = (createRawNodeTools({ home }) as Record<string, (a: unknown) => Promise<unknown>>)[inv.tool];
  const parsed = spec?.input.safeParse(inv.args);
  if (!impl || !parsed?.success) return fail("This action can't be undone automatically.");
  const res = (await impl(parsed.data)) as { ok?: boolean; message?: string };
  return { ok: res.ok !== false, message: res.ok !== false ? "Undone." + (res.message ? ` ${res.message}` : "") : res.message || "The undo did not work." };
}

/**
 * Reverse the most recent action that has not been undone. Actions that changed nothing on
 * disk (clipboard, opening a URL) are passed over. Never throws.
 */
export async function undoLast(opts: { home?: string } = {}): Promise<UndoResult> {
  const { home } = opts;
  try {
    const actions = await listActions(home);
    let target: Action | undefined;
    for (let i = actions.length - 1; i >= 0; i--) {
      const a = actions[i]!;
      if (a.undone) continue;
      if (a.inverse && "kind" in a.inverse && a.inverse.kind === "guidance" && a.inverse.skip) continue;
      target = a;
      break;
    }
    if (!target) return fail("Nothing to undo.");
    if (!target.inverse) return fail(`${target.tool} can't be undone automatically.`);
    const result = await runInverse(target.inverse, home);
    if (result.ok) {
      await append({ id: newId(), at: new Date().toISOString(), tool: "undo", args: { target: target.id, of: target.tool }, inverse: null }, home);
    }
    return result;
  } catch (e) {
    return fail("Could not undo: " + ((e as Error).message || "unknown error"));
  }
}
