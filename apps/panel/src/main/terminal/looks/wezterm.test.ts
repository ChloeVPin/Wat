import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { withTerminalPrefs } from "../prefs";
import { lookPatch } from "./found";
import { luaAssignments, luaLiteral, luaTokens } from "./lua";
import { presetNamed, readWezTerm, weztermFiles } from "./wezterm";

const HOME = "/home/ana";
const DOT = `${HOME}/.wezterm.lua`;
const fake = (files: Record<string, string>, env: Record<string, string> = {}) => {
  const asked: string[] = [];
  return { asked, files: { home: HOME, platform: "linux", env, read: (f: string) => (asked.push(f), files[f] ?? null) } };
};
const read = (lua: string) => readWezTerm(fake({ [DOT]: lua }).files)!;

// A wezterm.lua as people write them now: config_builder, then plain assignments.
const REAL = `-- Pull in the wezterm API
local wezterm = require 'wezterm'
local act = wezterm.action

-- This will hold the configuration.
local config = wezterm.config_builder()

config.color_scheme = 'Tokyo Night'
config.font = wezterm.font_with_fallback {
  { family = 'JetBrains Mono', weight = 'Medium' },
  'Symbols Nerd Font Mono',
}
config.font_size = 13.0
config.window_background_opacity = 0.85
config.macos_window_background_blur = 20
config.default_cursor_style = 'BlinkingBar'
config.window_frame = { font_size = 11.0 }
config.keys = {
  { key = 'd', mods = 'CMD', action = act.SplitHorizontal { domain = 'CurrentPaneDomain' } },
}

wezterm.on('gui-startup', function(cmd)
  config.font_size = 20
end)

return config
`;

test("Lua's words: strings of every kind, long strings and comments, numbers, names", () => {
  const toks = luaTokens(`a = "x\\ty\\65" -- c\nb = [==[long ]] string]==] --[[ block\ncomment ]] c = 0x10 d = .5 e = 'it\\'s' f = "no end\ng = 1`);
  assert.deepEqual(
    toks.filter((t) => t.t !== "op").map((t) => [t.t, t.t === "num" ? t.n : t.v]),
    [["name", "a"], ["str", "x\tyA"], ["name", "b"], ["str", "long ]] string"], ["name", "c"], ["num", 16], ["name", "d"], ["num", 0.5], ["name", "e"], ["str", "it's"], ["name", "f"], ["bad", '"no end'], ["name", "g"], ["num", 1]],
  );
  assert.equal(toks.find((t) => t.v === "g")!.line, 4);
});

test("a literal is a literal only when nothing carries on from it", () => {
  const lit = (s: string) => luaLiteral(luaTokens(s), 0)?.value;
  assert.equal(lit("14"), 14);
  assert.equal(lit("-2.5"), -2.5);
  assert.equal(lit("'x'"), "x");
  assert.equal(lit("true"), true);
  assert.equal(lit("14 * 2"), undefined);
  assert.equal(lit("'a' .. b"), undefined);
  assert.equal(lit("x"), undefined);
  assert.equal(lit("14 or 12"), undefined);
  assert.deepEqual(lit("wezterm.font 'Fira Code'"), { kind: "font", fn: "font", args: ["Fira Code"] });
  assert.deepEqual(lit("wezterm.font('A', { weight = 'Bold' })"), { kind: "font", fn: "font", args: ["A", { kind: "table", list: [], keys: new Map([["weight", "Bold"]]) }] });
  assert.equal(lit("wezterm.font(name)"), undefined);
  assert.equal(lit("wezterm.color.get_builtin_schemes()"), undefined);
  assert.equal(lit("{ 'a', b }"), undefined);
});

test("the file: $WEZTERM_CONFIG_FILE, ~/.wezterm.lua, then XDG's; the first there is read", () => {
  assert.deepEqual(weztermFiles({ home: HOME, env: {} }), [DOT, `${HOME}/.config/wezterm/wezterm.lua`]);
  assert.deepEqual(weztermFiles({ home: HOME, env: { WEZTERM_CONFIG_FILE: "/w.lua", XDG_CONFIG_HOME: "/x" } }), ["/w.lua", DOT, "/x/wezterm/wezterm.lua", `${HOME}/.config/wezterm/wezterm.lua`]);
  const xdg = fake({ [`${HOME}/.config/wezterm/wezterm.lua`]: "return { font_size = 9 }" });
  assert.equal(readWezTerm(xdg.files)?.files[0], "~/.config/wezterm/wezterm.lua");
  assert.equal(readWezTerm(fake({}).files), null);
});

test("a real wezterm.lua: the scheme wat has, the first font, size, opacity, blur, cursor; nothing from inside a function", () => {
  const f = read(REAL);
  assert.equal(f.from, "wezterm");
  assert.deepEqual(f.files, ["~/.wezterm.lua"]);
  assert.deepEqual(f.theme, { name: "Tokyo Night", found: true });
  assert.equal(f.preset, "tokyo-night");
  assert.equal(f.fontFamily, "JetBrains Mono");
  // (window_frame's font_size is the tab bar's, not the terminal's; the 20 in the event handler isn't read)
  assert.equal(f.fontSize, 13);
  assert.equal(f.opacity, 85);
  assert.equal(f.blur, true);
  assert.equal(f.cursorStyle, "bar");
  assert.equal(f.cursorBlink, true);
  assert.deepEqual(f.skipped, ["font_size = 20 (set inside a function, loop or if; not read)"]);
  assert.deepEqual(Object.keys(f).sort(), ["blur", "cursorBlink", "cursorStyle", "files", "fontFamily", "fontSize", "from", "opacity", "palette", "preset", "skipped", "theme"].sort());
  // a scheme wat has and no colours of its own: that preset, not colours of its own
  const patch = lookPatch(f);
  assert.equal(patch.theme, "tokyo-night");
  assert.equal(patch.colors, undefined);
  assert.equal(withTerminalPrefs({}, patch).terminal.theme, "tokyo-night");
});

test("the returned-table style, with literal colours over a scheme", () => {
  const f = read(`local wezterm = require("wezterm")
return {
  color_scheme = "Gruvbox Dark",
  font = wezterm.font("Fira Code", { weight = "Regular" }),
  font_size = 12,
  default_cursor_style = "SteadyUnderline",
  colors = {
    foreground = "#ebdbb2",
    background = "#1d2021",
    cursor_bg = "#fe8019",
    selection_bg = "#504945",
    ansi = { "#282828", "#cc241d", "#98971a", "#d79921", "#458588", "#b16286", "#689d6a", "#a89984" },
    brights = { "#928374", "#fb4934" },
    tab_bar = { background = "#000000" },
  },
}`);
  assert.equal(f.preset, "gruvbox-dark");
  assert.equal(f.fontFamily, "Fira Code");
  assert.equal(f.fontSize, 12);
  assert.equal(f.cursorStyle, "underline");
  assert.equal(f.cursorBlink, false);
  assert.equal(f.background, "#1d2021");
  assert.equal(f.cursor, "#fe8019");
  assert.equal(f.palette[1], "#cc241d");
  assert.equal(f.palette[9], "#fb4934");
  assert.equal(f.palette[10], undefined);
  // the colours given over the scheme's, the rest the scheme's (wat's Gruvbox Dark)
  const patch = lookPatch(f);
  assert.equal(patch.theme, "custom");
  assert.equal(patch.colors?.background, "#1d2021");
  assert.equal(patch.colors?.palette[10], "#b8bb26");
  assert.equal(patch.colors?.selection, "#504945");
  assert.equal(patch.colors?.from, "wezterm");
});

test("scheme names: wat's themes by any of their usual spellings; one wat doesn't have is said", () => {
  for (const [name, id] of [["Dracula", "dracula"], ["Dracula (Official)", "dracula"], ["nord", "nord"], ["GruvboxDark", "gruvbox-dark"], ["Catppuccin Mocha", "catppuccin-mocha"], ["tokyonight", "tokyo-night"], ["tokyonight_night", "tokyo-night"], ["Tokyo Night (Gogh)", "tokyo-night"], ["Solarized Light", "solarized-light"], ["Solarized (light) (terminal.sexy)", "solarized-light"]] as const) {
    assert.equal(presetNamed(name)?.id, id, name);
  }
  for (const name of ["Dracula+", "Tokyo Night Storm", "Solarized Dark", "Catppuccin Latte", "", "  "]) assert.equal(presetNamed(name), null, name);
  const f = read("local config = {}\nconfig.color_scheme = 'Dracula'\nconfig.color_scheme = 'Batman'\nreturn config");
  assert.equal(f.theme, null);
  assert.equal(f.preset, undefined);
  assert.deepEqual(f.skipped, ["color_scheme = 'Batman' (not a theme wat has)"]);
  assert.deepEqual(lookPatch(f), {});
});

test("the Lua is never run: calls, variables and ifs are said as not read, and nothing they'd do happens", () => {
  const marker = path.join(os.tmpdir(), `wat-wezterm-${process.pid}-${Date.now()}`);
  const f = read(`local wezterm = require 'wezterm'
os.execute('touch ${marker}')
io.open('${marker}', 'w')
local size = 14
local config = wezterm.config_builder()
config.font_size = size
config.window_background_opacity = tonumber(os.getenv('OPACITY'))
config.font = wezterm.font(os.execute('touch ${marker}'))
config.color_scheme = wezterm.gui.get_appearance():find('Dark') and 'Nord' or 'Solarized Light'
if wezterm.target_triple == 'aarch64-apple-darwin' then
  config.font_size = 15
end
for _, s in ipairs({ 1, 2 }) do config.font_size = s end
config.default_cursor_style = "BlinkingBlock" .. ""
config.colors = { foreground = '#ffffff', background = bg }
config.colors.background = '#000000'
config.default_cursor_style = 'Wobbly'
return config`);
  assert.ok(!fs.existsSync(marker));
  assert.equal(f.fontSize, undefined);
  assert.equal(f.opacity, undefined);
  assert.equal(f.fontFamily, undefined);
  assert.equal(f.theme, null);
  assert.equal(f.cursorStyle, undefined);
  assert.equal(f.foreground, undefined);
  assert.deepEqual(f.skipped, [
    "font_size = size (worked out by the Lua; not read)",
    "window_background_opacity = tonumber(os.getenv('OPACITY')) (worked out by the Lua; not read)",
    `font = ${`wezterm.font(os.execute('touch ${marker}'))`.slice(0, 60)} (worked out by the Lua; not read)`,
    // (a value is cut at 60 characters)
    "color_scheme = wezterm.gui.get_appearance():find('Dark') and 'Nord' or 'Sol (worked out by the Lua; not read)",
    "font_size = 15 (set inside a function, loop or if; not read)",
    "font_size = s end (set inside a function, loop or if; not read)",
    'default_cursor_style = "BlinkingBlock" .. "" (worked out by the Lua; not read)',
    "colors = { foreground = '#ffffff', background = bg } (worked out by the Lua; not read)",
    "default_cursor_style = 'Wobbly' (not a cursor wat has)",
  ]);
  assert.deepEqual(lookPatch(f), {});
});

test("broken Lua doesn't throw: an unended string, an unended table, stray ends", () => {
  assert.doesNotThrow(() => read("config.font_size = 'oops\nconfig.colors = { ansi = { '#000000',\nend end until }}}\n" + "{".repeat(3000)));
  const f = read("config.font_size = 'oops\nconfig.font_size = 11\nreturn config");
  assert.equal(f.fontSize, 11);
  assert.deepEqual(f.skipped, ["font_size = 'oops (worked out by the Lua; not read)"]);
  assert.deepEqual(luaAssignments("x = {", new Set(["x"])), []);
});
