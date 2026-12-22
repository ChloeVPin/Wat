import assert from "node:assert/strict";
import { test } from "node:test";
import { freeName, saveShareCard, shareWhere, type ShareHost } from "./share";

const png = (w = 1200, h = 630) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, (w >> 24) & 255, (w >> 16) & 255, (w >> 8) & 255, w & 255, (h >> 24) & 255, (h >> 16) & 255, (h >> 8) & 255, h & 255, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
function host(over: Partial<ShareHost> = {}) {
  const wrote: string[] = [];
  const copied: number[] = [];
  const asked: string[] = [];
  const h: ShareHost = {
    downloads: () => "/home/me/Downloads",
    home: "/home/me",
    ask: () => false,
    choose: async (s) => (asked.push(s), "/home/me/Desktop/fix"),
    exists: (f) => wrote.includes(f),
    write: (f) => void wrote.push(f),
    copy: (b) => (copied.push(b.length), true),
    now: () => new Date(2026, 11, 12, 9, 5, 7),
    ...over,
  };
  return { h, wrote, copied, asked };
}

test("a card goes to Downloads under a name made from the time, and onto the clipboard", async () => {
  const { h, wrote, copied, asked } = host();
  assert.deepEqual(await saveShareCard(h, png()), { ok: true, path: "~/Downloads/wat-card-20261212-090507.png", copied: true });
  assert.deepEqual(await saveShareCard(h, png()), { ok: true, path: "~/Downloads/wat-card-20261212-090507-2.png", copied: true }, "an earlier card is never written over");
  assert.deepEqual(wrote, ["/home/me/Downloads/wat-card-20261212-090507.png", "/home/me/Downloads/wat-card-20261212-090507-2.png"]);
  assert.equal(copied.length, 2);
  assert.deepEqual(asked, []);
  assert.equal(shareWhere(h), "It is saved in ~/Downloads");
});

test("anything that is not a card's PNG is refused and nothing is written", async () => {
  const { h, wrote, copied } = host();
  for (const bad of [png(1201, 630), png(2400, 1260), new TextEncoder().encode("#!/bin/sh\nrm -rf ~\n".repeat(3)), "a string", null, { length: 40 }, new Uint8Array(0)]) {
    const r = await saveShareCard(h, bad);
    assert.equal(r.ok, false);
  }
  assert.deepEqual(wrote, []);
  assert.deepEqual(copied, []);
});

test("with \"ask where\" on, the save dialog decides; cancelling saves nothing", async () => {
  const { h, wrote, asked } = host({ ask: () => true });
  assert.deepEqual(await saveShareCard(h, png()), { ok: true, path: "~/Desktop/fix.png", copied: true });
  assert.deepEqual(asked, ["/home/me/Downloads/wat-card-20261212-090507.png"]);
  assert.deepEqual(wrote, ["/home/me/Desktop/fix.png"]);
  assert.equal(shareWhere(h), "wat asks where to save it");
  const none = host({ ask: () => true, choose: async () => null });
  assert.equal((await saveShareCard(none.h, png())).ok, false);
  assert.deepEqual(none.wrote, []);
});

test("a failed write is said, with the path; a clipboard that refuses still leaves the file", async () => {
  const bad = host({ write: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } });
  assert.deepEqual(await saveShareCard(bad.h, png()), { ok: false, reason: "wat couldn't write ~/Downloads/wat-card-20261212-090507.png: EACCES" });
  const deaf = host({ copy: async () => { throw new Error("no clipboard"); } });
  assert.deepEqual(await saveShareCard(deaf.h, png()), { ok: true, path: "~/Downloads/wat-card-20261212-090507.png", copied: false });
  assert.equal(freeName("/d", "a.png", (f) => f === "/d/a.png" || f === "/d/a-2.png"), "/d/a-3.png");
});
