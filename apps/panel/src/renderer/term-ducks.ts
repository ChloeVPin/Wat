// The duck in the gutter of wat's terminal: beside a failed command wat caught (its fix a click
// away), and beside a clone whose new folder runs things on its own or an agent that changed things.
// It squeaks when what it found deserves a look. (Moved out of terminal.ts as it was.)
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";

export type DuckState = "drawing" | "ready" | "idle" | "fixed";
/** A clone that ended well, read: what the duck beside it says, and whether it squeaked. */
export type CloneRead = { id: string; says: string; loud: boolean; n: number };
/** A mark and the news of its command, matched. */
export type Heard = { id: string; exit: number; caught: boolean; line?: string };
/**
 * A failed command's mark in the gutter: the stroke of red pen beside its prompt and, when wat
 * caught it, the duck. The shell's own mark (in the output) says where; the main process says,
 * a moment before or after, whether it was caught and which command of the log it is.
 */
export type Failure = {
  code: number; spots: Spot[]; entry?: string; caught?: boolean; state: DuckState;
  /** its output, from its prompt to where it ended, and the line of it that says what went wrong (a link) */
  from?: IMarker; to?: IMarker; line?: string;
};
/** One place a failure is marked: beside its prompt, and, when that has scrolled away by the time it ends, where its output ended. */
export type Spot = { deco: IDecoration; el?: HTMLElement; duck?: HTMLButtonElement; tail: boolean };
/** What of a pane its ducks read and keep. */
export type DuckPane = {
  term: Terminal;
  ducks: Map<string, Failure>;
  lastCaught: string | null;
  okMarks: { k: number; marker: IMarker }[];
  okIds: { k: number; id: string }[];
  clones: Map<string, { read: CloneRead; deco: IDecoration; duck?: HTMLButtonElement }>;
  lastClone: string | null;
  lastDuck: "caught" | "clone" | null;
};

export function makeDucks(o: { api: { openCaught: (id: string) => void; openClone: (id: string) => void }; keys: { fix: string }; front: (t: DuckPane) => boolean }) {
  const { api, keys } = o;
  const root = document.documentElement;
  const DUCK =
    '<svg viewBox="-34 -53 81 57" aria-hidden="true"><path class="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z"/><path class="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z"/><path class="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z"/><circle class="eye" cx="22" cy="-39" r="3.4"/></svg>';
  const duckSays = (f: Failure) =>
    f.state === "fixed" ? `That fix worked. Click, or ${keys.fix}, to see it` : f.state === "ready" ? `wat has the fix drawn. Click, or ${keys.fix}` : f.state === "drawing" ? `wat is drawing the fix. Click, or ${keys.fix}` : `wat caught this (exit ${f.code}). Click, or ${keys.fix}`;
  /** Put the duck on a caught failure's mark, once the mark is on the page. */
  function dress(f: Failure) {
    if (!f.entry || !f.caught) return;
    for (const spot of f.spots) {
      if (!spot.el) continue;
      if (!spot.duck) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "wat-duck";
        b.tabIndex = -1;
        b.innerHTML = DUCK;
        // (a press on the duck is not a press in the terminal: the keys stay where they are until it opens)
        b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
        b.addEventListener("click", (e) => (e.stopPropagation(), f.entry && api.openCaught(f.entry)));
        spot.duck = b;
      }
      if (spot.duck.parentElement !== spot.el) spot.el.append(spot.duck);
      spot.el.classList.add("wat-caught");
      spot.el.dataset.watEntry = f.entry;
      spot.duck.dataset.state = f.state;
      spot.duck.title = duckSays(f);
      spot.duck.setAttribute("aria-label", duckSays(f));
    }
  }
  function claim(t: DuckPane, f: Failure, h: Heard) {
    if (!h.caught && !h.line) return;
    f.entry = h.id;
    f.line = h.line;
    f.caught = h.caught;
    if (!h.caught) return;
    const told = early.get(h.id);
    if (told) (f.state = told), early.delete(h.id);
    t.ducks.set(h.id, f);
    t.lastCaught = h.id;
    t.lastDuck = "caught";
    if (t.ducks.size > 60) t.ducks.delete(t.ducks.keys().next().value!);
    dress(f);
    if (o.front(t)) root.dataset.watCaught = h.id;
  }
  /** how far wat is with a screen, heard before the duck it belongs to was there */
  const early = new Map<string, DuckState>();

  // ── the duck beside a clone whose new folder runs things on its own, or an agent that changed things ──
  /**
   * A clone ended well and wat read the new folder (index.ts): the duck stands beside the clone's
   * prompt, wide-eyed and squeaking when something there starts as soon as the folder is opened or
   * an agent starts in it, calm otherwise. Clicking it, or the fix key, opens what it found.
   * The same duck stands beside a coding agent that stopped, when something it changed deserves a
   * look (wide-eyed for a new script that runs on its own or a key in a file).
   */
  function standByClone(t: DuckPane, read: CloneRead) {
    if (t.clones.has(read.id)) return;
    // (the shell's mark and the log's news of the same command, paired by how many ended well before it)
    const k = t.okIds.find((o) => o.id === read.id)?.k;
    const marker = t.okMarks.find((o) => o.k === k)?.marker;
    if (!marker || marker.isDisposed) return;
    const deco = t.term.registerDecoration({ marker, x: 0, width: 1 });
    if (!deco) return;
    const says = `${read.says} Click, or ${keys.fix}, to see ${read.n === 1 ? "it" : "them"}.`;
    const c: { read: CloneRead; deco: IDecoration; duck?: HTMLButtonElement } = { read, deco };
    t.clones.set(read.id, c);
    if (t.clones.size > 20) {
      const [old] = t.clones.keys();
      t.clones.get(old!)?.deco.dispose();
      t.clones.delete(old!);
    }
    t.lastClone = read.id;
    t.lastDuck = "clone";
    deco.onRender((el) => {
      el.classList.add("wat-cloned");
      el.dataset.watEntry = read.id;
      if (!c.duck) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "wat-duck";
        b.tabIndex = -1;
        b.innerHTML = DUCK;
        b.dataset.state = read.loud ? "alert" : "calm";
        b.title = says;
        b.setAttribute("aria-label", says);
        b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
        b.addEventListener("click", (e) => (e.stopPropagation(), api.openClone(read.id)));
        c.duck = b;
      }
      if (c.duck.parentElement !== el) el.append(c.duck);
    });
    deco.onDispose(() => {
      if (t.clones.get(read.id) === c) t.clones.delete(read.id);
      if (t.lastClone === read.id) t.lastClone = null;
    });
    if (read.loud) squeak();
    if (o.front(t)) root.dataset.watCloned = read.id;
  }

  /** A rubber duck's squeak, made here (no sound file): two short chirps that rise and fall. */
  let squeaks = 0;
  let audio: AudioContext | null = null;
  function squeak() {
    squeaks++;
    try {
      audio ??= new AudioContext();
      void audio.resume();
      const now = audio.currentTime + 0.02;
      for (const [at, low, high] of [[0, 820, 1480], [0.17, 900, 1620]] as const) {
        const o = audio.createOscillator();
        const tone = audio.createBiquadFilter();
        const g = audio.createGain();
        o.type = "square";
        tone.type = "lowpass";
        tone.frequency.value = 3200;
        o.frequency.setValueAtTime(low, now + at);
        o.frequency.exponentialRampToValueAtTime(high, now + at + 0.06);
        o.frequency.exponentialRampToValueAtTime(low * 0.92, now + at + 0.13);
        g.gain.setValueAtTime(0.0001, now + at);
        g.gain.exponentialRampToValueAtTime(0.07, now + at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.14);
        o.connect(tone).connect(g).connect(audio.destination);
        o.start(now + at);
        o.stop(now + at + 0.15);
      }
    } catch {
      // no sound on this machine: the duck still stands there
    }
  }
  return { dress, claim, early, standByClone, squeaks: () => squeaks };
}
