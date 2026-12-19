// A server's peek: a click on its name in the services strip (term-services.ts) opens a small box
// over its chip with the last lines its command printed. The main process reads them from that
// tab's own log (main/terminal/services.ts), so this page names the chip and nothing else. It
// only reads. Its two buttons each wait for a click: Ask wat asks about those lines as a selection
// of them would, and Restart says what it types. Esc or a click anywhere else closes it.
import "./term-peek.css";
import { chipText, restartLabel } from "@wat/tools/services";
import { stroke, svg } from "./term-ink";
import type { Chip } from "./term-services";

/** What the main process says for a peek. `runs`: the line Restart types (null: none it can type). */
export type Peeked = { lines: string[]; runs: string | null; running: boolean };
export type Restarted = "typed" | "still-running" | "busy" | "gone" | "refused";

const SAYS: Record<Exclude<Restarted, "typed">, string> = {
  "still-running": "It was still running 5 seconds after Ctrl+C, so wat typed nothing more.",
  busy: "Its tab is running something else, so wat typed nothing.",
  gone: "Its tab has closed.",
  refused: "wat couldn't type the command there.",
};
const boxInk = () =>
  // (stretched over a box much wider than tall: its corners are a little further along than down)
  svg("peek-ink", "0 0 100 100", [{ d: stroke([[1.4, 1.1], [50, 0.5], [98.6, 1.2], [99.5, 4.5], [99.2, 50], [99.5, 95.6], [98.5, 98.9], [50, 99.4], [1.5, 98.8], [0.5, 95.4], [0.8, 50], [0.5, 4.6], [1.4, 1.1]], 71, 0.3) }]);

export function mountPeek(o: {
  host: HTMLElement;
  peek: (id: string) => Promise<Peeked | null>;
  ask: (id: string) => void;
  restart: (id: string) => Promise<Restarted>;
  /** it closed by a key: the keys go back to the terminal */
  closed: () => void;
}) {
  const box = document.createElement("div");
  box.className = "peek";
  box.setAttribute("role", "dialog");
  box.tabIndex = -1;
  box.hidden = true;
  const head = document.createElement("div");
  head.className = "peek-head";
  const dot = document.createElement("span");
  dot.className = "dot";
  const name = document.createElement("span");
  name.className = "name";
  const state = document.createElement("span");
  state.className = "state";
  const x = document.createElement("button");
  x.type = "button";
  x.className = "peek-x";
  x.textContent = "×";
  x.title = "Close (Esc)";
  x.setAttribute("aria-label", "Close");
  head.append(dot, name, state, x);
  const lines = document.createElement("div");
  lines.className = "peek-lines";
  const note = document.createElement("p");
  note.className = "peek-note";
  note.setAttribute("role", "status");
  const acts = document.createElement("div");
  acts.className = "peek-acts";
  const askB = document.createElement("button");
  askB.type = "button";
  askB.className = "peek-act ask";
  askB.textContent = "Ask wat about these lines";
  const restartB = document.createElement("button");
  restartB.type = "button";
  restartB.className = "peek-act restart";
  acts.append(askB, restartB);
  box.append(boxInk(), head, lines, note, acts);
  o.host.append(box);

  let chip: Chip | null = null;
  let anchor: HTMLElement | null = null;
  let shown: Peeked | null = null;
  let timer: number | undefined;
  let restarting = false;

  function place() {
    if (!anchor) return;
    const s = o.host.getBoundingClientRect();
    const c = anchor.getBoundingClientRect();
    box.style.left = `${Math.round(Math.max(8, Math.min(c.left - s.left, s.width - box.offsetWidth - 8)))}px`;
  }
  function drawHead(c: Chip) {
    const t = chipText({ ...c, cwd: "", ports: [] }, Date.now());
    name.textContent = `${t.name}${t.port ? ` ${t.port}` : ""}`;
    state.textContent = c.loop?.text ?? t.state;
    box.dataset.status = c.status;
    if (c.loop) box.dataset.loop = "";
    else delete box.dataset.loop;
    box.setAttribute("aria-label", `Last lines of ${t.name}`);
  }
  function drawLines(p: Peeked | null) {
    const was = JSON.stringify(shown?.lines ?? null);
    shown = p;
    if (JSON.stringify(p?.lines ?? null) !== was) {
      if (!p) lines.replaceChildren(Object.assign(document.createElement("div"), { className: "none", textContent: "Its lines are no longer kept." }));
      else if (!p.lines.length) lines.replaceChildren(Object.assign(document.createElement("div"), { className: "none", textContent: "It hasn't printed anything yet." }));
      else
        lines.replaceChildren(
          ...p.lines.map((l) => {
            const d = document.createElement("div");
            d.textContent = l || " ";
            if (l.length > 60) d.title = l;
            return d;
          }),
        );
    }
    askB.disabled = !p?.lines.length;
    restartB.hidden = !p?.runs || !chip;
    if (p?.runs && chip && !restarting) {
      restartB.textContent = restartLabel(chip.command);
      restartB.title = p.running ? `Sends Ctrl+C to its tab, waits for the prompt, then types: ${p.runs}` : `Types this into its tab: ${p.runs}`;
    }
    place();
  }
  async function load() {
    const id = chip?.id;
    if (!id) return;
    const p = await o.peek(id).catch(() => null);
    if (chip?.id !== id) return;
    drawHead(chip);
    drawLines(p);
  }

  function close(byKey = false) {
    if (!chip) return;
    box.hidden = true;
    window.clearInterval(timer);
    anchor?.removeAttribute("aria-expanded");
    chip = anchor = shown = null;
    restarting = false;
    document.removeEventListener("mousedown", away, true);
    document.removeEventListener("keydown", key, true);
    if (byKey) o.closed();
  }
  const away = (e: MouseEvent) => {
    const t = e.target as Node;
    if (!box.contains(t) && !(anchor?.contains(t) && (t as Element).closest?.(".name"))) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };
  x.addEventListener("click", () => close(true));
  askB.addEventListener("click", () => {
    if (!chip || !shown?.lines.length) return;
    o.ask(chip.id);
    close();
  });
  restartB.addEventListener("click", async () => {
    if (!chip || restarting) return;
    const id = chip.id;
    restarting = true;
    restartB.disabled = true;
    note.textContent = shown?.running ? "Sent Ctrl+C. Waiting for its prompt…" : "";
    const done = await o.restart(id).catch((): Restarted => "refused");
    if (chip?.id !== id) return;
    restarting = false;
    restartB.disabled = false;
    if (done === "typed") return close();
    note.textContent = SAYS[done];
    void load();
  });

  return {
    /** a click on a chip's name: its peek, or, open already, closed */
    open(c: Chip, at: HTMLElement) {
      if (chip?.id === c.id) return close();
      close();
      chip = c;
      anchor = at;
      at.setAttribute("aria-expanded", "true");
      note.textContent = "";
      restartB.disabled = false;
      drawHead(c);
      document.addEventListener("mousedown", away, true);
      document.addEventListener("keydown", key, true);
      // (shown once its lines are in, so it doesn't open empty and then grow)
      void load().then(() => {
        if (chip?.id !== c.id) return;
        box.hidden = false;
        place();
        box.focus({ preventScroll: true });
        timer = window.setInterval(() => void load(), 1000);
      });
    },
    /** the chips now: the open one's head follows it, and its peek closes when it goes */
    chips(list: Chip[]) {
      if (!chip) return;
      const c = list.find((x) => x.id === chip!.id);
      if (!c) return close();
      chip = c;
      drawHead(c);
      place();
    },
    isOpen: () => chip !== null,
    /** for the checks: what it shows */
    state: () => (!chip || box.hidden ? null : { id: chip?.id ?? null, head: `${name.textContent} ${state.textContent}`, lines: shown?.lines ?? [], buttons: [...acts.querySelectorAll("button")].filter((b) => !b.hidden).map((b) => b.textContent), note: note.textContent }),
  };
}
