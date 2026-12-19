/** Config, secrets and provider resolution: what wins, where keys live, and that they never come back out. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkProvider, readProvider } from "./config";
import { Providers, secretRef } from "./providers";
import { Secrets, type Cipher } from "./secrets";
import { presetById } from "@wat/library/model";

/** A stand-in for safeStorage: reversible, and visibly not plaintext. */
const cipher: Cipher = {
  encrypt: (s) => Buffer.from("enc:" + [...s].reverse().join("")),
  decrypt: (b) => [...b.toString().slice(4)].reverse().join(""),
  storage: "keychain",
};

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-ai-test-"));
  const configFile = path.join(dir, "config.json");
  const secretsFile = path.join(dir, "secrets.json");
  const secrets = new Secrets(secretsFile, cipher);
  return { dir, configFile, secretsFile, secrets, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const KEY = "sk-ant-api03-SECRETSECRETSECRET-0123456789";

test("keys are stored encrypted in a 0600 file and never appear in state, presets or errors", () => {
  const h = home();
  fs.writeFileSync(h.configFile, JSON.stringify({ hotkey: "Alt+W", roots: ["/x"] }));
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });

  assert.deepEqual(p.setKey({ preset: "anthropic" }, KEY), { ok: true, keySet: true, keyStorage: "keychain" });
  const raw = fs.readFileSync(h.secretsFile, "utf8");
  assert.ok(!raw.includes(KEY), "not in plaintext");
  assert.equal(fs.statSync(h.secretsFile).mode & 0o777, 0o600);

  const set = p.setProvider({ kind: "api", preset: "anthropic", model: "claude-x" });
  assert.equal(set.ok, true);
  const cfg = JSON.parse(fs.readFileSync(h.configFile, "utf8"));
  assert.equal(cfg.hotkey, "Alt+W", "other settings kept");
  assert.deepEqual(cfg.provider, { kind: "api", preset: "anthropic", model: "claude-x" });
  assert.ok(!fs.readFileSync(h.configFile, "utf8").includes(KEY), "no key in config.json");

  const state = p.state();
  assert.equal(state.ready, true);
  assert.equal(state.keySet, true);
  assert.equal(state.keySource, "stored");
  assert.deepEqual(state.active, { kind: "api", preset: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", api: "anthropic", model: "claude-x" });
  for (const out of [state, p.presets(), set]) assert.ok(!JSON.stringify(out).includes(KEY.slice(10)), "the key never leaves");

  // The key is used internally.
  const r = p.resolve();
  assert.equal(r.kind === "api" && r.cfg.apiKey, KEY);

  // Forget it.
  assert.deepEqual(p.setKey({ preset: "anthropic" }, null), { ok: true, keySet: false, keyStorage: "keychain" });
  assert.equal(p.state().ready, false);
  assert.match(String(p.state().problem), /No API key for Anthropic yet/);
  h.done();
});

test("bad keys and bad URLs are refused with a reason", () => {
  const h = home();
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });
  assert.equal(p.setKey({ preset: "openai" }, "two words").ok, false);
  assert.equal(p.setKey({ preset: "openai" }, "").ok, false);
  assert.equal(p.setKey({ preset: "nope" as never }, "k").ok, false);
  const http = p.setProvider({ kind: "api", preset: "custom", baseUrl: "http://evil.example.com/v1", model: "m" });
  assert.equal(http.ok, false);
  assert.equal(p.setProvider({ kind: "api", preset: "openai", model: "" }).ok, false);
  assert.equal(p.setProvider({ kind: "acp", agent: "/bin/sh" }).ok, false, "no commands from the renderer");
  assert.equal(p.setProvider({ kind: "acp", agent: "notanagent" }).ok, false);
  assert.equal(p.setProvider({ kind: "acp", agent: "claude", command: "/bin/sh" }).ok, false, "unknown fields refused");
  h.done();
});

test("a fixed provider ignores a URL override, so its key can't be sent elsewhere; custom keys are bound to their origin", () => {
  const h = home();
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });
  p.setKey({ preset: "openai" }, "sk-openai-0000000000000000");
  const r = checkProvider({ kind: "api", preset: "openai", baseUrl: "https://evil.example.com/v1", model: "gpt-x" });
  assert.deepEqual(r, { ok: true, provider: { kind: "api", preset: "openai", model: "gpt-x" } });

  p.setKey({ preset: "custom", baseUrl: "https://a.example.com/v1" }, "sk-a-000000000000000000");
  p.setProvider({ kind: "api", preset: "custom", baseUrl: "https://b.example.com/v1", model: "m" });
  const state = p.state();
  assert.equal(state.ready, true, "custom servers may need no key");
  const res = p.resolve();
  assert.equal(res.kind === "api" && res.cfg.apiKey, "", "a's key is not sent to b");
  assert.equal(secretRef(presetById("custom")!, "https://a.example.com/v1/"), "api:custom:https://a.example.com");
  h.done();
});

test("env: WAT_BASE_URL wins over the file; legacy fields still work; provider env keys are used", () => {
  const h = home();
  fs.writeFileSync(h.configFile, JSON.stringify({ provider: { kind: "api", preset: "groq", model: "llama" } }));
  const envWins = new Providers({ configFile: h.configFile, secrets: h.secrets, env: { WAT_BASE_URL: "http://127.0.0.1:9/v1", WAT_API_KEY: "mock", WAT_MODEL: "mock" } });
  const s = envWins.state();
  assert.equal(s.source, "env");
  assert.equal(s.active?.kind === "api" && s.active.baseUrl, "http://127.0.0.1:9/v1");

  const groqEnv = new Providers({ configFile: h.configFile, secrets: h.secrets, env: { GROQ_API_KEY: "gsk_env", WAT_API_KEY: "not-for-groq" } });
  const r = groqEnv.resolve();
  assert.equal(r.kind === "api" && r.cfg.apiKey, "gsk_env");
  assert.equal(groqEnv.state().keySource, "env");

  const noGroqKey = new Providers({ configFile: h.configFile, secrets: h.secrets, env: { WAT_API_KEY: "not-for-groq" } });
  assert.equal(noGroqKey.resolve().kind, "none", "WAT_API_KEY is never sent to a provider chosen in settings");

  fs.writeFileSync(h.configFile, JSON.stringify({ apiKey: "legacy-key", model: "gpt-x" }));
  const legacy = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });
  const lr = legacy.resolve();
  assert.equal(lr.kind === "api" && lr.cfg.baseUrl, "https://api.openai.com/v1");
  assert.equal(legacy.state().keySource, "config-file");

  fs.writeFileSync(h.configFile, "{}");
  const none = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });
  assert.match(String(none.state().problem), /No API key/);
  h.done();
});

test("env: WAT_API_KEY counts for the preset or Custom server at WAT_BASE_URL, and for no other", () => {
  const h = home();
  const env = { WAT_BASE_URL: "https://api.subq.ai/v1/", WAT_API_KEY: "sk-env-0000000000000000", WAT_MODEL: "m" };
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env });
  const byId = Object.fromEntries(p.presets().map((x) => [x.id, x]));
  assert.equal(byId.subq!.keySet, true, "the preset at that URL has a key");
  assert.equal(byId.subq!.keySource, "env");
  assert.equal(byId.subq!.keyVar, "WAT_API_KEY", "and says which variable");
  assert.equal(byId.openai!.keySet, false, "another preset doesn't");
  assert.equal(byId.custom!.envKeyUrl, "https://api.subq.ai/v1", "Custom learns the server, never the key");
  assert.ok(!JSON.stringify(p.presets()).includes("sk-env"), "the key itself never leaves");
  // a saved key still wins, and a preset's own variable comes before WAT_API_KEY
  p.setKey({ preset: "subq" }, "sk-saved-000000000000000");
  assert.equal(p.presets().find((x) => x.id === "subq")!.keySource, "stored");
  h.done();
});

test("acp provider: state names the agent; a missing agent is a clear problem", () => {
  const h = home();
  const bin = path.join(h.dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "codex-acp"), "#!/bin/sh\n", { mode: 0o755 });
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: { PATH: bin, HOME: h.dir } });
  assert.equal(p.setProvider({ kind: "acp", agent: "codex", model: "gpt-x" }).ok, true);
  assert.deepEqual(p.state().active, { kind: "acp", agent: "codex", name: "Codex", model: "gpt-x" });
  assert.deepEqual(readProvider(h.configFile), { kind: "acp", agent: "codex", model: "gpt-x" });
  p.setProvider({ kind: "acp", agent: "gemini" });
  assert.match(String(p.state().problem), /Gemini CLI isn't installed/);
  h.done();
});

test("test() and models() go through the real adapters", async () => {
  const h = home();
  const calls: string[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? "GET"} ${url} ${(init.headers as Record<string, string>)?.authorization ?? ""}`);
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "subq-a" }, { id: "subq-b" }] });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }) as typeof globalThis.fetch;
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {}, fetch });
  p.setKey({ preset: "subq" }, "sk-subq-000000000000000000");
  p.setProvider({ kind: "api", preset: "subq", model: "subq-a" });
  const t = await p.test();
  assert.equal(t.ok, true, t.message);
  assert.match(t.message, /subq-a answered in/);
  const m = await p.models({ preset: "subq" });
  assert.deepEqual(m, { ok: true, models: [{ id: "subq-a" }, { id: "subq-b" }] });
  assert.ok(calls.every((c) => c.includes("https://api.subq.ai/v1")));
  assert.ok(calls.every((c) => c.endsWith("Bearer sk-subq-000000000000000000")));

  const noKey = await new Providers({ configFile: path.join(h.dir, "none.json"), secrets: h.secrets, env: {}, fetch: (async () => new Response("{}", { status: 401 })) as typeof globalThis.fetch }).models({ preset: "groq" });
  assert.deepEqual(noKey, { ok: false, message: "Add a key for Groq first." });
  h.done();
});

test("secrets: a loosened file is tightened, junk is ignored, a foreign ciphertext reads as no key", () => {
  const h = home();
  h.secrets.set("api:openai", "sk-1234567890");
  fs.chmodSync(h.secretsFile, 0o644);
  assert.equal(h.secrets.get("api:openai"), "sk-1234567890");
  assert.equal(fs.statSync(h.secretsFile).mode & 0o777, 0o600);
  fs.writeFileSync(h.secretsFile, JSON.stringify({ v: 1, keys: { "api:openai": Buffer.from("garbage").toString("base64"), bad: 5 } }), { mode: 0o600 });
  const strict = new Secrets(h.secretsFile, { ...cipher, decrypt: () => { throw new Error("no"); } });
  assert.equal(strict.get("api:openai"), null);
  assert.deepEqual(strict.refs(), ["api:openai"]);
  const none = new Secrets(h.secretsFile, null);
  assert.throws(() => none.set("api:x", "k"), /can't encrypt a key to store it/);
  h.done();
});

test("clearing the provider and choosing again works; a config file that isn't JSON is left alone", () => {
  const h = home();
  const p = new Providers({ configFile: h.configFile, secrets: h.secrets, env: {} });
  assert.equal(p.setProvider({ kind: "acp", agent: "claude" }).ok, true);
  assert.equal(p.setProvider(null).ok, true);
  assert.equal(fs.readFileSync(h.configFile, "utf8").trim(), "{}");
  const again = p.setProvider({ kind: "api", preset: "openai", model: "m" });
  assert.equal(again.ok, true, again.ok ? "" : again.message);
  assert.deepEqual(readProvider(h.configFile), { kind: "api", preset: "openai", model: "m" });
  fs.writeFileSync(h.configFile, '{"hotkey": "Alt+W",');
  const broken = p.setProvider({ kind: "acp", agent: "claude" });
  assert.equal(broken.ok, false);
  assert.equal(fs.readFileSync(h.configFile, "utf8"), '{"hotkey": "Alt+W",');
  fs.writeFileSync(h.configFile, "[1]");
  assert.equal(p.setProvider({ kind: "acp", agent: "claude" }).ok, false);
  h.done();
});

test("secrets: a symlink in the file's place is never read, chmodded or written through; only own keys count", () => {
  const h = home();
  // a file outside ~/.wat, readable by others, that the link points at
  const outside = path.join(h.dir, "elsewhere.json");
  fs.writeFileSync(outside, JSON.stringify({ v: 1, keys: { "api:openai": cipher.encrypt("sk-planted-0000").toString("base64") } }), { mode: 0o644 });
  fs.chmodSync(outside, 0o644);
  fs.symlinkSync(outside, h.secretsFile);
  assert.equal(h.secrets.get("api:openai"), null, "a key from the link's target was used");
  assert.equal(fs.statSync(outside).mode & 0o777, 0o644, "the link's target was chmodded");
  h.secrets.set("api:openai", "sk-1234567890");
  assert.equal(fs.lstatSync(h.secretsFile).isSymbolicLink(), false);
  assert.equal(fs.statSync(h.secretsFile).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(outside, "utf8"), /sk-planted|api:openai/);
  assert.doesNotMatch(fs.readFileSync(outside, "utf8"), new RegExp(Buffer.from(cipher.encrypt("sk-1234567890")).toString("base64").slice(0, 12)));
  assert.equal(h.secrets.get("api:openai"), "sk-1234567890");
  // names every object has are not keys
  for (const ref of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(h.secrets.has(ref), false, ref);
    assert.equal(h.secrets.get(ref), null, ref);
  }
  h.done();
});
