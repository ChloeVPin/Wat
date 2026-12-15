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
  assert.equal(DEFAULT_PREFS.checkClones, true);
  assert.deepEqual(terminalPrefs({ terminal: { checkClones: false } }), { ...DEFAULT_PREFS, checkClones: false });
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

test("finish alerts are on, after ten seconds, unless the config says otherwise", () => {
  assert.equal(DEFAULT_PREFS.notify, true);
  assert.equal(DEFAULT_PREFS.notifyAfterSec, 10);
  assert.equal(terminalPrefs({ terminal: { notify: false } }).notify, false);
  assert.equal(terminalPrefs({ terminal: { notifyAfterSec: 45 } }).notifyAfterSec, 45);
});

test("the wait is whole seconds between one second and an hour, whatever the file says", () => {
  const after = (v: unknown) => terminalPrefs({ terminal: { notifyAfterSec: v } }).notifyAfterSec;
  assert.equal(after(0), 1);
  assert.equal(after(-30), 1);
  assert.equal(after(2.6), 3);
  assert.equal(after(1e9), 3600);
  assert.equal(after("30"), 10);
  assert.equal(after(NaN), 10);
  assert.equal(after(Infinity), 10);
  assert.equal(withTerminalPrefs({}, { notifyAfterSec: 120 }).terminal.notifyAfterSec, 120);
  assert.equal(withTerminalPrefs({}, { notifyAfterSec: "120" }).terminal.notifyAfterSec, 10);
  assert.equal(withTerminalPrefs({}, { notify: false }).terminal.notify, false);
});

test("the agent guard waits 60 seconds for an answer, between 5 and 300 whatever the file says", () => {
  const wait = (v: unknown) => terminalPrefs({ terminal: { guardTimeoutSec: v } }).guardTimeoutSec;
  assert.equal(DEFAULT_PREFS.guardTimeoutSec, 60);
  assert.equal(wait(0), 5);
  assert.equal(wait(1e6), 300);
  assert.equal(wait("90"), 60);
  assert.equal(wait(90.4), 90);
  assert.equal(withTerminalPrefs({}, { guardTimeoutSec: 120 }).terminal.guardTimeoutSec, 120);
});

test("share cards go to Downloads unless the switch says to ask; anything but a boolean is the default", () => {
  assert.equal(DEFAULT_PREFS.shareAsk, false);
  assert.equal(terminalPrefs({ terminal: { shareAsk: true } }).shareAsk, true);
  assert.equal(terminalPrefs({ terminal: { shareAsk: "yes" } }).shareAsk, false);
  assert.equal(withTerminalPrefs({ hotkey: "Alt+Space" }, { shareAsk: true }).terminal.shareAsk, true);
  assert.equal(withTerminalPrefs({}, { shareAsk: 1 }).terminal.shareAsk, false);
});
