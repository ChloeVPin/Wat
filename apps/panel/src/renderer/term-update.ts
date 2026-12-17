// "wat 0.1.7 is out · What's new": the note the main process makes when its once-a-day ask finds a
// newer wat (src/main/update.ts), as one quiet line at the right of the band along the top. A click
// opens the release's page in the browser, through main as a link in the output does; × puts that
// version away for good. The terminal's text never moves for it: the line sits in the band the
// window already has (term-update.css).
import "./term-update.css";

type Note = { version: string; url: string; summary: string };
type Bridge = {
  update: () => Promise<unknown>;
  onUpdate: (cb: (note: unknown) => void) => () => void;
  dismissUpdate: (version: string) => void;
  open: (url: string) => void;
};

const noteOf = (v: unknown): Note | null => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.version !== "string" || !/^\d+\.\d+\.\d+$/.test(o.version) || typeof o.url !== "string" || !o.url.startsWith("https://")) return null;
  return { version: o.version, url: o.url, summary: typeof o.summary === "string" ? o.summary : "" };
};

export function mountUpdateNote(stage: HTMLElement) {
  const api = (window as unknown as { watTerm: Bridge }).watTerm;
  const root = document.documentElement;
  const el = document.createElement("div");
  el.className = "wat-update";
  el.hidden = true;
  const button = (cls: string, go: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.tabIndex = -1;
    // (a press here is not a press in the terminal: the keys stay where they are)
    b.addEventListener("mousedown", (e) => (e.preventDefault(), e.stopPropagation()));
    b.addEventListener("click", (e) => (e.stopPropagation(), go()));
    return b;
  };
  let note: Note | null = null;
  const go = button("go", () => note && api.open(note.url));
  const x = button("x", () => {
    if (!note) return;
    api.dismissUpdate(note.version);
    show(null);
  });
  x.textContent = "×";
  el.append(go, x);
  stage.append(el);
  // (the tab strip keeps this much room at its right while the line is there)
  const room = () => stage.style.setProperty("--update-w", el.hidden ? "0px" : `${el.offsetWidth}px`);
  new ResizeObserver(room).observe(el);

  function show(n: Note | null) {
    note = n;
    el.hidden = !n;
    if (n) {
      const what = document.createElement("span");
      what.className = "new";
      what.textContent = "What's new";
      go.replaceChildren(`wat ${n.version} is out · `, what);
      go.title = `${n.summary ? `New in ${n.version}: ${n.summary}\n` : ""}Opens its page in your browser, with what's new and the downloads.`;
      go.setAttribute("aria-label", `wat ${n.version} is out. What's new${n.summary ? `: ${n.summary}` : ""}`);
      x.title = `Hide. wat won't mention ${n.version} again.`;
      x.setAttribute("aria-label", `Hide the note about wat ${n.version}`);
      root.dataset.watUpdate = n.version;
    } else delete root.dataset.watUpdate;
    room();
  }
  api.onUpdate((n) => show(noteOf(n)));
  void api.update().then((n) => show(noteOf(n)), () => {});
}
