/**
 * Restart, from a service's peek, for a server still running in its tab: Ctrl+C to that tab, as you
 * would press it there, then, once the shell's marks (OSC 133) say the command ended and its prompt
 * is drawn, the same command typed and run again. Only on that click, and the command is the one
 * the tab's own log holds (services.ts). If the tab isn't back at a prompt within a few seconds,
 * nothing more is typed and the peek says so.
 */
import type { CommandLog } from "./log";
import type { TermSession } from "./session";

/** typed: the command is running again. still-running: Ctrl+C didn't bring the prompt back. busy: another command runs there. */
export type Restarted = "typed" | "still-running" | "busy" | "gone" | "refused";
export type RestartTab = Pick<TermSession, "alive" | "write" | "typeLine"> & { log: Pick<CommandLog, "busy" | "ready" | "current"> };

export async function restartInTab(tab: RestartTab, id: string, line: string, o: { wait?: number; every?: number; settle?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<Restarted> {
  const wait = o.wait ?? 5000;
  const every = o.every ?? 50;
  const settle = o.settle ?? 600;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (!tab.alive) return "gone";
  const running = tab.log.current();
  if (running && running.id !== id) return "busy";
  if (running) {
    tab.write("\x03");
    for (let waited = 0; tab.log.busy; waited += every) {
      if (!tab.alive) return "gone";
      if (waited >= wait) return "still-running";
      await sleep(every);
    }
  }
  // (once its prompt is drawn, so what is typed lands in it and isn't echoed ahead of it)
  for (let t = 0; !tab.log.ready && t < settle; t += every) await sleep(every);
  if (!tab.alive) return "gone";
  return tab.typeLine(line) ? "typed" : "refused";
}
