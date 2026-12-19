/**
 * The agent guard's desk: a coding agent's hook asked (`POST /guard`, from `wat guard`) whether it
 * may run a risky command. wat reads what the command would do (read-only: git's own refs and
 * status, sizes on disk, docker's lists; never a fetch, never a file's contents), shows it in a
 * panel, and waits for a click.
 *
 *   Allow              → "allow", for that one command
 *   Deny               → "deny", with what it would have done, for the agent to read
 *   wat's version      → "deny", with the exact command to run instead (it comes back through here)
 *   no click in time, the panel closed, the agent gone, anything failing → "ask": the agent's own
 *   permission prompt decides, exactly as without wat. Nothing here ever answers "allow" by itself.
 *
 * One question at a time: a second one while the first waits is handed straight back ("ask").
 *
 * When a question on the panel is over, the host is told which agent asked, from where, the command
 * as the panel showed it and how it ended (`record`), for the agents screen's "what the guard asked
 * about today" (guardlog.ts keeps it).
 */
import path from "node:path";
import { redactCommand } from "@wat/tools/redact";
import { classify, safeVersion, type Risk, type SafeVersion } from "@wat/tools/risk";
import { guardAnswer, guardUnanswered, guardView, type GuardAnswer, type GuardChoice, type GuardView, type RiskFacts } from "@wat/tools/risk-view";
import { AGENT_HOOKS, type AgentId } from "@wat/tools/agent-hooks";

export type GuardAsk = { command: string; cwd: string; agent: string; session: string | null };

/** The names the panel may show for who is asking ("Claude Code", "Codex"…); anything else is "an agent". */
const AGENTS = new Set([...Object.values(AGENT_HOOKS).map((a) => a.name), "an agent"]);

/** The body of `POST /guard`, checked field by field; null when it isn't one. */
export function readGuardAsk(body: unknown): GuardAsk | null {
  const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof o.command !== "string" || !o.command.trim() || o.command.length > 100_000) return null;
  if (typeof o.cwd !== "string" || !path.isAbsolute(o.cwd) || o.cwd.length > 4096) return null;
  return {
    command: o.command,
    cwd: o.cwd,
    agent: typeof o.agent === "string" && AGENTS.has(o.agent) ? o.agent : "an agent",
    session: typeof o.session === "string" && /^[0-9a-f]{6,32}$/.test(o.session) ? o.session : null,
  };
}

export type GuardHost<W> = {
  home: string;
  /** seconds to wait for a click */
  timeoutSec(): number;
  /** the command that runs this wat's CLI (for "move to the Trash instead"); null when there is none */
  wat(): string | null;
  facts(risks: Risk[], cwd: string): Promise<(RiskFacts | null)[]>;
  /** put the question on a panel, without taking the keys; null when no panel could show it */
  show(view: GuardView, session: string | null): W | null;
  /** the question is over (answered, timed out, the agent went away): the panel says so */
  over(where: W, id: string, how: GuardOver): void;
  /** and, for the agents screen, what it was and how it ended (never awaited, never in the way of the answer) */
  record?(r: GuardRecord): void;
  now?(): number;
  setTimeout?(f: () => void, ms: number): unknown;
  clearTimeout?(t: unknown): void;
};
export type GuardOver = { by: "click"; choice: GuardChoice } | { by: "timeout" | "closed" | "gone" };
/** A question that was on the panel, once it is over: `agent` is the hook's id (claude, codex…). */
export type GuardRecord = { agent: AgentId; cwd: string; command: string; end: "allowed" | "denied" | "safe" | "handed-back" };
const ENDS = { allow: "allowed", deny: "denied", safe: "safe" } as const;
/** The hook's id for the name the CLI sent ("Claude Code" → claude); null for "an agent". */
export const agentIdOf = (name: string): AgentId | null => (Object.entries(AGENT_HOOKS).find(([, h]) => h.name === name)?.[0] as AgentId | undefined) ?? null;

type Pending<W> = { view: GuardView; safe: SafeVersion | null; where: W; timer: unknown; done(a: GuardAnswer): void; asked: { agent: AgentId | null; cwd: string } };

export class GuardDesk<W> {
  private pending: Pending<W> | null = null;
  private busy = false;
  private n = 0;
  constructor(private host: GuardHost<W>) {}

  /** The question waiting on this panel, for a page that loaded after it was sent. */
  current(where: W): GuardView | null {
    return this.pending && this.pending.where === where ? this.pending.view : null;
  }
  waiting(): boolean {
    return !!this.pending;
  }

  /** Ask the person. Always resolves, and with "allow" only after a click on Allow. `gone` resolves when the asker hung up. */
  async ask(req: GuardAsk, gone?: Promise<void>): Promise<GuardAnswer> {
    if (this.pending || this.busy) return guardUnanswered("busy");
    this.busy = true;
    try {
      const risks = classify(req.command);
      // (the CLI only asks about risky commands; if this wat sees none, it has nothing to show)
      if (!risks.length) return guardUnanswered("error");
      let left = false;
      void gone?.then(() => (left = true));
      const facts = await this.host.facts(risks, req.cwd).catch(() => risks.map(() => null));
      if (left) return guardUnanswered("closed");
      const safe = safeVersion(req.command, risks, { wat: this.host.wat() ?? undefined, facts });
      const timeoutSec = this.host.timeoutSec();
      const drawn = guardView({
        id: `g_${(this.host.now ?? Date.now)().toString(36)}_${++this.n}`,
        // what is shown never carries a secret typed on the line; what the agent is told to run instead does (it typed it)
        command: redactCommand(req.command).text,
        cwd: req.cwd,
        agent: req.agent,
        risks,
        facts,
        safe: safe ? { ...safe, command: redactCommand(safe.command).text } : null,
        timeoutSec,
        home: this.host.home,
        now: (this.host.now ?? Date.now)(),
      });
      const view: GuardView = { ...drawn, items: drawn.items.map((i) => ({ ...i, segment: redactCommand(i.segment).text })) };
      const where = this.host.show(view, req.session);
      if (where === null) return guardUnanswered("error");
      return await new Promise<GuardAnswer>((resolve) => {
        const p: Pending<W> = {
          view,
          safe,
          where,
          timer: (this.host.setTimeout ?? setTimeout)(() => this.end(view.id, { by: "timeout" }), timeoutSec * 1000),
          done: resolve,
          asked: { agent: agentIdOf(req.agent), cwd: req.cwd },
        };
        this.pending = p;
        void gone?.then(() => this.end(view.id, { by: "gone" }));
      });
    } catch {
      return guardUnanswered("error");
    } finally {
      this.busy = false;
    }
  }

  /** A click in the panel that shows this question. Anything else (another panel, an old id, an odd choice) changes nothing. */
  answer(id: unknown, choice: unknown, where: W): boolean {
    const p = this.pending;
    if (!p || p.view.id !== id || p.where !== where) return false;
    if (choice !== "allow" && choice !== "deny" && choice !== "safe") return false;
    if (choice === "safe" && !p.safe) return false;
    return this.end(p.view.id, { by: "click", choice });
  }

  /** The panel that shows the question was put away without an answer. */
  closed(where: W): boolean {
    const p = this.pending;
    return !!p && p.where === where && this.end(p.view.id, { by: "closed" });
  }

  private end(id: string, how: GuardOver): boolean {
    const p = this.pending;
    if (!p || p.view.id !== id) return false;
    this.pending = null;
    (this.host.clearTimeout ?? (clearTimeout as (t: unknown) => void))(p.timer);
    const answer =
      how.by === "click"
        ? // the agent gets the command as it was typed, not the redacted one on the screen
          guardAnswer({ items: p.view.items, safe: p.safe }, how.choice)
        : guardUnanswered(how.by === "timeout" ? "timeout" : "closed", p.view.timeoutSec);
    try {
      this.host.over(p.where, id, how);
    } catch {
      /* the panel went away: the answer still goes out */
    }
    try {
      if (p.asked.agent) this.host.record?.({ agent: p.asked.agent, cwd: p.asked.cwd, command: p.view.command, end: how.by === "click" ? ENDS[how.choice] : "handed-back" });
    } catch {
      /* a record that couldn't be kept changes nothing about the answer */
    }
    p.done(answer);
    return true;
  }
}
