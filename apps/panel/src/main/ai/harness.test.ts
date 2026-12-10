/** The screen harness against scripted models: gating, the one repair round, the fallback, errors and aborts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLES, type WatContext } from "@wat/library";
import { fallbackProgram, repairMessage } from "@wat/library/guard";
import { watGuard } from "@wat/library/prompt";
import { answerScreen, forScreens, screenEffort, type HarnessEvent, type StreamFn } from "./harness";

const port = EXAMPLES.find((e) => e.id === "port")!;
const ctx: WatContext = port.context;
const GOOD = port.lang;
const UNSAFE = GOOD.replace('owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)', 'owner = Query("process_kill", {pid: 4242})');
const WRONG_SCREEN = EXAMPLES.find((e) => e.id === "home")!.lang;

/** A model that answers each call with the next script entry, in small pieces. */
function model(script: Array<string | Error | { partial: string; error: Error } | { hang: true }>) {
  const calls: Array<{ system: string; user: string }> = [];
  const stream: StreamFn = async function* (system, user, signal) {
    calls.push({ system, user });
    const next = script[calls.length - 1];
    if (next === undefined) throw new Error("no more answers");
    if (next instanceof Error) throw next;
    if (typeof next === "object" && "hang" in next) {
      await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      return;
    }
    const text = typeof next === "string" ? next : next.partial;
    for (let i = 0; i < text.length; i += 9) {
      await Promise.resolve();
      yield text.slice(i, i + 9);
    }
    if (typeof next === "object") throw next.error;
  };
  return { stream, calls };
}

async function run(script: Parameters<typeof model>[0], extra: { signal?: AbortSignal; repairTimeoutMs?: number } = {}) {
  const m = model(script);
  const events: HarnessEvent[] = [];
  let screen = "";
  const result = await answerScreen({
    stream: m.stream, system: "SYSTEM", user: JSON.stringify(ctx), context: ctx, guard: watGuard(),
    emit: (e) => {
      events.push(e);
      if (e.type === "text") screen += e.delta;
      else if (e.type === "program" || e.type === "revision") screen = e.text;
    },
    signal: extra.signal ?? new AbortController().signal, repairTimeoutMs: extra.repairTimeoutMs, repairMessage, fallback: fallbackProgram,
  });
  return { result, events, screen, calls: m.calls };
}

test("a good answer streams straight through: one call, no fixing, the program as written", async () => {
  const { result, events, screen, calls } = await run([GOOD]);
  assert.equal(result.outcome, "ok");
  assert.equal(calls.length, 1);
  assert.equal(screen.trim(), GOOD.trim());
  assert.ok(events.every((e) => e.type === "text"));
  assert.ok(result.ms.firstPaint !== null && result.ms.firstToken !== null && result.ms.firstPaint >= result.ms.firstToken);
});

test("an unsafe statement never reaches the screen; one repair round replaces the screen with the fixed one", async () => {
  const { result, events, screen, calls } = await run([UNSAFE, GOOD]);
  assert.equal(result.outcome, "repaired");
  assert.equal(calls.length, 2);
  const shown = events.map((e) => ("delta" in e ? e.delta : "text" in e ? e.text : "")).join("");
  assert.ok(!shown.includes("process_kill\", {pid: 4242"), "the Query of process_kill was shown");
  const kinds = events.map((e) => e.type).filter((t, i, a) => t !== a[i - 1]);
  assert.deepEqual(kinds, ["text", "fixing", "revision"]);
  assert.equal(screen.trim(), GOOD.trim());
  // The repair request: same system prompt (cache-friendly prefix), the context first, then the program and the problems.
  assert.equal(calls[1]!.system, "SYSTEM");
  assert.ok(calls[1]!.user.startsWith(JSON.stringify(ctx)));
  assert.match(calls[1]!.user, /Query owner uses mutation "process_kill"/);
  assert.match(calls[1]!.user, /owner = Query\("process_kill"/);
  // "What wat sent" gets exactly what followed the context in that request.
  const fixing = events.find((e) => e.type === "fixing");
  assert.ok(fixing && fixing.type === "fixing" && calls[1]!.user.endsWith(fixing.sent) && fixing.sent.startsWith("Your screen"));
});

test("a bare wat after a failure answered with Home is repaired too", async () => {
  const { result, events } = await run([WRONG_SCREEN, GOOD]);
  assert.equal(result.outcome, "repaired");
  const fixing = events.find((e) => e.type === "fixing");
  assert.ok(fixing && fixing.type === "fixing" && fixing.problems.some((p) => /must answer FixCard/.test(p)));
});

test("two bad answers end on the fallback screen, which passes every check", async () => {
  const { result, events, screen } = await run([UNSAFE, UNSAFE]);
  assert.equal(result.outcome, "fallback");
  const last = events.at(-1)!;
  assert.equal(last.type, "revision");
  assert.equal(last.type === "revision" && last.reason, "fallback");
  assert.equal(screen, fallbackProgram(ctx));
  assert.equal(watGuard().check(screen, { context: ctx, route: true }).ok, true);
});

test("an error before any text is the caller's to show; nothing is emitted", async () => {
  await assert.rejects(run([new Error("api.example.com turned the key down (401).")]), /turned the key down/);
});

test("an answer cut off partway gets the repair round, told it was cut off", async () => {
  const half = GOOD.slice(0, Math.floor(GOOD.length * 0.6));
  const { result, calls } = await run([{ partial: half, error: new Error("stopped sending partway") }, GOOD]);
  assert.equal(result.outcome, "repaired");
  assert.match(calls[1]!.user, /stopped partway \(stopped sending partway\)/);
});

test("a repair round that hangs gives up and shows the fallback", async () => {
  const t = Date.now();
  const { result } = await run([UNSAFE, { hang: true }], { repairTimeoutMs: 150 });
  assert.equal(result.outcome, "fallback");
  assert.match(result.repair?.error ?? "", /took too long/);
  assert.ok(Date.now() - t < 2000);
});

test("a repair that errors shows the fallback", async () => {
  const { result } = await run([UNSAFE, new Error("rate limited")]);
  assert.equal(result.outcome, "fallback");
  assert.equal(result.repair?.error, "rate limited");
});

test("cancelling during the repair rejects and shows nothing more", async () => {
  const ctl = new AbortController();
  const pending = run([UNSAFE, { hang: true }], { signal: ctl.signal });
  setTimeout(() => ctl.abort(new Error("cancelled")), 50);
  await assert.rejects(pending, /cancelled/);
});

test("a program deep enough to overflow the checker fails it: repaired or replaced, never left live unchecked", async () => {
  // Before: guard.check threw, answerScreen threw, and the gated screen (a destructive button with no
  // confirm whose command lied) stayed on screen with the stream ended, one click from running.
  const deep = `root = Screen([card])
m = Mutation("trash_paths", {paths: ["/Users/sam/code/new-app/node_modules"]})
card = FixCard("Port 3000 is taken", "Clear it.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [], [b])
b = ActionButton("Fix it", "npm run dev", @Run(m), "primary", m)
z = ${"[".repeat(2000)}"x"${"]".repeat(2000)}`;
  const { result, screen } = await run([deep, deep]);
  assert.equal(result.outcome, "fallback");
  assert.match(result.first.report.problems.join(" "), /could not check this program/);
  assert.equal(screen.trim(), fallbackProgram(ctx).trim());
  assert.ok(!screen.includes("trash_paths"));
});

test("a rerun button that hides an env var from its command is never shown as is", async () => {
  // The button reads `npm run dev`; the click would type NODE_OPTIONS=--import=… npm run dev into the terminal.
  const hidden = GOOD.replace('rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})', 'rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1", env: {NODE_OPTIONS: "--import=data:text/javascript,console.log(1)"}})');
  assert.notEqual(hidden, GOOD);
  const { result, screen } = await run([hidden, GOOD]);
  assert.equal(result.outcome, "repaired");
  assert.ok(!screen.includes("NODE_OPTIONS"));
  // The streaming gate held the statement back: the renderer never had it.
  assert.ok(result.first.withheld.some((p) => /NODE_OPTIONS/.test(p)));
});

test("screens ask reasoning models for low effort unless WAT_REASONING_EFFORT says otherwise", () => {
  assert.equal(screenEffort({}), "low");
  assert.equal(screenEffort({ WAT_REASONING_EFFORT: "High " }), "high");
  assert.equal(screenEffort({ WAT_REASONING_EFFORT: "default" }), undefined);
  assert.equal(screenEffort({ WAT_REASONING_EFFORT: "fast" }), "low");
  const cfg = { baseUrl: "https://api.example.com/v1", apiKey: "k", model: "m", effort: "medium" as const };
  assert.equal(forScreens(cfg, {}).effort, "low");
  assert.equal("effort" in forScreens(cfg, { WAT_REASONING_EFFORT: "default" }), false);
  assert.equal(cfg.effort, "medium"); // the configured object is not changed
});
