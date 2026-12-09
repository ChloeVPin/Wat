/**
 * How a mutation can be reversed. Tools attach an inverse to the object they return
 * (through a WeakMap, so tool outputs stay exactly the contract shape) and the logging
 * wrapper in index.ts picks it up and writes it to the action log.
 */
export type Inverse =
  /** call another tool; when `expectHead` is set, only if the repo's HEAD is still that sha */
  | { tool: string; args: Record<string, unknown>; expectHead?: string }
  /**
   * move the branch back to a backup ref.
   *  soft  → `git reset --soft <ref>`
   *  mixed → same, then the index is re-synced only if nothing else was staged meanwhile
   *  ff    → `git merge --ff-only <ref>` on a clean tree (restores a discarded commit)
   */
  | { kind: "git-ref"; repo: string; ref: string; mode: "soft" | "mixed" | "ff"; expectHead?: string }
  /** recreate deleted local branches */
  | { kind: "git-branches"; repo: string; branches: Array<{ name: string; sha: string }> }
  /** cannot be undone automatically; tell the user what to do */
  | { kind: "guidance"; message: string; /** nothing on disk changed (clipboard, open a URL): undoLast passes over it */ skip?: boolean };

const inverses = new WeakMap<object, Inverse>();

export function withInverse<T extends object>(result: T, inverse: Inverse): T {
  inverses.set(result, inverse);
  return result;
}

export function inverseOf(result: unknown): Inverse | undefined {
  return result && typeof result === "object" ? inverses.get(result) : undefined;
}
