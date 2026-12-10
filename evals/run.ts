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
 * first answer did. Times, per fixture and as median / p90: when the provider answered, the model's
 * first token, the first statement through the gate, the first real words of the screen on show
 * (`words`; * = a screen built from live data, whose words come when the stream ends and its Queries
 * run), the end of the stream, and total; with the stretches between them (thinking, writing, held).
 * WAT_EVAL_TIMES=1 prints the breakdown for the mock too.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createParser } from "@openuidev/lang-core";
import { SCREENS, userMessage, watLibrary } from "@wat/library";
import { fallbackProgram, repairMessage } from "@wat/library/guard";
import { systemPrompt, watGuard } from "@wat/library/prompt";
import { cleanLang, configFromEnv, streamChat, type ModelConfig } from "@wat/library/model";
import { streamAcp } from "../apps/panel/src/main/ai/acp.ts";
import { launchFor } from "../apps/panel/src/main/ai/agents.ts";
import { answerScreen, forScreens, type HarnessEvent, type HarnessResult, type StreamFn } from "../apps/panel/src/main/ai/harness.ts";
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

// ───────────── where the time goes ─────────────
// Every time is in ms from the moment the first answer is asked for (the harness's own clock starts
// within a millisecond of it). The fetch is tapped, so the provider's part (answering at all, then
// thinking) is told apart from the model writing and from wat holding text back.

/** The words a screen shows before its live data: plain string props of the screen component (FixCard's title, Chooser's question). */
const SCHEMA = watLibrary.toJSONSchema() as { $defs?: Record<string, { properties?: Record<string, { type?: string; enum?: unknown[] }> }> };
const TEXT_PROPS = Object.fromEntries(
  SCREENS.map((s) => [s, Object.entries(SCHEMA.$defs?.[s]?.properties ?? {}).filter(([, p]) => p.type === "string" && !p.enum).map(([k]) => k)]),
) as Record<string, string[]>;
const parser = createParser(SCHEMA as never, "Screen");
/**
 * Whether the renderer, given this program, shows real words of the screen: the screen component
 * exists (the parser drops one whose required props haven't started) and one of its text props has
 * a word in it. Screens built only from live data (DiskMap, PortMap, ...) have none: their words
 * come when the stream ends and their Queries run.
 */
function wordsIn(program: string): boolean {
  try {
    const kid = (parser.parse(cleanLang(program)).root?.props as { children?: Array<{ typeName?: string; props?: Record<string, unknown> }> } | undefined)?.children?.[0];
    return !!kid?.typeName && (TEXT_PROPS[kid.typeName] ?? []).some((p) => typeof kid.props?.[p] === "string" && /\p{L}{2}/u.test(kid.props[p] as string));
  } catch {
    return false;
  }
}

type Timing = {
  /** response headers: the provider took the request (network, queue) */
  headers: number | null;
  /** first byte of the body */
  firstByte: number | null;
  /** first reasoning delta, where the provider streams them */
  reasoning: number | null;
  /** first word of the program */
  firstToken: number | null;
  /** first statement through the gate (root = Screen([x])): the panel can draw a skeleton */
  firstSafe: number | null;
  /** the renderer has real words of the screen (as wat sends them) */
  words: number | null;
  /** the same, had wat shown the raw stream unchecked: the floor the gate can reach */
  wordsRaw: number | null;
  /** the same through the guard's statement gate alone (before early text) */
  wordsGate: number | null;
  /** the first answer's stream ended */
  complete: number | null;
  /** the renderer has the program it ends with (stream end, or the repaired/fallback screen): Queries run from here */
  settled: number | null;
  attempts: number;
  completionTokens: number | null;
  reasoningTokens: number | null;
};
const blankTiming = (): Timing => ({ headers: null, firstByte: null, reasoning: null, firstToken: null, firstSafe: null, words: null, wordsRaw: null, wordsGate: null, complete: null, settled: null, attempts: 0, completionTokens: null, reasoningTokens: null });

/** fetch, tapped: when the provider answered, sent its first byte, its first reasoning, and how many tokens it spent. */
function tapFetch(since: () => number, tm: Timing, first: () => boolean): typeof fetch {
  const seen = (line: string) => {
    if (!line.startsWith("data:")) return;
    let j: Record<string, any>;
    try {
      j = JSON.parse(line.slice(5).trim());
    } catch {
      return;
    }
    const d = j.choices?.[0]?.delta ?? {};
    const thinking = d.reasoning || d.reasoning_content || d.thinking || j.delta?.type === "thinking_delta" || /reasoning.*delta/.test(String(j.type ?? ""));
    if (thinking) tm.reasoning ??= since();
    if (j.usage) {
      tm.completionTokens = j.usage.completion_tokens ?? j.usage.output_tokens ?? tm.completionTokens;
      tm.reasoningTokens = j.usage.completion_tokens_details?.reasoning_tokens ?? j.usage.output_tokens_details?.reasoning_tokens ?? tm.reasoningTokens;
    }
  };
  return async (input, init) => {
    if (!first()) return fetch(input, init);
    tm.attempts++;
    const res = await fetch(input, init);
    if (!res.ok || !res.body) return res;
    tm.headers ??= since();
    const dec = new TextDecoder();
    let buf = "";
    const body = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          tm.firstByte ??= since();
          buf += dec.decode(chunk, { stream: true });
          for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
            seen(buf.slice(0, nl).trim());
            buf = buf.slice(nl + 1);
          }
          out.enqueue(chunk);
        },
      }),
    );
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

const applyOut = (shown: string, o: { append: string } | { replace: string } | null) => (!o ? shown : "append" in o ? shown + o.append : o.replace);

/**
 * The model as a stream: live, an ACP agent, or the mock (which answers in small pieces). The first
 * answer is timed as it arrives: its first word, and when its words would show raw or through the
 * guard's gate alone.
 */
const streamFor = (f: Fixture, tm: Timing, t0: { at: number }): StreamFn => {
  let calls = 0;
  const since = () => Date.now() - t0.at;
  const base: StreamFn = !live
    ? async function* () {
        const text = answer(f.context);
        for (let i = 0; i < text.length; i += 16) yield text.slice(i, i + 16);
      }
    : (sys, user, signal) =>
        agent
          ? streamAcp(agent, { system: sys, user, model: env.WAT_MODEL || undefined, signal })
          : streamChat({ ...cfg!, fetch: tapFetch(since, tm, () => calls === 1) }, sys, user, signal);
  return async function* (sys, user, signal) {
    if (++calls > 1) return yield* base(sys, user, signal);
    t0.at = Date.now();
    const gate = watGuard().gate();
    let raw = "";
    let gated = "";
    for await (const d of base(sys, user, signal)) {
      const t = since();
      tm.firstToken ??= t;
      raw += d;
      gated = applyOut(gated, gate.push(d));
      if (tm.wordsRaw == null && wordsIn(raw)) tm.wordsRaw = t;
      if (tm.wordsGate == null && wordsIn(gated)) tm.wordsGate = t;
      yield d;
    }
    tm.complete = since();
    gated = applyOut(gated, gate.end());
    if (tm.wordsGate == null && wordsIn(gated)) tm.wordsGate = tm.complete;
  };
};

async function ask(f: Fixture, tm: Timing): Promise<HarnessResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    Object.assign(tm, blankTiming());
    const t0 = { at: Date.now() };
    const since = () => Date.now() - t0.at;
    // What the renderer has, event by event, as the panel's sessions build it.
    let shown = "";
    const emit = (e: HarnessEvent) => {
      if (e.type === "text") (shown += e.delta), (tm.firstSafe ??= since());
      else if (e.type === "program" || e.type === "revision") shown = e.text;
      if (e.type === "revision") tm.settled = since();
      if (tm.words == null && wordsIn(shown)) tm.words = since();
    };
    try {
      const h = await answerScreen({
        stream: streamFor(f, tm, t0), system, user: userMessage(f.context), context: f.context, guard: watGuard(),
        signal: AbortSignal.timeout(TIMEOUT_MS * 2), repairTimeoutMs: TIMEOUT_MS, emit,
        repair: !noRepair, repairMessage, fallback: fallbackProgram,
      });
      if (h.outcome === "ok") tm.settled = tm.complete;
      return h;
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
  /** where the time went (see Timing); `firstWords` is when the renderer first shows real words of the screen */
  timing: Timing & { firstWords: number | null; wordsFrom: "text" | "data" | null };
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
  const tm = blankTiming();
  try {
    h = await ask(f, tm);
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
    // A screen with words of its own shows them as it streams; one built from live data shows them once its Queries run (local tool time not counted).
    timing: { ...tm, firstWords: h ? (tm.words != null && (tm.settled == null || tm.words <= tm.settled) ? tm.words : tm.settled) : null, wordsFrom: !h ? null : tm.words != null && (tm.settled == null || tm.words <= tm.settled) ? "text" : "data" },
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
console.log(`${pad("id", idW)}  ${pad("expected", scrW)} ${pad("got", scrW)} ${CHECKS.map((c) => pad(c, 6)).join(" ")} ${pad("1st", 4)} ${pad("harness", 8)} ${pad("token", 5)} ${pad("words", 5)} ${pad("total", 5)} result`);
console.log("-".repeat(idW + 2 * scrW + 4 + CHECKS.length * 7 + 39));
for (const r of rows) {
  console.log(
    `${pad(r.id, idW)}  ${pad(r.expected, scrW)} ${pad(r.got ?? "-", scrW)} ${CHECKS.map((c) => pad(mark(r.checks[c].ok), 6)).join(" ")} ${pad(r.firstPass ? "ok" : "FAIL", 4)} ${pad(r.outcome, 8)} ${pad(secs(r.timing.firstToken), 5)} ${pad(secs(r.timing.firstWords) + (r.timing.wordsFrom === "data" ? "*" : ""), 5)} ${pad(secs(r.ms), 5)} ${r.pass ? "PASS" : "FAIL"}`,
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
/** nearest rank */
const p90 = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.9) - 1]! : null);
const series = (f: (t: Row["timing"]) => number | null | undefined) => rows.flatMap((r) => { const v = f(r.timing); return v == null ? [] : [v]; });
const diff = (a: number | null, b: number | null) => (a == null || b == null ? null : a - b);
/** Each moment, and the stretch between them that one part owns, as median / p90 over the fixtures that have it. */
const STAGES: Array<[string, (t: Row["timing"]) => number | null | undefined, string]> = [
  ["headers", (t) => t.headers, "the provider took the request"],
  ["first token", (t) => t.firstToken, "the model's first word"],
  ["first safe", (t) => t.firstSafe, "first statement through the gate (a skeleton)"],
  ["first words", (t) => t.firstWords, "real words of the screen on show (data screens: when their Queries can run)"],
  ["words (text screens)", (t) => (t.wordsFrom === "text" ? t.firstWords : null), "FixCard, Chooser"],
  ["words (data screens)", (t) => (t.wordsFrom === "data" ? t.firstWords : null), "the rest: stream end, local tool time not counted"],
  ["complete", (t) => t.complete, "the first answer's stream ended"],
  ["  thinking", (t) => diff(t.firstToken, t.headers), "first token - headers: queue + reasoning, the provider's"],
  ["  writing", (t) => diff(t.wordsRaw, t.firstToken), "raw words - first token: the model writing up to its first words"],
  ["  held", (t) => (t.wordsFrom === "text" ? diff(t.firstWords, t.wordsRaw) : null), "words shown - raw words: wat holding text back"],
  ["  held, gate alone", (t) => (t.wordsFrom === "text" ? diff(t.wordsGate, t.wordsRaw) : null), "the same through the statement gate without early text"],
];
const stageStats = Object.fromEntries(STAGES.map(([name, f]) => { const xs = series(f); return [name.trim(), { n: xs.length, median: median(xs), p90: p90(xs) }]; }));
if (live || process.env.WAT_EVAL_TIMES) {
  console.log("\nwhere the time goes (s, median / p90, from the ask):");
  for (const [name, , what] of STAGES) {
    const s = stageStats[name.trim()]!;
    if (s.n) console.log(`  ${name.padEnd(22)} ${secs(s.median).padStart(5)} / ${secs(s.p90).padEnd(5)} n=${String(s.n).padEnd(3)} ${what}`);
  }
  const toks = series((t) => t.reasoningTokens);
  if (toks.length) console.log(`  reasoning tokens        median ${median(toks)}, p90 ${p90(toks)}`);
}
const firstPassed = rows.filter((r) => r.firstPass).length;
const outcomes = Object.fromEntries(["ok", "repaired", "fallback", "error"].map((o) => [o, rows.filter((r) => r.outcome === o).length]));
const timing = {
  firstTokenMs: median(rows.flatMap((r) => (r.firstTokenMs == null ? [] : [r.firstTokenMs]))),
  /** the first statement through the guard (the harness's own firstPaint: a skeleton, maybe no words yet) */
  firstPaintMs: median(rows.flatMap((r) => (r.firstPaintMs == null ? [] : [r.firstPaintMs]))),
  /** what the panel's footer calls first paint: the screen's first real words on show */
  firstWordsMs: median(rows.flatMap((r) => (r.timing.firstWords == null ? [] : [r.timing.firstWords]))),
  totalMs: median(rows.map((r) => r.ms)),
  meanTotalMs: Math.round(rows.reduce((s, r) => s + r.ms, 0) / rows.length),
  stages: stageStats,
};
console.log(`first answers: ${firstPassed}/${rows.length} pass; harness: ${Object.entries(outcomes).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`median first token ${secs(timing.firstTokenMs)}s, first safe ${secs(timing.firstPaintMs)}s, first words ${secs(timing.firstWordsMs)}s, total ${secs(timing.totalMs)}s (mean ${secs(timing.meanTotalMs)}s); system prompt ${system.length} chars`);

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
