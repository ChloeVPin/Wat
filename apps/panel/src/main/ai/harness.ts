/**
 * Control over the model: how one answer becomes a screen the user can trust.
 *
 *   1. The model's program streams through the guard's gate, one statement at a time. A statement
 *      that would be unsafe (a Query of a mutation, an unknown tool, a dangerous command, an invented
 *      function) never reaches the renderer; the screen paints as soon as there is one to paint, and
 *      the words of a statement still being written show before its buttons do (early text, below).
 *   2. When the stream ends the whole program is checked (packages/library/src/guard.ts).
 *   3. If it fails, the model gets ONE repair round: its own program and the exact problems. The
 *      corrected program is checked in full before the renderer sees any of it, then replaces the
 *      first screen as a revision (the panel rubs the old one out and draws the new one).
 *   4. If that fails too, a fallback screen built only from the context and fixed text.
 *
 * Never a blank or broken screen. Pure TypeScript with type-only imports: the panel's main process,
 * the web demo's live route (an edge function) and the evals all run this same code.
 */
import type { WatContext } from "@wat/library";
import type { Guard, GuardReport } from "@wat/library/guard";
import type { Effort, ModelConfig } from "@wat/library/model";

/**
 * How long a reasoning model thinks before it writes a screen. On the eval set "low" kept every fixture
 * passing and cut the median time to first paint about four times against the provider's default, so
 * screens ask for it. "minimal", run side by side with it, was no faster (as many reasoning tokens) and
 * got two first answers wrong; thinking budgets in the request were ignored. WAT_REASONING_EFFORT
 * overrides it (minimal, low, medium, high; "default" sends nothing). A provider that refuses the
 * field is learned once and not sent it again (model.ts).
 */
export function screenEffort(env: Record<string, string | undefined>): Effort | undefined {
  const v = env.WAT_REASONING_EFFORT?.trim().toLowerCase();
  if (v === "default") return undefined;
  return v === "minimal" || v === "low" || v === "medium" || v === "high" ? v : "low";
}

/** The model config for writing a screen: the configured one, with the screen's reasoning effort. */
export function forScreens(cfg: ModelConfig, env: Record<string, string | undefined>): ModelConfig {
  const { effort: _, ...rest } = cfg;
  const effort = screenEffort(env);
  return effort ? { ...rest, effort } : rest;
}

export type HarnessEvent =
  /** more of the (gated) program */
  | { type: "text"; delta: string }
  /** replace the program text the renderer has (a statement it was shown is now held back) */
  | { type: "program"; text: string }
  /** the first screen failed its checks; a corrected one is being written. `sent` is what goes back to
   *  the model after the context it already saw (its screen and the problems), for "What wat sent". */
  | { type: "fixing"; problems: string[]; sent: string }
  /** the screen to show instead, complete and checked */
  | { type: "revision"; text: string; reason: "repair" | "fallback" };

export type Outcome = "ok" | "repaired" | "fallback";

export type HarnessResult = {
  outcome: Outcome;
  /** the program the renderer ends with */
  program: string;
  first: { raw: string; report: GuardReport; withheld: string[]; cut: string | null };
  repair: { raw: string; report: GuardReport | null; error: string | null } | null;
  /** from the call: the model's first word, the first text the renderer got, the first time it had a screen component, the first answer done, all done */
  ms: { firstToken: number | null; firstText: number | null; firstPaint: number | null; firstDone: number; total: number };
};

export type StreamFn = (system: string, user: string, signal: AbortSignal) => AsyncIterable<string>;

export type HarnessOptions = {
  stream: StreamFn;
  system: string;
  /** the user message exactly as sent (the redacted context JSON) */
  user: string;
  context: WatContext;
  guard: Guard;
  emit: (e: HarnessEvent) => void;
  signal: AbortSignal;
  /** run the repair round (default true) */
  repair?: boolean;
  /** the repair round gives up after this long and the fallback is shown (default 90 s) */
  repairTimeoutMs?: number;
  /** builds the user message for the repair round (guard.ts repairMessage) */
  repairMessage: (user: string, program: string, problems: string[]) => string;
  /** the screen when both attempts fail (guard.ts fallbackProgram) */
  fallback: (ctx: WatContext) => string;
  now?: () => number;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ───────────────────────── early text ─────────────────────────
//
// The guard's gate shows a statement while it streams only until it calls something that acts or
// offers a command (a Query, Mutation, button, Notice, Choice, link or @function); from there the
// whole statement waits until it is complete and checked. A screen written with its buttons inline,
// FixCard("Port 3000 is taken", ..., [ActionButton(...)]), would then show nothing more of itself
// until its last argument arrives, though its title, cause and evidence are plain words.
//
// Early text shows those words: exactly what the guard's own gate would show had the model's stream
// stopped just before the first such call in the statement still streaming. Whether a call is one the
// gate holds is asked of the gate itself, and the text is put through a fresh gate before it is
// shown, so nothing reaches the renderer that the gate would not show, and no Query, Mutation,
// button, action or command arrives before its whole statement has passed the guard.

/** Which calls the guard's gate holds a streaming statement for, asked of the gate itself (and remembered). */
const heldCalls = new WeakMap<Guard, Map<string, boolean>>();
function holds(guard: Guard, name: string): boolean {
  if (name.startsWith("@")) return true; // a function call: never shown before it is checked
  let known = heldCalls.get(guard);
  if (!known) heldCalls.set(guard, (known = new Map()));
  let held = known.get(name);
  if (held === undefined) {
    const g = guard.gate();
    g.push(`probe = ${name}(`);
    held = !g.sent;
    known.set(name, held);
  }
  return held;
}

/**
 * Where the statement still streaming at the end of `text` (a cleaned program) first calls something
 * the gate holds, or -1. Strings are skipped; a statement starts on a line that begins `name =` at
 * bracket depth 0, as the parser splits them.
 */
export function heldCallAt(guard: Guard, text: string): number {
  let depth = 0;
  let last = 0;
  const calls: Array<[number, string]> = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i]!;
    if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      i++;
      continue;
    }
    if (c === "\n") {
      if (depth <= 0 && /^[ \t]*\$?[A-Za-z_][\w$]*[ \t]*=(?!=)/.test(text.slice(i + 1, i + 200))) {
        last = i + 1;
        calls.length = 0;
      }
      i++;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (/[@A-Za-z_$]/.test(c)) {
      const m = /^@?[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 80));
      if (m) {
        if (/^[ \t]*\(/.test(text.slice(i + m[0].length, i + m[0].length + 40))) calls.push([i, m[0]]);
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  for (const [at, name] of calls) if (at >= last && holds(guard, name)) return at;
  return -1;
}

/**
 * The program text to show for a raw stream while its last statement is held back for a call the
 * gate holds: the gate's own verdict on the stream cut just before that call. Null when nothing is held.
 */
export function earlyText(guard: Guard, raw: string, memo: { cut?: string; out?: { text: string; painted: boolean } } = {}): { text: string; painted: boolean } | null {
  const text = guard.clean(raw);
  const at = heldCallAt(guard, text);
  if (at < 0) return null;
  // While a held statement streams on, the cut stays where it is: judge it once.
  const cut = text.slice(0, at);
  if (memo.cut === cut && memo.out) return memo.out;
  const g = guard.gate();
  g.push(cut);
  memo.cut = cut;
  return (memo.out = { text: g.sent, painted: g.painted });
}

/** Early text is an extra: if working it out fails, the gate's own text is shown, and the stream is not disturbed. */
function safely<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

export async function answerScreen(o: HarnessOptions): Promise<HarnessResult> {
  const now = o.now ?? (() => Date.now());
  const t0 = now();
  const ms = { firstToken: null as number | null, firstText: null as number | null, firstPaint: null as number | null, firstDone: 0, total: 0 };
  const gate = o.guard.gate();
  // What the renderer has. It follows the gate (see the gate's own rules: more text is appended; a
  // statement shown in part and now held back is left as it is until the stream moves on; anything
  // else replaces), and takes early text where that goes further.
  let shown = "";
  const show = (target: string, ended: boolean) => {
    if (target === shown) return;
    if (target.startsWith(shown)) o.emit({ type: "text", delta: target.slice(shown.length) });
    else if (!ended && shown.startsWith(target)) return;
    else o.emit({ type: "program", text: target });
    shown = target;
    ms.firstText ??= now() - t0;
  };

  // ── 1. first answer, gated as it streams ──
  let cut: string | null = null;
  const memo = {};
  try {
    for await (const delta of o.stream(o.system, o.user, o.signal)) {
      if (o.signal.aborted) break;
      ms.firstToken ??= now() - t0;
      gate.push(delta);
      const early = safely(() => earlyText(o.guard, gate.raw, memo));
      const ahead = !!early && early.text.length > gate.sent.length && early.text.startsWith(gate.sent);
      show(ahead ? early!.text : gate.sent, false);
      if (gate.painted || (ahead && early!.painted)) ms.firstPaint ??= now() - t0;
    }
  } catch (e) {
    // Nothing written: the caller shows the error as it is (no key, rate limited, unreachable).
    if (o.signal.aborted || !gate.raw.trim()) throw e;
    cut = message(e);
  }
  if (o.signal.aborted) throw o.signal.reason ?? new DOMException("Aborted", "AbortError");
  gate.end();
  show(gate.sent, true);
  if (gate.painted) ms.firstPaint ??= now() - t0;
  ms.firstDone = now() - t0;

  const check = (raw: string) => o.guard.check(raw, { context: o.context, route: true });
  const report = check(gate.raw);
  const withheld = gate.withheld.flatMap((w) => w.problems);
  const first = { raw: gate.raw, report, withheld, cut };
  const done = (outcome: Outcome, program: string, repair: HarnessResult["repair"]): HarnessResult => {
    ms.total = now() - t0;
    return { outcome, program, first, repair, ms };
  };
  // A program that passes was shown in full: the gate withholds nothing a passing program has.
  if (report.ok && !withheld.length) return done("ok", gate.sent, null);

  const problems = [...(cut ? [`The answer stopped partway (${cut}); write all of it.`] : []), ...report.problems, ...(report.ok ? withheld : [])];
  const fallback = (repair: HarnessResult["repair"]) => {
    const text = o.fallback(o.context);
    o.emit({ type: "revision", text, reason: "fallback" });
    return done("fallback", text, repair);
  };
  if (o.repair === false) return fallback(null);

  // ── 2. one repair round: checked in full before the renderer sees any of it ──
  const request = o.repairMessage(o.user, o.guard.clean(gate.raw), problems);
  o.emit({ type: "fixing", problems, sent: request.startsWith(o.user) ? request.slice(o.user.length).trimStart() : request });
  const ctl = new AbortController();
  const stop = () => ctl.abort(o.signal.reason);
  o.signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(() => ctl.abort(new Error("the corrected screen took too long")), o.repairTimeoutMs ?? 90_000);
  let raw = "";
  let error: string | null = null;
  try {
    for await (const delta of o.stream(o.system, request, ctl.signal)) raw += delta;
  } catch (e) {
    error = ctl.signal.aborted && !o.signal.aborted ? message(ctl.signal.reason) : message(e);
  } finally {
    clearTimeout(timer);
    o.signal.removeEventListener("abort", stop);
  }
  if (o.signal.aborted) throw o.signal.reason ?? new DOMException("Aborted", "AbortError");
  const second = raw.trim() && !error ? check(raw) : null;
  if (second?.ok) {
    // Through a fresh gate too, so the revision is exactly what a streamed answer would have shown.
    const g = o.guard.gate();
    g.push(raw);
    g.end();
    if (!g.withheld.length) {
      o.emit({ type: "revision", text: g.sent, reason: "repair" });
      return done("repaired", g.sent, { raw, report: second, error });
    }
  }
  return fallback({ raw, report: second, error });
}
