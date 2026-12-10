/**
 * Streaming model client for any provider. Runs in Node (Electron main, evals) and in
 * serverless/edge routes: fetch only, no Node imports. The API key never reaches a renderer.
 *
 * Three wire formats come out as the same plain-text deltas: OpenAI-compatible Chat Completions
 * (most providers), the OpenAI Responses API (models that only speak it) and Anthropic Messages.
 * Reasoning never reaches the screen. A provider that doesn't answer (no response headers) gets a
 * clear error after 30 seconds; once it has answered, a model may think quietly for up to the idle
 * limit (some send nothing until their reasoning is done). 429s, 5xx and dropped connections are
 * retried, but only before the first token.
 */
import { redact } from "@wat/tools/redact";

export type ApiKind = "chat" | "responses" | "anthropic";
export type Effort = "minimal" | "low" | "medium" | "high";

export type ModelConfig = {
  baseUrl: string;
  /** "" for local servers that need none */
  apiKey: string;
  model: string;
  /** wire format; default "chat" (OpenAI-compatible) */
  api?: ApiKind;
  temperature?: number;
  maxTokens?: number;
  /** how hard a reasoning model thinks before it writes (reasoning_effort / reasoning.effort); dropped where a provider refuses it */
  effort?: Effort;
  headers?: Record<string, string>;
  /** give up when the provider hasn't answered (no response headers) in this long (default 30 s) */
  firstByteMs?: number;
  /** give up when an answered stream stays silent this long, before or between tokens (default 120 s) */
  idleMs?: number;
  /** retries for 429, 5xx and network errors, before the first token only (default 3) */
  retries?: number;
  fetch?: typeof fetch;
};

export type PresetId =
  | "openai" | "anthropic" | "gemini" | "openrouter" | "groq" | "together" | "mistral"
  | "deepseek" | "xai" | "ollama" | "lmstudio" | "thesys" | "subq" | "custom";

export type Preset = {
  id: PresetId;
  label: string;
  baseUrl: string;
  api: ApiKind;
  /** environment variables that may hold a key for it, first wins */
  keyEnv: string[];
  needsKey: boolean;
  /** the user may point it somewhere else (local servers, custom) */
  editableUrl: boolean;
  /** where to get a key */
  keyUrl?: string;
  headers?: Record<string, string>;
};

export const DEFAULT_BASE_URL = "https://api.thesys.dev/v1";

export const PRESETS: readonly Preset[] = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", api: "chat", keyEnv: ["OPENAI_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", api: "anthropic", keyEnv: ["ANTHROPIC_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "gemini", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", api: "chat", keyEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", api: "chat", keyEnv: ["OPENROUTER_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://openrouter.ai/keys", headers: { "X-Title": "wat" } },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", api: "chat", keyEnv: ["GROQ_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://console.groq.com/keys" },
  { id: "together", label: "Together", baseUrl: "https://api.together.xyz/v1", api: "chat", keyEnv: ["TOGETHER_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://api.together.ai/settings/api-keys" },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", api: "chat", keyEnv: ["MISTRAL_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://console.mistral.ai/api-keys" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", api: "chat", keyEnv: ["DEEPSEEK_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "xai", label: "xAI", baseUrl: "https://api.x.ai/v1", api: "chat", keyEnv: ["XAI_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://console.x.ai" },
  { id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", api: "chat", keyEnv: [], needsKey: false, editableUrl: true },
  { id: "lmstudio", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", api: "chat", keyEnv: [], needsKey: false, editableUrl: true },
  { id: "thesys", label: "Thesys", baseUrl: DEFAULT_BASE_URL, api: "chat", keyEnv: ["THESYS_API_KEY"], needsKey: true, editableUrl: false, keyUrl: "https://console.thesys.dev" },
  { id: "subq", label: "SubQ", baseUrl: "https://api.subq.ai/v1", api: "chat", keyEnv: ["SUBQ_API_KEY"], needsKey: true, editableUrl: false },
  { id: "custom", label: "Custom", baseUrl: "", api: "chat", keyEnv: [], needsKey: false, editableUrl: true },
];

export const presetById = (id: string | undefined): Preset | undefined => PRESETS.find((p) => p.id === id);

/** The preset whose endpoint this is, so a bare base URL still gets the right wire format. */
export function presetForUrl(baseUrl: string): Preset | undefined {
  const url = normalizeBaseUrl(baseUrl);
  return PRESETS.find((p) => p.baseUrl && !p.editableUrl && (url === p.baseUrl || url.startsWith(p.baseUrl + "/")));
}

/** Trim, drop trailing slashes, and drop an endpoint path pasted along with the base. */
export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").replace(/\/(chat\/completions|responses|messages)$/, "");
}

/** Loopback, private ranges and .local names: places a key does not cross the internet. */
export function isLocalUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  return (
    host === "localhost" || host === "::1" || host.endsWith(".local") || host.endsWith(".localhost") ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^f[cd][0-9a-f]{2}:/i.test(host)
  );
}

/** A base URL wat will talk to: http(s), and plain http only on this machine or the local network. */
export function checkBaseUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(normalizeBaseUrl(url));
  } catch {
    return "That isn't a URL.";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Use an http(s) URL.";
  if (u.username || u.password) return "Leave credentials out of the URL; set a key instead.";
  if (u.protocol === "http:" && !isLocalUrl(u.href)) return "Use https for a server that isn't on this machine or your network.";
  return null;
}

const ENV_API = (v: string | undefined): ApiKind | undefined => (v === "chat" || v === "responses" || v === "anthropic" ? v : undefined);
const ENV_EFFORT = (v: string | undefined): Effort | undefined => (v === "minimal" || v === "low" || v === "medium" || v === "high" ? v : undefined);

export function configFromEnv(env: Record<string, string | undefined>): ModelConfig | null {
  const preset = presetById(env.WAT_PROVIDER?.trim().toLowerCase());
  const presetKey = preset?.keyEnv.map((k) => env[k]).find(Boolean);
  const apiKey = env.WAT_API_KEY || (preset ? presetKey : env.THESYS_API_KEY || env.NEBIUS_API_KEY || env.OPENAI_API_KEY) || "";
  const baseUrl = normalizeBaseUrl(
    env.WAT_BASE_URL ||
      (preset
        ? preset.baseUrl
        : env.THESYS_API_KEY ? DEFAULT_BASE_URL : env.NEBIUS_API_KEY ? "https://api.tokenfactory.nebius.com/v1" : "https://api.openai.com/v1"),
  );
  // Local servers (Ollama, LM Studio) take no key; everything else needs one.
  const keyless = (preset && !preset.needsKey) || (!!env.WAT_BASE_URL && isLocalUrl(baseUrl));
  if (!apiKey && !keyless) return null;
  if (!baseUrl) return null;
  const api = ENV_API(env.WAT_API) ?? preset?.api ?? presetForUrl(baseUrl)?.api ?? "chat";
  const effort = ENV_EFFORT(env.WAT_REASONING_EFFORT?.trim().toLowerCase());
  return { baseUrl, apiKey, model: env.WAT_MODEL || "", temperature: 0.2, api, ...(effort ? { effort } : {}), ...(preset?.headers ? { headers: preset.headers } : {}) };
}

// ───────────────────────── requests ─────────────────────────

/** What a provider turned out not to accept, learned from its 4xx and remembered per model. */
type Quirks = { noTemperature?: boolean; completionTokens?: boolean; responses?: boolean; maxTokens?: number; noStore?: boolean; noEffort?: boolean };
const quirks = new Map<string, Quirks>();

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function authHeaders(api: ApiKind, apiKey: string): Record<string, string> {
  if (api === "anthropic") return { "anthropic-version": "2023-06-01", ...(apiKey ? { "x-api-key": apiKey } : {}) };
  return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
}

/**
 * Output budget. Reasoning models spend most of it before the first visible token (6000 left a
 * hard question with nothing written), so chat and Responses get room; a provider whose models
 * allow less says so in a 400, and adapt() learns its number. Anthropic runs without extended
 * thinking, so the program alone fits.
 */
const BUDGET: Record<ApiKind, number> = { chat: 12000, responses: 16000, anthropic: 8000 };
const budget = (api: ApiKind, cfg: ModelConfig, q: Quirks) => Math.min(cfg.maxTokens ?? BUDGET[api], q.maxTokens ?? Infinity);

function request(api: ApiKind, cfg: ModelConfig, q: Quirks, system: string, user: string): { url: string; body: unknown } {
  const temperature = q.noTemperature ? {} : { temperature: cfg.temperature ?? 0.2 };
  const limit = budget(api, cfg, q);
  const effort = cfg.effort && !q.noEffort ? cfg.effort : null;
  if (api === "anthropic") {
    return { url: `${cfg.baseUrl}/messages`, body: { model: cfg.model, stream: true, max_tokens: limit, system, messages: [{ role: "user", content: user }], ...temperature } };
  }
  if (api === "responses") {
    return { url: `${cfg.baseUrl}/responses`, body: { model: cfg.model, stream: true, ...(q.noStore ? {} : { store: false }), instructions: system, input: user, max_output_tokens: limit, ...temperature, ...(effort ? { reasoning: { effort } } : {}) } };
  }
  return {
    url: `${cfg.baseUrl}/chat/completions`,
    body: {
      model: cfg.model,
      stream: true,
      ...temperature,
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(q.completionTokens ? { max_completion_tokens: limit } : { max_tokens: limit }),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    },
  };
}

/** Learn from a 4xx what to change. Returns the new quirks, or null when there is nothing to learn. */
function adapt(api: ApiKind, q: Quirks, status: number, body: string, limit: number, effort = false): Quirks | null {
  if (api === "chat" && !q.responses && /v1\/responses|only supported (?:in|by|on|with) (?:the )?(?:v1\/)?responses|use the responses api/i.test(body)) return { ...q, responses: true };
  if (status === 404) return null;
  if (effort && !q.noEffort && /reasoning_effort|reasoning\.effort|\breasoning\b/i.test(body)) return { ...q, noEffort: true };
  if (/temperature/i.test(body) && !q.noTemperature) return { ...q, noTemperature: true };
  if (api === "responses" && /\bstore\b/i.test(body) && !q.noStore) return { ...q, noStore: true };
  if (api === "chat" && /max_tokens/i.test(body) && /max_completion_tokens|unsupported/i.test(body) && !q.completionTokens) return { ...q, completionTokens: true };
  if (/max_(?:output_|completion_)?tokens|output tokens|completion tokens/i.test(body)) {
    const nums = [...body.matchAll(/\b(\d{3,7})\b/g)].map((m) => Number(m[1])).filter((n) => n >= 256 && n < limit);
    if (nums.length) return { ...q, maxTokens: Math.max(...nums) };
  }
  return null;
}

/** An error message a person can act on, with any key-shaped text removed. */
/** How each dialect is called in an error: the API format wat used for the request. */
const DIALECT: Record<ApiKind, string> = { chat: "Chat Completions", responses: "Responses", anthropic: "Messages" };

function describe(status: number, body: string, cfg: Pick<ModelConfig, "baseUrl" | "apiKey" | "model">, what: "answer" | "models" = "answer", url = "", api?: ApiKind): string {
  let detail = body;
  try {
    const j = JSON.parse(body);
    const e = j?.error ?? j;
    detail = (typeof e === "string" ? e : e?.message ?? e?.error?.message ?? j?.message ?? body) as string;
  } catch {
    /* not JSON */
  }
  detail = scrub(String(detail).replace(/\s+/g, " ").trim(), cfg.apiKey).slice(0, 200);
  const at = host(cfg.baseUrl);
  const tail = detail ? ` ${detail}` : "";
  if (status === 401 || status === 403) return `${at} turned the key down (${status}). Check the key and try again.${tail}`;
  if (what === "models") return `${at} has no models list wat can read (${status}).${tail}`;
  // Name the endpoint: after a switch to /responses, a 404 there is often the endpoint, not the model.
  let path = "";
  try {
    path = url ? new URL(url).pathname : "";
  } catch {
    /* no path */
  }
  if (status === 404) return `${at} doesn't know the model "${cfg.model}", or has no ${path || "such endpoint"} (404).${tail}`;
  if (status === 429) return `${at} is rate limiting (429). Wait a moment and try again.${tail}`;
  if (status >= 500) return `${at} had a server error (${status}). Try again shortly.${tail}`;
  // Anything else: the request as sent (method, endpoint, dialect) and what the server said back.
  return `${path ? `POST ${path}` : "The request"}: ${status} from ${at}${api ? `, asked in the ${DIALECT[api]} format` : ""}.${tail}`;
}

export function scrub(text: string, apiKey?: string): string {
  let t = text;
  if (apiKey && apiKey.length >= 8) t = t.split(apiKey).join("[redacted]");
  return redact(t).text;
}

const RETRY = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 521, 522, 524, 529]);

function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener("abort", stop);
      resolve();
    }
    function stop() {
      clearTimeout(t);
      reject(signal!.reason ?? new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** Backoff before retry n (1-based): Retry-After when the provider says (capped), else 0.8 s, 2 s, 4.5 s with jitter. */
function backoff(n: number, res?: Response): number {
  const after = res?.headers.get("retry-after");
  if (after) {
    const s = Number(after);
    const ms = Number.isFinite(s) ? s * 1000 : Date.parse(after) - Date.now();
    if (ms >= 0) return Math.min(ms, 10_000);
  }
  return [800, 2000, 4500][Math.min(n, 3) - 1]! * (0.85 + Math.random() * 0.3);
}

class StreamError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

// ───────────────────────── stream ─────────────────────────

export async function* streamChat(cfg: ModelConfig, system: string, user: string, signal?: AbortSignal): AsyncGenerator<string> {
  if (!cfg.model) throw new Error("No model configured. Set WAT_MODEL.");
  const doFetch = cfg.fetch ?? globalThis.fetch;
  const key = `${cfg.baseUrl}|${cfg.model}`;
  const firstByteMs = cfg.firstByteMs ?? 30_000;
  const idleMs = cfg.idleMs ?? 120_000;
  const maxRetries = cfg.retries ?? 3;
  let retries = 0;
  let adaptations = 0;

  for (;;) {
    const q = quirks.get(key) ?? {};
    const api: ApiKind = (cfg.api ?? "chat") === "chat" && q.responses ? "responses" : (cfg.api ?? "chat");
    const { url, body } = request(api, cfg, q, system, user);

    // One controller per attempt: the caller's abort and our own timeouts both end it.
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(signal?.reason);
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
    signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number, why: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = why;
        ctl.abort(new StreamError(why));
      }, ms);
    };
    const quiet = `${host(cfg.baseUrl)} didn't answer within ${Math.max(1, Math.round(firstByteMs / 1000))} seconds. Try again, or pick a faster model.`;
    arm(firstByteMs, quiet);
    let yielded = false;
    try {
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          signal: ctl.signal,
          headers: { "content-type": "application/json", accept: "text/event-stream", ...authHeaders(api, cfg.apiKey), ...cfg.headers },
          body: JSON.stringify(body),
        });
      } catch (e) {
        if (signal?.aborted) throw e;
        if (timedOut) throw new Error(timedOut);
        if (retries < maxRetries) {
          await waitFor(backoff(++retries), signal);
          continue;
        }
        const why = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e);
        if (/ECONNREFUSED/.test(why) && isLocalUrl(cfg.baseUrl)) throw new Error(`Nothing is answering at ${host(cfg.baseUrl)}. Is the model server running?`);
        throw new Error(`Couldn't reach ${host(cfg.baseUrl)}. ${scrub(why, cfg.apiKey)}`);
      }

      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        if (res.status >= 400 && res.status < 500 && res.status !== 429 && adaptations < 4) {
          const next = adapt(api, q, res.status, text, budget(api, cfg, q), !!cfg.effort && api !== "anthropic");
          if (next) {
            quirks.set(key, next);
            adaptations++;
            continue;
          }
        }
        if (RETRY.has(res.status) && retries < maxRetries) {
          await waitFor(backoff(++retries, res), signal);
          continue;
        }
        throw new Error(describe(res.status, text, cfg, "answer", url, api));
      }

      // It answered. Reasoning models may now think for a while before the first byte of the body.
      arm(idleMs, `${host(cfg.baseUrl)} went quiet before answering. Try again, or pick a faster model.`);
      const json = /application\/json/i.test(res.headers.get("content-type") ?? "");
      const events = json ? wholeBody(res.body) : sse(res.body, () => arm(idleMs, `${host(cfg.baseUrl)} stopped sending partway. Try again.`), ctl.signal);
      const strip = api === "chat" ? thinkStripper() : null;
      let cut = false;
      for await (const data of events) {
        const out = decode(api, data, json);
        if (out.error) {
          // A provider may quote the key back in an error event; it never leaves this process.
          out.error.message = scrub(out.error.message, cfg.apiKey);
          throw out.error;
        }
        cut ||= !!out.cut;
        const text = strip && out.text ? strip.push(out.text) : out.text;
        if (text) {
          yielded = true;
          yield text;
        }
        if (out.done) break;
      }
      const rest = strip?.flush();
      if (rest) yield rest;
      // A reasoning model that thought until the budget ran out: say so instead of an empty screen.
      if (cut && !yielded && !rest) throw new Error("The model used its whole budget thinking and wrote nothing. Try again, or pick a faster model.");
      return;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (timedOut) throw new Error(timedOut);
      if (!yielded && e instanceof StreamError && e.retryable && retries < maxRetries) {
        await waitFor(backoff(++retries), signal);
        continue;
      }
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      ctl.abort();
    }
  }
}

/**
 * Server-sent events, forgiving: CRLF or LF, comments and keep-alives skipped, multi-line data
 * joined, and a data line that is complete JSON on its own is dispatched at once (some servers
 * never send the blank line between events). Calls `tick` on every chunk to reset the idle timer.
 * An abort ends a pending read even when the fetch implementation doesn't wire it to the body.
 */
export async function* sse(body: ReadableStream<Uint8Array>, tick: () => void = () => {}, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const aborted = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(signal.reason);
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  aborted.catch(() => {});
  const decoder = new TextDecoder();
  let buf = "";
  let data: string[] = [];
  const complete = (s: string) => {
    if (s === "[DONE]") return true;
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  };
  try {
    for (;;) {
      const { done, value } = await (signal ? Promise.race([reader.read(), aborted]) : reader.read());
      if (done) break;
      tick();
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.search(/\r\n|\r|\n/)) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + (buf[nl] === "\r" && buf[nl + 1] === "\n" ? 2 : 1));
        if (line === "") {
          if (data.length) yield data.join("\n");
          data = [];
          continue;
        }
        if (line.startsWith(":")) continue;
        if (!line.startsWith("data:")) continue; // event:, id:, retry: carry nothing we need
        const value = line.slice(line[5] === " " ? 6 : 5);
        if (!data.length && complete(value)) yield value;
        else data.push(value);
      }
    }
    buf += decoder.decode();
    if (buf.startsWith("data:")) data.push(buf.slice(buf[5] === " " ? 6 : 5));
    if (data.length) yield data.join("\n");
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** A server that ignored stream:true and answered with one JSON body. */
async function* wholeBody(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  yield await new Response(body).text();
}

type Decoded = { text?: string; done?: boolean; error?: Error; cut?: boolean };

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  // Some providers (Mistral reasoning models) send typed parts; keep only the text ones.
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === "object" && (p as { type?: string }).type === "text" ? String((p as { text?: unknown }).text ?? "") : "")).join("");
  return "";
}

function errorOf(e: unknown, fallback: string): StreamError {
  const msg = (typeof e === "string" ? e : (e as { message?: string })?.message) || fallback;
  const kind = typeof e === "object" && e ? String((e as { type?: string; code?: string }).type ?? (e as { code?: string }).code ?? "") : "";
  return new StreamError(`The model stopped with an error: ${redact(String(msg)).text.slice(0, 200)}`, /overload|rate|timeout|unavailable|server_error|api_error|internal|\b(429|5\d\d)\b/i.test(`${kind} ${msg}`));
}

function decode(api: ApiKind, data: string, whole: boolean): Decoded {
  if (data === "[DONE]") return { done: true };
  let j: Record<string, any>;
  try {
    j = JSON.parse(data);
  } catch {
    return {}; // keep-alive or junk
  }
  if (!j || typeof j !== "object") return {};
  if (api === "anthropic") {
    if (j.type === "content_block_delta" && j.delta?.type === "text_delta") return { text: String(j.delta.text ?? "") };
    if (j.type === "error") return { error: errorOf(j.error, "unknown error") };
    if (j.type === "message_delta" && j.delta?.stop_reason === "max_tokens") return { cut: true };
    if (j.type === "message_stop") return { done: true };
    if (whole && Array.isArray(j.content)) return { text: textOf(j.content), done: true };
    return {}; // message_start, thinking deltas, pings
  }
  if (api === "responses") {
    if (j.type === "response.output_text.delta") return { text: String(j.delta ?? "") };
    if (j.type === "response.completed") return { done: true };
    if (j.type === "response.incomplete") return { done: true, cut: true };
    if (j.type === "response.failed") return { error: errorOf(j.response?.error, "the response failed") };
    if (j.type === "error") return { error: errorOf(j.error ?? j, "unknown error") };
    if (whole && Array.isArray(j.output))
      return { text: j.output.flatMap((o: { content?: { type?: string; text?: string }[] }) => o?.content ?? []).filter((c: { type?: string }) => c?.type === "output_text").map((c: { text?: string }) => c.text ?? "").join(""), done: true };
    return {}; // reasoning summaries, item bookkeeping
  }
  if (j.error) return { error: errorOf(j.error, "unknown error") };
  const choice = j.choices?.[0];
  if (!choice) return {};
  // Only content is the answer; reasoning / reasoning_content / thinking fields are skipped.
  const cut = choice.finish_reason === "length";
  if (whole) return { text: textOf(choice.message?.content), done: true, cut };
  return { text: textOf(choice.delta?.content ?? choice.text), cut };
}

/** Models that reason inline (<think>…</think> before the answer, common on open-weight hosts). */
function thinkStripper() {
  let state: "lead" | "in" | "out" = "lead";
  let buf = "";
  const OPEN = "<think>";
  const CLOSE = "</think>";
  return {
    push(s: string): string {
      if (state === "out") return s;
      buf += s;
      if (state === "lead") {
        const t = buf.trimStart();
        if (t.length < OPEN.length && OPEN.startsWith(t)) return "";
        if (!t.startsWith(OPEN)) {
          state = "out";
          const all = buf;
          buf = "";
          return all;
        }
        state = "in";
        buf = t.slice(OPEN.length);
      }
      const end = buf.indexOf(CLOSE);
      if (end < 0) {
        buf = buf.slice(-CLOSE.length);
        return "";
      }
      state = "out";
      const after = buf.slice(end + CLOSE.length).replace(/^\s+/, "");
      buf = "";
      return after;
    },
    flush(): string {
      const rest = state === "lead" ? buf : "";
      buf = "";
      return rest;
    },
  };
}

// ───────────────────────── models list ─────────────────────────

export type ModelInfo = { id: string; label?: string };

const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|davinci|babbage|rerank|search-preview|computer-use|sora|guard/i;

/** The provider's models endpoint, chat-capable models first-class; the key is used here and never returned. */
export async function listModels(p: { baseUrl: string; apiKey: string; api?: ApiKind; headers?: Record<string, string>; fetch?: typeof fetch; signal?: AbortSignal; timeoutMs?: number }): Promise<ModelInfo[]> {
  const base = normalizeBaseUrl(p.baseUrl);
  const api = p.api ?? "chat";
  const signal = p.signal ? AbortSignal.any([p.signal, AbortSignal.timeout(p.timeoutMs ?? 15_000)]) : AbortSignal.timeout(p.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await (p.fetch ?? globalThis.fetch)(`${base}/models${api === "anthropic" ? "?limit=1000" : ""}`, { signal, headers: { accept: "application/json", ...authHeaders(api, p.apiKey), ...p.headers } });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || /timeout/i.test(e.message));
    throw new Error(timeout ? `${host(base)} didn't answer.` : `Couldn't reach ${host(base)}. ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : ""}`.trim());
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) throw new Error(describe(res.status, text, { baseUrl: base, apiKey: p.apiKey, model: "" }, "models"));
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`${host(base)} sent a models list wat can't read.`);
  }
  const list = (Array.isArray(j) ? j : ((j as { data?: unknown[]; models?: unknown[] }).data ?? (j as { models?: unknown[] }).models ?? [])) as Record<string, unknown>[];
  const seen = new Set<string>();
  const all: (ModelInfo & { created: number })[] = [];
  for (const m of list) {
    const raw = typeof m === "string" ? m : String(m?.id ?? m?.name ?? m?.model ?? "");
    const id = raw.replace(/^models\//, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof m === "object" ? String(m.display_name ?? m.displayName ?? m.name ?? "") : "";
    all.push({ id, ...(name && name !== raw && name !== id ? { label: name } : {}), created: typeof m === "object" ? Number(m.created ?? Date.parse(String(m.created_at ?? "")) / 1000) || 0 : 0 });
  }
  const chat = all.filter((m) => !NOT_CHAT.test(m.id));
  const out = chat.length ? chat : all;
  if (out.every((m) => m.created > 0)) out.sort((a, b) => b.created - a.created);
  else out.sort((a, b) => a.id.localeCompare(b.id));
  return out.map(({ id, label }) => (label ? { id, label } : { id }));
}

/** Models sometimes wrap output in a fence or add a stray preface. Keep only the program. */
export function cleanLang(text: string): string {
  let t = text;
  const fence = t.indexOf("```");
  if (fence >= 0) {
    const afterOpen = t.indexOf("\n", fence);
    const close = t.indexOf("```", afterOpen < 0 ? fence + 3 : afterOpen);
    t = afterOpen < 0 ? "" : t.slice(afterOpen + 1, close < 0 ? undefined : close);
  }
  const root = t.search(/^\s*root\s*=/m);
  if (root > 0 && !/^\s*[$A-Za-z_][\w$]*\s*=/.test(t)) t = t.slice(root);
  return t;
}
