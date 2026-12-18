/**
 * Three of wat 0.1.6's terminal features as the demo's terminal plays them (App.tsx), with the
 * app's own code where it has no Node in it: a file dropped on the terminal, or a picture pasted,
 * is typed at the prompt as its path (apps/panel/src/main/terminal/drop.ts); a closed tab is kept
 * in the page's memory and comes back in its folder with its last lines dimmed (closed.ts); and a
 * tab splits in two, the new half a shell in the same folder. Nothing is uploaded: of a file you
 * drop, the page reads only its name.
 */
import { typedPaths } from "../../panel/src/main/terminal/drop";
import { remembered, type ClosedTab } from "../../panel/src/main/terminal/closed";
import type { Line } from "./term";

const HOME = "/Users/sam";

/** Files dropped from your computer, typed as if they were on the demo machine's Desktop. */
export const dropped = (names: readonly string[]) => typedPaths(names.map((n) => `${HOME}/Desktop/${n}`));

/** A pasted picture, typed as the app types one: where it saves it (~/.wat/pastes/, main/terminal/pastes.ts). */
export function pasted(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return typedPaths([`${HOME}/.wat/pastes/paste-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.png`]);
}

/** A tab as it closed, newest first in the list (at most closed.ts's KEEP_CLOSED). */
export function closedTab(list: readonly ClosedTab[], t: { cwd: string; lines: Line[]; busy: string | null }, title: string, at: number): ClosedTab[] {
  const lines = t.lines.map((l) => (l.kind === "cmd" ? `${l.dir ?? title} $ ${l.text}` : l.text));
  return remembered(list, { cwd: t.cwd, title, lines, running: t.busy, at });
}

/** What the reopened tab shows above its new prompt: the old lines dimmed, and a line when something was running (it isn't started again). */
export function reopenedLines(c: ClosedTab): { kind: "dim"; text: string }[] {
  const out = c.lines.map((text) => ({ kind: "dim" as const, text }));
  if (c.running !== null) out.push({ kind: "dim", text: `${c.running || "A command"} was running when the tab closed. It was not started again.` });
  return out;
}

export type { ClosedTab };
