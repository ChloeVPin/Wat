import assert from "node:assert/strict";
import { test } from "node:test";
import { cwdFromOsc7, MarkParser, parseOsc, type Mark } from "./marks";

const all = (chunks: string[]): Mark[] => {
  const p = new MarkParser();
  return chunks.flatMap((c) => p.push(c));
};
/** Neighbouring text marks joined, so a test reads the same however the stream was cut. */
const joined = (marks: Mark[]): Mark[] => {
  const out: Mark[] = [];
  for (const m of marks) {
    const last = out.at(-1);
    if (m.type === "text" && last?.type === "text") last.text += m.text;
    else out.push({ ...m });
  }
  return out;
};
const STREAM = "\x1b]133;D;1;aid=k\x07\x1b]7;file://box/home/sam/my%20code\x07\x1b]133;A;aid=k\x07$ \x1b]133;B;aid=k\x07npm test\r\n\x1b]133;C;cmdline_url=npm%20test;aid=k\x07\x1b[31mFAIL\x1b[0m\r\n";
const WANT: Mark[] = [
  { type: "done", aid: "k", exit: 1 },
  { type: "cwd", path: "/home/sam/my code" },
  { type: "prompt", aid: "k" },
  { type: "text", text: "$ " },
  { type: "input", aid: "k" },
  { type: "text", text: "npm test\r\n" },
  { type: "run", aid: "k", command: "npm test" },
  { type: "text", text: "\x1b[31mFAIL\x1b[0m\r\n" },
];

test("a prompt, a command and its output, in one piece", () => {
  assert.deepEqual(all([STREAM]), WANT);
});

test("the same stream cut at every position gives the same marks", () => {
  for (let i = 1; i < STREAM.length; i++) assert.deepEqual(joined(all([STREAM.slice(0, i), STREAM.slice(i)])), WANT, `cut at ${i}`);
});

test("the same stream one character at a time", () => {
  assert.deepEqual(joined(all([...STREAM])), WANT);
});

test("ST ends a mark as BEL does, also when cut between ESC and the backslash", () => {
  assert.deepEqual(all(["\x1b]133;A\x1b\\x"]), [{ type: "prompt", aid: null }, { type: "text", text: "x" }]);
  assert.deepEqual(joined(all(["\x1b]133;D;130\x1b", "\\x"])), [{ type: "done", aid: null, exit: 130 }, { type: "text", text: "x" }]);
});

test("other escape sequences and other OSCs come through as text, untouched", () => {
  const s = "\x1b]0;title\x07\x1b[1;32mok\x1b[0m\x1b(B\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\";
  assert.deepEqual(joined(all([s])), [{ type: "text", text: s }]);
  assert.deepEqual(joined(all([...s])), [{ type: "text", text: s }]);
});

test("an escape inside an OSC cancels it, and what follows is read on its own", () => {
  // a title that never ended, then a real mark
  assert.deepEqual(joined(all(["\x1b]0;half a title\x1b]133;A;aid=k\x07$ "])), [
    { type: "text", text: "\x1b]0;half a title" },
    { type: "prompt", aid: "k" },
    { type: "text", text: "$ " },
  ]);
  // a mark cut short by a colour change is not a mark
  assert.deepEqual(joined(all(["\x1b]133;D;0\x1b[0mrest"])), [{ type: "text", text: "\x1b]133;D;0\x1b[0mrest" }]);
  // CAN ends it too
  assert.deepEqual(joined(all(["\x1b]133;A\x18x"])), [{ type: "text", text: "\x1b]133;A\x18x" }]);
});

test("a mark wrapped in tmux's passthrough is tmux's business, not a mark", () => {
  const s = "\x1bPtmux;\x1b\x1b]133;A\x07\x1b\\";
  assert.equal(all([s]).some((m) => m.type === "prompt"), false);
});

test("an OSC that never ends is let through once it is too long to be a mark", () => {
  const p = new MarkParser();
  const head = "\x1b]1337;File=" + "A".repeat(70_000);
  const out = p.push(head);
  assert.deepEqual(out, [{ type: "text", text: head }]);
  assert.deepEqual(p.push("after"), [{ type: "text", text: "after" }]);
});

test("the command line is percent-decoded: semicolons, newlines, UTF-8 and a lone %", () => {
  assert.deepEqual(parseOsc("133;C;cmdline_url=echo%20a%3B%20echo%20b%0Aecho%20%E2%9C%93;aid=k"), { type: "run", aid: "k", command: "echo a; echo b\necho ✓" });
  assert.deepEqual(parseOsc("133;C;cmdline_url=echo 100% done"), { type: "run", aid: null, command: "echo 100% done" });
  assert.deepEqual(parseOsc("133;C"), { type: "run", aid: null, command: null });
});

test("an exit code is a number or nothing", () => {
  assert.deepEqual(parseOsc("133;D;127;aid=k"), { type: "done", aid: "k", exit: 127 });
  assert.deepEqual(parseOsc("133;D;aid=k"), { type: "done", aid: "k", exit: null });
  assert.deepEqual(parseOsc("133;D"), { type: "done", aid: null, exit: null });
  assert.deepEqual(parseOsc("133;D;oops"), { type: "done", aid: null, exit: null });
});

test("marks wat doesn't read are not marks", () => {
  assert.equal(parseOsc("133;P;k=i"), null);
  assert.equal(parseOsc("1337;CurrentDir=/tmp"), null);
  assert.equal(parseOsc("7;https://example.com/x"), null);
});

test("OSC 7: a file URL's path, decoded; anything else is not a folder", () => {
  assert.equal(cwdFromOsc7("file://host/Users/sam/code"), "/Users/sam/code");
  assert.equal(cwdFromOsc7("file:///tmp/a%20b/%E2%9C%93"), "/tmp/a b/✓");
  assert.equal(cwdFromOsc7("file://host"), null);
  assert.equal(cwdFromOsc7("/tmp"), null);
  assert.equal(cwdFromOsc7("file:///tmp/%00x"), null);
});

test("what a program says about itself: OSC 7501, OSC 9, OSC 777, ended by BEL or ST", () => {
  const s = "\x1b]7501;?\x1b\\out\x1b]7501;state=done:app=codex\x07\x1b]9;Codex wants you\x07\x1b]777;notify;Build;done\x1b\\";
  const want: Mark[] = [
    { type: "status", body: "?" },
    { type: "text", text: "out" },
    { type: "status", body: "state=done:app=codex" },
    { type: "notify", code: "9", body: "Codex wants you" },
    { type: "notify", code: "777", body: "notify;Build;done" },
  ];
  assert.deepEqual(joined(all([s])), want);
  for (let i = 1; i < s.length; i++) assert.deepEqual(joined(all([s.slice(0, i), s.slice(i)])), want, `cut at ${i}`);
});

test("a bell in plain output is a bell, once per chunk; one that ends an escape sequence is not", () => {
  assert.deepEqual(
    all(["ding\x07dong\x07"]).filter((m) => m.type === "bell"),
    [{ type: "bell" }],
  );
  assert.deepEqual(
    all(["\x1b]0;title\x07\x1b]2;x\x07$ "]).filter((m) => m.type === "bell"),
    [],
  );
  // the sequence's BEL arrives in the next chunk: still its terminator, not a bell
  assert.deepEqual(
    all(["\x1b]0;tit", "le\x07$ "]).filter((m) => m.type === "bell"),
    [],
  );
});
