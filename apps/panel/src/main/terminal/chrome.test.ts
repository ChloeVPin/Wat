import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { barHeight, chromeKind, dockOverlay, dockTop, lightsAt, overlayOf, PANEL_PAPER, seeThrough, SOLO, STRIP, windowChrome } from "./chrome";
import { DEFAULT_PREFS } from "./prefs";

test("no title bar anywhere: macOS keeps its traffic lights, Linux and Windows get Electron's buttons in the terminal's colours", () => {
  const mac = windowChrome("darwin", DEFAULT_PREFS).options;
  assert.equal(mac.titleBarStyle, "hidden");
  assert.deepEqual(mac.trafficLightPosition, lightsAt(SOLO.mac));
  assert.equal(mac.titleBarOverlay, undefined);
  for (const platform of ["linux", "win32"]) {
    const o = windowChrome(platform, { ...DEFAULT_PREFS, theme: "dracula" }).options;
    assert.equal(o.titleBarStyle, "hidden");
    assert.deepEqual(o.titleBarOverlay, { color: "#282a36", symbolColor: "#f8f8f2", height: STRIP });
    assert.equal(o.backgroundColor, "#282a36");
    assert.equal(o.transparent, undefined);
  }
  assert.equal(windowChrome("linux", DEFAULT_PREFS).options.roundedCorners, false);
  assert.equal(chromeKind("darwin"), "mac");
  assert.equal(chromeKind("linux"), "overlay");
});

test("a see-through background: a transparent window where it must be, vibrancy for blur on macOS, acrylic on Windows", () => {
  const clear = { ...DEFAULT_PREFS, opacity: 80 };
  assert.equal(windowChrome("linux", clear).transparent, true);
  assert.equal(windowChrome("linux", clear).options.backgroundColor, "#00000000");
  assert.equal(windowChrome("win32", clear).transparent, false);
  assert.equal(windowChrome("win32", clear).options.backgroundMaterial, "acrylic");
  assert.equal(windowChrome("darwin", clear).transparent, true);
  // the window's buttons stay solid, in the theme's colour (the page keeps the band under them solid)
  assert.deepEqual(windowChrome("linux", clear).options.titleBarOverlay, overlayOf({ background: "#141413", foreground: "#e9e7dd" }));
  const blurred = windowChrome("darwin", { ...clear, blur: true });
  assert.equal(blurred.transparent, false);
  assert.equal(blurred.options.vibrancy, "under-window");
  // solid: an ordinary window, in the theme's colour
  for (const p of ["darwin", "linux", "win32"]) assert.equal(windowChrome(p, DEFAULT_PREFS).transparent, false);
  // what can change without the window opening again
  assert.equal(seeThrough("linux", false, clear), false);
  assert.equal(seeThrough("linux", true, clear), true);
  assert.equal(seeThrough("darwin", false, { blur: true }), true);
  assert.equal(seeThrough("darwin", false, { blur: false }), false);
  assert.equal(seeThrough("win32", false, clear), true);
});

test("the bar: the tab strip with tabs, a slim band with one, nothing in full screen", () => {
  assert.equal(barHeight("mac", 2, false), STRIP);
  assert.equal(barHeight("mac", 1, false), SOLO.mac);
  assert.equal(barHeight("mac", 1, true), 0);
  assert.equal(barHeight("mac", 3, true), STRIP);
  assert.equal(barHeight("overlay", 1, false), STRIP);
  assert.equal(barHeight("overlay", 1, true), 0);
  assert.ok(SOLO.mac < STRIP);
});

test("the traffic lights are centred on the bar; the panel opens under Linux's and Windows' window buttons", () => {
  assert.equal(lightsAt(STRIP).y, 9);
  assert.equal(lightsAt(SOLO.mac).y, 6);
  assert.equal(lightsAt(0).y, 6);
  assert.equal(dockTop("overlay", false), STRIP);
  assert.equal(dockTop("overlay", true), 0);
  assert.equal(dockTop("mac", false), 0);
});

test("above the panel's view, its paper carries on to the top: the panel's own colours, by day and at night", () => {
  const root = path.resolve(__dirname, "../../../../..");
  const styles = fs.readFileSync(path.join(root, "packages/library/src/styles.css"), "utf8");
  const night = styles.indexOf('[data-theme="dark"] {');
  const token = (name: string, dark: boolean) => {
    const from = dark ? night : 0;
    const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`).exec(styles.slice(from));
    return m?.[1];
  };
  assert.ok(night > 0);
  assert.deepEqual(PANEL_PAPER.light, { background: token("paper", false), foreground: token("ink", false) });
  assert.deepEqual(PANEL_PAPER.dark, { background: token("paper", true), foreground: token("ink", true) });
  // the window's buttons sit on that paper while the panel is open
  assert.deepEqual(dockOverlay(false), { color: "#fbfaf6", symbolColor: "#262a33", height: STRIP });
  assert.deepEqual(dockOverlay(true), { color: "#1d2027", symbolColor: "#ecebe4", height: STRIP });
  // terminal.css draws the same paper and grid lines as the panel
  const css = fs.readFileSync(path.join(root, "apps/panel/src/renderer/terminal.css"), "utf8");
  const cap = css.slice(css.indexOf("#dock-cap {"));
  for (const dark of [false, true]) {
    assert.ok(cap.includes(token("paper", dark)!), `paper ${dark ? "at night" : "by day"}`);
    assert.ok(cap.includes(token("paper-line", dark)!), `grid ${dark ? "at night" : "by day"}`);
  }
});
