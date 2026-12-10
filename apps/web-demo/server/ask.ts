/**
 * POST /api/ask for the web demo. Web-standard Request/Response so the same handler runs
 * in the Vite dev server and as an edge function. Imports are relative on purpose: the
 * function bundle has no workspace package dependencies.
 *
 * Every screen goes through the same harness as the desktop panel (apps/panel/src/main/ai/harness.ts):
 * gated while it streams, checked whole, one repair round, then a fallback. SSE messages:
 *   {delta}              more of the screen
 *   {program}            the screen so far, replacing what was sent (a statement was held back)
 *   {fixing}             the screen failed the checks; a corrected one is coming
 *   {revision, reason}   the corrected (or fallback) screen, complete
 *   {error}              nothing could be drawn
 */
import type { LibraryJSONSchema } from "@openuidev/lang-core";
import { configFromEnv, streamChat } from "../../../packages/library/src/model";
import { createGuard, fallbackProgram, repairMessage } from "../../../packages/library/src/guard";
import { redactDeep } from "../../../packages/tools/src/redact";
import { answerScreen, forScreens } from "../../panel/src/main/ai/harness";
import { modelEnv } from "./env";
import { contextFrom, limiterFromEnv, readCapped, type Limiter } from "./limits";
import prompt from "./prompt.generated.json";

const guard = createGuard((prompt as unknown as { schema: LibraryJSONSchema }).schema);
/** Per instance unless a shared store is configured (limits.ts says which, and what that means). */
let limiter: Limiter | null = null;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function handleAsk(req: Request, env: Record<string, string | undefined>): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method" });
  // (WAT_* and the key name of the preset WAT_PROVIDER names, nothing else: env.ts)
  const model = modelEnv(env);
  const cfg = configFromEnv(model);
  // No model on this deployment: not a failure, the page replays recorded screens (and says so).
  // A plain answer, so a visitor's console shows no error for it.
  if (!cfg || !cfg.model) return json(200, { recorded: true });
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (await (limiter ??= limiterFromEnv(env))(ip)) return json(429, { error: "rate-limited" });

  // Read no further than the cap, then keep only the one shape a context has (limits.ts).
  const text = await readCapped(req);
  if (text === null) return json(413, { error: "too-large" });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "bad-json" });
  }
  const shaped = contextFrom(body);
  if (!shaped.ok) return json(400, { error: shaped.error });

  const redacted = redactDeep(shaped.context);
  const user = JSON.stringify(redacted);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        await answerScreen({
          stream: (system, u, signal) => streamChat(forScreens(cfg, model), system, u, signal),
          system: (prompt as { system: string }).system, user, context: redacted, guard, signal: req.signal,
          emit: (e) => {
            if (e.type === "text") send({ delta: e.delta });
            else if (e.type === "program") send({ program: e.text });
            else if (e.type === "fixing") send({ fixing: e.problems, sent: e.sent });
            else send({ revision: e.text, reason: e.reason });
          },
          repairMessage, fallback: fallbackProgram,
        });
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (e) {
        if (!req.signal.aborted) send({ error: e instanceof Error ? e.message : "model error" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-wat-model": cfg.model } });
}
