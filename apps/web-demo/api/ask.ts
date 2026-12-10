/**
 * POST /api/ask, the hosted demo's model route, as every host runs it: Vercel ships it as an edge
 * function and `pnpm demo:serve` imports it on Node, both from the one bundle scripts/build-route.mjs
 * makes (`pnpm demo` serves server/ask.ts straight from source instead). The model comes from the
 * host's environment: WAT_API_KEY, WAT_BASE_URL, WAT_MODEL. Without them the route answers
 * {"recorded": true} and the page replays recorded screens, and says so.
 */
import { handleAsk } from "../server/ask";

export const config = { runtime: "edge" };

/**
 * The host's environment, read per request and each variable by its name: Vercel's edge runtime
 * gives a function only the variables it names (scripts/vercel-output.mjs lists them from the
 * bundle). The model (model.ts configFromEnv, harness.ts) and a shared rate-limit store (limits.ts).
 */
const hostEnv = (): Record<string, string | undefined> => ({
  WAT_API_KEY: process.env.WAT_API_KEY,
  WAT_BASE_URL: process.env.WAT_BASE_URL,
  WAT_MODEL: process.env.WAT_MODEL,
  WAT_PROVIDER: process.env.WAT_PROVIDER,
  WAT_API: process.env.WAT_API,
  WAT_REASONING_EFFORT: process.env.WAT_REASONING_EFFORT,
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  KV_REST_API_URL: process.env.KV_REST_API_URL,
  KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN,
});

export default async function handler(req: Request): Promise<Response> {
  return keepAlive(await handleAsk(req, hostEnv()));
}

/**
 * A reasoning model can think for tens of seconds before its first word. The stream says something
 * at once and again every 15 s (an SSE comment, which the page skips), so no platform or proxy in
 * between takes it for a stalled response and cuts it. Each chunk of the route's stream is a whole
 * message, so a comment never lands inside one.
 */
function keepAlive(res: Response, everyMs = 15_000): Response {
  if (!res.body || !res.headers.get("content-type")?.startsWith("text/event-stream")) return res;
  const ping = new TextEncoder().encode(": wat\n\n");
  const reader = res.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  let open = true;
  const stop = () => {
    open = false;
    clearInterval(timer);
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(ping);
      timer = setInterval(() => open && controller.enqueue(ping), everyMs);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (!open) return;
      if (done) {
        stop();
        controller.close();
      } else controller.enqueue(value);
    },
    cancel(reason) {
      stop();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, headers: res.headers });
}
