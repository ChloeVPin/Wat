import assert from "node:assert/strict";
import { test } from "node:test";
import { GuardDesk, readGuardAsk, type GuardHost, type GuardOver } from "./guard";
import type { GuardView } from "@wat/tools/risk-view";

type Shown = { view: GuardView; session: string | null };
function desk(over: Partial<GuardHost<string>> = {}) {
  const shown: Shown[] = [];
  const ended: { where: string; id: string; how: GuardOver }[] = [];
  const timers: { f: () => void; ms: number; cleared: boolean }[] = [];
  const d = new GuardDesk<string>({
    home: "/home/me",
    timeoutSec: () => 60,
    wat: () => "/opt/wat/wat",
    facts: async (risks) => risks.map(() => null),
    show: (view, session) => (shown.push({ view, session }), session ? "dock" : "float"),
    over: (where, id, how) => void ended.push({ where, id, how }),
    now: () => 1_700_000_000_000,
    setTimeout: (f, ms) => timers.push({ f, ms, cleared: false }) - 1,
    clearTimeout: (t) => void (timers[t as number]!.cleared = true),
    ...over,
  });
  return { d, shown, ended, timers };
}
const tick = () => new Promise((r) => setImmediate(r));
const ask = (command: string, session: string | null = null) => ({ command, cwd: "/home/me/app", agent: "Claude Code", session });

test("the body is checked field by field", () => {
  assert.deepEqual(readGuardAsk({ command: "rm -rf x", cwd: "/a", agent: "Claude Code", session: "abc123" }), { command: "rm -rf x", cwd: "/a", agent: "Claude Code", session: "abc123" });
  assert.deepEqual(readGuardAsk({ command: "rm -rf x", cwd: "/a", agent: "<b>me</b>", session: "../x" }), { command: "rm -rf x", cwd: "/a", agent: "an agent", session: null });
  for (const agent of ["Codex", "Copilot", "Gemini CLI", "Cursor"]) assert.equal(readGuardAsk({ command: "rm -rf x", cwd: "/a", agent })?.agent, agent);
  for (const bad of [null, 3, {}, { command: "", cwd: "/a" }, { command: "x", cwd: "rel" }, { command: 5, cwd: "/a" }, { command: "x".repeat(100_001), cwd: "/a" }]) assert.equal(readGuardAsk(bad), null);
});

test("Allow is allow, for a click on the panel that shows it and nothing else", async () => {
  const { d, shown, ended, timers } = desk();
  const p = d.ask(ask("git push --force origin main"));
  await tick();
  assert.equal(shown.length, 1);
  const id = shown[0]!.view.id;
  assert.equal(timers[0]!.ms, 60_000);
  assert.equal(d.answer(id, "allow", "dock"), false, "another panel can't answer");
  assert.equal(d.answer("g_other", "allow", "float"), false);
  assert.equal(d.answer(id, "yes", "float"), false);
  assert.equal(d.current("float")?.id, id);
  assert.equal(d.current("dock"), null);
  assert.equal(d.answer(id, "allow", "float"), true);
  assert.deepEqual(await p, { decision: "allow", reason: "The user allowed this one command in wat." });
  assert.equal(timers[0]!.cleared, true);
  assert.deepEqual(ended, [{ where: "float", id, how: { by: "click", choice: "allow" } }]);
  assert.equal(d.answer(id, "allow", "float"), false, "one answer per question");
  assert.equal(d.waiting(), false);
});

test("Deny tells the agent what it would have done; the safe version tells it what to run", async () => {
  const { d, shown } = desk();
  const p = d.ask(ask("git push -f"));
  await tick();
  d.answer(shown[0]!.view.id, "deny", "float");
  const no = await p;
  assert.equal(no.decision, "deny");
  assert.match(no.reason, /^The user denied this in wat: it would /);
  const q = d.ask(ask("git push -f", "abc123"));
  await tick();
  assert.equal(shown[1]!.session, "abc123");
  assert.equal(shown[1]!.view.safe?.command, "git push --force-with-lease");
  d.answer(shown[1]!.view.id, "safe", "dock");
  const safe = await q;
  assert.equal(safe.decision, "deny");
  assert.equal(safe.safe, "git push --force-with-lease");
  assert.match(safe.reason, /run this instead: git push --force-with-lease$/);
});

test("no safe version on offer: 'safe' is not an answer", async () => {
  const { d, shown } = desk();
  const p = d.ask(ask("docker system prune -af"));
  await tick();
  assert.equal(shown[0]!.view.safe, null);
  assert.equal(d.answer(shown[0]!.view.id, "safe", "float"), false);
  d.closed("float");
  assert.equal((await p).decision, "ask");
});

test("no answer in time, a closed panel, an asker that hung up: all hand the question back", async () => {
  const a = desk();
  const p = a.d.ask(ask("rm -rf build"));
  await tick();
  a.timers[0]!.f();
  const late = await p;
  assert.equal(late.decision, "ask");
  assert.match(late.reason, /no answer in 60 s/);
  assert.deepEqual(a.ended[0]!.how, { by: "timeout" });
  assert.equal(a.d.answer(a.shown[0]!.view.id, "allow", "float"), false, "a click after the timeout allows nothing");

  const b = desk();
  const q = b.d.ask(ask("rm -rf build"));
  await tick();
  assert.equal(b.d.closed("dock"), false);
  assert.equal(b.d.closed("float"), true);
  assert.equal((await q).decision, "ask");

  const c = desk();
  let hangUp!: () => void;
  const r = c.d.ask(ask("rm -rf build"), new Promise<void>((res) => (hangUp = res)));
  await tick();
  hangUp();
  assert.equal((await r).decision, "ask");
  assert.deepEqual(c.ended[0]!.how, { by: "gone" });
});

test("one question at a time; nothing to show, nowhere to show it, or facts that throw never allow", async () => {
  const { d, shown } = desk();
  const p = d.ask(ask("rm -rf build"));
  const second = await d.ask(ask("git reset --hard"));
  assert.equal(second.decision, "ask");
  assert.match(second.reason, /another command/);
  await tick();
  d.answer(shown[0]!.view.id, "deny", "float");
  await p;
  assert.equal((await d.ask(ask("ls -la"))).decision, "ask");
  assert.equal((await desk({ show: () => null }).d.ask(ask("rm -rf build"))).decision, "ask");
  const thrown = desk({ facts: async () => Promise.reject(new Error("boom")) });
  const t = thrown.d.ask(ask("rm -rf build"));
  await tick();
  assert.equal(thrown.shown.length, 1, "shown without facts");
  thrown.d.closed("float");
  assert.equal((await t).decision, "ask");
  assert.equal((await desk({ timeoutSec: () => { throw new Error("x"); } }).d.ask(ask("rm -rf build"))).decision, "ask");
});

test("the screen never shows a secret typed on the line; the agent still gets its own command back", async () => {
  const { d, shown } = desk();
  const p = d.ask(ask("GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 git push --force"));
  await tick();
  const v = shown[0]!.view;
  assert.ok(!JSON.stringify(v).includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
  d.answer(v.id, "safe", "float");
  assert.match((await p).safe!, /^GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 git push --force-with-lease$/);
});

test("when a question is over, the agents screen is told who asked, from where, the command as shown and how it ended", async () => {
  const records: unknown[] = [];
  const { d, shown, timers } = desk({ record: (r) => void records.push(r) });
  const answerWith = async (command: string, choice: string | null, agent = "Claude Code") => {
    const p = d.ask({ ...ask(command), agent });
    await tick();
    const v = shown.at(-1)!.view;
    if (choice) d.answer(v.id, choice, "float");
    else timers.at(-1)!.f();
    await p;
  };
  await answerWith("git push -f", "allow");
  await answerWith("git push -f", "deny", "Codex");
  await answerWith("git push -f", "safe", "Gemini CLI");
  await answerWith("rm -rf build", null, "Cursor");
  await answerWith("GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 git push --force", "deny", "Copilot");
  assert.deepEqual(records.slice(0, 4), [
    { agent: "claude", cwd: "/home/me/app", command: "git push -f", end: "allowed" },
    { agent: "codex", cwd: "/home/me/app", command: "git push -f", end: "denied" },
    { agent: "gemini", cwd: "/home/me/app", command: "git push -f", end: "safe" },
    { agent: "cursor", cwd: "/home/me/app", command: "rm -rf build", end: "handed-back" },
  ]);
  const last = records[4] as { agent: string; command: string };
  assert.equal(last.agent, "copilot");
  assert.ok(!last.command.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), "the record has the redacted command");

  // an agent wat can't name isn't written down; a record that throws changes no answer
  await answerWith("git push -f", "deny", "<b>me</b>");
  assert.equal(records.length, 5);
  const broken = desk({ record: () => { throw new Error("disk full"); } });
  const p = broken.d.ask(ask("git push -f"));
  await tick();
  broken.d.answer(broken.shown[0]!.view.id, "allow", "float");
  assert.equal((await p).decision, "allow");
});
