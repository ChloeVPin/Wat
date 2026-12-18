/**
 * Who draws the screens: an agent the user is already signed into (ACP), or their own API key.
 * Everything goes through the host's bridge (Electron: window.wat, contract in
 * apps/panel/src/main/ai/README.md).
 *
 * Keys go in and never come back: the key field is an uncontrolled password input, its value is
 * read once when it is handed to setKey and cleared on success, and nothing here can ask for a
 * key. "Try it" is a dry run: it points wat at the choice, asks for one word, then puts back
 * whatever was there before, worked or not. Only "Use …" keeps a choice.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../cn";
import { InkBox, InkSkeleton, Tick, INK, PEN, FINE, MARKER } from "../ink/ink";
import { Duck } from "../ink/art";
import { Lede, Page, Title, setMood } from "../components/shared";
import { checkBaseUrl, normalizeBaseUrl, type ApiKind } from "../model";
import { TerminalLook } from "./TerminalLook";
import type { ProviderConfig, ProviderState, PresetInfo, Login, ModelsResult, DetectedAgent, ModelTarget, TerminalPrefs, SettingsProps } from "./settings/types";
import { msg, hostOf, secs, Doodle, Btn, Link, onRoving, CommandLine, signInCmd, SignInStep } from "./settings/bits";
import { type Models, ModelPicker } from "./settings/ModelPicker";
import { KeyField, type Trial, TrialNote } from "./settings/KeyField";
import { TerminalSwitches } from "./settings/TerminalSwitches";
import { GuardSetup } from "./settings/GuardSetup";
import { TerminalSetup } from "./settings/TerminalSetup";
import { keyRef, Now, UrlField, AgentDetail } from "./settings/Provider";
export type { ProviderConfig, KeyStorage, ProviderState, PresetInfo, Login, ModelsResult, DetectedAgent, ModelTarget, CommandShell, CommandPlan, CommandResult, TerminalPrefs, GuardScope, GuardAgent, GuardSetupPlan, GuardSetupResult, SettingsBridge, SettingsProps } from "./settings/types";

/** Agents most people have, suggested when none are installed. */
const SUGGESTED = ["claude", "codex", "gemini"];

function sameChoice(a: ProviderConfig | null, b: ProviderConfig | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind === "acp") return b.kind === "acp" && a.agent === b.agent && (a.model ?? "") === (b.model ?? "");
  return b.kind === "api" && a.preset === b.preset && a.model === b.model && (a.baseUrl ?? "") === (b.baseUrl ?? "") && (a.api ?? "") === (b.api ?? "");
}

/** Does what wat uses now match what config.json says? If not, WAT_PROVIDER/WAT_BASE_URL decide. */
function takes(p: ProviderConfig, s: ProviderState): boolean {
  const a = s.active;
  if (!a) return false;
  return p.kind === "acp" ? a.kind === "acp" && a.agent === p.agent : a.kind === "api" && a.preset === p.preset && a.model === p.model;
}
const ENV_WINS = "WAT_PROVIDER or WAT_BASE_URL is set where wat runs, and that wins over settings. Unset it and restart wat.";

/* ---- The screen ---- */

type Done = { name: string; model: string | null; ms: number | null };

export function Settings({ bridge, readOnly, copy, onDone, doneLabel = "Back to it" }: SettingsProps) {
  const [ps, setPs] = useState<ProviderState | null>(null);
  const [presets, setPresets] = useState<PresetInfo[] | null>(null);
  const [agents, setAgents] = useState<DetectedAgent[] | null>(null);
  const [loadError, setLoadError] = useState("");
  // Read-only (the demo) picks nothing: what draws there is the note's to say, and the tabs are
  // only the choices the app would offer.
  const browsing = !!readOnly;
  const [tab, setTab] = useState<"acp" | "api" | null>(browsing ? null : "acp");

  // agent side
  const [agent, setAgent] = useState<string | null>(null);
  const [agentModel, setAgentModel] = useState<string | null>(null);
  const [showInstall, setShowInstall] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [looking, setLooking] = useState(false);

  // key side
  const [presetId, setPresetId] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [urlDraft, setUrlDraft] = useState("");
  const [api, setApi] = useState<ApiKind>("chat");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [keys, setKeys] = useState<Record<string, { set: boolean; source: "stored" | "env" | null; keyVar?: string | null }>>({});

  const [models, setModels] = useState<Record<string, Models>>({});
  const [trial, setTrial] = useState<Trial | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const tabsRef = useRef<HTMLDivElement>(null);

  // Load once: what wat uses now, the providers it knows, the agents on this machine.
  useEffect(() => {
    let live = true;
    Promise.all([bridge.getProviderState(), bridge.listPresets(), bridge.detectAgents()]).then(
      ([s, p, a]) => {
        if (!live) return;
        setPs(s);
        setPresets(p);
        setAgents(a);
        setKeys(
          Object.fromEntries([
            ...p.map((x) => [keyRef(x.id, x.editableUrl ? x.baseUrl : ""), { set: x.keySet, source: x.keySource, keyVar: x.keyVar ?? null }] as const),
            // WAT_API_KEY, for the server WAT_BASE_URL names (a Custom URL, say)
            ...p.filter((x) => x.editableUrl && x.envKeyUrl).map((x) => [keyRef(x.id, x.envKeyUrl!), { set: true, source: "env" as const, keyVar: "WAT_API_KEY" }] as const),
          ]),
        );
        if (browsing) return;
        const prov = s.provider;
        if (prov?.kind === "acp") {
          setTab("acp");
          setAgent(prov.agent);
          setAgentModel(prov.model ?? null);
        } else if (prov?.kind === "api" || (s.active?.kind === "api" && (s.active.preset || s.active.baseUrl))) {
          setTab("api");
          const id = prov?.kind === "api" ? prov.preset : s.active?.kind === "api" ? (s.active.preset ?? "custom") : "custom";
          const pi = p.find((x) => x.id === id);
          const url = prov?.kind === "api" ? (prov.baseUrl ?? pi?.baseUrl ?? "") : s.active?.kind === "api" ? s.active.baseUrl : "";
          setPresetId(id);
          if (pi?.editableUrl) {
            setUrls((u) => ({ ...u, [id]: url }));
            setUrlDraft(url);
          }
          const model = prov?.kind === "api" ? prov.model : s.active?.kind === "api" ? s.active.model : "";
          if (model) setChosen((c) => ({ ...c, [id]: model }));
          if (prov?.kind === "api" && prov.api) setApi(prov.api);
          if (prov?.kind === "api") setKeys((k) => ({ ...k, [keyRef(id, pi?.editableUrl ? url : "")]: { set: s.keySet, source: s.keySource === "config-file" ? null : s.keySource } }));
        } else setTab(a.some((x) => x.installed) ? "acp" : "api");
      },
      (e) => live && setLoadError(msg(e)),
    );
    return () => void (live = false);
  }, [bridge, browsing]);

  // Focus lands on the chosen tab, so Tab and arrows go on from there.
  const loaded = !!ps && !!presets && !!agents;
  useEffect(() => {
    const tabs = tabsRef.current;
    if (loaded) (tabs?.querySelector<HTMLButtonElement>("[aria-selected=true]") ?? tabs?.querySelector<HTMLButtonElement>("[role=tab]"))?.focus({ preventScroll: true });
  }, [loaded]);

  const loadModels = useCallback(
    async (ref: string, target: ModelTarget) => {
      setModels((m) => ({ ...m, [ref]: { status: "loading" } }));
      let r: ModelsResult;
      try {
        r = await bridge.listModels(target);
      } catch (e) {
        r = { ok: false, message: msg(e) };
      }
      setModels((m) => ({ ...m, [ref]: r.ok ? { status: "ok", models: r.models, current: r.current, login: r.login } : { status: "error", message: r.message, login: r.login } }));
    },
    [bridge],
  );

  const preset = presets?.find((p) => p.id === presetId) ?? null;
  const url = preset?.editableUrl ? normalizeBaseUrl(urls[preset.id] ?? preset.baseUrl) : (preset?.baseUrl ?? "");
  const urlProblem = preset?.editableUrl ? (url ? checkBaseUrl(url) : "Add the server's URL, like https://host/v1.") : null;
  type KeyInfo = { set: boolean; source: "stored" | "env" | null; keyVar?: string | null };
  const keyInfo: KeyInfo = preset ? (keys[keyRef(preset.id, preset.editableUrl ? url : "")] ?? { set: false, source: null }) : { set: false, source: null };
  const apiTarget: ModelTarget | null = preset ? { preset: preset.id, ...(preset.editableUrl ? { baseUrl: url } : {}), ...(preset.id === "custom" ? { api } : {}) } : null;
  const apiRef = apiTarget ? `api:${JSON.stringify(apiTarget)}` : "";
  const canList = !!preset && !urlProblem && (!preset.needsKey || keyInfo.set);
  useEffect(() => {
    if (tab === "api" && canList && apiTarget && !models[apiRef]) void loadModels(apiRef, apiTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, canList, apiRef]);

  const agentInfo = agents?.find((a) => a.id === agent) ?? null;
  const agentRef = agent ? `acp:${agent}` : "";
  const pickAgent = (id: string) => {
    setAgent(id);
    if (id !== agent) setAgentModel(ps?.provider?.kind === "acp" && ps.provider.agent === id ? (ps.provider.model ?? null) : null);
    // Listing an agent's models starts it for a moment (no prompt), so only when it's picked.
    if (!models[`acp:${id}`] || models[`acp:${id}`]!.status === "error") void loadModels(`acp:${id}`, { agent: id });
  };

  const apiModel = preset ? (chosen[preset.id] ?? null) : null;
  const candidate: ProviderConfig | null =
    tab === "acp"
      ? agentInfo?.installed
        ? { kind: "acp", agent: agentInfo.id, ...(agentModel ? { model: agentModel } : {}) }
        : null
      : preset && apiModel && !urlProblem && (keyInfo.set || !preset.needsKey)
        ? { kind: "api", preset: preset.id, model: apiModel, ...(preset.editableUrl && url !== preset.baseUrl ? { baseUrl: url } : {}), ...(preset.id === "custom" ? { api } : {}) }
        : null;
  const candidateKey = candidate ? JSON.stringify(candidate) : "";
  const hint =
    tab === "acp"
      ? !agent ? "Pick an agent." : !agentInfo?.installed ? "Install it first." : ""
      : !preset ? "Pick a provider." : urlProblem ? (urlDraft.trim() ? "" : "Add the server's URL.") : preset.needsKey && !keyInfo.set ? "Add a key first." : !apiModel ? "Pick a model." : "";
  const nameOf = (p: ProviderConfig) =>
    p.kind === "acp" ? (agents?.find((a) => a.id === p.agent)?.name ?? p.agent) : p.preset === "custom" ? hostOf(p.baseUrl ?? url) : (presets?.find((x) => x.id === p.preset)?.label ?? p.preset);
  const current = trial && trial.key === candidateKey ? trial : null;
  // A failed try that says the agent isn't signed in, naming its own sign-in command.
  const signIn = current?.phase === "failed" && candidate?.kind === "acp" ? signInCmd(current.message, agentInfo) : null;
  useEffect(() => setSaveError(""), [candidateKey]);
  // The trial's answer (and the button that keeps it) comes into view, however far down it is.
  const actionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!current) return;
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    actionsRef.current?.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
  }, [current?.phase, current?.key]);

  // One trial at a time: each one points wat at its choice and puts the old one back.
  const trying = trial?.phase === "testing";
  const tryIt = async () => {
    if (!candidate || readOnly || trying) return;
    const key = candidateKey;
    const prev = ps?.provider ?? null;
    setTrial({ key, phase: "testing", started: Date.now() });
    const put = await bridge.setProvider(candidate).catch((e) => ({ ok: false as const, message: msg(e) }));
    if (!put.ok) return setTrial({ key, phase: "failed", message: put.message });
    let result: { ok: boolean; ms: number; message: string };
    if (!takes(candidate, put.state)) result = { ok: false, ms: 0, message: put.state.ready ? ENV_WINS : (put.state.problem ?? "That didn't take.") };
    else {
      try {
        result = await bridge.testProvider();
      } catch (e) {
        result = { ok: false, ms: 0, message: msg(e) };
      }
    }
    // A dry run: whatever was chosen before comes back.
    if (!sameChoice(prev, candidate)) await bridge.setProvider(prev).catch(() => {});
    setTrial(result.ok ? { key, phase: "ok", ms: result.ms } : { key, phase: "failed", message: result.message });
    setMood(result.ok ? "happy" : "worried");
  };

  const use = async () => {
    if (!candidate || readOnly || saving) return;
    setSaving(true);
    setSaveError("");
    const r = await bridge.setProvider(candidate).catch((e) => ({ ok: false as const, message: msg(e) }));
    setSaving(false);
    if (!r.ok) return setSaveError(r.message);
    setPs(r.state);
    setDone({ name: nameOf(candidate), model: candidate.model ?? null, ms: current?.phase === "ok" ? current.ms : null });
    setMood("happy");
  };

  const saveKey = async (key: string | null): Promise<string> => {
    if (!preset) return "Pick a provider first.";
    const target = { preset: preset.id, ...(preset.editableUrl ? { baseUrl: url } : {}) };
    const r = await bridge.setKey(target, key).catch((e) => ({ ok: false as const, message: msg(e) }));
    if (!r.ok) return r.message;
    // With no saved key, the environment's is used again, if there is one for this server.
    const info = presets?.find((p) => p.id === preset.id);
    let envUrl = false;
    try {
      envUrl = !!preset.editableUrl && !!info?.envKeyUrl && normalizeBaseUrl(url) === info.envKeyUrl;
    } catch {
      envUrl = false;
    }
    const fallback = envUrl ? "WAT_API_KEY" : info?.keySource === "env" && !preset.editableUrl ? (info.keyVar ?? null) : undefined;
    setKeys((k) => ({ ...k, [keyRef(preset.id, preset.editableUrl ? url : "")]: r.keySet ? { set: true, source: "stored" } : fallback !== undefined ? { set: true, source: "env", keyVar: fallback } : { set: false, source: null } }));
    // A new key may see a different list (or any list at all).
    // (The first list for a provider that needed the key loads by itself once the key is set.)
    if (apiTarget && models[apiRef] && (r.keySet || !preset.needsKey)) void loadModels(apiRef, apiTarget);
    if (ps) setPs({ ...ps, keyStorage: r.keyStorage });
    // What wat uses now may have changed with the key (the provider in use, or a problem it had).
    void bridge.getProviderState().then(setPs, () => {});
    return "";
  };

  /* ---- Saved ---- */
  if (done)
    return (
      <Page className="pt-2" data-settings="saved">
        <header className="flex items-end justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Tick size={30} className="-mb-1" />
            <Title>Saved.</Title>
          </div>
          <svg viewBox="-40 -60 90 64" className="h-14 w-20 shrink-0" aria-hidden="true">
            <Duck mood="happy" seed={21} />
          </svg>
        </header>
        <InkBox radius={12} weight={PEN} className="flex flex-col gap-1 px-4 py-3.5">
          <span className="text-label text-muted-foreground">wat draws with</span>
          <span className="text-section leading-tight font-bold">{done.name}</span>
          {done.model && <span className="font-mono text-label [overflow-wrap:anywhere]">{done.model}</span>}
        </InkBox>
        {done.ms != null && (
          <p className="flex items-center gap-2 text-body">
            <Tick size={16} />
            First word in <b className="tabular-nums">{secs(done.ms)}</b>
          </p>
        )}
        <div className="flex items-center gap-4">
          <Btn primary onClick={onDone} className="flex-1" autoFocus>
            {doneLabel}
          </Btn>
          <Link onClick={() => (setDone(null), setTrial(null))}>Change</Link>
        </div>
        {!readOnly && bridge.commandPlan && bridge.installCommand && <TerminalSetup plan={bridge.commandPlan} install={bridge.installCommand} onlyIfNeeded />}
      </Page>
    );

  if (loadError)
    return (
      <Page className="pt-2" role="alert">
        <Title>Settings didn't load.</Title>
        <Lede>{loadError}</Lede>
      </Page>
    );

  const envDecides = !!ps?.provider && !!ps.active && !takes(ps.provider, ps);
  const installed = (agents ?? []).filter((a) => a.installed).sort((a, b) => Number(b.login === "signed-in") - Number(a.login === "signed-in"));
  const missing = (agents ?? []).filter((a) => !a.installed);
  const suggested = installed.length ? [] : missing.filter((a) => SUGGESTED.includes(a.id));
  const others = missing.filter((a) => !suggested.includes(a));
  const am = agentRef ? models[agentRef] : undefined;
  const tabId = (t: string) => `wat-settings-${t}`;

  return (
    <Page className="pt-2 pb-2" data-settings={tab ?? "none"}>
      <div className="flex flex-col gap-1.5">
        <Title>Who draws your screens?</Title>
        <Now ps={ps} pending={candidate && !readOnly ? nameOf(candidate) : null} />
      </div>

      {readOnly && (
        <InkBox dashed radius={10} weight={FINE} className="px-3.5 py-2.5 text-label leading-snug" role="note">
          {readOnly}
        </InkBox>
      )}
      {envDecides && !readOnly && <p className="text-label leading-snug text-pen" role="note">{ENV_WINS}</p>}

      {/* The two ways in. */}
      <div role="tablist" aria-label="Where the model comes from" className="grid grid-cols-2 gap-3" ref={tabsRef} onKeyDown={(e) => onRoving(e)?.click()}>
        {(
          [
            ["acp", "agent", "An agent you're signed into"],
            ["api", "key", "Your own API key"],
          ] as const
        ).map(([t, doodle, label]) => {
          const on = tab === t;
          return (
            <InkBox
              key={t}
              as="button"
              type="button"
              role="tab"
              id={tabId(t)}
              aria-selected={on}
              aria-controls={`${tabId(t)}-panel`}
              tabIndex={on || (!tab && t === "acp") ? 0 : -1}
              data-roving=""
              fill={on ? "hatch" : "none"}
              weight={on ? MARKER : FINE}
              stroke={on ? INK : "color-mix(in srgb, var(--ink-soft) 70%, transparent)"}
              radius={14}
              className={cn("flex min-h-[84px] flex-col items-start justify-between gap-2 px-3.5 py-3 text-left transition-transform duration-100 active:translate-y-px", !on && "text-muted-foreground hover:text-foreground")}
              onClick={() => {
                if (t !== tab) setTab(t);
              }}
            >
              <Doodle kind={doodle} />
              <span className="text-body leading-tight font-semibold">{label}</span>
            </InkBox>
          );
        })}
      </div>

      {!loaded ? (
        <div className="flex flex-col gap-3" aria-hidden="true">
          <InkSkeleton w="70%" h={16} />
          <InkSkeleton w="45%" h={16} />
          <InkSkeleton w="60%" h={16} />
        </div>
      ) : tab === "acp" ? (
        <section id={`${tabId("acp")}-panel`} role="tabpanel" aria-labelledby={tabId("acp")} className="flex flex-col gap-4">
          {installed.length ? (
            <div role="group" aria-label="Agents on this machine" className="grid grid-cols-2 gap-2.5" onKeyDown={onRoving}>
              {installed.map((a, i) => {
                const on = a.id === agent;
                // What the agent itself said about its login, and only that: "installed" when it didn't say.
                const said = (models[`acp:${a.id}`] as { login?: Login } | undefined)?.login;
                const ready = a.login === "signed-in" || (models[`acp:${a.id}`]?.status === "ok" && said === "signed-in");
                const triedOut = current?.phase === "failed" && candidate?.kind === "acp" && candidate.agent === a.id && !!signInCmd(current.message, a);
                const out = !ready && (said === "signed-out" || triedOut);
                return (
                  <InkBox
                    key={a.id}
                    as="button"
                    type="button"
                    aria-pressed={on}
                    tabIndex={on || (!agent && i === 0) ? 0 : -1}
                    data-roving=""
                    fill={on ? "hatch" : "none"}
                    weight={on ? MARKER : PEN}
                    radius={12}
                    className="flex min-h-14 items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-transform duration-100 active:translate-y-px"
                    onClick={() => pickAgent(a.id)}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-body leading-tight font-semibold">{a.name}</span>
                      <span className={cn("text-label", on ? "text-foreground/75" : "text-muted-foreground")}>{ready ? "signed in" : out ? "not signed in" : "installed"}</span>
                    </span>
                    {ready && <Tick size={18} />}
                  </InkBox>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <svg viewBox="-40 -58 90 62" className="h-12 w-[70px] shrink-0" aria-hidden="true">
                <Duck mood="wat" seed={31} />
              </svg>
              <p className="text-body leading-snug">No agents on this machine yet. Install one and sign in, or use a key.</p>
            </div>
          )}

          {agentInfo?.installed && (
            <AgentDetail
              agent={agentInfo}
              state={am}
              value={agentModel}
              onPick={setAgentModel}
              copy={copy}
              tried={current?.phase === "failed" && candidate?.kind === "acp"}
              retry={() => void loadModels(agentRef, { agent: agentInfo.id })}
              fetch={() => void loadModels(agentRef, { agent: agentInfo.id })}
            />
          )}

          {suggested.length > 0 && (
            <ul className="flex flex-col gap-2.5">
              {suggested.map((a) => (
                <InkBox as="li" key={a.id} dashed radius={12} weight={FINE} className="flex flex-col gap-1.5 px-3.5 py-2.5">
                  <span className="text-body font-semibold">{a.name}</span>
                  <CommandLine text={a.install} copy={copy} />
                </InkBox>
              ))}
            </ul>
          )}

          {others.length > 0 && installed.length > 0 && !showOthers && (
            <div>
              <Link onClick={() => setShowOthers(true)} aria-expanded={false}>
                {others.length} more agents wat can use
              </Link>
            </div>
          )}
          {others.length > 0 && (!installed.length || showOthers) && (
            <div className="flex flex-col gap-2">
              <span className="text-label text-muted-foreground">{installed.length ? "Others wat can use" : "More agents"}</span>
              <div role="group" aria-label="Agents to install" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
                {others.map((a, i) => (
                  <InkBox
                    key={a.id}
                    as="button"
                    type="button"
                    dashed
                    radius={8}
                    weight={FINE}
                    stroke="color-mix(in srgb, var(--ink-soft) 75%, transparent)"
                    fill={showInstall === a.id ? "wash" : "none"}
                    tone="var(--muted)"
                    aria-expanded={showInstall === a.id}
                    tabIndex={i === 0 ? 0 : -1}
                    data-roving=""
                    className="px-2.5 py-1 text-label text-muted-foreground hover:text-foreground"
                    onClick={() => setShowInstall((s) => (s === a.id ? null : a.id))}
                  >
                    {a.name}
                  </InkBox>
                ))}
              </div>
              {showInstall && (
                <div className="animate-[wat-row-open_200ms_both] px-1">
                  <CommandLine text={missing.find((a) => a.id === showInstall)?.install ?? ""} copy={copy} />
                </div>
              )}
            </div>
          )}

          {!installed.length && (
            <div className="flex items-center gap-4">
              <Link
                disabled={looking}
                onClick={async () => {
                  setLooking(true);
                  const a = await bridge.detectAgents().catch(() => agents ?? []);
                  setAgents(a);
                  setLooking(false);
                }}
              >
                {looking ? "Looking…" : "Look again"}
              </Link>
              <Link onClick={() => setTab("api")}>Use a key instead</Link>
            </div>
          )}
        </section>
      ) : tab === "api" ? (
        <section id={`${tabId("api")}-panel`} role="tabpanel" aria-labelledby={tabId("api")} className="flex flex-col gap-4">
          <div role="group" aria-label="Providers" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
            {(presets ?? []).map((p, i) => {
              const on = p.id === presetId;
              const has = keys[keyRef(p.id, p.editableUrl ? p.baseUrl : "")]?.set;
              return (
                <InkBox
                  key={p.id}
                  as="button"
                  type="button"
                  aria-pressed={on}
                  tabIndex={on || (!presetId && i === 0) ? 0 : -1}
                  data-roving=""
                  fill={on ? "hatch" : "none"}
                  weight={on ? PEN : FINE}
                  stroke={on ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
                  radius={8}
                  className="flex min-h-8 items-center gap-1 px-2.5 py-0.5 text-label transition-transform duration-100 active:translate-y-px"
                  onClick={() => {
                    if (on) return;
                    setPresetId(p.id);
                    if (p.editableUrl) setUrlDraft(urls[p.id] ?? p.baseUrl);
                  }}
                  title={has ? `${p.label}: key saved` : p.label}
                >
                  {p.label}
                  {has && <Tick size={12} />}
                </InkBox>
              );
            })}
          </div>

          {preset && (
            <div className="flex flex-col gap-4" key={preset.id}>
              {preset.editableUrl && (
                <UrlField
                  value={urlDraft}
                  onChange={setUrlDraft}
                  onCommit={() => setUrls((u) => ({ ...u, [preset.id]: normalizeBaseUrl(urlDraft) }))}
                  problem={urlDraft && normalizeBaseUrl(urlDraft) === url ? urlProblem : null}
                  placeholder={preset.baseUrl || "https://host/v1"}
                  disabled={!!readOnly}
                />
              )}
              {preset.id === "custom" && (
                <div className="flex flex-col gap-2">
                  <span className="text-body font-semibold" id="wat-api-kind">It speaks</span>
                  <div role="group" aria-labelledby="wat-api-kind" className="flex flex-wrap gap-1.5" onKeyDown={onRoving}>
                    {(
                      [
                        ["chat", "/chat/completions", "OpenAI chat completions"],
                        ["responses", "/responses", "OpenAI responses"],
                        ["anthropic", "/messages", "Anthropic messages"],
                      ] as const
                    ).map(([k, path, label]) => (
                      <InkBox
                        key={k}
                        as="button"
                        type="button"
                        aria-pressed={api === k}
                        aria-label={label}
                        title={label}
                        tabIndex={api === k ? 0 : -1}
                        data-roving=""
                        fill={api === k ? "hatch" : "none"}
                        weight={api === k ? PEN : FINE}
                        stroke={api === k ? INK : "color-mix(in srgb, var(--ink-soft) 80%, transparent)"}
                        radius={8}
                        className="min-h-8 px-2.5 py-0.5 font-mono text-note"
                        onClick={() => setApi(k)}
                      >
                        {path}
                      </InkBox>
                    ))}
                  </div>
                </div>
              )}
              <KeyField preset={preset} keySet={keyInfo.set} keySource={keyInfo.source} keyVar={keyInfo.keyVar} storage={ps?.keyStorage ?? "unavailable"} readOnly={!!readOnly} copy={copy} onSave={saveKey} />
              {canList || apiModel ? (
                <ModelPicker
                  state={canList ? models[apiRef] : undefined}
                  value={apiModel}
                  onPick={(id) => id && setChosen((c) => ({ ...c, [preset.id]: id }))}
                  loadingText={`Asking ${preset.id === "custom" ? hostOf(url) : preset.label} for its models…`}
                />
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {/* Try it, then keep it. */}
      {loaded && (
        <div className="flex scroll-mb-4 flex-col gap-3 pt-1" ref={actionsRef}>
          {current && <TrialNote trial={current} />}
          {readOnly ? null : signIn ? (
            <SignInStep cmd={signIn} copy={copy} retry={() => void tryIt()} trying={trying} />
          ) : current?.phase === "ok" ? (
            <div className="flex items-center gap-4">
              <Btn primary onClick={() => void use()} busy={saving} disabled={saving} className="flex-1">
                Use {candidate ? nameOf(candidate) : ""}
              </Btn>
              <Link onClick={() => void tryIt()} disabled={trying}>Try again</Link>
            </div>
          ) : !candidate ? null : (
            <div className="flex items-center gap-4">
              <Btn primary onClick={() => void tryIt()} disabled={trying} busy={trying} className="flex-1">
                {trying ? "Trying…" : current?.phase === "failed" ? "Try again" : "Try it"}
              </Btn>
              {current?.phase === "failed" && (
                <Link onClick={() => void use()} disabled={saving}>
                  Save anyway
                </Link>
              )}
            </div>
          )}
          {!candidate && hint && !readOnly && !(tab === "acp" && !installed.length) && <p className="text-label text-muted-foreground">{hint}</p>}
          {saveError && <p className="text-label text-pen" role="alert">{saveError}</p>}
        </div>
      )}

      {!readOnly && bridge.commandPlan && bridge.installCommand && <TerminalSetup plan={bridge.commandPlan} install={bridge.installCommand} />}
      {!readOnly && bridge.terminalPrefs && bridge.setTerminalPrefs && <TerminalSwitches get={bridge.terminalPrefs} set={bridge.setTerminalPrefs} />}
      {!readOnly && bridge.terminalPrefs && bridge.setTerminalPrefs && bridge.terminalLook && (
        <TerminalLook get={bridge.terminalPrefs} set={(p) => bridge.setTerminalPrefs!(p as TerminalPrefs)} info={bridge.terminalLook} looks={bridge.terminalLooks} lookFrom={bridge.terminalLookFrom} />
      )}
      {!readOnly && bridge.guardPlan && bridge.installGuard && bridge.uninstallGuard && (
        <GuardSetup plan={bridge.guardPlan} install={bridge.installGuard} uninstall={bridge.uninstallGuard} prefs={bridge.terminalPrefs} setPrefs={bridge.setTerminalPrefs} />
      )}
    </Page>
  );
}
