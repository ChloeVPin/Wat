import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { appendEntry, isWatInvocation, lastHookEntry, pickEntry, readHistory, type HistoryEntry } from "../src/history.ts";
import { cleanupTmp, tmpDir } from "./helpers.ts";

afterAll(cleanupTmp);

function entry(cmd: string, extra: Partial<HistoryEntry> = {}): HistoryEntry {
  return { id: `h_${Math.random()}`, cmd, cwd: "/tmp", exit: 1, started: 1, duration: 2, tty: null, tmuxPane: null, ...extra };
}

describe("isWatInvocation", () => {
  it.each([
    "wat",
    "wat why did that fail",
    "  wat",
    "npm test 2>&1 | wat",
    "npm test |& wat what now",
    "wat run -- npm test",
    "noglob wat huh?",
    "FOO=1 wat",
    "./node_modules/.bin/wat",
    "cd x && wat",
    "/usr/local/bin/wat status",
  ])("yes: %s", (cmd) => expect(isWatInvocation(cmd)).toBe(true));

  it.each(["npm run dev", "cat wat.txt", "echo wat", "watch ls", "git commit -m wat", "./wat-thing", "what"])(
    "no: %s",
    (cmd) => expect(isWatInvocation(cmd)).toBe(false),
  );
});

describe("readHistory / pickEntry", () => {
  it("returns [] when there is no file", () => {
    expect(readHistory({ WAT_HOME: join(tmpDir(), "missing") })).toEqual([]);
  });

  it("skips garbage lines and wat invocations", () => {
    const home = tmpDir();
    const lines = [
      JSON.stringify(entry("npm run build", { id: "h_1", exit: 0 })),
      "not json at all",
      '{"id":"h_x"}',
      "",
      JSON.stringify(entry("npm run dev", { id: "h_2", exit: 1 })),
      JSON.stringify(entry("wat", { id: "h_3", exit: 0 })),
      JSON.stringify(entry("wat why", { id: "h_4", exit: 0 })),
    ];
    writeFileSync(join(home, "history.jsonl"), lines.join("\n") + "\n");
    const all = readHistory({ WAT_HOME: home });
    expect(all.map((e) => e.id)).toEqual(["h_1", "h_2", "h_3", "h_4"]);
    expect(pickEntry(all)?.id).toBe("h_2");
    expect(pickEntry(all)?.exit).toBe(1);
  });

  it("is null when only wat invocations were recorded", () => {
    expect(pickEntry([entry("wat"), entry("ls | wat")])).toBeNull();
  });

  it("prefers the terminal wat was typed in", () => {
    const all = [
      entry("make", { id: "mine", tty: "/dev/ttys001" }),
      entry("cargo build", { id: "other", tty: "/dev/ttys002" }),
      entry("wat", { id: "w", tty: "/dev/ttys001" }),
    ];
    expect(pickEntry(all, { tty: "/dev/ttys001", tmuxPane: null })?.id).toBe("mine");
    expect(pickEntry(all, { tty: "/dev/ttys009", tmuxPane: null })?.id).toBe("other");
    expect(pickEntry(all)?.id).toBe("other");
    const panes = [entry("a", { id: "p1", tmuxPane: "%1" }), entry("b", { id: "p2", tmuxPane: "%2" })];
    expect(pickEntry(panes, { tty: null, tmuxPane: "%1" })?.id).toBe("p1");
  });

  it("appendEntry creates WAT_HOME and round-trips nasty commands", () => {
    const home = join(tmpDir(), "deep", "home");
    const nasty = 'echo "q" \\ $HOME \'s\'\nline2\t✓ 日本語';
    appendEntry(entry(nasty, { id: "h_run", source: "run" }), { WAT_HOME: home });
    appendEntry(entry("ls", { id: "h_hook" }), { WAT_HOME: home });
    const all = readHistory({ WAT_HOME: home });
    expect(all[0]?.cmd).toBe(nasty);
    expect(all[0]?.source).toBe("run");
    expect(lastHookEntry(all)?.id).toBe("h_hook");
  });

  it("only reads the tail of a huge file", () => {
    const home = tmpDir();
    mkdirSync(home, { recursive: true });
    const many = Array.from({ length: 5000 }, (_, i) => JSON.stringify(entry(`cmd ${i} ${"x".repeat(100)}`, { id: `h_${i}` })));
    writeFileSync(join(home, "history.jsonl"), many.join("\n") + "\n");
    const all = readHistory({ WAT_HOME: home });
    expect(all.length).toBeGreaterThan(100);
    expect(all.length).toBeLessThan(5000);
    expect(all[all.length - 1]?.id).toBe("h_4999");
  });
});
