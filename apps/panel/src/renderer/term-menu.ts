// The terminal's right-click menu: the system's own, built by the main process (main/terminal/
// menu-ipc.ts, its lines in menu.ts). xterm selects the word under the pointer first when the
// right-click is outside what is selected (rightClickSelectsWord), and brings the pane forward;
// then the menu is asked for, and the line picked comes back here to act on that pane.
//
// "Ask wat about this" asks about what is selected when the right-click was on it. Anywhere else it
// asks about the line under the pointer (all of it, when it wraps), which is selected first so you
// see what wat reads; then it goes the way ⌘. with a selection goes (term-ask.ts).
import type { Terminal } from "@xterm/xterm";
import { menuAction, type MenuAction } from "../main/terminal/menu";
import { pasteInto } from "./term-drop";

type Bridge = {
  menu: (n: number, state: { selection: boolean; about: boolean }) => void;
  onMenu: (cb: (n: number, action: string) => void) => () => void;
  readClipboard(): Promise<string>;
  pastePicture(): Promise<string | null>;
  pathOf(file: File): string;
  writeClipboard: (text: string) => void;
};

export function mountMenu<P extends { term: Terminal }>(o: {
  /** where the panes are (#terminal) */
  host: HTMLElement;
  /** the pane an element is in */
  paneAt: (at: Element) => P | null;
  /** the lines terminal.ts does itself: find, and a split, in that pane */
  find: (p: P) => void;
  split: (p: P, dir: "right" | "down") => void;
  /** what is selected in that pane, asked about (term-ask.ts) */
  ask: (p: P) => void;
}) {
  const api = (window as unknown as { watTerm: Bridge }).watTerm;
  /** the last menu asked for, the pane it was asked on, and the rows to ask about (null: the selection) */
  let asked: { n: number; pane: P; rows: [number, number] | null } | null = null;
  let n = 0;
  /** where the selection was before xterm's own right-click handling, which selects the word under the pointer */
  let before = "";
  const where = (term: Terminal) => (term.hasSelection() && term.getSelection().trim() ? JSON.stringify(term.getSelectionPosition()) : "");
  o.host.addEventListener("contextmenu", (e) => {
    const at = e.target instanceof Element ? e.target.closest(".xterm") : null;
    const p = at && o.paneAt(at);
    before = p ? where(p.term) : "";
  }, true);
  o.host.addEventListener("contextmenu", (e) => {
    // (on the terminal itself; the find bar is left alone)
    const at = e.target instanceof Element ? e.target.closest(".xterm") : null;
    const p = at && o.paneAt(at);
    if (!p) return;
    e.preventDefault();
    // (a program that reads the mouse, such as tmux or vim, has the right-click; with Shift it is the menu's)
    if (p.term.modes.mouseTrackingMode !== "none" && !e.shiftKey) return;
    // (the right-click was on what was selected when the selection is where it was before it)
    const own = !!before && where(p.term) === before;
    const rows = own ? null : rowsAt(p.term, e);
    asked = { n: ++n, pane: p, rows };
    api.menu(n, { selection: p.term.hasSelection(), about: own || !!rows });
  });
  api.onMenu((k, picked) => {
    const action = menuAction(picked);
    if (!asked || asked.n !== k || !action) return;
    const { pane: p, rows } = asked;
    asked = null;
    act(p, action, rows);
  });

  function act(p: P, action: MenuAction, rows: [number, number] | null) {
    const { term } = p;
    if (action === "ask") {
      if (rows) term.selectLines(rows[0], rows[1]);
      return o.ask(p);
    }
    if (action === "copy") {
      const text = term.getSelection();
      if (text) api.writeClipboard(text);
    } else if (action === "paste") void pasteInto(api, term);
    else if (action === "clear") term.clear();
    else if (action === "find") return o.find(p);
    else return o.split(p, action === "split-right" ? "right" : "down");
    term.focus();
  }
}

/** The line under the pointer, as the buffer's first and last rows of it (a long line wraps), or null when it is blank. */
function rowsAt(term: Terminal, e: MouseEvent): [number, number] | null {
  const screen = term.element?.querySelector(".xterm-screen");
  if (!screen) return null;
  const r = screen.getBoundingClientRect();
  const y = Math.floor(((e.clientY - r.top) * term.rows) / r.height);
  if (!(y >= 0 && y < term.rows)) return null;
  const b = term.buffer.active;
  let first = b.viewportY + y;
  let last = first;
  while (first > 0 && b.getLine(first)?.isWrapped) first--;
  while (b.getLine(last + 1)?.isWrapped) last++;
  let text = "";
  for (let i = first; i <= last; i++) text += b.getLine(i)?.translateToString(true) ?? "";
  return text.trim() ? [first, last] : null;
}
