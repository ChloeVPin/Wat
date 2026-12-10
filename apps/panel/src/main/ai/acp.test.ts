/** ACP client against a scripted agent: the whole flow, and every refusal. Run: pnpm --filter @wat/panel test */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AcpError, probeAcp, streamAcp } from "./acp";
import { detectAgents, launchFor, type Launch } from "./agents";

const FAKE = path.join(__dirname, "test", "fake-acp-agent.mjs");
const SYSTEM = "SYSTEM PROMPT: write OpenUI Lang.";
const USER = JSON.stringify({ last: { cmd: "npm run dev", output: "EADDRINUSE [redacted:api-key]" } });

function fake(mode: string, extra: Partial<Launch> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-acp-test-"));
  const logFile = path.join(dir, "log.jsonl");
  const launch: Launch = {
    id: "fake", name: "Fake Agent", command: process.execPath, args: [FAKE], signIn: "Run `fake login`.",
    env: { ...process.env, FAKE_ACP_MODE: mode, FAKE_ACP_LOG: logFile }, ...extra,
  };
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const received = (method: string) => log().filter((e) => e.received?.method === method).map((e) => e.received);
  return { launch, log, received, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

async function collect(gen: AsyncGenerator<string>): Promise<{ text: string; error: unknown }> {
  let text = "";
  try {
    for await (const d of gen) text += d;
    return { text, error: null };
  } catch (error) {
    return { text, error };
  }
}

const gone = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};
const pidOf = (log: any[]) => log.find((e) => e.started)?.started.pid as number;

test("streams agent_message_chunk text, nothing else, from an empty private cwd with no capabilities", async () => {
  const f = fake("ok");
  const { text, error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.equal(error, null);
  assert.equal(text, 'root = Stack([title, note])\ntitle = Title("Port 3000 is taken")\nnote = Text("old-landing is using it")\n');
  assert.ok(!text.includes("secret reasoning"), "thought chunks are not the answer");

  const [init] = f.received("initialize");
  assert.deepEqual(init.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.equal(init.params.protocolVersion, 1);

  const [ns] = f.received("session/new");
  assert.deepEqual(ns.params.mcpServers, []);
  assert.match(path.basename(ns.params.cwd), /^wat-acp-/);
  const started = f.log().find((e) => e.started).started;
  assert.equal(path.basename(started.cwd), path.basename(ns.params.cwd));
  assert.deepEqual(started.cwdEntries, [], "the agent starts in an empty directory");
  assert.ok(!fs.existsSync(ns.params.cwd), "the temp dir is removed afterwards");

  const [prompt] = f.received("session/prompt");
  const sent = prompt.params.prompt;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "text");
  assert.ok(sent[0].text.includes(SYSTEM) && sent[0].text.includes(USER), "system prompt and the redacted context, as text");
  assert.ok(gone(pidOf(f.log())), "the agent process is ended");
  f.cleanup();
});

test("a permission request is refused with reject_once, never allowed, and the turn is stopped", async () => {
  const f = fake("permission");
  const { error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.ok(error instanceof AcpError && error.kind === "tool", String(error));
  assert.match((error as Error).message, /asked to run something.*rm -rf/);
  const answer = f.log().find((e) => e.permissionAnswer)?.permissionAnswer;
  assert.deepEqual(answer, { result: { outcome: { outcome: "selected", optionId: "reject-once" } } });
  assert.equal(f.received("session/cancel").length, 1, "session/cancel sent");
  assert.ok(gone(pidOf(f.log())));
  f.cleanup();
});

test("permission without a reject_once option is answered cancelled", async () => {
  // Same script, but the client only sees allow options: patch via a wrapper agent.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-acp-test-"));
  const wrapper = path.join(dir, "agent.mjs");
  fs.writeFileSync(wrapper, fs.readFileSync(FAKE, "utf8").replace(/\{ optionId: "reject-once"[^}]*\},\n\s*\{ optionId: "reject-always"[^}]*\},/, ""));
  const f = fake("permission", { args: [wrapper] });
  await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.deepEqual(f.log().find((e) => e.permissionAnswer)?.permissionAnswer, { result: { outcome: { outcome: "cancelled" } } });
  f.cleanup();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("fs and terminal requests are never answered with data", async () => {
  const f = fake("fs");
  const { text, error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.equal(error, null);
  assert.ok(text.startsWith("root = "));
  const log = f.log();
  for (const k of ["fsAnswer", "fsWriteAnswer", "terminalAnswer"]) {
    const a = log.find((e) => e[k])?.[k];
    assert.ok(a, k);
    assert.equal(a.result, undefined, `${k} carries no result`);
    assert.equal(a.error.code, -32601);
  }
  assert.ok(!fs.existsSync("/tmp/wat-fake-owned"));
  f.cleanup();
});

test("any tool call ends the turn; think tool calls are fine", async () => {
  const f = fake("tool");
  const { error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.ok(error instanceof AcpError && error.kind === "tool");
  assert.match((error as Error).message, /own tools \(Read ~\/\.ssh\/id_rsa\)/);
  assert.equal(f.received("session/cancel").length, 1);
  assert.ok(gone(pidOf(f.log())));
  f.cleanup();

  const g = fake("think");
  const r = await collect(streamAcp(g.launch, { system: SYSTEM, user: USER }));
  assert.equal(r.error, null);
  assert.ok(r.text.startsWith("root = "));
  g.cleanup();
});

test("timeouts kill the agent: no first token, no initialize", async () => {
  const f = fake("slow");
  const t0 = Date.now();
  const { error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER, firstTokenMs: 400 }));
  assert.ok(error instanceof AcpError && error.kind === "timeout", String(error));
  assert.match((error as Error).message, /didn't start answering/);
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(f.received("session/cancel").length, 1);
  assert.ok(gone(pidOf(f.log())));
  f.cleanup();

  const h = fake("hang-init");
  const r = await collect(streamAcp(h.launch, { system: SYSTEM, user: USER, startMs: 400 }));
  assert.match(String((r.error as Error).message), /didn't start within/);
  assert.ok(gone(pidOf(h.log())));
  h.cleanup();
});

test("abort mid-stream cancels the session and kills the agent", async () => {
  const f = fake("drip");
  const ctl = new AbortController();
  let n = 0;
  let caught: unknown = null;
  try {
    for await (const _ of streamAcp(f.launch, { system: SYSTEM, user: USER, signal: ctl.signal })) {
      if (++n === 2) ctl.abort();
    }
  } catch (e) {
    caught = e;
  }
  assert.ok(caught, "abort surfaces as an error");
  assert.ok(n < 10, `stopped early (${n})`);
  assert.equal(f.received("session/cancel").length, 1);
  assert.ok(gone(pidOf(f.log())));
  f.cleanup();
});

test("not signed in: session/new auth_required and auth/status unauthenticated both say how to sign in", async () => {
  for (const mode of ["unauth", "authstatus-out"]) {
    const f = fake(mode);
    const { error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
    assert.ok(error instanceof AcpError && error.kind === "auth", `${mode}: ${error}`);
    assert.match((error as Error).message, /isn't signed in\. Run `fake login`/);
    assert.equal(f.received("session/prompt").length, 0, "nothing is sent before sign-in");
    f.cleanup();
  }
});

test("model selection: config option, older set_model, unknown model", async () => {
  const f = fake("models");
  assert.equal((await collect(streamAcp(f.launch, { system: SYSTEM, user: USER, model: "smart-2" }))).error, null);
  assert.deepEqual(f.received("session/set_config_option")[0].params, { sessionId: "sess_fake_1", configId: "model", value: "smart-2" });
  f.cleanup();

  const g = fake("legacy-models");
  assert.equal((await collect(streamAcp(g.launch, { system: SYSTEM, user: USER, model: "b" }))).error, null);
  assert.deepEqual(g.received("session/set_model")[0].params, { sessionId: "sess_fake_1", modelId: "b" });
  g.cleanup();

  const h = fake("models");
  const { error } = await collect(streamAcp(h.launch, { system: SYSTEM, user: USER, model: "nope" }));
  assert.match(String((error as Error).message), /no model "nope".*fast-1, smart-2/);
  h.cleanup();
});

test("system prompt goes in session/new when the agent can take it", async () => {
  const f = fake("override");
  assert.equal((await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }))).error, null);
  const sp = f.received("session/new")[0].params.systemPrompt;
  assert.equal(sp.mode, "override");
  assert.ok(sp.content[0].text.startsWith(SYSTEM));
  assert.equal(f.received("session/prompt")[0].params.prompt[0].text, USER);
  f.cleanup();
});

test("older flag spelling, refusal, crash with a secret on stderr, stdout noise", async () => {
  const f = fake("badflag", { args: [FAKE, "--acp"], altArgs: [FAKE, "--experimental-acp"] });
  assert.equal((await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }))).error, null);
  assert.deepEqual(f.log().filter((e) => e.started).map((e) => e.started.argv), [["--acp"], ["--experimental-acp"]]);
  f.cleanup();

  const g = fake("refusal");
  assert.match(String(((await collect(streamAcp(g.launch, { system: SYSTEM, user: USER }))).error as Error).message), /declined/);
  g.cleanup();

  const h = fake("crash");
  const msg = String(((await collect(streamAcp(h.launch, { system: SYSTEM, user: USER }))).error as Error).message);
  assert.match(msg, /Fake Agent quit \(exit 1\)\. boom/);
  assert.ok(!msg.includes("sk-ant-api03-AAAA"), "stderr is redacted");
  h.cleanup();

  const n = fake("noise");
  assert.equal((await collect(streamAcp(n.launch, { system: SYSTEM, user: USER }))).error, null);
  n.cleanup();
});

test("probe reports the agent, login and models without sending a prompt", async () => {
  const f = fake("models,authstatus-in");
  const p = await probeAcp(f.launch);
  assert.equal(p.ok, true);
  assert.equal(p.agent?.name, "Fake Agent");
  assert.deepEqual(p.models, [{ id: "fast-1", label: "Fast" }, { id: "smart-2", label: "Smart" }]);
  assert.equal(p.currentModel, "fast-1");
  assert.equal(p.login, "signed-in");
  assert.equal(f.received("session/prompt").length, 0);
  assert.equal(f.received("session/new")[0].params.systemPrompt, undefined);
  f.cleanup();

  const g = fake("authstatus-out");
  const q = await probeAcp(g.launch);
  assert.equal(q.ok, false);
  assert.equal(q.login, "signed-out");
  g.cleanup();
});

test("detection is a PATH lookup; launches only catalog agents and never pass wat's secrets", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-home-"));
  const bin = path.join(home, "bin-on-path");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "claude-agent-acp"), "#!/bin/sh\n", { mode: 0o755 });
  fs.mkdirSync(path.join(home, ".codex"));
  fs.writeFileSync(path.join(home, ".codex", "auth.json"), "{}");
  const env = { PATH: bin, HOME: home, WAT_API_KEY: "sk-wat-secret-0000000000000000", OPENAI_API_KEY: "" };
  const found = detectAgents(env, home);
  const claude = found.find((a) => a.id === "claude")!;
  assert.equal(claude.installed, true);
  assert.equal(claude.path, path.join(bin, "claude-agent-acp"));
  assert.equal(found.find((a) => a.id === "codex")!.installed, false);
  assert.equal(found.find((a) => a.id === "codex")!.login, "signed-in");

  const l = launchFor("claude", env, home);
  assert.ok(!("error" in l));
  if (!("error" in l)) {
    assert.equal(l.env.WAT_API_KEY, undefined);
    assert.deepEqual(l.args, []);
    assert.ok(String(l.env.PATH).split(path.delimiter)[0] === bin);
  }
  assert.ok("error" in launchFor("../../bin/sh", env, home));
  assert.match((launchFor("codex", env, home) as { error: string }).error, /isn't installed/);
  fs.rmSync(home, { recursive: true, force: true });
});
