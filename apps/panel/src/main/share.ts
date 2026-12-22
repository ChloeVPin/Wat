/**
 * Share cards, the main process's part: the panel's page hands over the PNG it drew; this checks
 * it is one (a PNG of exactly a card's size, nothing else gets written), picks the file (the
 * Downloads folder under a name made from the time, or where the person says), writes it, and
 * puts the picture on the clipboard. Nothing is uploaded anywhere.
 */
import path from "node:path";
import { cardFileName, isCardPng } from "@wat/tools/sharecard";

export type ShareSaved = { ok: boolean; path?: string; copied?: boolean; reason?: string };
export type ShareHost = {
  downloads: () => string;
  home: string;
  /** ask where each time (Settings) */
  ask: () => boolean;
  /** the save dialog: the path chosen, or null when it was cancelled */
  choose: (suggested: string) => Promise<string | null>;
  exists: (file: string) => boolean;
  /** make the folder if it isn't there, and write the file */
  write: (file: string, bytes: Uint8Array) => void | Promise<void>;
  /** put the picture on the clipboard; whether it took */
  copy: (bytes: Uint8Array) => boolean | Promise<boolean>;
  now?: () => Date;
};

const tilde = (p: string, home: string) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);

/** A name in `dir` that is not taken: `wat-card-….png`, then `wat-card-…-2.png`. */
export function freeName(dir: string, name: string, exists: (file: string) => boolean): string {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 500; i++) {
    const file = path.join(dir, i === 1 ? name : `${base}-${i}${ext}`);
    if (!exists(file)) return file;
  }
  return path.join(dir, `${base}-${Date.now()}${ext}`);
}

/** Where a card will go, in words, for the preview. */
export const shareWhere = (h: Pick<ShareHost, "ask" | "downloads" | "home">): string => (h.ask() ? "wat asks where to save it" : `It is saved in ${tilde(h.downloads(), h.home)}`);

export async function saveShareCard(h: ShareHost, png: unknown): Promise<ShareSaved> {
  const bytes = png instanceof Uint8Array ? png : null;
  if (!bytes || !isCardPng(bytes)) return { ok: false, reason: "That is not a share card, so nothing was saved." };
  const name = cardFileName((h.now ?? (() => new Date()))());
  let file: string;
  if (h.ask()) {
    const chosen = await h.choose(path.join(h.downloads(), name));
    if (!chosen) return { ok: false, reason: "Not saved: no place was chosen." };
    file = /\.png$/i.test(chosen) ? chosen : `${chosen}.png`;
  } else file = freeName(h.downloads(), name, h.exists);
  try {
    await h.write(file, bytes);
  } catch (e) {
    return { ok: false, reason: `wat couldn't write ${tilde(file, h.home)}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}` };
  }
  let copied = false;
  try {
    copied = await h.copy(bytes);
  } catch {
    /* the file is there all the same */
  }
  return { ok: true, path: tilde(file, h.home), copied };
}
