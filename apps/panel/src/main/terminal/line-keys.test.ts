import assert from "node:assert/strict";
import { test } from "node:test";
import type { KeyLike } from "./keys";
import { lineKey } from "./line-keys";

const k = (key: string, mods = ""): KeyLike => ({ key, ctrlKey: mods.includes("c"), metaKey: mods.includes("m"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });

test("on a Mac, Cmd+Left and Cmd+Right go to the start and the end of the line, Cmd+Backspace deletes back to its start", () => {
  assert.equal(lineKey(k("ArrowLeft", "m"), true), "\x01");
  assert.equal(lineKey(k("ArrowRight", "m"), true), "\x05");
  assert.equal(lineKey(k("Backspace", "m"), true), "\x15");
});

test("on a Mac, Option+Left and Option+Right move a word back and forward, as Ghostty sends them", () => {
  assert.equal(lineKey(k("ArrowLeft", "a"), true), "\x1bb");
  assert.equal(lineKey(k("ArrowRight", "a"), true), "\x1bf");
});

test("with any other key held as well, or none, the key is xterm's as before", () => {
  for (const key of ["ArrowLeft", "ArrowRight", "Backspace"]) {
    // (Cmd+Option+arrow moves between panes: keys.ts)
    for (const mods of ["", "s", "c", "ms", "mc", "ma", "as", "ac", "mas"]) assert.equal(lineKey(k(key, mods), true), null, `${mods}+${key}`);
  }
  // (Option+Backspace already deletes a word back in every shell)
  assert.equal(lineKey(k("Backspace", "a"), true), null);
  for (const key of ["ArrowUp", "ArrowDown", "Delete", "Home", "a", "Enter"]) {
    assert.equal(lineKey(k(key, "m"), true), null, `cmd+${key}`);
    assert.equal(lineKey(k(key, "a"), true), null, `option+${key}`);
  }
});

test("while a word is being composed (an input method), the keys are the input method's", () => {
  assert.equal(lineKey({ ...k("ArrowLeft", "a"), isComposing: true }, true), null);
  assert.equal(lineKey({ ...k("ArrowLeft", "m"), isComposing: true }, true), null);
});

test("elsewhere the keys are left as they are", () => {
  for (const key of ["ArrowLeft", "ArrowRight", "Backspace"]) {
    for (const mods of ["m", "a", "c", "ca", "cs", ""]) assert.equal(lineKey(k(key, mods), false), null, `${mods}+${key}`);
  }
});
