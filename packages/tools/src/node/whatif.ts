/**
 * `what_if`: what a shell command would do if it ran in a folder, without running it. The agent
 * guard's own reading (risk.ts finds the risky parts, risk-facts.ts reads what each would touch,
 * risk-view.ts says it in words), for a person who asks before typing it: `wat if <command>`.
 */
import fs from "node:fs/promises";
import { classify } from "../risk.ts";
import { whatIfView } from "../risk-view.ts";
import { allRiskFacts, repoRoot } from "./risk-facts.ts";

export async function whatIf(a: { command: string; cwd: string }, home: string) {
  const st = await fs.stat(a.cwd).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`${a.cwd} isn't a folder on this machine.`);
  const risks = classify(a.command);
  const [facts, repo] = await Promise.all([allRiskFacts(risks, a.cwd, home), repoRoot(a.cwd)]);
  return whatIfView({ command: a.command, cwd: a.cwd, repo, risks, facts, home });
}
