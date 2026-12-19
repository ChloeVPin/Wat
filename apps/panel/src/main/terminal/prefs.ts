/**
 * The settings of wat's terminal, kept under `terminal` in ~/.wat/config.json beside the rest.
 * Read with every field checked, so a hand-edited file can't hand the app anything odd.
 */
export type CursorStyle = "block" | "bar" | "underline";
/** The terminals whose settings wat can take ("Use my … settings", terminal/looks/), by the name each goes by. */
export const LOOK_NAMES = { ghostty: "Ghostty", iterm2: "iTerm2", kitty: "kitty", alacritty: "Alacritty", wezterm: "WezTerm" } as const;
export type LookFrom = keyof typeof LOOK_NAMES;
/** Colours of the terminal's own (from "Use my … settings"): every one a `#rrggbb`. */
export type TermColors = {
  background: string;
  foreground: string;
  /** the cursor's colour; null: the foreground's */
  cursor: string | null;
  /** behind selected text; null: the theme's own */
  selection: string | null;
  /** the 16 colours programs print in: black, red, green, yellow, blue, magenta, cyan, white, then the bright ones */
  palette: string[];
  /** the terminal they came from; none: Ghostty (the only one there was at first) */
  from?: LookFrom;
};
export type TerminalPrefs = {
  /** a failed command gets a duck beside its prompt, and a key that opens its fix */
  autoCatch: boolean;
  /** and its fix screen is drawn at once, behind the terminal (one ask of the model per caught failure) */
  drawAhead: boolean;
  /** after a git clone, the duck reads the new folder for what it runs on its own (on this machine; nothing is sent) */
  checkClones: boolean;
  /** when a coding agent started here stops, the duck reads what changed in its folder since it started (on this machine; nothing is sent) */
  checkAgents: boolean;
  /** start with one new tab at home instead of the tabs that were open */
  freshStart: boolean;
  /** each tab that reopens at the next launch shows what it last showed (screens.ts: kept on this machine for 7 days) */
  restoreScreens: boolean;
  /** a long command that ends while wat is not in front sends a system notification */
  notify: boolean;
  /** how long a command has to have run for that, in seconds */
  notifyAfterSec: number;
  /** back from a break, one card in the panel says what happened in the terminal meanwhile (terminal/away-watch.ts) */
  away: boolean;
  /** the agent guard: how long a risky command waits for your answer before the agent's own prompt asks instead, in seconds */
  guardTimeoutSec: number;
  /** share cards: ask where to save each one, instead of the Downloads folder */
  shareAsk: boolean;
  /** once a day, ask GitHub for wat's newest version number, and say in the terminal when one is out (main/update.ts) */
  updateCheck: boolean;

  // ── how the terminal looks (the docked panel keeps its own look) ──
  /** the terminal's background, in percent: 100 is solid, less lets the desktop show through */
  opacity: number;
  /** macOS: what shows through a see-through background is blurred */
  blur: boolean;
  /** a monospace font on this machine, by its family name; empty is wat's own (JetBrains Mono) */
  fontFamily: string;
  /** in CSS pixels; whole or half */
  fontSize: number;
  /** the height of a row, as a multiple of the font size */
  lineHeight: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  /** the colours: a preset's id (themes.ts), or "custom" for `colors` */
  theme: string;
  /** the colours "Use my … settings" brought; kept when another preset is picked, so they can be picked again */
  colors: TermColors | null;
};

/** The shortest and longest wait the notification setting takes, in seconds. */
export const NOTIFY_AFTER = { min: 1, max: 3600 } as const;

/** The shortest and longest the agent guard waits for an answer, in seconds. */
export const GUARD_TIMEOUT = { min: 5, max: 300 } as const;

/** How see-through the background may be, in percent (below 30 the text has nothing to sit on). */
export const OPACITY = { min: 30, max: 100 } as const;
export const FONT_SIZE = { min: 8, max: 32 } as const;
export const LINE_HEIGHT = { min: 1, max: 2 } as const;
export const CURSOR_STYLES: readonly CursorStyle[] = ["block", "bar", "underline"];
/** The presets' ids (themes.ts holds their colours; a test keeps the two lists the same). */
export const THEME_IDS = ["wat", "dracula", "nord", "gruvbox-dark", "catppuccin-mocha", "tokyo-night", "solarized-light"] as const;
/** The longest font name taken. */
export const FONT_NAME_MAX = 64;
/** The settings that change how the terminal looks (the rest change what it does). */
export const LOOK_KEYS = ["opacity", "blur", "fontFamily", "fontSize", "lineHeight", "cursorStyle", "cursorBlink", "theme", "colors"] as const;

export const DEFAULT_PREFS: TerminalPrefs = {
  autoCatch: true, drawAhead: true, checkClones: true, checkAgents: true, freshStart: false, restoreScreens: true, notify: true, notifyAfterSec: 10, away: true, guardTimeoutSec: 60, shareAsk: false, updateCheck: true,
  opacity: 100, blur: false, fontFamily: "", fontSize: 13, lineHeight: 1.3, cursorStyle: "block", cursorBlink: false, theme: "wat", colors: null,
};

const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (n: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, n));
const seconds = (v: unknown, fallback: number, range: { min: number; max: number } = NOTIFY_AFTER) => (finite(v) ? clamp(Math.round(v), range) : fallback);
/** A number in a range, rounded to a step (0.5 is halves). */
const stepped = (v: unknown, fallback: number, range: { min: number; max: number }, step: number) => (finite(v) ? clamp(Math.round(v / step) * step, range) : fallback);

/** `#rgb` or `#rrggbb`, any case, as `#rrggbb`; anything else null. */
export function hexColor(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return "#" + (h.length === 3 ? [...h].map((c) => c + c).join("") : h);
}

/**
 * A font's family name, as it is typed into a CSS font list between quotes: letters, digits,
 * spaces and `. _ + & ( ) -`, starting with a letter or digit. Nothing that could close the
 * quotes or start another declaration. Anything else is "" (wat's own font).
 */
export function fontName(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim().replace(/\s+/g, " ");
  return s.length <= FONT_NAME_MAX && /^[\p{L}\p{N}][\p{L}\p{N} ._+&()-]*$/u.test(s) ? s : "";
}

/** Colours from a file: the two that matter and all 16 of the palette, or nothing at all. */
export function termColors(v: unknown): TermColors | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const background = hexColor(o.background);
  const foreground = hexColor(o.foreground);
  if (!background || !foreground || !Array.isArray(o.palette) || o.palette.length !== 16) return null;
  const palette = o.palette.map(hexColor);
  if (palette.some((c) => !c)) return null;
  const from = typeof o.from === "string" && Object.hasOwn(LOOK_NAMES, o.from) ? (o.from as LookFrom) : null;
  return { background, foreground, cursor: hexColor(o.cursor), selection: hexColor(o.selection), palette: palette as string[], ...(from ? { from } : {}) };
}

/** The terminal's settings out of the whole config (anything missing or of the wrong type is the default). */
export function terminalPrefs(config: unknown): TerminalPrefs {
  const t = config && typeof config === "object" ? (config as { terminal?: unknown }).terminal : null;
  const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
  const colors = termColors(o.colors);
  const theme = typeof o.theme === "string" && ((THEME_IDS as readonly string[]).includes(o.theme) || (o.theme === "custom" && colors)) ? o.theme : DEFAULT_PREFS.theme;
  return {
    autoCatch: bool(o.autoCatch, DEFAULT_PREFS.autoCatch),
    drawAhead: bool(o.drawAhead, DEFAULT_PREFS.drawAhead),
    checkClones: bool(o.checkClones, DEFAULT_PREFS.checkClones),
    checkAgents: bool(o.checkAgents, DEFAULT_PREFS.checkAgents),
    freshStart: bool(o.freshStart, DEFAULT_PREFS.freshStart),
    restoreScreens: bool(o.restoreScreens, DEFAULT_PREFS.restoreScreens),
    notify: bool(o.notify, DEFAULT_PREFS.notify),
    notifyAfterSec: seconds(o.notifyAfterSec, DEFAULT_PREFS.notifyAfterSec),
    away: bool(o.away, DEFAULT_PREFS.away),
    guardTimeoutSec: seconds(o.guardTimeoutSec, DEFAULT_PREFS.guardTimeoutSec, GUARD_TIMEOUT),
    shareAsk: bool(o.shareAsk, DEFAULT_PREFS.shareAsk),
    updateCheck: bool(o.updateCheck, DEFAULT_PREFS.updateCheck),
    opacity: stepped(o.opacity, DEFAULT_PREFS.opacity, OPACITY, 1),
    blur: bool(o.blur, DEFAULT_PREFS.blur),
    fontFamily: fontName(o.fontFamily),
    fontSize: stepped(o.fontSize, DEFAULT_PREFS.fontSize, FONT_SIZE, 0.5),
    // (to two places: 1.15 * 20 is 22.999…)
    lineHeight: Math.round(stepped(o.lineHeight, DEFAULT_PREFS.lineHeight, LINE_HEIGHT, 0.05) * 100) / 100,
    cursorStyle: (CURSOR_STYLES as readonly unknown[]).includes(o.cursorStyle) ? (o.cursorStyle as CursorStyle) : DEFAULT_PREFS.cursorStyle,
    cursorBlink: bool(o.cursorBlink, DEFAULT_PREFS.cursorBlink),
    theme,
    colors,
  };
}

/** The config with these terminal settings changed; every other key of it is kept as it was. */
export function withTerminalPrefs<C extends object>(config: C, patch: unknown): C & { terminal: TerminalPrefs } {
  const now = terminalPrefs(config);
  const p = (patch && typeof patch === "object" ? patch : {}) as Record<string, unknown>;
  const next = terminalPrefs({ terminal: { ...now, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => Object.prototype.hasOwnProperty.call(DEFAULT_PREFS, k) && typeof v === typeof DEFAULT_PREFS[k as keyof TerminalPrefs])) } });
  return { ...config, terminal: next };
}
