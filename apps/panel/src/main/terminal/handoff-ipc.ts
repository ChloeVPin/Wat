/**
 * Hand it to your agent: the panel asks which agent a failure would go to (`wat:handoff` with no
 * text), and on a click sends the prompt to type (with it). The prompt is typed into the agent's
 * input in its tab, which comes to the front with the keys: never an Enter, so nothing reaches the
 * agent until the person sends it there. Only wat's own two panels may ask (index.ts's fromPanel).
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { agentTab, handoffBytes } from "./handoff";
import { sendToTerminal, showTerminal, shownSession, terminalSessions } from "./window";

type Surface = "float" | "dock";
export type HandoffResult = { ok: true; agent: string; tab: string } | { ok: false; reason: string };

/** The longest text the page may send; the prompt itself is cut far shorter (tools' MAX_HANDOFF). */
const MAX_TEXT = 64_000;

export function startHandoff(h: { from: (e: IpcMainInvokeEvent) => Surface; cwd: (surface: Surface) => string; home: string }) {
  const find = (surface: Surface) => agentTab(terminalSessions(), h.cwd(surface), h.home, shownSession()?.id ?? null);
  ipcMain.handle("wat:handoff", (e, text: unknown): HandoffResult | { agent: string; tab: string } | null => {
    const t = find(h.from(e));
    if (text === null || text === undefined) return t && { agent: t.agent, tab: t.tab };
    if (!t) return { ok: false, reason: "No coding agent is running in wat's terminal now." };
    const s = terminalSessions().find((x) => x.id === t.id);
    const bytes = typeof text === "string" && text.length <= MAX_TEXT && s ? handoffBytes(text, s.log.pasting) : "";
    if (!s || !bytes) return { ok: false, reason: "wat couldn't type that into the agent." };
    s.write(bytes);
    // (the keys go to the agent's pane: the next Enter sends it there)
    showTerminal();
    sendToTerminal("term:front", s.id, true);
    return { ok: true, agent: t.agent, tab: t.tab };
  });
}
