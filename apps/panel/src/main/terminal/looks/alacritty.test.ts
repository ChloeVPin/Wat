import assert from "node:assert/strict";
import { test } from "node:test";
import { withTerminalPrefs } from "../prefs";
import { WAT_THEME } from "../themes";
import { alacrittyColor, alacrittyFiles, readAlacritty } from "./alacritty";
import { lookPatch } from "./found";

const HOME = "/home/ana";
const MAIN = `${HOME}/.config/alacritty/alacritty.toml`;
const fake = (files: Record<string, string>, env: Record<string, string> = {}) => {
  const asked: string[] = [];
  return { asked, files: { home: HOME, platform: "linux", env, read: (f: string) => (asked.push(f), files[f] ?? null) } };
};

// An alacritty.toml as 0.14 writes them: a theme imported, the main file's own lines after.
const REAL = `[general]
import = [
  "~/.config/alacritty/themes/themes/catppuccin_mocha.toml",
  "local.toml", # beside this file
]
live_config_reload = true

[window]
opacity = 0.9
blur = true
padding = { x = 6, y = 6 }
decorations = "Buttonless"

[font]
size = 14.0
normal = { family = "JetBrainsMono Nerd Font", style = "Regular" }

[cursor]
style = { shape = "Beam", blinking = "On" }

[colors.primary]
background = "0x11111b"

[[keyboard.bindings]]
key = "N"
mods = "Command"
action = "CreateNewWindow"
`;
const THEME = `# Catppuccin Mocha
[colors.primary]
background = "#1e1e2e"
foreground = "#cdd6f4"
dim_foreground = "#7f849c"

[colors.cursor]
text = "#1e1e2e"
cursor = "#f5e0dc"

[colors.selection]
text = "#1e1e2e"
background = "#f5e0dc"

[colors.normal]
black = "#45475a"
red = "#f38ba8"
green = "#a6e3a1"
yellow = "#f9e2af"
blue = "#89b4fa"
magenta = "#f5c2e7"
cyan = "#94e2d5"
white = "#bac2de"

[colors.bright]
black = "#585b70"
white = "#a6adc8"
`;

test("the file: the first there of XDG's two, ~/.config's, then ~/.alacritty.toml; colours as # or 0x", () => {
  assert.deepEqual(alacrittyFiles({ home: HOME, env: {} }), [MAIN, `${HOME}/.config/alacritty.toml`, `${HOME}/.alacritty.toml`]);
  assert.deepEqual(alacrittyFiles({ home: HOME, env: { XDG_CONFIG_HOME: "/x" } }).slice(0, 3), ["/x/alacritty/alacritty.toml", "/x/alacritty.toml", MAIN]);
  assert.equal(alacrittyColor("0xAABBCC"), "#aabbcc");
  assert.equal(alacrittyColor("#abc"), "#aabbcc");
  assert.equal(alacrittyColor("CellForeground"), null);
  const home = fake({ [`${HOME}/.alacritty.toml`]: "[font]\nsize = 10" });
  assert.equal(readAlacritty(home.files)?.fontSize, 10);
  assert.deepEqual(home.asked, [MAIN, `${HOME}/.config/alacritty.toml`, `${HOME}/.alacritty.toml`]);
  assert.equal(readAlacritty(fake({}).files), null);
});

test("a real config with an imported theme: the imports first, the main file's own values win", () => {
  const { files } = fake({ [MAIN]: REAL, [`${HOME}/.config/alacritty/themes/themes/catppuccin_mocha.toml`]: THEME, [`${HOME}/.config/alacritty/local.toml`]: "[font]\nsize = 11\n[window]\nopacity = 0.5" });
  const f = readAlacritty(files)!;
  assert.deepEqual(f.files, ["~/.config/alacritty/alacritty.toml", "~/.config/alacritty/themes/themes/catppuccin_mocha.toml", "~/.config/alacritty/local.toml"]);
  assert.equal(f.from, "alacritty");
  // (the main file's 0x11111b over the theme's #1e1e2e; the theme's foreground kept)
  assert.equal(f.background, "#11111b");
  assert.equal(f.foreground, "#cdd6f4");
  assert.equal(f.cursor, "#f5e0dc");
  assert.equal(f.selection, "#f5e0dc");
  assert.deepEqual(f.palette, { 0: "#45475a", 1: "#f38ba8", 2: "#a6e3a1", 3: "#f9e2af", 4: "#89b4fa", 5: "#f5c2e7", 6: "#94e2d5", 7: "#bac2de", 8: "#585b70", 15: "#a6adc8" });
  assert.equal(f.fontSize, 14);
  assert.equal(f.fontFamily, "JetBrainsMono Nerd Font");
  assert.equal(f.opacity, 90);
  assert.equal(f.blur, true);
  assert.equal(f.cursorStyle, "bar");
  assert.equal(f.cursorBlink, true);
  assert.deepEqual(f.skipped, []);
  assert.deepEqual(Object.keys(f).sort(), ["background", "blur", "cursor", "cursorBlink", "cursorStyle", "files", "fontFamily", "fontSize", "foreground", "from", "opacity", "palette", "selection", "skipped", "theme"].sort());
  const patch = lookPatch(f);
  assert.equal(patch.colors?.palette[9], WAT_THEME.palette[9]);
  const saved = withTerminalPrefs({}, patch).terminal;
  assert.equal(saved.colors?.background, "#11111b");
  assert.equal(saved.colors?.from, "alacritty");
  assert.equal(saved.fontSize, 14);
});

test("the old top-level import; a missing one is said; a loop is read once; nesting is depth-limited", () => {
  const dir = `${HOME}/.config/alacritty`;
  const { files, asked } = fake({
    [MAIN]: 'import = ["a.toml", "/abs/b.toml", "gone.toml", "alacritty.toml"]\n[font]\nsize = 9',
    [`${dir}/a.toml`]: 'import = ["a1.toml"]\n[colors.normal]\nred = "#ff0000"',
    [`${dir}/a1.toml`]: 'general.import = ["a2.toml"]',
    [`${dir}/a2.toml`]: 'import = ["a3.toml"]',
    [`${dir}/a3.toml`]: 'import = ["a4.toml"]\n[colors.normal]\ngreen = "#00ff00"',
    [`${dir}/a4.toml`]: '[colors.normal]\nblue = "#0000ff"',
    "/abs/b.toml": '[colors.bright]\nred = "#ff8888"\n[font]\nsize = 30',
  });
  const f = readAlacritty(files)!;
  assert.equal(f.palette[1], "#ff0000");
  assert.equal(f.palette[9], "#ff8888");
  assert.equal(f.palette[2], "#00ff00");
  assert.equal(f.palette[4], undefined);
  assert.equal(f.fontSize, 9);
  assert.deepEqual(f.skipped, ['import "gone.toml" (not there)']);
  assert.equal(asked.filter((a) => a === MAIN).length, 1);
});

test("values wat can't use are said; a broken line is skipped, the rest read; Lua-like or odd text never throws", () => {
  const f = readAlacritty(
    fake({
      [MAIN]: [
        "[colors.primary]",
        'background = "navy"',
        "foreground = #ffffff",
        "[colors.cursor]",
        'cursor = "CellForeground"',
        "[font]",
        'size = "big"',
        'normal.family = "Bad;Font"',
        "[cursor]",
        'style = "Hidden"',
        "[cursor.style]",
        'blinking = "Sometimes"',
        "[window]",
        "opacity = 0.75",
        'import = "not a list"',
      ].join("\n"),
    }).files,
  )!;
  assert.equal(f.background, undefined);
  assert.equal(f.opacity, 75);
  assert.deepEqual(f.skipped, [
    "foreground = #ffffff (not a value wat reads)",
    'colors.primary.background = "navy" (wat reads hex colours only)',
    'colors.cursor.cursor = "CellForeground" (the colour of the text under it; wat needs one)',
    'font.size = "big" (not a size)',
    'font.normal.family = "Bad;Font" (a name wat can\'t use)',
    'cursor.style = "Hidden" (not a cursor wat has)',
    'cursor.style.blinking = "Sometimes" (not Never, Off, On or Always)',
  ]);
  // a plain string shape, Block, and Never: a still block
  const g = readAlacritty(fake({ [MAIN]: '[cursor]\nstyle = { blinking = "Never" }\n[cursor]\nstyle = "Block"' }).files)!;
  assert.equal(g.cursorStyle, "block");
  assert.equal(g.cursorBlink, false);
  assert.doesNotThrow(() => readAlacritty(fake({ [MAIN]: "local x = require('y')\nos.execute('rm -rf ~')\n\u0000[[[" }).files));
  assert.deepEqual(lookPatch(readAlacritty(fake({ [MAIN]: "" }).files)!), {});
});
