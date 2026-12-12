import assert from "node:assert/strict";
import { test } from "node:test";
import { cycleTab, MAX_TABS, moveTab, parseTabs, serializeTabs, tabForKey, tabTitle } from "./tabs";

const all = () => true;

test("a tab is titled by its folder: its name, ~ at home, / at the root", () => {
  assert.equal(tabTitle("/home/sam/code/site", "/home/sam"), "site");
  assert.equal(tabTitle("/home/sam/code/site/", "/home/sam"), "site");
  assert.equal(tabTitle("/home/sam", "/home/sam"), "~");
  assert.equal(tabTitle("/home/sam/", "/home/sam/"), "~");
  assert.equal(tabTitle("/", "/home/sam"), "/");
  assert.equal(tabTitle("", "/home/sam"), "shell");
});

test("what is saved is the folder and the title of each tab, and nothing else", () => {
  const live = [{ tabs: [{ cwd: "/home/sam/code/site", title: "site", command: "export KEY=abc", output: "secret", env: { A: "1" } }, { cwd: "/tmp", title: "tmp" }], active: 1 }];
  const text = serializeTabs(live);
  assert.deepEqual(JSON.parse(text), { v: 1, windows: [{ tabs: [{ cwd: "/home/sam/code/site", title: "site" }, { cwd: "/tmp", title: "tmp" }], active: 1 }] });
  assert.ok(!/KEY|secret|command|output|env/.test(text));
});

test("saving drops tabs without a real folder, bounds titles and the number of tabs", () => {
  const many = Array.from({ length: 30 }, (_v, i) => ({ cwd: `/p/${i}`, title: "t" }));
  assert.equal(JSON.parse(serializeTabs([{ tabs: many, active: 29 }])).windows[0].tabs.length, MAX_TABS);
  assert.equal(JSON.parse(serializeTabs([{ tabs: many, active: 29 }])).windows[0].active, MAX_TABS - 1);
  const odd = serializeTabs([{ tabs: [{ cwd: "relative/dir" }, { cwd: "/a\0b" }, { cwd: "/ok", title: "x\n\x1b[31m" + "y".repeat(200) }], active: -3 }]);
  const w = JSON.parse(odd).windows[0];
  assert.equal(w.tabs.length, 1);
  assert.equal(w.tabs[0].cwd, "/ok");
  assert.ok(w.tabs[0].title.length <= 80 && !/[\x00-\x1f]/.test(w.tabs[0].title));
  assert.equal(w.active, 0);
  assert.deepEqual(JSON.parse(serializeTabs([{ tabs: [], active: 0 }])).windows, []);
});

test("a round trip restores the same tabs, in order, with the same one in front", () => {
  const text = serializeTabs([{ tabs: [{ cwd: "/a", title: "a" }, { cwd: "/b", title: "b" }, { cwd: "/c", title: "c" }], active: 2 }]);
  assert.deepEqual(parseTabs(text, all), [{ tabs: [{ cwd: "/a", title: "a" }, { cwd: "/b", title: "b" }, { cwd: "/c", title: "c" }], active: 2 }]);
});

test("a folder that is gone is skipped, and the tab in front is the nearest one left", () => {
  const text = serializeTabs([{ tabs: [{ cwd: "/a", title: "a" }, { cwd: "/gone", title: "g" }, { cwd: "/c", title: "c" }], active: 1 }]);
  assert.deepEqual(parseTabs(text, (p) => p !== "/gone"), [{ tabs: [{ cwd: "/a", title: "a" }, { cwd: "/c", title: "c" }], active: 0 }]);
  assert.deepEqual(parseTabs(text, () => false), []);
  assert.deepEqual(parseTabs(text, () => { throw new Error("EACCES"); }), []);
});

test("a file that isn't what wat writes restores nothing", () => {
  for (const bad of ["", "not json", "[]", "null", '{"v":2,"windows":[]}', '{"v":1}', '{"v":1,"windows":{}}', '{"v":1,"windows":[null,{"tabs":"x"},{"tabs":[null,3,{"cwd":7},{"cwd":"rel"},{"cwd":"/a\\u0000b"}]}]}'])
    assert.deepEqual(parseTabs(bad, all), [], bad);
});

test("reading bounds what a file can ask for: tabs, title length, control characters, extra fields", () => {
  const tabs = Array.from({ length: 40 }, (_v, i) => ({ cwd: `/p/${i}`, title: "t", command: "rm -rf /" }));
  const [w] = parseTabs(JSON.stringify({ v: 1, windows: [{ tabs, active: 999 }] }), all);
  assert.equal(w!.tabs.length, MAX_TABS);
  assert.equal(w!.active, MAX_TABS - 1);
  assert.deepEqual(Object.keys(w!.tabs[0]!), ["cwd", "title"]);
  const [t] = parseTabs(JSON.stringify({ v: 1, windows: [{ tabs: [{ cwd: "/a", title: "a\x1b]0;x\x07" + "z".repeat(300) }], active: "1" }] }), all);
  assert.ok(t!.tabs[0]!.title.length <= 80 && !/[\x00-\x1f]/.test(t!.tabs[0]!.title));
  assert.equal(t!.active, 0);
  assert.equal(parseTabs(JSON.stringify({ v: 1, windows: [{ tabs: [{ cwd: "/a" }] }] }), all)[0]!.tabs[0]!.title, "");
});

test("dragging a tab moves it and keeps the others in order", () => {
  assert.deepEqual(moveTab(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveTab(["a", "b", "c", "d"], 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveTab(["a", "b"], 1, 1), ["a", "b"]);
  assert.deepEqual(moveTab(["a", "b"], 5, 0), ["a", "b"]);
});

test("number keys pick a tab (9 is the last), and cycling wraps", () => {
  assert.equal(tabForKey(3, 1), 0);
  assert.equal(tabForKey(3, 3), 2);
  assert.equal(tabForKey(3, 4), null);
  assert.equal(tabForKey(3, 9), 2);
  assert.equal(tabForKey(0, 1), null);
  assert.equal(cycleTab(3, 2, 1), 0);
  assert.equal(cycleTab(3, 0, -1), 2);
  assert.equal(cycleTab(1, 0, 1), 0);
});
