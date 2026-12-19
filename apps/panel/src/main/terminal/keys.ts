/**
 * The keys of wat's terminal window that are the window's own and never reach the shell.
 *
 * On a Mac they take Cmd, which no shell reads. Elsewhere Ctrl+T and Ctrl+W are the shell's
 * (transpose, delete a word), so a new tab and closing one take Shift as well, as copy and paste
 * already do there. Ctrl+Tab and Ctrl+1..9 send nothing a shell reads, and neither does Ctrl+.
 * (Cmd+. on a Mac), which opens the fix for the failed command wat last caught in that tab.
 *
 * The palette (everything wat can do) is Cmd+P on a Mac and Ctrl+Shift+P elsewhere, where Ctrl+P is
 * the shell's (the line before). Cmd+K is left alone: other terminals clear with it, and so does wat's.
 * Cmd+Shift+T reopens the tab closed last on a Mac; elsewhere Ctrl+Shift+T is already the new tab,
 * so reopening is the palette's line there.
 *
 * Panes (panes.ts) take Ghostty's keys: Cmd+D splits right and Cmd+Shift+D down on a Mac, Ctrl+Shift+O
 * and Ctrl+Shift+E elsewhere; Cmd+Option (Ctrl+Alt elsewhere) with an arrow moves to the pane that
 * way. Cmd+W (Ctrl+Shift+W) closes the pane in front, and the tab with its last pane.
 *
 * Find in the terminal is Cmd+F on a Mac and Ctrl+Shift+F elsewhere, where Ctrl+F is the shell's (a
 * letter forward). On a Mac Cmd+G and Cmd+Shift+G go to the next and the previous match as well.
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)
 */
export type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };
export type TerminalKey =
  | { do: "fix" } | { do: "palette" } | { do: "new-tab" } | { do: "reopen" } | { do: "close-tab" } | { do: "tab"; digit: number } | { do: "cycle"; by: 1 | -1 }
  | { do: "split"; dir: "right" | "down" } | { do: "pane"; dir: "left" | "right" | "up" | "down" } | { do: "find" } | { do: "find-next"; by: 1 | -1 };
const ARROWS: Record<string, "left" | "right" | "up" | "down"> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

const digitOf = (e: KeyLike): number | null => {
  const m = /^Digit([1-9])$/.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key);
  return m ? Number(m[1]) : null;
};

export function terminalKey(e: KeyLike, mac: boolean): TerminalKey | null {
  const key = e.key.toLowerCase();
  // the same on both: Ctrl+Tab to the next tab, with Shift to the one before
  if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey) return { do: "cycle", by: e.shiftKey ? -1 : 1 };
  // to the pane that way: Cmd+Option+arrow on a Mac, Ctrl+Alt+arrow elsewhere
  const arrow = ARROWS[e.key];
  if (arrow && e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return { do: "pane", dir: arrow };
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return null;
    if (e.shiftKey) return key === "]" || key === "}" ? { do: "cycle", by: 1 } : key === "[" || key === "{" ? { do: "cycle", by: -1 } : key === "t" ? { do: "reopen" } : key === "d" ? { do: "split", dir: "down" } : key === "g" ? { do: "find-next", by: -1 } : null;
    if (key === "d") return { do: "split", dir: "right" };
    if (key === "f") return { do: "find" };
    if (key === "g") return { do: "find-next", by: 1 };
    if (key === ".") return { do: "fix" };
    if (key === "p") return { do: "palette" };
    if (key === "t") return { do: "new-tab" };
    if (key === "w") return { do: "close-tab" };
    const d = digitOf(e);
    return d ? { do: "tab", digit: d } : null;
  }
  if (!e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.shiftKey) return key === "t" ? { do: "new-tab" } : key === "w" ? { do: "close-tab" } : key === "p" ? { do: "palette" } : key === "o" ? { do: "split", dir: "right" } : key === "e" ? { do: "split", dir: "down" } : key === "f" ? { do: "find" } : null;
  if (key === ".") return { do: "fix" };
  if (e.key === "PageDown") return { do: "cycle", by: 1 };
  if (e.key === "PageUp") return { do: "cycle", by: -1 };
  const d = digitOf(e);
  return d ? { do: "tab", digit: d } : null;
}

/** How the keys are written where they are listed (the panel's key sheet, a tab's tooltip). */
export const keyNames = (mac: boolean) => ({
  fix: mac ? "⌘." : "Ctrl+.",
  palette: mac ? "⌘P" : "Ctrl+Shift+P",
  newTab: mac ? "⌘T" : "Ctrl+Shift+T",
  /** (the palette's line elsewhere) */
  reopen: mac ? "⌘⇧T" : null,
  splitRight: mac ? "⌘D" : "Ctrl+Shift+O",
  splitDown: mac ? "⌘⇧D" : "Ctrl+Shift+E",
  pane: mac ? "⌘⌥ and an arrow" : "Ctrl+Alt and an arrow",
  closeTab: mac ? "⌘W" : "Ctrl+Shift+W",
  find: mac ? "⌘F" : "Ctrl+Shift+F",
  tab: mac ? "⌘1–9" : "Ctrl+1–9",
  cycle: "Ctrl+Tab",
});
