/**
 * The tabs of wat's terminal window, as they are remembered between launches: for each tab the
 * folder its shell was in (the shell says so itself, OSC 7) and the title on its tab. Nothing
 * else: no command, no output, no environment. Read back, every field is checked again, and a
 * folder that is gone is left out.
 */

/** (no Node here: the terminal's page uses this file too) */
const isAbsolute = (p: string) => p.startsWith("/");
const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

export type SavedTab = { cwd: string; title: string };
export type SavedWindow = { tabs: SavedTab[]; active: number };

/** More tabs than this are not opened (each is a shell and a drawing surface). */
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

/** The file's text for these windows. Only `cwd` and `title` of each tab are written, whatever else it carries. */
export function serializeTabs(windows: { tabs: { cwd: string; title?: string }[]; active?: number }[]): string {
  const out = windows
    .map((w) => {
      const tabs = w.tabs
        .filter((t) => typeof t.cwd === "string" && isAbsolute(t.cwd) && !t.cwd.includes("\0") && t.cwd.length <= MAX_PATH)
        .slice(0, MAX_TABS)
        .map((t) => ({ cwd: t.cwd, title: clean(typeof t.title === "string" ? t.title : "", MAX_TITLE) }));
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
    const tabs: SavedTab[] = [];
    saved.forEach((t, i) => {
      if (tabs.length >= MAX_TABS || !t || typeof t !== "object") return;
      const { cwd, title } = t as { cwd?: unknown; title?: unknown };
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
      tabs.push({ cwd, title: typeof title === "string" ? clean(title, MAX_TITLE) : "" });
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
