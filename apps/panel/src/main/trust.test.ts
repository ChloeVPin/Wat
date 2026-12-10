import assert from "node:assert/strict";
import tls from "node:tls";
import { test } from "node:test";
import { trustSystemCAs } from "./trust";

test("the OS's CAs are trusted too, and Node's own list is kept", { skip: typeof tls.setDefaultCACertificates !== "function" }, () => {
  const before = tls.getCACertificates("default");
  const system = tls.getCACertificates("system");
  trustSystemCAs();
  const after = new Set(tls.getCACertificates("default"));
  for (const c of before) assert.ok(after.has(c));
  for (const c of system) assert.ok(after.has(c));
  trustSystemCAs(); // once is enough
  assert.equal(tls.getCACertificates("default").length, after.size);
});
