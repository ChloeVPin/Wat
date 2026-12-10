/** ~/.wat's private files: written 0600, never through a symlink at the name. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writePrivate } from "./private-file";

test("writePrivate: a fresh 0600 file; a symlink at the name is replaced, its target untouched", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-private-"));
  try {
    const target = path.join(dir, "target.txt");
    fs.writeFileSync(target, "theirs", { mode: 0o644 });
    fs.chmodSync(target, 0o644);
    const file = path.join(dir, "home", "runtime.json");
    fs.mkdirSync(path.dirname(file));
    fs.symlinkSync(target, file);
    writePrivate(file, '{"token":"t"}');
    assert.equal(fs.readFileSync(target, "utf8"), "theirs");
    assert.equal(fs.statSync(target).mode & 0o777, 0o644);
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(file, "utf8"), '{"token":"t"}');
    writePrivate(file, "again");
    assert.equal(fs.readFileSync(file, "utf8"), "again");
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["runtime.json"], "a temp file was left behind");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
