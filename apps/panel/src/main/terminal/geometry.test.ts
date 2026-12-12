import assert from "node:assert/strict";
import { test } from "node:test";
import { collapse, expand, onScreen, panelWidth, PANEL_WIDTH } from "./geometry";

const SCREEN = { x: 0, y: 0, width: 1440, height: 900 };

test("room to the right: the window grows by the panel's width and stays where it is", () => {
  const win = { x: 100, y: 80, width: 800, height: 600 };
  const e = expand(win, SCREEN);
  assert.deepEqual(e, { bounds: { x: 100, y: 80, width: 800 + PANEL_WIDTH, height: 600 }, grew: PANEL_WIDTH, shifted: 0 });
  assert.deepEqual(collapse(e.bounds, e, 420), win);
});

test("at the screen's right edge: it moves left to make the room", () => {
  const win = { x: 600, y: 80, width: 800, height: 600 };
  const e = expand(win, SCREEN);
  assert.deepEqual(e.bounds, { x: 200, y: 80, width: 1240, height: 600 });
  assert.equal(e.bounds.x + e.bounds.width, 1440);
  assert.deepEqual(collapse(e.bounds, e, 420), win);
});

test("a screen too narrow for both: the window takes what there is and the terminal gives up the rest", () => {
  const small = { x: 0, y: 0, width: 1024, height: 700 };
  const win = { x: 100, y: 50, width: 800, height: 600 };
  const e = expand(win, small);
  assert.deepEqual(e.bounds, { x: 0, y: 50, width: 1024, height: 600 });
  assert.equal(e.grew, 224);
  // the panel keeps its width; the terminal has 1024 - 440
  assert.equal(panelWidth(1024), 440);
  assert.deepEqual(collapse(e.bounds, e, 420), win);
});

test("a maximized or full-screen window never changes size", () => {
  const e = expand(SCREEN, SCREEN, { fixed: true });
  assert.deepEqual(e, { bounds: SCREEN, grew: 0, shifted: 0 });
  assert.deepEqual(collapse(SCREEN, e, 420), SCREEN);
});

test("a work area that doesn't start at 0 (a second display, a dock on the left)", () => {
  const work = { x: 1440, y: 25, width: 1280, height: 775 };
  const win = { x: 1500, y: 100, width: 900, height: 500 };
  const e = expand(win, work);
  assert.deepEqual(e.bounds, { x: 1440, y: 100, width: 1280, height: 500 });
  assert.equal(e.shifted, 60);
});

test("moved or resized while the panel was open: closing takes back only what opening added", () => {
  const win = { x: 600, y: 80, width: 800, height: 600 };
  const e = expand(win, SCREEN);
  // dragged elsewhere and made taller
  assert.deepEqual(collapse({ x: 50, y: 10, width: 1300, height: 700 }, e, 420), { x: 50, y: 10, width: 860, height: 700 });
  // made narrower than the panel added: never below the window's minimum
  assert.equal(collapse({ ...e.bounds, width: 500 }, e, 420).width, 420);
});

test("the panel's width inside a narrow window", () => {
  assert.equal(panelWidth(1200), 440);
  assert.equal(panelWidth(700), 400);
  assert.equal(panelWidth(600), 340);
  assert.equal(panelWidth(300), 300);
});

test("saved bounds are used only if they still land on a screen", () => {
  const displays = [SCREEN];
  assert.deepEqual(onScreen({ x: 100.4, y: 80, width: 900, height: 600 }, displays), { x: 100, y: 80, width: 900, height: 600 });
  assert.equal(onScreen({ x: 3000, y: 80, width: 900, height: 600 }, displays), null, "on a display that is gone");
  assert.equal(onScreen({ x: 100, y: -400, width: 900, height: 600 }, displays), null, "title bar off the top");
  assert.equal(onScreen({ x: 100, y: 80, width: 50, height: 600 }, displays), null);
  assert.equal(onScreen({ x: 100, y: 80, width: 900 }, displays), null);
  assert.equal(onScreen(null, displays), null);
  assert.equal(onScreen({ x: NaN, y: 0, width: 900, height: 600 }, displays), null);
});
