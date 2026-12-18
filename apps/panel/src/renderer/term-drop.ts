// Files dropped on wat's terminal are typed as their paths (main/terminal/drop.ts) in the pane they
// land on, and ⌘V / Ctrl+Shift+V with a picture and no text on the clipboard types the path of the
// picture main saved (main/terminal/pastes.ts). Only typed: Enter is still yours.
import type { Terminal } from "@xterm/xterm";
import { typedPaths } from "../main/terminal/drop";

type Bridge = { readClipboard(): Promise<string>; pastePicture(): Promise<string | null>; pathOf(file: File): string };
/** The pane a drop is over, and its terminal. */
type Spot = { pane: HTMLElement; term: Terminal };

/** Paste: the clipboard's text, as always; with no text, a picture's saved path. */
export async function pasteInto(api: Bridge, term: Terminal) {
  const text = await api.readClipboard();
  if (text) return term.paste(text);
  const picture = await api.pastePicture().catch(() => null);
  if (picture) term.paste(typedPaths([picture]));
}

/** Drops of files on `host`: `spot` finds the pane under the pointer (null: none takes it). */
export function mountDrop(api: Bridge, host: HTMLElement, spot: (at: EventTarget | null) => Spot | null) {
  const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  let lit: HTMLElement | null = null;
  const light = (pane: HTMLElement | null) => {
    if (lit === pane) return;
    lit?.classList.remove("dropping");
    pane?.classList.add("dropping");
    lit = pane;
  };
  host.addEventListener("dragover", (e) => {
    if (!carriesFiles(e)) return;
    const s = spot(e.target);
    light(s?.pane ?? null);
    if (!s) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
  });
  host.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget || !host.contains(e.relatedTarget as Node)) light(null);
  });
  host.addEventListener("drop", (e) => {
    light(null);
    if (!carriesFiles(e)) return;
    e.preventDefault();
    const s = spot(e.target);
    const text = s ? typedPaths([...e.dataTransfer!.files].map((f) => api.pathOf(f))) : "";
    if (!s || !text) return;
    s.term.paste(text);
    s.term.focus();
  });
}
