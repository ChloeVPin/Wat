/** The screen harness against scripted models: gating, the one repair round, the fallback, errors and aborts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLES, type WatContext } from "@wat/library";
import { fallbackProgram, repairMessage } from "@wat/library/guard";
import { watGuard } from "@wat/library/prompt";
import { answerScreen, earlyText, forScreens, heldCallAt, screenEffort, type HarnessEvent, type StreamFn } from "./harness";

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

// ── early text: the words of a statement still being written show before its buttons do ──

/** A FixCard written with its buttons inline: the statement holds an ActionButton, so it is held until complete. */
const INLINE = `root = Screen([card])
card = FixCard("Port 3000 is taken", "Another process is already listening on 3000, so next dev could not start.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [PortOwner(owner)], [ActionButton("Kill it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(rerun)]), "primary", rerun, "Stop " + owner.project + " (pid " + owner.pid + ")?")])
owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})`;

/** Runs a script and records what the renderer had after every event, with how much of the answer had arrived. */
async function watch(script: Parameters<typeof model>[0], context: WatContext = ctx) {
  const m = model(script);
  let arrived = "";
  const stream: StreamFn = async function* (system, user, signal) {
    arrived = "";
    for await (const d of m.stream(system, user, signal)) {
      arrived += d;
      yield d;
    }
  };
  const states: Array<{ screen: string; arrived: string }> = [];
  let screen = "";
  const result = await answerScreen({
    stream, system: "SYSTEM", user: JSON.stringify(context), context, guard: watGuard(),
    emit: (e) => {
      if (e.type === "text") screen += e.delta;
      else if (e.type === "program" || e.type === "revision") screen = e.text;
      states.push({ screen, arrived });
    },
    signal: new AbortController().signal, repairMessage, fallback: fallbackProgram,
  });
  return { result, states, screen };
}

const ACTS = /ActionButton\(|UndoOption\(|Choice\(|Notice\(|OpenUrl\(|Mutation\(|Query\(|@Run|@ToAssistant/;

test("early text: a FixCard with inline buttons shows its title, cause and evidence before the statement is complete", async () => {
  const { result, states, screen } = await watch([INLINE]);
  assert.equal(result.outcome, "ok");
  assert.equal(screen.trim(), INLINE.trim());
  const cardEnd = INLINE.indexOf("\nowner =");
  const before = states.filter((s) => s.arrived.length < cardEnd);
  const last = before.at(-1)!.screen;
  assert.match(last, /FixCard\("Port 3000 is taken", "Another process is already listening on 3000, so next dev could not start\.", \["Error: listen EADDRINUSE: address already in use :::3000"\], "EADDRINUSE", \[PortOwner\(owner\)\]/);
  // Nothing that acts reached the renderer before its statement was whole.
  for (const s of before) assert.ok(!ACTS.test(s.screen), `shown before the card was complete: ${s.screen.slice(-80)}`);
  // The guard's gate alone would have shown root only, until the whole card arrived.
  const g = watGuard().gate();
  g.push(INLINE.slice(0, cardEnd - 1));
  assert.equal(g.sent, "root = Screen([card])\n");
  assert.ok(result.ms.firstPaint! <= result.ms.firstDone);
});

test("early text is what the renderer can draw: the parser finds the card's words in it", async () => {
  const { createParser } = await import("@openuidev/lang-core");
  const { watLibrary } = await import("@wat/library");
  const parser = createParser(watLibrary.toJSONSchema() as never, "Screen");
  const { states } = await watch([INLINE]);
  const cardEnd = INLINE.indexOf("\nowner =");
  const mid = states.filter((s) => s.arrived.length < cardEnd).at(-1)!.screen;
  const kid = (parser.parse(mid).root?.props as { children: Array<{ typeName: string; props: Record<string, unknown> }> }).children[0]!;
  assert.equal(kid.typeName, "FixCard");
  assert.equal(kid.props.title, "Port 3000 is taken");
  assert.deepEqual(kid.props.evidence, ["Error: listen EADDRINUSE: address already in use :::3000"]);
});

test("early text never shows a button's command: an unsafe inline button is held, withheld and repaired", async () => {
  const bad = INLINE.replace('"kill " + owner.pid + " && npm run dev"', '"rm -rf ~/code"');
  assert.notEqual(bad, INLINE);
  const { result, states, screen } = await watch([bad, GOOD]);
  assert.equal(result.outcome, "repaired");
  for (const s of states) assert.ok(!s.screen.includes("rm -rf"), "the dangerous command reached the renderer");
  // its words still showed while it streamed
  assert.ok(states.some((s) => s.screen.includes('"Port 3000 is taken"') && !s.screen.includes("ActionButton")));
  assert.ok(result.first.withheld.some((p) => /rm -r/.test(p)));
  assert.equal(screen.trim(), GOOD.trim());
});

test("early text: a Chooser's question shows before its inline choices, which wait until they are whole", async () => {
  const pick = `root = Screen([pick])
pick = Chooser("Clean up what?", [Choice("Disk space", "Stale build output and caches.", "what's eating my disk"), Choice("Old branches", "Branches already merged.", "which branches can I delete")])`;
  const { states, screen, result } = await watch([pick], EXAMPLES.find((e) => e.id === "ambiguous")!.context);
  assert.equal(result.outcome, "ok");
  assert.equal(screen.trim(), pick.trim());
  const end = pick.length;
  const mid = states.filter((s) => s.arrived.length < end - 2);
  assert.ok(mid.some((s) => s.screen.includes('Chooser("Clean up what?"')));
  for (const s of mid) assert.ok(!/Choice\(/.test(s.screen), s.screen);
});

test("early text: a Query or Mutation written inline is never shown; the text before it is", async () => {
  const inline = `root = Screen([card])
card = FixCard("Docker isn't running", "The daemon isn't reachable.", ["Cannot connect to the Docker daemon"], "Docker daemon", [PortOwner(Query("port_owner", {port: 5432}, {port: 5432}))])`;
  const { states, result } = await watch([inline, GOOD]);
  for (const s of states.filter((s) => s.screen !== GOOD.trim() + "\n" && !s.screen.startsWith(GOOD.slice(0, 40)))) assert.ok(!/Query\(/.test(s.screen), s.screen);
  assert.ok(states.some((s) => s.screen.includes(`"Docker isn't running"`)));
  assert.equal(result.outcome, "repaired");
});

test("heldCallAt: strings and complete statements are not cut points; @functions and held calls in the last statement are", () => {
  const g = watGuard();
  const text = `root = Screen([card])
kill = Mutation("process_kill", {pid: 1})
card = FixCard("Run ActionButton(x) again", "Notice(\\"tip\\") is text here", [], "", [Fact("a", "b")], [`;
  assert.equal(heldCallAt(g, text), -1);
  const withButton = text + `ActionButton("Go", "npm test", @Run(kill), "primary", kill)`;
  assert.equal(withButton.slice(heldCallAt(g, withButton)).slice(0, 13), "ActionButton(");
  const withRun = text.replace("[Fact", "[@Count(x), Fact");
  assert.equal(withRun.slice(heldCallAt(g, withRun)).slice(0, 7), "@Count(");
  const e = earlyText(g, withButton)!;
  // the complete, checked Mutation statement shows; the button being written does not
  assert.ok(e.text.endsWith("[") && !e.text.includes('ActionButton("Go"') && e.text.includes('kill = Mutation("process_kill"'));
  assert.equal(e.painted, true);
  // nothing held in the last statement: the gate shows it already
  assert.equal(earlyText(g, `root = Screen([card])\ncard = FixCard("a", "b"`), null);
});
