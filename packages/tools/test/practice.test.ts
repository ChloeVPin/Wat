/**
 * Your turn: which commands are offered, what a recorded line means for the card (`hear`), what
 * the card then says (`coachLine`), the guide's counters (pledge, passed, typed, retiring), what the
 * shell hook's history gives the card (`seenSince`), and the writes to the field guide file.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { emptyGuide, type Guide } from "../src/guide.ts";
import { noteById } from "../src/notes.ts";
import {
  askedSegment, byHandSkips, cardShows, coachLine, firstErrorLine, hear, isPledged, machineKnown, offerShows, passOffer, practicable, recordTyped, RETIRE, setPledge, typedCount,
} from "../src/practice.ts";
import { guideFile, passInGuide, pledgeInGuide, readGuide, typedInGuide } from "../src/node/index.ts";
import { inTerminal, seenSince } from "../src/node/history.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

const at = "2026-12-09T10:00:00.000Z";
const note = (id: string) => noteById(id)!;

describe("which commands wat asks you to type", () => {
  it("not where a typo loses work or wat can't undo it, nor ffmpeg; the rest that run a shell command", () => {
    for (const id of ["ports.kill", "git.pull-rebase", "git.push", "git.amend", "git.revert", "git.branch-d", "node.add", "docker.start-mac", "docker.start-linux", "files.chmod"]) expect(practicable(id), id).toBe(true);
    for (const id of ["git.reset-soft", "git.reset-mixed", "git.rm-cached", "git.push-delete", "git.ignore", "docker.image-rm", "files.trash", "ffmpeg.gif"]) expect(practicable(id), id).toBe(false);
    expect(practicable("no.such")).toBe(false);
  });

  it("says what typing it skips where wat's own run guards it (the backup ref)", () => {
    expect(byHandSkips("git.pull-rebase")).toMatch(/backup ref/);
    expect(byHandSkips("ports.kill")).toBeUndefined();
  });
});

describe("the guide's counters", () => {
  const g0: Guide = { ...emptyGuide(), entries: [{ id: "ports.kill", runs: 1, typed: 0, firstAt: at, lastAt: at, lastDid: "", lastIn: "api" }] };

  it("the offer shows until passed over three times, or typed three times; a pledge keeps it", () => {
    expect(offerShows(g0, "ports.kill")).toBe(true);
    let g = g0;
    for (let i = 0; i < 5; i++) g = passOffer(g, "ports.kill");
    expect(g.passed["ports.kill"]).toBe(RETIRE);
    expect(offerShows(g, "ports.kill")).toBe(false);
    expect(offerShows(setPledge(g, "ports.kill", true), "ports.kill")).toBe(true);
    expect(offerShows(g0, "git.reset-soft")).toBe(false);
  });

  it("passing over a pledged command counts nothing; a pledge for one not practised is refused", () => {
    const p = setPledge(g0, "ports.kill", true);
    expect(passOffer(p, "ports.kill").passed).toEqual({});
    expect(setPledge(g0, "git.reset-soft", true).pledges).toEqual([]);
    expect(isPledged(setPledge(p, "ports.kill", false), "ports.kill")).toBe(false);
    expect(setPledge(p, "ports.kill", true).pledges).toEqual(["ports.kill"]);
  });

  it("typed: counted, first date kept, the pledge used up; three typed retires the card and the offer", () => {
    let g = setPledge(g0, "ports.kill", true);
    expect(cardShows(g, "ports.kill")).toBe(true);
    g = recordTyped(g, { id: "ports.kill", at, in: "new-app" });
    expect(g.entries[0]).toMatchObject({ runs: 1, typed: 1, typedAt: at, lastAt: at, lastIn: "new-app" });
    expect(g.pledges).toEqual([]);
    expect(cardShows(g, "ports.kill")).toBe(false);
    const later = "2026-12-10T10:00:00.000Z";
    g = recordTyped(recordTyped(setPledge(g, "ports.kill", true), { id: "ports.kill", at: later, in: "new-app" }), { id: "ports.kill", at: later, in: "new-app" });
    expect(typedCount(g, "ports.kill")).toBe(3);
    expect(g.entries[0]!.typedAt).toBe(at);
    expect(cardShows(setPledge(g, "ports.kill", true), "ports.kill")).toBe(false);
    expect(offerShows(g, "ports.kill")).toBe(false);
  });

  it("a command typed that wat never ran gets its own entry; one not practised is not recorded", () => {
    const g = recordTyped(emptyGuide(), { id: "git.push", at, in: "api" });
    expect(g.entries).toEqual([{ id: "git.push", runs: 0, typed: 1, firstAt: at, lastAt: at, typedAt: at, lastDid: "", lastIn: "api" }]);
    expect(recordTyped(emptyGuide(), { id: "files.trash", at, in: "api" }).entries).toEqual([]);
  });
});

describe("what a recorded line means for the card", () => {
  it("the asked segment is the one the note fits; a slot not known yet asks nothing", () => {
    expect(askedSegment("kill 48211 && npm run dev", note("ports.kill"))).toBe("kill 48211");
    expect(askedSegment("kill <pid> && npm run dev", note("ports.kill"))).toBeNull();
    expect(askedSegment("git pull --rebase", note("git.pull-rebase"))).toBe("git pull --rebase");
    expect(machineKnown("{pid}")).toBe(true);
    expect(machineKnown("git")).toBe(false);
  });

  it("typed, failed, wrong value, missed part, or nothing to do with it", () => {
    const pull = (cmd: string, exit = 0) => hear("git.pull-rebase", "git pull --rebase", { cmd, exit });
    expect(pull("git pull --rebase")).toEqual({ state: "typed", ran: "git pull --rebase", exit: 0 });
    expect(pull("git pull --rebase", 128)).toMatchObject({ state: "failed", exit: 128 });
    expect(pull("git pull", 128)).toEqual({ state: "missed", ran: "git pull", exit: 128, missing: "--rebase" });
    expect(pull("git status")).toBeNull();
    expect(pull("ls -la")).toBeNull();
    expect(pull("git stash && git pull --rebase")).toMatchObject({ state: "typed", ran: "git pull --rebase" });
    const kill = (cmd: string, exit = 0) => hear("ports.kill", "kill 48211", { cmd, exit });
    expect(kill("kill 48211")).toMatchObject({ state: "typed" });
    expect(kill("kill 48121", 1)).toEqual({ state: "wrong", ran: "kill 48121", exit: 1, slot: "pid", want: "48211", got: "48121" });
    expect(kill("kill 48211 && npm run dev")).toMatchObject({ state: "typed", ran: "kill 48211" });
    // nothing to hear for a command wat doesn't ask you to type
    expect(hear("git.reset-soft", "git reset --soft HEAD~1", { cmd: "git reset --soft HEAD~1", exit: 0 })).toBeNull();
  });

  it("coaches from the note and the line, never more than one sentence or two", () => {
    expect(coachLine({ state: "missed", ran: "git pull", exit: 128, missing: "--rebase" })).toBe("Close. The missing part is --rebase.");
    expect(coachLine({ state: "failed", ran: "git pull --rebase", exit: 128 })).toBe("That was the right command. It failed for another reason.");
    expect(coachLine({ state: "wrong", ran: "kill 48121", exit: 1, slot: "pid", want: "48211", got: "48121" }, { port: true })).toBe("Nothing stopped. The pid on the port is 48211.");
    expect(coachLine({ state: "wrong", ran: "kill 48121", exit: 0, slot: "pid", want: "48211", got: "48121" }, { port: true })).toBe("That stopped pid 48121, not the one wat found. The pid on the port is 48211.");
    expect(coachLine({ state: "typed", ran: "kill 48211", exit: 0 })).toBe("");
  });

  it("the error line is the first that reads as one, else the last", () => {
    expect(firstErrorLine("hint: You have divergent branches\nfatal: Need to specify how to reconcile divergent branches.")).toBe("fatal: Need to specify how to reconcile divergent branches.");
    expect(firstErrorLine("one\ntwo\n")).toBe("two");
  });
});

describe("what the shell hook saw", () => {
  let sb: Sandbox;
  const hist = (rows: object[]) => writeFileSync(path.join(sb.watHome, "history.jsonl"), rows.map((r) => JSON.stringify(r) + "\n").join(""));
  beforeEach(() => {
    sb = sandbox();
    rmSync(sb.watHome, { recursive: true, force: true });
    mkdirSync(path.join(sb.watHome, "capture"), { recursive: true });
  });

  it("only this terminal, only after `since`, never wat itself; its captured error line when it failed", async () => {
    const t0 = 1_765_300_000_000;
    hist([
      { id: "h_old", cmd: "git pull", cwd: "/x", exit: 1, started: t0 - 5000, duration: 1, tty: "/dev/ttys001" },
      { id: "h_other", cmd: "git pull", cwd: "/x", exit: 1, started: t0 + 1000, duration: 1, tty: "/dev/ttys002" },
      { id: "h_wat", cmd: "wat", cwd: "/x", exit: 0, started: t0 + 1500, duration: 1, tty: "/dev/ttys001" },
      { id: "h_miss", cmd: "git pull", cwd: "/x", exit: 128, started: t0 + 2000, duration: 1, tty: "/dev/ttys001" },
      { id: "h_ok", cmd: "git pull --rebase", cwd: "/x", exit: 0, started: t0 + 3000, duration: 1, tty: "/dev/ttys001" },
    ]);
    writeFileSync(path.join(sb.watHome, "capture", "h_miss.log"), "hint: You have divergent branches\nfatal: Need to specify how to reconcile divergent branches.\n");
    const seen = await seenSince(t0, { tty: "/dev/ttys001", tmuxPane: null });
    expect(seen.map((s) => s.id)).toEqual(["h_miss", "h_ok"]);
    expect(seen[0]).toMatchObject({ cmd: "git pull", exit: 128, line: "fatal: Need to specify how to reconcile divergent branches." });
    expect(seen[1]!.line).toBeUndefined();
    expect(await seenSince(t0, { tty: null, tmuxPane: null })).toEqual([]);
  });

  it("inside tmux, the pane decides", () => {
    expect(inTerminal({ tty: "/dev/ttys001", tmuxPane: "%3" }, { tty: "/dev/ttys001", tmuxPane: "%3" })).toBe(true);
    expect(inTerminal({ tty: "/dev/ttys001", tmuxPane: "%4" }, { tty: "/dev/ttys001", tmuxPane: "%3" })).toBe(false);
    expect(inTerminal({ tty: "/dev/ttys002", tmuxPane: "" }, { tty: "/dev/ttys001", tmuxPane: null })).toBe(false);
  });

  it("commands are redacted before the panel sees them", async () => {
    const t0 = 1_765_300_000_000;
    hist([{ id: "h_k", cmd: "GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 git push", cwd: "/x", exit: 0, started: t0 + 1, duration: 1, tty: "/dev/ttys001" }]);
    const [s] = await seenSince(t0, { tty: "/dev/ttys001", tmuxPane: null });
    expect(s!.cmd).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

describe("the field guide file", () => {
  beforeEach(() => void sandbox());

  it("pledge, pass and typed write it atomically, 0600; commands not practised are refused", async () => {
    await pledgeInGuide("git.pull-rebase", true);
    if (process.platform !== "win32") expect(statSync(guideFile()).mode & 0o777).toBe(0o600);
    expect((await readGuide()).pledges).toEqual(["git.pull-rebase"]);
    await passInGuide("ports.kill");
    await passInGuide("git.pull-rebase");
    expect((await readGuide()).passed).toEqual({ "ports.kill": 1 });
    const g = await typedInGuide("git.pull-rebase", path.join(process.env.HOME!, "code", "api"), undefined, at);
    expect(g.entries).toEqual([{ id: "git.pull-rebase", runs: 0, typed: 1, firstAt: at, lastAt: at, typedAt: at, lastDid: "", lastIn: "api" }]);
    expect(g.pledges).toEqual([]);
    expect(readFileSync(guideFile(), "utf8")).not.toContain(process.env.HOME!);
    await expect(pledgeInGuide("git.reset-soft", true)).rejects.toThrow();
    await expect(passInGuide("files.trash")).rejects.toThrow();
    await expect(typedInGuide("ffmpeg.gif", "/x")).rejects.toThrow();
  });
});
