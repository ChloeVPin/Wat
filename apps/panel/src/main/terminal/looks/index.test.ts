import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, termColors, terminalPrefs, withTerminalPrefs } from "../prefs";
import { themeOf } from "../themes";
import { emptyFound, lookPatch } from "./found";
import { looksHere, readLook, readLooks } from "./index";

const HOME = "/Users/ana";
const CONFIGS: Record<string, string> = {
  [`${HOME}/.config/ghostty/config`]: "font-size = 12",
  [`${HOME}/.config/kitty/kitty.conf`]: "font_size 13",
  [`${HOME}/.alacritty.toml`]: "[font]\nsize = 14",
  [`${HOME}/.wezterm.lua`]: "return { font_size = 15 }",
};
const PLIST = '<plist version="1.0"><dict><key>New Bookmarks</key><array><dict><key>Normal Font</key><string>Menlo-Regular 16</string></dict></array></dict></plist>';

test("every terminal whose config is here, Ghostty first; iTerm2 on a Mac only", async () => {
  const files = { home: HOME, env: {}, read: (f: string) => CONFIGS[f] ?? null, plist: async () => PLIST };
  const mac = await readLooks({ ...files, platform: "darwin" });
  assert.deepEqual(mac.map((l) => [l.id, l.name, l.found.fontSize]), [["ghostty", "Ghostty", 12], ["iterm2", "iTerm2", 16], ["kitty", "kitty", 13], ["alacritty", "Alacritty", 14], ["wezterm", "WezTerm", 15]]);
  const linux = await readLooks({ ...files, platform: "linux" });
  assert.deepEqual(linux.map((l) => l.id), ["ghostty", "kitty", "alacritty", "wezterm"]);
  assert.deepEqual(await readLooks({ ...files, platform: "linux", read: () => null }), []);
});

test("which terminals are here is asked by the files' names only, and one is read when asked for", async () => {
  const asked: string[] = [];
  const has = (f: string) => (asked.push(f), f in CONFIGS);
  assert.deepEqual(looksHere({ home: HOME, env: {}, platform: "darwin", has: (f) => has(f) || f.endsWith("com.googlecode.iterm2.plist") }).map((l) => l.id), ["ghostty", "iterm2", "kitty", "alacritty", "wezterm"]);
  assert.deepEqual(looksHere({ home: HOME, env: {}, platform: "linux", has }).map((l) => [l.id, l.name]), [["ghostty", "Ghostty"], ["kitty", "kitty"], ["alacritty", "Alacritty"], ["wezterm", "WezTerm"]]);
  assert.ok(asked.every((f) => f.startsWith(HOME + "/")), "only places under home were asked about");
  const read: string[] = [];
  const files = { home: HOME, env: {}, platform: "linux", read: (f: string) => (read.push(f), CONFIGS[f] ?? null) };
  assert.equal((await readLook("kitty", files))?.found.fontSize, 13);
  assert.ok(read.every((f) => f.includes("kitty")), "only kitty's files were read");
  assert.equal(await readLook("toString", files), null);
  assert.equal(await readLook("iterm2", files), null);
});

test("a reader that fails is left out, the others still listed", async () => {
  const read = (f: string) => {
    if (f.includes("kitty")) throw new Error("EACCES");
    return CONFIGS[f] ?? null;
  };
  const looks = await readLooks({ home: HOME, env: {}, platform: "darwin", read, plist: async () => Promise.reject(new Error("plutil")) });
  assert.deepEqual(looks.map((l) => l.id), ["ghostty", "alacritty", "wezterm"]);
});

test("the colours keep the name of the terminal they came from; an old config's are Ghostty's", () => {
  const f = { ...emptyFound("kitty"), background: "#000000" };
  const saved = withTerminalPrefs({}, lookPatch(f)).terminal;
  assert.equal(saved.colors?.from, "kitty");
  assert.equal(themeOf(saved).name, "kitty");
  const old = terminalPrefs({ terminal: { theme: "custom", colors: { ...saved.colors, from: undefined } } });
  assert.equal(themeOf(old).name, "Ghostty");
  assert.equal(termColors({ ...saved.colors, from: "toString" })?.from, undefined);
  assert.equal(termColors({ ...saved.colors, from: "evil" })?.from, undefined);
});

test("a theme wat has, named: that preset; with colours over it, its colours filling what they leave", () => {
  const only = { ...emptyFound("wezterm"), preset: "nord" };
  assert.deepEqual(lookPatch(only), { theme: "nord" });
  const over = { ...only, background: "#000000", palette: { 1: "#ff0000" } };
  const p = lookPatch(over, { ...DEFAULT_PREFS, theme: "dracula" });
  const nord = themeOf({ theme: "nord", colors: null });
  assert.equal(p.theme, "custom");
  assert.equal(p.colors?.background, "#000000");
  assert.equal(p.colors?.foreground, nord.foreground);
  assert.equal(p.colors?.cursor, nord.cursor);
  assert.equal(p.colors?.palette[1], "#ff0000");
  assert.equal(p.colors?.palette[2], nord.palette[2]);
});
