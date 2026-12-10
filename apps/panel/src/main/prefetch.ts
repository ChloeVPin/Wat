/**
 * Reads wat starts the moment it is asked, while the model is still thinking (a reasoning model
 * can take half a minute before its first word): the reads the screen it is most likely to get will
 * make once its program is whole. Only reads, never a mutation, and only with arguments the context
 * itself gives (the port in the error, the repo of the folder it was asked in, the last workday).
 * The screen's own Query then gets the answer that is already in instead of starting the read then.
 *
 * Nothing here changes what the model is sent: the plan is made from the context once it is built,
 * and an answer only ever goes to the renderer, as the answer to a read it asked for.
 *
 * The cache is keyed by tool and canonical arguments (checked the way every call is, so defaults
 * are filled in and key order doesn't matter). An answer is served once, to the first read that
 * asks for it, within 15 s of arriving and only for the ask it was made for; a read asked while
 * the prefetch is still out joins it. A read that failed is never served. Any mutation clears all
 * of it, so a read after a change always goes to the machine.
 */
import path from "node:path";
import { dropNullOptionals, isMutation, TOOLS, type ToolName } from "@wat/tools/specs";
import type { WatContext } from "@wat/library";
import { errorPort, intentOf, questionPort } from "../../../../packages/library/src/host/firstFacts";

export type Read = (args: Record<string, unknown>) => Promise<unknown>;
export type Planned = { tool: ToolName; args: Record<string, unknown> };
export type ReadLog = { at: number; kind: "prefetch" | "hit" | "miss" | "mutation" | "clear"; tool: string; key: string; gen: number; ask: string | null };

export const TTL_MS = 15_000;

const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;

/** tool + arguments as the tool will see them, or null when they aren't valid (that read is never cached). */
export function readKey(tool: string, args: unknown): string | null {
  const def = (TOOLS as Record<string, { input: Parameters<typeof dropNullOptionals>[0] } | undefined>)[tool];
  if (!def) return null;
  const parsed = def.input.safeParse(dropNullOptionals(def.input, args ?? {}));
  return parsed.success ? `${tool} ${JSON.stringify(sorted(parsed.data))}` : null;
}

const NODE_VERSION = /\b(?:engines?|unsupported engine|node(?:\.js)? (?:version|v?\d+)|requires node|EBADENGINE)\b/i;

/**
 * The reads a screen for this context most likely starts with, from the context alone. A question
 * plainly about one thing gets that screen's read; a failure gets the reads of its fix (who holds
 * the port in the error, the project's toolchain); a bare `wat` with nothing failing gets the home
 * screen's. Anything less plain gets none: a wasted read is still work on the user's machine.
 */
export function planReads(ctx: WatContext): Planned[] {
  const out: Planned[] = [];
  const add = (tool: ToolName, args: Record<string, unknown>) => {
    if (!isMutation(tool) && readKey(tool, args)) out.push({ tool, args });
  };
  const last = ctx.last;
  if (ctx.question) {
    const q = ctx.question;
    switch (intentOf(q)) {
      case "disk": add("disk_junk", {}); break;
      case "ports": add("ports_list", {}); break;
      case "port": { const port = questionPort(q); if (port) add("port_owner", { port }); break; }
      case "branches": add("git_branches", {}); break;
      case "undo": if (ctx.git?.repo) add("git_log", { repo: ctx.git.repo, n: 5 }); break;
      case "standup": add("commits_since", { since: ctx.lastWorkday }); break;
      case "docker": add("docker_summary", {}); break;
      case "media": {
        // only a file the question names, in the folder it was asked in
        const named = ctx.mediaFiles.filter((f) => q.toLowerCase().includes(f.toLowerCase()));
        if (named.length === 1 && last.cwd) add("media_probe", { path: path.join(last.cwd, named[0]!) });
        break;
      }
    }
    return out;
  }
  if (last.cmd && last.exit) {
    const port = errorPort(last.output);
    if (port) add("port_owner", { port });
    if (last.cwd && NODE_VERSION.test(last.output ?? "")) add("toolchain", { cwd: last.cwd });
    if (/^\s*docker\b/.test(last.cmd)) add("docker_summary", {});
    return out;
  }
  add("ports_list", {});
  add("disk_junk", {});
  add("git_branches", { mergedOnly: true });
  add("commits_since", { since: ctx.lastWorkday });
  return out;
}

type Entry = { ask: string | null; gen: number; p: Promise<unknown>; done: number | null };

export class ReadCache {
  private entries = new Map<string, Entry>();
  private gen = 0;
  private ask: string | null = null;
  readonly log: ReadLog[] = [];
  constructor(private readonly opts: { ttlMs?: number; now?: () => number } = {}) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }
  private note(kind: ReadLog["kind"], tool: string, key: string) {
    this.log.push({ at: this.now(), kind, tool, key, gen: this.gen, ask: this.ask });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
  }

  /** A new ask: whatever was read for the last one is not this one's. */
  begin(ask: string) {
    this.ask = ask;
    this.entries.clear();
  }

  /**
   * Start a read now, for a screen that may ask for it soon. Never a mutation. `ask`: the ask it was
   * planned for; once another has begun (wat asked again while this one gathered its context), it is
   * not that ask's read and is not started at all.
   */
  prefetch(tool: string, args: Record<string, unknown>, read: Read, ask: string | null = this.ask): void {
    if (isMutation(tool) || ask !== this.ask) return;
    const key = readKey(tool, args);
    if (!key || this.entries.has(key)) return;
    const e: Entry = { ask: this.ask, gen: this.gen, p: Promise.resolve().then(() => read(args)), done: null };
    this.entries.set(key, e);
    this.note("prefetch", tool, key);
    e.p.then(
      () => void (e.done = this.now()),
      // a read that failed is not served: the screen's own read goes to the machine
      () => void (this.entries.get(key) === e && this.entries.delete(key)),
    );
  }

  /** The prefetched answer to this read, if there is one still good to serve: taken, so served once. */
  take(tool: string, args: unknown): Promise<unknown> | null {
    if (isMutation(tool)) return null;
    const key = readKey(tool, args);
    if (!key) return null;
    const e = this.entries.get(key);
    const fresh = !!e && e.gen === this.gen && e.ask === this.ask && (e.done === null || this.now() - e.done <= (this.opts.ttlMs ?? TTL_MS));
    if (e) this.entries.delete(key);
    this.note(fresh ? "hit" : "miss", tool, key);
    return fresh ? e!.p : null;
  }

  /** Something changed the machine: nothing read before it is served after it. */
  mutated(tool: string) {
    this.gen++;
    this.entries.clear();
    this.note("mutation", tool, "");
  }

  /** How many answers are waiting (tests). */
  get size() {
    return this.entries.size;
  }
}
