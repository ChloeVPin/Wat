/**
 * The tabs of wat's terminal window, as they are remembered between launches: for each tab the
 * folder its shell was in (the shell says so itself, OSC 7) and the title on its tab, and for a tab
 * split into panes (panes.ts) how it was split and each pane's folder. With each, its shell's id:
 * the name of the screen kept for it (screens.ts). Nothing else: no command, no output, no
 * environment. Read back, every field is checked again, and a folder that is gone is left out (a
 * pane whose folder is gone gives its half to the pane beside it).
 */
import { mapTree, panesIn, parseTree, type PaneTree } from "./panes";

/** (no Node here: the terminal's page uses this file too) */
const isAbsolute = (p: string) => p.startsWith("/");
const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** `screen`: the id of the shell that was there, which names the screen kept for it (screens.ts) */
export type SavedPane = { cwd: string; screen?: string };
/** `cwd` and `screen`: the folder and the shell of the pane that was in front (what a version without panes opens) */
export type SavedTab = { cwd: string; title: string; screen?: string; panes?: PaneTree<SavedPane> };
export type SavedWindow = { tabs: SavedTab[]; active: number };

/** More shells than this are not opened, in tabs and panes together (each is a shell and a drawing surface). */
export const MAX_TABS = 12;
const MAX_TITLE = 80;
const MAX_PATH = 4096;

const clean = (s: string, max: number) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max);

/** What a tab says when its shell hasn't named itself: the folder's name, `~` at home. */
export function tabTitle(cwd: string, home: string): string {
  if (!cwd) return "shell";
  const dir = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd;
  if (home && dir === home.replace(/\/+$/, "")) return "~";
  return basename(dir) || "/";
}

const okPath = (p: unknown): p is string => typeof p === "string" && isAbsolute(p) && !p.includes("\0") && p.length <= MAX_PATH;
/** A shell's id as session.ts makes them (hex), the only names a kept screen can have. */
export const isShellId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{6,32}$/.test(id);
const screenOf = (id: unknown) => (isShellId(id) ? { screen: id } : {});
/** A pane's folder, if it is one (and, read back, still there), and its shell's id. */
const paneOf = (isDir?: (p: string) => boolean) => (x: unknown): SavedPane | null => {
  const o = (x && typeof x === "object" ? x : {}) as { cwd?: unknown; screen?: unknown };
  const cwd = o.cwd;
  if (!okPath(cwd)) return null;
  try {
    return !isDir || isDir(cwd) ? { cwd, ...screenOf(o.screen) } : null;
  } catch {
    return null;
  }
};
/** A tab's panes, checked, within `room` shells: only a real split is kept. */
const splitOf = (panes: unknown, room: number, isDir?: (p: string) => boolean) => {
  const t = panes === undefined ? null : parseTree(panes, paneOf(isDir), room);
  return t && "split" in t ? t : null;
};

/** The file's text for these windows. Only each tab's `cwd`, `title`, `screen` and panes (each pane's `cwd` and `screen`) are written, whatever else it carries. */
export function serializeTabs(windows: { tabs: { cwd: string; title?: string; screen?: string; panes?: PaneTree<SavedPane> }[]; active?: number }[]): string {
  const out = windows
    .map((w) => {
      let room = MAX_TABS;
      const tabs: SavedTab[] = [];
      for (const t of w.tabs.filter((t) => okPath(t.cwd))) {
        if (room <= 0) break;
        const panes = splitOf(t.panes, room);
        room -= panes ? panesIn(panes).length : 1;
        tabs.push({ cwd: t.cwd, title: clean(typeof t.title === "string" ? t.title : "", MAX_TITLE), ...screenOf(t.screen), ...(panes ? { panes: mapTree(panes, (p) => ({ cwd: p.cwd, ...screenOf(p.screen) })) } : {}) });
      }
      const active = Number.isInteger(w.active) ? Math.min(Math.max(0, w.active!), Math.max(0, tabs.length - 1)) : 0;
      return { tabs, active };
    })
    .filter((w) => w.tabs.length > 0);
  return JSON.stringify({ v: 1, windows: out });
}

/**
 * The windows a saved file describes, with only tabs whose folder is still there (`isDir`).
 * Anything that isn't the shape wat writes is dropped: a broken file restores nothing.
 */
export function parseTabs(text: string, isDir: (p: string) => boolean): SavedWindow[] {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return [];
  }
  if (!o || typeof o !== "object" || (o as { v?: unknown }).v !== 1) return [];
  const windows = (o as { windows?: unknown }).windows;
  if (!Array.isArray(windows)) return [];
  const out: SavedWindow[] = [];
  for (const w of windows.slice(0, 4)) {
    if (!w || typeof w !== "object" || !Array.isArray((w as { tabs?: unknown }).tabs)) continue;
    const saved = ((w as { tabs: unknown[] }).tabs).slice(0, MAX_TABS * 2);
    const wanted = (w as { active?: unknown }).active;
    let active = 0;
    let room = MAX_TABS;
    const tabs: SavedTab[] = [];
    saved.forEach((t, i) => {
      if (room <= 0 || !t || typeof t !== "object") return;
      const { cwd, title, screen, panes } = t as { cwd?: unknown; title?: unknown; screen?: unknown; panes?: unknown };
      if (typeof cwd !== "string" || !isAbsolute(cwd) || cwd.includes("\0") || cwd.length > MAX_PATH) return;
      let there = false;
      try {
        there = isDir(cwd);
      } catch {
        there = false;
      }
      if (!there) return;
      // the tab that was in front stays in front; if its folder is gone, the one before it
      if (typeof wanted === "number" && i <= wanted) active = tabs.length;
      const split = splitOf(panes, room, isDir);
      room -= split ? panesIn(split).length : 1;
      tabs.push({ cwd, title: typeof title === "string" ? clean(title, MAX_TITLE) : "", ...screenOf(screen), ...(split ? { panes: split } : {}) });
    });
    if (tabs.length) out.push({ tabs, active: Math.min(active, tabs.length - 1) });
  }
  return out;
}

/** Tabs after one was dragged from `from` to `to`. */
export function moveTab<T>(tabs: readonly T[], from: number, to: number): T[] {
  const out = [...tabs];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const [t] = out.splice(from, 1);
  out.splice(to, 0, t!);
  return out;
}

/** The tab a number key or a cycle lands on. `9` is the last tab, as in a browser. */
export function tabForKey(count: number, digit: number): number | null {
  if (count <= 0 || digit < 1 || digit > 9) return null;
  if (digit === 9) return count - 1;
  return digit <= count ? digit - 1 : null;
}
export const cycleTab = (count: number, at: number, by: 1 | -1): number => (count <= 0 ? 0 : (at + by + count) % count);

/** A tab as the page lists it: its shell in front, and, when it is split, its panes as shells' ids. */
export type StripTab = { id: string; title: string | null; panes: PaneTree<string> | null };

/** The page's list of its tabs, checked: only open shells, each in one place, at most MAX_TABS in all. */
export function readStrip(list: unknown, isOpen: (id: string) => boolean): StripTab[] {
  const seen = new Set<string>();
  const take = (x: unknown) => (typeof x === "string" && isOpen(x) && !seen.has(x) ? (seen.add(x), x) : null);
  const out: StripTab[] = [];
  for (const t of Array.isArray(list) ? list.slice(0, MAX_TABS) : []) {
    const o = (t && typeof t === "object" ? t : {}) as { id?: unknown; title?: unknown; panes?: unknown };
    const title = typeof o.title === "string" ? o.title.slice(0, MAX_TITLE) : null;
    if (o.panes === undefined) {
      const id = take(o.id);
      if (id) out.push({ id, title, panes: null });
      continue;
    }
    const tree = parseTree(o.panes, take, MAX_TABS);
    if (!tree) continue;
    const ids = panesIn(tree);
    out.push({ id: typeof o.id === "string" && ids.includes(o.id) ? o.id : ids[0]!, title, panes: "split" in tree ? tree : null });
  }
  return out;
}

/**
 * What is written down for these tabs (then serializeTabs): each one's folder (its shell in front's),
 * its title and its panes' folders, each with its shell's id; shells the page hasn't listed yet go
 * last as tabs of their own. `active` is the tab holding the shell in front.
 */
export function savedStrip(strip: readonly StripTab[], open: readonly string[], cwdOf: (id: string) => string, titleOf: (id: string) => string, shown: string | null) {
  const listed = new Set(strip.flatMap((t) => (t.panes ? panesIn(t.panes) : [t.id])));
  const all = [...strip.filter((t) => open.includes(t.id)), ...open.filter((id) => !listed.has(id)).map((id): StripTab => ({ id, title: null, panes: null }))];
  const tabs = all.map((t) => ({ cwd: cwdOf(t.id), title: titleOf(t.id), screen: t.id, ...(t.panes ? { panes: mapTree(t.panes, (id) => ({ cwd: cwdOf(id), screen: id })) } : {}) }));
  const active = Math.max(0, all.findIndex((t) => t.id === shown || (!!t.panes && !!shown && panesIn(t.panes).includes(shown))));
  return { tabs, active };
}
