/** The model adapters against a mock fetch: wire formats, SSE quirks, retries, timeouts, abort. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBaseUrl, configFromEnv, listModels, streamChat, type ModelConfig } from "@wat/library/model";

type Call = { url: string; init: RequestInit; body: any; headers: Record<string, string> };

/** A Response whose body arrives in the given pieces, with an optional pause before each. */
function streamed(pieces: (string | { wait: number } | { never: true })[], init: ResponseInit = {}) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(c) {
        for (const p of pieces) {
          if (typeof p === "string") c.enqueue(enc.encode(p));
          else if ("wait" in p) await new Promise((r) => setTimeout(r, p.wait));
          else return; // never closes
        }
        c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" }, ...init },
  );
}

function mock(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const call = { url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : null, headers };
    calls.push(call);
    if (init.signal?.aborted) throw init.signal.reason;
    const res = handler(call, calls.length);
    // Like real fetch: an abort while waiting for headers rejects.
    return await new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      Promise.resolve(res).then(resolve, reject);
    });
  }) as typeof fetch;
  return { fetch: f, calls };
}

const cfg = (over: Partial<ModelConfig>): ModelConfig => ({ baseUrl: `https://t${Math.random().toString(36).slice(2)}.test/v1`, apiKey: "sk-test-key-1234567890abcdef", model: "m", ...over });

async function run(c: ModelConfig, signal?: AbortSignal) {
  let text = "";
  const deltas: string[] = [];
  try {
    for await (const d of streamChat(c, "SYS", "USER", signal)) (text += d), deltas.push(d);
    return { text, deltas, error: null as Error | null };
  } catch (e) {
    return { text, deltas, error: e as Error };
  }
}

const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const delta = (content: unknown, extra: Record<string, unknown> = {}) => chunk({ choices: [{ index: 0, delta: { content, ...extra } }] });

test("chat: split bytes, CRLF, comments, reasoning deltas skipped", async () => {
  const body = [
    ": OPENROUTER PROCESSING\r\n\r\n",
    delta("", { role: "assistant" }).replace(/\n/g, "\r\n"),
    chunk({ choices: [{ delta: { reasoning_content: "secret thoughts" } }] }),
    chunk({ choices: [{ delta: { reasoning: "more thoughts" } }] }),
    delta("root = "),
    delta("Stack([])\n"),
    "data: [DONE]\n\n",
  ].join("");
  // Cut the bytes at awkward places, including inside a multibyte-free JSON line and a CRLF.
  const pieces = [body.slice(0, 7), body.slice(7, 40), body.slice(40, 41), body.slice(41, 150), body.slice(150)];
  const m = mock(() => streamed(pieces));
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.error, null);
  assert.equal(r.text, "root = Stack([])\n");
  const c = m.calls[0]!;
  assert.match(c.url, /\/chat\/completions$/);
  assert.equal(c.headers.authorization, "Bearer sk-test-key-1234567890abcdef");
  assert.deepEqual(c.body.messages, [{ role: "system", content: "SYS" }, { role: "user", content: "USER" }]);
  assert.equal(c.body.stream, true);
});

test("chat: data lines with no blank line between them still stream one by one", async () => {
  const m = mock(() => streamed([`data: ${JSON.stringify({ choices: [{ delta: { content: "a" } }] })}\n`, { wait: 20 }, `data: ${JSON.stringify({ choices: [{ delta: { content: "b" } }] })}\n`, "data: [DONE]\n"]));
  const r = await run(cfg({ fetch: m.fetch }));
  assert.deepEqual(r.deltas, ["a", "b"]);
});

test("chat: <think> blocks are dropped even when the tags are split across chunks; typed content parts keep text only", async () => {
  const m = mock(() => streamed([delta("  <thi"), delta("nk>plan the "), delta("screen</th"), delta("ink>\n\nroot = "), delta([{ type: "thinking", thinking: [{ type: "text", text: "x" }] }, { type: "text", text: "Stack([])" }]), "data: [DONE]\n\n"]));
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.text, "root = Stack([])");
});

test("anthropic: Messages API headers and body, only text deltas", async () => {
  const ev = (type: string, o: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;
  const m = mock(() =>
    streamed([
      ev("message_start", { message: { id: "msg_1" } }),
      ev("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "" } }),
      ev("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }),
      ev("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "abc" } }),
      ev("ping", {}),
      ev("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
      ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "root = " } }),
      ev("content_block_delta", { index: 1, delta: { type: "text_delta", text: "Stack([])" } }),
      ev("message_delta", { delta: { stop_reason: "end_turn" } }),
      ev("message_stop", {}),
    ]),
  );
  const r = await run(cfg({ api: "anthropic", fetch: m.fetch }));
  assert.equal(r.error, null);
  assert.equal(r.text, "root = Stack([])");
  const c = m.calls[0]!;
  assert.match(c.url, /\/messages$/);
  assert.equal(c.headers["x-api-key"], "sk-test-key-1234567890abcdef");
  assert.equal(c.headers["anthropic-version"], "2023-06-01");
  assert.equal(c.headers.authorization, undefined);
  assert.equal(c.body.system, "SYS");
  assert.deepEqual(c.body.messages, [{ role: "user", content: "USER" }]);
  assert.equal(typeof c.body.max_tokens, "number");
});

test("anthropic: an overloaded error before any text is retried; after text it is not", async () => {
  const err = `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`;
  const ok = `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "hi" } })}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`;
  const m = mock((_c, n) => streamed([n === 1 ? err : ok]));
  const r = await run(cfg({ api: "anthropic", fetch: m.fetch, retries: 2 }));
  assert.equal(r.text, "hi");
  assert.equal(m.calls.length, 2);

  const late = `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "part" } })}\n\n${err}`;
  const m2 = mock(() => streamed([late]));
  const r2 = await run(cfg({ api: "anthropic", fetch: m2.fetch, retries: 2 }));
  assert.equal(r2.text, "part");
  assert.match(String(r2.error?.message), /Overloaded/);
  assert.equal(m2.calls.length, 1, "no retry after the first token");
});

test("responses: output_text deltas only, instructions + input, store off", async () => {
  const ev = (o: object) => `event: ${(o as { type: string }).type}\ndata: ${JSON.stringify(o)}\n\n`;
  const m = mock(() =>
    streamed([
      ev({ type: "response.created", response: { id: "r1" } }),
      ev({ type: "response.reasoning_summary_text.delta", delta: "thinking…" }),
      ev({ type: "response.output_text.delta", delta: "root = " }),
      ev({ type: "response.output_text.delta", delta: "Stack([])" }),
      ev({ type: "response.completed", response: { id: "r1" } }),
    ]),
  );
  const r = await run(cfg({ api: "responses", fetch: m.fetch }));
  assert.equal(r.text, "root = Stack([])");
  const c = m.calls[0]!;
  assert.match(c.url, /\/responses$/);
  assert.equal(c.body.instructions, "SYS");
  assert.equal(c.body.input, "USER");
  assert.equal(c.body.store, false);
  assert.equal(typeof c.body.max_output_tokens, "number");
});

test("a chat model that only speaks Responses is switched over, and remembered", async () => {
  const base = cfg({});
  const m = mock((c) =>
    c.url.endsWith("/chat/completions")
      ? new Response(JSON.stringify({ error: { message: "This model is only supported in v1/responses and not in v1/chat/completions." } }), { status: 404 })
      : streamed([`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\n`, `data: {"type":"response.completed"}\n\n`]),
  );
  const r = await run({ ...base, fetch: m.fetch });
  assert.equal(r.text, "ok");
  assert.deepEqual(m.calls.map((c) => c.url.split("/").pop()), ["completions", "responses"]);
  await run({ ...base, fetch: m.fetch });
  assert.equal(m.calls.length, 3, "second time goes straight to /responses");
  assert.match(m.calls[2]!.url, /\/responses$/);
});

test("a 404 after the switch to /responses names that endpoint", async () => {
  const m = mock((c) =>
    c.url.endsWith("/chat/completions")
      ? new Response(JSON.stringify({ error: { message: "This model is only supported in v1/responses and not in v1/chat/completions." } }), { status: 404 })
      : new Response(JSON.stringify({ error: { message: "Not Found" } }), { status: 404 }),
  );
  const r = await run(cfg({ fetch: m.fetch, model: "only-responses" }));
  assert.match(r.error?.message ?? "", /doesn't know the model "only-responses", or has no \/v1\/responses \(404\)/);
});

test("a request the model turns down names the endpoint and the format it was sent in, and really used it", async () => {
  const m = mock(() => new Response(JSON.stringify({ error: { message: "Model 'house-large' does not support completions requests." } }), { status: 400 }));
  const r = await run(cfg({ fetch: m.fetch, model: "house-large", api: "responses" }));
  assert.ok(m.calls.length >= 1 && m.calls.every((c) => c.url.endsWith("/v1/responses")), m.calls.map((c) => c.url).join(" "));
  assert.ok("input" in m.calls[0]!.body, "a Responses body, not a chat one");
  assert.match(r.error?.message ?? "", /^POST \/v1\/responses: 400 from [^,]+, asked in the Responses format\. Model 'house-large' does not support completions requests\.$/);
  const c = mock(() => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 400 }));
  const rc = await run(cfg({ fetch: c.fetch, model: "m" }));
  assert.match(rc.error?.message ?? "", /^POST \/v1\/chat\/completions: 400 from .*, asked in the Chat Completions format\. nope$/);
});

test("quirks: temperature and max_tokens 400s are adapted to once", async () => {
  const m = mock((c) => {
    if ("temperature" in c.body) return new Response(JSON.stringify({ error: { message: "Unsupported value: 'temperature' does not support 0.2 with this model." } }), { status: 400 });
    if ("max_tokens" in c.body) return new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }), { status: 400 });
    return streamed([delta("ok"), "data: [DONE]\n\n"]);
  });
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.text, "ok");
  assert.equal(m.calls.length, 3);
  assert.ok(!("temperature" in m.calls[2]!.body) && "max_completion_tokens" in m.calls[2]!.body);
});

test("reasoning effort: sent as reasoning_effort (chat) and reasoning.effort (responses); a model that refuses it is learned once", async () => {
  const chat = mock((c) => {
    if ("reasoning_effort" in c.body) return new Response(JSON.stringify({ error: { message: "Unrecognized request argument supplied: reasoning_effort" } }), { status: 400 });
    return streamed([delta("ok"), "data: [DONE]\n\n"]);
  });
  const c = cfg({ fetch: chat.fetch, effort: "low" });
  assert.equal((await run(c)).text, "ok");
  assert.equal(chat.calls[0]!.body.reasoning_effort, "low");
  assert.ok(!("reasoning_effort" in chat.calls[1]!.body));
  assert.equal((await run(c)).text, "ok");
  assert.equal(chat.calls.length, 3); // remembered: no second refusal
  const plain = mock(() => streamed([delta("ok"), "data: [DONE]\n\n"]));
  await run(cfg({ fetch: plain.fetch }));
  assert.ok(!("reasoning_effort" in plain.calls[0]!.body)); // nothing sent unless asked
  const resp = mock(() => streamed([chunk({ type: "response.output_text.delta", delta: "ok" }), chunk({ type: "response.completed" })]));
  assert.equal((await run(cfg({ fetch: resp.fetch, api: "responses", effort: "minimal" }))).text, "ok");
  assert.deepEqual(resp.calls[0]!.body.reasoning, { effort: "minimal" });
});

test("a model whose output limit is lower learns it from the 400; thinking until the budget runs out is a clear error", async () => {
  const m = mock((c) =>
    c.body.max_tokens > 4096
      ? new Response(JSON.stringify({ error: { message: `max_tokens is too large: ${c.body.max_tokens}. This model supports at most 4096 completion tokens, whereas you provided ${c.body.max_tokens}.` } }), { status: 400 })
      : streamed([delta("ok"), "data: [DONE]\n\n"]),
  );
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.text, "ok");
  assert.equal(m.calls[1]!.body.max_tokens, 4096);

  const thought = mock(() => streamed([chunk({ choices: [{ delta: { reasoning: "…" } }] }), chunk({ choices: [{ delta: {}, finish_reason: "length" }] }), "data: [DONE]\n\n"]));
  const r2 = await run(cfg({ fetch: thought.fetch }));
  assert.match(String(r2.error?.message), /whole budget thinking/);
  assert.equal(thought.calls[0]!.body.max_tokens, 12000);
});

test("429 and 5xx are retried before the first token (Retry-After honoured); 401 is not", async () => {
  const m = mock((_c, n) => (n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "0" } }) : n === 2 ? new Response("bad gateway", { status: 502 }) : streamed([delta("ok"), "data: [DONE]\n\n"])));
  const t0 = Date.now();
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.text, "ok");
  assert.equal(m.calls.length, 3);
  assert.ok(Date.now() - t0 < 4000);

  const key = "sk-live-secret-abcdefghijklmnop";
  const m2 = mock(() => new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${key}` } }), { status: 401 }));
  const r2 = await run(cfg({ apiKey: key, fetch: m2.fetch }));
  assert.equal(m2.calls.length, 1);
  assert.match(String(r2.error?.message), /turned the key down \(401\)/);
  assert.ok(!String(r2.error?.message).includes(key), "the key never appears in an error");
});

test("a stream that fails after the first token is not retried", async () => {
  const m = mock(() => streamed([delta("root = "), `data: ${JSON.stringify({ error: { message: "upstream overloaded", code: 503 } })}\n\n`]));
  const r = await run(cfg({ fetch: m.fetch, retries: 3 }));
  assert.equal(r.text, "root = ");
  assert.match(String(r.error?.message), /upstream overloaded/);
  assert.equal(m.calls.length, 1);
});

test("a key the provider quotes back in a streamed error never reaches the message", async () => {
  // A key with no well-known prefix, so only the exact-key scrub can catch it.
  const key = "q7Hk2Lm9Xz4Rt8Wp3Nv6Bc1Df5Gj0Ks";
  for (const body of [
    [chunk({ error: { message: `invalid api key ${key}`, type: "invalid_request_error" } })],
    [delta("root = "), chunk({ error: { message: `key ${key} is over quota` } })],
  ]) {
    const m = mock(() => streamed(body));
    const r = await run(cfg({ fetch: m.fetch, apiKey: key, retries: 0 }));
    assert.ok(r.error, "the stream fails");
    assert.ok(!String(r.error.message).includes(key), r.error.message);
    assert.match(String(r.error.message), /\[redacted\]/);
  }
});

test("no answer within the limit is a clear error, not a hang; an answered stream may think quietly", async () => {
  const hang = mock(() => new Promise<Response>(() => {}));
  const t0 = Date.now();
  const r2 = await run(cfg({ fetch: hang.fetch, firstByteMs: 250 }));
  assert.match(String(r2.error?.message), /didn't answer within 1 seconds?/);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(hang.calls.length, 1, "a timeout is not retried");

  // Headers came back: a reasoning model that sends nothing while it thinks is not cut off by firstByteMs…
  const thinker = mock(() => streamed([{ wait: 500 }, delta("root = Screen([])"), "data: [DONE]\n\n"]));
  const ok = await run(cfg({ fetch: thinker.fetch, firstByteMs: 250, idleMs: 2000 }));
  assert.equal(ok.error, null);
  assert.equal(ok.text, "root = Screen([])");

  // …but one that stays silent past the idle limit is.
  const m = mock(() => streamed([{ never: true }]));
  const r = await run(cfg({ fetch: m.fetch, firstByteMs: 250, idleMs: 300 }));
  assert.match(String(r.error?.message), /went quiet before answering/);
  assert.equal(m.calls.length, 1, "a timeout is not retried");

  const stall = mock(() => streamed([delta("a"), { never: true }]));
  const r3 = await run(cfg({ fetch: stall.fetch, idleMs: 250 }));
  assert.equal(r3.text, "a");
  assert.match(String(r3.error?.message), /stopped sending partway/);
});

test("abort ends the request and the stream", async () => {
  const m = mock(() => streamed([delta("a"), { wait: 5000 }, delta("b")]));
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 100);
  const t0 = Date.now();
  const r = await run(cfg({ fetch: m.fetch }), ctl.signal);
  assert.equal(r.text, "a");
  assert.ok(r.error);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(m.calls[0]!.init.signal?.aborted, true);
});

test("a server that ignores stream:true and answers JSON still works", async () => {
  const m = mock(() => new Response(JSON.stringify({ choices: [{ message: { content: "<think>x</think>root = Stack([])" } }] }), { headers: { "content-type": "application/json" } }));
  const r = await run(cfg({ fetch: m.fetch }));
  assert.equal(r.text, "root = Stack([])");
});

test("listModels: OpenAI, Together, Gemini and Anthropic shapes; key errors", async () => {
  const oa = mock(() => Response.json({ data: [{ id: "gpt-a", created: 1 }, { id: "text-embedding-3", created: 3 }, { id: "gpt-b", created: 2 }] }));
  assert.deepEqual(await listModels({ baseUrl: "https://api.openai.com/v1", apiKey: "k", fetch: oa.fetch }), [{ id: "gpt-b" }, { id: "gpt-a" }]);
  assert.equal(oa.calls[0]!.headers.authorization, "Bearer k");

  const tg = mock(() => Response.json([{ id: "meta/llama", display_name: "Llama" }, { id: "a/b" }]));
  assert.deepEqual(await listModels({ baseUrl: "https://api.together.xyz/v1", apiKey: "k", fetch: tg.fetch }), [{ id: "a/b" }, { id: "meta/llama", label: "Llama" }]);

  const gm = mock(() => Response.json({ object: "list", data: [{ id: "models/gemini-2.5-flash", object: "model" }] }));
  assert.deepEqual(await listModels({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: "k", fetch: gm.fetch }), [{ id: "gemini-2.5-flash" }]);

  const an = mock(() => Response.json({ data: [{ id: "claude-x", display_name: "Claude X", created_at: "2026-01-01T00:00:00Z" }] }));
  assert.deepEqual(await listModels({ baseUrl: "https://api.anthropic.com/v1", apiKey: "k", api: "anthropic", fetch: an.fetch }), [{ id: "claude-x", label: "Claude X" }]);
  assert.equal(an.calls[0]!.headers["x-api-key"], "k");
  assert.match(an.calls[0]!.url, /\/models\?limit=1000$/);

  const local = mock(() => Response.json({ data: [{ id: "llama3" }] }));
  await listModels({ baseUrl: "http://127.0.0.1:11434/v1", apiKey: "", fetch: local.fetch });
  assert.equal(local.calls[0]!.headers.authorization, undefined, "no key, no header");

  const bad = mock(() => new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 }));
  await assert.rejects(listModels({ baseUrl: "https://api.anthropic.com/v1", apiKey: "k", api: "anthropic", fetch: bad.fetch }), /turned the key down/);
});

test("configFromEnv: presets, inferred wire format, keyless local servers, legacy behaviour kept", () => {
  assert.deepEqual(
    { ...configFromEnv({ WAT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "a", WAT_MODEL: "claude-x" }) },
    { baseUrl: "https://api.anthropic.com/v1", apiKey: "a", model: "claude-x", temperature: 0.2, api: "anthropic" },
  );
  assert.equal(configFromEnv({ WAT_BASE_URL: "https://api.anthropic.com/v1/", WAT_API_KEY: "a" })?.api, "anthropic");
  assert.equal(configFromEnv({ WAT_PROVIDER: "ollama", WAT_MODEL: "llama3" })?.baseUrl, "http://127.0.0.1:11434/v1");
  assert.equal(configFromEnv({ WAT_BASE_URL: "http://127.0.0.1:8791/v1", WAT_MODEL: "mock" })?.apiKey, "");
  assert.equal(configFromEnv({ WAT_BASE_URL: "https://example.com/v1" }), null, "a remote server needs a key");
  assert.equal(configFromEnv({ OPENAI_API_KEY: "o" })?.baseUrl, "https://api.openai.com/v1");
  assert.equal(configFromEnv({ THESYS_API_KEY: "t" })?.baseUrl, "https://api.thesys.dev/v1");
  assert.equal(configFromEnv({ WAT_PROVIDER: "custom", WAT_API_KEY: "x" }), null);
  assert.equal(configFromEnv({ WAT_API_KEY: "k", WAT_BASE_URL: "https://x.test/v1/chat/completions" })?.baseUrl, "https://x.test/v1");
  assert.equal(configFromEnv({}), null);
});

test("checkBaseUrl: https anywhere, http only nearby, no credentials in URLs", () => {
  assert.equal(checkBaseUrl("https://api.example.com/v1"), null);
  assert.equal(checkBaseUrl("http://127.0.0.1:11434/v1"), null);
  assert.equal(checkBaseUrl("http://192.168.1.20:8000/v1"), null);
  assert.match(String(checkBaseUrl("http://api.example.com/v1")), /https/);
  assert.match(String(checkBaseUrl("https://user:pw@example.com/v1")), /credentials/);
  assert.match(String(checkBaseUrl("file:///etc/passwd")), /http/);
  assert.match(String(checkBaseUrl("nope")), /URL/);
});
