/**
 * The Mac's line keys in wat's terminal, as Ghostty sends them there by default. Cmd+Left and
 * Cmd+Right go to the start and the end of the line, Cmd+Backspace deletes back to its start, and
 * Option+Left and Option+Right move a word back and forward.
 *
 * Each sends what the shell already reads for that (Ctrl+A, Ctrl+E, Ctrl+U, Esc b, Esc f), so zsh,
 * bash and fish do it with no setup. xterm.js sends Option+Left as ESC [1;3D, which a plain zsh
 * doesn't bind. Elsewhere these keys are left as they are.
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)
 */
import type { KeyLike } from "./keys";

const CMD: Record<string, string> = { ArrowLeft: "\x01", ArrowRight: "\x05", Backspace: "\x15" };
const OPTION: Record<string, string> = { ArrowLeft: "\x1bb", ArrowRight: "\x1bf" };

/** What a key sends to the shell when it is one of the Mac's line keys, else null (xterm sends what it would). */
export function lineKey(e: KeyLike & { isComposing?: boolean }, mac: boolean): string | null {
  if (!mac || e.isComposing || e.ctrlKey || e.shiftKey) return null;
  if (e.metaKey && !e.altKey) return CMD[e.key] ?? null;
  if (e.altKey && !e.metaKey) return OPTION[e.key] ?? null;
  return null;
}
