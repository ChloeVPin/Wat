import assert from "node:assert/strict";
import { test } from "node:test";
import { terminalKey, type KeyLike } from "./keys";

const k = (key: string, mods = "", code?: string): KeyLike => ({ key, code, ctrlKey: mods.includes("c"), metaKey: mods.includes("m"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });

test("on a Mac the tab keys take Cmd", () => {
  assert.deepEqual(terminalKey(k("t", "m"), true), { do: "new-tab" });
  assert.deepEqual(terminalKey(k("w", "m"), true), { do: "close-tab" });
  assert.deepEqual(terminalKey(k("3", "m"), true), { do: "tab", digit: 3 });
  assert.deepEqual(terminalKey(k("]", "ms"), true), { do: "cycle", by: 1 });
  assert.deepEqual(terminalKey(k("{", "ms"), true), { do: "cycle", by: -1 });
  assert.deepEqual(terminalKey(k("Tab", "c"), true), { do: "cycle", by: 1 });
  assert.deepEqual(terminalKey(k("Tab", "cs"), true), { do: "cycle", by: -1 });
});

test("on a Mac the shell keeps every Ctrl key", () => {
  for (const key of ["t", "w", "1", "c", "d", "r", "a", "e"]) assert.equal(terminalKey(k(key, "c"), true), null, key);
  assert.equal(terminalKey(k("t", "mc"), true), null);
  assert.equal(terminalKey(k("t", "ma"), true), null);
  assert.equal(terminalKey(k("T", "ms"), true), null);
});

test("elsewhere a new tab and closing one take Ctrl+Shift, so Ctrl+T and Ctrl+W stay the shell's", () => {
  assert.deepEqual(terminalKey(k("T", "cs"), false), { do: "new-tab" });
  assert.deepEqual(terminalKey(k("W", "cs"), false), { do: "close-tab" });
  assert.equal(terminalKey(k("t", "c"), false), null);
  assert.equal(terminalKey(k("w", "c"), false), null);
  assert.equal(terminalKey(k("t", "m"), false), null);
});

test("elsewhere Ctrl+1..9 picks a tab and Ctrl+Tab or Ctrl+PageDown cycles", () => {
  assert.deepEqual(terminalKey(k("1", "c"), false), { do: "tab", digit: 1 });
  assert.deepEqual(terminalKey(k("9", "c"), false), { do: "tab", digit: 9 });
  // (a layout where the digits need Shift still says which key it was)
  assert.deepEqual(terminalKey(k("&", "c", "Digit1"), false), { do: "tab", digit: 1 });
  assert.deepEqual(terminalKey(k("Tab", "c"), false), { do: "cycle", by: 1 });
  assert.deepEqual(terminalKey(k("Tab", "cs"), false), { do: "cycle", by: -1 });
  assert.deepEqual(terminalKey(k("PageDown", "c"), false), { do: "cycle", by: 1 });
  assert.deepEqual(terminalKey(k("PageUp", "c"), false), { do: "cycle", by: -1 });
  assert.equal(terminalKey(k("0", "c"), false), null);
  assert.equal(terminalKey(k("1", "ca"), false), null);
});

test("the fix for the last caught failure: Cmd+. on a Mac, Ctrl+. elsewhere, and nothing near it", () => {
  assert.deepEqual(terminalKey(k(".", "m"), true), { do: "fix" });
  assert.deepEqual(terminalKey(k(".", "c"), false), { do: "fix" });
  assert.equal(terminalKey(k(".", "c"), true), null);
  assert.equal(terminalKey(k(".", "m"), false), null);
  assert.equal(terminalKey(k(".", "ca"), false), null);
  assert.equal(terminalKey(k(">", "cs"), false), null);
  assert.equal(terminalKey(k(".", "a"), false), null);
});

test("plain typing, and the shell's own keys, are nobody's but the shell's", () => {
  for (const mac of [true, false]) {
    for (const key of ["a", "1", "Tab", "Enter", "Escape", "ArrowUp", ".", "t", "w"]) assert.equal(terminalKey(k(key), mac), null, key);
    for (const key of ["c", "d", "z", "l", "r", "a", "e", "k", "u"]) assert.equal(terminalKey(k(key, "c"), mac), null, `ctrl+${key}`);
    assert.equal(terminalKey(k("Tab", "s"), mac), null);
    assert.equal(terminalKey(k("1", "a"), mac), null);
  }
});
