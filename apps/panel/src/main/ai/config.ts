/**
 * The provider choice in ~/.wat/config.json:
 *   { "provider": { "kind": "api", "preset": "anthropic", "model": "…" } }
 *   { "provider": { "kind": "api", "preset": "custom", "baseUrl": "https://…/v1", "api": "chat", "model": "…" } }
 *   { "provider": { "kind": "acp", "agent": "claude", "model": "…" } }
 * Other keys in the file (hotkey, roots, …) are kept as they are. No key ever goes in this file.
 */
import fs from "node:fs";
import { z } from "zod";
import { checkBaseUrl, normalizeBaseUrl, presetById, PRESETS, type ApiKind, type PresetId } from "@wat/library/model";
import { agentById } from "./agents";
import { writePrivate } from "../private-file";

const PRESET_IDS = PRESETS.map((p) => p.id) as [PresetId, ...PresetId[]];

export const ProviderSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("api"),
    preset: z.enum(PRESET_IDS),
    baseUrl: z.string().max(500).optional(),
    api: z.enum(["chat", "responses", "anthropic"]).optional(),
    model: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal("acp"),
    agent: z.string().regex(/^[a-z0-9-]{1,40}$/),
    model: z.string().trim().min(1).max(200).optional(),
  }),
]);

export type ProviderConfig = z.infer<typeof ProviderSchema>;

/** Parse and normalise a provider choice; a message a person can act on when it can't be used. */
export function checkProvider(input: unknown): { ok: true; provider: ProviderConfig } | { ok: false; message: string } {
  const r = ProviderSchema.safeParse(input);
  if (!r.success) return { ok: false, message: `That provider setting isn't valid: ${r.error.issues.map((i) => `${i.path.join(".") || "provider"} ${i.message}`).join("; ")}` };
  const p = r.data;
  if (p.kind === "acp") {
    if (!agentById(p.agent)) return { ok: false, message: `wat doesn't know an agent called "${p.agent}".` };
    return { ok: true, provider: p };
  }
  const preset = presetById(p.preset)!;
  // Fixed providers keep their own endpoint and wire format: a key saved for one never travels elsewhere.
  if (!preset.editableUrl) return { ok: true, provider: { kind: "api", preset: p.preset, model: p.model } };
  const baseUrl = normalizeBaseUrl(p.baseUrl || preset.baseUrl);
  if (!baseUrl) return { ok: false, message: "Custom needs a base URL, like https://host/v1." };
  const bad = checkBaseUrl(baseUrl);
  if (bad) return { ok: false, message: bad };
  const api: ApiKind | undefined = p.preset === "custom" ? (p.api ?? "chat") : undefined;
  return { ok: true, provider: { kind: "api", preset: p.preset, model: p.model, ...(baseUrl !== preset.baseUrl ? { baseUrl } : {}), ...(api ? { api } : {}) } };
}

export type ConfigFile = Record<string, unknown> & { provider?: unknown; apiKey?: string; baseUrl?: string; model?: string };

export function readConfigFile(file: string): ConfigFile {
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    return j && typeof j === "object" && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

/** The configured provider, or null when none is set (or the file holds one wat can't use). */
export function readProvider(file: string): ProviderConfig | null {
  const raw = readConfigFile(file).provider;
  if (raw === undefined) return null;
  const r = checkProvider(raw);
  return r.ok ? r.provider : null;
}

/** Write the provider choice, keeping every other setting; atomic, 0600. */
export function writeProvider(file: string, provider: ProviderConfig | null) {
  writeSetting(file, "provider", provider ?? undefined);
}

/** Set (or, with undefined, remove) one top-level setting, keeping every other; atomic, 0600. */
export function writeSetting(file: string, key: string, value: unknown) {
  let current: ConfigFile = {};
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (text.trim()) {
    // Never clobber a file wat can't parse: the person may be mid-edit. (An empty {} is fine:
    // it is what clearing the only setting leaves behind.)
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${file} isn't valid JSON; fix it first.`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} isn't valid JSON; fix it first.`);
    current = parsed as ConfigFile;
  }
  const next: ConfigFile = { ...current };
  if (value !== undefined) next[key] = value;
  else delete next[key];
  writePrivate(file, JSON.stringify(next, null, 2) + "\n");
}
