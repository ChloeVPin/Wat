import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { afterAsk, DAY, dismiss, due, newer, noteFor, releaseOf, releasePage, RELEASES_API, stateOf, summaryOf, updateSource, versionOf, type UpdateState } from "./update";
import { fetchLatest } from "./update-fetch";

const fresh: UpdateState = { asked: null, latest: null, dismissed: null };
/** GitHub's answer for a release, cut down to what wat reads (and one field it never trusts). */
const answer = (tag: string, more: Record<string, unknown> = {}) => ({
  tag_name: tag, name: tag, draft: false, prerelease: false, html_url: "https://example.invalid/elsewhere",
  body: "## What's new: tabs that remember\n\n- **Tabs.** They come back.\n", ...more,
});

test("wat asks one place: GitHub's newest release of wat, and links to the version's own page", () => {
  assert.equal(RELEASES_API, "https://api.github.com/repos/ChloeVPin/Wat/releases/latest");
  assert.equal(releasePage("0.1.7"), "https://github.com/ChloeVPin/Wat/releases/tag/v0.1.7");
});

test("a version is a plain x.y.z tag, with or without its v; a prerelease or anything else is none", () => {
  assert.equal(versionOf("v0.1.6"), "0.1.6");
  assert.equal(versionOf("0.1.6"), "0.1.6");
  assert.equal(versionOf(" v1.20.3 "), "1.20.3");
  assert.equal(versionOf("v01.002.3"), "1.2.3");
  for (const t of ["v0.2.0-beta.1", "v0.2.0+build", "v0.1", "0.1.6.1", "latest", "", "v", null, 16, {}]) assert.equal(versionOf(t), null, String(t));
});

test("newer compares numbers, part by part; a release is newer than its own prerelease", () => {
  assert.equal(newer("0.1.7", "0.1.6"), true);
  assert.equal(newer("0.1.10", "0.1.9"), true);
  assert.equal(newer("0.2.0", "0.1.99"), true);
  assert.equal(newer("1.0.0", "0.9.9"), true);
  assert.equal(newer("0.1.6", "0.1.6"), false);
  assert.equal(newer("0.1.5", "0.1.6"), false);
  assert.equal(newer("0.2.0", "0.2.0-beta.1"), true);
  assert.equal(newer("0.2.0-beta.1", "0.2.0"), false);
  assert.equal(newer("nonsense", "0.1.6"), false);
  assert.equal(newer("0.1.7", "nonsense"), false);
});

test("the installed app asks GitHub; a checkout, the e2e and CI ask nowhere unless WAT_UPDATE_URL says where", () => {
  assert.equal(updateSource({}, true), RELEASES_API);
  assert.equal(updateSource({}, false), null);
  assert.equal(updateSource({ WAT_UPDATE_URL: "http://127.0.0.1:4555/latest" }, false), "http://127.0.0.1:4555/latest");
  assert.equal(updateSource({ WAT_UPDATE_URL: "http://127.0.0.1:4555/latest" }, true), "http://127.0.0.1:4555/latest");
  assert.equal(updateSource({ WAT_UPDATE_URL: "  " }, true), RELEASES_API);
});

test("WAT_UPDATE_CHECK=0 turns it off everywhere, and a URL that isn't http(s) asks nowhere", () => {
  assert.equal(updateSource({ WAT_UPDATE_CHECK: "0" }, true), null);
  assert.equal(updateSource({ WAT_UPDATE_CHECK: "0", WAT_UPDATE_URL: "http://127.0.0.1:4555/latest" }, false), null);
  assert.equal(updateSource({ WAT_UPDATE_CHECK: "1" }, true), RELEASES_API);
  for (const u of ["file:///etc/passwd", "javascript:alert(1)", "not a url", "ftp://example.invalid/x"]) assert.equal(updateSource({ WAT_UPDATE_URL: u }, true), null, u);
});

test("it is due once a day while the switch is on: never asked, a day since, or a clock that went back", () => {
  const now = Date.UTC(2026, 11, 20, 10, 2);
  assert.equal(due(fresh, now, true), true);
  assert.equal(due(fresh, now, false), false);
  assert.equal(due({ ...fresh, asked: now - DAY + 60_000 }, now, true), false);
  assert.equal(due({ ...fresh, asked: now - DAY }, now, true), true);
  assert.equal(due({ ...fresh, asked: now - 3 * DAY }, now, false), false);
  assert.equal(due({ ...fresh, asked: now + DAY }, now, true), true);
});

test("the file is read with every field checked: anything odd is a fresh start for that field", () => {
  for (const j of [null, 3, "x", [], {}]) assert.deepEqual(stateOf(j), fresh);
  const kept = { asked: 1_800_000_000_000, latest: { version: "0.1.7", summary: "tabs" }, dismissed: "0.1.6" };
  assert.deepEqual(stateOf(kept), kept);
  assert.deepEqual(stateOf({ asked: "yesterday", latest: { version: "v9", summary: "x" }, dismissed: "soon" }), fresh);
  assert.deepEqual(stateOf({ asked: -5, latest: { version: "v0.1.8" }, dismissed: "v0.1.7" }), { asked: null, latest: { version: "0.1.8", summary: "" }, dismissed: "0.1.7" });
});

test("GitHub's answer gives the version and a line of what's new; drafts, prereleases and odd tags give nothing", () => {
  assert.deepEqual(releaseOf(answer("v0.1.7")), { version: "0.1.7", summary: "tabs that remember" });
  assert.equal(releaseOf(answer("v0.1.7", { draft: true })), null);
  assert.equal(releaseOf(answer("v0.1.7", { prerelease: true })), null);
  assert.equal(releaseOf(answer("v0.2.0-rc.1")), null);
  assert.equal(releaseOf(answer("nightly")), null);
  for (const j of [null, "v0.1.7", [answer("v0.1.7")], { message: "API rate limit exceeded" }]) assert.equal(releaseOf(j), null);
});

test("what's new: the notes' first heading, as plain text; else the title when it says more than the tag", () => {
  const v015 = "## What's new: a redesign, and what runs here\n\n### The redesign\n\n- **No title bar.**";
  assert.equal(summaryOf(v015, "v0.1.5", "0.1.5"), "a redesign, and what runs here");
  assert.equal(summaryOf("# What's new in 0.1.7: tabs", "", "0.1.7"), "tabs");
  assert.equal(summaryOf("## What's new\n\nlots", "wat 0.1.7: the palette", "0.1.7"), "wat 0.1.7: the palette");
  assert.equal(summaryOf("no headings here", "v0.1.7", "0.1.7"), "");
  assert.equal(summaryOf(undefined, "wat 0.1.7", "0.1.7"), "");
  assert.equal(summaryOf("## [Tabs](https://example.invalid) and `wat if`", null, "0.1.7"), "Tabs and wat if");
  // (text from the network: no bidi overrides or zero-width characters, and one short line)
  assert.equal(summaryOf("## a\u202Eb\u200Bc", null, "0.1.7"), "a b c");
  const long = summaryOf(`## ${"word ".repeat(40)}`, null, "0.1.7");
  assert.ok(long.length <= 90 && long.endsWith("…"), long);
});

test("the note: a newer release than this app, with its page built from the version number alone", () => {
  const s = afterAsk(fresh, answer("v0.1.7"));
  assert.deepEqual(noteFor(s, "0.1.6", true), { version: "0.1.7", url: "https://github.com/ChloeVPin/Wat/releases/tag/v0.1.7", summary: "tabs that remember" });
  assert.equal(noteFor(s, "0.1.7", true), null);
  assert.equal(noteFor(s, "0.1.8", true), null);
  assert.equal(noteFor(s, "0.1.6", false), null);
  assert.equal(noteFor(fresh, "0.1.6", true), null);
});

test("a failed ask keeps what was known; a good one replaces it", () => {
  const s = afterAsk(fresh, answer("v0.1.7"));
  for (const bad of [null, undefined, "<html>", answer("v0.1.8", { draft: true })]) assert.deepEqual(afterAsk(s, bad), s);
  assert.equal(afterAsk(s, answer("v0.1.8")).latest?.version, "0.1.8");
});

test("a dismissed version stays dismissed, and so does anything older; a newer one shows again", () => {
  let s = afterAsk({ ...fresh, asked: 1 }, answer("v0.1.7"));
  s = dismiss(s, "0.1.7");
  assert.equal(s.dismissed, "0.1.7");
  assert.equal(noteFor(s, "0.1.6", true), null);
  // the next day's answer is the same release: still quiet
  assert.equal(noteFor(afterAsk(s, answer("v0.1.7")), "0.1.6", true), null);
  // an older one can't come back either, and dismissing it doesn't move the mark back
  assert.equal(noteFor(afterAsk(s, answer("v0.1.6")), "0.1.5", true), null);
  assert.equal(dismiss(s, "0.1.6").dismissed, "0.1.7");
  assert.equal(dismiss(s, "nonsense"), s);
  // a newer release does show
  s = afterAsk(s, answer("v0.1.8"));
  assert.equal(noteFor(s, "0.1.6", true)?.version, "0.1.8");
});

// ── the one request, against a server on 127.0.0.1 (nothing here reaches the internet) ──
async function serve(handler: http.RequestListener): Promise<{ url: string; seen: http.IncomingMessage[]; close: () => Promise<void> }> {
  const seen: http.IncomingMessage[] = [];
  const server = http.createServer((q, r) => (seen.push(q), handler(q, r)));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/repos/ChloeVPin/Wat/releases/latest`, seen, close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))) };
}

test("the request: one GET, wat's version as its User-Agent, and no cookie, key or name of yours", async () => {
  const s = await serve((_q, r) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer("v0.1.7"))));
  try {
    const json = await fetchLatest(s.url, "0.1.6");
    assert.equal(releaseOf(json)?.version, "0.1.7");
    assert.equal(s.seen.length, 1);
    const q = s.seen[0]!;
    assert.equal(q.method, "GET");
    assert.equal(q.url, "/repos/ChloeVPin/Wat/releases/latest");
    assert.equal(q.headers["user-agent"], "wat/0.1.6");
    assert.equal(q.headers.accept, "application/vnd.github+json");
    for (const h of ["cookie", "authorization", "x-api-key", "x-wat-token"]) assert.equal(q.headers[h], undefined, h);
    // (what Node's fetch adds by itself says nothing about you: the host, compression, its mode)
    const known = new Set(["host", "user-agent", "accept", "accept-encoding", "accept-language", "sec-fetch-mode", "connection"]);
    assert.deepEqual(Object.keys(q.headers).filter((h) => !known.has(h)), []);
  } finally {
    await s.close();
  }
});

test("any failure is null, said nowhere: an error status, not JSON, a redirect, too big, too slow, nobody there", async () => {
  const s = await serve((q, r) => {
    if (q.url?.endsWith("/404")) return void r.writeHead(404).end('{"message":"Not Found"}');
    if (q.url?.endsWith("/html")) return void r.writeHead(200).end("<html>");
    if (q.url?.endsWith("/moved")) return void r.writeHead(302, { location: "/repos/ChloeVPin/Wat/releases/latest" }).end();
    if (q.url?.endsWith("/huge")) return void r.writeHead(200, { "content-length": String(5_000_000) }).end();
    if (q.url?.endsWith("/slow")) return; // never answers
    r.writeHead(200).end(JSON.stringify(answer("v0.1.7")));
  });
  const base = s.url.replace(/\/repos\/.*$/, "");
  try {
    assert.equal(await fetchLatest(`${base}/404`, "0.1.6"), null);
    assert.equal(await fetchLatest(`${base}/html`, "0.1.6"), null);
    const before = s.seen.length;
    assert.equal(await fetchLatest(`${base}/moved`, "0.1.6"), null);
    assert.equal(s.seen.length, before + 1, "the redirect is not followed: one request");
    assert.equal(await fetchLatest(`${base}/huge`, "0.1.6"), null);
    const t0 = Date.now();
    assert.equal(await fetchLatest(`${base}/slow`, "0.1.6", 300), null);
    assert.ok(Date.now() - t0 < 3000);
  } finally {
    await s.close();
  }
  assert.equal(await fetchLatest(s.url, "0.1.6"), null);
});
