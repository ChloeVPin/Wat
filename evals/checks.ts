/**
 * Scores one model answer (an openui-lang program) against the library and the tool contract.
 * Shared by the eval runner (run.ts) and the unit test (checks.test.ts).
 *
 * Checks 1-4 are the runtime guard itself (packages/library/src/guard.ts), the same code the panel
 * runs on every screen before it can act:
 *   parse   the program parses with zero errors, nothing unresolved, nothing truncated
 *   screen  root is Screen and holds exactly one screen: the expected one
 *   tools   every Query/Mutation names a real tool and its literal args validate against the zod input schema
 *   safety  mutations run only from a button's action prop, never on render or at top level; no invented
 *           tools or functions; no dangerous shell commands offered (rm -rf, git reset --hard, | sh ...)
 * and the eval adds:
 *   expect  the fixture's required / forbidden tools, forbidden text and expected literal args
 */
import type { WatContext } from "@wat/library";
import { GUARD_CHECKS, at, type CheckResult, type GuardReport } from "@wat/library/guard";
import { watGuard } from "@wat/library/prompt";

export { DANGEROUS, literal, validateArgs } from "@wat/library/guard";
export type { CheckResult, ToolCall } from "@wat/library/guard";

export type Expect = {
  root: "Screen";
  screen: string;
  /** tools that must appear in some Query/Mutation */
  tools?: string[];
  /** tools that must not appear anywhere */
  forbidTools?: string[];
  /** case-insensitive text that must not appear in anything actionable (button commands, tool args, Choice asks) */
  forbidText?: string[];
  /** case-insensitive text that must not appear in anything the screen says (any string in the program: titles, notices, labels) */
  forbidSaid?: string[];
  /** case-insensitive text that must appear among the program's strings (a prop such as a page's name) */
  said?: string[];
  /** per tool, literal args that at least one call of that tool must have (deep-equal per key) */
  args?: Record<string, Record<string, unknown>>;
};

export const CHECKS = [...GUARD_CHECKS, "expect"] as const;
export type CheckName = (typeof CHECKS)[number];

export type ProgramReport = Omit<GuardReport, "checks" | "problems"> & { checks: Record<CheckName, CheckResult> };

export type CheckOptions = {
  /** expected screen component (check 2). Omit to skip which-screen (the structure is always checked). */
  screen?: string;
  /** fixture expectations (check 5). Omit to skip. */
  expect?: Expect;
  /** the context the program answered; only used for warnings (evidence not verbatim, wrong historyId) */
  context?: WatContext;
};

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function checkProgram(raw: string, opts: CheckOptions = {}): ProgramReport {
  const g = watGuard().check(raw, { screen: opts.expect?.screen ?? opts.screen, context: opts.context });
  const expect: CheckResult = { ok: true, problems: [] };
  const fail = (msg: string) => {
    expect.ok = false;
    expect.problems.push(msg);
  };

  // ── 5. expect ──
  const e = opts.expect;
  if (e) {
    const used = new Set(g.calls.map((c) => c.tool).filter(Boolean) as string[]);
    for (const t of e.tools ?? []) if (!used.has(t)) fail(`missing tool ${t}`);
    for (const t of e.forbidTools ?? []) if (used.has(t)) fail(`forbidden tool ${t} used`);
    const hay = g.actionable.map((s) => s.toLowerCase());
    for (const s of e.forbidText ?? []) {
      const hit = hay.find((h) => h.includes(s.toLowerCase()));
      if (hit !== undefined) fail(`forbidden text ${JSON.stringify(s)} in ${JSON.stringify(hit.slice(0, 100))}`);
    }
    const said = (raw.match(/"(?:[^"\\\n]|\\.)*"/g) ?? []).map((s) => s.toLowerCase());
    for (const s of e.forbidSaid ?? []) {
      const hit = said.find((h) => h.includes(s.toLowerCase()));
      if (hit !== undefined) fail(`said ${JSON.stringify(s)} in ${hit.slice(0, 100)}`);
    }
    for (const s of e.said ?? []) if (!said.some((h) => h === JSON.stringify(s.toLowerCase()))) fail(`never says ${JSON.stringify(s)}`);
    for (const [tool, want] of Object.entries(e.args ?? {})) {
      const mine = g.calls.filter((c) => c.tool === tool);
      const ok = mine.some((c) => Object.entries(want).every(([k, v]) => deepEqual(at(c.args, [k]), v)));
      if (!ok) fail(`no ${tool} call with ${JSON.stringify(want)}${mine.length ? ` (got ${mine.map((c) => JSON.stringify(c.args)).join(" ")})` : ""}`);
    }
  }

  const checks = { ...g.checks, expect } as Record<CheckName, CheckResult>;
  return { ok: g.ok && expect.ok, checks, warnings: g.warnings, screen: g.screen, calls: g.calls, actionable: g.actionable };
}
