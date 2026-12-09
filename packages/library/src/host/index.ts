// On macOS the panel uses the system fonts (SF Pro, SF Mono). These two are only the
// fallbacks for the web demo on other platforms, chosen for matching metrics.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "../styles.css";

export { PanelView, type PanelProps } from "./PanelView";
export { useSessions, type AskFn, type AskEvent, type Session } from "./sessions";
