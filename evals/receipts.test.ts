import { describe, expect, it } from "vitest";
import { createParser, dataSources } from "@openuidev/lang-core";
import { EXAMPLES, watLibrary } from "@wat/library";
import { checkProgram } from "./checks.ts";
import { literalsIn, sourcesOf, writtenIn } from "../packages/library/src/host/sources.ts"; // by path: the host entry pulls in fonts and CSS

// "How wat knows" credits each part of a screen with the reads it really uses, from OpenUI's
// DataSources on the parsed program. These pin what it says for the port screen.
const port = EXAMPLES.find((e) => e.id === "port")!;
const parsed = createParser(watLibrary.toJSONSchema(), "Screen").parse(port.lang);
const ds = dataSources(parsed)!;

describe("where a part of a screen came from", () => {
  it("the verdict is the model's words: no read, written into the program", () => {
    const s = sourcesOf(ds, { id: "card", prop: "title" });
    expect(s.queries).toEqual([]);
    expect(s.inside).toEqual([]);
    expect(writtenIn("Port 3000 is taken", s.literals)).toBe(true);
  });

  it("the output lines are copied words too, however an ink mark spaces them out", () => {
    const s = sourcesOf(ds, { id: "card", prop: "evidence" });
    expect(s.queries).toEqual([]);
    expect(writtenIn("Error: listen EADDRINUSE : address already in use :::3000", s.literals)).toBe(true);
  });

  it("a card is not credited with its children's reads: it holds them", () => {
    const s = sourcesOf(ds, { id: "card" });
    expect(s.queries).toEqual([]);
    expect(s.inside).toEqual(["owner"]);
    // what wat writes on the card itself after a fix (from its own watch) is not the model's
    expect(writtenIn("Running on :3001", s.literals)).toBe(false);
  });

  it("the whole screen holds every read", () => {
    expect(sourcesOf(ds, { id: "root" }).inside).toEqual(["owner"]);
  });

  it("a button's command reads the port's owner, and shows the program's line for it", () => {
    const s = sourcesOf(ds, { id: "fix" });
    expect(s.queries).toEqual(["owner"]);
    expect(s.lines).toContain('command: "kill " + owner.pid + " && npm run dev"');
    expect(s.inside).toEqual([]);
  });

  it("a part fed the read whole shows no line for it (`owner: owner` says nothing)", () => {
    const s = sourcesOf(ds, { id: "who" });
    expect(s.queries).toEqual(["owner"]);
    expect(s.lines).toEqual([]);
  });

  it("a button with only written words reads nothing", () => {
    const s = sourcesOf(ds, { id: "other" });
    expect(s.queries).toEqual([]);
    expect(writtenIn("Use 3001 instead", s.literals)).toBe(true);
  });

  it("an unknown part has no sources", () => {
    expect(sourcesOf(ds, { id: "nope" })).toEqual({ queries: [], state: [], lines: [], inside: [], literals: [] });
    expect(sourcesOf(null, { id: "card" }).queries).toEqual([]);
  });

  it("string literals are read with their escapes; nothing else counts", () => {
    expect(literalsIn('"say \\"hi\\"" + owner.pid + "  two  words "')).toEqual(['say "hi"', "two words"]);
    expect(literalsIn("owner.pid + 3")).toEqual([]);
    expect(writtenIn("", ["x y"])).toBe(false);
  });
});

describe("a screen that reads again by itself", () => {
  const prog = (query: string) =>
    `root = Screen([map])\n$pid = 0\nports = ${query}\nstop = Mutation("process_kill", {pid: $pid})\nmap = PortMap(ports, $pid, Action([@Run(stop), @Run(ports)]), stop)`;
  const tools = (query: string) => checkProgram(prog(query)).checks.tools;

  it("may, every few seconds, for a quick read", () => {
    expect(tools('Query("ports_list", {}, {ports: []}, 5)').ok).toBe(true);
    expect(tools('Query("ports_list", {}, {ports: []})').ok).toBe(true);
  });

  it("not more often than every 2 s", () => {
    const t = tools('Query("ports_list", {}, {ports: []}, 1)');
    expect(t.ok).toBe(false);
    expect(t.problems.join("\n")).toMatch(/refresh must be a number of seconds, 2 or more/);
  });

  it("not a slow read: a disk scan every few seconds costs the machine for nothing", () => {
    const t = checkProgram(`root = Screen([x])\njunk = Query("disk_junk", {}, {totalBytes: 0, items: []}, 5)\nx = DiskMap(junk)`).checks.tools;
    expect(t.ok).toBe(false);
    expect(t.problems.join("\n")).toMatch(/disk_junk is too slow to read again every 5 s/);
  });

  it("every example that refreshes passes", () => {
    for (const e of EXAMPLES.filter((x) => /Query\([^\n]*\}, \d+\)\s*$/m.test(x.lang))) expect(checkProgram(e.lang, { screen: e.screen, context: e.context }).checks.tools.ok, e.id).toBe(true);
  });
});
