// The tabs closed lately in wat's terminal window, newest first: each one's folder, title, last lines
// and what was running when it closed. The terminal's page keeps them in its memory only (nothing is
// written to disk), and they go when the window closes. ⌘⇧T (the palette's "Reopen closed tab"
// elsewhere) opens the newest again: a new shell in that folder with what the tab showed above its
// prompt, in its colours with a dim line under it (renderer/term-restore.ts, as a tab brought back
// at launch), or else its old lines dimmed. A program that was running is not started again; one
// line under the old lines says so.
//
// (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)

/** `screen`: what the tab showed, serialized with its colours (renderer/term-restore.ts) */
export type ClosedTab = { cwd: string; title: string; lines: string[]; running: string | null; at: number; screen?: { text: string; cols: number; rows: number; at: number } };

/** How many closed tabs are kept, and how many of each one's last lines. */
export const KEEP_CLOSED = 10;
export const KEEP_LINES = 200;
const LINE_CHARS = 4000;

/** The newest first, at most `keep`. */
export function remembered(list: readonly ClosedTab[], tab: ClosedTab, keep = KEEP_CLOSED): ClosedTab[] {
  return [tab, ...list].slice(0, keep);
}

type Row = { isWrapped: boolean; translateToString(trimRight?: boolean): string };
type Buffer = { length: number; getLine(i: number): Row | undefined };

/**
 * A screen's last lines as the shell wrote them: a line wrapped over several rows is one line again
 * (so it wraps to the new tab's width), blank lines at the end dropped, at most `max`.
 */
export function screenLines(buffer: Buffer, max = KEEP_LINES): string[] {
  const out: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const row = buffer.getLine(i);
    if (!row) continue;
    const s = row.translateToString(false);
    if (row.isWrapped && out.length) out[out.length - 1] += s;
    else out.push(s);
  }
  const lines = out.map((l) => l.trimEnd());
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.slice(-max);
}

/**
 * What the reopened tab shows before its new shell starts: the old lines dimmed, and, when a program
 * was running, one line saying it was not started again. No escape sequence of the old screen's
 * survives (only wat's own for dim and italic), and it ends at the start of a line.
 */
export function replayText(tab: Pick<ClosedTab, "lines" | "running">): string {
  // eslint-disable-next-line no-control-regex
  const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, LINE_CHARS);
  const lines = tab.lines.slice(-KEEP_LINES).map(plain);
  const out: string[] = [];
  if (lines.length) out.push(`\x1b[2m${lines.join("\r\n")}\x1b[22m`);
  const running = tab.running === null ? null : plain(tab.running).trim();
  if (running !== null) out.push(`\x1b[2;3m${running ? running.slice(0, 80) : "A command"} was running when the tab closed. It was not started again.\x1b[22;23m`);
  return out.length ? `${out.join("\r\n")}\r\n` : "";
}
