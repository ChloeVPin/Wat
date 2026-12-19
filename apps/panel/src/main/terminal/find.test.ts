import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, FIND_YELLOW, findColors, findCount, findSeed } from "./find";
import { luminance, THEMES, WAT_THEME } from "./themes";

const hex = /^#[0-9a-f]{6}$/;
// (a light and a dark theme another terminal could bring: the colours are the person's)
const BROUGHT = [
  { name: "paper", background: "#ffffff", foreground: "#333333" },
  { name: "midnight", background: "#000000", foreground: "#c0c0c0" },
  { name: "grey on grey", background: "#3a3a3a", foreground: "#9a9a9a" },
];

test("every theme's matches are yellow, and its text still reads on them", () => {
  for (const t of [...THEMES, ...BROUGHT]) {
    const c = findColors(t);
    const name = "id" in t ? String(t.id) : t.name;
    for (const v of [c.matchBackground, c.matchBorder, c.activeMatchBackground, c.activeMatchBorder, c.active.background, c.active.foreground]) assert.match(v, hex, name);
    // (yellow: more red and green than blue, and moved toward the yellow from the background)
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.matchBackground.slice(i, i + 2), 16)) as [number, number, number];
    const [br, bg, bb] = [1, 3, 5].map((i) => parseInt(t.background.slice(i, i + 2), 16)) as [number, number, number];
    assert.ok(r - b > br - bb && g - b > bg - bb, `${name}: ${c.matchBackground} on ${t.background}`);
    const own = contrast(t.foreground, t.background);
    assert.ok(contrast(t.foreground, c.matchBackground) >= Math.min(4.5, own * 0.8) - 0.01, `${name}: ${t.foreground} on ${c.matchBackground}`);
  }
});

test("the match in front is the duck's yellow with wat's ink on it, in every theme: stronger than the rest", () => {
  for (const t of [...THEMES, ...BROUGHT]) {
    const c = findColors(t);
    assert.equal(c.active.background, FIND_YELLOW);
    assert.equal(c.activeMatchBackground, FIND_YELLOW);
    assert.ok(contrast(c.active.foreground, c.active.background) >= 7);
    // (further from the background than the other matches are)
    assert.ok(contrast(c.active.background, t.background) > contrast(c.matchBackground, t.background) || luminance(t.background) > 0.4);
  }
});

test("on a light background the lines round the matches are the darker yellow, which shows there", () => {
  const solarized = THEMES.find((t) => t.light)!;
  assert.equal(findColors(solarized).matchBorder, "#e0a800");
  assert.notEqual(findColors(WAT_THEME).matchBorder, "#e0a800");
  assert.ok(contrast(findColors(solarized).matchBorder, solarized.background) > contrast(FIND_YELLOW, solarized.background));
});

test("the count: nothing while the field is empty, then which match of how many", () => {
  assert.equal(findCount("", { resultIndex: 2, resultCount: 12 }, 1000), "");
  assert.equal(findCount("npm", { resultIndex: 2, resultCount: 12 }, 1000), "3 of 12");
  assert.equal(findCount("npm", { resultIndex: 0, resultCount: 1 }, 1000), "1 of 1");
  assert.equal(findCount("npm", { resultIndex: -1, resultCount: 0 }, 1000), "No matches");
  assert.equal(findCount("npm", null, 1000), "No matches");
  // (the addon stops counting at its limit)
  assert.equal(findCount("e", { resultIndex: 4, resultCount: 1000 }, 1000), "5 of 1000+");
  assert.equal(findCount("e", { resultIndex: -1, resultCount: 1000 }, 1000), "1000+ matches");
});

test("a selection fills the field with its first line that has something on it", () => {
  assert.equal(findSeed("npm ERR!"), "npm ERR!");
  assert.equal(findSeed("  ENOENT  "), "ENOENT");
  assert.equal(findSeed("\n\nfirst line\nsecond"), "first line");
  assert.equal(findSeed("a\r\nb"), "a");
  assert.equal(findSeed("   \n "), "");
  assert.equal(findSeed("x".repeat(500)).length, 200);
});
