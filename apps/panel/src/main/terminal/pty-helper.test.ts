import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { helperPaths, makeRunnable } from "./pty-helper";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wat-pty-helper-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("the helper is looked for where node-pty looks: a local build, then its shipped binary", () => {
  assert.deepEqual(helperPaths("/x/node-pty", "darwin", "arm64"), ["/x/node-pty/build/Release/spawn-helper", "/x/node-pty/build/Debug/spawn-helper", "/x/node-pty/prebuilds/darwin-arm64/spawn-helper"]);
  assert.equal(helperPaths("/x/node-pty", "darwin", "x64")[2], "/x/node-pty/prebuilds/darwin-x64/spawn-helper");
});

test("only a Mac has a helper", () => {
  assert.deepEqual(helperPaths("/x/node-pty", "linux", "x64"), []);
  assert.deepEqual(helperPaths("/x/node-pty", "win32", "x64"), []);
});

test("in a packaged app the helper is outside the archive, and a path already there is left alone", () => {
  const inside = "/Applications/wat.app/Contents/Resources/app.asar/out/native/node-pty";
  const outside = "/Applications/wat.app/Contents/Resources/app.asar.unpacked/out/native/node-pty";
  assert.equal(helperPaths(inside, "darwin", "arm64")[2], `${outside}/prebuilds/darwin-arm64/spawn-helper`);
  assert.equal(helperPaths(outside, "darwin", "arm64")[2], `${outside}/prebuilds/darwin-arm64/spawn-helper`);
});

test("a helper without its execute bit gets it; one that has it, and one that isn't there, are left", { skip: process.platform === "win32" && "no modes on Windows" }, () => {
  const plain = path.join(tmp, "plain"), ready = path.join(tmp, "ready"), dir = path.join(tmp, "dir");
  fs.writeFileSync(plain, "x", { mode: 0o644 });
  fs.writeFileSync(ready, "x", { mode: 0o755 });
  fs.chmodSync(ready, 0o755);
  fs.mkdirSync(dir);
  assert.deepEqual(makeRunnable([plain, ready, dir, path.join(tmp, "missing")]), [plain]);
  assert.equal(fs.statSync(plain).mode & 0o777, 0o755);
  assert.equal(fs.statSync(ready).mode & 0o777, 0o755);
  assert.deepEqual(makeRunnable([plain]), []);
});

test("the node-pty this checkout installed: its helper, where there is one, can be run", () => {
  const root = path.dirname(path.dirname(require.resolve("node-pty")));
  const files = helperPaths(root);
  makeRunnable(files);
  for (const f of files) if (fs.existsSync(f)) assert.equal(fs.statSync(f).mode & 0o111, 0o111, f);
});
