import assert from "node:assert/strict";
import { test } from "node:test";
import { parseToml } from "./toml";

const flat = (text: string) => Object.fromEntries(parseToml(text).entries.map((e) => [e.key, e.value]));

test("tables, dotted tables and dotted keys give each value its whole key", () => {
  const t = flat(`
# a comment
title = "x" # after a value too
[window]
opacity = 0.9
padding.x = 4
[colors.primary]
background = "#1e1e2e"
[ "font" . normal ]
family = 'JetBrains Mono'
`);
  assert.deepEqual(t, { title: "x", "window.opacity": 0.9, "window.padding.x": 4, "colors.primary.background": "#1e1e2e", "font.normal.family": "JetBrains Mono" });
});

test("strings: escapes in \"…\", none in '…', and both three-quoted kinds over lines", () => {
  const t = flat(['a = "tab\\there \\"q\\" \\u00e9 \\U0001F986"', "b = 'C:\\path\\no escape'", 'c = """', "one", 'two \\', '   three"""', "d = '''", "raw \\n", "'''", "e = 1"].join("\n"));
  assert.equal(t.a, 'tab\there "q" é 🦆');
  assert.equal(t.b, "C:\\path\\no escape");
  assert.equal(t.c, "one\ntwo three");
  assert.equal(t.d, "raw \\n\n");
  assert.equal(t.e, 1);
});

test("numbers, booleans, arrays over lines with comments, inline tables spread into keys", () => {
  const t = flat(`
n = [ 1, -2, +3.5, 1_000, 0x1F, 0o17, 0b101, 6e2, -inf ]
yes = true
no = false
import = [
  "~/.config/alacritty/themes/tokyo-night.toml", # the theme
  'local.toml',
]
cursor = { style = { shape = "Beam", blinking = "On" }, thickness = 0.2 }
empty = {}
`);
  assert.deepEqual(t.n, [1, -2, 3.5, 1000, 31, 15, 5, 600, -Infinity]);
  assert.equal(t.yes, true);
  assert.equal(t.no, false);
  assert.deepEqual(t.import, ["~/.config/alacritty/themes/tokyo-night.toml", "local.toml"]);
  assert.equal(t["cursor.style.shape"], "Beam");
  assert.equal(t["cursor.style.blinking"], "On");
  assert.equal(t["cursor.thickness"], 0.2);
  assert.ok(!("empty" in t));
});

test("arrays of tables are passed over, with every key under them, until the next table", () => {
  const t = flat(`
[[keyboard.bindings]]
key = "N"
mods = "Control|Shift"
action = "CreateNewWindow"
[[keyboard.bindings]]
key = "Q"
[font]
size = 12
`);
  assert.deepEqual(t, { "font.size": 12 });
});

test("what isn't TOML wat reads is skipped and said, never thrown; reading goes on at the next line", () => {
  const { entries, skipped } = parseToml(
    [
      "[colors.primary]",
      "background = #000000",
      'foreground = "unterminated',
      "when = 1979-05-27",
      "x = 1 2",
      "y = nope",
      "= 3",
      "[broken",
      "z = [1, 2",
      "after = 'ok'",
      'w = """never ends',
    ].join("\n"),
  );
  assert.deepEqual(entries.map((e) => [e.key, e.value]), [["colors.primary.after", "ok"]]);
  assert.deepEqual(
    skipped.map((s) => [s.line, s.text, s.why]),
    [
      [2, "background = #000000", "not a value wat reads"],
      [3, 'foreground = "unterminated', "a string runs past its line"],
      [4, "when = 1979-05-27", "not a value wat reads"],
      [5, "x = 1 2", "more after the value"],
      [6, "y = nope", "not a value wat reads"],
      [7, "= 3", "not a key"],
      [8, "[broken", "not a table's name"],
      [9, "z = [1, 2", "not a list"],
      [11, 'w = """never ends', 'a """ string with no end'],
    ],
  );
});

test("odd input doesn't throw: deep nesting, a stray bracket, binary, keys that name Object's own", () => {
  assert.doesNotThrow(() => parseToml("a = " + "[".repeat(5000) + "]".repeat(5000)));
  assert.equal(parseToml("a = " + "[".repeat(5000)).skipped.length, 1);
  assert.doesNotThrow(() => parseToml("\u0000\u0001\uffff]]]\r\n[[[\n"));
  const t = flat('__proto__ = "x"\nconstructor.prototype = 1\n[__proto__]\npolluted = true');
  assert.equal(t.__proto__, "x");
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(parseToml("a = 1\r\nb = 2\r\n").entries.map((e) => e.value), [1, 2]);
});
