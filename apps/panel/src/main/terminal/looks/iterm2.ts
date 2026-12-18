/**
 * "Use my iTerm2 settings" (macOS): iTerm2's preferences, ~/Library/Preferences/com.googlecode.iterm2.plist,
 * read only. The file is usually a binary plist: macOS's own `plutil` turns it into XML text for
 * wat (ipc.ts; `files.plist` here, so tests never run it), and plist.ts reads that.
 *
 * The profile read is the default one: the "New Bookmarks" entry whose "Guid" is the file's
 * "Default Bookmark Guid", else the first. Colours are taken as their numbers say, whatever colour
 * space they were picked in. Dynamic profiles and light/dark colour pairs aren't read.
 */
import path from "node:path";
import { fontName } from "../prefs";
import { emptyFound, percent, shownPath, skipper, type LookFiles, type LookFound } from "./found";
import { parsePlist, type PlistDict, type PlistValue } from "./plist";

export const iterm2File = (home: string) => path.join(home, "Library", "Preferences", "com.googlecode.iterm2.plist");

const isDict = (v: PlistValue | undefined): v is PlistDict => v instanceof Map;
const COLOURS = { "Background Color": "background", "Foreground Color": "foreground", "Cursor Color": "cursor", "Selection Color": "selection" } as const;
/** iTerm2's cursor types, by number. */
const CURSORS = ["underline", "bar", "block"] as const;
/** The style a PostScript name ends with, after its last `-`: Regular, Bold, SemiBoldItalic… */
const STYLE = /-(?:Regular|Bold|Italic|Oblique|Light|Medium|Thin|Semi|Demi|Extra|Ultra|Black|Heavy|Book|Retina|Roman|Normal|Text|Condensed)+$/i;
/** Words a split would cut that are one word in a family's name. */
const WHOLE = ["JetBrains", "DejaVu", "MesloLG", "0xProto", "PragmataPro"];

/** An iTerm2 colour: a dict of Red, Green and Blue Components from 0 to 1. */
export function iterm2Color(v: PlistValue | undefined): string | null {
  if (!isDict(v)) return null;
  const parts = ["Red", "Green", "Blue"].map((c) => v.get(`${c} Component`));
  if (!parts.every((p) => typeof p === "number" && Number.isFinite(p))) return null;
  return "#" + parts.map((p) => Math.round(Math.min(1, Math.max(0, p as number)) * 255).toString(16).padStart(2, "0")).join("");
}

/**
 * A font family from a PostScript name, as well as it can be: JetBrainsMono-Regular is
 * "JetBrains Mono", SFMono-Regular "SF Mono", MesloLGSNF-Regular "MesloLGS NF".
 */
export function familyOf(ps: string): string {
  let s = ps.replace(STYLE, "").replace(/([a-z])(PS)?MT$/, "$1").replace(/-/g, " ");
  s = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  for (const w of WHOLE) s = s.replace(new RegExp(w.replace(/([a-z0-9])([A-Z])/g, "$1 $2"), "g"), w);
  // (a Nerd Font's NF, run on to the name before it)
  return s.replace(/([A-Z]{2,})NF\b/g, "$1 NF").replace(/\s+/g, " ").trim();
}

/** The default profile in iTerm2's preferences, and its name. */
export function defaultProfile(root: PlistValue | undefined): PlistDict | null {
  if (!isDict(root)) return null;
  const list = root.get("New Bookmarks");
  if (!Array.isArray(list)) return null;
  const profiles = list.filter(isDict);
  const guid = root.get("Default Bookmark Guid");
  return profiles.find((p) => typeof guid === "string" && p.get("Guid") === guid) ?? profiles[0] ?? null;
}

/** What a profile sets that wat's terminal has too. */
export function iterm2Found(root: PlistValue | undefined, file: string): LookFound {
  const found = emptyFound("iterm2");
  found.files.push(file);
  const skip = skipper(found);
  const profile = defaultProfile(root);
  if (!profile) {
    skip("", path.basename(file), root === undefined ? "not a plist wat could read" : "no profile in it");
    return found;
  }
  const name = profile.get("Name");
  if (typeof name === "string" && name) found.profile = name.slice(0, 60);
  const said = (key: string, value: string, why: string) => skip(`"${key}" = `, value, why);

  for (const [key, k] of Object.entries(COLOURS)) {
    if (!profile.has(key)) continue;
    const c = iterm2Color(profile.get(key));
    if (c) found[k] = c;
    else said(key, "…", "not a colour");
  }
  for (let n = 0; n < 16; n++) {
    const key = `Ansi ${n} Color`;
    if (!profile.has(key)) continue;
    const c = iterm2Color(profile.get(key));
    if (c) found.palette[n] = c;
    else said(key, "…", "not a colour");
  }

  const font = profile.get("Normal Font");
  if (typeof font === "string") {
    const m = /^(\S+)\s+(\d+(?:\.\d+)?)$/.exec(font.trim());
    const family = m ? familyOf(m[1]!) : "";
    if (m && Number(m[2]) > 0) found.fontSize = Number(m[2]);
    if (family && fontName(family)) found.fontFamily = fontName(family);
    else said("Normal Font", font, m ? "a name wat can't use" : "not a font and size");
  }
  const t = profile.get("Transparency");
  if (typeof t === "number" && Number.isFinite(t)) found.opacity = percent(1 - t);
  const blur = profile.get("Blur");
  if (typeof blur === "boolean") found.blur = blur;
  const cursor = profile.get("Cursor Type");
  if (typeof cursor === "number" && CURSORS[cursor]) found.cursorStyle = CURSORS[cursor];
  else if (cursor !== undefined) said("Cursor Type", String(cursor), "not a cursor wat has");
  const blink = profile.get("Blinking Cursor");
  if (typeof blink === "boolean") found.cursorBlink = blink;
  return found;
}

/** Read iTerm2's preferences (macOS only, through `files.plist`). Null: not a Mac, or no such file. */
export async function readITerm2(files: LookFiles): Promise<LookFound | null> {
  if (files.platform !== "darwin" || !files.plist) return null;
  const file = iterm2File(files.home);
  const xml = await files.plist(file);
  if (xml === null) return null;
  return iterm2Found(parsePlist(xml), shownPath(files.home, file));
}
