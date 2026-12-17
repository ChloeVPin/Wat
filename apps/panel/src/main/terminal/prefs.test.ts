import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFS, fontName, hexColor, termColors, terminalPrefs, THEME_IDS, withTerminalPrefs } from "./prefs";

test("no config, or a broken one, is the defaults", () => {
  for (const c of [undefined, null, 3, "x", {}, { terminal: null }, { terminal: [] }, { terminal: "on" }]) assert.deepEqual(terminalPrefs(c), DEFAULT_PREFS);
});

test("fields of the wrong type fall back one by one", () => {
  assert.deepEqual(terminalPrefs({ terminal: { freshStart: "yes", autoCatch: 0, drawAhead: null } }), DEFAULT_PREFS);
  assert.deepEqual(terminalPrefs({ terminal: { autoCatch: false, drawAhead: "no" } }), { ...DEFAULT_PREFS, autoCatch: false });
  assert.equal(DEFAULT_PREFS.autoCatch, true);
  assert.equal(DEFAULT_PREFS.checkClones, true);
  assert.deepEqual(terminalPrefs({ terminal: { checkClones: false } }), { ...DEFAULT_PREFS, checkClones: false });
  assert.equal(DEFAULT_PREFS.checkAgents, true);
  assert.deepEqual(terminalPrefs({ terminal: { checkAgents: false } }), { ...DEFAULT_PREFS, checkAgents: false });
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

test("asking for a new version is on, unless the config says off; anything but a boolean is the default", () => {
  assert.equal(DEFAULT_PREFS.updateCheck, true);
  assert.equal(terminalPrefs({ terminal: { updateCheck: false } }).updateCheck, false);
  assert.equal(terminalPrefs({ terminal: { updateCheck: "no" } }).updateCheck, true);
  assert.equal(terminalPrefs({ terminal: { updateCheck: 0 } }).updateCheck, true);
  const off = withTerminalPrefs({ hotkey: "Alt+Space" }, { updateCheck: false });
  assert.equal(off.hotkey, "Alt+Space");
  assert.deepEqual(off.terminal, { ...DEFAULT_PREFS, updateCheck: false });
  assert.equal(withTerminalPrefs(off, { updateCheck: "on" }).terminal.updateCheck, false);
  // (what Settings shows beside it, when wat last asked, is not a setting: it never lands in the file)
  assert.equal("updateAsked" in withTerminalPrefs({}, { updateAsked: 5 }).terminal, false);
});

// ── how the terminal looks ──
test("the look starts as wat's own: solid, JetBrains Mono at 13, a still block cursor, wat's ink", () => {
  assert.equal(DEFAULT_PREFS.opacity, 100);
  assert.equal(DEFAULT_PREFS.blur, false);
  assert.equal(DEFAULT_PREFS.fontFamily, "");
  assert.equal(DEFAULT_PREFS.fontSize, 13);
  assert.equal(DEFAULT_PREFS.lineHeight, 1.3);
  assert.equal(DEFAULT_PREFS.cursorStyle, "block");
  assert.equal(DEFAULT_PREFS.cursorBlink, false);
  assert.equal(DEFAULT_PREFS.theme, "wat");
  assert.equal(DEFAULT_PREFS.colors, null);
});

test("opacity is a whole percent between 30 and 100, whatever the file says", () => {
  const o = (v: unknown) => terminalPrefs({ terminal: { opacity: v } }).opacity;
  assert.equal(o(85), 85);
  assert.equal(o(84.6), 85);
  assert.equal(o(0), 30);
  assert.equal(o(-5), 30);
  assert.equal(o(250), 100);
  assert.equal(o("80"), 100);
  assert.equal(o(NaN), 100);
  assert.equal(o(null), 100);
  assert.equal(withTerminalPrefs({}, { opacity: 70 }).terminal.opacity, 70);
  assert.equal(withTerminalPrefs({}, { opacity: "70" }).terminal.opacity, 100);
  assert.equal(terminalPrefs({ terminal: { blur: true } }).blur, true);
  assert.equal(terminalPrefs({ terminal: { blur: "yes" } }).blur, false);
});

test("a font is a family name or nothing: no quotes, commas or anything else that could leave the CSS it goes in", () => {
  const f = (v: unknown) => terminalPrefs({ terminal: { fontFamily: v } }).fontFamily;
  for (const ok of ["Fira Code", "JetBrainsMono Nerd Font", "SF Mono", "M+ 1m", "Iosevka Term SS04", "Monaspace Neon (Var)", "等距更纱黑体 SC", "0xProto"]) assert.equal(f(ok), ok);
  assert.equal(f("  Fira   Code  "), "Fira Code");
  assert.equal(f("Fira\n\tCode"), "Fira Code");
  for (const bad of ['Fira"; }', "Fira', serif", "Fira, monospace", "a{}", "x;color:red", "<b>", "-leading", " ", "x".repeat(65), 3, null, ["Fira Code"], "Fira\u0000Code", "Fira\u202eCode"]) assert.equal(f(bad), "", JSON.stringify(bad));
  assert.equal(withTerminalPrefs({}, { fontFamily: "Hack" }).terminal.fontFamily, "Hack");
  assert.equal(fontName("Hack"), "Hack");
});

test("font size takes halves between 8 and 32; line height steps of 0.05 between 1 and 2", () => {
  const s = (v: unknown) => terminalPrefs({ terminal: { fontSize: v } }).fontSize;
  assert.equal(s(14), 14);
  assert.equal(s(13.5), 13.5);
  assert.equal(s(13.3), 13.5);
  assert.equal(s(13.2), 13);
  assert.equal(s(2), 8);
  assert.equal(s(400), 32);
  assert.equal(s("14"), 13);
  const l = (v: unknown) => terminalPrefs({ terminal: { lineHeight: v } }).lineHeight;
  assert.equal(l(1.2), 1.2);
  assert.equal(l(1.17), 1.15);
  assert.equal(l(1.15), 1.15);
  assert.equal(l(0.5), 1);
  assert.equal(l(9), 2);
  assert.equal(l(Infinity), 1.3);
});

test("the cursor is a block, a bar or an underline; it blinks only when told", () => {
  for (const c of ["block", "bar", "underline"]) assert.equal(terminalPrefs({ terminal: { cursorStyle: c } }).cursorStyle, c);
  for (const c of ["beam", "Block", "", 1, null]) assert.equal(terminalPrefs({ terminal: { cursorStyle: c } }).cursorStyle, "block");
  assert.equal(terminalPrefs({ terminal: { cursorBlink: true } }).cursorBlink, true);
  assert.equal(terminalPrefs({ terminal: { cursorBlink: 1 } }).cursorBlink, false);
});

const COLORS = { background: "#1E1E2E", foreground: "#cdd6f4", cursor: "#f5e0dc", selection: null, palette: Array.from({ length: 16 }, (_, i) => `#${String(i).padStart(2, "0")}${"ab"}${"cd"}`) };

test("a theme is one of the presets, or custom when there are colours for it", () => {
  for (const id of THEME_IDS) assert.equal(terminalPrefs({ terminal: { theme: id } }).theme, id);
  assert.equal(terminalPrefs({ terminal: { theme: "monokai" } }).theme, "wat");
  assert.equal(terminalPrefs({ terminal: { theme: "custom" } }).theme, "wat");
  const custom = terminalPrefs({ terminal: { theme: "custom", colors: COLORS } });
  assert.equal(custom.theme, "custom");
  assert.equal(custom.colors?.background, "#1e1e2e");
  assert.equal(custom.colors?.selection, null);
  // another preset keeps the colours, so they can be picked again
  const next = withTerminalPrefs({ terminal: custom }, { theme: "nord" }).terminal;
  assert.equal(next.theme, "nord");
  assert.deepEqual(next.colors, custom.colors);
});

test("colours are all hex, with all 16 of the palette, or none are taken", () => {
  assert.equal(hexColor("#ABC"), "#aabbcc");
  assert.equal(hexColor(" #A1B2C3 "), "#a1b2c3");
  for (const bad of ["abc", "#abcd", "#ggg000", "red", "rgb(1,2,3)", "#12345", 0x123456, null]) assert.equal(hexColor(bad), null, String(bad));
  assert.equal(termColors({ ...COLORS, palette: COLORS.palette.slice(0, 15) }), null);
  assert.equal(termColors({ ...COLORS, palette: [...COLORS.palette.slice(0, 15), "url(x)"] }), null);
  assert.equal(termColors({ ...COLORS, background: "black" }), null);
  assert.equal(termColors({ ...COLORS, cursor: "nope" })?.cursor, null);
  assert.equal(termColors([]), null);
  assert.equal(terminalPrefs({ terminal: { colors: "x" } }).colors, null);
  assert.equal(withTerminalPrefs({}, { theme: "custom", colors: COLORS }).terminal.theme, "custom");
  assert.equal(withTerminalPrefs({ terminal: { theme: "custom", colors: COLORS } }, { colors: null }).terminal.theme, "wat");
});

test("a look change keeps every other setting", () => {
  const before = withTerminalPrefs({ hotkey: "Alt+Space" }, { notify: false, guardTimeoutSec: 90 });
  const after = withTerminalPrefs(before, { opacity: 80, fontFamily: "Hack", fontSize: 15, lineHeight: 1.2, cursorStyle: "bar", cursorBlink: true, theme: "dracula", blur: true });
  assert.equal(after.hotkey, "Alt+Space");
  assert.deepEqual(after.terminal, { ...DEFAULT_PREFS, notify: false, guardTimeoutSec: 90, opacity: 80, fontFamily: "Hack", fontSize: 15, lineHeight: 1.2, cursorStyle: "bar", cursorBlink: true, theme: "dracula", blur: true });
});
