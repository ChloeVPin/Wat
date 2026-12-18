// Agents tap you (main/agent-taps.ts): what a program in a tab said about itself, on its tab. A
// small duck stands on a tab whose agent is waiting on you; a yellow dot marks one that is done and
// not yet looked at; a red one, one that stopped with an error. The tab's tooltip says what it said.
// Looking at the tab (it comes to the front, or the window gets the keys) tells main it was seen.
import "./term-status.css";

type Status = { state: "blocked" | "error" | "done" | "working"; says: { title: string; body: string } | null } | null;
type Bridge = { onStatus: (cb: (id: string, status: unknown) => void) => () => void; statusSeen: (id: string) => void };

const DUCK =
  '<svg viewBox="-34 -53 81 57" aria-hidden="true"><path class="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z"/><path class="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z"/><path class="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z"/><circle class="eye" cx="22" cy="-39" r="3.4"/></svg>';

const statusOf = (v: unknown): Status => {
  const o = (v && typeof v === "object" ? v : null) as Record<string, unknown> | null;
  if (!o || !["blocked", "error", "done", "working"].includes(o.state as string)) return null;
  const s = (o.says && typeof o.says === "object" ? o.says : null) as Record<string, unknown> | null;
  const says = s && typeof s.title === "string" ? { title: s.title, body: typeof s.body === "string" ? s.body : "" } : null;
  return { state: o.state as NonNullable<Status>["state"], says };
};

/** What each tab's program said, as its tooltip puts it. */
const words = new WeakMap<HTMLElement, string>();
/** The words a tab's tooltip and label add for what its program said ("" when nothing). */
export const statusWords = (button: HTMLElement): string => words.get(button) ?? "";

export function mountStatus(o: {
  /** the tab of a session: its button in the strip */
  tabOf: (id: string) => { button: HTMLElement } | null;
  /** the session of the tab in front */
  activeId: () => string | null;
  /** the strip is drawn again (tooltips, labels) */
  redraw: () => void;
}) {
  const api = (window as unknown as { watTerm: Bridge }).watTerm;
  api.onStatus((id, v) => {
    const t = o.tabOf(id);
    if (!t) return;
    const st = statusOf(v);
    const b = t.button;
    // (working is the running dot the tab already has)
    if (st && st.state !== "working") {
      b.dataset.agent = st.state;
      if (!b.querySelector(".tap")) {
        const tap = document.createElement("span");
        tap.className = "tap";
        tap.innerHTML = DUCK;
        b.querySelector(".dot")?.after(tap);
      }
      words.set(b, st.says ? [st.says.title, st.says.body].filter(Boolean).join(": ") : "");
    } else {
      delete b.dataset.agent;
      words.delete(b);
    }
    o.redraw();
  });
  window.addEventListener("focus", () => tabSeen(o.activeId()));
}

/** The tab in front was looked at (it came to the front with the window focused, or the window got the keys). */
export function tabSeen(id: string | null) {
  if (id && document.hasFocus()) (window as unknown as { watTerm: Bridge }).watTerm.statusSeen(id);
}
