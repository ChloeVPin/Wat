/**
 * The guard's day: the file the app writes when a guard question is over (node/guardlog.ts), and
 * what an agent's card makes of it (guardToday, guardWords in agents.ts). The file is written for
 * real in a sandbox; the day is worked out on hand-made lines.
 */
import { mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GUARD_ENDS, guardToday, guardWords, type GuardLine } from "../src/agents.ts";
import { guardLogFile, readGuardLine, readGuardLog, recordGuard } from "../src/node/guardlog.ts";
import { TOOLS } from "../src/specs.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

// Built at runtime: GitHub's push protection rejects literal keys, and this one is not real.
const GH = ["ghp", "Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1HgFeDcBa"].join("_");
const HOUR = 3600_000;
/** Noon today, local time, so "today" never crosses midnight in the middle of a test. */
const NOON = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); })();

let sb: Sandbox;
beforeEach(() => { sb = sandbox(); });

describe("the guard log", () => {
  it("keeps one line per question, private to you, with the command as the panel showed it", async () => {
    const cwd = path.join(sb.root, "api");
    mkdirSync(cwd, { recursive: true });
    await recordGuard({ agent: "claude", cwd, command: "git push --force origin main", end: "safe", at: NOON - HOUR }, sb.home);
    await recordGuard({ agent: "codex", cwd, command: `curl -H "Authorization: token ${GH}"\n  https://api.github.com/user`, end: "denied", at: NOON }, sb.home);
    const file = guardLogFile(sb.home);
    expect(file).toBe(path.join(sb.watHome, "guard-log.jsonl"));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(GH);
    const lines = await readGuardLog(sb.home, NOON);
    expect(lines).toEqual([
      { at: new Date(NOON - HOUR).toISOString(), agent: "claude", cwd, command: "git push --force origin main", end: "safe" },
      { at: new Date(NOON).toISOString(), agent: "codex", cwd, command: 'curl -H "Authorization: token [redacted:github-token]" https://api.github.com/user', end: "denied" },
    ]);
  });

  it("cuts a long command, and stores the folder's real path", async () => {
    const real = path.join(sb.root, "real");
    mkdirSync(real, { recursive: true });
    const link = path.join(sb.root, "link");
    symlinkSync(real, link);
    await recordGuard({ agent: "gemini", cwd: link, command: `rm -rf ${"build/".repeat(80)}`, end: "allowed", at: NOON }, sb.home);
    const [line] = await readGuardLog(sb.home, NOON);
    expect(line!.cwd).toBe(real);
    expect(line!.command).toHaveLength(200);
    expect(line!.command.endsWith("…")).toBe(true);
  });

  it("forgets lines older than two days and keeps the last 400", async () => {
    const cwd = sb.root;
    await recordGuard({ agent: "claude", cwd, command: "old", end: "denied", at: NOON - 3 * 24 * HOUR }, sb.home);
    await recordGuard({ agent: "claude", cwd, command: "yesterday", end: "denied", at: NOON - 24 * HOUR }, sb.home);
    expect((await readGuardLog(sb.home, NOON)).map((l) => l.command)).toEqual(["yesterday"]);
    await recordGuard({ agent: "claude", cwd, command: "now", end: "denied", at: NOON }, sb.home);
    expect(readFileSync(guardLogFile(sb.home), "utf8")).not.toContain('"old"');

    const many = Array.from({ length: 405 }, (_, i) => JSON.stringify({ at: new Date(NOON - 1000 + i).toISOString(), agent: "codex", cwd, command: `c${i}`, end: "allowed" }));
    writeFileSync(guardLogFile(sb.home), many.join("\n") + "\n");
    await recordGuard({ agent: "codex", cwd, command: "last", end: "safe", at: NOON }, sb.home);
    const kept = await readGuardLog(sb.home, NOON);
    expect(kept).toHaveLength(400);
    expect(kept[0]!.command).toBe("c6");
    expect(kept.at(-1)!.command).toBe("last");
  });

  it("reads a missing file as no questions, and skips any line that isn't one", async () => {
    expect(await readGuardLog(sb.home, NOON)).toEqual([]);
    const at = new Date(NOON).toISOString();
    const good = { at, agent: "claude", cwd: "/a", command: "x", end: "denied" };
    for (const bad of [
      "not json",
      "null",
      JSON.stringify({ ...good, at: "yesterday" }),
      JSON.stringify({ ...good, agent: "an agent" }),
      JSON.stringify({ ...good, cwd: "relative" }),
      JSON.stringify({ ...good, command: 5 }),
      JSON.stringify({ ...good, command: "x".repeat(201) }),
      JSON.stringify({ ...good, end: "maybe" }),
    ]) expect(readGuardLine(bad)).toBeNull();
    writeFileSync(guardLogFile(sb.home), `garbage\n${JSON.stringify(good)}\n{"half":\n`);
    expect(await readGuardLog(sb.home, NOON)).toEqual([good]);
  });

  it("writes nothing for an agent it doesn't know, a relative folder or an end that isn't one", async () => {
    await recordGuard({ agent: "an agent" as "claude", cwd: sb.root, command: "x", end: "denied" }, sb.home);
    await recordGuard({ agent: "claude", cwd: "code/api", command: "x", end: "denied" }, sb.home);
    await recordGuard({ agent: "claude", cwd: sb.root, command: "x", end: "later" as "denied" }, sb.home);
    expect(await readGuardLog(sb.home)).toEqual([]);
  });

  it("the ends it writes are the ones the screen's contract takes", () => {
    const shape = TOOLS.agents_list.output.shape.agents.element.shape.guard.unwrap().unwrap().shape.last.shape.end;
    expect(shape.options).toEqual([...GUARD_ENDS]);
  });
});

describe("an agent's day with the guard", () => {
  const at = (h: number) => new Date(NOON + h * HOUR).toISOString();
  const line = (o: Partial<GuardLine>): GuardLine => ({ at: at(0), agent: "claude", cwd: "/code/api", command: "git push --force", end: "denied", ...o });
  const claudeInApi = { kind: "claude" as const, cwd: "/code/api/src", repo: "/code/api" };

  it("counts today's questions from this kind of agent anywhere in its repo", () => {
    const lines = [
      line({ at: at(-30), end: "allowed" }), // yesterday
      line({ at: at(-2), cwd: "/code/api/web", end: "allowed" }),
      line({ at: at(-1), end: "handed-back" }),
      line({ agent: "codex", end: "allowed" }), // another kind
      line({ cwd: "/code/api-auth" }), // another folder that only starts the same
      line({ at: at(0.5), command: "rm -rf dist", end: "safe" }),
    ];
    expect(guardToday(lines, claudeInApi, NOON + HOUR)).toEqual({ asked: 3, stopped: 1, allowed: 1, handedBack: 1, last: { command: "rm -rf dist", end: "safe", at: at(0.5) } });
  });

  it("outside git, the agent's own folder is the one that counts; nothing asked is null", () => {
    const lines = [line({ cwd: "/notes" }), line({ cwd: "/notes/sub" })];
    expect(guardToday(lines, { kind: "claude", cwd: "/notes", repo: "" }, NOON)?.asked).toBe(2);
    expect(guardToday(lines, { kind: "claude", cwd: "/notes/sub", repo: "" }, NOON)?.asked).toBe(1);
    expect(guardToday(lines, { kind: "gemini", cwd: "/notes", repo: "" }, NOON)).toBeNull();
    expect(guardToday([], claudeInApi, NOON)).toBeNull();
    // an agent in / outside git: what it asked from /, not from every folder
    expect(guardToday([line({ cwd: "/" }), line({ cwd: "/code/api" })], { kind: "claude", cwd: "/", repo: "" }, NOON)?.asked).toBe(1);
  });

  it("says how the one question ended, without claiming what the agent ran", () => {
    const one = (end: GuardLine["end"]) => guardWords(guardToday([line({ end, command: "git push --force origin main" })], claudeInApi, NOON)!);
    expect(one("denied")).toEqual({ says: "Today the guard asked you about one of its commands, and you denied it:", command: "git push --force origin main" });
    expect(one("safe").says).toBe("Today the guard asked you about one of its commands, and you gave it the safe version instead:");
    expect(one("allowed").says).toBe("Today the guard asked you about one of its commands, and you allowed it once:");
    expect(one("handed-back").says).toBe("Today the guard asked you about one of its commands, and with no answer, its own settings decided:");
  });

  it("adds up several, naming only the ends that happened", () => {
    const words = (...ends: GuardLine["end"][]) => guardWords(guardToday(ends.map((end, i) => line({ end, at: at(i / 10), command: `c${i}` })), claudeInApi, NOON + HOUR)!);
    expect(words("denied", "safe")).toEqual({ says: "Today the guard asked you about 2 of its commands: you stopped 2. The last one:", command: "c1" });
    expect(words("denied", "allowed", "allowed").says).toBe("Today the guard asked you about 3 of its commands: you stopped 1 and allowed 2. The last one:");
    expect(words("handed-back", "safe", "allowed", "handed-back").says).toBe("Today the guard asked you about 4 of its commands: you stopped 1, allowed 1 and left 2 to its own settings. The last one:");
    expect(words("handed-back", "handed-back").says).toBe("Today the guard asked you about 2 of its commands: you left 2 to its own settings. The last one:");
  });
});
