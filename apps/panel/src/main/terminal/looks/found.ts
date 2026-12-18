/**
 * "Use my … settings" (Settings): what another terminal's config says about the few things wat's
 * terminal has too, and what that changes in wat's settings. One reader per terminal (ghostty.ts,
 * iterm2.ts, kitty.ts, alacritty.ts, wezterm.ts), all to this shape. Every reader only reads: no
 * file is written, and nothing a config names is run.
 */
import path from "node:path";
import { DEFAULT_PREFS, hexColor, OPACITY, type CursorStyle, type LookFrom, type TerminalPrefs } from "../prefs";
import { themeOf } from "../themes";

/** What was found, and where. Every field is only there when the config said it. */
export type LookFound = {
  /** the terminal it is from */
  from: LookFrom;
  /** the files read, as shown (~ for home) */
  files: string[];
  /** the theme it names, and whether it was found */
  theme: { name: string; found: boolean } | null;
  /** one of wat's own presets (themes.ts), by its id, when the config names a theme wat has */
  preset?: string;
  /** iTerm2: the profile read */
  profile?: string;
  background?: string;
  foreground?: string;
  cursor?: string;
  selection?: string;
  /** palette entries 0 to 15 that were set */
  palette: Record<number, string>;
  fontFamily?: string;
  fontSize?: number;
  /** the background's opacity, as a percent */
  opacity?: number;
  blur?: boolean;
  cursorStyle?: CursorStyle;
  cursorBlink?: boolean;
  /** lines read but not taken, and why, each as the config wrote it with `(why)` after */
  skipped: string[];
};

/** How a reader gets at the machine: injected, so tests hand it fixed text. */
export type LookFiles = {
  home: string;
  platform: string;
  env: Record<string, string | undefined>;
  /** a file's text, or null when it isn't there or can't be read */
  read: (file: string) => string | null;
  /** macOS: a property list as XML text (plutil's), or null (iterm2.ts) */
  plist?: (file: string) => Promise<string | null>;
};

/** At most this many files are read for one terminal, this many includes deep, and this many lines said as skipped. */
export const MAX_FILES = 12;
export const MAX_DEPTH = 4;
export const MAX_SKIPPED = 20;

export const emptyFound = (from: LookFrom): LookFound => ({ from, files: [], theme: null, palette: {}, skipped: [] });

/** A path as shown: `~` for the home folder. */
export const shownPath = (home: string, f: string) => (f === home || f.startsWith(home + path.sep) ? "~" + f.slice(home.length) : f);

/** $XDG_CONFIG_HOME when it is a full path, else ~/.config. */
export const xdgConfig = ({ home, env }: Pick<LookFiles, "home" | "env">) => (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, ".config"));

/** A path a config names: `~/` is home, a relative one is beside the file that names it. */
export const pathFrom = (home: string, file: string, p: string) => (p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : path.resolve(path.dirname(file), p));

/** Says a line was skipped, and why; the value cut to 60 characters, 20 lines at most. */
export const skipper = (found: LookFound) => (what: string, value: string, why: string) => {
  if (found.skipped.length < MAX_SKIPPED) found.skipped.push(`${what}${value.slice(0, 60)} (${why})`);
};

/** 0 to 1 as a percent (the background's opacity). */
export const percent = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100);

/** What "Use my … settings" changes in wat's settings: only what the config said. */
export function lookPatch(found: LookFound, now: TerminalPrefs = DEFAULT_PREFS): Partial<TerminalPrefs> {
  const patch: Partial<TerminalPrefs> = {};
  const set = Object.keys(found.palette).length;
  if (found.background || found.foreground || set || found.cursor || found.selection) {
    // A colour the config left alone is its theme's, when it names one of wat's; else the terminal's now.
    const base = themeOf(found.preset ? { theme: found.preset, colors: null } : now);
    patch.colors = {
      background: found.background ?? base.background,
      foreground: found.foreground ?? base.foreground,
      cursor: found.cursor ?? (found.preset ? hexColor(base.cursor) : null),
      selection: found.selection ?? (found.preset ? hexColor(base.selection) : null),
      palette: base.palette.map((c, i) => found.palette[i] ?? (/^#[0-9a-f]{6}$/.test(c) ? c : "#808080")),
      from: found.from,
    };
    patch.theme = "custom";
  } else if (found.preset) patch.theme = found.preset;
  if (found.fontFamily) patch.fontFamily = found.fontFamily;
  if (found.fontSize !== undefined) patch.fontSize = found.fontSize;
  if (found.opacity !== undefined) patch.opacity = Math.max(OPACITY.min, found.opacity);
  if (found.blur !== undefined) patch.blur = found.blur;
  if (found.cursorStyle) patch.cursorStyle = found.cursorStyle;
  if (found.cursorBlink !== undefined) patch.cursorBlink = found.cursorBlink;
  return patch;
}
