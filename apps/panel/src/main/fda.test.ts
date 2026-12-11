import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  appBundlePath, canReadTrash, COMPACT_SIZE, fdaUrl, FDA_URLS, freshProcessCanReadTrash, helperPlacement, markerPath, parseWatcherLine, restartArgs, RESUME_FLAG, RESUME_FOR_MS, takeMarker, writeMarker,
} from "./fda";

const size = { width: 300, height: 268 };
const work = { x: 0, y: 25, width: 1512, height: 920 };

test("the note sits right of Settings when there is room, its arrow pointing left at it", () => {
  const p = helperPlacement({ x: 300, y: 100, width: 700, height: 600 }, work, size);
  assert.equal(p.side, "right");
  assert.equal(p.x, 1004);
  assert.equal(p.y, 250);
});

test("no room on the right: left of Settings", () => {
  const p = helperPlacement({ x: 700, y: 100, width: 700, height: 600 }, work, size);
  assert.equal(p.side, "left");
  assert.equal(p.x, 700 - 300 - 4);
});

test("no room either side: over Settings' sidebar, clear of the switches, arrow pointing at the list", () => {
  // macOS 26 on a 1024-wide screen, as measured on a CI Mac
  const small = { x: 0, y: 30, width: 1024, height: 738 };
  const p = helperPlacement({ x: 150, y: 56, width: 723, height: 625 }, small, size);
  assert.equal(p.side, "left");
  assert.equal(p.x, 158);
  // the sidebar ends about 222 pt in; the list (its + button at x≈404 there) starts after it
  assert.ok(p.x + p.width <= 150 + 222, "inside the sidebar: list, switches and + stay uncovered");
  assert.ok(p.y + p.height <= small.y + small.height);
  const full = helperPlacement({ x: 0, y: 25, width: 1512, height: 920 }, work, size);
  assert.ok(full.x >= work.x && full.x + full.width <= work.x + work.width);
  assert.equal(full.width, COMPACT_SIZE.width);
});

test("kept on screen vertically, and parked top right with no Settings window", () => {
  const low = helperPlacement({ x: 100, y: 800, width: 700, height: 600 }, work, size);
  assert.equal(low.y, work.y + work.height - size.height);
  const none = helperPlacement(null, work, size);
  assert.equal(none.side, "none");
  assert.equal(none.x, work.width - size.width - 16);
});

test("a second display's coordinates are respected", () => {
  const right = { x: 1512, y: 0, width: 1920, height: 1080 };
  const p = helperPlacement({ x: 1600, y: 100, width: 700, height: 600 }, right, size);
  assert.equal(p.side, "right");
  assert.ok(p.x > 1512);
});

test("the app bundle comes from the executable path, only from inside one", () => {
  assert.equal(appBundlePath("/Applications/wat.app/Contents/MacOS/wat"), "/Applications/wat.app");
  assert.equal(appBundlePath("/Users/sam/Downloads/my apps/wat.app/Contents/MacOS/wat"), "/Users/sam/Downloads/my apps/wat.app");
  assert.equal(appBundlePath("/repo/node_modules/electron/dist/electron"), null);
  // the dev Electron.app is a bundle, but it's not wat: the window only offers it when packaged
  assert.equal(appBundlePath("/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"), "/repo/node_modules/electron/dist/Electron.app");
  assert.equal(appBundlePath("/Applications/wat.app/Contents/Frameworks/x"), null);
});

test("the Settings link by macOS version", () => {
  assert.equal(fdaUrl("24.1.0"), FDA_URLS[0]); // macOS 15
  assert.equal(fdaUrl("22.0.0"), FDA_URLS[0]); // macOS 13
  assert.equal(fdaUrl("21.6.0"), FDA_URLS[1]); // macOS 12
  assert.ok(FDA_URLS.every((u) => u.startsWith("x-apple.systempreferences:") && u.endsWith("Privacy_AllFiles")));
});

test("watcher lines: bounds, none, and anything else ignored", () => {
  assert.deepEqual(parseWatcherLine('{"settings":{"x":10,"y":20,"width":700,"height":500}}'), { settings: { x: 10, y: 20, width: 700, height: 500 } });
  assert.deepEqual(parseWatcherLine('{"settings":null}'), { settings: null });
  assert.equal(parseWatcherLine("execution error"), null);
  assert.equal(parseWatcherLine('{"settings":{"x":"10"}}'), null);
  assert.equal(parseWatcherLine("{}"), null);
});

test("restarting keeps wat's arguments, adds the flag once, drops one-off ones", () => {
  assert.deepEqual(restartArgs(["/x/wat", ".", "--show", RESUME_FLAG]), [".", RESUME_FLAG]);
  assert.deepEqual(restartArgs(["/x/wat"]), [RESUME_FLAG]);
  assert.deepEqual(restartArgs(["/x/wat", "--from-cli"]), [RESUME_FLAG]);
});

test("the marker holds a time only, is private, and is taken once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-fda-"));
  const now = Date.now();
  writeMarker(dir, now);
  const raw = fs.readFileSync(markerPath(dir), "utf8");
  assert.deepEqual(Object.keys(JSON.parse(raw)), ["at"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(markerPath(dir)).mode & 0o777, 0o600);
  assert.equal(takeMarker(dir, now + 1000), true);
  assert.equal(fs.existsSync(markerPath(dir)), false);
  assert.equal(takeMarker(dir, now + 2000), false);
  writeMarker(dir, now);
  assert.equal(takeMarker(dir, now + RESUME_FOR_MS + 1), false, "stale");
  assert.equal(fs.existsSync(markerPath(dir)), false, "a stale one is removed too");
  fs.writeFileSync(markerPath(dir), "not json");
  assert.equal(takeMarker(dir, now), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a marker that is a link is not followed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-fda-"));
  const target = path.join(dir, "elsewhere.json");
  fs.writeFileSync(target, JSON.stringify({ at: Date.now() }));
  fs.symlinkSync(target, markerPath(dir));
  assert.equal(takeMarker(dir), false);
  assert.equal(fs.existsSync(target), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("reading the Trash, here and from a fresh process", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wat-fda-home-"));
  assert.equal(canReadTrash(home), false, "no Trash");
  assert.equal(await freshProcessCanReadTrash(home), false);
  fs.mkdirSync(path.join(home, ".Trash"));
  assert.equal(canReadTrash(home), true);
  assert.equal(await freshProcessCanReadTrash(home), true);
  assert.equal(await freshProcessCanReadTrash(home, "/nonexistent/binary"), false);
  fs.rmSync(home, { recursive: true, force: true });
});
