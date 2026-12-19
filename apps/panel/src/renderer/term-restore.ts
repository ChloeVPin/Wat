// What each pane of wat's terminal showed, brought back (main/terminal/screens.ts keeps it, its
// keys hidden). A pane's screen is serialized with its colours (xterm's serialize addon) when the
// page closes (the app quits, or its window closes) and at most once a minute while the pane
// changes. At the next launch a tab that reopens shows it first, then one dim line saying when it
// was kept, then its new shell. A closed tab opened again (⌘⇧T) shows what it showed the same way.
//
// What is brought back is not live output. Nothing in it came from the pane's shell, so none of the
// shell's marks are in it (OSC 133: prompts, failed commands and their ducks, where each command's
// output starts), and its links (term-links.ts, and web links) open nothing. The dim line is the
// pane's `floor`: only what is below it is the new shell's.
import type { IMarker, Terminal } from "@xterm/xterm";
import { SerializeAddon } from "@xterm/addon-serialize";

export type Screen = { text: string; cols: number; rows: number; at: number };
type Saved = Screen & { id: string };
type Bridge = { screen: (id: string) => Promise<unknown>; keepScreens: (list: Saved[]) => void; keepScreensNow: (list: Saved[]) => void };
/** What of a pane this reads, and `floor`, which it sets. */
export type RestorePane = { term: Terminal; session: { id: string } | null; running: string | null; prompt?: IMarker; floor?: IMarker };
/** What a pane opens with: a remembered tab's screen (by its old shell's id, read from main), or a closed tab's (kept in this page). */
export type Bring = { screen?: string; shown?: { screen: Screen; note: string } };

/** At most this many lines of a pane, and this many bytes (main checks again). */
const LINES = 1000;
const BYTES = 200 * 1024;
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** "Dec 19, 10:02", as Settings says when it last asked for a new version. */
const when = (at: number) => {
  const d = new Date(at);
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
};
const whole = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const asScreen = (v: unknown): Screen | null => {
  const s = (v && typeof v === "object" ? v : {}) as Partial<Screen>;
  return typeof s.text === "string" && s.text && whole(s.cols, 2, 1000) && whole(s.rows, 1, 500) && typeof s.at === "number" ? (s as Screen) : null;
};

export function makeRestore<P extends RestorePane>(o: { api: Bridge; panes: () => P[] }) {
  const serializers = new WeakMap<Terminal, SerializeAddon>();
  /** when the screen brought back into a pane was kept */
  const keptAt = new WeakMap<Terminal, number>();
  /** panes whose screen changed since they were last kept */
  const changed = new Set<P>();

  /** A new pane: its screen can be serialized, and a change to it is noted. */
  function watch(t: P) {
    const s = new SerializeAddon();
    t.term.loadAddon(s);
    serializers.set(t.term, s);
    t.term.onWriteParsed(() => changed.add(t));
  }

  /**
   * What a pane shows, serialized: its last lines, within the caps, from its normal screen (a
   * full-screen program's screen is never kept; the one under it is). At its prompt the prompt's
   * line is left out (what was typed there never ran), and when nothing came after what was brought
   * back, the dim line is too (the next launch draws its own). null: nothing is on it.
   */
  function snapshot(t: P): Screen | null {
    const s = serializers.get(t.term);
    if (!s) return null;
    const b = t.term.buffer.normal;
    let end = b.length - 1;
    if (t.running === null && t.prompt && !t.prompt.isDisposed && t.term.buffer.active.type === "normal") end = t.prompt.line - 1;
    let at = Date.now();
    if (t.floor && !t.floor.isDisposed && end <= t.floor.line) (end = t.floor.line - 1), (at = keptAt.get(t.term) ?? at);
    while (end >= 0 && !b.getLine(end)?.translateToString(true).trim()) end--;
    if (end < 0) return null;
    let start = Math.max(0, end - LINES + 1);
    for (;;) {
      // (from the start of a line, not partway down one that wrapped)
      while (start < end && b.getLine(start)?.isWrapped) start++;
      const text = s.serialize({ range: { start, end }, excludeAltBuffer: true, excludeModes: true });
      if (bytes(text) <= BYTES) return { text, cols: t.term.cols, rows: t.term.rows, at };
      if (start >= end) return null;
      start += Math.ceil((end - start) / 4);
    }
  }

  /** A screen in a pane, before its new shell starts: as it was, at the size it was (so it lays out as it did), then the dim line. */
  function show(t: P, s: Screen, word: string, note = ""): Promise<void> {
    const { term } = t;
    term.resize(s.cols, s.rows);
    return new Promise((done) =>
      term.write(`${s.text}\x1b[0m\r\n${note}\x1b[2m── ${word} · ${when(s.at)} ──\x1b[22m\r\n`, () => {
        t.floor = term.registerMarker(-1);
        keptAt.set(term, s.at);
        done();
      }),
    );
  }

  /** Before a pane's shell starts: the screen it brings back, if it has one. */
  async function bring(t: P, b: Bring): Promise<void> {
    if (b.shown) return show(t, b.shown.screen, "closed", b.shown.note);
    const s = b.screen ? asScreen(await o.api.screen(b.screen).catch(() => null)) : null;
    if (s) await show(t, s, "restored");
  }

  /** Whether a line of a pane's buffer is its new shell's: below the dim line, or there is none. */
  const live = (t: RestorePane, line: number) => !t.floor || t.floor.isDisposed || line > t.floor.line;

  /** The panes' screens to keep (all of them, or those that changed); an empty one deletes what was kept for it. */
  const screens = (all: boolean): Saved[] =>
    o.panes()
      .filter((t) => t.session && (all || changed.has(t)))
      .map((t) => ({ id: t.session!.id, ...(snapshot(t) ?? { text: "", cols: t.term.cols, rows: t.term.rows, at: Date.now() }) }));
  window.setInterval(() => {
    const list = screens(false);
    changed.clear();
    if (list.length) o.api.keepScreens(list);
  }, 60_000);
  // (the page is closing: the app quits, or its window closes)
  window.addEventListener("beforeunload", () => o.api.keepScreensNow(screens(true)));

  return { watch, snapshot, bring, live };
}
