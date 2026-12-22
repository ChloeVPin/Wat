/**
 * The terminal window's frame, or the lack of one: no title bar on any platform, the terminal's
 * own background up to the window's top edge, as in Ghostty.
 *
 * macOS: the traffic lights sit over the top-left of the terminal. The tab strip is the bar that
 * moves the window (its tabs and buttons stay clickable), and leaves the lights their room; with
 * one tab, a slim band in the terminal's own colour does that, so the first line isn't under them.
 * The lights are kept centred on whichever is there.
 *
 * Linux and Windows: the window's own buttons are drawn by Electron over the top-right corner
 * (titleBarOverlay), in the terminal's colours. They are drawn over everything in the window,
 * the panel's view included, so the bar runs the window's whole width there and the panel's view
 * opens under it: the panel's own buttons are never under the window's. Above the view the
 * terminal's page carries the panel's paper on up to the window's top edge (its grid and its
 * yellow margin rule, terminal.css #dock-cap), and while the panel is open the window's buttons
 * take the panel's colours: the panel runs from top to bottom, with the window's buttons on it.
 * They are solid, so on a see-through background the bar stays solid too.
 *
 * See-through backgrounds (prefs.ts `opacity`): Windows blurs what shows through (acrylic) and
 * changes live. macOS changes live with blur on (vibrancy); without blur, and on Linux, the
 * window has to have been created transparent, so a change from solid takes effect the next
 * time the window opens. Linux needs a compositor for it: without one the background is drawn
 * over black, darker but still solid.
 */
import type { BrowserWindowConstructorOptions } from "electron";
import type { TerminalPrefs } from "./prefs";
import { themeOf } from "./themes";

export type ChromeKind = "mac" | "overlay";
export const chromeKind = (platform: string): ChromeKind => (platform === "darwin" ? "mac" : "overlay");

/** The tab strip's height, which is also the height of the window's buttons on Linux and Windows. */
export const STRIP = 34;
/** With one tab: the band that keeps the window movable (macOS: the room the lights take). */
export const SOLO: Record<ChromeKind, number> = { mac: 28, overlay: STRIP };
/** How far from the left the tabs start on macOS: the traffic lights and a little air. */
export const LIGHTS_WIDTH = 72;
/** The height AppKit gives one traffic light. */
const LIGHT = 16;

/** The bar along the top: the tab strip with two tabs or more; with one, the slim band (none in full screen). */
export function barHeight(kind: ChromeKind, tabs: number, fullscreen: boolean): number {
  if (tabs > 1) return STRIP;
  return fullscreen ? 0 : SOLO[kind];
}

/** Where the traffic lights go (their top-left corner) for a bar this high: centred in it. */
export function lightsAt(bar: number): { x: number; y: number } {
  return { x: 13, y: Math.max(4, Math.round((Math.max(bar, SOLO.mac) - LIGHT) / 2)) };
}

/** Where the panel's view starts from the top: under the window's buttons, where they are drawn over the window. */
export function dockTop(kind: ChromeKind, fullscreen: boolean): number {
  return kind === "overlay" && !fullscreen ? STRIP : 0;
}

/**
 * The docked panel's paper and ink, by day and at night (packages/library/src/styles.css --paper
 * and --ink; the panel follows the system's light or dark). The window's buttons sit on it while
 * the panel is open, and terminal.css draws the same paper above the panel's view.
 */
export const PANEL_PAPER = {
  light: { background: "#fbfaf6", foreground: "#262a33" },
  dark: { background: "#1d2027", foreground: "#ecebe4" },
} as const;

/** The window's buttons (Linux, Windows) while the panel is open: on its paper, in its ink. */
export const dockOverlay = (dark: boolean) => overlayOf(dark ? PANEL_PAPER.dark : PANEL_PAPER.light);

/** Whether a window created with `transparent` (or not) shows these settings' background see-through now. */
export function seeThrough(platform: string, transparent: boolean, prefs: Pick<TerminalPrefs, "blur">): boolean {
  if (platform === "win32") return true;
  if (platform === "darwin") return transparent || prefs.blur;
  return transparent;
}

/**
 * The window's own buttons (Linux, Windows), in the theme's colours. They are drawn solid: a clear
 * colour is drawn light grey, and one nearly clear stops showing the page under it once the
 * window's colour is set. On a see-through background the page keeps the band under them solid.
 */
export function overlayOf(t: { background: string; foreground: string }) {
  return { color: t.background, symbolColor: t.foreground, height: STRIP };
}

/** The window's options for its frame and background, from the settings it opens with. */
export function windowChrome(platform: string, prefs: TerminalPrefs): { options: BrowserWindowConstructorOptions; transparent: boolean } {
  const t = themeOf(prefs);
  const clear = prefs.opacity < 100;
  if (platform === "darwin") {
    const vibrant = clear && prefs.blur;
    const transparent = clear && !prefs.blur;
    return {
      transparent,
      options: {
        titleBarStyle: "hidden",
        trafficLightPosition: lightsAt(SOLO.mac),
        backgroundColor: clear ? "#00000000" : t.background,
        ...(transparent ? { transparent: true } : {}),
        ...(vibrant ? { vibrancy: "under-window", visualEffectState: "followWindow" } : {}),
      },
    };
  }
  const transparent = platform !== "win32" && clear;
  return {
    transparent,
    options: {
      titleBarStyle: "hidden",
      titleBarOverlay: overlayOf(t),
      // (Linux: square, as the window has always been there; Electron 43 began rounding them)
      ...(platform === "linux" ? { roundedCorners: false } : {}),
      backgroundColor: clear ? "#00000000" : t.background,
      ...(transparent ? { transparent: true } : {}),
      ...(platform === "win32" && clear ? { backgroundMaterial: "acrylic" } : {}),
    },
  };
}
