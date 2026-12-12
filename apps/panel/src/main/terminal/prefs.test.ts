import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, terminalPrefs, withTerminalPrefs } from "./prefs";

test("no config, or a broken one, is the defaults", () => {
  for (const c of [undefined, null, 3, "x", {}, { terminal: null }, { terminal: [] }, { terminal: "on" }]) assert.deepEqual(terminalPrefs(c), DEFAULT_PREFS);
});

test("fields of the wrong type fall back one by one", () => {
  assert.deepEqual(terminalPrefs({ terminal: { freshStart: "yes", autoCatch: 0, drawAhead: null } }), DEFAULT_PREFS);
  assert.deepEqual(terminalPrefs({ terminal: { autoCatch: false, drawAhead: "no" } }), { ...DEFAULT_PREFS, autoCatch: false });
  assert.equal(DEFAULT_PREFS.autoCatch, true);
  assert.equal(DEFAULT_PREFS.drawAhead, true);
  assert.equal(terminalPrefs({ terminal: { freshStart: true } }).freshStart, true);
});

test("changing a setting keeps the rest of the config, and ignores keys that aren't settings", () => {
  const next = withTerminalPrefs({ hotkey: "Alt+Space", model: "m" }, { freshStart: true, evil: 1, __proto__: { x: 1 } });
  assert.equal(next.hotkey, "Alt+Space");
  assert.equal(next.model, "m");
  assert.deepEqual(next.terminal, { ...DEFAULT_PREFS, freshStart: true });
  assert.deepEqual(withTerminalPrefs(next, { freshStart: "no" }).terminal, { ...DEFAULT_PREFS, freshStart: true });
  assert.deepEqual(withTerminalPrefs(next, null).terminal, next.terminal);
});
