/**
 * "Use my kitty settings": kitty's kitty.conf, read only. kitty reads one file, the first there of
 * $KITTY_CONFIG_DIRECTORY/kitty.conf, $XDG_CONFIG_HOME/kitty/kitty.conf (~/.config's) and on macOS
 * ~/Library/Preferences/kitty/kitty.conf.
 *
 * Its syntax: `key value` lines, `#` lines are comments, later lines win. `include` reads another
 * file in its place, relative to the file it is in (`~` and `${VAR}` expanded). `geninclude` runs a
 * program for its lines: wat never does. `globinclude` and `envinclude` are passed over too.
 */
import path from "node:path";
import { fontName, hexColor } from "../prefs";
import { emptyFound, MAX_DEPTH, MAX_FILES, pathFrom, percent, shownPath, skipper, xdgConfig, type LookFiles, type LookFound } from "./found";

/** One `key value` line, in order. */
export type KittyLine = { key: string; value: string; line: number };

/** kitty.conf's syntax: a key, spaces, the rest of the line its value. */
export function parseKitty(text: string): KittyLine[] {
  const out: KittyLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("#")) return;
    const m = /^([a-z_][a-z0-9_]*)(?:\s+(.*))?$/.exec(s);
    if (m) out.push({ key: m[1]!, value: (m[2] ?? "").trim(), line: i + 1 });
  });
  return out;
}

/** A kitty colour: `#rgb`, `#rrggbb`, or X11's `rgb:r/g/b` (1 to 4 hex digits each). Names (`navy`) are left out. */
export function kittyColor(v: string): string | null {
  const m = /^rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})$/i.exec(v.trim());
  if (!m) return hexColor(v);
  return "#" + m.slice(1, 4).map((h) => Math.round((parseInt(h!, 16) / (16 ** h!.length - 1)) * 255).toString(16).padStart(2, "0")).join("");
}

/** Where kitty looks for kitty.conf, in order; it reads the first there. */
export function kittyFiles({ home, platform, env }: Pick<LookFiles, "home" | "platform" | "env">): string[] {
  const dirs: string[] = [];
  if (env.KITTY_CONFIG_DIRECTORY && path.isAbsolute(env.KITTY_CONFIG_DIRECTORY)) dirs.push(env.KITTY_CONFIG_DIRECTORY);
  dirs.push(path.join(xdgConfig({ home, env }), "kitty"));
  if (platform === "darwin") dirs.push(path.join(home, "Library", "Preferences", "kitty"));
  return [...new Set(dirs)].map((d) => path.join(d, "kitty.conf"));
}

/** `${VAR}` and `$VAR` in an include's path, from the environment (and kitty's own KITTY_OS); null when one isn't set. */
function expand(p: string, files: LookFiles): string | null {
  const os = files.platform === "darwin" ? "macos" : files.platform === "linux" ? "linux" : "bsd";
  let missing = false;
  const out = p.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, a: string | undefined, b: string | undefined) => {
    const name = (a ?? b)!;
    const v = name === "KITTY_OS" ? os : files.env[name];
    if (v === undefined) missing = true;
    return v ?? "";
  });
  return missing ? null : out;
}

const CURSORS: Record<string, "block" | "bar" | "underline"> = { block: "block", beam: "bar", underline: "underline" };

/** Read kitty's config, and what it sets that wat's terminal has too. Null: no kitty.conf. */
export function readKitty(files: LookFiles): LookFound | null {
  const found = emptyFound("kitty");
  const skip = skipper(found);
  const said = (e: KittyLine, why: string) => skip(`${e.key} `, e.value, why);
  const lines: KittyLine[] = [];
  const seen = new Set<string>();
  const load = (file: string, depth: number, from: KittyLine | null) => {
    if (seen.has(file) || seen.size >= MAX_FILES || depth > MAX_DEPTH) return;
    seen.add(file);
    const text = files.read(file);
    if (text === null) {
      if (from) said(from, "not there");
      return;
    }
    found.files.push(shownPath(files.home, file));
    for (const e of parseKitty(text)) {
      if (e.key === "include") {
        const p = e.value && expand(e.value, files);
        if (p) load(pathFrom(files.home, file, p), depth + 1, e);
        else if (e.value) said(e, "names a variable that isn't set");
      } else if (e.key === "geninclude") said(e, "runs a program; wat doesn't");
      else if (e.key === "globinclude" || e.key === "envinclude") said(e, "not read");
      else lines.push(e);
    }
  };
  for (const f of kittyFiles(files)) if ((load(f, 0, null), found.files.length)) break;
  if (!found.files.length) return null;

  let family: KittyLine | null = null;
  for (const e of lines) {
    const v = e.value;
    switch (e.key) {
      case "background":
      case "foreground":
      case "cursor":
      case "selection_background": {
        const c = kittyColor(v);
        const k = ({ background: "background", foreground: "foreground", cursor: "cursor", selection_background: "selection" } as const)[e.key];
        if (c) found[k] = c;
        else said(e, "wat reads hex colours only");
        break;
      }
      case "font_family":
        family = e;
        break;
      case "font_size": {
        const n = Number(v);
        if (v && Number.isFinite(n) && n > 0) found.fontSize = n;
        else said(e, "not a size");
        break;
      }
      case "background_opacity": {
        const n = Number(v);
        if (v && Number.isFinite(n)) found.opacity = percent(n);
        else said(e, "not a number");
        break;
      }
      case "background_blur": {
        const n = Number(v);
        if (v && Number.isFinite(n)) found.blur = n > 0;
        break;
      }
      case "cursor_shape":
        if (CURSORS[v]) found.cursorStyle = CURSORS[v];
        else said(e, "not a cursor wat has");
        break;
      case "cursor_blink_interval": {
        // (a number of seconds, maybe with an easing after it; 0 is no blinking, below 0 the system's, which blinks)
        const n = Number(v.split(/\s+/)[0]);
        if (v && Number.isFinite(n)) found.cursorBlink = n !== 0;
        else said(e, "not a number");
        break;
      }
      default: {
        const m = /^color(\d{1,3})$/.exec(e.key);
        if (!m) break;
        const n = Number(m[1]);
        const c = kittyColor(v);
        if (n < 16 && c) found.palette[n] = c;
        else if (!c) said(e, "wat reads hex colours only");
      }
    }
  }
  if (family) {
    // `font_family JetBrains Mono`, or kitty's newer `font_family family="JetBrains Mono" style=…`
    const named = /^family=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(family.value);
    const name = named ? (named[1] ?? named[2] ?? named[3] ?? "") : family.value;
    if (/^(auto|monospace)$/i.test(name)) said(family, "kitty picks the font");
    else if (fontName(name)) found.fontFamily = fontName(name);
    else said(family, "a name wat can't use");
  }
  return found;
}
