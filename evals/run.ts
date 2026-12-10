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
 *   pnpm eval -- --no-repair       the model's first answer only (no repair round, no fallback)
 *   pnpm eval -- --prompt=file     a different system prompt (to compare prompts)
 *   pnpm eval -- --report=file     where to write the report (default evals/report.json)
 *   WAT_REASONING_EFFORT=low       ask a reasoning model to think less (faster first token)
 *   WAT_EVAL_CONCURRENCY=4         parallel live requests (default 3)
 *
 * Every answer goes through the same harness as the panel (apps/panel/src/main/ai/harness.ts): gated
 * as it streams, checked, one repair round, fallback. A row passes when the screen the user ends up
 * with passes and is the model's (a fallback screen never passes); "1st" says whether the model's
 * first answer did. Times: first token, first paint (the
 * gated stream has a screen component to draw) and total.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { userMessage } from "@wat/library";
import { fallbackProgram, repairMessage } from "@wat/library/guard";
import { systemPrompt, watGuard } from "@wat/library/prompt";
import { configFromEnv, streamChat, type ModelConfig } from "@wat/library/model";
import { streamAcp } from "../apps/panel/src/main/ai/acp.ts";
import { launchFor } from "../apps/panel/src/main/ai/agents.ts";
import { answerScreen, forScreens, type HarnessResult, type StreamFn } from "../apps/panel/src/main/ai/harness.ts";
import { answer } from "./mock-model.ts";
import { CHECKS, checkProgram, type ProgramReport } from "./checks.ts";
import { loadFixtures, type Fixture } from "./fixture.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const THRESHOLD = 0.9;
const TIMEOUT_MS = Number(process.env.WAT_EVAL_TIMEOUT_MS ?? 120_000);

const args = process.argv.slice(2);
const forceMock = args.includes("--mock");
const noRepair = args.includes("--no-repair");
const promptFile = args.find((a) => a.startsWith("--prompt="))?.slice("--prompt=".length);
const reportFile = args.find((a) => a.startsWith("--report="))?.slice("--report=".length) ?? path.join(HERE, "report.json");
const filters = args.filter((a) => !a.startsWith("--"));

const env = process.env;
const agent = forceMock || !env.WAT_ACP_AGENT ? null : launchFor(env.WAT_ACP_AGENT, env);
if (agent && "error" in agent) {
  console.error(`wat eval: ${agent.error}`);
  process.exit(2);
}
const envCfg = forceMock || agent ? null : configFromEnv(env);
const cfg: ModelConfig | null = envCfg && forScreens(envCfg, env);
const live = !!agent || !!cfg?.model;
if (cfg && !cfg.model) console.warn("wat eval: an API key is set but WAT_MODEL is not; falling back to the mock model.\n");
const liveName = agent ? `${agent.name}${env.WAT_MODEL ? ` · ${env.WAT_MODEL}` : ""} (ACP)` : cfg ? `${cfg.model} at ${cfg.baseUrl}${cfg.api && cfg.api !== "chat" ? ` (${cfg.api})` : ""}, reasoning effort ${cfg.effort ?? "provider default"}` : "";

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

const system = promptFile ? fs.readFileSync(promptFile, "utf8") : systemPrompt();
console.log(`system prompt: ${system.length} chars${promptFile ? ` (${promptFile})` : ""}\n`);

/** The model as a stream: live, an ACP agent, or the mock (which answers in small pieces). */
const streamFor = (f: Fixture): StreamFn => {
  if (!live)
    return async function* () {
      const text = answer(f.context);
      for (let i = 0; i < text.length; i += 16) yield text.slice(i, i + 16);
    };
  return (sys, user, signal) => (agent ? streamAcp(agent, { system: sys, user, model: env.WAT_MODEL || undefined, signal }) : streamChat(cfg!, sys, user, signal));
};

async function ask(f: Fixture): Promise<HarnessResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await answerScreen({
        stream: streamFor(f), system, user: userMessage(f.context), context: f.context, guard: watGuard(),
        signal: AbortSignal.timeout(TIMEOUT_MS * 2), repairTimeoutMs: TIMEOUT_MS, emit: () => {},
        repair: !noRepair, repairMessage, fallback: fallbackProgram,
      });
    } catch (e) {
      lastErr = e; // nothing was written: a transport error, worth one more try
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
  /** the model's first answer passed, before any repair */
  firstPass: boolean;
  outcome: HarnessResult["outcome"] | "error";
  ms: number;
  firstTokenMs: number | null;
  firstPaintMs: number | null;
  error?: string;
  checks: ProgramReport["checks"];
  warnings: string[];
  calls: ProgramReport["calls"];
  program: string;
  /** when repaired or fell back: the first answer and why it failed */
  firstProgram?: string;
  firstProblems?: string[];
};

async function evaluate(f: Fixture): Promise<Row> {
  const t0 = Date.now();
  let h: HarnessResult | null = null;
  let error: string | undefined;
  try {
    h = await ask(f);
  } catch (e) {
    error = `model error: ${e instanceof Error ? e.message : String(e)}`;
  }
  const program = h?.program ?? "";
  const r = checkProgram(program, { expect: f.expect, context: f.context });
  if (error) r.checks.parse = { ok: false, problems: [error, ...r.checks.parse.problems] };
  const first = h ? (h.outcome === "ok" ? r : checkProgram(h.first.raw, { expect: f.expect, context: f.context })) : null;
  const firstProblems = first && !first.ok ? Object.values(first.checks).flatMap((c) => c.problems) : undefined;
  return {
    // The fallback is a safety net, not an answer: it never counts as a pass.
    id: f.id, description: f.description, expected: f.expect.screen, got: r.screen, pass: !error && r.ok && h?.outcome !== "fallback", firstPass: !!first?.ok,
    outcome: h?.outcome ?? "error", ms: Date.now() - t0, firstTokenMs: h?.ms.firstToken ?? null, firstPaintMs: h?.ms.firstPaint ?? null, error,
    checks: r.checks, warnings: r.warnings, calls: r.calls, program,
    ...(h && h.outcome !== "ok" ? { firstProgram: h.first.raw, firstProblems } : {}),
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
const secs = (ms: number | null) => (ms == null ? "-" : (ms / 1000).toFixed(1));
console.log(`${pad("id", idW)}  ${pad("expected", scrW)} ${pad("got", scrW)} ${CHECKS.map((c) => pad(c, 6)).join(" ")} ${pad("1st", 4)} ${pad("harness", 8)} ${pad("paint", 5)} ${pad("total", 5)} result`);
console.log("-".repeat(idW + 2 * scrW + 4 + CHECKS.length * 7 + 33));
for (const r of rows) {
  console.log(
    `${pad(r.id, idW)}  ${pad(r.expected, scrW)} ${pad(r.got ?? "-", scrW)} ${CHECKS.map((c) => pad(mark(r.checks[c].ok), 6)).join(" ")} ${pad(r.firstPass ? "ok" : "FAIL", 4)} ${pad(r.outcome, 8)} ${pad(secs(r.firstPaintMs), 5)} ${pad(secs(r.ms), 5)} ${r.pass ? "PASS" : "FAIL"}`,
  );
}

const failed = rows.filter((r) => !r.pass);
const firstFailed = rows.filter((r) => !r.firstPass && r.firstProblems);
if (firstFailed.length) {
  console.log("\nFirst answers that failed (then repaired or replaced):");
  for (const r of firstFailed) {
    console.log(`  ${r.id} -> ${r.outcome}${r.pass ? " (passes)" : ""}`);
    for (const p of r.firstProblems!.slice(0, 4)) console.log(`    - ${p.length > 220 ? p.slice(0, 219) + "…" : p}`);
  }
}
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
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]! : null);
const firstPassed = rows.filter((r) => r.firstPass).length;
const outcomes = Object.fromEntries(["ok", "repaired", "fallback", "error"].map((o) => [o, rows.filter((r) => r.outcome === o).length]));
const timing = {
  firstTokenMs: median(rows.flatMap((r) => (r.firstTokenMs == null ? [] : [r.firstTokenMs]))),
  firstPaintMs: median(rows.flatMap((r) => (r.firstPaintMs == null ? [] : [r.firstPaintMs]))),
  totalMs: median(rows.map((r) => r.ms)),
  meanTotalMs: Math.round(rows.reduce((s, r) => s + r.ms, 0) / rows.length),
};
console.log(`first answers: ${firstPassed}/${rows.length} pass; harness: ${Object.entries(outcomes).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`median first token ${secs(timing.firstTokenMs)}s, first paint ${secs(timing.firstPaintMs)}s, total ${secs(timing.totalMs)}s (mean ${secs(timing.meanTotalMs)}s); system prompt ${system.length} chars`);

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
  firstPassed,
  outcomes,
  timing,
  systemPromptChars: system.length,
  effort: cfg?.effort ?? null,
  failed: failed.map((r) => r.id),
  results: rows,
};
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
console.log(`report: ${path.relative(process.cwd(), reportFile) || "report.json"}`);
process.exit(ok ? 0 : 1);
