import assert from "node:assert/strict";
import { test } from "node:test";
import { cycleTab, MAX_TABS, moveTab, parseTabs, readStrip, savedStrip, serializeTabs, tabForKey, tabTitle } from "./tabs";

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

test("a split tab is written with each pane's folder; a version without panes still opens it as one tab", () => {
  const panes = { split: "right" as const, ratio: 0.6, a: { pane: { cwd: "/code/api", secret: "x" } }, b: { split: "down" as const, ratio: 0.5, a: { pane: { cwd: "/code/web" } }, b: { pane: { cwd: "/tmp" } } } };
  const text = serializeTabs([{ tabs: [{ cwd: "/code/api", title: "api", panes }], active: 0 }]);
  const w = JSON.parse(text).windows[0];
  assert.deepEqual(w.tabs[0], { cwd: "/code/api", title: "api", panes: { split: "right", ratio: 0.6, a: { pane: { cwd: "/code/api" } }, b: { split: "down", ratio: 0.5, a: { pane: { cwd: "/code/web" } }, b: { pane: { cwd: "/tmp" } } } } });
  assert.ok(!text.includes("secret"));
  // read back: a pane whose folder is gone gives its half to the one beside it
  const back = parseTabs(text, (p) => p !== "/code/web");
  assert.deepEqual(back[0]!.tabs[0]!.panes, { split: "right", ratio: 0.6, a: { pane: { cwd: "/code/api" } }, b: { pane: { cwd: "/tmp" } } });
  // and when only one pane is left, the tab is a tab of one
  const lone = parseTabs(text, (p) => p === "/code/api");
  assert.deepEqual(lone[0]!.tabs[0], { cwd: "/code/api", title: "api" });
});

test("shells in panes count toward the most a window opens", () => {
  const four = { split: "right" as const, ratio: 0.5, a: { split: "down" as const, ratio: 0.5, a: { pane: { cwd: "/a" } }, b: { pane: { cwd: "/b" } } }, b: { split: "down" as const, ratio: 0.5, a: { pane: { cwd: "/c" } }, b: { pane: { cwd: "/d" } } } };
  const tabs = Array.from({ length: 5 }, () => ({ cwd: "/a", title: "a", panes: four }));
  const w = JSON.parse(serializeTabs([{ tabs }])).windows[0];
  const count = (t: { panes?: unknown }) => (t.panes ? JSON.stringify(t.panes).split('"cwd"').length - 1 : 1);
  assert.equal(w.tabs.reduce((n: number, t: { panes?: unknown }) => n + count(t), 0), MAX_TABS);
  const back = parseTabs(serializeTabs([{ tabs }]), () => true)[0]!;
  assert.equal(back.tabs.reduce((n, t) => n + count(t), 0), MAX_TABS);
});

test("the page's list of tabs: open shells only, each in one place", () => {
  const open = new Set(["s1", "s2", "s3", "s4"]);
  const isOpen = (id: string) => open.has(id);
  const list = [
    { id: "s1", title: "api" },
    { id: "s3", title: "web", panes: { split: "right", ratio: 0.5, a: { pane: "s2" }, b: { pane: "s3" } } },
    { id: "s2", title: "again" },
    { id: "gone", title: "x" },
    { id: "s4", title: "solo", panes: { split: "down", ratio: 0.5, a: { pane: "s4" }, b: { pane: "s1" } } },
  ];
  assert.deepEqual(readStrip(list, isOpen), [
    { id: "s1", title: "api", panes: null },
    { id: "s3", title: "web", panes: { split: "right", ratio: 0.5, a: { pane: "s2" }, b: { pane: "s3" } } },
    { id: "s4", title: "solo", panes: null },
  ]);
  assert.deepEqual(readStrip("nope", isOpen), []);
});

test("what is saved for the page's tabs: each pane's folder, the tab in front, shells not listed yet last", () => {
  const strip = readStrip([{ id: "s1", title: "api" }, { id: "s3", title: "web", panes: { split: "right", ratio: 0.4, a: { pane: "s2" }, b: { pane: "s3" } } }], () => true);
  const cwd: Record<string, string> = { s1: "/code/api", s2: "/code/web", s3: "/code/web/src", s4: "/tmp" };
  const saved = savedStrip(strip, ["s1", "s2", "s3", "s4"], (id) => cwd[id]!, (id) => `t-${id}`, "s2");
  assert.deepEqual(saved, {
    tabs: [
      { cwd: "/code/api", title: "t-s1", screen: "s1" },
      { cwd: "/code/web/src", title: "t-s3", screen: "s3", panes: { split: "right", ratio: 0.4, a: { pane: { cwd: "/code/web", screen: "s2" } }, b: { pane: { cwd: "/code/web/src", screen: "s3" } } } },
      { cwd: "/tmp", title: "t-s4", screen: "s4" },
    ],
    active: 1,
  });
  assert.equal(savedStrip(strip, ["s1"], (id) => cwd[id]!, () => "", null).tabs.length, 1);
});

test("each tab and pane keeps its shell's id, which names its kept screen; anything else in that place is dropped", () => {
  const panes = { split: "right" as const, ratio: 0.5, a: { pane: { cwd: "/code/api", screen: "a1b2c3d4e5" } }, b: { pane: { cwd: "/code/web", screen: "../../etc/passwd" } } };
  const text = serializeTabs([{ tabs: [{ cwd: "/code/api", title: "api", screen: "a1b2c3d4e5", panes }, { cwd: "/tmp", title: "tmp", screen: "0f0f0f0f0f" }, { cwd: "/srv", title: "srv", screen: "not hex" }], active: 0 }]);
  const w = JSON.parse(text).windows[0];
  assert.deepEqual(w.tabs[0].panes, { split: "right", ratio: 0.5, a: { pane: { cwd: "/code/api", screen: "a1b2c3d4e5" } }, b: { pane: { cwd: "/code/web" } } });
  assert.equal(w.tabs[1].screen, "0f0f0f0f0f");
  assert.ok(!("screen" in w.tabs[2]) && !text.includes("passwd"));
  const [back] = parseTabs(text, all);
  assert.equal(back!.tabs[0]!.screen, "a1b2c3d4e5");
  assert.deepEqual(back!.tabs[0]!.panes, w.tabs[0].panes);
  assert.equal(back!.tabs[1]!.screen, "0f0f0f0f0f");
  const [odd] = parseTabs(JSON.stringify({ v: 1, windows: [{ tabs: [{ cwd: "/a", title: "a", screen: "../x" }, { cwd: "/b", title: "b", screen: 7 }] }] }), all);
  assert.deepEqual(odd!.tabs, [{ cwd: "/a", title: "a" }, { cwd: "/b", title: "b" }]);
});
