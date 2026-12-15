/**
 * Font names to suggest in Settings for the terminal (any installed monospace font can be typed;
 * the terminal falls back to wat's own when one isn't there). On Linux, fontconfig lists what is
 * installed; elsewhere, monospace fonts many people have, which Settings narrows to the ones this
 * machine draws.
 */
import { spawnSync } from "node:child_process";
import { fontName } from "./prefs";

export const COMMON_MONO = [
  "SF Mono", "Menlo", "Monaco", "Courier New", "Consolas", "Cascadia Code", "Cascadia Mono", "Fira Code", "Fira Mono",
  "Hack", "Iosevka", "Iosevka Term", "Source Code Pro", "IBM Plex Mono", "Roboto Mono", "Ubuntu Mono", "DejaVu Sans Mono",
  "Liberation Mono", "Noto Sans Mono", "Inconsolata", "Victor Mono", "Geist Mono", "Monaspace Neon", "Monaspace Argon",
  "Berkeley Mono", "Commit Mono", "Maple Mono", "Comic Mono", "MesloLGS NF", "MesloLGS Nerd Font", "JetBrainsMono Nerd Font",
  "FiraCode Nerd Font", "Hack Nerd Font", "CaskaydiaCove Nerd Font", "0xProto", "Intel One Mono", "Lilex", "Recursive Mono Linear Static",
];

/** fontconfig's list (one family per line): the names wat can take, once each, sorted, no emoji. */
export function parseFcList(out: string): string[] {
  const names = out.split("\n").map((l) => fontName(l.split(",")[0])).filter((n) => n && !/emoji/i.test(n));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b)).slice(0, 300);
}

let cached: string[] | null = null;
export function monospaceFonts(platform = process.platform): string[] {
  if (cached) return cached;
  let found: string[] = [];
  if (platform === "linux") {
    try {
      const r = spawnSync("fc-list", ["-f", "%{family[0]}\\n", ":spacing=100"], { encoding: "utf8", timeout: 3000, maxBuffer: 1 << 20 });
      if (r.status === 0) found = parseFcList(r.stdout);
    } catch {
      /* no fontconfig: the common names */
    }
  }
  cached = found.length ? found : COMMON_MONO;
  return cached;
}
