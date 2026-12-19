import assert from "node:assert/strict";
import { test } from "node:test";
import { keyNames, terminalKey, type KeyLike } from "./keys";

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
});

test("Cmd+Shift+T reopens the tab closed last on a Mac; elsewhere Ctrl+Shift+T stays the new tab", () => {
  assert.deepEqual(terminalKey(k("T", "ms"), true), { do: "reopen" });
  assert.deepEqual(terminalKey(k("t", "ms"), true), { do: "reopen" });
  assert.equal(terminalKey(k("T", "mcs"), true), null);
  assert.equal(terminalKey(k("T", "mas"), true), null);
  assert.deepEqual(terminalKey(k("T", "cs"), false), { do: "new-tab" });
  assert.equal(keyNames(true).reopen, "⌘⇧T");
  assert.equal(keyNames(false).reopen, null);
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

test("the palette: Cmd+P on a Mac, Ctrl+Shift+P elsewhere, so plain Ctrl+P stays the shell's", () => {
  assert.deepEqual(terminalKey(k("p", "m"), true), { do: "palette" });
  assert.deepEqual(terminalKey(k("P", "cs"), false), { do: "palette" });
  // (the shell's: the line before)
  assert.equal(terminalKey(k("p", "c"), true), null);
  assert.equal(terminalKey(k("p", "c"), false), null);
  // (and nothing near it)
  assert.equal(terminalKey(k("P", "ms"), true), null);
  assert.equal(terminalKey(k("p", "ma"), true), null);
  assert.equal(terminalKey(k("p", "mc"), true), null);
  assert.equal(terminalKey(k("p", "m"), false), null);
  assert.equal(terminalKey(k("P", "csa"), false), null);
  assert.equal(terminalKey(k("P", "ms"), false), null);
  assert.equal(terminalKey(k("p", "a"), false), null);
});

test("Cmd+K and the page's own keys (copy, paste, select all, clear, zoom) are not the window's: the page keeps them", () => {
  for (const key of ["k", "c", "v", "a", "=", "+", "-", "0"]) assert.equal(terminalKey(k(key, "m"), true), null, `cmd+${key}`);
  for (const key of ["C", "V", "A", "+", "=", "K"]) assert.equal(terminalKey(k(key, "cs"), false), null, `ctrl+shift+${key}`);
  for (const key of ["k", "=", "-", "0"]) assert.equal(terminalKey(k(key, "c"), false), null, `ctrl+${key}`);
});

test("each of the window's keys is written once, and none is another's", () => {
  for (const mac of [true, false]) {
    const names = Object.values(keyNames(mac));
    assert.equal(new Set(names).size, names.length, names.join(" "));
  }
  assert.equal(keyNames(true).palette, "⌘P");
  assert.equal(keyNames(false).palette, "Ctrl+Shift+P");
});

test("plain typing, and the shell's own keys, are nobody's but the shell's", () => {
  for (const mac of [true, false]) {
    for (const key of ["a", "1", "Tab", "Enter", "Escape", "ArrowUp", ".", "t", "w"]) assert.equal(terminalKey(k(key), mac), null, key);
    for (const key of ["c", "d", "z", "l", "r", "a", "e", "k", "u", "p", "n"]) assert.equal(terminalKey(k(key, "c"), mac), null, `ctrl+${key}`);
    assert.equal(terminalKey(k("Tab", "s"), mac), null);
    assert.equal(terminalKey(k("1", "a"), mac), null);
  }
});

test("panes: Cmd+D right and Cmd+Shift+D down on a Mac; Ctrl+Shift+O and Ctrl+Shift+E elsewhere, so Ctrl+O and Ctrl+E stay the shell's", () => {
  assert.deepEqual(terminalKey(k("d", "m"), true), { do: "split", dir: "right" });
  assert.deepEqual(terminalKey(k("D", "ms"), true), { do: "split", dir: "down" });
  assert.equal(terminalKey(k("d", "c"), true), null);
  assert.deepEqual(terminalKey(k("O", "cs"), false), { do: "split", dir: "right" });
  assert.deepEqual(terminalKey(k("E", "cs"), false), { do: "split", dir: "down" });
  for (const key of ["o", "e", "d"]) assert.equal(terminalKey(k(key, "c"), false), null, key);
  assert.equal(terminalKey(k("D", "cs"), false), null);
});

test("moving between panes: Cmd+Option+arrow on a Mac, Ctrl+Alt+arrow elsewhere; a plain arrow is the shell's", () => {
  assert.deepEqual(terminalKey(k("ArrowRight", "ma"), true), { do: "pane", dir: "right" });
  assert.deepEqual(terminalKey(k("ArrowUp", "ma"), true), { do: "pane", dir: "up" });
  assert.deepEqual(terminalKey(k("ArrowLeft", "ca"), false), { do: "pane", dir: "left" });
  assert.deepEqual(terminalKey(k("ArrowDown", "ca"), false), { do: "pane", dir: "down" });
  for (const mods of ["", "a", "c", "m", "s", "mas", "cas"]) {
    assert.equal(terminalKey(k("ArrowLeft", mods), true)?.do === "pane" && !(mods === "ma"), false, `mac ${mods}`);
    assert.equal(terminalKey(k("ArrowLeft", mods), false)?.do === "pane" && !(mods === "ca"), false, `other ${mods}`);
  }
  assert.equal(terminalKey(k("ArrowLeft", "ca"), true), null);
  assert.equal(terminalKey(k("ArrowLeft", "ma"), false), null);
});

test("find: Cmd+F on a Mac with Cmd+G and Cmd+Shift+G for the next and previous match; Ctrl+Shift+F elsewhere, so Ctrl+F stays the shell's", () => {
  assert.deepEqual(terminalKey(k("f", "m"), true), { do: "find" });
  assert.deepEqual(terminalKey(k("g", "m"), true), { do: "find-next", by: 1 });
  assert.deepEqual(terminalKey(k("G", "ms"), true), { do: "find-next", by: -1 });
  assert.deepEqual(terminalKey(k("F", "cs"), false), { do: "find" });
  // (the shell's: a letter forward, and the bell)
  for (const mac of [true, false]) for (const key of ["f", "g"]) assert.equal(terminalKey(k(key, "c"), mac), null, `${mac} ctrl+${key}`);
  // (and nothing near it)
  assert.equal(terminalKey(k("F", "ms"), true), null);
  assert.equal(terminalKey(k("f", "ma"), true), null);
  assert.equal(terminalKey(k("g", "m"), false), null);
  assert.equal(terminalKey(k("G", "cs"), false), null);
  assert.equal(terminalKey(k("F", "csa"), false), null);
  assert.equal(keyNames(true).find, "⌘F");
  assert.equal(keyNames(false).find, "Ctrl+Shift+F");
});
