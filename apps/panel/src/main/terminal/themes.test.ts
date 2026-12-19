import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, hexColor, THEME_IDS } from "./prefs";
import { contrast, dimOf, lookOf, luminance, mix, themeOf, THEMES, WAT_THEME } from "./themes";

test("every preset has a name, its two colours, a cursor and all 16 palette colours, in hex", () => {
  assert.deepEqual(THEMES.map((t) => t.id), [...THEME_IDS]);
  for (const t of THEMES) {
    assert.ok(t.name, t.id);
    for (const c of [t.background, t.foreground, t.cursor, t.cursorAccent, ...t.palette]) assert.equal(hexColor(c), c, `${t.id}: ${c}`);
    assert.equal(t.palette.length, 16, t.id);
    assert.ok(/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(t.selection), t.id);
    // a light theme says so, and only a light one (its window buttons are drawn dark)
    assert.equal(t.light, luminance(t.background) > 0.4, t.id);
  }
});

test("wat's own ink is the default, and what an unknown theme falls back to", () => {
  assert.equal(themeOf(DEFAULT_PREFS), WAT_THEME);
  assert.equal(WAT_THEME.background, "#141413");
  assert.equal(WAT_THEME.cursor, "#ffc928");
  assert.equal(themeOf({ theme: "nope", colors: null }), WAT_THEME);
  assert.equal(themeOf({ theme: "dracula", colors: null }).background, "#282a36");
});

test("Ghostty's colours are a theme of their own, with what they leave out filled in", () => {
  const palette = THEMES[1]!.palette;
  const t = themeOf({ theme: "custom", colors: { background: "#fafafa", foreground: "#202020", cursor: null, selection: null, palette } });
  assert.equal(t.id, "custom");
  assert.equal(t.cursor, "#202020");
  assert.equal(t.selection, mix("#202020", "#fafafa", 0.28));
  assert.equal(t.light, true);
  assert.deepEqual(t.palette, palette);
  assert.notEqual(t.palette, palette);
  // custom without colours is wat's
  assert.equal(themeOf({ theme: "custom", colors: null }), WAT_THEME);
});

test("the look: opacity only counts where the window can show it", () => {
  const p = { ...DEFAULT_PREFS, opacity: 70, theme: "nord" };
  assert.equal(lookOf(p, true).opacity, 0.7);
  assert.equal(lookOf(p, false).opacity, 1);
  assert.equal(lookOf(p, false).asked, 70);
  assert.equal(lookOf(p, true).theme.id, "nord");
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
});

test("dim words read at 4.5:1 or better in every preset, on the background and on the palette's box", () => {
  for (const t of THEMES) {
    const dim = dimOf(t.foreground, t.background);
    // (a theme whose own foreground reads under that gets its foreground, the best it has)
    if (contrast(t.foreground, t.background) < 4.5) assert.equal(dim, t.foreground, t.id);
    else {
      assert.ok(contrast(dim, t.background) >= 4.5, `${t.id}: ${dim} on ${t.background}`);
      assert.ok(contrast(dim, mix(t.foreground, t.background, 0.09)) >= 4.5, `${t.id}: ${dim} on its tip`);
    }
  }
  // still dimmer than the words themselves where there is room
  assert.equal(dimOf("#d8dee9", "#2e3440") !== "#d8dee9", true);
  assert.equal(contrast("#000000", "#ffffff"), 21);
});
