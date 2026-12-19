// The services strip along the bottom of the terminal page: one chip per long-running thing a tab
// started (a dev server, a watcher, containers), kept by the main process (src/main/terminal/
// services.ts). A chip's buttons name the chip and what to do; this page never names a command.
// A click on a server's name opens its peek (term-peek.ts). One that keeps restarting says so in
// a few words, in the red pen, and holds still while it does: its port and buttons stay put.
import { chipText } from "@wat/tools/services";
import { stroke, svg } from "./term-ink";

export type Chip = {
  id: string; tab: string; kind: "server" | "watcher" | "containers"; name: string; port: number | null;
  status: "starting" | "up" | "crashed" | "stopped"; exitCode: number | null; startedAt: number; endedAt: number | null;
  pid: number | null; container?: string; command: string;
  /** it keeps restarting: how many times lately, and the words for that */
  loop?: { count: number; text: string } | null;
};
export type ChipAction = "open" | "stop" | "restart" | "dismiss" | "fix";
type Row = { el: HTMLDivElement; chip: Chip; name: HTMLSpanElement; port: HTMLSpanElement; state: HTMLSpanElement; acts: HTMLSpanElement; sure: number };

const DUCK =
  '<svg viewBox="-34 -53 81 57" aria-hidden="true"><path class="body" d="M-31 -25C-25 -21 -15 -18 -5 -19C0 -19.5 2 -21 2 -25C-1 -37 5 -50 17 -50C28 -50 33 -42 32 -34C31.5 -29 29 -26 26 -24C33 -19 33 -6 24 -2C16 1.5 -12 1.5 -20 -1.5C-28 -5 -33 -14 -31 -25Z"/><path class="beak" d="M30.5 -38.5C35 -41.5 42 -40.5 44.5 -36C42.5 -31.5 36 -30.5 30.5 -31.5Z"/><path class="wing" d="M8 -13C3 -18.5 -9 -18.5 -17 -12C-9 -5.5 2 -6 8 -13Z"/><circle class="eye" cx="22" cy="-39" r="3.4"/></svg>';
const seedOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
const chipInk = (seed: number) =>
  svg("chip-ink", "0 0 100 26", [{ d: stroke([[3, 2.4], [50, 2], [97, 2.5], [98.7, 5.5], [98.8, 20.5], [97.2, 23.6], [50, 24], [2.8, 23.5], [1.3, 20.5], [1.2, 5.5], [3, 2.4]], seed, 0.45) }]);

export function mountServices(o: {
  el: HTMLElement;
  /** the strip came or went: the terminal above it is that much shorter or taller */
  resized: (height: number) => void;
  act: (id: string, action: ChipAction) => void;
  /** the chip itself was clicked: its tab comes forward */
  front: (tab: string) => void;
  /** whether this tab is at a prompt (Restart types there) */
  atPrompt: (tab: string) => boolean;
  /** a server's peek: opened by a click on its name, told of the chips as they change */
  peek?: { open: (chip: Chip, at: HTMLElement) => void; chips: (list: Chip[]) => void };
  now?: () => number;
}) {
  const now = o.now ?? Date.now;
  const rows = new Map<string, Row>();
  let tick: number | undefined;
  let shown = false;

  const button = (label: string, cls: string, title: string, go: (b: HTMLButtonElement) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    b.title = title;
    b.tabIndex = -1;
    // (a press here is not a press in the terminal: the keys stay where they are)
    b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
    b.addEventListener("click", (e) => (e.stopPropagation(), go(b)));
    return b;
  };

  function acts(r: Row) {
    const c = r.chip;
    const ended = c.status === "crashed" || c.status === "stopped";
    const list: HTMLElement[] = [];
    if (!ended && c.port !== null) list.push(button("Open", "act open", `Open http://localhost:${c.port} in your browser`, () => o.act(c.id, "open")));
    if (ended && !c.container) {
      const b = button("Restart", "act restart", `Types this back into its tab: ${c.command}`, () => o.atPrompt(c.tab) ? o.act(c.id, "restart") : flash(b, "tab is busy"));
      list.push(b);
    }
    if (!ended) {
      if (c.container) {
        // a container is stopped by a command typed in its tab: this asks first, naming it
        const b = button("Stop", "act stop", `Stop the container ${c.container} (types docker stop ${c.container} in its tab)`, () => {
          if (r.sure && now() - r.sure < 4000) return (r.sure = 0), o.act(c.id, "stop");
          r.sure = now();
          b.textContent = `Stop ${c.container}?`;
          b.classList.add("sure");
          window.setTimeout(() => ((r.sure = 0), (b.textContent = "Stop"), b.classList.remove("sure")), 4000);
        });
        list.push(b);
      } else list.push(button("Stop", "act stop", c.pid !== null ? `Stop pid ${c.pid}: wat's panel asks first` : "Stop: wat's panel asks first", () => o.act(c.id, "stop")));
    }
    if (ended) list.push(button("×", "act x", "Dismiss", () => o.act(c.id, "dismiss")));
    r.acts.replaceChildren(...list);
  }
  function flash(b: HTMLButtonElement, says: string) {
    const was = b.textContent;
    b.textContent = says;
    window.setTimeout(() => (b.textContent = was), 1400);
  }

  function write(r: Row) {
    const c = r.chip;
    const t = chipText({ ...c, cwd: "", ports: [], command: c.command }, now());
    if (r.name.textContent !== t.name) r.name.textContent = t.name;
    if (r.port.textContent !== t.port) r.port.textContent = t.port;
    const state = c.loop?.text ?? t.state;
    if (r.state.textContent !== state) r.state.textContent = state;
    r.el.dataset.status = c.status;
    if (c.loop) r.el.dataset.loop = "";
    else delete r.el.dataset.loop;
    r.el.dataset.kind = c.kind;
    r.el.dataset.port = c.port === null ? "" : String(c.port);
    const what = c.kind === "containers" ? "container" : c.kind === "watcher" ? "watcher" : "server";
    r.el.title = `${c.command}\n${what}${c.pid !== null ? `, pid ${c.pid}` : ""}${c.port !== null ? `, port ${c.port}` : ""}`;
    r.el.setAttribute("aria-label", `${t.name} ${t.port} ${state}`.replace(/\s+/g, " "));
  }

  function make(c: Chip): Row {
    const el = document.createElement("div");
    el.className = "chip";
    el.setAttribute("role", "group");
    el.dataset.id = c.id;
    el.append(chipInk(seedOf(c.id)));
    const dot = document.createElement("span");
    dot.className = "dot";
    const name = document.createElement("span");
    name.className = "name";
    const port = document.createElement("span");
    port.className = "port";
    const state = document.createElement("span");
    state.className = "state";
    const a = document.createElement("span");
    a.className = "acts";
    el.append(dot, name, port, state, a);
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", () => o.front(c.tab));
    const r: Row = { el, chip: c, name, port, state, acts: a, sure: 0 };
    if (o.peek && !c.container) {
      name.setAttribute("role", "button");
      name.title = "Its last lines";
      name.addEventListener("click", (e) => (e.stopPropagation(), o.peek!.open(r.chip, el)));
    }
    return r;
  }
  // what the buttons hang on; one that keeps restarting keeps the same ones through each restart
  const actsKey = (c: Chip) => `${c.status === "crashed" || c.status === "stopped" ? c.status : "live"} ${c.port} ${c.loop ? "" : c.pid}`;

  return {
    set(chips: Chip[]) {
      const seen = new Set<string>();
      for (const [i, given] of chips.entries()) {
        let c = given;
        seen.add(c.id);
        let r = rows.get(c.id);
        const fresh = !r;
        if (!r) rows.set(c.id, (r = make(c)));
        const was = r.chip;
        // (between restarts its port is away for a moment: the chip keeps showing it)
        if (c.loop && c.endedAt === null && c.port === null && was.port !== null) c = { ...c, port: was.port };
        r.chip = c;
        write(r);
        if (fresh || actsKey(was) !== actsKey(c)) {
          acts(r);
          // a crash gets the duck: a click opens wat's panel on the fix for that command
          r.el.querySelector(".wat-duck")?.remove();
          if (c.status === "crashed" && !c.container) {
            const d = button("", "wat-duck chip-duck", "wat can look at this crash. Click for the fix", () => o.act(c.id, "fix"));
            d.innerHTML = DUCK;
            d.setAttribute("aria-label", `Fix ${c.name}: crashed${c.exitCode !== null ? `, exit ${c.exitCode}` : ""}`);
            d.dataset.state = "ready";
            r.el.insertBefore(d, r.el.children[1] ?? null);
          }
        }
        if (o.el.children[i] !== r.el) o.el.insertBefore(r.el, o.el.children[i] ?? null);
      }
      for (const [id, r] of rows) if (!seen.has(id)) (r.el.remove(), rows.delete(id));
      o.peek?.chips([...rows.values()].map((r) => r.chip));
      const any = chips.length > 0;
      if (any !== shown) {
        shown = any;
        o.el.hidden = !any;
        o.resized(any ? o.el.offsetHeight : 0);
      }
      window.clearInterval(tick);
      tick = undefined;
      // "up 8s" counts on by itself
      if (chips.some((c) => c.status === "up")) tick = window.setInterval(() => rows.forEach(write), 1000);
    },
    list: () => [...rows.values()].map((r) => ({ ...r.chip, text: `${r.name.textContent} ${r.port.textContent} ${r.state.textContent}`.replace(/\s+/g, " ").trim(), buttons: [...r.acts.children].map((b) => b.textContent), duck: !!r.el.querySelector(".wat-duck") })),
  };
}
