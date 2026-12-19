/**
 * What Settings and the host's bridge pass each other.
 */
import type { ReactNode } from "react";
import type { AgentId } from "@wat/tools/agent-hooks";
import type { ApiKind, ModelInfo } from "../../model";
import type { TerminalLookBridge } from "../TerminalLook";

/* ---- The bridge (mirrors apps/panel/src/main/ai/providers.ts) ---- */

export type ProviderConfig =
  | { kind: "api"; preset: string; baseUrl?: string; api?: ApiKind; model: string }
  | { kind: "acp"; agent: string; model?: string };
export type KeyStorage = "keychain" | "file" | "unavailable";
export type ProviderState = {
  provider: ProviderConfig | null;
  active:
    | { kind: "api"; preset: string | null; label: string; baseUrl: string; api: ApiKind; model: string }
    | { kind: "acp"; agent: string; name: string; model: string | null }
    | null;
  source: "config" | "env" | "none";
  ready: boolean;
  problem: string | null;
  keySet: boolean;
  keySource: "stored" | "env" | "config-file" | null;
  keyStorage: KeyStorage;
};
export type PresetInfo = {
  id: string; label: string; baseUrl: string; api: ApiKind; needsKey: boolean; editableUrl: boolean;
  keyUrl: string | null; keyEnv: string[]; keySet: boolean; keySource: "stored" | "env" | null;
  /** The environment variable the key comes from, when it does. */
  keyVar?: string | null;
  /** A URL-editable preset: the server WAT_API_KEY is set for (WAT_BASE_URL), never the key. */
  envKeyUrl?: string | null;
};
export type Login = "signed-in" | "signed-out" | "unknown";
export type ModelsResult = { ok: true; models: ModelInfo[]; current?: string; login?: Login } | { ok: false; message: string; login?: Login };
export type DetectedAgent = { id: string; name: string; installed: boolean; path: string | null; login: Login; signIn: string; install: string };
export type ModelTarget = { preset: string; baseUrl?: string; api?: ApiKind } | { agent: string };
/** The installed app's `wat` command (mirrors apps/panel/src/main/command.ts). */
export type CommandShell = "zsh" | "bash" | "fish";
export type CommandPlan = {
  available: boolean;
  shell: CommandShell;
  link: { path: string; shown: string; to: string; state: "missing" | "ours" | "stale" | "theirs"; was: string | null; script: boolean };
  hook: { file: string; shown: string; exists: boolean; already: number | null; lines: string[] };
  /** Every rc file that has the hook, $SHELL's first. */
  hooks?: { shell: CommandShell; shown: string; line: number }[];
  /** The shells to offer, $SHELL's first. */
  shells?: CommandShell[];
  shadowed: string | null;
  done: boolean;
  token: string;
};
export type CommandResult = { ok: true; plan: CommandPlan; backup: string | null; did: string[] } | { ok: false; message: string; plan: CommandPlan; did: string[] };
/** The switches of wat's own terminal (the desktop app only); a host shows a row for each one it has. */
export type TerminalPrefs = {
  autoCatch?: boolean; drawAhead?: boolean; checkClones?: boolean; checkAgents?: boolean; freshStart?: boolean; notify?: boolean; notifyAfterSec?: number; away?: boolean; guardTimeoutSec?: number; shareAsk?: boolean;
  /** once a day, ask GitHub for wat's newest version number */
  updateCheck?: boolean;
  /** each tab that reopens shows what it last showed (kept on this machine for 7 days); off deletes every kept screen */
  restoreScreens?: boolean;
  /** when it last asked (ms; null: never). Read only: shown under the switch, never saved */
  updateAsked?: number | null;
};
/** Where the agent guard's hook goes: the agent's own config file for you, or the project's. */
export type GuardScope = "user" | "project";
/** The coding agents whose hook Settings can add, in the order it shows them. */
export type GuardAgent = AgentId;
/** What "Guard coding agents" would add, and to which file (the same shape as @wat/tools' GuardPlan). */
export type GuardSetupPlan = {
  agent: GuardAgent;
  /** the agent's name, as the row shows it */
  name: string;
  scope: GuardScope; file: string; shown: string; exists: boolean; installed: boolean; stale: boolean; snippet: string; problem: string | null; token: string;
  /** the file is wat's own: removing the hook removes it */
  own: boolean;
  /** what to do in the agent once the hook is in (Codex: trust it in /hooks) */
  after: string | null;
  /** the agent's own folder is in your home: it has run on this machine */
  here?: boolean;
};
export type GuardSetupResult = { ok: true; did: string; plan: GuardSetupPlan } | { ok: false; message: string; plan: GuardSetupPlan };
export type SettingsBridge = TerminalLookBridge & {
  /** Only the desktop app has these: the settings of wat's own terminal. */
  terminalPrefs?(): Promise<TerminalPrefs>;
  setTerminalPrefs?(patch: TerminalPrefs): Promise<TerminalPrefs>;
  /** Only the installed desktop app has these: what putting `wat` in the terminal changes, and doing it. */
  /** Only the desktop app has these: the agent guard's hook in an agent's config file (Claude Code's when no agent is named). */
  guardPlan?(scope?: GuardScope, agent?: GuardAgent): Promise<GuardSetupPlan>;
  installGuard?(scope: GuardScope, token: string, agent?: GuardAgent): Promise<GuardSetupResult>;
  uninstallGuard?(scope: GuardScope, token: string, agent?: GuardAgent): Promise<GuardSetupResult>;
  commandPlan?(shell?: CommandShell): Promise<CommandPlan>;
  installCommand?(shell: CommandShell, token: string, parts: { link: boolean; hook: boolean }): Promise<CommandResult>;
  getProviderState(): Promise<ProviderState>;
  listPresets(): Promise<PresetInfo[]>;
  listModels(target?: ModelTarget): Promise<ModelsResult>;
  setProvider(p: ProviderConfig | null): Promise<{ ok: true; state: ProviderState } | { ok: false; message: string }>;
  setKey(target: { preset: string; baseUrl?: string }, key: string | null): Promise<{ ok: true; keySet: boolean; keyStorage: KeyStorage } | { ok: false; message: string }>;
  testProvider(): Promise<{ ok: boolean; ms: number; message: string }>;
  detectAgents(): Promise<DetectedAgent[]>;
};

export type SettingsProps = {
  bridge: SettingsBridge;
  /** The host can't change anything (the web demo): say why, and keep the saving controls off. */
  readOnly?: ReactNode;
  /** Copy text (an install command) to the clipboard. */
  copy?: (text: string) => Promise<unknown>;
  /** Saved: back to whatever was going on. */
  onDone: () => void;
  /** The done button's words ("Try again" when a screen was waiting for a model). */
  doneLabel?: string;
};
