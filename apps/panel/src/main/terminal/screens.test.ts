import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { redact } from "@wat/tools/redact";
import { ALL_BYTES, cleanText, fitText, hideKeys, keepScreens, KEEP_MS, MAX_BYTES, MAX_LINES, pruneScreens, readScreen, saveScreen } from "./screens";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "wat-screens-"));
const age = (p: string, ms: number) => fs.utimesSync(p, new Date(Date.now() - ms), new Date(Date.now() - ms));
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
// (fake keys, built here so no file holds one)
const KEY = ["sk", "live", "abcdefghij0123456789xyz"].join("_");
const TOKEN = ["ghp", "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ab"].join("_");
const ID = "a1b2c3d4e5";
const screen = (text: string) => ({ text, cols: 80, rows: 24, at: Date.now() });

test("a screen is kept in a folder only you can open, in a file only you can read, and read back as it was", () => {
  const dir = path.join(scratch(), "screens");
  const text = "\x1b[32m~/api $\x1b[0m npm test\r\nok 12 tests\r\n\x1b[1;31mfailed\x1b[0m 1";
  assert.equal(saveScreen(dir, ID, { ...screen(text), cols: 120, rows: 30 }), true);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const file = path.join(dir, `${ID}.screen`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const back = readScreen(dir, ID)!;
  assert.equal(back.text, text);
  assert.deepEqual([back.cols, back.rows], [120, 30]);
  assert.deepEqual(fs.readdirSync(dir), [`${ID}.screen`]);
  // a folder that was there, open to others, is closed to them
  fs.chmodSync(dir, 0o755);
  saveScreen(dir, ID, screen("again"));
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("only a shell's id names a file: nothing is written or read anywhere else", () => {
  const home = scratch();
  const dir = path.join(home, "screens");
  for (const id of ["../evil", "a/b", "", "ABCDEF1234", "x".repeat(40)]) assert.equal(saveScreen(dir, id, screen("hi")), false, id);
  assert.ok(!fs.existsSync(dir));
  assert.equal(readScreen(dir, "../config"), null);
  // a link where the folder should be is not written through
  const elsewhere = path.join(home, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, dir);
  assert.equal(saveScreen(dir, ID, screen("hi")), false);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  fs.rmSync(home, { recursive: true, force: true });
});

test("keys are hidden before anything is written, even right after a colour change, where redact() alone misses them", () => {
  const dir = path.join(scratch(), "screens");
  const coloured = `\x1b[32m${KEY}\x1b[0m`;
  // (why the store reads the characters without the sequences: in the raw text the key has no word boundary before it)
  assert.ok(redact(coloured).text.includes(KEY));
  const text = [`$ echo ${KEY}`, coloured, `\x1b[1mAPI_TOKEN=${"q".repeat(6)}9f8e7d6c5b4a\x1b[0m`, `\x1b[33mtoken:\x1b[0m Bearer ${TOKEN}`, "\x1b[36mstill blue\x1b[0m"].join("\r\n");
  saveScreen(dir, ID, screen(text));
  const kept = fs.readFileSync(path.join(dir, `${ID}.screen`), "utf8");
  assert.ok(!kept.includes(KEY) && !kept.includes(TOKEN) && !kept.includes("9f8e7d6c5b4a"), kept);
  const lines = readScreen(dir, ID)!.text.split("\r\n");
  assert.equal(plain(lines[0]!), "$ echo [redacted:stripe-key]");
  // the hidden part takes the colour it started in, and what follows keeps its own
  assert.equal(lines[1], "\x1b[32m[redacted:stripe-key]\x1b[0m");
  assert.match(plain(lines[2]!), /^API_TOKEN=\[redacted:/);
  assert.equal(lines[3], "\x1b[33mtoken:\x1b[0m [redacted:secret]");
  assert.equal(lines[4], "\x1b[36mstill blue\x1b[0m");
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("a private key over several lines is hidden whole, and so is the end of one the screen's top cut into", () => {
  const body = ["MIIEowIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGH", "\x1b[2mZYXWVUTSRQPONMLKJIHGFEDCBA0987654321zyxwvutsrqponmlkjih\x1b[0m"];
  const block = ["$ cat id_rsa", ["-----BEGIN RSA PRIVATE", "KEY-----"].join(" "), ...body, ["-----END RSA PRIVATE", "KEY-----"].join(" "), "$ ls"].join("\r\n");
  const hidden = hideKeys(block);
  assert.ok(!plain(hidden).includes("MIIEow") && !plain(hidden).includes("ZYXWV"), hidden);
  assert.equal(plain(hidden), "$ cat id_rsa\r\n[redacted:private-key]\r\n$ ls");
  const tail = hideKeys([...body, ["-----END RSA PRIVATE", "KEY-----"].join(" "), "$ ls"].join("\r\n"));
  assert.equal(plain(tail), "[redacted:private-key]\r\n$ ls");
  // an END line alone, under other output, hides nothing above it
  const lone = ["$ echo done", ["-----END RSA PRIVATE", "KEY-----"].join(" ")].join("\r\n");
  assert.equal(hideKeys(lone), lone);
});

test("nothing of the old screen but its text, colours and the serializer's cursor moves is kept", () => {
  const text = "a\x1b]0;title\x07b\x1b]52;c;ZXZpbA==\x1b\\c\x1bPq#0\x1b\\d\x1b[?2004he\x1b[5nf\x07g\x9b31mh\x1b[31mi\x1b[0m\x1b[3Cj\x1b[2Xk\x1b[1A\x1b[1B\x1b[1D";
  assert.equal(cleanText(text), "abcdefg31mh\x1b[31mi\x1b[0m\x1b[3Cj\x1b[2Xk\x1b[1A\x1b[1B\x1b[1D");
  assert.equal(cleanText("one\r\ntwo\ttabbed\bback"), "one\r\ntwotabbedback");
});

test("a full-screen program's screen (the alternate buffer) is never kept: only what was under it", () => {
  const dir = path.join(scratch(), "screens");
  saveScreen(dir, ID, screen("$ vim notes.md\x1b[?1049h\x1b[Hthe file in vim\r\n~\r\n~"));
  assert.equal(plain(readScreen(dir, ID)!.text), "$ vim notes.md");
  assert.equal(saveScreen(dir, "b1b2b3b4b5", screen("\x1b[?1049h\x1b[Honly htop")), false);
  assert.ok(!fs.existsSync(path.join(dir, "b1b2b3b4b5.screen")));
  assert.equal(cleanText("x\x1b[?47hy"), "x");
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("a pane keeps its last 1,000 lines and 200 KB at most, with the colours in force where it was cut", () => {
  const many = Array.from({ length: 1500 }, (_, i) => `line ${i}`).join("\r\n");
  const lines = fitText(many).split("\r\n");
  assert.equal(lines.length, MAX_LINES);
  assert.deepEqual([lines[0], lines.at(-1)], ["line 500", "line 1499"]);
  const wide = Array.from({ length: 900 }, (_, i) => `${i} ${"x".repeat(400)}`).join("\r\n");
  const fit = fitText(wide);
  assert.ok(Buffer.byteLength(fit) <= MAX_BYTES && fit.endsWith(`899 ${"x".repeat(400)}`));
  // (red was set, then bold, before the cut; a reset before that is not carried)
  const styled = ["\x1b[32mgreen\x1b[0m", "\x1b[31mred starts", "\x1b[1mand bold", "still red and bold"].join("\r\n");
  assert.equal(fitText(styled, 1), "\x1b[0m\x1b[31m\x1b[1mstill red and bold");
  const dir = path.join(scratch(), "screens");
  saveScreen(dir, ID, screen(wide));
  assert.ok(fs.statSync(path.join(dir, `${ID}.screen`)).size <= MAX_BYTES);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("all kept screens come to 5 MB at most: the oldest go first", () => {
  const dir = path.join(scratch(), "screens");
  const big = Array.from({ length: 400 }, () => "y".repeat(480)).join("\r\n");
  const ids = Array.from({ length: 30 }, (_, i) => `c0ffee${String(i).padStart(4, "0")}`);
  ids.forEach((id, i) => (saveScreen(dir, id, screen(big)), age(path.join(dir, `${id}.screen`), (40 - i) * 60_000)));
  pruneScreens(dir);
  const left = fs.readdirSync(dir).sort();
  const total = left.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(total <= ALL_BYTES && left.length < ids.length, `${left.length} files, ${total} bytes`);
  assert.deepEqual(left, ids.slice(ids.length - left.length).map((id) => `${id}.screen`));
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("anything older than 7 days is deleted at start, and not read back; files that aren't wat's stay", () => {
  const dir = path.join(scratch(), "screens");
  saveScreen(dir, ID, screen("old"));
  saveScreen(dir, "f00dfeed00", screen("new"));
  age(path.join(dir, `${ID}.screen`), KEEP_MS + 60_000);
  fs.writeFileSync(path.join(dir, "notes.txt"), "mine");
  fs.writeFileSync(path.join(dir, `${ID}.screen.123.abcdef.tmp`), "half");
  age(path.join(dir, `${ID}.screen.123.abcdef.tmp`), 120_000);
  assert.equal(readScreen(dir, ID, Date.now() + 0), null);
  keepScreens({ ipc: fakeIpc().ipc, dir, on: () => true, page: () => true, live: () => true });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["f00dfeed00.screen", "notes.txt"]);
  // a screen whose own time says it is older than that is not read either
  assert.equal(readScreen(dir, "f00dfeed00", Date.now() + KEEP_MS + 1000), null);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

function fakeIpc() {
  const on = new Map<string, (e: { sender: unknown; returnValue?: unknown }, ...args: unknown[]) => unknown>();
  const ipc = { on: (c: string, f: never) => on.set(c, f), handle: (c: string, f: never) => on.set(c, f) };
  const call = (c: string, ...args: unknown[]) => {
    const e: { sender: unknown; returnValue?: unknown } = { sender: "page" };
    const r = on.get(c)!(e, ...args);
    return { r, e };
  };
  return { ipc, call };
}

test("the page's screens: kept for its open shells only; read back once, by the tab that reopens; gone with a closed tab", async () => {
  const dir = path.join(scratch(), "screens");
  const { ipc, call } = fakeIpc();
  const open = new Set([ID, "b1b2b3b4b5"]);
  const keeper = keepScreens({ ipc, dir, on: () => true, page: (sender) => sender === "page", live: (id) => open.has(id) });
  call("term:screens", [{ id: ID, text: "hello", cols: 90, rows: 20, at: 1 }, { id: "c1c2c3c4c5", text: "not open" }, { id: "../x", text: "no" }]);
  assert.deepEqual(fs.readdirSync(dir), [`${ID}.screen`]);
  // (the time is the page's when it is one wat could have written, else now)
  assert.ok(Math.abs(readScreen(dir, ID)!.at - Date.now()) < 5000);
  const { e } = call("term:screens:now", [{ id: "b1b2b3b4b5", text: "closing" }]);
  assert.equal(e.returnValue, true);
  assert.ok(fs.existsSync(path.join(dir, "b1b2b3b4b5.screen")));
  // the next launch: only the tabs it reopens can read theirs back, and each once its new shell starts
  keeper.begin({ tabs: [{ cwd: "/a", title: "a", screen: ID }], active: 0 });
  assert.deepEqual(fs.readdirSync(dir), [`${ID}.screen`]);
  assert.equal((call("term:screen", "b1b2b3b4b5").r as unknown), null);
  assert.equal(((await call("term:screen", ID).r) as { text: string }).text, "hello");
  keeper.moved(ID, "d1d2d3d4d5");
  assert.deepEqual(fs.readdirSync(dir), ["d1d2d3d4d5.screen"]);
  assert.equal(call("term:screen", ID).r, null);
  keeper.gone("d1d2d3d4d5");
  assert.deepEqual(fs.readdirSync(dir), []);
  // an empty screen (the person cleared it) deletes what was kept
  call("term:screens", [{ id: ID, text: "x" }]);
  call("term:screens", [{ id: ID, text: "\x1b[0m  \r\n " }]);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("turning the switch off deletes every kept screen at once, and keeps nothing more; Fresh start too", () => {
  const dir = path.join(scratch(), "screens");
  const { ipc, call } = fakeIpc();
  let on = true;
  const keeper = keepScreens({ ipc, dir, on: () => on, page: () => true, live: () => true });
  call("term:screens", [{ id: ID, text: "one" }, { id: "b1b2b3b4b5", text: "two" }]);
  assert.equal(fs.readdirSync(dir).length, 2);
  keeper.switched();
  assert.equal(fs.readdirSync(dir).length, 2);
  on = false;
  keeper.switched();
  assert.ok(!fs.existsSync(dir));
  call("term:screens", [{ id: ID, text: "three" }]);
  call("term:screens:now", [{ id: ID, text: "four" }]);
  assert.ok(!fs.existsSync(dir));
  // off: a reopened tab reads nothing back, and the next launch's start deletes what is there
  on = true;
  call("term:screens", [{ id: ID, text: "five" }]);
  on = false;
  keeper.begin({ tabs: [{ cwd: "/a", title: "a", screen: ID }], active: 0 });
  assert.equal(call("term:screen", ID).r, null);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test("only the terminal's page may save or read screens", () => {
  const dir = path.join(scratch(), "screens");
  const { ipc, call } = fakeIpc();
  keepScreens({ ipc, dir, on: () => true, page: (sender) => sender === "someone else", live: () => true });
  call("term:screens", [{ id: ID, text: "hi" }]);
  assert.ok(!fs.existsSync(dir));
  assert.throws(() => call("term:screen", ID));
  assert.equal(call("term:screens:now", [{ id: ID, text: "hi" }]).e.returnValue, true);
  assert.ok(!fs.existsSync(dir));
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});
