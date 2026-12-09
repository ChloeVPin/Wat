/**
 * Minimal OpenAI-compatible streaming client. Runs in Node (Electron main, evals) and in
 * serverless/edge routes. The API key never reaches a renderer.
 */
export type ModelConfig = { baseUrl: string; apiKey: string; model: string; temperature?: number; maxTokens?: number };

export const DEFAULT_BASE_URL = "https://api.thesys.dev/v1";

export function configFromEnv(env: Record<string, string | undefined>): ModelConfig | null {
  const apiKey = env.WAT_API_KEY || env.THESYS_API_KEY || env.NEBIUS_API_KEY || env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseUrl =
    env.WAT_BASE_URL ||
    (env.THESYS_API_KEY ? DEFAULT_BASE_URL : env.NEBIUS_API_KEY ? "https://api.tokenfactory.nebius.com/v1" : "https://api.openai.com/v1");
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey, model: env.WAT_MODEL || "", temperature: 0.2 };
}

export async function* streamChat(cfg: ModelConfig, system: string, user: string, signal?: AbortSignal): AsyncGenerator<string> {
  if (!cfg.model) throw new Error("No model configured. Set WAT_MODEL.");
  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      stream: true,
      temperature: cfg.temperature ?? 0.2,
      max_tokens: cfg.maxTokens ?? 1400,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new Error(`Model request failed (${res.status}). ${body.slice(0, 200)}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const delta = JSON.parse(data)?.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta) yield delta;
      } catch {
        /* keep-alive or partial line */
      }
    }
  }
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
