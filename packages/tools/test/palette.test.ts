import { describe, expect, it } from "vitest";
import { guideProgram } from "../src/guide.ts";
import { filterPalette, MAX_RECENT, PALETTE_COMMANDS, PALETTE_GROUPS, paletteItems, paletteSections, pickPalette, remember, type PaletteItem } from "../src/palette.ts";

const items = (recent: string[] = [], mac = false) => paletteItems({ mac, recent });
const names = (list: PaletteItem[]) => list.map((i) => i.name);
const find = (query: string, recent: string[] = []) => names(filterPalette(items(recent), query));

describe("the palette's lines: wat's own commands, as typed in the terminal", () => {
  it("lists each command once, with the words typing it would take", () => {
    const list = items();
    expect(list.map((i) => i.id)).toEqual(PALETTE_COMMANDS.map((c) => c.id));
    expect(new Set(list.map((i) => i.id)).size).toBe(list.length);
    const note = (id: string) => list.find((i) => i.id === id)?.note;
    expect(note("last")).toBe("wat");
    expect(note("runs")).toBe("wat what runs here");
    expect(note("agents")).toBe("wat show me my agents");
    expect(note("git")).toBe("wat show me my git");
    expect(note("if")).toBe("wat if <command>");
    expect(note("runthis")).toBe("wat run this");
    expect(note("guide")).toBe("wat open my field guide");
  });

  it("asks exactly what the terminal would: the words after wat, and nothing for wat on its own", () => {
    const run = (id: string) => items().find((i) => i.id === id)?.run;
    expect(run("last")).toEqual({ ask: null });
    expect(run("runs")).toEqual({ ask: "what runs here" });
    expect(run("disk")).toEqual({ ask: "why is my disk full" });
    expect(run("settings")).toEqual({ settings: true });
  });

  it("the field guide's line is the one guide.ts draws with no model", () => {
    expect(guideProgram(PALETTE_COMMANDS.find((c) => c.id === "guide")!.ask)).not.toBeNull();
  });

  it("no question has an apostrophe or a shell character, so it can be typed as shown", () => {
    for (const c of PALETTE_COMMANDS) if (c.ask) expect(c.ask, c.id).toMatch(/^[a-z ]+$/i);
  });

  it("Settings says where its key is, for a Mac and elsewhere", () => {
    expect(items([], true).find((i) => i.id === "settings")?.note).toBe("⌘, in the panel");
    expect(items([], false).find((i) => i.id === "settings")?.note).toBe("Ctrl+, in the panel");
  });
});

describe("the window's own line: reopen the tab closed last", () => {
  it("is there only while a tab was closed, under Tabs and panes, naming that tab and, on a Mac, its key", () => {
    expect(items().some((i) => i.id === "reopen")).toBe(false);
    expect(paletteItems({ mac: false, reopen: null }).some((i) => i.id === "reopen")).toBe(false);
    const mac = paletteItems({ mac: true, reopen: "api" });
    const at = mac.findIndex((i) => i.id === "reopen");
    expect(mac[at + 1]?.id).toBe("guide");
    expect(mac[at]).toMatchObject({ name: "Reopen closed tab", group: "window", note: "api · ⌘⇧T", run: { window: "reopen" } });
    expect(paletteItems({ mac: false, reopen: "api" }).find((i) => i.id === "reopen")?.note).toBe("api");
  });
  it("is found by what you would call it, and asks the panel nothing", () => {
    const list = paletteItems({ mac: false, reopen: "web\x1b[31m" });
    expect(names(filterPalette(list, "reopen"))[0]).toBe("Reopen closed tab");
    expect(names(filterPalette(list, "undo close"))[0]).toBe("Reopen closed tab");
    const line = list.find((i) => i.id === "reopen")!;
    expect(line.note).not.toMatch(/\x1b/);
    expect(pickPalette(line)).toEqual({ run: { window: "reopen" } });
  });
});

describe("the window's lines for panes", () => {
  it("are there only in wat's terminal, under Tabs and panes, each with its key", () => {
    expect(items().some((i) => i.id.startsWith("split"))).toBe(false);
    const mac = paletteItems({ mac: true, panes: true, reopen: "api" });
    expect(mac.filter((i) => i.group === "window").map((i) => i.id)).toEqual(["split-right", "split-down", "reopen"]);
    expect(mac.find((i) => i.id === "split-right")).toMatchObject({ name: "Split right", note: "⌘D", run: { window: "split-right" } });
    expect(paletteItems({ mac: false, panes: true }).find((i) => i.id === "split-down")?.note).toBe("Ctrl+Shift+E");
  });
  it("are found by what you would call them", () => {
    const list = paletteItems({ mac: false, panes: true });
    expect(names(filterPalette(list, "split"))).toEqual(["Split right", "Split down"]);
    expect(names(filterPalette(list, "pane below"))[0]).toBe("Split down");
  });
});

describe("the window's line for find", () => {
  it("is there only in wat's terminal, first under Tabs and panes, with its key", () => {
    expect(paletteItems({ mac: true, panes: true }).some((i) => i.id === "find")).toBe(false);
    const mac = paletteItems({ mac: true, panes: true, find: true, reopen: "api" });
    expect(mac.filter((i) => i.group === "window").map((i) => i.id)).toEqual(["find", "split-right", "split-down", "reopen"]);
    expect(mac.find((i) => i.id === "find")).toMatchObject({ name: "Find", note: "⌘F", run: { window: "find" } });
    expect(paletteItems({ mac: false, find: true }).find((i) => i.id === "find")?.note).toBe("Ctrl+Shift+F");
  });
  it("is found by what you would call it", () => {
    const list = paletteItems({ mac: false, panes: true, find: true });
    expect(names(filterPalette(list, "find"))[0]).toBe("Find");
    expect(names(filterPalette(list, "search"))[0]).toBe("Find");
    expect(names(filterPalette(list, "split"))).toEqual(["Split right", "Split down"]);
    expect(pickPalette(list.find((i) => i.id === "find")!)).toEqual({ run: { window: "find" } });
  });
});

describe("the groups: a few, each under a small heading, while nothing is typed", () => {
  const all = (recent: string[] = []) => paletteItems({ mac: false, recent, panes: true, find: true, reopen: "api" });
  const groups = (list: PaletteItem[], query = "") => paletteSections(list, query).map((g) => [g.name, g.items.map((i) => i.id)]);

  it("each line is in one group, the groups in their order, and the keys go through them as one list", () => {
    expect(PALETTE_GROUPS.map((g) => g.name)).toEqual(["This tab", "Agents and git", "This machine", "Tabs and panes", "wat", "Asked before"]);
    expect(groups(all(["why is the build slow"]))).toEqual([
      ["This tab", ["last", "runs", "if", "runthis"]],
      ["Agents and git", ["agents", "changed", "git", "branches", "standup", "undo"]],
      ["This machine", ["disk", "ports", "trash", "size"]],
      ["Tabs and panes", ["find", "split-right", "split-down", "reopen"]],
      ["wat", ["guide", "settings"]],
      ["Asked before", ["recent-0"]],
    ]);
    // (one list, in the groups' order: what Up and Down move through, headings left out)
    const list = all(["why is the build slow"]);
    expect(paletteSections(list, "").flatMap((g) => g.items)).toEqual(list);
  });

  it("a group with nothing in it has no heading", () => {
    expect(groups(items()).map(([name]) => name)).toEqual(["This tab", "Agents and git", "This machine", "wat"]);
  });

  it("only wat typed is nothing typed; any word gives one ranked list, with no headings", () => {
    expect(groups(all(), "  wat ")).toEqual(groups(all()));
    const found = paletteSections(all(), "git");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "found", name: null });
    expect(names(found[0]!.items)).toEqual(names(filterPalette(all(), "git")));
    expect(paletteSections(all(), "zebra")).toEqual([{ id: "found", name: null, items: [] }]);
  });
});

describe("questions asked lately", () => {
  it("remember: newest first, once each whatever the case or spacing, at most six", () => {
    let list: string[] = [];
    for (const q of ["why does npm test fail", "how big is ~/Downloads", "Why does  npm test fail ", "", null, "a\u0007bell"]) list = remember(list, q);
    expect(list).toEqual(["Why does npm test fail", "how big is ~/Downloads"]);
    for (let i = 0; i < 10; i++) list = remember(list, `question ${i}`);
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toBe("question 9");
    expect(remember([], "x".repeat(501))).toEqual([]);
  });

  it("come after wat's own lines, in their own group, say they were asked before, and ask themselves again", () => {
    const list = items(["why does npm test fail"]);
    const last = list.at(-1)!;
    expect(last).toMatchObject({ name: "why does npm test fail", group: "recent", note: "asked before", run: { ask: "why does npm test fail" }, recent: true });
  });

  it("a question that is one of the commands is not listed twice", () => {
    const list = items(["What runs here", "show me my agents?", "why is the build slow"]);
    expect(list.filter((i) => i.recent).map((i) => i.name)).toEqual(["show me my agents?", "why is the build slow"]);
    expect(list.filter((i) => /what runs here/i.test(i.name))).toHaveLength(1);
  });
});

describe("typing finds lines: several words, any order, any case", () => {
  it("nothing typed, or only wat: every line, in order", () => {
    expect(find("")).toEqual(names(items()));
    expect(find("  wat  ")).toEqual(names(items()));
  });

  it("by name, by its wat words, or by the words it goes by", () => {
    expect(find("runs")[0]).toBe("What runs here");
    expect(find("AGENTS")[0]).toBe("My agents at work");
    expect(find("standup")).toEqual(["What I did yesterday"]);
    expect(find("ports")[0]).toBe("Dev servers and ports");
    expect(find("settings")).toEqual(["Settings"]);
    expect(find("field")).toEqual(["My field guide"]);
    expect(find("wat which branches")).toEqual(["Branches I can delete"]);
  });

  it("every word has to be there, in any order", () => {
    expect(find("git drawn")).toEqual(["My git, drawn"]);
    expect(find("drawn git")).toEqual(["My git, drawn"]);
    expect(find("here what")).toEqual(["What runs here"]);
    expect(find("git zebra")).toEqual([]);
  });

  it("a word that starts the name comes before one found only among the words it goes by", () => {
    expect(find("git")).toEqual(["My git, drawn", "Branches I can delete", "Undo my last commit"]);
  });

  it("finds questions asked lately by their own words; 'asked before' finds none", () => {
    expect(find("npm fail", ["why does npm test fail"])).toEqual(["why does npm test fail"]);
    expect(find("asked", ["why does npm test fail"])).toEqual([]);
  });

  it("after wat if, the rest is the command: that line first, asking it", () => {
    const got = filterPalette(items(), "if git push --force");
    expect(got[0]).toMatchObject({ name: "What a command would do", note: "wat if git push --force", run: { ask: "if git push --force" } });
    expect(got).toHaveLength(1);
    expect(filterPalette(items(), "wat If  rm -rf  dist")[0]?.run).toEqual({ ask: "if rm -rf dist" });
    expect(filterPalette(items(), "how big is ~/Downloads")[0]?.run).toEqual({ ask: "how big is ~/Downloads" });
  });

  it("wat if with nothing after it is still just that line", () => {
    expect(find("if")).toEqual(["What a command would do"]);
    expect(find("if ")).toEqual(["What a command would do"]);
  });
});

describe("Enter on a line", () => {
  it("runs it, or puts wat if in the field for the command to be typed", () => {
    const list = items(["why is the build slow"]);
    const at = (id: string) => list.find((i) => i.id === id)!;
    expect(pickPalette(at("runs"))).toEqual({ run: { ask: "what runs here" } });
    expect(pickPalette(at("last"))).toEqual({ run: { ask: null } });
    expect(pickPalette(at("settings"))).toEqual({ run: { settings: true } });
    expect(pickPalette(at("if"))).toEqual({ fill: "if " });
    expect(pickPalette(at("size"))).toEqual({ fill: "how big is " });
    expect(pickPalette(list.at(-1)!)).toEqual({ run: { ask: "why is the build slow" } });
    expect(pickPalette(filterPalette(list, "if git push")[0]!)).toEqual({ run: { ask: "if git push" } });
  });
});
