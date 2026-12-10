import type { AskEvent, AskFn } from "@wat/library/host";
import { redactDeep } from "@wat/tools/redact";
import type { Sim } from "./sim";
import { recordingFor } from "./scenarios";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Replay a recording through the real Renderer at a believable token cadence. */
async function* replay(lang: string, signal: AbortSignal): AsyncGenerator<AskEvent> {
  await sleep(380);
  let i = 0;
  while (i < lang.length && !signal.aborted) {
    const n = 6 + Math.floor(Math.random() * 16);
    yield { type: "text", delta: lang.slice(i, i + n) };
    i += n;
    await sleep(9 + Math.random() * 22);
  }
}

let liveDown = false;

export function makeAsk(sim: Sim, opts: { forceRecorded?: boolean } = {}): AskFn {
  return async function* ask({ question }, signal) {
    // Redacted here, as the app does before anything leaves it: "What wat sent" shows what the
    // model gets (the route redacts again; a question typed with a key in it never shows that key).
    const context = redactDeep(sim.context(question));
    yield { type: "context", context };

    if (!opts.forceRecorded && !liveDown) {
      try {
        const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ context }), signal });
        // {"recorded": true}: no model on this deployment, so every ask replays (an answer, not an
        // error; older routes said 503)
        if (res.headers.get("content-type")?.includes("application/json")) liveDown = res.ok || res.status === 503;
        else if (res.ok && res.body) {
          yield { type: "source", source: "live", model: res.headers.get("x-wat-model") ?? undefined };
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "", got = false;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf("\n\n")) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 2);
              if (!line.startsWith("data:")) continue;
              const data = line.slice(5).trim();
              if (data === "[DONE]") return;
              const msg = JSON.parse(data) as { delta?: string; error?: string; program?: string; fixing?: string[]; sent?: string; revision?: string; reason?: "repair" | "fallback" };
              if (msg.error && !got) throw new Error(msg.error);
              if (msg.delta) {
                got = true;
                yield { type: "text", delta: msg.delta };
              }
              // The route's guard (same as the panel's): a held-back statement, a caught mistake, its fix.
              if (msg.program !== undefined) yield { type: "program", text: msg.program };
              if (msg.fixing) yield { type: "fixing", problems: msg.fixing, sent: msg.sent };
              if (msg.revision !== undefined) {
                got = true;
                yield { type: "revision", text: msg.revision, reason: msg.reason ?? "repair" };
              }
            }
          }
          if (got) return;
        }
      } catch (e) {
        if (signal.aborted) return;
        console.warn("live model unavailable, replaying a recording", e);
      }
    }

    yield { type: "source", source: "recorded" };
    yield* replay(recordingFor(question, sim).lang, signal);
  };
}
