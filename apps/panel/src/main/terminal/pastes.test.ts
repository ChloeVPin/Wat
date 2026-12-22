import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { KEEP_MS, pasteName, pictureBytes, prunePastes, savePaste } from "./pastes";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const picture = (png = PNG) => ({ isEmpty: () => png.length === 0, toPNG: () => png });
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "wat-pastes-"));
const age = (p: string, ms: number) => fs.utimesSync(p, new Date(Date.now() - ms), new Date(Date.now() - ms));

test("a picture is named for when it was pasted", () => {
  assert.equal(pasteName(new Date(2026, 11, 18, 9, 3, 7)), "paste-20261218-090307.png");
  assert.equal(pasteName(new Date(2026, 11, 18, 9, 3, 7), 2), "paste-20261218-090307-2.png");
});

test("a pasted picture is saved as a new PNG only you can read, in a folder only you can open", () => {
  const home = scratch();
  const dir = path.join(home, "pastes");
  const now = new Date(2026, 11, 18, 9, 30, 15);
  const p = savePaste(dir, picture(), now);
  assert.equal(p, path.join(dir, "paste-20261218-093015.png"));
  assert.deepEqual(fs.readFileSync(p!), PNG);
  assert.equal(fs.statSync(p!).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  // a second in the same second gets a name of its own; the first is never written over
  const q = savePaste(dir, picture(Buffer.from("other")), now);
  assert.equal(q, path.join(dir, "paste-20261218-093015-1.png"));
  assert.deepEqual(fs.readFileSync(p!), PNG);
  fs.rmSync(home, { recursive: true, force: true });
});

test("the clipboard's picture is read as a PNG when it has one; text alone is no picture", async () => {
  const item = (data: Record<string, string>) => ({ types: Object.keys(data), getType: async (t: string) => new Blob([data[t]!]) });
  assert.equal(String(await pictureBytes([item({ "text/html": "<img>", "image/jpeg": "jpeg", "image/png": "png" })])), "png");
  assert.equal(String(await pictureBytes([item({ "text/plain": "words" }), item({ "image/jpeg": "jpeg" })])), "jpeg");
  assert.equal((await pictureBytes([item({ "text/plain": "words" })])).length, 0);
  assert.equal((await pictureBytes([])).length, 0);
});

test("no picture on the clipboard: nothing is written, not even the folder", () => {
  const home = scratch();
  assert.equal(savePaste(path.join(home, "pastes"), picture(Buffer.alloc(0))), null);
  assert.ok(!fs.existsSync(path.join(home, "pastes")));
  fs.rmSync(home, { recursive: true, force: true });
});

test("pictures over a week old go the next time one is saved; any other file there stays", () => {
  const dir = scratch();
  const old = path.join(dir, "paste-20261101-120000.png");
  const recent = path.join(dir, "paste-20261217-120000.png");
  const mine = path.join(dir, "keep-me.png");
  const oddName = path.join(dir, "paste-old.png");
  for (const p of [old, recent, mine, oddName]) fs.writeFileSync(p, "x");
  for (const p of [old, mine, oddName]) age(p, KEEP_MS + 60_000);
  age(recent, KEEP_MS - 60_000);
  const fresh = savePaste(dir, picture());
  assert.ok(fresh && fs.existsSync(fresh));
  assert.ok(!fs.existsSync(old));
  for (const p of [recent, mine, oddName]) assert.ok(fs.existsSync(p), p);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("pruning follows no links and leaves folders alone", () => {
  const dir = scratch();
  const outside = scratch();
  const target = path.join(outside, "precious.png");
  fs.writeFileSync(target, "x");
  const link = path.join(dir, "paste-20261101-120000.png");
  fs.symlinkSync(target, link);
  fs.mkdirSync(path.join(dir, "paste-20261101-120001.png"));
  assert.equal(prunePastes(dir, Date.now() + 30 * KEEP_MS), 0);
  assert.ok(fs.existsSync(target));
  assert.equal(prunePastes(path.join(dir, "missing")), 0);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});
