/**
 * "Use my Alacritty settings": Alacritty's alacritty.toml, read only. Alacritty reads the first
 * there of $XDG_CONFIG_HOME/alacritty/alacritty.toml, $XDG_CONFIG_HOME/alacritty.toml,
 * ~/.config/alacritty/alacritty.toml and ~/.alacritty.toml. Its `general.import` (or, before 0.14,
 * a top-level `import`) lists more files: they are read first, in order, and the file that names
 * them wins. A path there is full, from `~/`, or beside the file. The old YAML config isn't read.
 */
import path from "node:path";
import { fontName, hexColor } from "../prefs";
import { emptyFound, MAX_DEPTH, MAX_FILES, pathFrom, percent, shownPath, skipper, xdgConfig, type LookFiles, type LookFound } from "./found";
import { parseToml, type TomlValue } from "./toml";

/** Where Alacritty looks for its config, in order; it reads the first there. */
export function alacrittyFiles({ home, env }: Pick<LookFiles, "home" | "env">): string[] {
  const xdg = xdgConfig({ home, env });
  return [...new Set([path.join(xdg, "alacritty", "alacritty.toml"), path.join(xdg, "alacritty.toml"), path.join(home, ".config", "alacritty", "alacritty.toml"), path.join(home, ".alacritty.toml")])];
}

/** An Alacritty colour: `#rrggbb` or `0xrrggbb`. */
export const alacrittyColor = (v: string) => hexColor(v.trim().replace(/^0x/i, "#"));

/** The palette's names, in its order: normal ones are 0 to 7, bright ones 8 to 15. */
const NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const CURSORS: Record<string, "block" | "bar" | "underline"> = { block: "block", beam: "bar", underline: "underline" };
const show = (v: TomlValue | undefined) => (typeof v === "string" ? JSON.stringify(v) : Array.isArray(v) ? "[…]" : typeof v === "object" ? "{…}" : String(v));

/** Read Alacritty's config, and what it sets that wat's terminal has too. Null: no alacritty.toml. */
export function readAlacritty(files: LookFiles): LookFound | null {
  const found = emptyFound("alacritty");
  const skip = skipper(found);
  // every key's value, and when it was set: a later file's wins
  const values = new Map<string, { value: TomlValue; order: number }>();
  let order = 0;
  const seen = new Set<string>();
  const load = (file: string, depth: number, named: string | null) => {
    if (seen.has(file) || seen.size >= MAX_FILES || depth > MAX_DEPTH) return;
    seen.add(file);
    const text = files.read(file);
    if (text === null) {
      if (named !== null) skip("import ", JSON.stringify(named), "not there");
      return;
    }
    found.files.push(shownPath(files.home, file));
    const { entries, skipped } = parseToml(text);
    for (const s of skipped) skip("", s.text, s.why);
    const imports = (k: string) => k === "import" || k === "general.import";
    for (const e of entries.filter((e) => imports(e.key))) {
      if (!Array.isArray(e.value)) skip(`${e.key} = `, show(e.value), "not a list of files");
      else for (const p of e.value) if (typeof p === "string" && p) load(pathFrom(files.home, file, p), depth + 1, p);
    }
    for (const e of entries) if (!imports(e.key)) values.set(e.key, { value: e.value, order: order++ });
  };
  for (const f of alacrittyFiles(files)) if ((load(f, 0, null), found.files.length)) break;
  if (!found.files.length) return null;

  const get = (k: string) => values.get(k)?.value;
  const said = (k: string, why: string) => skip(`${k} = `, show(get(k)), why);
  const colour = (k: string, take: (c: string) => void) => {
    const v = get(k);
    if (v === undefined) return;
    const c = typeof v === "string" ? alacrittyColor(v) : null;
    if (c) take(c);
    else said(k, typeof v === "string" && /^cell(fore|back)ground$/i.test(v) ? "the colour of the text under it; wat needs one" : "wat reads hex colours only");
  };
  colour("colors.primary.background", (c) => (found.background = c));
  colour("colors.primary.foreground", (c) => (found.foreground = c));
  colour("colors.cursor.cursor", (c) => (found.cursor = c));
  colour("colors.selection.background", (c) => (found.selection = c));
  NAMES.forEach((n, i) => {
    colour(`colors.normal.${n}`, (c) => (found.palette[i] = c));
    colour(`colors.bright.${n}`, (c) => (found.palette[8 + i] = c));
  });

  const size = get("font.size");
  if (typeof size === "number" && Number.isFinite(size) && size > 0) found.fontSize = size;
  else if (size !== undefined) said("font.size", "not a size");
  const family = get("font.normal.family");
  if (typeof family === "string" && fontName(family)) found.fontFamily = fontName(family);
  else if (family !== undefined) said("font.normal.family", "a name wat can't use");
  const opacity = get("window.opacity");
  if (typeof opacity === "number" && Number.isFinite(opacity)) found.opacity = percent(opacity);
  else if (opacity !== undefined) said("window.opacity", "not a number");
  const blur = get("window.blur");
  if (typeof blur === "boolean") found.blur = blur;

  // the cursor's shape: `cursor.style.shape`, or `cursor.style` as a plain string; whichever came later
  const shapeKey = ["cursor.style.shape", "cursor.style"].filter((k) => values.has(k)).sort((a, b) => values.get(b)!.order - values.get(a)!.order)[0];
  if (shapeKey) {
    const v = get(shapeKey);
    const c = typeof v === "string" ? CURSORS[v.toLowerCase()] : undefined;
    if (c) found.cursorStyle = c;
    else said(shapeKey, "not a cursor wat has");
  }
  const blink = get("cursor.style.blinking");
  if (typeof blink === "string" && /^(never|off|on|always)$/i.test(blink)) found.cursorBlink = /^(on|always)$/i.test(blink);
  else if (blink !== undefined) said("cursor.style.blinking", "not Never, Off, On or Always");
  return found;
}
