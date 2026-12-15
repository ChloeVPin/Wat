/**
 * "Use my Ghostty settings" (Settings, only when clicked): the person's Ghostty config, read, for
 * the few things wat's terminal has too: background, foreground, palette, cursor colour, font
 * family and size, background opacity and blur, cursor style. Ghostty's files are only ever
 * read here, never written.
 *
 * Read the way Ghostty reads them: ~/.config/ghostty/config (or $XDG_CONFIG_HOME's), then on macOS
 * ~/Library/Application Support/com.mitchellh.ghostty/config, each also as `config.ghostty`; later
 * lines win. `config-file =` includes another file; `theme =` names a theme file, whose colours the
 * config's own colour lines override.
 */
import path from "node:path";
import { CURSOR_STYLES, DEFAULT_PREFS, fontName, hexColor, OPACITY, type CursorStyle, type TerminalPrefs } from "./prefs";
import { themeOf } from "./themes";

/** One `key = value` line, in order. */
export type Entry = { key: string; value: string; line: number };

/** Ghostty's config syntax: `key = value` lines, `#` lines are comments, a value may be in double quotes. */
export function parseGhostty(text: string): Entry[] {
  const out: Entry[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("#")) return;
    const eq = s.indexOf("=");
    if (eq <= 0) return;
    const key = s.slice(0, eq).trim();
    let value = s.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (/^[a-z0-9-]+$/.test(key)) out.push({ key, value, line: i + 1 });
  });
  return out;
}

/** A Ghostty colour: hex with or without its `#`. (X11 names, which Ghostty also takes, are left out.) */
export function ghosttyColor(v: string): string | null {
  return hexColor(/^[0-9a-f]+$/i.test(v.trim()) ? "#" + v.trim() : v);
}

/** What was found, and where. Every field is only there when the config said it. */
export type GhosttyFound = {
  /** the files read, as shown (~ for home) */
  files: string[];
  /** the theme it names, and whether its file was found */
  theme: { name: string; found: boolean } | null;
  background?: string;
  foreground?: string;
  cursor?: string;
  selection?: string;
  /** palette entries 0 to 15 that were set */
  palette: Record<number, string>;
  fontFamily?: string;
  fontSize?: number;
  /** background-opacity, as a percent */
  opacity?: number;
  blur?: boolean;
  cursorStyle?: CursorStyle;
  cursorBlink?: boolean;
  /** lines read but not taken, and why, as `key = value (why)` */
  skipped: string[];
};

type Files = {
  home: string;
  platform: string;
  env: Record<string, string | undefined>;
  /** a file's text, or null when it isn't there or can't be read */
  read: (file: string) => string | null;
};

const MAX_FILES = 12;

/** Where Ghostty looks for its config, in the order it reads them. */
export function configFiles({ home, platform, env }: Omit<Files, "read">): string[] {
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, ".config");
  const dirs = [path.join(xdg, "ghostty")];
  if (platform === "darwin") dirs.push(path.join(home, "Library", "Application Support", "com.mitchellh.ghostty"));
  return dirs.flatMap((d) => [path.join(d, "config"), path.join(d, "config.ghostty")]);
}

/** Where a theme named this may be: the user's themes folders first, then Ghostty's own. */
export function themeFiles(name: string, { home, platform, env }: Omit<Files, "read">): string[] {
  if (path.isAbsolute(name)) return [name];
  // (a name, not a path: nothing that climbs out of the themes folder)
  if (!name || name.includes("/") || name.includes("\\") || name.startsWith(".")) return [];
  const xdg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, ".config");
  const dirs = [path.join(xdg, "ghostty", "themes")];
  if (platform === "darwin") dirs.push(path.join(home, "Library", "Application Support", "com.mitchellh.ghostty", "themes"));
  if (env.GHOSTTY_RESOURCES_DIR && path.isAbsolute(env.GHOSTTY_RESOURCES_DIR)) dirs.push(path.join(env.GHOSTTY_RESOURCES_DIR, "themes"));
  if (platform === "darwin") dirs.push("/Applications/Ghostty.app/Contents/Resources/ghostty/themes", path.join(home, "Applications/Ghostty.app/Contents/Resources/ghostty/themes"));
  else {
    const data = (env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter((d) => path.isAbsolute(d));
    dirs.push(...data.map((d) => path.join(d, "ghostty", "themes")));
  }
  return [...new Set(dirs)].map((d) => path.join(d, name));
}

/** `light:A,dark:B` picks one by the appearance; a plain name is itself. */
export function themeName(value: string, dark: boolean): string {
  if (!/(^|,)\s*(light|dark):/.test(value)) return value.trim();
  const parts = Object.fromEntries(value.split(",").map((p) => p.split(":")).filter((p) => p.length >= 2).map(([k, ...v]) => [k!.trim(), v.join(":").trim()]));
  return (dark ? parts.dark : parts.light) ?? parts.dark ?? parts.light ?? "";
}

/** Read the person's Ghostty config, and what it sets that wat's terminal has too. Null: no config file at all. */
export function readGhostty(files: Files, { dark = true } = {}): GhosttyFound | null {
  const shown = (f: string) => (f === files.home || f.startsWith(files.home + path.sep) ? "~" + f.slice(files.home.length) : f);
  const found: GhosttyFound = { files: [], theme: null, palette: {}, skipped: [] };
  const config: Entry[] = [];
  const seen = new Set<string>();
  const load = (file: string, optional: boolean, depth: number) => {
    if (seen.has(file) || seen.size >= MAX_FILES || depth > 4) return;
    seen.add(file);
    const text = files.read(file);
    if (text === null) {
      if (!optional) found.skipped.push(`config-file = ${shown(file)} (not there)`);
      return;
    }
    found.files.push(shown(file));
    for (const e of parseGhostty(text)) {
      if (e.key !== "config-file") config.push(e);
      else if (e.value) {
        const opt = e.value.startsWith("?");
        const p = opt ? e.value.slice(1) : e.value;
        const abs = p.startsWith("~/") ? path.join(files.home, p.slice(2)) : path.resolve(path.dirname(file), p);
        load(abs, opt, depth + 1);
      }
    }
  };
  for (const f of configFiles(files)) load(f, true, 0);
  if (!found.files.length) return null;

  // The theme's lines first, then the config's own: a colour the config sets wins over its theme's.
  const theme = [...config].reverse().find((e) => e.key === "theme");
  let lines = config;
  if (theme && theme.value) {
    const name = themeName(theme.value, dark);
    let text: string | null = null;
    for (const f of themeFiles(name, files)) if ((text = files.read(f)) !== null) break;
    found.theme = { name, found: text !== null };
    if (text !== null) lines = [...parseGhostty(text).filter((e) => e.key !== "config-file" && e.key !== "theme"), ...config];
  }

  const skip = (e: Entry, why: string) => found.skipped.length < 20 && found.skipped.push(`${e.key} = ${e.value.slice(0, 60)} (${why})`);
  let families: string[] = [];
  for (const e of lines) {
    const v = e.value;
    switch (e.key) {
      case "background":
      case "foreground":
      case "cursor-color":
      case "selection-background": {
        const c = ghosttyColor(v);
        const k = ({ background: "background", foreground: "foreground", "cursor-color": "cursor", "selection-background": "selection" } as const)[e.key];
        if (c) found[k] = c;
        else if (v) skip(e, "wat reads hex colours only");
        else delete found[k];
        break;
      }
      case "palette": {
        const m = /^(\d{1,3})\s*=\s*(.+)$/.exec(v);
        const n = m ? Number(m[1]) : -1;
        const c = m ? ghosttyColor(m[2]!) : null;
        if (n >= 0 && n < 16 && c) found.palette[n] = c;
        else if (!(n >= 16 && n < 256 && c)) skip(e, n >= 16 ? "wat uses the first 16" : "not a colour");
        break;
      }
      case "font-family":
        // (each line adds a fallback; an empty one starts the list again)
        families = v ? [...families, v] : [];
        break;
      case "font-size": {
        const n = Number(v);
        if (v && Number.isFinite(n) && n > 0) found.fontSize = n;
        else if (v) skip(e, "not a size");
        break;
      }
      case "background-opacity": {
        const n = Number(v);
        if (v && Number.isFinite(n)) found.opacity = Math.round(Math.min(1, Math.max(0, n)) * 100);
        else if (v) skip(e, "not a number");
        break;
      }
      case "background-blur":
      case "background-blur-radius":
        found.blur = v === "true" || (Number.isFinite(Number(v)) && Number(v) > 0);
        break;
      case "cursor-style": {
        const s = v === "block_hollow" ? "block" : v;
        if ((CURSOR_STYLES as readonly string[]).includes(s)) found.cursorStyle = s as CursorStyle;
        else if (v) skip(e, "not a cursor wat has");
        break;
      }
      case "cursor-style-blink":
        if (v === "true" || v === "false") found.cursorBlink = v === "true";
        break;
    }
  }
  const family = families.find(Boolean);
  if (family) {
    if (fontName(family)) found.fontFamily = fontName(family);
    else found.skipped.push(`font-family = ${family.slice(0, 60)} (a name wat can't use)`);
  }
  return found;
}

/** What "Use my Ghostty settings" changes in wat's settings: only what Ghostty's config said. */
export function ghosttyPatch(found: GhosttyFound, now: TerminalPrefs = DEFAULT_PREFS): Partial<TerminalPrefs> {
  const patch: Partial<TerminalPrefs> = {};
  const set = Object.keys(found.palette).length;
  if (found.background || found.foreground || set || found.cursor || found.selection) {
    // A palette entry the config left alone keeps the colour the terminal has now.
    const base = themeOf(now);
    patch.colors = {
      background: found.background ?? base.background,
      foreground: found.foreground ?? base.foreground,
      cursor: found.cursor ?? null,
      selection: found.selection ?? null,
      palette: base.palette.map((c, i) => found.palette[i] ?? (/^#[0-9a-f]{6}$/.test(c) ? c : "#808080")),
    };
    patch.theme = "custom";
  }
  if (found.fontFamily) patch.fontFamily = found.fontFamily;
  if (found.fontSize !== undefined) patch.fontSize = found.fontSize;
  if (found.opacity !== undefined) patch.opacity = Math.max(OPACITY.min, found.opacity);
  if (found.blur !== undefined) patch.blur = found.blur;
  if (found.cursorStyle) patch.cursorStyle = found.cursorStyle;
  if (found.cursorBlink !== undefined) patch.cursorBlink = found.cursorBlink;
  return patch;
}
