/**
 * What a session already knows before its screen arrives: the first frame, the rows found, early reads.
 */
import type { Session } from "../sessions";
import { firstFrameOf, foundRows, type FirstFrame, type FoundRow, type ReadNote } from "../firstFacts";

/**
 * What the first frame can show for a session: only what the model is also sent (the redacted
 * question and command), so before the facts arrive, nothing.
 */
export function frameFor(s: Session): FirstFrame | null {
  const known = s.context ?? s.facts;
  if (!known) return null;
  return firstFrameOf(known.question, known.last) ?? { kind: "home" };
}

/** What the first frame says wat found: the session's reads and looks, in the frame's terms. */
export function foundFor(s: Session): FoundRow[] {
  return foundRows(frameFor(s), s.reads ?? [], s.looks ?? [], s.context?.project?.name ?? "");
}

/** The session's early reads as a lookup for its screen (EarlyReads): the answers that are in, by tool and arguments. */
const earlies = new WeakMap<readonly ReadNote[], (tool: string, args: Record<string, unknown>) => unknown>();
const NO_READS: readonly ReadNote[] = [];
export function earlyFor(reads: readonly ReadNote[] = NO_READS) {
  let get = earlies.get(reads);
  if (!get) {
    const same = (a: Record<string, unknown>, b: Record<string, unknown>) => {
      const ka = Object.keys(a).filter((k) => a[k] != null);
      return ka.length === Object.keys(b).filter((k) => b[k] != null).length && ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
    };
    get = (tool, args) => reads.find((r) => r.tool === tool && r.out !== undefined && !r.error && same(r.args, args))?.out;
    earlies.set(reads, get);
  }
  return get;
}
