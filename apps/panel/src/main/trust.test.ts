import assert from "node:assert/strict";
import tls from "node:tls";
import { test } from "node:test";
import { certKey, trustSystemCAs } from "./trust";

// Compared by the certificate, not by its PEM text: Node writes the merged list back in its own
// layout, so a CA from its bundled list comes back with different line breaks. (In development
// NODE_OPTIONS=--use-openssl-ca hid that: both lists then had the same layout.)
test("the OS's CAs are trusted too, and Node's own list is kept", { skip: typeof tls.setDefaultCACertificates !== "function" }, () => {
  const before = tls.getCACertificates("default").map(certKey);
  const system = tls.getCACertificates("system").map(certKey);
  trustSystemCAs();
  const after = tls.getCACertificates("default").map(certKey);
  const afterSet = new Set(after);
  for (const c of before) assert.ok(afterSet.has(c), "a CA from Node's own list was dropped");
  for (const c of system) assert.ok(afterSet.has(c), "a CA from the OS was not added");
  assert.equal(after.length, afterSet.size, "each CA once");
  trustSystemCAs(); // once is enough
  assert.equal(tls.getCACertificates("default").length, after.length);
});

test("a CA's key ignores the PEM's layout", () => {
  const body = "MIIB" + "A".repeat(120);
  const wrapped = `-----BEGIN CERTIFICATE-----\n${body.slice(0, 64)}\n${body.slice(64)}\n-----END CERTIFICATE-----\n`;
  const oneLine = `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
  assert.equal(certKey(wrapped), certKey(oneLine));
  assert.equal(certKey(wrapped), body);
});
