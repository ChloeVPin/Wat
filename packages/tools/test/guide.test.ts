/**
 * The field guide: which tool calls draw a line, what each line keeps (and never keeps), and the
 * file itself: atomic writes, many fixes at once, a corrupt file set aside, a newer one left alone,
 * `forget`, and the field_guide read tool.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { didLine, emptyGuide, folderName, Guide, GUIDE_PAGES, guideNoteFor, guideProgram, metBy, nth, pageNotes, parseGuide, recordMet, times } from "../src/guide.ts";
import { NOTES } from "../src/notes.ts";
import { createGuardedNodeTools, forgetGuide, guideFile, readGuide, recordToolRun, updateGuide } from "../src/node/index.ts";
import { TOOLS } from "../src/specs.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

const at = "2026-12-02T10:00:00.000Z";
const mac = { platform: "mac" as const, home: "/Users/sam", cwd: "/Users/sam/code/api", at };

describe("which calls meet a command", () => {
  it("every write tool with a noted command maps to its note; copies, opened pages and reruns meet nothing", () => {
    expect(guideNoteFor("process_kill", { pid: 1 }, "mac")).toBe("ports.kill");
    expect(guideNoteFor("git_pull_rebase", { repo: "/r" }, "mac")).toBe("git.pull-rebase");
    expect(guideNoteFor("git_undo_commit", { repo: "/r", mode: "soft" }, "mac")).toBe("git.reset-soft");
    expect(guideNoteFor("git_undo_commit", { repo: "/r", mode: "amend-message" }, "mac")).toBe("git.amend");
    expect(guideNoteFor("git_delete_branches", { repo: "/r", branches: ["a"], remote: true }, "mac")).toBe("git.push-delete");
    expect(guideNoteFor("git_delete_branches", { repo: "/r", branches: ["a"] }, "mac")).toBe("git.branch-d");
    expect(guideNoteFor("docker_start", {}, "mac")).toBe("docker.start-mac");
    expect(guideNoteFor("docker_start", {}, "linux")).toBe("docker.start-linux");
    expect(guideNoteFor("docker_remove", { images: ["x"] }, "mac")).toBe("docker.image-rm");
    expect(guideNoteFor("docker_remove", { volumes: ["v"] }, "mac")).toBeNull();
    expect(guideNoteFor("trash_paths", { paths: ["/x"] }, "mac")).toBe("files.trash");
    expect(guideNoteFor("media_convert", {}, "mac")).toBe("ffmpeg.gif");
    for (const t of ["clipboard_copy", "open_url", "reveal_path", "command_rerun", "trash_put_back", "git_discard_last"]) expect(guideNoteFor(t, {}, "mac")).toBeNull();
  });

  it("every note a button can run is on one of the six pages, and each page knows its own", () => {
    const all = GUIDE_PAGES.flatMap((p) => pageNotes(p.id, "linux"));
    expect(all).toHaveLength(NOTES.length - 1); // (the mac-only Docker start is not a Linux command)
    expect(pageNotes("docker", "mac")).toContain("docker.start-mac");
    expect(pageNotes("docker", "mac")).not.toContain("docker.start-linux");
    expect(pageNotes("git", "mac")).toHaveLength(11);
    expect(pageNotes("files", "linux")).toEqual(["files.chmod", "files.trash", "files.key-out", "files.autorun-off", "files.put-back"]);
  });

  it("a failed call meets nothing", () => {
    expect(metBy("git_push", { repo: "/r", commits: 1 }, { ok: false, message: "rejected" }, mac)).toBeNull();
  });
});

describe("what a line keeps", () => {
  it("the tool's own words, one line, home as ~, secrets redacted, never longer than a line", () => {
    expect(didLine("Pushed 2 commits to origin/main.\nmore text")).toBe("Pushed 2 commits to origin/main.");
    expect(didLine("Moved /Users/sam/code/old/node_modules to the Trash", "/Users/sam")).toBe("Moved ~/code/old/node_modules to the Trash");
    expect(didLine("token ghp_" + "a".repeat(36) + " used")).not.toMatch(/ghp_a/);
    expect(didLine("x".repeat(400)).length).toBeLessThanOrEqual(140);
  });

  it("a folder's name, never a path; the home folder is ~", () => {
    expect(folderName("/Users/sam/code/api/", "/Users/sam")).toBe("api");
    expect(folderName("/Users/sam", "/Users/sam")).toBe("~");
    expect(folderName("")).toBe("");
  });

  it("the repo or project the call names, else the terminal's folder; a fallback line when the tool says nothing", () => {
    expect(metBy("git_push", { repo: "/Users/sam/code/web", commits: 2 }, { ok: true, message: "Pushed 2 commits." }, mac)).toEqual({ id: "git.push", did: "Pushed 2 commits.", in: "web", at });
    expect(metBy("process_kill", { pid: 5 }, { ok: true, message: "" }, mac)).toEqual({ id: "ports.kill", did: "Stopped a process.", in: "api", at });
    expect(metBy("chmod_exec", { path: "/Users/sam/code/api/scripts/deploy.sh" }, { ok: true, message: "" }, mac)!.in).toBe("scripts");
  });

  it("recording bumps runs and keeps first dates; a new note starts the guide's `since`", () => {
    let g = recordMet(emptyGuide(), { id: "git.push", did: "Pushed 1 commit.", in: "api", at });
    expect(g.since).toBe("2026-12-02");
    g = recordMet(g, { id: "git.push", did: "Pushed 3 commits.", in: "web", at: "2026-12-09T10:00:00.000Z" });
    expect(g.entries).toEqual([{ id: "git.push", runs: 2, typed: 0, firstAt: at, lastAt: "2026-12-09T10:00:00.000Z", lastDid: "Pushed 3 commits.", lastIn: "web" }]);
    expect(g.since).toBe("2026-12-02");
  });

  it("counts in words", () => {
    expect([1, 2, 3].map(times)).toEqual(["once", "twice", "3 times"]);
    expect([2, 3, 4, 11, 21, 22].map(nth)).toEqual(["Second", "Third", "4th", "11th", "21st", "22nd"]);
  });
});

describe("parse", () => {
  it("takes a good file, keeps one entry per note, fills defaults", () => {
    const g = parseGuide(JSON.stringify({ v: 1, entries: [{ id: "a", runs: 1, firstAt: at, lastAt: at }, { id: "a", runs: 9, firstAt: at, lastAt: at }] }));
    expect(g.entries).toHaveLength(1);
    expect(g.entries[0]!.runs).toBe(1);
    expect(g.pledges).toEqual([]);
  });
  it("names what is wrong", () => {
    expect(() => parseGuide("{")).toThrow(/isn't valid JSON/);
    expect(() => parseGuide('{"v":1,"entries":"no"}')).toThrow(/doesn't look like a field guide/);
    expect(() => parseGuide('{"v":2,"entries":[]}')).toThrow(/newer wat/);
  });
  it("the tool's output schema is the guide", () => {
    expect(TOOLS.field_guide.output).toBe(Guide);
    expect(TOOLS.field_guide.output.safeParse(emptyGuide()).success).toBe(true);
  });
});

describe("opening it without a model", () => {
  it("knows its own asks and nothing else", () => {
    expect(guideProgram("open my field guide")).toMatch(/fg = FieldGuide\(g\)\ng = Query\("field_guide"/);
    expect(guideProgram("Open my field guide at git")).toMatch(/FieldGuide\(g, "git"\)/);
    expect(guideProgram("field guide")).not.toBeNull();
    expect(guideProgram("open my field guide at nowhere")).toBeNull();
    expect(guideProgram("what have I learned about git")).toBeNull();
    expect(guideProgram(null)).toBeNull();
  });
});

describe("the file", () => {
  let sb: Sandbox;
  beforeEach(() => {
    sb = sandbox();
  });

  it("no file is an empty guide; a run writes it 0600, atomically, and the read tool returns it", async () => {
    expect(await readGuide()).toEqual(emptyGuide());
    const met = await recordToolRun("git_push", { repo: path.join(sb.root, "api"), commits: 1 }, { ok: true, message: `Pushed 1 commit from ${sb.home}/code/api.` }, { home: sb.home });
    expect(met?.id).toBe("git.push");
    const file = guideFile();
    expect(file).toBe(path.join(sb.watHome, "field-guide.json"));
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const g = await createGuardedNodeTools().field_guide!({});
    expect(g).toMatchObject({ v: 1, entries: [{ id: "git.push", runs: 1, lastIn: "api", lastDid: "Pushed 1 commit from ~/code/api." }] });
    expect(readdirSync(sb.watHome).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    // what the file holds: ids, counts, dates, a folder's name, one line. Never the arguments.
    expect(readFileSync(file, "utf8")).not.toContain(sb.root);
  });

  it("twenty fixes finishing at once all count", async () => {
    await Promise.all(Array.from({ length: 20 }, () => recordToolRun("process_kill", { pid: 1 }, { ok: true, message: "Stopped." }, { home: sb.home })));
    expect((await readGuide()).entries[0]!.runs).toBe(20);
  });

  it("a corrupt file is set aside, never deleted, and the reader says so; the next read is empty and the next run starts again", async () => {
    writeFileSync(guideFile(), "{ not json");
    await expect(readGuide()).rejects.toThrow(/Set aside as field-guide\.bad-/);
    const aside = readdirSync(sb.watHome).filter((f) => f.startsWith("field-guide.bad-"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(path.join(sb.watHome, aside[0]!), "utf8")).toBe("{ not json");
    expect(await readGuide()).toEqual(emptyGuide());
    writeFileSync(guideFile(), "[]");
    await recordToolRun("git_push", { repo: "/x", commits: 1 }, { ok: true, message: "ok" }, { home: sb.home });
    expect((await readGuide()).entries).toHaveLength(1);
    expect(readdirSync(sb.watHome).filter((f) => f.startsWith("field-guide.bad-"))).toHaveLength(2);
  });

  it("a newer wat's file is left exactly as it is, and nothing is recorded over it", async () => {
    writeFileSync(guideFile(), '{"v":2,"entries":[]}');
    await expect(readGuide()).rejects.toThrow(/newer wat/);
    expect(await recordToolRun("git_push", { repo: "/x", commits: 1 }, { ok: true }, { home: sb.home })).toBeNull();
    expect(readFileSync(guideFile(), "utf8")).toBe('{"v":2,"entries":[]}');
  });

  it("a guide that can't be written never fails the fix", async () => {
    mkdirSync(guideFile(), { recursive: true }); // a folder where the file should be
    expect(await recordToolRun("git_push", { repo: "/x", commits: 1 }, { ok: true }, { home: sb.home })).toBeNull();
    await expect(readGuide()).rejects.toThrow(/it is a folder/);
  });

  it("forget empties it", async () => {
    await updateGuide((g) => recordMet(g, { id: "git.push", did: "", in: "", at }));
    expect(await forgetGuide()).toBe(true);
    expect(existsSync(guideFile())).toBe(false);
    expect(await readGuide()).toEqual(emptyGuide());
    expect(await forgetGuide()).toBe(false);
  });
});
