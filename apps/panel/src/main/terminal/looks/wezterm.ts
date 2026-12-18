/**
 * "Use my WezTerm settings": WezTerm's wezterm.lua, read as text and never run (lua.ts). WezTerm
 * reads $WEZTERM_CONFIG_FILE, else the first there of ~/.wezterm.lua and
 * $XDG_CONFIG_HOME/wezterm/wezterm.lua (~/.config's).
 *
 * Only plain literal assignments are taken: `config.font_size = 14`, `font_size = 14,` in the table
 * the file returns, `wezterm.font 'X'` and `wezterm.font_with_fallback { 'X', … }` (the first),
 * `colors = { … }` of literal colours. A `color_scheme` is taken when it is one of wat's own themes
 * by name; WezTerm's other schemes live in WezTerm, not in the file, so they are said as not read.
 */
import path from "node:path";
import { fontName, hexColor } from "../prefs";
import { THEMES, type TermTheme } from "../themes";
import { emptyFound, percent, shownPath, skipper, xdgConfig, type LookFiles, type LookFound } from "./found";
import { luaAssignments, type LuaValue } from "./lua";

const KEYS = new Set(["font_size", "font", "window_background_opacity", "macos_window_background_blur", "default_cursor_style", "color_scheme", "colors"]);
const CURSORS: Record<string, "block" | "bar" | "underline"> = { block: "block", bar: "bar", underline: "underline" };

/** Where WezTerm looks for its config, in order; it reads the first there. */
export function weztermFiles({ home, env }: Pick<LookFiles, "home" | "env">): string[] {
  const out: string[] = [];
  if (env.WEZTERM_CONFIG_FILE && path.isAbsolute(env.WEZTERM_CONFIG_FILE)) out.push(env.WEZTERM_CONFIG_FILE);
  out.push(path.join(home, ".wezterm.lua"), path.join(xdgConfig({ home, env }), "wezterm", "wezterm.lua"), path.join(home, ".config", "wezterm", "wezterm.lua"));
  return [...new Set(out)];
}

/** A scheme's name as compared: no case, no spaces or marks, without a source in brackets ("(Gogh)"). */
const norm = (s: string) => s.toLowerCase().replace(/\((terminal\.sexy|gogh|base16|official)\)/g, "").replace(/^builtin\s+/, "").replace(/[^a-z0-9+]/g, "");
/** Other names the same scheme goes by. */
const ALIASES: Record<string, string> = { tokyonightnight: "tokyo-night" };

/** One of wat's own themes, by a WezTerm scheme's name ("Tokyo Night", "GruvboxDark", "Solarized (light) (terminal.sexy)"). */
export function presetNamed(scheme: string): TermTheme | null {
  const n = norm(scheme);
  if (!n) return null;
  return THEMES.find((t) => norm(t.name) === n || norm(t.id) === n || ALIASES[n] === t.id) ?? null;
}

/** The family a `wezterm.font…` call names first. */
function familyOf(v: LuaValue | undefined): string | null {
  if (!v || typeof v !== "object" || v.kind !== "font") return null;
  const first = (x: LuaValue | undefined): string | null => (typeof x === "string" ? x : x && typeof x === "object" && x.kind === "table" && typeof x.keys.get("family") === "string" ? (x.keys.get("family") as string) : null);
  const arg = v.args[0];
  if (v.fn === "font") return first(arg);
  return arg && typeof arg === "object" && arg.kind === "table" ? first(arg.list[0]) : null;
}

/** Read WezTerm's config, and the plain values in it that wat's terminal has too. Null: no config file. */
export function readWezTerm(files: LookFiles): LookFound | null {
  let file: string | null = null;
  let text: string | null = null;
  for (const f of weztermFiles(files)) {
    text = files.read(f);
    if (text !== null) {
      file = f;
      break;
    }
  }
  if (file === null || text === null) return null;
  const found = emptyFound("wezterm");
  found.files.push(shownPath(files.home, file));
  const skip = skipper(found);

  for (const a of luaAssignments(text, KEYS)) {
    const said = (why: string) => skip(`${a.key} = `, a.text, why);
    if (a.why) {
      said(a.why);
      continue;
    }
    const v = a.value;
    const num = typeof v === "number" && Number.isFinite(v) ? v : null;
    switch (a.key) {
      case "font_size":
        if (num !== null && num > 0) found.fontSize = num;
        else said("not a size");
        break;
      case "window_background_opacity":
        if (num !== null) found.opacity = percent(num);
        else said("not a number");
        break;
      case "macos_window_background_blur":
        if (num !== null) found.blur = num > 0;
        else said("not a number");
        break;
      case "default_cursor_style": {
        const m = typeof v === "string" ? /^(Steady|Blinking)(Block|Underline|Bar)$/.exec(v) : null;
        if (m) {
          found.cursorStyle = CURSORS[m[2]!.toLowerCase()]!;
          found.cursorBlink = m[1] === "Blinking";
        } else said("not a cursor wat has");
        break;
      }
      case "color_scheme": {
        const t = typeof v === "string" ? presetNamed(v) : null;
        // (a later scheme replaces an earlier one, as it would in WezTerm)
        found.theme = t && { name: t.name, found: true };
        if (t) found.preset = t.id;
        else delete found.preset;
        if (!t) said(typeof v === "string" ? "not a theme wat has" : "not a theme's name");
        break;
      }
      case "font": {
        const family = familyOf(v);
        if (family && fontName(family)) found.fontFamily = fontName(family);
        else said(family ? "a name wat can't use" : "not a font wat can read");
        break;
      }
      case "colors": {
        // (a later `colors` replaces the whole table)
        for (const k of ["background", "foreground", "cursor", "selection"] as const) delete found[k];
        found.palette = {};
        if (!v || typeof v !== "object" || v.kind !== "table") {
          said("not a table of colours");
          break;
        }
        const colour = (what: string, x: LuaValue | undefined, take: (c: string) => void) => {
          if (x === undefined) return;
          const c = typeof x === "string" ? hexColor(x) : null;
          if (c) take(c);
          else skip(`colors.${what} = `, typeof x === "string" ? `'${x}'` : String(x), "wat reads hex colours only");
        };
        colour("background", v.keys.get("background"), (c) => (found.background = c));
        colour("foreground", v.keys.get("foreground"), (c) => (found.foreground = c));
        colour("cursor_bg", v.keys.get("cursor_bg"), (c) => (found.cursor = c));
        colour("selection_bg", v.keys.get("selection_bg"), (c) => (found.selection = c));
        (["ansi", "brights"] as const).forEach((k, half) => {
          const list = v.keys.get(k);
          if (list === undefined) return;
          if (!list || typeof list !== "object" || list.kind !== "table") return skip(`colors.${k} = `, "…", "not a list of colours");
          list.list.slice(0, 8).forEach((x, i) => colour(`${k}[${i + 1}]`, x, (c) => (found.palette[half * 8 + i] = c)));
        });
      }
    }
  }
  return found;
}
