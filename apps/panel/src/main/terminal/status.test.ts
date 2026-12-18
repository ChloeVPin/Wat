import assert from "node:assert/strict";
import { test } from "node:test";
import { appName, MAX_RECORDS, parseNotify, parseStatus, STATUS_REPLY, StatusBoard, statusWords, type StatusReport } from "./status";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const report = (body: string) => {
  const r = parseStatus(body);
  assert.ok(r && r !== "query", `${body} should be a report`);
  return r as StatusReport;
};

test("the query gets the one reply wat ever writes back, naming what it understands", () => {
  assert.equal(parseStatus("?"), "query");
  assert.equal(STATUS_REPLY, "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\");
});

test("a report: state, id, kind, app, title and msg in base64, progress", () => {
  const r = report(`state=blocked:id=claude/task.1:kind=permission:app=claude-code:title=${b64("Edit src/app.ts")}:msg=${b64("Allow the edit? ✓")}:progress=40`);
  assert.deepEqual(r, { state: "blocked", id: "claude/task.1", kind: "permission", app: "claude-code", title: "Edit src/app.ts", msg: "Allow the edit? ✓", progress: 40 });
});

test("kind only goes with blocked, progress only with working and blocked", () => {
  const done = report("state=done:kind=question:progress=50");
  assert.equal(done.kind, null);
  assert.equal(done.progress, null);
  assert.equal(report("state=working:progress=100").progress, 100);
  assert.equal(report("state=working:progress=101").progress, null);
  assert.equal(report("state=blocked:kind=mystery").kind, null);
});

test("ignored whole: no state, a state wat doesn't know, a bad id, too long, a title that isn't base64 UTF-8", () => {
  assert.equal(parseStatus("id=x"), null);
  assert.equal(parseStatus("state=thinking"), null);
  assert.equal(parseStatus("state=done:id=a//b"), null);
  assert.equal(parseStatus("state=done:id=a b"), null);
  assert.equal(parseStatus(`state=done:id=${Array(9).fill("a").join("/")}`), null);
  assert.equal(parseStatus(`state=done:id=${"a".repeat(33)}`), null);
  assert.equal(parseStatus(`state=done:msg=${"A".repeat(4100)}`), null);
  assert.equal(parseStatus(`state=done:title=${Buffer.from([0xff, 0xfe]).toString("base64")}`), null);
  assert.equal(parseStatus(`state=done:title=${b64("two\nlines")}`), null);
  assert.equal(parseStatus(`state=done:title=${b64("x".repeat(193))}`), null);
});

test("a malformed pair is skipped and the rest applies", () => {
  const r = report("state=done:app=bad app!:junk:=x:id=a");
  assert.equal(r.app, null);
  assert.equal(r.id, "a");
  assert.equal(report("state=clear").state, "clear");
});

test("the board: a report replaces its record, the most pressing shows, clear takes an id and its children", () => {
  let t = 0;
  const b = new StatusBoard(() => ++t);
  assert.equal(b.show(), null);
  b.apply(report("state=working:id=a"));
  assert.equal(b.show()?.state, "working");
  b.apply(report("state=done:id=a/1"));
  b.apply(report("state=blocked:id=b:kind=question"));
  assert.deepEqual(b.show(), { state: "blocked", kind: "question", app: null, title: null, msg: null });
  b.apply(report("state=idle:id=b"));
  assert.equal(b.show()?.state, "done");
  assert.equal(b.apply(report("state=clear:id=a")), true);
  assert.equal(b.show(), null);
  b.apply(report("state=error"));
  assert.equal(b.apply(report("state=clear")), true);
  assert.equal(b.apply(report("state=clear")), false);
});

test("the board keeps at most its limit of records, the stalest going first", () => {
  const b = new StatusBoard();
  b.apply(report("state=blocked:id=first"));
  for (let i = 0; i < MAX_RECORDS; i++) b.apply(report(`state=working:id=n${i}`));
  assert.equal(b.show()?.state, "working");
});

test("a new prompt drops working, blocked and idle; done and error stay until the tab is looked at", () => {
  const b = new StatusBoard();
  b.apply(report("state=working:id=w"));
  b.apply(report("state=blocked:id=b"));
  b.apply(report("state=done:id=d"));
  b.apply(report("state=error:id=e"));
  assert.equal(b.settle(), true);
  assert.equal(b.show()?.state, "error");
  assert.equal(b.settle(), false);
  assert.equal(b.seen(), true);
  assert.equal(b.show(), null);
  assert.equal(b.seen(), false);
});

test("a bell or OSC 9 taps a tab whose program never spoke 7501; after it speaks, they are the same news again", () => {
  const b = new StatusBoard();
  assert.equal(b.tap("codex", "Approve the command?"), true);
  assert.deepEqual(b.show(), { state: "done", kind: null, app: "codex", title: null, msg: "Approve the command?" });
  b.seen();
  b.apply(report("state=working"));
  assert.equal(b.tap("codex", null), false);
  assert.equal(b.show()?.state, "working");
});

test("OSC 9 and 777: a notification; ConEmu's 9;<number>; forms are progress and left alone", () => {
  assert.deepEqual(parseNotify("9", "Codex wants to run npm test"), { title: "", body: "Codex wants to run npm test" });
  assert.equal(parseNotify("9", "4;1;50"), null);
  assert.equal(parseNotify("9", "1"), null);
  assert.equal(parseNotify("9", "   "), null);
  assert.deepEqual(parseNotify("777", "notify;Build;done in 3s"), { title: "Build", body: "done in 3s" });
  assert.deepEqual(parseNotify("777", "notify;a;b;c"), { title: "a", body: "b;c" });
  assert.equal(parseNotify("777", "precmd;x"), null);
  assert.deepEqual(parseNotify("9", "one\x1b[31m two"), { title: "", body: "one [31m two" });
  assert.equal(parseNotify("9", "x".repeat(500))?.body.length, 200);
});

test("words: who and what, from the app's name or the agent wat saw running", () => {
  assert.equal(appName("claude-code"), "Claude Code");
  assert.equal(appName("my-tool"), "my-tool");
  assert.equal(appName(null, "Codex"), "Codex");
  assert.deepEqual(statusWords({ state: "blocked", kind: "permission", app: "claude-code", title: null, msg: "Edit app.ts?" }, null), { title: "Claude Code is asking to go on", body: "Edit app.ts?" });
  assert.equal(statusWords({ state: "blocked", kind: "question", app: null, title: null, msg: null }, "Codex")?.title, "Codex has a question");
  assert.equal(statusWords({ state: "blocked", kind: "auth", app: null, title: null, msg: null }, null)?.title, "A program needs you to sign in");
  assert.equal(statusWords({ state: "blocked", kind: null, app: null, title: null, msg: null }, null)?.title, "A program is waiting on you");
  assert.deepEqual(statusWords({ state: "done", kind: null, app: "codex", title: "Fixed the tests", msg: null }, null), { title: "Codex is done", body: "Fixed the tests" });
  assert.equal(statusWords({ state: "error", kind: null, app: "gemini", title: null, msg: null }, null)?.title, "Gemini CLI stopped with an error");
  assert.equal(statusWords({ state: "working", kind: null, app: "codex", title: null, msg: null }, null), null);
});
