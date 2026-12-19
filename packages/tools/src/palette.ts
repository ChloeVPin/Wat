/**
 * The palette of wat's terminal (Cmd+P on a Mac, Ctrl+Shift+P elsewhere): everything wat can do, one
 * line each, and the questions asked lately. A command here is a question wat already answers, word
 * for word what `wat <question>` typed in the terminal asks (the README's sections, the panel's own
 * screens); picking it asks the same, the same way, and types nothing into the shell. Settings is
 * not a question: it opens what the panel's own key opens. Nor are the window's own lines, which do
 * what its keys do (find in the pane in front, split it, reopen the tab closed last while there is one).
 *
 * Typed words find a line by its name, its `wat ...` words, or a few more words it goes by, in any
 * order and any case. `wat if` and `wat how big is` need one more thing typed after them.
 *
 * (No Node and no DOM here: the terminal's page, the main process and the demo page all use it.)
 */

/** What the window does for a line of its own: what its key would do. */
export type WindowAction = "reopen" | "split-right" | "split-down" | "find";
/** What a line does: ask the panel (the words after `wat`; null is `wat` on its own), open Settings, or what one of the window's keys does. */
export type PaletteRun = { ask: string | null } | { settings: true } | { window: WindowAction };

export type PaletteItem = {
  id: string;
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

type Command = { id: string; name: string; ask: string | null; takes?: string; also: string };

/**
 * wat's commands, in the order the palette lists them. Each question is one the panel answers as
 * typed (a few are drawn with no model: local.ts, RunThisScreen, guide.ts). No apostrophes: typed
 * into zsh or bash as shown, "what's" would leave a quote open.
 */
export const PALETTE_COMMANDS: readonly Command[] = [
  { id: "last", name: "The last command", ask: null, also: "fix failed error broke why" },
  { id: "runs", name: "What runs here", ask: "what runs here", also: "folder repo clone open hooks autoruns" },
  { id: "agents", name: "My agents at work", ask: "show me my agents", also: "coding claude codex gemini cursor copilot keys" },
  { id: "changed", name: "What an agent changed", ask: "what changed", also: "claude codex changes files review put back" },
  { id: "git", name: "My git, drawn", ask: "show me my git", also: "draw graph history branch behind ahead" },
  { id: "if", name: "What a command would do", ask: "if", takes: "command", also: "before run risky force" },
  { id: "runthis", name: "Run this project", ask: "run this", also: "start setup install steps" },
  { id: "disk", name: "My disk", ask: "why is my disk full", also: "space storage node_modules junk" },
  { id: "ports", name: "Dev servers and ports", ask: "what is running", also: "port server listening kill stop" },
  { id: "branches", name: "Branches I can delete", ask: "which branches can I delete", also: "merged tidy git clean" },
  { id: "standup", name: "What I did yesterday", ask: "what did I do yesterday", also: "standup commits work" },
  { id: "trash", name: "My trash", ask: "what is in my trash", also: "bin deleted put back" },
  { id: "undo", name: "Undo my last commit", ask: "undo my last commit", also: "git commit reset revert amend" },
  { id: "size", name: "How big a folder is", ask: "how big is", takes: "folder", also: "size space" },
  { id: "guide", name: "My field guide", ask: "open my field guide", also: "learned commands notes" },
  { id: "settings", name: "Settings", ask: null, also: "model key provider terminal theme font guard preferences" },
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
 * Every line, for a Mac or not (the keys it names), with the questions asked lately after wat's own.
 * `panes`: the window can split (wat's terminal, and the demo's tab in front until it is split), its two lines come before Settings.
 * `find`: the window can find in its terminal (wat's terminal); its line comes just before those two.
 * `reopen`: the title of the tab closed last, when there is one; its line comes before Settings too.
 */
export function paletteItems(o: { mac: boolean; recent?: readonly string[]; reopen?: string | null; panes?: boolean; find?: boolean }): PaletteItem[] {
  const items: PaletteItem[] = PALETTE_COMMANDS.map((c) =>
    c.id === "settings"
      ? { id: c.id, name: c.name, note: `${o.mac ? "⌘," : "Ctrl+,"} in the panel`, run: { settings: true }, also: c.also }
      : { id: c.id, name: c.name, note: c.ask === null ? "wat" : `wat ${c.ask}${c.takes ? ` <${c.takes}>` : ""}`, run: { ask: c.ask }, ...(c.takes ? { takes: c.takes } : {}), also: c.also },
  );
  const own: PaletteItem[] = [];
  if (o.find) own.push({ id: "find", name: "Find", note: o.mac ? "⌘F" : "Ctrl+Shift+F", run: { window: "find" }, also: "search grep text output scrollback" });
  if (o.panes) {
    own.push({ id: "split-right", name: "Split right", note: o.mac ? "⌘D" : "Ctrl+Shift+O", run: { window: "split-right" }, also: "pane side vertical new shell" });
    own.push({ id: "split-down", name: "Split down", note: o.mac ? "⌘⇧D" : "Ctrl+Shift+E", run: { window: "split-down" }, also: "pane below horizontal new shell" });
  }
  if (o.reopen) {
    const title = norm(o.reopen).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 40);
    own.push({ id: "reopen", name: "Reopen closed tab", note: o.mac ? `${title} · ⌘⇧T` : title, run: { window: "reopen" }, also: "undo close tab restore again back" });
  }
  items.splice(items.length - 1, 0, ...own);
  // (a question that is one of the commands is that command's line already)
  const asks = PALETTE_COMMANDS.filter((c) => c.id !== "settings" && c.ask !== null && !c.takes).map((c) => c.ask!);
  const recent = (o.recent ?? []).map(norm).filter((q) => q && !asks.some((a) => same(a, q)));
  recent.slice(0, MAX_RECENT).forEach((q, i) => items.push({ id: `recent-${i}`, name: q, note: "asked before", run: { ask: q }, also: "", recent: true }));
  return items;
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
    filled.push({ id: `${item.id}-typed`, name: item.name, note: `wat ${ask}`, run: { ask }, also: item.also });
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
