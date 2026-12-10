/**
 * Which of the host's environment variables the hosted /api/ask route reads.
 *
 * The model: WAT_API_KEY, WAT_BASE_URL and WAT_MODEL (plus WAT_PROVIDER, WAT_API,
 * WAT_REASONING_EFFORT). With WAT_PROVIDER naming a preset, that provider's own key name works in
 * place of WAT_API_KEY (WAT_PROVIDER=anthropic reads ANTHROPIC_API_KEY), and only that one: a key
 * set for some other purpose (an OPENAI_API_KEY on the same project) never goes to the model.
 * The rate-limit store: Upstash's or Vercel KV's REST variables (limits.ts).
 */
import { presetById } from "../../../packages/library/src/model";

/**
 * The host's environment, each variable by its name: Vercel's edge runtime gives a function only
 * the variables its code names (scripts/vercel-output.mjs lists them from the bundle), so every
 * one is written out here. Read per request.
 */
export const hostEnv = (): Record<string, string | undefined> => ({
  WAT_API_KEY: process.env.WAT_API_KEY,
  WAT_BASE_URL: process.env.WAT_BASE_URL,
  WAT_MODEL: process.env.WAT_MODEL,
  WAT_PROVIDER: process.env.WAT_PROVIDER,
  WAT_API: process.env.WAT_API,
  WAT_REASONING_EFFORT: process.env.WAT_REASONING_EFFORT,
  // each preset's own key name (model.ts PRESETS keyEnv); modelEnv keeps only WAT_PROVIDER's
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  TOGETHER_API_KEY: process.env.TOGETHER_API_KEY,
  MISTRAL_API_KEY: process.env.MISTRAL_API_KEY,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  XAI_API_KEY: process.env.XAI_API_KEY,
  THESYS_API_KEY: process.env.THESYS_API_KEY,
  SUBQ_API_KEY: process.env.SUBQ_API_KEY,
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  KV_REST_API_URL: process.env.KV_REST_API_URL,
  KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN,
});

const WAT = ["WAT_API_KEY", "WAT_BASE_URL", "WAT_MODEL", "WAT_PROVIDER", "WAT_API", "WAT_REASONING_EFFORT"] as const;

/** What the model client is given: the WAT_* variables, and the key name of the preset WAT_PROVIDER names. */
export function modelEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of WAT) out[k] = env[k];
  for (const k of presetById(env.WAT_PROVIDER?.trim().toLowerCase())?.keyEnv ?? []) out[k] = env[k];
  return out;
}
