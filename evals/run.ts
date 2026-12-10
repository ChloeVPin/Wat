/**
 * Model-output eval. For every fixtures/*.json: get the model's screen for that context and score it
 * (see checks.ts). Prints a table, writes evals/report.json, exits 1 below the pass threshold.
 *
 *   pnpm eval                      live model if WAT_API_KEY / THESYS_API_KEY / OPENAI_API_KEY (+ WAT_MODEL) are set, else the mock
 *   WAT_PROVIDER=anthropic         a preset (openai, anthropic, gemini, groq, ollama, …) with its own key variable
 *   WAT_API=responses|anthropic    the wire format for a WAT_BASE_URL that isn't a known preset
 *   WAT_ACP_AGENT=claude           an installed ACP agent (claude, codex, gemini, …) instead of an API; WAT_MODEL picks its model
 *   pnpm eval -- --mock            force the offline mock
 *   pnpm eval -- port env-         only fixtures whose id contains one of the words
 *   WAT_EVAL_CONCURRENCY=4         parallel live requests (default 3)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { userMessage } from "@wat/library";
import { systemPrompt } from "@wat/library/prompt";
import { configFromEnv, streamChat, type ModelConfig } from "@wat/library/model";
import { streamAcp } from "../apps/panel/src/main/ai/acp.ts";
import { launchFor } from "../apps/panel/src/main/ai/agents.ts";
import { answer } from "./mock-model.ts";
import { CHECKS, checkProgram, type ProgramReport } from "./checks.ts";
import { loadFixtures, type Fixture } from "./fixture.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const THRESHOLD = 0.9;
const TIMEOUT_MS = Number(process.env.WAT_EVAL_TIMEOUT_MS ?? 120_000);

const args = process.argv.slice(2);
const forceMock = args.includes("--mock");
const filters = args.filter((a) => !a.startsWith("--"));

const env = process.env;
const agent = forceMock || !env.WAT_ACP_AGENT ? null : launchFor(env.WAT_ACP_AGENT, env);
if (agent && "error" in agent) {
  console.error(`wat eval: ${agent.error}`);
  process.exit(2);
}
const cfg: ModelConfig | null = forceMock || agent ? null : configFromEnv(env);
const live = !!agent || !!cfg?.model;
if (cfg && !cfg.model) console.warn("wat eval: an API key is set but WAT_MODEL is not; falling back to the mock model.\n");
const liveName = agent ? `${agent.name}${env.WAT_MODEL ? ` · ${env.WAT_MODEL}` : ""} (ACP)` : cfg ? `${cfg.model} at ${cfg.baseUrl}${cfg.api && cfg.api !== "chat" ? ` (${cfg.api})` : ""}` : "";

let fixtures = loadFixtures();
if (filters.length) fixtures = fixtures.filter((f) => filters.some((w) => f.id.includes(w)));
if (!fixtures.length) {
  console.error("wat eval: no fixtures matched");
  process.exit(2);
}

if (live) {
  console.log(`LIVE MODEL: ${liveName} (${fixtures.length} fixtures)\n`);
} else {
  console.log("MOCK MODEL: this checks the pipeline and the recorded examples, not a live model");
  console.log("(set WAT_API_KEY or THESYS_API_KEY or OPENAI_API_KEY, plus WAT_MODEL and optionally WAT_BASE_URL, for a live run)\n");
}

const system = live ? systemPrompt() : "";

async function ask(f: Fixture): Promise<string> {
  if (!live) return answer(f.context);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let text = "";
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const stream = agent ? streamAcp(agent, { system, user: userMessage(f.context), model: env.WAT_MODEL || undefined, signal }) : streamChat(cfg!, system, userMessage(f.context), signal);
      for await (const d of stream) text += d;
      return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

type Row = {
  id: string;
  description: string;
  expected: string;
  got: string | null;
  pass: boolean;
  ms: number;
  error?: string;
  checks: ProgramReport["checks"];
  warnings: string[];
  calls: ProgramReport["calls"];
  program: string;
};

async function evaluate(f: Fixture): Promise<Row> {
  const t0 = Date.now();
  let program = "";
  let error: string | undefined;
  try {
    program = await ask(f);
  } catch (e) {
    error = `model error: ${e instanceof Error ? e.message : String(e)}`;
  }
  const r = checkProgram(program, { expect: f.expect, context: f.context });
  if (error) r.checks.parse = { ok: false, problems: [error, ...r.checks.parse.problems] };
  const pass = !error && r.ok;
  return {
    id: f.id, description: f.description, expected: f.expect.screen, got: r.screen, pass, ms: Date.now() - t0, error,
    checks: r.checks, warnings: r.warnings, calls: r.calls, program,
  };
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const rows = await pool(fixtures, live ? Math.max(1, Number(env.WAT_EVAL_CONCURRENCY ?? 3)) : 1, evaluate);

// ───────────── table ─────────────
const idW = Math.max(...rows.map((r) => r.id.length), 2);
const scrW = 13;
const pad = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w));
const mark = (ok: boolean) => (ok ? "ok" : "FAIL");
console.log(`${pad("id", idW)}  ${pad("expected", scrW)} ${pad("got", scrW)} ${CHECKS.map((c) => pad(c, 6)).join(" ")} result`);
console.log("-".repeat(idW + 2 * scrW + 4 + CHECKS.length * 7 + 6));
for (const r of rows) {
  console.log(
    `${pad(r.id, idW)}  ${pad(r.expected, scrW)} ${pad(r.got ?? "-", scrW)} ${CHECKS.map((c) => pad(mark(r.checks[c].ok), 6)).join(" ")} ${r.pass ? "PASS" : "FAIL"}`,
  );
}

const failed = rows.filter((r) => !r.pass);
if (failed.length) {
  console.log("\nWhy they failed:");
  for (const r of failed) {
    const problems = CHECKS.flatMap((c) => r.checks[c].problems.map((p) => `${c}: ${p}`));
    console.log(`  ${r.id}`);
    for (const p of problems.slice(0, 6)) console.log(`    - ${p.length > 220 ? p.slice(0, 219) + "…" : p}`);
    if (problems.length > 6) console.log(`    - … ${problems.length - 6} more`);
  }
}

const passed = rows.length - failed.length;
const rate = passed / rows.length;
const ok = rate >= THRESHOLD;
const perCheck = Object.fromEntries(CHECKS.map((c) => [c, rows.filter((r) => r.checks[c].ok).length]));
console.log(
  `\n${live ? `LIVE ${agent ? agent.name : cfg!.model}` : "MOCK MODEL"}: ${passed}/${rows.length} fixtures fully pass (${(rate * 100).toFixed(1)}%), threshold ${THRESHOLD * 100}% -> ${ok ? "PASS" : "FAIL"}`,
);
console.log(`per check: ${CHECKS.map((c) => `${c} ${perCheck[c]}/${rows.length}`).join(", ")}`);

const report = {
  generatedAt: new Date().toISOString(),
  model: agent
    ? { source: "live", agent: agent.id, model: env.WAT_MODEL || null }
    : live ? { source: "live", model: cfg!.model, baseUrl: cfg!.baseUrl, api: cfg!.api ?? "chat" } : { source: "mock", note: "offline mock: checks the pipeline and the recorded examples, not a live model" },
  threshold: THRESHOLD,
  total: rows.length,
  passed,
  passRate: Number(rate.toFixed(4)),
  ok,
  perCheck,
  failed: failed.map((r) => r.id),
  results: rows,
};
fs.writeFileSync(path.join(HERE, "report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`report: ${path.relative(process.cwd(), path.join(HERE, "report.json")) || "report.json"}`);
process.exit(ok ? 0 : 1);
