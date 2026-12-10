/**
 * Which model answers, and the main-process side of the settings contract (see README.md).
 * One place decides: the provider chosen in ~/.wat/config.json, else the older apiKey/baseUrl/
 * model fields and WAT_* environment variables. Explicit WAT_PROVIDER or WAT_BASE_URL in the
 * environment win over the file (development, tests). Keys stay in this process.
 */
import {
  checkBaseUrl, configFromEnv, listModels as fetchModels, normalizeBaseUrl, presetById, PRESETS, streamChat,
  type ApiKind, type ModelConfig, type ModelInfo, type Preset, type PresetId,
} from "@wat/library/model";
import { probeAcp, streamAcp } from "./acp";
import { detectAgents, launchFor, type DetectedAgent, type Launch, type Login } from "./agents";
import { checkProvider, readConfigFile, readProvider, writeProvider, type ProviderConfig } from "./config";
import { checkKey, type Secrets, type Storage } from "./secrets";

export type Source = "config" | "env" | "none";
export type KeySource = "stored" | "env" | "config-file";

export type Resolved =
  | { kind: "api"; cfg: ModelConfig; label: string; source: Source; preset: PresetId | null; keySource: KeySource | null }
  | { kind: "acp"; launch: Launch; model?: string; label: string; source: Source }
  | { kind: "none"; problem: string; source: Source };

export type ProviderState = {
  /** what config.json says; null until one is chosen */
  provider: ProviderConfig | null;
  /** what wat will use right now */
  active:
    | { kind: "api"; preset: PresetId | null; label: string; baseUrl: string; api: ApiKind; model: string }
    | { kind: "acp"; agent: string; name: string; model: string | null }
    | null;
  /** "env": WAT_* environment variables decide, and win over the file */
  source: Source;
  ready: boolean;
  problem: string | null;
  keySet: boolean;
  keySource: KeySource | null;
  keyStorage: Storage | "unavailable";
};

export type PresetInfo = {
  id: PresetId; label: string; baseUrl: string; api: ApiKind; needsKey: boolean; editableUrl: boolean;
  keyUrl: string | null; keyEnv: string[]; keySet: boolean; keySource: "stored" | "env" | null;
  /** The environment variable the key comes from, when it does (`keySource: "env"`). */
  keyVar?: string | null;
  /** When WAT_API_KEY and WAT_BASE_URL are set: that server (normalized), whose key is WAT_API_KEY. Never the key. */
  envKeyUrl?: string | null;
};

export type ModelsResult = { ok: true; models: ModelInfo[]; current?: string; login?: Login } | { ok: false; message: string; login?: Login };
export type TestResult = { ok: boolean; ms: number; message: string };
export type KeyTarget = { preset: PresetId; baseUrl?: string };

/** The old no-key text; the panel's no-key screen keys off "No API key". */
export const NO_KEY = 'No API key yet. Add {"apiKey": "…", "model": "…"} to ~/.wat/config.json and try again, or set WAT_API_KEY and WAT_MODEL and restart wat.';

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Where a key is filed: per provider, and per server origin for ones whose URL the user sets. */
export function secretRef(preset: Preset, baseUrl?: string): string | null {
  if (!preset.editableUrl) return `api:${preset.id}`;
  const url = normalizeBaseUrl(baseUrl || preset.baseUrl);
  try {
    return `api:${preset.id}:${new URL(url).origin}`;
  } catch {
    return null;
  }
}

export class Providers {
  constructor(private readonly o: { configFile: string; secrets: Secrets; env?: NodeJS.ProcessEnv; clientVersion?: string; fetch?: typeof fetch }) {}

  private get env() {
    return this.o.env ?? process.env;
  }
  private envWins() {
    return !!(this.env.WAT_PROVIDER || this.env.WAT_BASE_URL);
  }

  /** WAT_BASE_URL's server, normalized, when WAT_API_KEY goes with it. */
  private envKeyUrl(): string | null {
    const { WAT_API_KEY: key, WAT_BASE_URL: url } = this.env;
    if (!key || !url) return null;
    try {
      return normalizeBaseUrl(url);
    } catch {
      return null;
    }
  }

  /**
   * The key for a preset at a URL: a saved one, else the preset's own variable, else WAT_API_KEY when
   * the URL is WAT_BASE_URL's (the server it is set for; any other server never gets it).
   */
  private keyFor(preset: Preset, baseUrl?: string): { key: string; source: "stored" | "env"; name?: string } | null {
    const ref = secretRef(preset, baseUrl);
    const stored = ref ? this.o.secrets.get(ref) : null;
    if (stored) return { key: stored, source: "stored" };
    const name = preset.keyEnv.find((k) => this.env[k]);
    if (name) return { key: this.env[name]!, source: "env", name };
    // Same server: the same origin, as saved keys are filed (secretRef).
    const origin = (u: string | null | undefined) => {
      try {
        return u ? new URL(normalizeBaseUrl(u)).origin : null;
      } catch {
        return null;
      }
    };
    const envOrigin = origin(this.envKeyUrl());
    return envOrigin && origin(baseUrl ?? preset.baseUrl) === envOrigin ? { key: this.env.WAT_API_KEY!, source: "env", name: "WAT_API_KEY" } : null;
  }

  resolve(): Resolved {
    const chosen = this.envWins() ? null : readProvider(this.o.configFile);
    if (chosen?.kind === "acp") {
      const l = launchFor(chosen.agent, this.env);
      if ("error" in l) return { kind: "none", problem: l.error, source: "config" };
      return { kind: "acp", launch: l, model: chosen.model, label: chosen.model ? `${l.name} · ${chosen.model}` : l.name, source: "config" };
    }
    if (chosen?.kind === "api") {
      const preset = presetById(chosen.preset)!;
      const baseUrl = normalizeBaseUrl(chosen.baseUrl ?? preset.baseUrl);
      const k = this.keyFor(preset, baseUrl);
      if (preset.needsKey && !k)
        return { kind: "none", problem: `No API key for ${preset.label} yet. Add one in settings${preset.keyEnv[0] ? `, or set ${preset.keyEnv[0]} and restart wat` : ""}.`, source: "config" };
      return {
        kind: "api",
        cfg: { baseUrl, apiKey: k?.key ?? "", model: chosen.model, api: chosen.api ?? preset.api, temperature: 0.2, ...(preset.headers ? { headers: preset.headers } : {}), ...(this.o.fetch ? { fetch: this.o.fetch } : {}) },
        label: chosen.model, source: "config", preset: preset.id, keySource: k?.source ?? null,
      };
    }
    // No provider chosen: the older top-level fields of config.json over the environment, as before.
    const file = readConfigFile(this.o.configFile);
    const legacy = {
      ...(typeof file.apiKey === "string" && file.apiKey ? { WAT_API_KEY: file.apiKey } : {}),
      ...(typeof file.baseUrl === "string" && file.baseUrl ? { WAT_BASE_URL: file.baseUrl } : {}),
      ...(typeof file.model === "string" && file.model ? { WAT_MODEL: file.model } : {}),
    };
    const fromEnv = configFromEnv({ ...this.env, ...legacy });
    const cfg = fromEnv && this.o.fetch ? { ...fromEnv, fetch: this.o.fetch } : fromEnv;
    const source: Source = Object.keys(legacy).length ? "config" : cfg ? "env" : "none";
    if (!cfg) return { kind: "none", problem: NO_KEY, source };
    if (!cfg.model) return { kind: "none", problem: "No model configured. Set WAT_MODEL.", source };
    const preset = PRESETS.find((p) => p.baseUrl === cfg.baseUrl)?.id ?? null;
    return { kind: "api", cfg, label: cfg.model, source, preset, keySource: legacy.WAT_API_KEY ? "config-file" : cfg.apiKey ? "env" : null };
  }

  state(): ProviderState {
    const r = this.resolve();
    const provider = readProvider(this.o.configFile);
    const keyStorage = this.o.secrets.storage;
    if (r.kind === "none") {
      const p = provider?.kind === "api" ? presetById(provider.preset) : undefined;
      const k = p && provider?.kind === "api" ? this.keyFor(p, provider.baseUrl) : null;
      return { provider, active: null, source: r.source, ready: false, problem: r.problem, keySet: !!k, keySource: k?.source ?? null, keyStorage };
    }
    if (r.kind === "acp")
      return { provider, active: { kind: "acp", agent: r.launch.id, name: r.launch.name, model: r.model ?? null }, source: r.source, ready: true, problem: null, keySet: false, keySource: null, keyStorage };
    return {
      provider,
      active: { kind: "api", preset: r.preset, label: presetById(r.preset ?? undefined)?.label ?? hostOf(r.cfg.baseUrl), baseUrl: r.cfg.baseUrl, api: r.cfg.api ?? "chat", model: r.cfg.model },
      source: r.source, ready: true, problem: null, keySet: !!r.cfg.apiKey, keySource: r.keySource, keyStorage,
    };
  }

  presets(): PresetInfo[] {
    const envKeyUrl = this.envKeyUrl();
    return PRESETS.map((p) => {
      // A saved key is only checked for, not read; the environment's are where keyFor finds them.
      const ref = secretRef(p);
      const k = ref && this.o.secrets.has(ref) ? { source: "stored" as const, name: undefined } : this.keyFor(p);
      return {
        id: p.id, label: p.label, baseUrl: p.baseUrl, api: p.api, needsKey: p.needsKey, editableUrl: p.editableUrl,
        keyUrl: p.keyUrl ?? null, keyEnv: [...p.keyEnv], keySet: !!k, keySource: k?.source ?? null,
        keyVar: k?.source === "env" ? (k.name ?? null) : null,
        // (not when a key is saved for that server: that one wins)
        ...(p.editableUrl ? { envKeyUrl: envKeyUrl && !this.o.secrets.has(secretRef(p, envKeyUrl) ?? "") ? envKeyUrl : null } : {}),
      };
    });
  }

  /** The target's endpoint, or why it can't be used. Fixed providers ignore any URL given. */
  private endpoint(t: KeyTarget): { preset: Preset; baseUrl: string } | { error: string } {
    const preset = presetById(t?.preset);
    if (!preset) return { error: "Pick a provider first." };
    if (!preset.editableUrl) return { preset, baseUrl: preset.baseUrl };
    const baseUrl = normalizeBaseUrl(typeof t.baseUrl === "string" && t.baseUrl ? t.baseUrl : preset.baseUrl);
    if (!baseUrl) return { error: "Custom needs a base URL, like https://host/v1." };
    const bad = checkBaseUrl(baseUrl);
    return bad ? { error: bad } : { preset, baseUrl };
  }

  async models(target?: (KeyTarget & { api?: ApiKind }) | { agent: string }): Promise<ModelsResult> {
    const t = target ?? this.currentTarget();
    if (!t) return { ok: false, message: "Pick a provider first." };
    if ("agent" in t) {
      const l = launchFor(String(t.agent), this.env);
      if ("error" in l) return { ok: false, message: l.error };
      // One probe per agent at a time, however often the settings screen asks.
      let probe = this.probing.get(l.id);
      if (!probe) {
        probe = probeAcp(l, { clientVersion: this.o.clientVersion }).finally(() => this.probing.delete(l.id));
        this.probing.set(l.id, probe);
      }
      const p = await probe;
      if (!p.ok) return { ok: false, message: p.message ?? `${l.name} didn't start.`, login: p.login };
      return { ok: true, models: p.models, ...(p.currentModel ? { current: p.currentModel } : {}), login: p.login };
    }
    const e = this.endpoint(t);
    if ("error" in e) return { ok: false, message: e.error };
    const k = this.keyFor(e.preset, e.baseUrl);
    const api = e.preset.id === "custom" ? (t.api === "anthropic" || t.api === "responses" ? t.api : "chat") : e.preset.api;
    try {
      return { ok: true, models: await fetchModels({ baseUrl: e.baseUrl, apiKey: k?.key ?? "", api, headers: e.preset.headers, fetch: this.o.fetch }) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: !k && e.preset.needsKey ? `Add a key for ${e.preset.label} first.` : msg };
    }
  }

  private currentTarget(): (KeyTarget & { api?: ApiKind }) | { agent: string } | null {
    const p = readProvider(this.o.configFile);
    if (!p) return null;
    return p.kind === "acp" ? { agent: p.agent } : { preset: p.preset, baseUrl: p.baseUrl, api: p.api };
  }

  setProvider(input: unknown): { ok: true; state: ProviderState } | { ok: false; message: string } {
    if (input === null) {
      writeProvider(this.o.configFile, null);
      return { ok: true, state: this.state() };
    }
    const r = checkProvider(input);
    if (!r.ok) return r;
    try {
      writeProvider(this.o.configFile, r.provider);
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    return { ok: true, state: this.state() };
  }

  /** Write-only: stores (or with null, forgets) a key. Nothing comes back but whether one is set. */
  setKey(target: KeyTarget, key: string | null): { ok: true; keySet: boolean; keyStorage: Storage | "unavailable" } | { ok: false; message: string } {
    const e = this.endpoint(target);
    if ("error" in e) return { ok: false, message: e.error };
    const ref = secretRef(e.preset, e.baseUrl);
    if (!ref) return { ok: false, message: "That URL can't hold a key." };
    if (key !== null) {
      const bad = checkKey(key);
      if (bad) return { ok: false, message: bad };
    }
    try {
      this.o.secrets.set(ref, key);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true, keySet: this.o.secrets.has(ref), keyStorage: this.o.secrets.storage };
  }

  /** The screen stream for a question: the same deltas whichever provider answers. */
  stream(r: Exclude<Resolved, { kind: "none" }>, system: string, user: string, signal: AbortSignal): AsyncGenerator<string> {
    return r.kind === "api" ? streamChat(r.cfg, system, user, signal) : streamAcp(r.launch, { system, user, model: r.model, signal, clientVersion: this.o.clientVersion });
  }

  private probing = new Map<string, ReturnType<typeof probeAcp>>();
  private testing: Promise<TestResult> | null = null;

  /** A tiny real request through the current provider: did it answer, and how fast was the first word. One at a time. */
  test(timeoutMs = 90_000): Promise<TestResult> {
    this.testing ??= this.runTest(timeoutMs).finally(() => (this.testing = null));
    return this.testing;
  }

  private async runTest(timeoutMs: number): Promise<TestResult> {
    const r = this.resolve();
    if (r.kind === "none") return { ok: false, ms: 0, message: r.problem };
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(new Error("timeout")), timeoutMs);
    const t0 = Date.now();
    let first = 0;
    let text = "";
    try {
      const gen = this.stream(r, "This is a connection check. Reply with the single word: ok", "ok?", ctl.signal);
      for await (const d of gen) {
        text += d;
        first ||= Date.now() - t0;
        if (text.trim()) break; // the first word is all a check needs
      }
      if (!text.trim()) return { ok: false, ms: Date.now() - t0, message: `${r.label} answered with nothing.` };
      return { ok: true, ms: first, message: `${r.label} answered in ${(first / 1000).toFixed(1)} s.` };
    } catch (e) {
      const msg = ctl.signal.aborted ? `${r.label} didn't answer within ${Math.round(timeoutMs / 1000)} seconds.` : e instanceof Error ? e.message : String(e);
      return { ok: false, ms: Date.now() - t0, message: msg };
    } finally {
      clearTimeout(t);
      ctl.abort();
    }
  }

  agents(): DetectedAgent[] {
    return detectAgents(this.env);
  }
}
