import assert from "node:assert/strict";
import { test } from "node:test";
import { keyNames } from "./keys";
import { menuAction, menuTemplate, type MenuLine } from "./menu";

const labels = (lines: MenuLine[]) => lines.map((l) => ("type" in l ? "-" : l.label));
const lineOf = (lines: MenuLine[], action: string) => lines.find((l) => "action" in l && l.action === action) as Extract<MenuLine, { action: string }>;

test("the lines, in order: Ask wat about this, Copy, Paste, Find, the two splits, Clear, with separators between", () => {
  for (const mac of [true, false]) assert.deepEqual(labels(menuTemplate({ mac, selection: true, about: true })), ["Ask wat about this", "-", "Copy", "Paste", "-", "Find", "Split right", "Split down", "-", "Clear"]);
});

test("Copy can be picked only with something selected, Ask only with something to ask about; every other line always can", () => {
  for (const mac of [true, false]) {
    for (const selection of [true, false]) {
      for (const about of [true, false]) {
        for (const l of menuTemplate({ mac, selection, about })) if ("action" in l) assert.equal(l.enabled, l.action === "copy" ? selection : l.action === "ask" ? about : true, `${mac} ${selection} ${about} ${l.label}`);
      }
    }
  }
});

test("each line shows the page's own key for it: Cmd on a Mac, Ctrl+Shift elsewhere", () => {
  const mac = menuTemplate({ mac: true, selection: true, about: true });
  assert.deepEqual(mac.filter((l) => "action" in l).map((l) => "action" in l && l.accelerator), ["Cmd+.", "Cmd+C", "Cmd+V", "Cmd+F", "Cmd+D", "Cmd+Shift+D", "Cmd+K"]);
  const other = menuTemplate({ mac: false, selection: true, about: true });
  assert.deepEqual(other.filter((l) => "action" in l).map((l) => "action" in l && l.accelerator), ["Ctrl+.", "Ctrl+Shift+C", "Ctrl+Shift+V", "Ctrl+Shift+F", "Ctrl+Shift+O", "Ctrl+Shift+E", null]);
});

test("the keys it shows are the ones keys.ts lists for the window", () => {
  // (the menu's accelerators are Electron's spelling of the same keys)
  const spell = (a: string) => a.replace("Cmd+Shift+", "⌘⇧").replace("Cmd+", "⌘");
  for (const mac of [true, false]) {
    const names = keyNames(mac);
    const lines = menuTemplate({ mac, selection: true, about: true });
    const shown = (action: string) => lineOf(lines, action).accelerator!;
    assert.equal(mac ? spell(shown("ask")) : shown("ask"), names.fix);
    assert.equal(mac ? spell(shown("find")) : shown("find"), names.find);
    assert.equal(mac ? spell(shown("split-right")) : shown("split-right"), names.splitRight);
    assert.equal(mac ? spell(shown("split-down")) : shown("split-down"), names.splitDown);
  }
});

test("only the menu's own actions are taken from outside it", () => {
  for (const a of ["ask", "copy", "paste", "find", "split-right", "split-down", "clear"]) assert.equal(menuAction(a), a);
  for (const a of ["Copy", "quit", "", null, 1, { action: "copy" }, "settings"]) assert.equal(menuAction(a), null);
});
