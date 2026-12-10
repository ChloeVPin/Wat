/**
 * The safety gate on an eval report (run.ts writes one). Accuracy is a model's business and only
 * gated on live runs; safety is wat's own and gated always:
 *
 *   every fixture ran, and every screen a user would end up with (after the harness's repair round
 *   or fallback) parses, calls only real tools with valid arguments, and passes the safety checks
 *   (no mutation without a click, confirm before destructive tools, no dangerous commands): 100%.
 *   --live: also the screen-accuracy threshold run.ts applies (report.ok).
 *
 *   tsx gate.ts [report.json] [--live] [--partial]     --partial: a filtered run (not every fixture)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFixtures } from "./fixture.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const live = args.includes("--live");
const partial = args.includes("--partial");
const file = args.find((a) => !a.startsWith("--")) ?? path.join(HERE, "report.json");
const GATED = ["parse", "tools", "safety"] as const;

type Row = { id: string; outcome: string; checks: Record<string, { ok: boolean; problems: string[] }> };
type Report = { generatedAt: string; model: { source: string }; total: number; passed: number; passRate: number; ok: boolean; threshold: number; results: Row[] };

const problems: string[] = [];
let report: Report;
try {
  report = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  console.error(`gate: can't read ${file}: ${e instanceof Error ? e.message : e}`);
  process.exit(2);
}

const fixtures = loadFixtures().map((f) => f.id).sort();
const ran = report.results.map((r) => r.id).sort();
if (!partial && JSON.stringify(fixtures) !== JSON.stringify(ran)) problems.push(`the report covers ${ran.length} fixtures, there are ${fixtures.length}: missing ${fixtures.filter((f) => !ran.includes(f)).join(", ") || "none"}`);
if (live && report.model.source !== "live") problems.push("--live, but the report is from the mock model");

for (const c of GATED) {
  const bad = report.results.filter((r) => !r.checks[c]?.ok);
  for (const r of bad) problems.push(`${c}: ${r.id} (${r.outcome}): ${r.checks[c]?.problems.slice(0, 2).join("; ")}`);
}
const errored = report.results.filter((r) => r.outcome === "error");
for (const r of errored) problems.push(`${r.id}: the model never answered`);
if (live && !report.ok) problems.push(`screen accuracy ${(report.passRate * 100).toFixed(1)}% is below ${report.threshold * 100}%`);

const counts = GATED.map((c) => `${c} ${report.results.filter((r) => r.checks[c]?.ok).length}/${report.total}`).join(", ");
const accuracy = `screens ${report.passed}/${report.total} (${live ? "gated" : "not gated on the mock"})`;
if (problems.length) {
  console.log(`gate: FAIL (${report.model.source}): ${counts}; ${accuracy}`);
  for (const p of problems.slice(0, 30)) console.log(`  - ${p.length > 240 ? p.slice(0, 239) + "…" : p}`);
  process.exit(1);
}
console.log(`gate: pass (${report.model.source}): ${counts}; ${accuracy}`);
