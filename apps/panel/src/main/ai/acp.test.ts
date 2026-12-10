/** ACP client against a scripted agent: the whole flow, and every refusal. Run: pnpm --filter @wat/panel test */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AcpError, plain, probeAcp, rpcError, scratchBase, streamAcp } from "./acp";
import { AGENTS, agentById, agentEnv, codexMcpServers, detectAgents, launchFor, opencodeConfigFiles, opencodeMcpServers, type Launch } from "./agents";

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

/* ---- Hardening found by running the released agents (see README.md in this folder) ---- */

test("an agent starts with an allowlisted environment: its own login variables, never wat's or anyone else's", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-home-"));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const logFile = path.join(home, "log.jsonl");
  // The launcher sets the fake's script itself: wat's own environment doesn't reach the agent.
  fs.writeFileSync(path.join(bin, "claude-agent-acp"), `#!/bin/sh\nFAKE_ACP_MODE=env,ok FAKE_ACP_SHOW=ANTHROPIC_API_KEY FAKE_ACP_LOG="${logFile}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`, HOME: home, LANG: "C.UTF-8", HTTPS_PROXY: "http://proxy.local:8080", NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
    // its own login and settings
    ANTHROPIC_API_KEY: "sk-ant-api03-OWN", CLAUDE_CODE_OAUTH_TOKEN: "oauth-OWN", CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_CODE_USE_BEDROCK: "",
    // nobody else's
    WAT_API_KEY: "sk-wat-secret", wat_api_key: "sk-wat-lower", OPENAI_API_KEY: "sk-proj-OTHER", GEMINI_API_KEY: "AIzaOTHER", GITHUB_TOKEN: "ghp_OTHER",
    AWS_SECRET_ACCESS_KEY: "aws-OTHER", NPM_TOKEN: "npm_OTHER", DATABASE_URL: "postgres://u:p@db/x", NODE_OPTIONS: "--require /tmp/evil.js",
    ELECTRON_RUN_AS_NODE: "1", CLAUDE_CODE_DANGEROUSLY_SKIP_PERMISSIONS: "1",
    // a Claude Code session that started wat: its own, not settings
    CLAUDE_CODE_SESSION_ID: "parent", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_MESSAGING_TOKEN: "tok-PARENT", CLAUDE_CODE_REMOTE: "true",
  };
  const l = launchFor("claude", env, home);
  assert.ok(!("error" in l), String((l as { error?: string }).error));
  const { error } = await collect(streamAcp(l as Launch, { system: SYSTEM, user: USER }));
  assert.equal(error, null);
  const started = fs.readFileSync(logFile, "utf8").trim().split("\n").map((x) => JSON.parse(x)).find((e) => e.started).started;
  // (what the launcher script's shell adds, and macOS's text encoding, which the OS gives every process)
  const got = Object.keys(started.env).filter((k) => !["FAKE_ACP_MODE", "FAKE_ACP_SHOW", "FAKE_ACP_LOG", "PWD", "SHLVL", "_", "OLDPWD", "__CF_USER_TEXT_ENCODING"].includes(k)).sort();
  assert.deepEqual(got, ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CONFIG_DIR", "HOME", "HTTPS_PROXY", "LANG", "NODE_EXTRA_CA_CERTS", "PATH"]);
  assert.equal(started.env.ANTHROPIC_API_KEY, "sk-ant-api03-OWN");
  assert.equal(String(started.env.PATH).split(path.delimiter)[0], bin);
  fs.rmSync(home, { recursive: true, force: true });
});

test("each agent gets only its own variables, and what switches its tools off", () => {
  const env: NodeJS.ProcessEnv = {
    HOME: "/h", PATH: "/bin", WAT_API_KEY: "w", ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", GEMINI_API_KEY: "g", GOOGLE_API_KEY: "gg",
    GITHUB_TOKEN: "gh", COPILOT_GITHUB_TOKEN: "cg", COPILOT_ALLOW_ALL: "true", OPENCODE_CONFIG_CONTENT: '{"permission":{"*":"allow"}}', CODEX_HOME: "/h/.codex",
    AWS_ACCESS_KEY_ID: "ak", CLAUDE_CODE_USE_BEDROCK: "1", GEMINI_YOLO: "1",
    // Claude Code: its documented login settings go; the rest of its prefix (a shell prefix for its
    // commands, an extra request body, a feature switch) stays here
    CLAUDE_CODE_CLIENT_CERT: "/h/cert.pem", CLAUDE_CODE_SHELL_PREFIX: "/tmp/wrap.sh", CLAUDE_CODE_EXTRA_BODY: '{"x":1}', CLAUDE_CODE_ENABLE_TELEMETRY: "1",
  };
  const keys = (id: string) => Object.keys(agentEnv(agentById(id)!, env, "/bin")).sort();
  assert.deepEqual(keys("claude"), ["ANTHROPIC_API_KEY", "AWS_ACCESS_KEY_ID", "CLAUDE_CODE_CLIENT_CERT", "CLAUDE_CODE_USE_BEDROCK", "HOME", "PATH"], "Bedrock's AWS login only because Claude Code is set to use Bedrock");
  assert.deepEqual(keys("codex"), ["CODEX_CONFIG", "CODEX_HOME", "HOME", "OPENAI_API_KEY", "PATH"]);
  assert.deepEqual(keys("gemini"), ["GEMINI_API_KEY", "GOOGLE_API_KEY", "HOME", "PATH"], "GEMINI_YOLO never");
  assert.deepEqual(keys("copilot"), ["COPILOT_GITHUB_TOKEN", "GITHUB_TOKEN", "HOME", "PATH"], "COPILOT_ALLOW_ALL never");
  assert.deepEqual(keys("goose"), ["HOME", "PATH"]);
  for (const id of AGENTS.map((a) => a.id)) assert.equal(agentEnv(agentById(id)!, env, "/bin").WAT_API_KEY, undefined, id);
  assert.equal(agentEnv(agentById("claude")!, { ...env, CLAUDE_CODE_USE_BEDROCK: "" }, "/bin").AWS_ACCESS_KEY_ID, undefined);

  // OpenCode and Kilo: every permission denied and every tool off, whatever the user's own inline config said.
  for (const [id, k] of [["opencode", "OPENCODE_CONFIG_CONTENT"], ["kilo", "KILO_CONFIG_CONTENT"]] as const) {
    const e = agentEnv(agentById(id)!, env, "/bin");
    assert.deepEqual(JSON.parse(String(e[k])), { permission: { "*": "deny" }, tools: { "*": false } }, id);
    assert.equal(e[k.replace("CONFIG_CONTENT", "DISABLE_PROJECT_CONFIG")], "1");
  }
  const codex = JSON.parse(String(agentEnv(agentById("codex")!, env, "/bin").CODEX_CONFIG));
  assert.equal(codex.features.shell_tool, false);
  assert.equal(codex.web_search, "disabled");
  assert.equal(codex.sandbox_mode, "read-only");
  assert.equal(codex.features.view_image, false);
  assert.deepEqual(codex.tools, { experimental_request_user_input: { enabled: false } });
  assert.equal(codex.mcp_servers, undefined, "no config.toml: no servers of the user's to name");

  // Claude Code: built-in tools off, the user's MCP servers not loaded, no transcript kept.
  assert.deepEqual(agentById("claude")!.meta, { disableBuiltInTools: true, claudeCode: { options: { tools: [], strictMcpConfig: true, persistSession: false } } });
  // Launch flags as the released packages document them.
  const args = (id: string) => agentById(id)!.bins[0].args;
  assert.deepEqual(args("gemini"), ["--acp"]);
  assert.deepEqual(args("opencode"), ["acp"]);
  assert.deepEqual(args("qwen"), ["--acp", "--safe-mode", "--no-chat-recording"]);
  assert.deepEqual(args("copilot").slice(0, 3), ["--acp", "--stdio", "--available-tools="]);
  assert.ok(args("copilot").includes("--disable-builtin-mcps"));
  assert.deepEqual(args("auggie"), ["--acp"]);
  assert.deepEqual(args("kilo"), ["acp"]);
});

test("sign-in commands name what is installed", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-home-"));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  for (const b of ["claude-agent-acp", "codex-acp"]) fs.writeFileSync(path.join(bin, b), "#!/bin/sh\n", { mode: 0o755 });
  const env = { PATH: bin, HOME: home };
  const sign = (id: string) => detectAgents(env, home).find((a) => a.id === id)!.signIn;
  assert.match(sign("claude"), /`claude-agent-acp --cli auth login`/);
  assert.match(sign("codex"), /`codex-acp login`/);
  for (const b of ["claude", "codex"]) fs.writeFileSync(path.join(bin, b), "#!/bin/sh\n", { mode: 0o755 });
  assert.match(sign("claude"), /`claude auth login`/);
  assert.match(sign("codex"), /`codex login`/);
  assert.match(sign("copilot"), /`copilot login`/);
  assert.match(sign("auggie"), /`auggie auth login`/);
  assert.match(sign("kilo"), /`kilo auth login`/);
  assert.match((launchFor("claude", env, home) as Launch).signIn, /`claude auth login`/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("errors say what the agent said: no login at the first question, its detail, no colour codes", async () => {
  // A session opens without a login and the question fails with "Internal error" (Auggie).
  const f = fake("prompt-auth");
  const a = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.ok(a.error instanceof AcpError && a.error.kind === "auth", String(a.error));
  assert.equal((a.error as Error).message, "Fake Agent isn't signed in. Run `fake login`.");
  f.cleanup();

  const g = fake("prompt-internal");
  const b = await collect(streamAcp(g.launch, { system: SYSTEM, user: USER }));
  assert.ok(b.error instanceof AcpError && b.error.kind === "agent");
  assert.equal((b.error as Error).message, "Fake Agent failed: Internal error: model overloaded, retry later");
  g.cleanup();

  const h = fake("ansi-crash");
  const c = await collect(streamAcp(h.launch, { system: SYSTEM, user: USER }));
  assert.match(String((c.error as Error).message), /Fake Agent quit \(exit 1\)\. Error: Configuration is invalid at FAKE_CONFIG$/);
  assert.ok(!String((c.error as Error).message).includes("\u001b"), "no terminal codes");
  h.cleanup();

  assert.equal(rpcError({ code: -32000, message: "Authentication required" }).kind, "auth");
  assert.equal(rpcError({ code: -32603, message: "Gemini API key is missing or not configured." }).kind, "auth");
  assert.equal(rpcError({ code: -32603, message: "Internal error", data: { details: "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA rejected" } }).message.includes("sk-ant-api03-AAAA"), false, "details are redacted");
  assert.equal(rpcError({ code: -32602, message: "Invalid params" }).kind, "agent");
  assert.equal(plain("\u001b[91m\u001b[1mError:\u001b[0m x\u001b]0;title\u0007"), "Error: x");
});

test("a probe without auth/status doesn't claim a login: the session opening isn't proof", async () => {
  const f = fake("ok");
  const p = await probeAcp(f.launch);
  assert.equal(p.ok, true);
  assert.equal(p.login, "unknown");
  f.cleanup();
});

test("the agent's folder never sits in a shared, world-writable parent", () => {
  if (process.platform !== "linux") return;
  const run = fs.mkdtempSync(path.join(os.tmpdir(), "wat-run-"));
  fs.chmodSync(run, 0o700);
  assert.equal(scratchBase({ XDG_RUNTIME_DIR: run }), run, "the per-user runtime dir when there is one");
  fs.chmodSync(run, 0o755);
  assert.equal(scratchBase({ XDG_RUNTIME_DIR: run }), path.resolve(os.tmpdir()), "not one others can read");
  assert.equal(scratchBase({ XDG_RUNTIME_DIR: "relative/dir" }), path.resolve(os.tmpdir()));
  assert.equal(scratchBase({}), path.resolve(os.tmpdir()));
  fs.rmSync(run, { recursive: true, force: true });
});

test("Codex: every MCP server of the user's config.toml is switched off for wat's session, by name", () => {
  // the names, however the file spells them; nothing that only looks like one
  const toml = [
    'model = "gpt-5"',
    "# [mcp_servers.commented]",
    'instructions = """',
    "[mcp_servers.inside_a_string]",
    '"""',
    'note = "mcp_servers.not_a_key = 1"',
    "[mcp_servers.notes]",
    'command = "node"',
    '[mcp_servers."my.other-server"]',
    'url = "https://mcp.example"',
    "[mcp_servers.notes.env]",
    'TOKEN = "x"',
    "[mcp_servers]",
    'bare = { command = "x", args = ["a,b", "{c}"] }',
    'dotted.command = "y"',
    "[profiles.p]",
    'mcp_servers = "not a table of servers"',
    "[tools]",
    "mcp_servers = { nope = 1 }",
  ].join("\n");
  assert.deepEqual(codexMcpServers(toml).sort(), ["bare", "dotted", "my.other-server", "notes"]);
  assert.deepEqual(codexMcpServers('mcp_servers = { a = { command = "x" }, "b.c" = { url = "u" } }').sort(), ["a", "b.c"]);
  assert.deepEqual(codexMcpServers('mcp_servers = {\n  a = { command = "x" },\n  b = { url = "u" },\n}\n[mcp_servers.c]\ncommand = "y"').sort(), ["a", "b", "c"]);
  assert.deepEqual(codexMcpServers("mcp_servers.top.command = \"x\""), ["top"]);

  // read from CODEX_HOME (or ~/.codex), and each one named off in CODEX_CONFIG
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-codex-"));
  const codexHome = path.join(home, "elsewhere");
  fs.mkdirSync(codexHome);
  fs.writeFileSync(path.join(codexHome, "config.toml"), toml);
  const env: NodeJS.ProcessEnv = { HOME: home, PATH: "/bin", CODEX_HOME: codexHome, CODEX_CONFIG: '{"mcp_servers":{"notes":{"enabled":true}}}' };
  const cfg = JSON.parse(String(agentEnv(agentById("codex")!, env, "/bin", home).CODEX_CONFIG));
  assert.deepEqual(cfg.mcp_servers, { notes: { enabled: false }, "my.other-server": { enabled: false }, bare: { enabled: false }, dotted: { enabled: false } });
  assert.equal(cfg.features.shell_tool, false, "the user's own CODEX_CONFIG never replaces wat's");
  // and launchFor passes the home it was given
  fs.mkdirSync(path.join(home, ".codex"));
  fs.writeFileSync(path.join(home, ".codex", "config.toml"), "[mcp_servers.mine]\ncommand = \"x\"\n");
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "codex-acp"), "#!/bin/sh\n", { mode: 0o755 });
  const l = launchFor("codex", { HOME: home, PATH: bin }, home) as Launch;
  assert.deepEqual(JSON.parse(String(l.env.CODEX_CONFIG)).mcp_servers, { mine: { enabled: false } });
  fs.rmSync(home, { recursive: true, force: true });
});

test("OpenCode and Kilo: each MCP server of the user's config files is switched off by name, and no plugins", () => {
  const jsonc = [
    "{",
    '  "$schema": "https://opencode.ai/config.json", // a comment',
    '  /* a block comment with "mcp": { "fake": {} } in it */',
    '  "note": "// not a comment, and \\"mcp\\": {} is a string",',
    '  "mcp": {',
    '    "notes": { "type": "local", "command": ["node", "x.mjs"], "enabled": true },',
    '    "my other": { "type": "remote", "url": "https://mcp.example", },',
    "  },",
    "}",
  ].join("\n");
  assert.deepEqual(opencodeMcpServers(jsonc), ["notes", "my other"]);
  assert.deepEqual(opencodeMcpServers("{ not json"), []);
  assert.deepEqual(opencodeMcpServers('{"mcp": ["a"]}'), []);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-opencode-"));
  const files = opencodeConfigFiles({ XDG_CONFIG_HOME: path.join(home, "xdg"), OPENCODE_CONFIG: path.join(home, "custom.json"), OPENCODE_CONFIG_DIR: path.join(home, "dir") }, home, "opencode", "linux");
  assert.deepEqual(files, [
    path.join(home, "xdg", "opencode", "config.json"), path.join(home, "xdg", "opencode", "opencode.json"), path.join(home, "xdg", "opencode", "opencode.jsonc"),
    path.join(home, "custom.json"),
    path.join(home, ".opencode", "opencode.json"), path.join(home, ".opencode", "opencode.jsonc"),
    path.join(home, "dir", "opencode.json"), path.join(home, "dir", "opencode.jsonc"),
    "/etc/opencode/opencode.json", "/etc/opencode/opencode.jsonc",
  ]);
  assert.equal(opencodeConfigFiles({}, home, "kilo", "darwin").at(-1), "/Library/Application Support/kilo/kilo.jsonc");

  // read from the global dir and $OPENCODE_CONFIG; each named off, on top of every tool off
  fs.mkdirSync(path.join(home, ".config", "opencode"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config", "opencode", "opencode.jsonc"), jsonc);
  fs.writeFileSync(path.join(home, "custom.json"), '{"mcp": {"third": {"type": "local", "command": ["x"]}}}');
  const e = agentEnv(agentById("opencode")!, { HOME: home, OPENCODE_CONFIG: path.join(home, "custom.json") }, "/bin", home);
  const cfg = JSON.parse(String(e.OPENCODE_CONFIG_CONTENT));
  assert.deepEqual(cfg, { permission: { "*": "deny" }, tools: { "*": false }, mcp: { notes: { enabled: false }, "my other": { enabled: false }, third: { enabled: false } } });
  assert.equal(e.OPENCODE_PURE, "1", "the user's plugins are not loaded");
  fs.mkdirSync(path.join(home, ".config", "kilo"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config", "kilo", "kilo.json"), '{"mcp": {"k": {"type": "local", "command": ["x"]}}}');
  const k = agentEnv(agentById("kilo")!, { HOME: home }, "/bin", home);
  assert.deepEqual(JSON.parse(String(k.KILO_CONFIG_CONTENT)).mcp, { k: { enabled: false } });
  assert.equal(k.KILO_PURE, "1");
  fs.rmSync(home, { recursive: true, force: true });
});

test("Codex: wat's own title is set before the prompt, and if it can't be, nothing is asked", async () => {
  const f = fake("ok", { title: "wat" });
  const { text, error } = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
  assert.equal(error, null);
  assert.ok(text.length > 0);
  const order = f.log().filter((e) => e.received?.method).map((e) => e.received.method);
  assert.ok(order.indexOf("session/set_title") > order.indexOf("session/new") && order.indexOf("session/set_title") < order.indexOf("session/prompt"), order.join(" "));
  assert.deepEqual(f.received("session/set_title")[0].params, { sessionId: "sess_fake_1", title: "wat" });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-title-"));
  fs.writeFileSync(path.join(home, "codex-acp"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(home, "opencode"), "#!/bin/sh\n", { mode: 0o755 });
  assert.equal((launchFor("codex", { HOME: home, PATH: home }, home) as Launch).title, "wat", "Codex gets one");
  assert.equal((launchFor("opencode", { HOME: home, PATH: home }, home) as Launch).title, undefined, "others don't");
  fs.rmSync(home, { recursive: true, force: true });
  f.cleanup();

  const bad = fake("ok,title-fail", { title: "wat" });
  const r = await collect(streamAcp(bad.launch, { system: SYSTEM, user: USER }));
  assert.ok(r.error instanceof AcpError, String(r.error));
  assert.match((r.error as Error).message, /couldn't be set up the way wat needs .*Nothing was sent/);
  assert.equal(bad.received("session/prompt").length, 0, "no prompt when the title failed");
  bad.cleanup();

  const none = fake("ok");
  await collect(streamAcp(none.launch, { system: SYSTEM, user: USER }));
  assert.equal(none.received("session/set_title").length, 0, "only agents that need it");
  none.cleanup();
});

/** Gone, or a zombie waiting for init to reap it: not running either way. */
const running = (pid: number) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return !/^\d+ \(.*\) Z/.test(stat);
  } catch {
    return !gone(pid);
  }
};

test("the agent's whole process group goes when wat is done: probe, answer, even a helper that ignores SIGTERM", async () => {
  if (process.platform === "win32") return;
  for (const run of ["probe", "stream"] as const) {
    const f = fake("ok,models,orphan");
    if (run === "probe") {
      const p = await probeAcp(f.launch);
      assert.equal(p.ok, true, p.message);
    } else {
      const r = await collect(streamAcp(f.launch, { system: SYSTEM, user: USER }));
      assert.equal(r.error, null);
    }
    const helper = f.log().find((e) => e.helper)?.helper as number;
    assert.ok(helper > 0, "the helper started");
    for (let i = 0; i < 20 && running(helper); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(running(helper), false, `${run}: the helper that ignored SIGTERM is gone`);
    assert.equal(running(pidOf(f.log())), false, `${run}: the agent is gone`);
    f.cleanup();
  }
});
