/**
 * "Use my … settings": the other terminals on this machine whose config wat can read, Ghostty first.
 * Settings asks which are here by their files' names only (`looksHere`: nothing is opened); a
 * terminal's config is read when its button is clicked (`readLook`). A reader that fails reads as
 * nothing found.
 */
import { LOOK_NAMES, type LookFrom } from "../prefs";
import { alacrittyFiles, readAlacritty } from "./alacritty";
import type { LookFiles, LookFound } from "./found";
import { configFiles as ghosttyFiles, readGhostty } from "./ghostty";
import { iterm2File, readITerm2 } from "./iterm2";
import { kittyFiles, readKitty } from "./kitty";
import { readWezTerm, weztermFiles } from "./wezterm";

export type LookHere = { id: LookFrom; name: string };
export type Look = LookHere & { found: LookFound };
type Where = Pick<LookFiles, "home" | "platform" | "env">;

/** Each terminal, in the order Settings lists them: where its config may be, and how it is read. */
const TERMINALS: { id: LookFrom; where: (w: Where) => string[]; read: (files: LookFiles, dark: boolean) => LookFound | null | Promise<LookFound | null> }[] = [
  { id: "ghostty", where: ghosttyFiles, read: (f, dark) => readGhostty(f, { dark }) },
  { id: "iterm2", where: (w) => (w.platform === "darwin" ? [iterm2File(w.home)] : []), read: (f) => readITerm2(f) },
  { id: "kitty", where: kittyFiles, read: (f) => readKitty(f) },
  { id: "alacritty", where: alacrittyFiles, read: (f) => readAlacritty(f) },
  { id: "wezterm", where: weztermFiles, read: (f) => readWezTerm(f) },
];

/** The terminals with a config file here. Only whether each file is there is asked (`has`); none is opened. */
export function looksHere(w: Where & { has: (file: string) => boolean }): LookHere[] {
  return TERMINALS.filter((t) => t.where(w).some((f) => w.has(f))).map(({ id }) => ({ id, name: LOOK_NAMES[id] }));
}

/** One terminal's config, read now. Null: an id wat doesn't know, no config, or one its reader couldn't read. */
export async function readLook(id: string, files: LookFiles, { dark = true } = {}): Promise<Look | null> {
  const t = TERMINALS.find((x) => x.id === id);
  if (!t) return null;
  const found = await Promise.resolve()
    .then(() => t.read(files, dark))
    .catch(() => null);
  return found ? { id: t.id, name: LOOK_NAMES[t.id], found } : null;
}

/** Every terminal's config read now (the tests; Settings reads one at a time). */
export async function readLooks(files: LookFiles, { dark = true } = {}): Promise<Look[]> {
  const out: Look[] = [];
  for (const t of TERMINALS) {
    const look = await readLook(t.id, files, { dark });
    if (look) out.push(look);
  }
  return out;
}
