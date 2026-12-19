/**
 * The terminal's colours: wat's own ink, a few well-known open-source themes, or the colours
 * "Use my … settings" brought from another terminal (prefs.ts keeps which). The main process reads these for the
 * window's own colour and its window buttons; the terminal's page for xterm and its tab strip.
 *
 * The presets are the themes' own published terminal palettes (all MIT licensed): Dracula
 * (draculatheme.com), Nord (nordtheme.com), Gruvbox (morhetz/gruvbox), Catppuccin Mocha
 * (catppuccin), Tokyo Night (folke/tokyonight.nvim), Solarized Light (Ethan Schoonover).
 */
import { DEFAULT_PREFS, LOOK_NAMES, THEME_IDS, type CursorStyle, type TerminalPrefs } from "./prefs";

export type TermTheme = {
  id: string;
  name: string;
  background: string;
  foreground: string;
  cursor: string;
  /** the character under a block cursor */
  cursorAccent: string;
  /** behind selected text (may have an alpha) */
  selection: string;
  /** black, red, green, yellow, blue, magenta, cyan, white, then the bright ones */
  palette: string[];
  /** a light background: the window's buttons and the scrollbar are drawn dark */
  light: boolean;
};

const theme = (id: string, name: string, bg: string, fg: string, cursor: string, selection: string, palette: string[], light = false): TermTheme => ({ id, name, background: bg, foreground: fg, cursor, cursorAccent: bg, selection, palette, light });

/** wat's ink and paper, at night: the page is ink, the text chalk, the cursor the duck's yellow. */
export const WAT_THEME: TermTheme = theme("wat", "wat", "#141413", "#e9e7dd", "#ffc928", "#ffc92847", [
  "#201f1d", "#ff7a66", "#6fcf97", "#ffc928", "#8aa2ff", "#d9a0e6", "#7fd1c7", "#d4d2c8",
  "#77756d", "#ff9d8c", "#93e0b2", "#ffdb6b", "#adbdff", "#e8bdf1", "#a6e3db", "#fbfaf6",
]);

export const THEMES: TermTheme[] = [
  WAT_THEME,
  theme("dracula", "Dracula", "#282a36", "#f8f8f2", "#f8f8f2", "#44475a", [
    "#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2",
    "#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff",
  ]),
  theme("nord", "Nord", "#2e3440", "#d8dee9", "#d8dee9", "#434c5e", [
    "#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0",
    "#4c566a", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#8fbcbb", "#eceff4",
  ]),
  theme("gruvbox-dark", "Gruvbox Dark", "#282828", "#ebdbb2", "#ebdbb2", "#504945", [
    "#282828", "#cc241d", "#98971a", "#d79921", "#458588", "#b16286", "#689d6a", "#a89984",
    "#928374", "#fb4934", "#b8bb26", "#fabd2f", "#83a598", "#d3869b", "#8ec07c", "#ebdbb2",
  ]),
  theme("catppuccin-mocha", "Catppuccin Mocha", "#1e1e2e", "#cdd6f4", "#f5e0dc", "#585b70", [
    "#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#bac2de",
    "#585b70", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#a6adc8",
  ]),
  theme("tokyo-night", "Tokyo Night", "#1a1b26", "#c0caf5", "#c0caf5", "#283457", [
    "#15161e", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#a9b1d6",
    "#414868", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#c0caf5",
  ]),
  theme("solarized-light", "Solarized Light", "#fdf6e3", "#657b83", "#586e75", "#eee8d5", [
    "#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5",
    "#002b36", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3",
  ], true),
];
// (prefs.ts validates ids against its own list, so a file can't name a theme that isn't here)
if (THEMES.map((t) => t.id).join() !== THEME_IDS.join()) throw new Error("themes.ts and prefs.ts list different themes");

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** How light a colour looks, 0 to 1 (WCAG's relative luminance). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** `a` mixed into `b`: 1 is all `a`. */
export function mix(a: string, b: string, amount: number): string {
  const x = rgb(a), y = rgb(b);
  return "#" + x.map((c, i) => Math.round(c * amount + y[i]! * (1 - amount)).toString(16).padStart(2, "0")).join("");
}
/** How far apart two colours read, 1 to 21 (WCAG's contrast ratio). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}
/**
 * The terminal's dim words (a note, the wat before the palette's field): the foreground a little
 * over half way to the background, and nearer the foreground where that would read under 4.5:1 on
 * the background or on the raised tip the palette is drawn on.
 */
export function dimOf(fg: string, bg: string): string {
  const tip = mix(fg, bg, 0.09);
  for (let i = 0; i <= 21; i++) {
    const c = mix(fg, bg, 0.58 + i * 0.02);
    if (contrast(c, bg) >= 4.5 && contrast(c, tip) >= 4.5) return c;
  }
  return fg;
}

/** The colours the terminal is in now: its preset, or the ones another terminal brought (named after it). */
export function themeOf(prefs: Pick<TerminalPrefs, "theme" | "colors">): TermTheme {
  if (prefs.theme === "custom" && prefs.colors) {
    const c = prefs.colors;
    return { id: "custom", name: LOOK_NAMES[c.from ?? "ghostty"], background: c.background, foreground: c.foreground, cursor: c.cursor ?? c.foreground, cursorAccent: c.background, selection: c.selection ?? mix(c.foreground, c.background, 0.28), palette: [...c.palette], light: luminance(c.background) > 0.4 };
  }
  return THEMES.find((t) => t.id === prefs.theme) ?? WAT_THEME;
}

/** What the terminal's page is told to draw with: everything about the look, nothing else. */
export type TermLook = {
  theme: TermTheme;
  /** 0.3 to 1: the background's opacity as it is drawn now (1 when this window can't be see-through) */
  opacity: number;
  /** what the settings asked for, in percent */
  asked: number;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
};

/** The look for these settings; `seeThrough` says whether the window can show the desktop behind it. */
export function lookOf(prefs: TerminalPrefs, seeThrough: boolean): TermLook {
  const asked = prefs.opacity ?? DEFAULT_PREFS.opacity;
  return {
    theme: themeOf(prefs),
    opacity: seeThrough ? asked / 100 : 1,
    asked,
    fontFamily: prefs.fontFamily,
    fontSize: prefs.fontSize,
    lineHeight: prefs.lineHeight,
    cursorStyle: prefs.cursorStyle,
    cursorBlink: prefs.cursorBlink,
  };
}
