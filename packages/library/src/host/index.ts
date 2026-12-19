// The weight and Informality axes (wght, INFM): titles get a little of the second.
import "@fontsource-variable/shantell-sans/infm.css";
import "@fontsource-variable/geist-mono";
import "../styles.css";

export { PanelView, Ready, type PanelProps, type TopScreen } from "./PanelView";
export { Handoff, promptFor, type HandoffAgent, type HandoffBridge, type HandoffResult } from "./panel/Handoff";
export { GuardScreen, useGuard, type GuardBridge, type GuardChoice, type GuardOver, type GuardState, type GuardView } from "./GuardScreen";
export { RunThisScreen, useRunThis, asksToRunThis, type RunThisBridge, type RunThisEvent, type RunThisState, type RunThisStep, type RunThisView } from "./RunThisScreen";
export { AwayScreen, awayCardOf, useAway, type AwayBridge } from "./AwayScreen";
export { ShareCardScreen, dataUrl, drawShareCard, renderShareCard, useShare, type ShareBridge, type ShareSaved, type ShareState } from "./ShareCard";
export { agentsProgram, asksAgents, asksRunsHere, asksWhatChanged, asksWhatIf, localProgram, runsProgram, whatChangedProgram, whatIfProgram, type LocalScreen } from "./local";
export { useSessions, type AskFn, type AskEvent, type Session } from "./sessions";
export {
  Settings, type SettingsBridge, type SettingsProps, type ProviderConfig, type ProviderState, type PresetInfo, type DetectedAgent, type ModelsResult, type ModelTarget, type TerminalPrefs, type GuardScope, type GuardAgent, type GuardSetupPlan, type GuardSetupResult,
} from "./Settings";
export type { TerminalLookBridge, TerminalLookInfo, LookPrefs, LookPreset, LookFound, LookHere, LookResult } from "./TerminalLook";
export { UndoScreen, useUndo, type UndoBridge, type UndoDone, type UndoPlan, type UndoStep, type UndoView } from "./UndoScreen";
export { currentChain } from "../components/shared";
// a window key listener that stays put across renders (a key that re-renders the page is not lost)
export { useWindowKey } from "./keys";
// reads started while the model thinks (the web demo plans and caches them as the desktop app does)
export { cachedTools, planReads, plannedLooks, ReadCache } from "./reads";
export type { Look, ReadNote } from "./firstFacts";
export type { PracticeHost } from "../components/YourTurn";
