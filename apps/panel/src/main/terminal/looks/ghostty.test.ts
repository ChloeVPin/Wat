import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { lookPatch } from "./found";
import { configFiles, ghosttyColor, parseGhostty, readGhostty, themeFiles, themeName } from "./ghostty";
import { DEFAULT_PREFS, terminalPrefs, withTerminalPrefs } from "../prefs";
import { WAT_THEME } from "../themes";

const HOME = "/home/ana";
const fake = (files: Record<string, string>, platform = "linux", env: Record<string, string> = {}) => {
  const asked: string[] = [];
  return { asked, files: { home: HOME, platform, env, read: (f: string) => (asked.push(f), files[f] ?? null) } };
};

test("Ghostty's syntax: key = value, # comments, quotes, and a # in a value is the value", () => {
  const e = parseGhostty('# a comment\n\nbackground = #282c34\nfont-family="Fira Code"\n  palette = 1=#ff0000  \nnot a line\n=x\nkey-only =\n');
  assert.deepEqual(e.map((x) => [x.key, x.value]), [["background", "#282c34"], ["font-family", "Fira Code"], ["palette", "1=#ff0000"], ["key-only", ""]]);
  assert.equal(ghosttyColor("282c34"), "#282c34");
  assert.equal(ghosttyColor("#ABC"), "#aabbcc");
  assert.equal(ghosttyColor("navy"), null);
});

test("the files: XDG's ghostty/config first, then on macOS Application Support's; each also as config.ghostty", () => {
  assert.deepEqual(configFiles({ home: HOME, platform: "linux", env: {} }), [`${HOME}/.config/ghostty/config`, `${HOME}/.config/ghostty/config.ghostty`]);
  assert.deepEqual(configFiles({ home: HOME, platform: "linux", env: { XDG_CONFIG_HOME: "/x" } })[0], "/x/ghostty/config");
  assert.deepEqual(configFiles({ home: HOME, platform: "linux", env: { XDG_CONFIG_HOME: "rel" } })[0], `${HOME}/.config/ghostty/config`);
  const mac = configFiles({ home: HOME, platform: "darwin", env: {} });
  assert.equal(mac.length, 4);
  assert.equal(mac[2], `${HOME}/Library/Application Support/com.mitchellh.ghostty/config`);
});

test("no Ghostty config: nothing found, nothing changed", () => {
  const { files } = fake({});
  assert.equal(readGhostty(files), null);
});

test("what wat takes from a config: colours, palette, cursor, font, size, opacity, blur, cursor style", () => {
  const { files } = fake({
    [`${HOME}/.config/ghostty/config`]: [
      "background = 1d1f21", "foreground = #c5c8c6", "cursor-color = #ffcc00", "selection-background = #373b41",
      "palette = 0=#1d1f21", "palette = 9=#cc6666", "palette = 200=#123456", "palette = 3=mauve",
      "font-family = ", "font-family = Old Font", "font-family =", "font-family = JetBrainsMono Nerd Font", "font-family = Symbols Nerd Font",
      "font-size = 14.5", "background-opacity = 0.85", "background-blur = true", "cursor-style = bar", "cursor-style-blink = true",
      "window-padding-x = 8", "keybind = ctrl+a=select_all",
    ].join("\n"),
  });
  const f = readGhostty(files)!;
  assert.deepEqual(f.files, ["~/.config/ghostty/config"]);
  assert.equal(f.background, "#1d1f21");
  assert.equal(f.foreground, "#c5c8c6");
  assert.equal(f.cursor, "#ffcc00");
  assert.equal(f.selection, "#373b41");
  assert.deepEqual(f.palette, { 0: "#1d1f21", 9: "#cc6666" });
  assert.equal(f.fontFamily, "JetBrainsMono Nerd Font");
  assert.equal(f.fontSize, 14.5);
  assert.equal(f.opacity, 85);
  assert.equal(f.blur, true);
  assert.equal(f.cursorStyle, "bar");
  assert.equal(f.cursorBlink, true);
  assert.deepEqual(f.skipped, ["palette = 3=mauve (not a colour)"]);
  // and what it changes: those, and nothing else; the palette's other 14 are what the terminal had
  const patch = lookPatch(f);
  assert.equal(patch.theme, "custom");
  assert.equal(patch.colors?.palette[9], "#cc6666");
  assert.equal(patch.colors?.palette[1], WAT_THEME.palette[1]);
  assert.equal(patch.opacity, 85);
  const saved = withTerminalPrefs({ terminal: { notify: false } }, patch).terminal;
  assert.equal(saved.theme, "custom");
  assert.equal(saved.colors?.background, "#1d1f21");
  assert.equal(saved.fontFamily, "JetBrainsMono Nerd Font");
  assert.equal(saved.fontSize, 14.5);
  assert.equal(saved.cursorStyle, "bar");
  assert.equal(saved.notify, false);
});

test("a theme's colours, under the config's own; light:/dark: picks one; a missing theme is said", () => {
  const theme = `${HOME}/.config/ghostty/themes/Night Owl`;
  const { files, asked } = fake({
    [`${HOME}/.config/ghostty/config`]: "theme = light:Day,dark:Night Owl\nforeground = #eeeeee\n",
    [theme]: "background = #011627\nforeground = #d6deeb\npalette = 4=#82aaff\ntheme = loops\nconfig-file = /etc/passwd\n",
  });
  const f = readGhostty(files)!;
  assert.deepEqual(f.theme, { name: "Night Owl", found: true });
  assert.equal(f.background, "#011627");
  assert.equal(f.foreground, "#eeeeee");
  assert.equal(f.palette[4], "#82aaff");
  // (a theme file's own includes are not followed)
  assert.ok(!asked.includes("/etc/passwd"));
  assert.equal(themeName("light:Day,dark:Night", false), "Day");
  assert.equal(themeName("Builtin Dark", true), "Builtin Dark");
  const gone = readGhostty(fake({ [`${HOME}/.config/ghostty/config`]: "theme = Nowhere\nfont-size = 12" }).files)!;
  assert.deepEqual(gone.theme, { name: "Nowhere", found: false });
  assert.equal(lookPatch(gone).theme, undefined);
  assert.equal(lookPatch(gone).fontSize, 12);
});

test("theme files are looked for in the themes folders only: a name can't climb out of them", () => {
  const env = { HOME };
  assert.deepEqual(themeFiles("../../.ssh/id_rsa", { home: HOME, platform: "linux", env }), []);
  assert.deepEqual(themeFiles("a/b", { home: HOME, platform: "linux", env }), []);
  assert.deepEqual(themeFiles(".hidden", { home: HOME, platform: "linux", env }), []);
  const linux = themeFiles("Nord", { home: HOME, platform: "linux", env: {} });
  assert.equal(linux[0], `${HOME}/.config/ghostty/themes/Nord`);
  assert.ok(linux.includes("/usr/share/ghostty/themes/Nord"));
  const mac = themeFiles("Nord", { home: HOME, platform: "darwin", env: {} });
  assert.ok(mac.includes("/Applications/Ghostty.app/Contents/Resources/ghostty/themes/Nord"));
  assert.ok(mac.every((f) => path.basename(f) === "Nord"));
});

test("config-file includes are followed, relative to the file, once each, and a missing optional one is fine", () => {
  const dir = `${HOME}/.config/ghostty`;
  const { files, asked } = fake({
    [`${dir}/config`]: "config-file = colors\nconfig-file = ?local\nconfig-file = missing\nconfig-file = config\nfont-size = 11",
    [`${dir}/colors`]: "background = #000000\nconfig-file = colors",
  });
  const f = readGhostty(files)!;
  assert.deepEqual(f.files, ["~/.config/ghostty/config", "~/.config/ghostty/colors"]);
  assert.equal(f.background, "#000000");
  assert.equal(f.fontSize, 11);
  assert.deepEqual(f.skipped, ["config-file = ~/.config/ghostty/missing (not there)"]);
  assert.equal(asked.filter((a) => a === `${dir}/colors`).length, 1);
});

test("macOS: the Application Support config is read after XDG's, and wins", () => {
  const { files } = fake({ [`${HOME}/.config/ghostty/config`]: "font-size = 12\nfont-family = Menlo", [`${HOME}/Library/Application Support/com.mitchellh.ghostty/config`]: "font-size = 15" }, "darwin");
  const f = readGhostty(files)!;
  assert.equal(f.fontSize, 15);
  assert.equal(f.fontFamily, "Menlo");
  assert.equal(f.files.length, 2);
});

test("values wat can't use are said, not taken: an X11 colour name, an odd font name, a cursor wat lacks", () => {
  const f = readGhostty(fake({ [`${HOME}/.config/ghostty/config`]: 'background = navy\nfont-family = "Bad, Font"\ncursor-style = beam\nbackground-opacity = 0.1\nfont-size = big' }).files)!;
  assert.equal(f.background, undefined);
  assert.equal(f.fontFamily, undefined);
  assert.equal(f.cursorStyle, undefined);
  assert.deepEqual(f.skipped.sort(), ["background = navy (wat reads hex colours only)", "cursor-style = beam (not a cursor wat has)", "font-family = Bad, Font (a name wat can't use)", "font-size = big (not a size)"].sort());
  // 10 percent is less than wat goes: the least it takes
  assert.equal(lookPatch(f).opacity, 30);
  assert.equal(terminalPrefs({ terminal: lookPatch(f) }).opacity, 30);
  assert.deepEqual(lookPatch({ from: "ghostty", files: [], theme: null, palette: {}, skipped: [] }), {});
  assert.equal(lookPatch(f, DEFAULT_PREFS).colors, undefined);
});
