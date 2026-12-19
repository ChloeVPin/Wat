/**
 * The palette of wat's terminal (Cmd+P on a Mac, Ctrl+Shift+P elsewhere): everything wat can do, one
 * line each, and the questions asked lately. A command here is a question wat already answers, word
 * for word what `wat <question>` typed in the terminal asks (the README's sections, the panel's own
 * screens); picking it asks the same, the same way, and types nothing into the shell. Settings is
 * not a question: it opens what the panel's own key opens. Nor are the window's own lines, which do
 * what its keys do (find in the pane in front, split it, reopen the tab closed last while there is one).
 *
 * With nothing typed the lines come in a few groups, each under a small heading (PALETTE_GROUPS).
 * Typed words find a line by its name, its `wat ...` words, or a few more words it goes by, in any
 * order and any case, in one list, best first. `wat if` and `wat how big is` need one more thing
 * typed after them.
 *
 * (No Node and no DOM here: the terminal's page, the main process and the demo page all use it.)
 */

/** What the window does for a line of its own: what its key would do. */
export type WindowAction = "reopen" | "split-right" | "split-down" | "find";
/** What a line does: ask the panel (the words after `wat`; null is `wat` on its own), open Settings, or what one of the window's keys does. */
export type PaletteRun = { ask: string | null } | { settings: true } | { window: WindowAction };

/** The groups the lines come in while nothing is typed, in this order, each under its heading. */
export const PALETTE_GROUPS = [
  { id: "tab", name: "This tab" },
  { id: "agents", name: "Agents and git" },
  { id: "machine", name: "This machine" },
  { id: "window", name: "Tabs and panes" },
  { id: "wat", name: "wat" },
  { id: "recent", name: "Asked before" },
] as const;
export type PaletteGroupId = (typeof PALETTE_GROUPS)[number]["id"];

export type PaletteItem = {
  id: string;
  /** the group it is listed in while nothing is typed */
  group: PaletteGroupId;
  /** what the line says */
  name: string;
  /** dimmed beside it: what typing it in the terminal would be (`wat what runs here`), or where else it is */
  note: string;
  run: PaletteRun;
  /** what has to be typed after it (`wat if <command>`), until it is */
  takes?: string;
  /** more words the line is found by */
  also: string;
  /** a question asked lately: its own line, under wat's commands */
  recent?: boolean;
};

type Command = { id: string; name: string; group: PaletteGroupId; ask: string | null; takes?: string; also: string };

/**
 * wat's commands, in the order the palette lists them, group by group (the window's own lines and
 * the questions asked lately come in between and after: paletteItems). Each question is one the
 * panel answers as typed (a few are drawn with no model: local.ts, RunThisScreen, guide.ts). No
 * apostrophes: typed into zsh or bash as shown, "what's" would leave a quote open.
 */
export const PALETTE_COMMANDS: readonly Command[] = [
  { id: "last", name: "The last command", group: "tab", ask: null, also: "fix failed error broke why" },
  { id: "runs", name: "What runs here", group: "tab", ask: "what runs here", also: "folder repo clone open hooks autoruns" },
  { id: "if", name: "What a command would do", group: "tab", ask: "if", takes: "command", also: "before run risky force" },
  { id: "runthis", name: "Run this project", group: "tab", ask: "run this", also: "start setup install steps" },
  { id: "agents", name: "My agents at work", group: "agents", ask: "show me my agents", also: "coding claude codex gemini cursor copilot keys" },
  { id: "changed", name: "What an agent changed", group: "agents", ask: "what changed", also: "claude codex changes files review put back" },
  { id: "git", name: "My git, drawn", group: "agents", ask: "show me my git", also: "draw graph history branch behind ahead" },
  { id: "branches", name: "Branches I can delete", group: "agents", ask: "which branches can I delete", also: "merged tidy git clean" },
  { id: "standup", name: "What I did yesterday", group: "agents", ask: "what did I do yesterday", also: "standup commits work" },
  { id: "undo", name: "Undo my last commit", group: "agents", ask: "undo my last commit", also: "git commit reset revert amend" },
  { id: "disk", name: "My disk", group: "machine", ask: "why is my disk full", also: "space storage node_modules junk" },
  { id: "ports", name: "Dev servers and ports", group: "machine", ask: "what is running", also: "port server listening kill stop" },
  { id: "trash", name: "My trash", group: "machine", ask: "what is in my trash", also: "bin deleted put back" },
  { id: "size", name: "How big a folder is", group: "machine", ask: "how big is", takes: "folder", also: "size space" },
  { id: "guide", name: "My field guide", group: "wat", ask: "open my field guide", also: "learned commands notes" },
  { id: "settings", name: "Settings", group: "wat", ask: null, also: "model key provider terminal theme font guard preferences" },
];

/** How many questions asked lately the palette keeps. */
export const MAX_RECENT = 6;

const norm = (q: string) => q.trim().replace(/\s+/g, " ");
const same = (a: string, b: string) => norm(a).toLowerCase() === norm(b).toLowerCase();

/** The questions asked lately, newest first, with `question` added (once, whatever its case). */
export function remember(list: readonly string[], question: string | null | undefined, max = MAX_RECENT): string[] {
  const q = typeof question === "string" ? norm(question) : "";
  // (nothing a line can't show: empty, or a control character)
  // eslint-disable-next-line no-control-regex
  if (!q || q.length > 500 || /[\u0000-\u001f\u007f]/.test(q)) return [...list];
  return [q, ...list.filter((x) => !same(x, q))].slice(0, max);
}

/**
 * Every line, for a Mac or not (the keys it names), group by group (PALETTE_GROUPS), the questions
 * asked lately last.
 * `find`: the window can find in its terminal (wat's terminal); the first of the window's own lines.
 * `panes`: the window can split (wat's terminal, and the demo's tab in front until it is split); its two lines come next.
 * `reopen`: the title of the tab closed last, when there is one; its line comes after those.
 */
export function paletteItems(o: { mac: boolean; recent?: readonly string[]; reopen?: string | null; panes?: boolean; find?: boolean }): PaletteItem[] {
  const items: PaletteItem[] = PALETTE_COMMANDS.map((c) =>
    c.id === "settings"
      ? { id: c.id, group: c.group, name: c.name, note: `${o.mac ? "⌘," : "Ctrl+,"} in the panel`, run: { settings: true }, also: c.also }
      : { id: c.id, group: c.group, name: c.name, note: c.ask === null ? "wat" : `wat ${c.ask}${c.takes ? ` <${c.takes}>` : ""}`, run: { ask: c.ask }, ...(c.takes ? { takes: c.takes } : {}), also: c.also },
  );
  const group = "window";
  if (o.find) items.push({ id: "find", group, name: "Find", note: o.mac ? "⌘F" : "Ctrl+Shift+F", run: { window: "find" }, also: "search grep text output scrollback" });
  if (o.panes) {
    items.push({ id: "split-right", group, name: "Split right", note: o.mac ? "⌘D" : "Ctrl+Shift+O", run: { window: "split-right" }, also: "pane side vertical new shell" });
    items.push({ id: "split-down", group, name: "Split down", note: o.mac ? "⌘⇧D" : "Ctrl+Shift+E", run: { window: "split-down" }, also: "pane below horizontal new shell" });
  }
  if (o.reopen) {
    const title = norm(o.reopen).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 40);
    items.push({ id: "reopen", group, name: "Reopen closed tab", note: o.mac ? `${title} · ⌘⇧T` : title, run: { window: "reopen" }, also: "undo close tab restore again back" });
  }
  // (a question that is one of the commands is that command's line already)
  const asks = PALETTE_COMMANDS.filter((c) => c.id !== "settings" && c.ask !== null && !c.takes).map((c) => c.ask!);
  const recent = (o.recent ?? []).map(norm).filter((q) => q && !asks.some((a) => same(a, q)));
  recent.slice(0, MAX_RECENT).forEach((q, i) => items.push({ id: `recent-${i}`, group: "recent", name: q, note: "asked before", run: { ask: q }, also: "", recent: true }));
  // group by group; within one, the order they were listed in (sort is stable)
  const rank = (g: PaletteGroupId) => PALETTE_GROUPS.findIndex((x) => x.id === g);
  return items.sort((a, b) => rank(a.group) - rank(b.group));
}

/** A run of lines under one heading; `name` is null for the one ranked list shown once something is typed. */
export type PaletteSection = { id: PaletteGroupId | "found"; name: string | null; items: PaletteItem[] };

/**
 * What the palette shows for what is typed: with nothing (or only `wat`), every line in its group
 * under the group's heading, the empty groups left out; otherwise one list of the lines found, best
 * first, with no headings. The keys move through the lines of all of them as one list.
 */
export function paletteSections(items: readonly PaletteItem[], query: string): PaletteSection[] {
  if (query.trim().replace(/^wat(?:\s+|$)/i, "")) return [{ id: "found", name: null, items: filterPalette(items, query) }];
  return PALETTE_GROUPS.map((g) => ({ id: g.id, name: g.name, items: items.filter((i) => i.group === g.id) })).filter((g) => g.items.length > 0);
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}_.~/-]+/u).filter(Boolean);
/** How well one typed word fits a piece of a line: the start of one of its words, or anywhere in it. */
function fit(token: string, text: string, start: number, inside: number): number {
  if (words(text).some((w) => w.startsWith(token))) return start;
  return text.toLowerCase().includes(token) ? inside : 0;
}

/**
 * The lines that have every typed word, best first: a word that starts a word of the name counts
 * most, then the `wat ...` words, then the words it goes by. A tie keeps the list's own order. Typed
 * after `wat if` or `wat how big is`, the rest is that line's question, first.
 */
export function filterPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const typed = query.trim().replace(/^wat(?:\s+|$)/i, "");
  if (!typed) return [...items];
  const tokens = typed.toLowerCase().split(/\s+/);
  const scored: { item: PaletteItem; score: number; at: number }[] = [];
  items.forEach((item, at) => {
    let score = 0;
    for (const t of tokens) {
      const s = Math.max(fit(t, item.name, 4, 3), item.recent ? 0 : fit(t, item.note, 2, 1.5), fit(t, item.also, 1, 0.5));
      if (!s) return;
      score += s;
    }
    scored.push({ item, score, at });
  });
  scored.sort((a, b) => b.score - a.score || a.at - b.at);
  const filled: PaletteItem[] = [];
  for (const item of items) {
    if (!item.takes || !("ask" in item.run) || !item.run.ask) continue;
    const head = item.run.ask;
    if (typed.length <= head.length + 1 || !typed.toLowerCase().startsWith(`${head.toLowerCase()} `)) continue;
    const ask = `${head} ${norm(typed.slice(head.length + 1))}`;
    filled.push({ id: `${item.id}-typed`, group: item.group, name: item.name, note: `wat ${ask}`, run: { ask }, also: item.also });
  }
  return [...filled, ...scored.map((s) => s.item)];
}

/**
 * Enter on a line: what it runs, or, for a line that needs one more thing typed (`wat if`), the
 * words to put in the field so the person types it there.
 */
export function pickPalette(item: PaletteItem): { run: PaletteRun } | { fill: string } {
  if (item.takes && "ask" in item.run && item.run.ask) return { fill: `${item.run.ask} ` };
  return { run: item.run };
}
