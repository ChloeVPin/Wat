/**
 * The terminal's right-click menu: the system's own (menu-ipc.ts builds it in the main process),
 * on the pane that was right-clicked. Copy can be picked only with something selected; the page
 * selects the word under the pointer first when nothing is, as macOS terminals do.
 *
 * "Ask wat about this" comes first, as Look Up does in the Mac's own menus. It asks about what is
 * selected when the right-click was on it, else about the line under the pointer (renderer/
 * term-menu.ts); it can't be picked on a blank line.
 *
 * Each line names its key beside it. The keys are the page's own (keys.ts, terminal.ts), so a line
 * only shows its key: the menu registers none of them.
 *
 * (No Node and no DOM here: the main process uses this file, and so do its tests.)
 */
export type MenuAction = "ask" | "copy" | "paste" | "find" | "split-right" | "split-down" | "clear";
export type MenuLine = { type: "separator" } | { action: MenuAction; label: string; accelerator: string | null; enabled: boolean };

/** The menu's lines, top to bottom; `selection`: something is selected in the pane; `about`: there is something to ask about. */
export function menuTemplate(o: { mac: boolean; selection: boolean; about: boolean }): MenuLine[] {
  const { mac } = o;
  const line = (action: MenuAction, label: string, accelerator: string | null, enabled = true): MenuLine => ({ action, label, accelerator, enabled });
  return [
    line("ask", "Ask wat about this", mac ? "Cmd+." : "Ctrl+.", o.about),
    { type: "separator" },
    line("copy", "Copy", mac ? "Cmd+C" : "Ctrl+Shift+C", o.selection),
    line("paste", "Paste", mac ? "Cmd+V" : "Ctrl+Shift+V"),
    { type: "separator" },
    line("find", "Find", mac ? "Cmd+F" : "Ctrl+Shift+F"),
    line("split-right", "Split right", mac ? "Cmd+D" : "Ctrl+Shift+O"),
    line("split-down", "Split down", mac ? "Cmd+Shift+D" : "Ctrl+Shift+E"),
    { type: "separator" },
    // (Cmd+K on a Mac; elsewhere the terminal has no key for it, Ctrl+L being the shell's)
    line("clear", "Clear", mac ? "Cmd+K" : null),
  ];
}

/** An action the page names, checked: one of the menu's, or null. */
export const menuAction = (v: unknown): MenuAction | null =>
  v === "ask" || v === "copy" || v === "paste" || v === "find" || v === "split-right" || v === "split-down" || v === "clear" ? v : null;
