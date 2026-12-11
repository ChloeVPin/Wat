/**
 * Reads wat starts the moment it is asked, while the model is still thinking (a reasoning model can
 * take half a minute before its first word): the reads the screen it is most likely to get will
 * make once its program is whole. Only reads, never a mutation, and only with arguments the context
 * itself gives (the port in the error, the repo of the folder it was asked in, the last workday).
 * The screen's own Query then gets the answer that is already in instead of starting the read then,
 * and the first frame says what came back ("old-landing (node · pid 18059) is on :3000").
 *
 * Nothing here changes what the model is sent: the plan is made from the context once it is built,
 * and an answer only ever goes to the screen, as the answer to a read it asked for, and to the
 * first frame.
 *
 * Pure TypeScript, no Node and no DOM: the desktop app's main process and the web demo (against
 * its simulated machine) plan and cache with the same code.
 *
 * The cache is keyed by tool and canonical arguments (checked the way every call is, so defaults
 * are filled in and key order doesn't matter). An answer is served once, to the first read that
 * asks for it, within 15 s of arriving and only for the ask it was made for; a read asked while
 * the prefetch is still out joins it. A read that failed is never served. Any mutation clears all
 * of it, so a read after a change always goes to the machine.
 */
import { dropNullOptionals, isMutation, TOOLS, type ToolName } from "@wat/tools/specs";
import type { WatContext } from "../context";
import { deniedScript, errorPort, intentOf, missingModule, questionPort } from "./firstFacts";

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

/** Output that is about the Node version the project wants. */
export const NODE_VERSION = /\b(?:engines?|unsupported engine|node(?:\.js)? (?:version|v?\d+)|requires node|EBADENGINE)\b/i;
/** A command that runs Node or a Node package manager: its failure is a Node project's. */
const NODE_CMD = /^\s*(?:(?:[A-Z_][A-Z0-9_]*=\S*\s+)*)(?:node|npm|npx|pnpm|pnpx|yarn|bun|bunx|tsx|ts-node|nodemon|next|vite|nuxt|astro|turbo|nx)\b/;
const DOCKER = /^\s*(?:sudo\s+)?docker(?:-compose)?\b|Docker daemon|docker\.sock/i;
const PUSH = /\[rejected\]|non-fast-forward|fetch first|failed to push some refs/i;

/** The folder a path joins under, without Node's path (the web demo plans too). */
const joinPath = (dir: string, file: string) => `${dir.replace(/[\\/]+$/, "")}/${file}`;

/**
 * The reads a screen for this context most likely starts with, from the context alone. A question
 * plainly about one thing gets that screen's read; a failure gets the reads of its fix (who holds
 * the port in the error, the project's toolchain for anything Node, Docker's state, the repo for a
 * rejected push); a bare `wat` with nothing failing gets the home screen's. Anything less plain
 * gets none: a wasted read is still work on the user's machine.
 *
 * Works on a context still being gathered too (project and git not read yet): it plans what it
 * can, and a second call on the whole context adds the rest (the cache doesn't start a read twice).
 */
export function planReads(ctx: Pick<WatContext, "question" | "last" | "lastWorkday"> & Partial<Pick<WatContext, "project" | "git" | "mediaFiles" | "home">>): Planned[] {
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
      case "trash": add("trash_list", { sort: "size", limit: 50 }); break;
      case "folder": {
        const name = folderNameIn(q);
        if (name) add("folder_find", { name, withSize: /\bsize\b|\bbig\b/i.test(q), limit: 10 });
        break;
      }
      case "folderSize": {
        const p = folderPathIn(q, ctx.home, last.cwd);
        if (p) add("folder_size", { path: p, top: 8 });
        break;
      }
      case "media": {
        // only a file the question names, in the folder it was asked in
        const named = (ctx.mediaFiles ?? []).filter((f) => q.toLowerCase().includes(f.toLowerCase()));
        if (named.length === 1 && last.cwd) add("media_probe", { path: joinPath(last.cwd, named[0]!) });
        break;
      }
    }
    return out;
  }
  if (last.cmd && last.exit) {
    const output = last.output ?? "";
    const port = errorPort(output);
    if (port) add("port_owner", { port });
    // anything Node: the version it runs, the one it wants, the package manager and version managers
    if (last.cwd && (ctx.project || NODE_CMD.test(last.cmd) || NODE_VERSION.test(output) || missingModule(output))) add("toolchain", { cwd: last.cwd });
    if (DOCKER.test(last.cmd) || DOCKER.test(output)) add("docker_summary", {});
    if (PUSH.test(output) && ctx.git?.repo) add("git_status", { repo: ctx.git.repo });
    return out;
  }
  add("ports_list", {});
  add("disk_junk", {});
  add("git_branches", { mergedOnly: true });
  add("commits_since", { since: ctx.lastWorkday });
  return out;
}

/** The folder name a question asks for ("where is my invoices folder", "find the folder called invoices"). */
export function folderNameIn(question: string): string | null {
  const q = question.trim();
  const called = /\bfolder\s+(?:called|named)\s+["'`]?(.{1,80}?)["'`]?\s*$/i.exec(q);
  const before = /(?:where(?:'s| is)?|find|locate)\s+(?:my\s+|the\s+|a\s+)?["'`]?(.{1,80}?)["'`]?\s+folder\b/i.exec(q);
  const raw = (called?.[1] ?? before?.[1] ?? "").trim().replace(/^(?:my|the|a)\s+/i, "");
  return raw && !/[\/\0]/.test(raw) && raw.length <= 80 ? raw : null;
}

/** The absolute path a size question names, expanding ~ when the context knows home; "this folder" means the shell's cwd. */
export function folderPathIn(question: string, home?: string, cwd?: string | null): string | null {
  if (/\bthis folder\b/i.test(question)) return cwd || null;
  const m = /(^|\s)(~(?:\/[^\s,?]+)?|\/[^\s,?]+)(?=\s|[?,.]|$)/.exec(question);
  const raw = m?.[2];
  if (!raw) return null;
  if (raw.startsWith("~/")) return home ? home.replace(/\/+$/, "") + raw.slice(1) : null;
  if (raw === "~") return home ?? null;
  return raw;
}

/** What a failure's output names that wat can look at on the disk, without a tool: a missing package, a script that wouldn't run. */
export function plannedLooks(last: Pick<WatContext["last"], "cmd" | "exit" | "cwd" | "output">): { module: string | null; script: string | null } {
  if (!last.cmd || !last.exit) return { module: null, script: null };
  return { module: missingModule(last.output), script: deniedScript(last.output, last.cwd) };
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
   * not that ask's read and is not started at all. Returns the read's answer (shared with one
   * already out for the same key), or null when nothing is read.
   */
  prefetch(tool: string, args: Record<string, unknown>, read: Read, ask: string | null = this.ask): Promise<unknown> | null {
    if (isMutation(tool) || ask !== this.ask) return null;
    const key = readKey(tool, args);
    if (!key) return null;
    const had = this.entries.get(key);
    if (had) return had.p;
    const e: Entry = { ask: this.ask, gen: this.gen, p: Promise.resolve().then(() => read(args)), done: null };
    this.entries.set(key, e);
    this.note("prefetch", tool, key);
    e.p.then(
      () => void (e.done = this.now()),
      // a read that failed is not served: the screen's own read goes to the machine
      () => void (this.entries.get(key) === e && this.entries.delete(key)),
    );
    return e.p;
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

/** Tools whose reads go through `cache` first: a read prefetched for this ask is answered at once. Mutations clear it. */
export function cachedTools<T extends Record<string, Read>>(tools: T, cache: ReadCache): T {
  return Object.fromEntries(
    Object.entries(tools).map(([name, fn]) => [
      name,
      isMutation(name)
        ? async (args: Record<string, unknown>) => {
            cache.mutated(name);
            try {
              return await fn(args);
            } finally {
              cache.mutated(name);
            }
          }
        : async (args: Record<string, unknown>) => {
            const early = cache.take(name, args);
            return early ? early.catch(() => fn(args)) : fn(args);
          },
    ]),
  ) as T;
}
