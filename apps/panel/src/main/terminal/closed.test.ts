import assert from "node:assert/strict";
import { test } from "node:test";
import { KEEP_CLOSED, remembered, replayText, screenLines, type ClosedTab } from "./closed";

/** A screen as xterm keeps it: rows of a width, a long line wrapped over the next rows. */
const screen = (rows: { text: string; wrapped?: boolean }[], width = 10) => ({
  length: rows.length,
  getLine: (i: number) => {
    const r = rows[i];
    return r && { isWrapped: !!r.wrapped, translateToString: (trim?: boolean) => (trim ? r.text.trimEnd() : r.text.padEnd(width)) };
  },
});
const tab = (n: number): ClosedTab => ({ cwd: `/code/${n}`, title: String(n), lines: [], running: null, at: 0 });

test("the newest closed tab comes first, and only the last ten are kept", () => {
  let list: ClosedTab[] = [];
  for (let i = 1; i <= 14; i++) list = remembered(list, tab(i));
  assert.equal(list.length, KEEP_CLOSED);
  assert.deepEqual(list.map((t) => t.title), ["14", "13", "12", "11", "10", "9", "8", "7", "6", "5"]);
});

test("a line wrapped over several rows is one line again, spaces at the wrap kept", () => {
  const lines = screenLines(screen([{ text: "$ echo hel" }, { text: "lo world  ", wrapped: true }, { text: "hello worl" }, { text: "d", wrapped: true }, { text: "$" }]));
  assert.deepEqual(lines, ["$ echo hello world", "hello world", "$"]);
  const spaced = screenLines(screen([{ text: "abcdefghi " }, { text: "jkl", wrapped: true }]));
  assert.deepEqual(spaced, ["abcdefghi jkl"]);
});

test("blank rows at the end are dropped, and only the last lines are kept", () => {
  assert.deepEqual(screenLines(screen([{ text: "one" }, { text: "" }, { text: "two" }, { text: "" }, { text: "   " }])), ["one", "", "two"]);
  const many = screen(Array.from({ length: 50 }, (_, i) => ({ text: `l${i}` })));
  assert.deepEqual(screenLines(many, 3), ["l47", "l48", "l49"]);
  assert.deepEqual(screenLines(screen([])), []);
});

test("the old lines come back dimmed, and end at the start of a line", () => {
  const text = replayText({ lines: ["~/api $ npm test", "ok 12 tests", "~/api $"], running: null });
  assert.equal(text, "\x1b[2m~/api $ npm test\r\nok 12 tests\r\n~/api $\x1b[22m\r\n");
  assert.equal(replayText({ lines: [], running: null }), "");
});

test("a program that was running is named, and said not to have been started again", () => {
  const text = replayText({ lines: ["$ npm run dev", "ready on :3000"], running: "npm run dev" });
  assert.match(text, /\x1b\[2;3mnpm run dev was running when the tab closed\. It was not started again\.\x1b\[22;23m\r\n$/);
  assert.match(replayText({ lines: [], running: "" }), /A command was running when the tab closed/);
});

test("nothing of the old screen can reach the terminal as a control sequence", () => {
  const text = replayText({ lines: ["\x1b]0;evil\x07title", "\x1b[31mred\x1b[0m", "bell\x07", "c1 \x9b31m"], running: "vim\x1b[2J" });
  // only wat's own sequences: dim, italic and their ends
  const seqs = text.match(/\x1b\[[0-9;]*m/g) ?? [];
  assert.deepEqual([...new Set(seqs)].sort(), ["\x1b[22;23m", "\x1b[22m", "\x1b[2;3m", "\x1b[2m"].sort());
  assert.ok(!/[\x07\x9b]/.test(text));
  assert.ok(!text.replace(/\x1b\[[0-9;]*m/g, "").includes("\x1b"));
  assert.ok(text.includes("title") && text.includes("[31mred[0m") && text.includes("vim[2J"));
});
