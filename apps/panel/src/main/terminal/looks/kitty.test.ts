import assert from "node:assert/strict";
import { test } from "node:test";
import { withTerminalPrefs } from "../prefs";
import { lookPatch } from "./found";
import { kittyColor, kittyFiles, parseKitty, readKitty } from "./kitty";

const HOME = "/home/ana";
const CONF = `${HOME}/.config/kitty/kitty.conf`;
const fake = (files: Record<string, string>, platform = "linux", env: Record<string, string> = {}) => {
  const asked: string[] = [];
  return { asked, files: { home: HOME, platform, env, read: (f: string) => (asked.push(f), files[f] ?? null) } };
};

// A kitty.conf as people write them: comments, aligned values, a theme kitten's include.
const REAL = `# vim:fileencoding=utf-8:foldmethod=marker

#: Fonts {{{
font_family      JetBrains Mono
bold_font        auto
font_size        13.5
#: }}}

#: Cursor customization {{{
cursor_shape     beam
cursor_blink_interval 0
#: }}}

background_opacity 0.92
background_blur 20
window_padding_width 6
map ctrl+shift+t new_tab_with_cwd

# BEGIN_KITTY_THEME
# Tokyo Night
include current-theme.conf
# END_KITTY_THEME
`;
const THEME = `## name: Tokyo Night
background #1a1b26
foreground #c0caf5
selection_background #283457
cursor #c0caf5
color0 #15161e
color1 #f7768e
color8 #414868
color15 #c0caf5
color16 #ff9e64
`;

test("kitty's syntax: a key, spaces, the rest is its value; # lines are comments", () => {
  assert.deepEqual(parseKitty("# c\n\nfont_family   Fira Code  \n  color1 #ff0000\nNotAKey x\nalone\n").map((e) => [e.key, e.value]), [["font_family", "Fira Code"], ["color1", "#ff0000"], ["alone", ""]]);
  assert.equal(kittyColor("#abc"), "#aabbcc");
  assert.equal(kittyColor("rgb:ff/80/00"), "#ff8000");
  assert.equal(kittyColor("rgb:f/8/0"), "#ff8800");
  assert.equal(kittyColor("rgb:ffff/0000/8080"), "#ff0080");
  assert.equal(kittyColor("navy"), null);
  assert.equal(kittyColor("none"), null);
});

test("the file: $KITTY_CONFIG_DIRECTORY's, then XDG's, then on macOS Library/Preferences'", () => {
  assert.deepEqual(kittyFiles({ home: HOME, platform: "linux", env: {} }), [CONF]);
  assert.deepEqual(kittyFiles({ home: HOME, platform: "linux", env: { XDG_CONFIG_HOME: "/x", KITTY_CONFIG_DIRECTORY: "/k" } }), ["/k/kitty.conf", "/x/kitty/kitty.conf"]);
  assert.deepEqual(kittyFiles({ home: HOME, platform: "darwin", env: { KITTY_CONFIG_DIRECTORY: "rel" } }), [CONF, `${HOME}/Library/Preferences/kitty/kitty.conf`]);
});

test("no kitty.conf: nothing found", () => {
  assert.equal(readKitty(fake({}).files), null);
});

test("a real kitty.conf, with its theme include: colours, palette, font, size, opacity, blur, cursor", () => {
  const { files } = fake({ [CONF]: REAL, [`${HOME}/.config/kitty/current-theme.conf`]: THEME });
  const f = readKitty(files)!;
  assert.deepEqual(f.files, ["~/.config/kitty/kitty.conf", "~/.config/kitty/current-theme.conf"]);
  assert.equal(f.from, "kitty");
  assert.equal(f.background, "#1a1b26");
  assert.equal(f.foreground, "#c0caf5");
  assert.equal(f.selection, "#283457");
  assert.equal(f.cursor, "#c0caf5");
  assert.deepEqual(f.palette, { 0: "#15161e", 1: "#f7768e", 8: "#414868", 15: "#c0caf5" });
  assert.equal(f.fontFamily, "JetBrains Mono");
  assert.equal(f.fontSize, 13.5);
  assert.equal(f.opacity, 92);
  assert.equal(f.blur, true);
  assert.equal(f.cursorStyle, "bar");
  assert.equal(f.cursorBlink, false);
  assert.deepEqual(f.skipped, []);
  // and nothing it didn't say: only the fields of a look, and only those set
  assert.deepEqual(Object.keys(f).sort(), ["background", "blur", "cursor", "cursorBlink", "cursorStyle", "files", "fontFamily", "fontSize", "foreground", "from", "opacity", "palette", "selection", "skipped", "theme"].sort());
  const saved = withTerminalPrefs({}, lookPatch(f)).terminal;
  assert.equal(saved.theme, "custom");
  assert.equal(saved.colors?.from, "kitty");
  assert.equal(saved.colors?.palette[1], "#f7768e");
  assert.equal(saved.cursorStyle, "bar");
  assert.equal(saved.opacity, 92);
});

test("includes: relative to the file, ~ and ${VAR} expanded, once each, depth-limited; geninclude never run", () => {
  const dir = `${HOME}/.config/kitty`;
  const { files, asked } = fake(
    {
      [CONF]: [
        "include colors/one.conf",
        "include ~/dotfiles/kitty-${KITTY_OS}.conf",
        "include ${NOPE}/x.conf",
        "include missing.conf",
        "include kitty.conf",
        "geninclude generate.py",
        "globinclude kitty.d/*.conf",
        "envinclude KITTY_CONF_*",
        "font_size 12",
      ].join("\n"),
      [`${dir}/colors/one.conf`]: "background #000000\ninclude ../deep1.conf",
      [`${dir}/deep1.conf`]: "include deep2.conf\ncolor2 #00ff00",
      [`${dir}/deep2.conf`]: "include deep3.conf",
      [`${dir}/deep3.conf`]: "include deep4.conf\ncolor3 #ffff00",
      [`${dir}/deep4.conf`]: "color4 #0000ff",
      [`${HOME}/dotfiles/kitty-linux.conf`]: "foreground #eeeeee",
    },
    "linux",
  );
  const f = readKitty(files)!;
  assert.equal(f.background, "#000000");
  assert.equal(f.foreground, "#eeeeee");
  assert.equal(f.palette[2], "#00ff00");
  assert.equal(f.palette[3], "#ffff00");
  // (an include five deep is past the limit)
  assert.equal(f.palette[4], undefined);
  assert.equal(f.fontSize, 12);
  assert.equal(asked.filter((a) => a === CONF).length, 1);
  assert.ok(!asked.some((a) => a.includes("generate.py") || a.includes("kitty.d")));
  assert.deepEqual(f.skipped, [
    "include ${NOPE}/x.conf (names a variable that isn't set)",
    "include missing.conf (not there)",
    "geninclude generate.py (runs a program; wat doesn't)",
    "globinclude kitty.d/*.conf (not read)",
    "envinclude KITTY_CONF_* (not read)",
  ]);
});

test("values wat can't use are said, not taken; later lines win; odd lines don't throw", () => {
  const f = readKitty(
    fake({
      [CONF]: [
        "background navy",
        "cursor none",
        "font_size 11",
        "font_size big",
        "cursor_shape block",
        "cursor_shape hollow",
        "cursor_blink_interval 0.5 ease-in-out",
        "color1 #zzzzzz",
        "color200 #123456",
        "background_opacity lots",
        'font_family family="Iosevka Term" style=Medium',
        "\u0000\u0001 garbage",
        "{{{ }}}",
        "=",
      ].join("\n"),
    }).files,
  )!;
  assert.equal(f.background, undefined);
  assert.equal(f.cursor, undefined);
  assert.equal(f.fontSize, 11);
  assert.equal(f.cursorStyle, "block");
  assert.equal(f.cursorBlink, true);
  assert.equal(f.fontFamily, "Iosevka Term");
  assert.deepEqual(f.palette, {});
  assert.deepEqual(f.skipped, [
    "background navy (wat reads hex colours only)",
    "cursor none (wat reads hex colours only)",
    "font_size big (not a size)",
    "cursor_shape hollow (not a cursor wat has)",
    "color1 #zzzzzz (wat reads hex colours only)",
    "background_opacity lots (not a number)",
  ]);
  const auto = readKitty(fake({ [CONF]: "font_family auto" }).files)!;
  assert.deepEqual(auto.skipped, ["font_family auto (kitty picks the font)"]);
  const bad = readKitty(fake({ [CONF]: "font_family Bad;Font{}" }).files)!;
  assert.deepEqual(bad.skipped, ["font_family Bad;Font{} (a name wat can't use)"]);
  assert.deepEqual(lookPatch(readKitty(fake({ [CONF]: "# nothing\n" }).files)!), {});
});
