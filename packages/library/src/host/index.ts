import "@fontsource-variable/shantell-sans";
import "@fontsource-variable/geist-mono";
import "../styles.css";

export { PanelView, Ready, type PanelProps } from "./PanelView";
export { localProgram, type LocalScreen } from "./local";
export { useSessions, type AskFn, type AskEvent, type Session } from "./sessions";
export {
  Settings, type SettingsBridge, type SettingsProps, type ProviderConfig, type ProviderState, type PresetInfo, type DetectedAgent, type ModelsResult, type ModelTarget, type TerminalPrefs,
} from "./Settings";
export { UndoScreen, useUndo, type UndoBridge, type UndoDone, type UndoPlan, type UndoStep, type UndoView } from "./UndoScreen";
export { currentChain } from "../components/shared";
// reads started while the model thinks (the web demo plans and caches them as the desktop app does)
export { cachedTools, planReads, plannedLooks, ReadCache } from "./reads";
export type { Look, ReadNote } from "./firstFacts";
export type { PracticeHost } from "../components/YourTurn";
