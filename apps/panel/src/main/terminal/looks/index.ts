/**
 * "Use my … settings": every other terminal on this machine whose config wat can read, Ghostty
 * first. A terminal with no config file isn't listed; one whose reader fails is left out too.
 */
import { LOOK_NAMES, type LookFrom } from "../prefs";
import { readAlacritty } from "./alacritty";
import type { LookFiles, LookFound } from "./found";
import { readGhostty } from "./ghostty";
import { readITerm2 } from "./iterm2";
import { readKitty } from "./kitty";
import { readWezTerm } from "./wezterm";

export type Look = { id: LookFrom; name: string; found: LookFound };

export async function readLooks(files: LookFiles, { dark = true } = {}): Promise<Look[]> {
  const tried = [
    () => readGhostty(files, { dark }),
    () => readITerm2(files),
    () => readKitty(files),
    () => readAlacritty(files),
    () => readWezTerm(files),
  ];
  const out: Look[] = [];
  for (const read of tried) {
    const found = await Promise.resolve()
      .then(read)
      .catch(() => null);
    if (found) out.push({ id: found.from, name: LOOK_NAMES[found.from], found });
  }
  return out;
}
