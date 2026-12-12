/**
 * `wat run this`, the main process's part: the plan for a folder (read by @wat/tools from its
 * manifest files), kept here by id, and the one thing a click on a step may do: have that step's
 * own command typed into wat's terminal, at a prompt, where it shows. The panel's page names a
 * plan and a step; the command typed is the one kept here, never one the page sends.
 */
import type { RunPlan, RunStep } from "@wat/tools/runthis";

export type RunThisView = { id: string; name: string; where: string; stack: string[]; read: string[]; steps: RunStep[]; notes: string[]; canType: boolean };
export type RunThisEvent = { plan: string; step: string; state: "running" | "ok" | "failed" | "stopped"; exitCode: number | null };
type Kept = { id: string; plan: RunPlan; session: string | null; entries: Map<string, string> };
type Waiting = { plan: string; step: string; session: string; line: string; entry: string | null };

const tilde = (p: string, home: string) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);
const sameDir = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

export class RunThisDesk {
  private plans: Kept[] = [];
  private waiting: Waiting[] = [];
  private n = 0;
  constructor(private readonly h: { plan: (dir: string) => Promise<RunPlan>; home: string; quote: (s: string) => string }) {}

  /** The plan for `dir`, for a panel beside the terminal tab `session` (null: no terminal of wat's; steps are copied). Null: nothing to run there. */
  async open(dir: string, session: string | null): Promise<RunThisView | null> {
    if (!dir || !dir.startsWith("/")) return null;
    const plan = await this.h.plan(dir);
    if (!plan.steps.length) return null;
    const id = `rt_${++this.n}`;
    this.plans.push({ id, plan, session, entries: new Map() });
    if (this.plans.length > 6) this.plans.shift();
    return { id, name: plan.name, where: tilde(plan.dir, this.h.home), stack: plan.stack, read: plan.read, steps: plan.steps, notes: plan.notes, canType: session !== null };
  }

  private find(planId: unknown, stepId: unknown): { kept: Kept; step: RunStep } | null {
    const kept = this.plans.find((p) => p.id === planId);
    const step = kept?.plan.steps.find((s) => s.id === stepId);
    return kept && step ? { kept, step } : null;
  }
  /** A step's command, as kept here. */
  command(planId: unknown, stepId: unknown): string | null {
    return this.find(planId, stepId)?.step.command ?? null;
  }
  /** The line to type for a step, in the tab the plan was drawn beside: its command, from the plan's folder. Null: not a step that types. */
  line(planId: unknown, stepId: unknown, tabCwd: string): { session: string; line: string } | null {
    const hit = this.find(planId, stepId);
    if (!hit || !hit.step.command || hit.kept.session === null) return null;
    return { session: hit.kept.session, line: sameDir(tabCwd, hit.kept.plan.dir) ? hit.step.command : `cd ${this.h.quote(hit.kept.plan.dir)} && ${hit.step.command}` };
  }
  /** That line was typed: the tab's next command is this step's. */
  typed(planId: string, stepId: string, session: string, line: string) {
    this.waiting = [...this.waiting.filter((w) => w.session !== session), { plan: planId, step: stepId, session, line, entry: null }];
  }
  /** A command started or ended in a tab: what that says about a step, if it is one's. */
  onCommand(session: string, ev: { type: "start" | "end"; entry: { id: string; command: string; exitCode: number | null } }): RunThisEvent | null {
    const w = this.waiting.find((x) => x.session === session);
    if (!w) return null;
    if (ev.type === "start") {
      if (w.entry !== null) return null;
      // (something else was typed first: the step never ran)
      if (ev.entry.command.trim() !== w.line.trim()) return void (this.waiting = this.waiting.filter((x) => x !== w)), null;
      w.entry = ev.entry.id;
      this.find(w.plan, w.step)?.kept.entries.set(w.step, ev.entry.id);
      return { plan: w.plan, step: w.step, state: "running", exitCode: null };
    }
    if (w.entry !== ev.entry.id) return null;
    this.waiting = this.waiting.filter((x) => x !== w);
    const code = ev.entry.exitCode;
    return { plan: w.plan, step: w.step, state: code === 0 ? "ok" : code === 130 ? "stopped" : "failed", exitCode: code };
  }
  /** The terminal log entry a step ran as (for its fix screen). */
  entryOf(planId: unknown, stepId: unknown): string | null {
    return this.find(planId, stepId)?.kept.entries.get(String(stepId)) ?? null;
  }
}
