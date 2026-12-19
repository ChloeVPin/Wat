/**
 * Hand it to your agent (the prompt is written in packages/tools/src/handoff.ts): which tab's
 * coding agent a failure is handed to, and the bytes that tab is sent. The agent is read from the
 * command running in the tab, as agentrun.ts reads it. Rules only, no Electron: handoff-ipc.ts
 * sends.
 */
import { handoffKeys } from "@wat/tools/handoff";
import { redact } from "@wat/tools/redact";
import { agentOf } from "./agentrun";
import { tabTitle } from "./tabs";

/** A tab with an agent running in it: its shell, the agent's name, its folder and what its tab says. */
export type AgentTab = { id: string; agent: string; cwd: string; tab: string };
/** What this needs of a terminal session (session.ts). */
export type AgentShell = { id: string; alive: boolean; log: { cwd: string; current(): { command: string; cwd: string } | null } };

const inside = (dir: string, parent: string) => !!dir && !!parent && (dir === parent || dir.startsWith(parent.replace(/\/+$/, "") + "/"));

/**
 * The tab whose agent gets a hand-off about folder `cwd`: one started in that folder, or in a
 * folder around it or inside it; else the tab in front; else the agent started last. Null when no
 * tab is running one.
 */
export function agentTab(shells: readonly AgentShell[], cwd: string, home: string, front: string | null = null): AgentTab | null {
  const found: AgentTab[] = [];
  for (const s of shells) {
    const now = s.alive ? s.log.current() : null;
    const agent = now ? agentOf(now.command) : null;
    if (!now || !agent) continue;
    const dir = now.cwd || s.log.cwd;
    found.push({ id: s.id, agent, cwd: dir, tab: tabTitle(s.log.cwd || dir, home) });
  }
  return (
    found.find((t) => t.cwd === cwd) ??
    found.find((t) => inside(cwd, t.cwd) || inside(t.cwd, cwd)) ??
    found.find((t) => t.id === front) ??
    found.at(-1) ??
    null
  );
}

/**
 * What is typed into the agent for `text` from the panel: redacted again here (the page is not
 * trusted to have done it), and never an Enter. `pasting`: the agent asked for bracketed pastes.
 */
export function handoffBytes(text: unknown, pasting: boolean): string {
  if (typeof text !== "string") return "";
  return handoffKeys(redact(text).text, pasting);
}
