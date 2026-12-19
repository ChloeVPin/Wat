// Find in wat's terminal (⌘F on a Mac, Ctrl+Shift+F elsewhere): a small bar at the top right of the
// pane in front, drawn as the palette is. It finds as you type, in any case, starting from the
// newest output; Enter goes to the next match and Shift+Enter to the one before (⌘G and ⇧⌘G too on
// a Mac). Esc closes it, takes the marks away and gives the keys back to the terminal. Opened with
// something selected, it finds that.
//
// xterm's search addon finds the matches and marks them in the duck's yellow (main/terminal/find.ts
// has the colours). It also selects the match in front, and xterm draws a selection over its mark,
// so that one gets a mark of its own on top: the yellow itself, with wat's ink for its text.
import "./term-find.css";
import { SearchAddon, type ISearchOptions, type ISearchResultChangeEvent } from "@xterm/addon-search";
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { findColors, findCount, findSeed, type FindColors } from "../main/terminal/find";
import { WAT_THEME } from "../main/terminal/themes";
import { stroke, svg } from "./term-ink";

/** A pane find works in: where its bar goes, and its terminal. */
export type FindPane = { el: HTMLElement; term: Terminal };

/** How many matches the addon marks and counts, at most. */
const LIMIT = 1000;

const boxInk = () =>
  svg("find-ink", "0 0 100 100", [{ d: stroke([[3, 2], [50, 1.4], [97, 2.2], [99, 6], [98.8, 50], [99, 94], [97, 98.2], [50, 98.8], [3, 98.3], [1, 94], [1.2, 50], [1, 6], [3, 2]], 53, 0.4) }]);
const underInk = () => svg("find-under", "0 0 100 6", [{ d: stroke([[1, 3.3], [34, 3.7], [67, 2.9], [99, 3.4]], 61, 0.5) }]);

export function mountFind(o: { mac: boolean }) {
  const root = document.documentElement;
  const bar = document.createElement("div");
  bar.className = "find-bar";
  bar.setAttribute("role", "search");
  bar.hidden = true;
  const box = document.createElement("label");
  box.className = "find-box";
  const field = document.createElement("input");
  field.type = "text";
  field.className = "find-field";
  field.placeholder = "Find";
  field.autocomplete = "off";
  field.spellcheck = false;
  field.maxLength = 200;
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("aria-label", "Find in this terminal");
  box.append(field, underInk());
  const count = document.createElement("span");
  count.className = "find-count";
  count.setAttribute("role", "status");
  const button = (cls: string, text: string, label: string, keys: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.tabIndex = -1;
    b.textContent = text;
    b.setAttribute("aria-label", label);
    b.title = `${label} (${keys})`;
    return b;
  };
  const prev = button("prev", "↑", "Previous match", o.mac ? "⇧↩ or ⇧⌘G" : "Shift+Enter");
  const next = button("next", "↓", "Next match", o.mac ? "↩ or ⌘G" : "Enter");
  const close = button("close", "×", "Close find", "Esc");
  bar.append(boxInk(), box, count, prev, next, close);

  const addons = new WeakMap<Terminal, SearchAddon>();
  /** the pane the bar is open in, what it last said, and the mark on the match in front */
  let pane: FindPane | null = null;
  let results: ISearchResultChangeEvent | null = null;
  let marks: { marker: IMarker; deco: IDecoration }[] = [];
  let colors: FindColors = findColors(WAT_THEME);

  function addonOf(term: Terminal): SearchAddon {
    let a = addons.get(term);
    if (a) return a;
    a = new SearchAddon({ highlightLimit: LIMIT });
    term.loadAddon(a);
    a.onDidChangeResults((r) => {
      if (pane?.term !== term) return;
      results = r;
      markFront();
      draw();
    });
    // (a click in the terminal takes the selection away, and the match in front with it)
    term.onSelectionChange(() => pane?.term === term && !term.hasSelection() && unmark());
    addons.set(term, a);
    return a;
  }

  /** The search, in the colours of the terminal's look now (terminal.ts keeps them on the page). */
  function options(incremental: boolean): ISearchOptions {
    const s = root.style;
    colors = findColors({ background: s.getPropertyValue("--term-bg").trim() || WAT_THEME.background, foreground: s.getPropertyValue("--term-chalk").trim() || WAT_THEME.foreground });
    const { active: _front, ...decorations } = colors;
    return { caseSensitive: false, incremental, decorations };
  }

  function unmark() {
    for (const m of marks) (m.deco.dispose(), m.marker.dispose());
    marks = [];
  }
  /** The match in front (the addon's selection): the yellow itself, over the selection, row by row. */
  function markFront() {
    unmark();
    const t = pane?.term;
    const at = t?.getSelectionPosition();
    if (!t || !at || bar.hidden) return;
    const b = t.buffer.active;
    for (let y = at.start.y; y <= at.end.y; y++) {
      const from = y === at.start.y ? at.start.x : 0;
      const to = y === at.end.y ? at.end.x : t.cols;
      if (to <= from) continue;
      const marker = t.registerMarker(y - (b.baseY + b.cursorY));
      if (!marker) continue;
      const deco = t.registerDecoration({ marker, x: from, width: to - from, layer: "top", backgroundColor: colors.active.background, foregroundColor: colors.active.foreground });
      if (!deco) {
        marker.dispose();
        continue;
      }
      deco.onRender((el) => el.classList.add("wat-find-front"));
      marks.push({ marker, deco });
    }
  }

  function draw() {
    const said = findCount(field.value, results, LIMIT);
    if (count.textContent !== said) count.textContent = said;
    const none = !!field.value && !results?.resultCount;
    bar.toggleAttribute("data-none", none);
    prev.disabled = next.disabled = !results?.resultCount;
  }

  /** Find what the field says: as typed (the newest match, or the one in front while it still fits), or the next or previous one. */
  function find(how: "typed" | 1 | -1) {
    if (!pane) return;
    const a = addonOf(pane.term);
    const q = field.value;
    if (!q) {
      a.clearDecorations();
      unmark();
      pane.term.clearSelection();
      results = null;
      return draw();
    }
    if (how === 1) a.findNext(q, options(false));
    else a.findPrevious(q, options(how === "typed"));
  }

  /** Open it on a pane (the one in front): with what is selected there, else with what it last found. */
  function open(p: FindPane | null) {
    if (!p) return;
    if (pane && pane !== p) shut(false);
    // (what is selected, unless it is the match in front: the addon selected that one)
    const seed = p.term.hasSelection() && !(pane === p && marks.length) ? findSeed(p.term.getSelection()) : "";
    const again = pane === p && !bar.hidden;
    pane = p;
    if (seed) field.value = seed;
    if (bar.parentElement !== p.el) p.el.append(bar);
    bar.hidden = false;
    root.dataset.watFind = "open";
    field.focus();
    field.select();
    // (already open there with nothing new selected: the keys come back to it, the match stays)
    if (!again || seed) find("typed");
  }

  /** ⌘G / ⇧⌘G: the next or previous match; with the bar closed, it opens with what it last found. */
  function step(p: FindPane | null, by: 1 | -1) {
    if (!p) return;
    if (pane !== p || bar.hidden) return open(p);
    find(by);
  }

  /** Close it: the marks go and the match is no longer selected; the keys go back to the terminal (`refocus`). */
  function shut(refocus = true) {
    const p = pane;
    pane = null;
    results = null;
    unmark();
    bar.hidden = true;
    delete root.dataset.watFind;
    if (!p || !p.el.isConnected) return;
    addons.get(p.term)?.clearDecorations();
    p.term.clearSelection();
    if (refocus) p.term.focus();
  }

  field.addEventListener("input", () => find("typed"));
  field.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") find(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape") shut();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // (a press on the bar keeps the keys in the field)
  bar.addEventListener("mousedown", (e) => e.target !== field && e.preventDefault());
  prev.addEventListener("click", () => find(-1));
  next.addEventListener("click", () => find(1));
  close.addEventListener("click", () => shut());

  /** For the checks: what it shows, and what it has marked. */
  const view = () => ({
    open: !bar.hidden && bar.isConnected,
    query: field.value,
    count: count.textContent ?? "",
    focused: document.activeElement === field,
    marks: document.querySelectorAll(".xterm-find-result-decoration").length,
    front: document.querySelectorAll(".wat-find-front").length,
    match: pane?.term.getSelectionPosition() ?? null,
    selected: pane?.term.getSelection() ?? "",
  });
  (window as unknown as { __watFind: unknown }).__watFind = { view };

  return { open, step, close: shut, isOpen: () => !bar.hidden && bar.isConnected, view };
}
