/**
 * The keys of wat's terminal window that are the window's own and never reach the shell.
 *
 * On a Mac they take Cmd, which no shell reads. Elsewhere Ctrl+T and Ctrl+W are the shell's
 * (transpose, delete a word), so a new tab and closing one take Shift as well, as copy and paste
 * already do there. Ctrl+Tab and Ctrl+1..9 send nothing a shell reads, and neither does Ctrl+.
 * (Cmd+. on a Mac), which opens the fix for the failed command wat last caught in that tab.
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)
 */
export type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };
export type TerminalKey = { do: "fix" } | { do: "new-tab" } | { do: "close-tab" } | { do: "tab"; digit: number } | { do: "cycle"; by: 1 | -1 };

const digitOf = (e: KeyLike): number | null => {
  const m = /^Digit([1-9])$/.exec(e.code ?? "") ?? /^([1-9])$/.exec(e.key);
  return m ? Number(m[1]) : null;
};

export function terminalKey(e: KeyLike, mac: boolean): TerminalKey | null {
  const key = e.key.toLowerCase();
  // the same on both: Ctrl+Tab to the next tab, with Shift to the one before
  if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey) return { do: "cycle", by: e.shiftKey ? -1 : 1 };
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return null;
    if (e.shiftKey) return key === "]" || key === "}" ? { do: "cycle", by: 1 } : key === "[" || key === "{" ? { do: "cycle", by: -1 } : null;
    if (key === ".") return { do: "fix" };
    if (key === "t") return { do: "new-tab" };
    if (key === "w") return { do: "close-tab" };
    const d = digitOf(e);
    return d ? { do: "tab", digit: d } : null;
  }
  if (!e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.shiftKey) return key === "t" ? { do: "new-tab" } : key === "w" ? { do: "close-tab" } : null;
  if (key === ".") return { do: "fix" };
  if (e.key === "PageDown") return { do: "cycle", by: 1 };
  if (e.key === "PageUp") return { do: "cycle", by: -1 };
  const d = digitOf(e);
  return d ? { do: "tab", digit: d } : null;
}

/** How the keys are written where they are listed (the panel's key sheet, a tab's tooltip). */
export const keyNames = (mac: boolean) => ({
  fix: mac ? "⌘." : "Ctrl+.",
  newTab: mac ? "⌘T" : "Ctrl+Shift+T",
  closeTab: mac ? "⌘W" : "Ctrl+Shift+W",
  tab: mac ? "⌘1–9" : "Ctrl+1–9",
  cycle: "Ctrl+Tab",
});
