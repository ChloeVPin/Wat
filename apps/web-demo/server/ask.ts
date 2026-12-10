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
import type { WatContext } from "../../../packages/library/src/context";
import { configFromEnv, streamChat } from "../../../packages/library/src/model";
import { createGuard, fallbackProgram, repairMessage } from "../../../packages/library/src/guard";
import { redactDeep } from "../../../packages/tools/src/redact";
import { answerScreen, forScreens } from "../../panel/src/main/ai/harness";
import prompt from "./prompt.generated.json";

const PER_IP_PER_MIN = 8;
const GLOBAL_PER_DAY = 1500;
const hits = new Map<string, number[]>();
let day = { key: "", count: 0 };

const guard = createGuard((prompt as unknown as { schema: LibraryJSONSchema }).schema);

function limited(ip: string): boolean {
  const now = Date.now();
  const key = new Date(now).toISOString().slice(0, 10);
  if (day.key !== key) day = { key, count: 0 };
  if (day.count >= GLOBAL_PER_DAY) return true;
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= PER_IP_PER_MIN) return true;
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  day.count++;
  return false;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Enough of a WatContext for the guard's route check and fallback screen. */
const contextShaped = (c: Record<string, unknown>) =>
  !!c.last && typeof c.last === "object" && typeof (c.last as { cwd?: unknown }).cwd === "string" && typeof c.lastWorkday === "string";

export async function handleAsk(req: Request, env: Record<string, string | undefined>): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "method" });
  const cfg = configFromEnv(env);
  if (!cfg || !cfg.model) return json(503, { error: "no-model" });
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (limited(ip)) return json(429, { error: "rate-limited" });

  const text = await req.text();
  if (text.length > 16_000) return json(413, { error: "too-large" });
  let context: unknown;
  try {
    context = JSON.parse(text)?.context;
  } catch {
    return json(400, { error: "bad-json" });
  }
  if (!context || typeof context !== "object") return json(400, { error: "no-context" });
  const q = (context as { question?: unknown }).question;
  if (q != null && (typeof q !== "string" || q.length > 300)) return json(400, { error: "bad-question" });
  if (!contextShaped(context as Record<string, unknown>)) return json(400, { error: "bad-context" });

  const redacted = redactDeep(context) as WatContext;
  const user = JSON.stringify(redacted);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        await answerScreen({
          stream: (system, u, signal) => streamChat(forScreens(cfg, env), system, u, signal),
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
