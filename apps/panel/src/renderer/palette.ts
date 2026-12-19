// The palette over wat's terminal (Cmd+P on a Mac, Ctrl+Shift+P elsewhere): everything wat can do,
// one line each, in a few groups under small headings, then the questions asked lately
// (@wat/tools/palette has the list, the groups and how typed words find a line). One drawn box in
// the middle of the terminal, a field and the lines it finds: once something is typed, one list,
// best first. Up and Down move through every line, Enter runs, Esc closes, and the keys go back to
// the terminal. A line asks the panel what `wat ...` typed in the tab would ask; this page never
// types into the shell.
import { paletteItems, paletteSections, pickPalette, type PaletteItem, type PaletteRun, type PaletteSection } from "@wat/tools/palette";
import { stroke, svg } from "./term-ink";

const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 11);
/** The box: one outline drawn by hand, stretched to whatever the list's height is. */
const boxInk = () =>
  svg("palette-ink", "0 0 100 100", [{ d: stroke([[3, 1.6], [50, 1.2], [97, 1.7], [98.9, 4], [99, 50], [98.8, 96], [97, 98.5], [50, 98.9], [3, 98.4], [1.1, 96], [1, 50], [1.2, 4], [3, 1.6]], 29, 0.4) }]);
/** Under the line in front: a stroke of the duck's yellow, as under the tab in front. */
const underInk = (seed: number) => svg("palette-under", "0 0 100 6", [{ d: stroke([[1, 3.2], [35, 3.6], [68, 2.9], [99, 3.4]], seed, 0.5) }]);

export type PaletteView = { open: boolean; query: string; lines: string[]; groups: string[]; selected: string | null };

export function mountPalette(o: {
  /** the page's #palette: it covers the terminal while the box is up */
  el: HTMLElement;
  mac: boolean;
  /** the questions asked lately, newest first */
  recent: () => Promise<string[]>;
  /** a line was picked: ask it, open Settings, or do what a key of the window does */
  run: (r: PaletteRun) => void;
  /** the title of the tab closed last, while there is one (its line reopens it) */
  reopen: () => string | null;
  /** the window splits into panes: its lines for that are listed */
  panes?: boolean;
  /** the window finds in its terminal: its line for that is listed */
  find?: boolean;
  /** it closed by itself (Esc, a line run, a click outside): the keys go back to the terminal */
  closed: () => void;
}) {
  const { el } = o;
  const box = document.createElement("div");
  box.className = "palette-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Everything wat can do");
  const ask = document.createElement("label");
  ask.className = "palette-ask";
  const wat = document.createElement("span");
  wat.className = "wat";
  wat.textContent = "wat";
  wat.setAttribute("aria-hidden", "true");
  const field = document.createElement("input");
  field.type = "text";
  field.className = "palette-field";
  field.placeholder = "what runs here, agents, git, disk…";
  field.autocomplete = "off";
  field.spellcheck = false;
  field.setAttribute("autocapitalize", "off");
  field.maxLength = 500;
  field.setAttribute("role", "combobox");
  field.setAttribute("aria-label", "Find something wat can do");
  field.setAttribute("aria-expanded", "true");
  field.setAttribute("aria-autocomplete", "list");
  field.setAttribute("aria-controls", "palette-list");
  ask.append(wat, field);
  const rule = svg("palette-rule", "0 0 600 4", [{ d: stroke(Array.from({ length: 9 }, (_, i): [number, number] => [(i / 8) * 600, 2]), 41, 0.5) }]);
  const list = document.createElement("div");
  list.id = "palette-list";
  list.className = "palette-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "wat's commands");
  const none = document.createElement("p");
  none.className = "palette-none";
  none.setAttribute("role", "status");
  box.append(boxInk(), ask, rule, list, none);
  el.append(box);

  let recent: string[] = [];
  let items: PaletteItem[] = paletteItems({ mac: o.mac, panes: o.panes, find: o.find });
  let sections: PaletteSection[] = [];
  let shown: PaletteItem[] = items;
  let at = 0;
  let asked = 0;

  /** One line: its name with the stroke under it when it is in front, and its note dimmed beside it. */
  function line(item: PaletteItem, i: number, grouped: boolean) {
    const li = document.createElement("li");
    li.id = `palette-opt-${i}`;
    li.className = "palette-line";
    li.setAttribute("role", "option");
    li.dataset.id = item.id;
    if (item.recent) li.dataset.recent = "";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = item.name;
    name.append(underInk(seedOf(item.id)));
    li.append(name);
    // (under Asked before, "asked before" beside each would only say it again)
    if (!(grouped && item.recent)) {
      const note = document.createElement("span");
      note.className = "note";
      note.textContent = item.note;
      li.append(note);
    }
    li.addEventListener("mousemove", () => i !== at && mark(i, false));
    li.addEventListener("click", () => choose(item));
    return li;
  }
  function draw(keep?: string) {
    sections = paletteSections(items, field.value);
    shown = sections.flatMap((g) => g.items);
    if (keep) at = Math.max(0, shown.findIndex((i) => i.id === keep));
    at = Math.min(at, Math.max(0, shown.length - 1));
    let n = 0;
    list.replaceChildren(
      ...sections.map((g) => {
        // A group is a list of its own, named by its heading (which the keys skip); the lines found are one plain list.
        const ul = document.createElement("ul");
        ul.className = "palette-group";
        ul.dataset.group = g.id;
        if (g.name) {
          const head = document.createElement("li");
          head.id = `palette-group-${g.id}`;
          head.className = "palette-head";
          head.setAttribute("role", "presentation");
          head.textContent = g.name;
          ul.setAttribute("role", "group");
          ul.setAttribute("aria-labelledby", head.id);
          ul.append(head);
        } else ul.setAttribute("role", "none");
        for (const item of g.items) ul.append(line(item, n++, !!g.name));
        return ul;
      }),
    );
    none.textContent = shown.length ? "" : "Nothing here matches.";
    none.hidden = !!shown.length;
    mark(at, true);
  }
  function mark(i: number, scroll: boolean) {
    at = i;
    const lines = list.querySelectorAll<HTMLElement>("[role=option]");
    lines.forEach((l, j) => l.setAttribute("aria-selected", String(j === at)));
    const line = lines[at];
    if (line) field.setAttribute("aria-activedescendant", line.id);
    else field.removeAttribute("aria-activedescendant");
    if (scroll && line) {
      // (the first line of a group brings its heading into view with it)
      const head = line.previousElementSibling;
      if (head?.classList.contains("palette-head")) head.scrollIntoView({ block: "nearest" });
      line.scrollIntoView({ block: "nearest" });
    }
    el.dataset.selected = shown[at]?.id ?? "";
  }
  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    const p = pickPalette(item);
    if ("fill" in p) {
      // (a line that needs one more thing typed after it: the field starts it, the person types the rest)
      field.value = p.fill;
      field.setSelectionRange(p.fill.length, p.fill.length);
      draw();
      return;
    }
    close();
    o.run(p.run);
  }

  function open() {
    if (!el.hidden) return void field.focus();
    field.value = "";
    at = 0;
    items = paletteItems({ mac: o.mac, recent, reopen: o.reopen(), panes: o.panes, find: o.find });
    draw();
    el.hidden = false;
    document.documentElement.dataset.watPalette = "open";
    field.focus();
    // (the questions asked lately come from the main process: the list grows by them when they're in)
    const n = ++asked;
    void o.recent().then(
      (list) => {
        if (n !== asked || el.hidden) return;
        recent = list;
        items = paletteItems({ mac: o.mac, recent, reopen: o.reopen(), panes: o.panes, find: o.find });
        draw(shown[at]?.id);
      },
      () => {},
    );
  }
  /** `refocus`: the keys go back to the terminal (not when they have already gone somewhere else) */
  function close(refocus = true) {
    if (el.hidden) return;
    el.hidden = true;
    delete document.documentElement.dataset.watPalette;
    if (refocus) o.closed();
  }

  field.addEventListener("input", () => {
    at = 0;
    draw();
  });
  field.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const n = shown.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (n) mark((at + (e.key === "ArrowDown" ? 1 : -1) + n) % n, true);
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      if (n) mark(Math.max(0, Math.min(n - 1, at + (e.key === "PageDown" ? 6 : -6))), true);
    } else if (e.key === "Enter") choose(shown[at]);
    else if (e.key === "Escape") close();
    // (Tab stays: the field is the one place in the box the keys go)
    else if (e.key !== "Tab") return;
    e.preventDefault();
    e.stopPropagation();
  });
  // A press in the box keeps the keys in the field; a press outside it closes it.
  box.addEventListener("mousedown", (e) => e.target !== field && e.preventDefault());
  el.addEventListener("mousedown", (e) => e.target === el && (e.preventDefault(), close()));
  // The keys went somewhere else on the page (another tab came forward): it closes and leaves them there.
  field.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !box.contains(to)) close(false);
  });

  return {
    open,
    close,
    toggle: () => (el.hidden ? open() : close()),
    isOpen: () => !el.hidden,
    /** For the checks: what it shows. */
    view: (): PaletteView => ({ open: !el.hidden, query: field.value, lines: shown.map((i) => i.name), groups: sections.flatMap((g) => (g.name ? [g.name] : [])), selected: el.hidden ? null : (shown[at]?.name ?? null) }),
  };
}
