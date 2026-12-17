/**
 * How a mutation can be reversed. Tools attach an inverse to the object they return
 * (through a WeakMap, so tool outputs stay exactly the contract shape) and the logging
 * wrapper in index.ts picks it up and writes it to the action log.
 *
 * Every inverse that wat can run itself checks, right before it runs, that the world is still
 * as wat left it, and refuses (saying how to do it by hand) when it is not.
 */
export type Inverse =
  /** call another tool; when `expectHead` is set, only if the repo's HEAD is still that sha */
  | { tool: string; args: Record<string, unknown>; expectHead?: string }
  /**
   * move the branch back to a backup ref, only while HEAD is `expectHead` and the index is the
   * tree `expectIndex` (what wat left; `git write-tree`).
   *  soft  → `git reset --soft <ref>`
   *  mixed → same, then the index back to the restored commit (nothing else was staged: expectIndex)
   *  ff    → `git merge --ff-only <ref>` on a clean tree (restores a discarded commit)
   *  keep  → `git reset --keep <ref>` on a clean tree (puts a branch back where it was before a pull --rebase)
   */
  | { kind: "git-ref"; repo: string; ref: string; mode: "soft" | "mixed" | "ff" | "keep"; expectHead?: string; expectIndex?: string }
  /** recreate deleted local branches where they were */
  | { kind: "git-branches"; repo: string; branches: Array<{ name: string; sha: string }> }
  /** the index entry git_untrack removed, put back as it was (only while the path is still untracked) */
  | { kind: "git-index"; repo: string; path: string; mode: string; blob: string }
  /**
   * the line gitignore_add appended, taken out again: only while the file is exactly as wat left
   * it (`after`, sha256). `before`: its size in bytes before, or -1 when wat created it.
   */
  | { kind: "gitignore-line"; repo: string; file: string; line: string; before: number; after: string }
  /**
   * folders moved to the Trash, each put back from exactly where wat put it: `at` is its place in
   * the Trash ("" when Finder moved it and wat doesn't know where), `info` its freedesktop
   * .trashinfo file. Only while nothing is at `from` again and the item is still in the Trash.
   */
  | { kind: "trash"; items: Array<{ from: string; at: string; info?: string }> }
  /** remove packages package_add put in (only names that weren't in package.json before), with the same manager */
  | { kind: "package-remove"; dir: string; manager: string; names: string[]; dev?: boolean }
  /**
   * a settings file wat rewrote (agent_key_remove, autorun_off), put back from the copy wat kept (`backup`),
   * only while the file is still exactly what wat wrote (`after`, sha256). `took`: the command
   * autorun_off took out, so undo can name it
   */
  | { kind: "file-text"; path: string; backup: string; after: string; took?: string }
  /**
   * a file autorun_off moved into wat's backups (`backup`, whose sha256 is `sum`), put back where it
   * was with its mode, only while nothing is at `path` again
   */
  | { kind: "file-aside"; path: string; backup: string; sum: string; mode: number }
  /** a deleted file file_put_back made again (`sum`: sha256 of what wat wrote), taken away again while it is still that */
  | { kind: "file-made"; path: string; sum: string }
  /** put a file's mode back (chmod_exec), only while it is still the mode wat set */
  | { kind: "file-mode"; path: string; from: number; to: number }
  /**
   * a stopped process: it can't come back as it was. What wat knew of it, so undo can say so and
   * offer to start it again with the command that started it (from the shell history), in the
   * terminal it ran in. `at`: when it was stopped (ms).
   */
  | { kind: "process"; pid: number; name: string; cwd: string; command: string; at: number }
  /** cannot be undone automatically; tell the user what to do */
  | { kind: "guidance"; message: string; /** nothing on disk changed (clipboard, open a URL): undo passes over it */ skip?: boolean; /** exact commands for doing it by hand */ commands?: string[] };

const inverses = new WeakMap<object, Inverse>();

export function withInverse<T extends object>(result: T, inverse: Inverse): T {
  inverses.set(result, inverse);
  return result;
}

export function inverseOf(result: unknown): Inverse | undefined {
  return result && typeof result === "object" ? inverses.get(result) : undefined;
}
