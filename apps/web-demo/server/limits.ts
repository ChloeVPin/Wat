/**
 * What the hosted /api/ask route lets in (see ask.ts): a body read no further than its cap, a
 * context of one fixed shape (anything else is dropped before the model sees it), and how often.
 *
 * Rate limits: by default they live in this instance's memory, so each edge isolate (or server
 * process) counts on its own and a cold start begins again at zero; the per-day cap is then per
 * isolate too. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or Vercel KV's
 * KV_REST_API_URL and KV_REST_API_TOKEN) and every instance counts in that one store instead:
 * fixed one-minute windows per client, one per-day count, the client's IP stored only as a hash.
 * If the store can't be reached, this instance's memory counts. The client is the first
 * x-forwarded-for address, which only the hosting platform's proxy can be trusted to set (Vercel
 * overwrites it); a server reached directly is limited by its per-day cap alone.
 */
import { z } from "zod/v4";
import type { WatContext } from "../../../packages/library/src/context";

export const MAX_BODY = 16_000;
export const PER_IP_PER_MIN = 8;
export const GLOBAL_PER_DAY = 1500;

/** The body as text, or null once it is longer than `max` bytes: the rest is never read. */
export async function readCapped(req: Request, max = MAX_BODY): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) all.set(p, at), (at += p.byteLength);
  return new TextDecoder().decode(all);
}

const s = (max: number) => z.string().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().min(0).max(1_000_000);

/** A WatContext and nothing else: every field typed and capped; unknown keys are dropped. */
const ContextShape = z.object({
  question: s(300).nullable(),
  last: z.object({
    historyId: s(80).nullable(),
    cmd: s(2_000).nullable(),
    exit: z.number().int().min(-1_024).max(65_535).nullable(),
    cwd: s(500),
    output: s(8_000).nullable(),
    outputSource: z.enum(["pipe", "selection", "run", "tmux", "zellij", "kitty", "wezterm", "iterm", "terminal", "none"]),
    secondsAgo: z.number().int().min(0).max(1e9).nullable(),
  }),
  project: z
    .object({
      name: s(214).nullable(),
      scripts: z.record(s(100), s(500)).refine((o) => Object.keys(o).length <= 12, "too many scripts").nullable(),
      enginesNode: s(100).nullable(),
      nodeVersion: s(40).nullable(),
      packageManager: s(40).nullable(),
      versionManagers: z.array(s(20)).max(8).nullable().optional(),
      portFromEnv: z.boolean().nullable().optional(),
    })
    .nullable(),
  git: z
    .object({
      repo: s(500),
      branch: s(250),
      upstream: s(250).nullable(),
      ahead: count,
      behind: count,
      lastCommit: z.object({ subject: s(500), pushed: z.boolean(), secretFiles: z.array(s(500)).max(20) }).nullable(),
    })
    .nullable(),
  mediaFiles: z.array(s(255)).max(12),
  os: s(100),
  home: s(300),
  today: day,
  lastWorkday: day,
});

/** The context in a request body, rebuilt to the one shape the route accepts, or why not. */
export function contextFrom(body: unknown): { ok: true; context: WatContext } | { ok: false; error: string } {
  const c = body && typeof body === "object" ? (body as { context?: unknown }).context : undefined;
  if (!c || typeof c !== "object") return { ok: false, error: "no-context" };
  const q = (c as { question?: unknown }).question;
  if (q != null && (typeof q !== "string" || q.length > 300)) return { ok: false, error: "bad-question" };
  const r = ContextShape.safeParse(c);
  return r.success ? { ok: true, context: r.data as WatContext } : { ok: false, error: "bad-context" };
}

/** True when this client (or the day) is over its limit; counts this request otherwise. */
export type Limiter = (ip: string) => Promise<boolean>;

export function memoryLimiter(now: () => number = Date.now): Limiter {
  const hits = new Map<string, number[]>();
  let today = { key: "", count: 0 };
  return async (ip) => {
    const t = now();
    const key = new Date(t).toISOString().slice(0, 10);
    if (today.key !== key) today = { key, count: 0 };
    if (today.count >= GLOBAL_PER_DAY) return true;
    const recent = (hits.get(ip) ?? []).filter((at) => t - at < 60_000);
    if (recent.length >= PER_IP_PER_MIN) return true;
    recent.push(t);
    hits.set(ip, recent);
    if (hits.size > 5000) hits.clear();
    today.count++;
    return false;
  };
}

async function hashed(ip: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`wat-demo:${ip}`));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Counts in a Redis REST store (Upstash, Vercel KV) shared by every instance. */
export function sharedLimiter(url: string, token: string, fallback: Limiter, fetchImpl: typeof fetch = fetch, now: () => number = Date.now): Limiter {
  const base = url.replace(/\/+$/, "");
  return async (ip) => {
    const t = now();
    const minute = `wat:demo:ip:${await hashed(ip)}:${Math.floor(t / 60_000)}`;
    const dayKey = `wat:demo:day:${new Date(t).toISOString().slice(0, 10)}`;
    try {
      const res = await fetchImpl(`${base}/pipeline`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify([["INCR", minute], ["EXPIRE", minute, "120"], ["INCR", dayKey], ["EXPIRE", dayKey, "172800"]]),
        signal: AbortSignal.timeout(2_000),
      });
      if (!res.ok) throw new Error(`store ${res.status}`);
      const out = (await res.json()) as { result?: unknown }[];
      const perIp = Number(out?.[0]?.result), perDay = Number(out?.[2]?.result);
      if (!Number.isFinite(perIp) || !Number.isFinite(perDay)) throw new Error("store answer");
      return perIp > PER_IP_PER_MIN || perDay > GLOBAL_PER_DAY;
    } catch {
      return fallback(ip);
    }
  };
}

export function limiterFromEnv(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): Limiter {
  const memory = memoryLimiter();
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? sharedLimiter(url, token, memory, fetchImpl) : memory;
}
