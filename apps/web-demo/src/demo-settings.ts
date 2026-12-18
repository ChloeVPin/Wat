/**
 * Settings on the demo machine: everything can be looked at, nothing can be saved. The first run's
 * welcome (the "First run" chip) works here too, in the page's memory only: its colours are the
 * app's own presets (apps/panel/src/main/terminal/themes.ts) and repaint the demo's terminal,
 * "Use my kitty settings" brings the demo machine's kitty.conf as wat's reader reads it
 * (demo-looks.ts), and the agent guard's rows show the JSON the app would add. Nothing is written
 * anywhere, and a reload puts it all back.
 */
import { PRESETS } from "@wat/library/model";
import type { DetectedAgent, GuardSetupPlan, LookPreset, SettingsBridge, TerminalLookInfo } from "@wat/library/host";
import { AGENT_HOOKS, hookSnippet, type AgentId } from "@wat/tools/agent-hooks";
import { DEFAULT_PREFS, withTerminalPrefs, type TerminalPrefs } from "../../panel/src/main/terminal/prefs";
import { mix, themeOf, THEMES, type TermTheme } from "../../panel/src/main/terminal/themes";
import { KITTY_LOOK } from "./demo-looks";

/** A few agents as the demo machine would find them: what the real settings show, nothing more. */
export const DEMO_AGENTS: DetectedAgent[] = [
  { id: "claude", name: "Claude Code", installed: true, path: null, login: "signed-in", signIn: "Run `claude auth login` in a terminal, then try again.", install: "npm i -g @agentclientprotocol/claude-agent-acp" },
  { id: "codex", name: "Codex", installed: true, path: null, login: "unknown", signIn: "Run `codex login` in a terminal, then try again.", install: "npm i -g @agentclientprotocol/codex-acp" },
  { id: "gemini", name: "Gemini CLI", installed: false, path: null, login: "unknown", signIn: "Run `gemini` in a terminal and sign in, then try again.", install: "npm i -g @google/gemini-cli" },
  { id: "opencode", name: "OpenCode", installed: false, path: null, login: "unknown", signIn: "Run `opencode auth login` in a terminal, then try again.", install: "npm i -g opencode-ai" },
  { id: "goose", name: "goose", installed: false, path: null, login: "unknown", signIn: "Run `goose configure` in a terminal, then try again.", install: "brew install block-goose-cli" },
  { id: "qwen", name: "Qwen Code", installed: false, path: null, login: "unknown", signIn: "Run `qwen` in a terminal and sign in, then try again.", install: "npm i -g @qwen-code/qwen-code" },
];
export const DEMO_ONLY = "The demo machine can't change who draws its screens.";

/** The agents that have run on the demo machine (their folders are in Sam's home), and the file each one's hook goes in. */
const GUARD_FILES: Partial<Record<AgentId, string>> = { claude: "~/.claude/settings.json", codex: "~/.codex/hooks.json" };
/** Where the demo machine's `wat` command is. */
const WAT = "/usr/local/bin/wat";

const preset = (t: TermTheme): LookPreset => ({ id: t.id, name: t.name, background: t.background, foreground: t.foreground, cursor: t.cursor, palette: t.palette, light: t.light });

/** The demo's terminal in these colours (demo.css's --term-* on its window); wat's own are the stylesheet's. */
export function paintTerminal(el: HTMLElement, prefs: Pick<TerminalPrefs, "theme" | "colors">) {
  const t = themeOf(prefs);
  const vars = t.id === "wat" ? null : { "--term-bg": t.background, "--term-chalk": t.foreground, "--term-dim": mix(t.foreground, t.background, 0.58), "--term-pen": t.palette[1]!, "--term-hl": t.palette[3]! };
  for (const k of ["--term-bg", "--term-chalk", "--term-dim", "--term-pen", "--term-hl"] as const) {
    if (vars) el.style.setProperty(k, vars[k]);
    else el.style.removeProperty(k);
  }
  el.dataset.termTheme = t.id;
}

export function demoSettings(model: () => string | null, recorded: () => boolean, paint: (prefs: TerminalPrefs) => void, mac: boolean): SettingsBridge {
  const state = () => ({
    provider: null,
    active: { kind: "api" as const, preset: null, label: recorded() ? "Recorded screens" : "The demo's hosted model", baseUrl: "", api: "chat" as const, model: recorded() ? "" : (model() ?? "") },
    source: "none" as const, ready: true, problem: null, keySet: false, keySource: null, keyStorage: "keychain" as const,
  });
  let prefs: TerminalPrefs = { ...DEFAULT_PREFS };
  const guarded = new Set<AgentId>();
  const plan = (agent: AgentId = "claude", scope: "user" | "project" = "user"): GuardSetupPlan => {
    const spec = AGENT_HOOKS[agent];
    const shown = GUARD_FILES[agent] ?? "";
    return {
      agent, name: spec.name, scope, file: shown.replace("~", "/Users/sam"), shown, exists: !!shown, installed: guarded.has(agent), stale: false,
      snippet: hookSnippet(spec, WAT), problem: null, token: `demo-${agent}-${guarded.has(agent)}`, own: false, after: spec.after, here: !!shown,
    };
  };
  const guard = (on: boolean) => async (scope: "user" | "project", _token: string, agent: AgentId = "claude") => {
    if (on) guarded.add(agent);
    else guarded.delete(agent);
    return { ok: true as const, did: `${on ? "Added wat's hook to" : "Took wat's hook out of"} ${plan(agent, scope).shown} (on the demo machine: nothing on yours).`, plan: plan(agent, scope) };
  };
  return {
    getProviderState: async () => state(),
    listPresets: async () => PRESETS.map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, api: p.api, needsKey: p.needsKey, editableUrl: p.editableUrl, keyUrl: p.keyUrl ?? null, keyEnv: [...p.keyEnv], keySet: false, keySource: null })),
    listModels: async (t) => (t && "agent" in t ? { ok: true, models: [] } : { ok: false, message: "The demo machine has no keys, so it can't list models." }),
    setProvider: async () => ({ ok: false, message: DEMO_ONLY }),
    setKey: async () => ({ ok: false, message: DEMO_ONLY }),
    testProvider: async () => ({ ok: false, ms: 0, message: DEMO_ONLY }),
    detectAgents: async () => DEMO_AGENTS,
    // The first run's welcome (Settings itself is read-only here, so it shows none of these).
    terminalPrefs: async () => prefs,
    setTerminalPrefs: async (patch) => {
      prefs = withTerminalPrefs({ terminal: prefs }, patch).terminal;
      paint(prefs);
      return prefs;
    },
    terminalLook: async (): Promise<TerminalLookInfo> => ({
      platform: mac ? "darwin" : "linux",
      presets: THEMES.map(preset),
      custom: prefs.colors ? preset(themeOf({ theme: "custom", colors: prefs.colors })) : null,
      seeThroughNow: { blur: true, solid: true },
      blur: mac,
      compositorNeeded: false,
      fonts: ["JetBrains Mono", "Menlo", "SF Mono"],
    }),
    terminalLooks: async () => [{ id: KITTY_LOOK.id, name: KITTY_LOOK.name }],
    terminalLookFrom: async (id) => (id === KITTY_LOOK.id ? KITTY_LOOK : null),
    guardPlan: async (scope, agent) => plan(agent, scope),
    installGuard: guard(true),
    uninstallGuard: guard(false),
  };
}

