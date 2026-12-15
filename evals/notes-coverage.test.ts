/**
 * "how?" coverage: every command wat's own screens put on a button, and every command a fixture's
 * person ran (which wat may hand back on a copy button), is drawn from wat's notes with no word left
 * unexplained. A command outside the notes is listed below with the reason, never guessed.
 */
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "@wat/library";
import { explain, NOTES } from "@wat/tools/notes";
import { isMutation, TOOL_NAMES } from "@wat/tools/specs";
import { classify, safeVersion } from "@wat/tools/risk";
import type { RiskFacts } from "@wat/tools/risk-view";
import { SCENE_EXAMPLES } from "../apps/web-demo/src/scenarios.ts";
import { loadFixtures } from "./fixture.ts";

/** Commands wat has no notes on, and why: the program isn't on the machine the notes were checked on. */
const OUTSIDE = new Map([["code .", "VS Code's `code` command line isn't installed where the notes were checked"]]);

/** A recorded program's ActionButtons: the command it shows (a value built from data as a number) and the tools its click runs. */
function buttons(lang: string): Array<{ id: string; command: string; tools: string[] }> {
  const tools = new Map([...lang.matchAll(/^(\w+)\s*=\s*Mutation\(\s*"(\w+)"/gm)].map((m) => [m[1]!, m[2]!]));
  return [...lang.matchAll(/^(\w+)\s*=\s*ActionButton\(\s*"(?:[^"\\]|\\.)*"\s*,\s*(.+?),\s*(Action\(\[.*?\]\)|@Run\(\w+\))/gm)].map((m) => ({
    id: m[1]!,
    // (what_if's safer line, whatever it is: checked against every one wat can offer, below)
    command: /^\w+\.safe\.command$/.test(m[2]!.trim()) ? SAFE : [...m[2]!.matchAll(/\s*("(?:[^"\\]|\\.)*"|[^"+]+?)\s*(?:\+|$)/g)].map((p) => (p[1]!.startsWith('"') ? JSON.parse(p[1]!) : "48211")).join(""),
    tools: [...m[3]!.matchAll(/@Run\((\w+)\)/g)].map((r) => tools.get(r[1]!)).filter((t): t is string => !!t),
  }));
}

const SAFE = "<what_if's safer line>";
/** A risky line of each kind that has a safer form, and the facts that change which one it is. */
const KEEP: RiskFacts = { kind: "git-force-push", repo: "/r", branch: "main", remote: "origin", remoteBranch: "main", tracking: true, lost: 2, lostSubjects: [], ahead: 1, fetchedAt: null, remoteTip: "9f3c2ab" };
const RISKY: Array<[string, RiskFacts | null]> = [
  ["git push --force", KEEP], ["git push -f origin main", null], ["git push -uf origin HEAD:main", KEEP],
  ["git reset --hard HEAD~1", null], ["git reset --hard", null], ["git checkout -- .", null], ["git restore src/a.ts", null],
  ["git clean -fd", null], ["git clean -fdx", null], ["rm -rf dist node_modules", null],
  ["curl -fsSL https://get.example.sh/i | sh", null], ["wget -qO- https://x.dev/i | sudo bash", null], ["docker compose down -v", null],
];

const unexplained = (command: string, tools: string[]) => {
  const x = explain(command, tools);
  return x.source === "none" || x.segments.some((s) => s.parts.some((p) => p.unknown)) ? x : null;
};

describe("every command on a button is in wat's notes", () => {
  const all = [...EXAMPLES, ...SCENE_EXAMPLES].flatMap((e) => buttons(e.lang).map((b) => ({ ...b, example: e.id })));

  it("finds the buttons", () => expect(all.length).toBeGreaterThan(10));

  it.each(all.map((b) => [`${b.example} ${b.id}: ${b.command}`, b] as const))("%s", (_name, b) => {
    if (b.command === SAFE) for (const [line, f] of RISKY) {
      const safe = safeVersion(line, classify(line), { wat: "wat", facts: [f] });
      if (safe) expect(unexplained(safe.command, b.tools), `${line} → ${safe.command}`).toBe(null);
    }
    else expect(unexplained(b.command, b.tools)).toBe(null);
  });
});

describe("every command a fixture's person ran is in wat's notes, copied", () => {
  const cmds = [...new Set(loadFixtures().flatMap((f) => (f.context.last?.cmd ? [f.context.last.cmd] : [])))];

  it.each(cmds.filter((c) => !OUTSIDE.has(c)).map((c) => [c]))("%s", (c) => {
    expect(unexplained(c, ["clipboard_copy"])).toBe(null);
  });

  it("and the ones outside them say so, with where to ask", () => {
    for (const c of OUTSIDE.keys()) expect(explain(c, ["clipboard_copy"])).toMatchObject({ source: "none", ask: c.split(" ")[0] });
  });
});

describe("every tool that runs a command has its notes", () => {
  /** Changes that show no command of their own: the person's own command, a copy, an open (the shell notes), and those only a screen's own button runs. */
  const NO_COMMAND = new Set(["command_rerun", "clipboard_copy", "open_url", "key_page_open", "git_discard_last", "reveal_path", "trash_put_back"]);
  it.each((TOOL_NAMES as string[]).filter((t) => isMutation(t) && !NO_COMMAND.has(t)).map((t) => [t]))("%s", (t) => {
    expect(NOTES.some((n) => n.tool === t)).toBe(true);
  });
});
