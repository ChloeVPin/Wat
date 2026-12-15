import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMON_MONO, parseFcList } from "./fonts";
import { fontName } from "./prefs";

test("fontconfig's monospace list: each family once, sorted, without emoji or names wat can't take", () => {
  assert.deepEqual(parseFcList("DejaVu Sans Mono,DejaVu Sans Mono Book\nNoto Color Emoji\nFira Code\nDejaVu Sans Mono\nBad\"Name\n\n"), ["DejaVu Sans Mono", "Fira Code"]);
});

test("every suggested name is one the settings take", () => {
  for (const n of COMMON_MONO) assert.equal(fontName(n), n);
});
