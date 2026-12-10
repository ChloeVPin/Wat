/**
 * POST /api/ask, the hosted demo's model route, as every host runs it: Vercel ships it as an edge
 * function and `pnpm demo:serve` imports it on Node, both from the one bundle scripts/build-route.mjs
 * makes (`pnpm demo` serves server/ask.ts straight from source instead). The model comes from the
 * host's environment: WAT_API_KEY (or the key name of the preset WAT_PROVIDER names), WAT_BASE_URL,
 * WAT_MODEL; server/env.ts lists every variable read. Without a model the route answers
 * {"recorded": true} and the page replays recorded screens, and says so.
 */
import { configFromEnv } from "../../../packages/library/src/model";
import { handleAsk } from "../server/ask";
import { hostEnv, modelEnv } from "../server/env";

export const config = { runtime: "edge" };

/** The model this host's environment names, or null when the route replays recorded screens (serve.mjs says which at start). */
export const configuredModel = (): string | null => configFromEnv(modelEnv(hostEnv()))?.model || null;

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
