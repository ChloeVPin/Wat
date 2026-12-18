import assert from "node:assert/strict";
import { test } from "node:test";
import { canSplit, clampRatio, closePane, mapTree, MAX_DEPTH, nextPane, panesIn, parseTree, rectsOf, splitPane, type PaneTree } from "./panes";

const one: PaneTree<string> = { pane: "a" };

test("a split keeps the pane on the left or on top, the new one takes the other half", () => {
  const right = splitPane(one, "a", "right", "b");
  assert.deepEqual(right, { split: "right", ratio: 0.5, a: { pane: "a" }, b: { pane: "b" } });
  const down = splitPane(right, "b", "down", "c");
  assert.deepEqual(panesIn(down), ["a", "b", "c"]);
  assert.deepEqual(rectsOf(down).get("c"), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  assert.equal(splitPane(one, "zz", "right", "b"), one);
});

test("splits go only so deep", () => {
  let t: PaneTree<number> = { pane: 0 };
  for (let i = 1; i <= MAX_DEPTH; i++) t = splitPane(t, i - 1, i % 2 ? "right" : "down", i);
  assert.equal(panesIn(t).length, MAX_DEPTH + 1);
  assert.equal(canSplit(t, MAX_DEPTH), false);
  assert.equal(splitPane(t, MAX_DEPTH, "right", 99), t);
  assert.equal(canSplit(t, 0), true);
});

test("closing a pane gives its half to the other side of its split", () => {
  const t = splitPane(splitPane(one, "a", "right", "b"), "b", "down", "c");
  assert.deepEqual(closePane(t, "b"), { split: "right", ratio: 0.5, a: { pane: "a" }, b: { pane: "c" } });
  assert.deepEqual(closePane(t, "a"), { split: "down", ratio: 0.5, a: { pane: "b" }, b: { pane: "c" } });
  assert.equal(closePane(one, "a"), null);
  assert.equal(closePane(t, "zz"), t);
});

test("each pane's place, and a ratio dragged too far stops short of the edge", () => {
  const t: PaneTree<string> = { split: "right", ratio: 0.7, a: { pane: "a" }, b: { split: "down", ratio: 0.25, a: { pane: "b" }, b: { pane: "c" } } };
  const r = rectsOf(t);
  assert.deepEqual(r.get("a"), { x: 0, y: 0, w: 0.7, h: 1 });
  const b = r.get("b")!;
  assert.ok(Math.abs(b.x - 0.7) < 1e-9 && Math.abs(b.w - 0.3) < 1e-9 && b.h === 0.25);
  assert.equal(clampRatio(0.01), 0.15);
  assert.equal(clampRatio(0.99), 0.85);
  assert.equal(clampRatio(Number.NaN), 0.5);
});

test("moving between panes: the nearest one that way, beside the middle of the one you are in", () => {
  // a | b
  //   | c
  // -----
  //   d
  const t: PaneTree<string> = { split: "down", ratio: 0.6, a: { split: "right", ratio: 0.5, a: { pane: "a" }, b: { split: "down", ratio: 0.5, a: { pane: "b" }, b: { pane: "c" } } }, b: { pane: "d" } };
  assert.equal(nextPane(t, "a", "right"), "b");
  assert.equal(nextPane(t, "c", "left"), "a");
  assert.equal(nextPane(t, "b", "down"), "c");
  assert.equal(nextPane(t, "c", "down"), "d");
  assert.equal(nextPane(t, "a", "down"), "d");
  assert.equal(nextPane(t, "d", "up"), "a");
  assert.equal(nextPane(t, "a", "left"), null);
  assert.equal(nextPane(t, "d", "down"), null);
  assert.equal(nextPane(t, "zz", "up"), null);
});

test("read back from a file, every part is checked; a pane that is gone gives its half away", () => {
  const dir = (x: unknown) => (typeof x === "object" && x && typeof (x as { cwd?: unknown }).cwd === "string" && (x as { cwd: string }).cwd !== "/gone" ? { cwd: (x as { cwd: string }).cwd } : null);
  const saved = { split: "right", ratio: 3, a: { pane: { cwd: "/a" } }, b: { split: "down", ratio: 0.4, a: { pane: { cwd: "/gone" } }, b: { pane: { cwd: "/c" } } } };
  assert.deepEqual(parseTree(saved, dir, 12), { split: "right", ratio: 0.85, a: { pane: { cwd: "/a" } }, b: { pane: { cwd: "/c" } } });
  assert.equal(parseTree({ split: "sideways", a: { pane: { cwd: "/a" } }, b: { pane: { cwd: "/b" } } }, dir, 12), null);
  assert.equal(parseTree("nope", dir, 12), null);
  assert.deepEqual(parseTree({ split: "down", a: { pane: { cwd: "/a" } }, b: { pane: { cwd: "/b" } } }, dir, 1), { pane: { cwd: "/a" } });
  // too deep: what is below the limit is dropped
  let deep: unknown = { pane: { cwd: "/x" } };
  for (let i = 0; i < 8; i++) deep = { split: "right", a: { pane: { cwd: `/${i}` } }, b: deep };
  const read = parseTree(deep, dir, 64)!;
  assert.ok(panesIn(read).length <= MAX_DEPTH + 1);
});

test("a tree of one thing becomes a tree of another, its shape and ratios kept", () => {
  const t: PaneTree<number> = { split: "down", ratio: 0.3, a: { pane: 1 }, b: { pane: 2 } };
  assert.deepEqual(mapTree(t, (n) => `/p/${n}`), { split: "down", ratio: 0.3, a: { pane: "/p/1" }, b: { pane: "/p/2" } });
});
