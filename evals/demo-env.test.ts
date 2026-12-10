/**
 * The hosted demo route's environment (apps/web-demo/server/env.ts): the variables it reads by name,
 * and the only ones the model client is given.
 */
import { afterEach, describe, expect, it } from "vitest";
import { configFromEnv, PRESETS } from "@wat/library/model";
import { hostEnv, modelEnv } from "../apps/web-demo/server/env.ts";

const saved = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe("hosted route env", () => {
  it("reads every preset's own key name by name (Vercel's edge runtime gives only those)", () => {
    const names = [...new Set(PRESETS.flatMap((p) => p.keyEnv))];
    expect(names.length).toBeGreaterThan(5);
    for (const k of names) process.env[k] = `key-for-${k}`;
    const env = hostEnv();
    for (const k of names) expect(env[k], k).toBe(`key-for-${k}`);
  });

  it("WAT_PROVIDER's preset takes that provider's own key name", () => {
    const cfg = configFromEnv(modelEnv({ WAT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant", WAT_MODEL: "m" }));
    expect(cfg).toMatchObject({ apiKey: "sk-ant", baseUrl: "https://api.anthropic.com/v1", api: "anthropic", model: "m" });
    expect(configFromEnv(modelEnv({ WAT_PROVIDER: "openrouter", OPENROUTER_API_KEY: "or", WAT_MODEL: "m" }))).toMatchObject({ apiKey: "or", baseUrl: "https://openrouter.ai/api/v1" });
  });

  it("a key set for something else never reaches the model", () => {
    // no WAT_PROVIDER: the OpenAI key on the project is not sent to WAT_BASE_URL's server
    expect(configFromEnv(modelEnv({ WAT_BASE_URL: "https://api.subq.ai/v1", WAT_MODEL: "m", OPENAI_API_KEY: "sk-openai" }))).toBeNull();
    // WAT_PROVIDER names one preset: another preset's key name is not read
    expect(configFromEnv(modelEnv({ WAT_PROVIDER: "groq", OPENAI_API_KEY: "sk-openai", WAT_MODEL: "m" }))).toBeNull();
    expect(Object.keys(modelEnv({ WAT_PROVIDER: "groq", GROQ_API_KEY: "g", OPENAI_API_KEY: "o", UPSTASH_REDIS_REST_TOKEN: "t" })).sort()).toEqual(
      ["GROQ_API_KEY", "WAT_API", "WAT_API_KEY", "WAT_BASE_URL", "WAT_MODEL", "WAT_PROVIDER", "WAT_REASONING_EFFORT"],
    );
  });

  it("WAT_API_KEY still works on its own, for any server", () => {
    expect(configFromEnv(modelEnv({ WAT_API_KEY: "k", WAT_BASE_URL: "https://api.subq.ai/v1", WAT_MODEL: "m" }))).toMatchObject({ apiKey: "k", baseUrl: "https://api.subq.ai/v1" });
  });
});
