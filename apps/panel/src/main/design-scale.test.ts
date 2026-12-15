// The panel's design keeps to a few values on purpose (packages/library/src/ink/ink.tsx and
// styles.css): three pens, two hands, five text sizes, three weights, one stroke length. A literal that slips in
// between them is how the look drifted before, one value at a time, so these fail on one.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const SRC = join(__dirname, "../../../../packages/library/src");
// A 1200x630 share image drawn on a canvas at its own scale, not on the panel.
const OWN_SCALE = new Set(["host/ShareCard.tsx"]);

function sources(): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".tsx")) out.push({ file: relative(SRC, p), text: readFileSync(p, "utf8") });
    }
  };
  walk(SRC);
  return out.filter((s) => !OWN_SCALE.has(s.file));
}
const hits = (re: RegExp, allow: (m: RegExpExecArray) => boolean) =>
  sources().flatMap(({ file, text }) => [...text.matchAll(re)].filter((m) => !allow(m)).map((m) => `${file}:${text.slice(0, m.index).split("\n").length}  ${m[0]}`));

test("strokes use the three pens (FINE, PEN, MARKER); only the highlighter's swipe is wider", () => {
  // 3 and up is the highlighter (SWIPE, and the small swipes inside icons)
  assert.deepEqual(hits(/strokeWidth: ?(\d+(?:\.\d+)?)\b/g, (m) => Number(m[1]) >= 3), []);
  assert.deepEqual(hits(/\bweight=\{([^{}]*\d[^{}]*)\}/g, (m) => /^\s*\d{3}\s*$/.test(m[1]!)), []);
});

test("strokes are drawn by one of two hands (STEADY, LOOSE); 0 is a flat fill, 1.3 and up the highlighter", () => {
  assert.deepEqual(hits(/roughness: ?(\d+(?:\.\d+)?)\b/g, (m) => Number(m[1]) === 0 || Number(m[1]) >= 1.3), []);
});

test("text uses the five sizes (text-note, text-label, text-body, text-section, text-title) and three weights", () => {
  // Besides the five: text-6xl, the one display size, for the big number on the disk and media
  // screens; and code set inside a sentence at 0.9em of it.
  assert.deepEqual(hits(/(?<![\w-])text-(?:\[\d+(?:\.\d+)?(?:px|rem|em)\]|xs|sm|base|lg|xl|[2-57-9]xl)(?![\w-])/g, (m) => m[0] === "text-[0.9em]"), []);
  assert.deepEqual(hits(/(?<![\w-])font-(?:thin|extralight|light|medium|extrabold|black)(?![\w-])/g, () => false), []);
});

test("drawings take the one stroke length (DRAW_MS) or a change's (CHANGE_MS); never a length of their own", () => {
  // A picture's own timing is in its delays and gaps; how long a stroke takes is the same everywhere,
  // so a screen's pace (ScenePace, seen today) can squeeze every stroke alike.
  assert.deepEqual(hits(/\bduration=\{\s*\d+\s*\}/g, () => false), []);
});
