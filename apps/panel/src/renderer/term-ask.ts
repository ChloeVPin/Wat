// Lines selected in a pane, asked about: ⌘. (Ctrl+. on Linux) with a selection, or the right-click
// menu's "Ask wat about this". The panel opens on those lines the way it opens on a failed command;
// main/index.ts finds the command that printed them, and every line is redacted before it is sent.
import type { Terminal, IMarker } from "@xterm/xterm";

type AskPane = { term: Terminal; session: { id: string } | null; regions: { marker: IMarker; cwd: string }[]; dir: string; cwd: string };
type AskBridge = { askAbout: (id: string, text: string, cwd: string) => void };

/** The selection's text, or null when there is none worth asking about (blank, or only spaces). */
export function selectedText(term: Terminal): string | null {
  if (!term.hasSelection()) return null;
  const text = term.getSelection().replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "");
  return text.trim() ? text : null;
}

/** Ask about what is selected in this pane. False when nothing is selected, so the key does what it did before. */
export function askAboutSelection(api: AskBridge, t: AskPane): boolean {
  const text = selectedText(t.term);
  if (!text || !t.session) return false;
  // the folder of the command whose output the selection starts in, as a link there would use
  const row = t.term.getSelectionPosition()?.start.y ?? t.term.buffer.active.baseY + t.term.buffer.active.cursorY;
  const cwd = [...t.regions].reverse().find((r) => !r.marker.isDisposed && r.marker.line >= 0 && r.marker.line <= row)?.cwd ?? (t.dir || t.cwd);
  api.askAbout(t.session.id, text, cwd);
  return true;
}
