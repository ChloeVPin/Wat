import { planReads, plannedLooks, type AskEvent, type AskFn, type Look, type ReadCache } from "@wat/library/host";
import type { WatContext } from "@wat/library";
import { redactDeep } from "@wat/tools/redact";
import type { Sim } from "./sim";
import { recordingFor } from "./scenarios";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sleepOr = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
  });

/** Events from more than one place (the answer, reads as they land), handed on in the order they happen. */
function channel<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  let end: { error?: unknown } | null = null;
  const poke = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  return {
    push(v: T) {
      if (end) return;
      items.push(v);
      poke();
    },
    close(error?: unknown) {
      end ??= error === undefined ? {} : { error };
      poke();
    },
    async *drain(): AsyncGenerator<T> {
      for (;;) {
        while (items.length) yield items.shift()!;
        if (end) {
          if ("error" in end) throw end.error;
          return;
        }
        await new Promise<void>((r) => (wake = r));
      }
    },
  };
}

/**
 * What the demo machine's disk says about a failure's output, the way the desktop app looks
 * (prefetch.ts): whether a package it couldn't find is in the project (the demo installs and lists
 * a package in one go), and a script's mode.
 */
function looksFor(sim: Sim, last: WatContext["last"]): Look[] {
  const want = plannedLooks(last);
  const out: Look[] = [];
  if (want.module) {
    const dir = Object.keys(sim.state.projects).find((d) => last.cwd === d || last.cwd.startsWith(`${d}/`));
    const p = dir ? sim.state.projects[dir] : undefined;
    const has = !!p && (want.module in p.deps || want.module in p.devDeps);
    out.push({ kind: "module", name: want.module, installed: has, listed: p ? has : null });
  }
  if (want.script && want.script in sim.state.modes) out.push({ kind: "mode", path: want.script, mode: sim.state.modes[want.script]! });
  return out;
}

/** Replay a recording through the real Renderer at a believable token cadence. */
async function* replay(lang: string, signal: AbortSignal, instant = false): AsyncGenerator<AskEvent> {
  // A screen wat drew ahead (a caught failure's): it is whole the moment it is asked for.
  if (instant) return void (yield { type: "text", delta: lang });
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

let asks = 0;

/**
 * `reads`: the reads the screen will most likely make start against the demo machine the moment the
 * context is in (as the desktop app's do), and the first frame says what they found; the screen's
 * Queries take the answers through the same cache (App.tsx). `thinkMs`: the model takes that long
 * before its first word (&slow), and the reads don't wait for it. `instant`: a recording is
 * written at once (a screen drawn ahead of the click that shows it).
 */
export function makeAsk(sim: Sim, opts: { forceRecorded?: boolean; reads?: ReadCache; thinkMs?: number; instant?: boolean } = {}): AskFn {
  return async function* ask({ question }, signal) {
    // Redacted here, as the app does before anything leaves it: "What wat sent" shows what the
    // model gets (the route redacts again; a question typed with a key in it never shows that key).
    const context = redactDeep(sim.context(question));
    yield { type: "context", context };
    const cache = opts.reads;
    if (!cache) {
      if (opts.thinkMs) await sleepOr(opts.thinkMs, signal);
      if (!signal.aborted) yield* answer(context, question, signal);
      return;
    }
    const id = `demo_${++asks}`;
    cache.begin(id);
    const box = channel<AskEvent>();
    for (const { tool, args } of planReads(context)) {
      const p = cache.prefetch(tool, args, sim.tools[tool] as (a: Record<string, unknown>) => Promise<unknown>, id);
      if (!p) continue;
      box.push({ type: "read", read: { tool, args } });
      p.then(
        (out) => box.push({ type: "read", read: { tool, args, out } }),
        (e) => box.push({ type: "read", read: { tool, args, error: e instanceof Error ? e.message : String(e) } }),
      );
    }
    for (const look of looksFor(sim, context.last)) box.push({ type: "look", look });
    void (async () => {
      try {
        if (opts.thinkMs) await sleepOr(opts.thinkMs, signal);
        if (!signal.aborted) for await (const ev of answer(context, question, signal)) box.push(ev);
        box.close();
      } catch (e) {
        box.close(e);
      }
    })();
    yield* box.drain();
  };

  async function* answer(context: WatContext, question: string | null, signal: AbortSignal): AsyncGenerator<AskEvent> {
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
    yield* replay(recordingFor(question, sim, context).lang, signal, opts.instant);
  }
}
