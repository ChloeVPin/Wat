/**
 * The demo machine's coding agents (apps/web-demo/src/agents-sim.ts): what agents_list and
 * agent_keys read there, and what each of the screen's buttons changes, and undo.
 */
import { describe, expect, it } from "vitest";
import { TOOLS } from "@wat/tools/specs";
import { createSim } from "../apps/web-demo/src/sim.ts";

const API = "/Users/sam/code/api";

describe("the demo machine's agents", () => {
  it("reads three agents, the one file two of them changed, and two keys, in the real tools' shape", async () => {
    const sim = createSim();
    const list = await sim.tools.agents_list({});
    expect(TOOLS.agents_list.output.safeParse(list).success).toBe(true);
    expect(list.agents.map((a) => `${a.name} in ${a.folder} on ${a.branch}`)).toEqual([
      "Claude Code in ~/code/api on feat/checkout",
      "Codex in ~/code/api-auth on codex/session-refresh",
      "Gemini CLI in ~/code/landing on main",
    ]);
    // Claude Code started the api server: its port comes from the demo's own list of ports
    expect(list.agents[0]!.ports).toEqual([{ port: 8787, pid: 60233, program: "node" }]);
    expect(list.overlaps).toEqual([{ kind: "same-files", agents: ["52114", "58830"], files: ["src/auth/session.ts"], count: 1, where: "api" }]);
    // the guard asked about one of Claude Code's commands today; the others it asked nothing
    expect(list.agents.map((a) => a.guard && { ...a.guard, last: { ...a.guard.last, at: "" } })).toEqual([
      { asked: 1, stopped: 1, allowed: 0, handedBack: 0, last: { command: "git push --force origin feat/checkout", end: "safe", at: "" } },
      null,
      null,
    ]);
    expect(Date.now() - Date.parse(list.agents[0]!.guard!.last.at)).toBeGreaterThan(40 * 60_000);

    const keys = await sim.tools.agent_keys({});
    expect(TOOLS.agent_keys.output.safeParse(keys).success).toBe(true);
    // pushed first: it has left the machine
    expect(keys.keys.map((k) => [k.rel, k.git, k.site, k.removable])).toEqual([
      [".mcp.json", "pushed", "GitHub", false],
      [".claude/settings.local.json", "unignored", "Anthropic", true],
    ]);
    const pushed = keys.keys[0]!;
    expect(pushed.commit).toMatch(/^[0-9a-f]{7}$/);
    expect(pushed.gitWords).toBe(`It is in a commit on origin/main (${pushed.commit}): it has left this machine. Replace it.`);
    // never the key itself: only its kind
    for (const k of keys.keys) expect(k.setting).toMatch(/\[(GitHub token|Anthropic key)\]/);
    expect(keys.elsewhere).toBe(1);
  });

  it("Save its work copies to a new branch and leaves the agent's folder as it was", async () => {
    const sim = createSim();
    const before = await sim.tools.agents_list({});
    const out = await sim.tools.work_save({ path: `/Users/sam/code/api-auth`, agent: "Codex" });
    expect(out).toMatchObject({ ok: true, files: 3 });
    expect(out.branch).toMatch(/^wat\/saved\/codex-\d{8}-\d{6}$/);
    expect(out.message).toBe(`Saved 3 files to ${out.branch}. The agent's folder is as it was.`);
    const after = await sim.tools.agents_list({});
    expect(after.agents.map((a) => a.uncommittedFiles)).toEqual(before.agents.map((a) => a.uncommittedFiles));
    // saving again the same second gets a name of its own
    const again = await sim.tools.work_save({ path: `/Users/sam/code/api-auth`, agent: "Codex" });
    expect(again.branch).not.toBe(out.branch);
    // undo can't take a branch back by itself: it says how
    const plan = await sim.undo.plan();
    expect(plan).toMatchObject({ can: "how", did: "Saved an agent's work to a branch" });
    expect(plan.steps?.[0]?.cmd).toBe(`git branch -D ${again.branch}`);
  });

  it("Stop stops that agent only; its card goes and the line with it; undo says how to start it again", async () => {
    const sim = createSim();
    const out = await sim.tools.process_kill({ pid: 58830 });
    expect(out).toMatchObject({ ok: true, pid: 58830, message: "Stopped Codex (pid 58830). Its changes stay in ~/code/api-auth." });
    const list = await sim.tools.agents_list({});
    expect(list.agents.map((a) => a.name)).toEqual(["Claude Code", "Gemini CLI"]);
    expect(list.overlaps).toEqual([]);
    // the servers on the demo machine are untouched
    expect(sim.state.ports.map((p) => p.pid)).toEqual([48211, 61904, 60233, 1877]);
    const plan = await sim.undo.plan();
    expect(plan).toMatchObject({ can: "how", did: "Stopped Codex (pid 58830)", title: "Stopping Codex can't be undone" });
    expect(plan.steps?.[0]?.cmd).toBe("cd ~/code/api-auth && codex");
  });

  it("Take it out of the file takes only that approval out, and undo puts the file back", async () => {
    const sim = createSim();
    const { keys } = await sim.tools.agent_keys({});
    const k = keys.find((x) => x.removable)!;
    const out = await sim.tools.agent_key_remove({ file: k.file, id: k.id });
    expect(out).toEqual({ ok: true, message: "Took it out of ~/code/api/.claude/settings.local.json. The agent will ask before running that command again." });
    expect((await sim.tools.agent_keys({})).keys.map((x) => x.rel)).toEqual([".mcp.json"]);
    // a key in a setting the agent needs is never taken out
    const env = keys.find((x) => !x.removable)!;
    expect(await sim.tools.agent_key_remove({ file: env.file, id: env.id })).toMatchObject({ ok: false });
    const plan = await sim.undo.plan();
    expect(plan).toMatchObject({ can: "run", title: "Put settings.local.json back as it was?", button: "Put it back" });
    const done = await sim.undo.run(plan.id);
    expect(done).toMatchObject({ ok: true, title: "settings.local.json is as it was" });
    expect((await sim.tools.agent_keys({})).keys.map((x) => x.rel)).toEqual([".mcp.json", ".claude/settings.local.json"]);
  });

  it("Stop tracking the file untracks and ignores it; a pushed key stays pushed, and says so", async () => {
    const sim = createSim();
    await sim.tools.git_untrack({ repo: API, path: ".mcp.json" });
    await sim.tools.gitignore_add({ repo: API, pattern: ".mcp.json" });
    const k = (await sim.tools.agent_keys({})).keys.find((x) => x.rel === ".mcp.json")!;
    expect(k).toMatchObject({ tracked: false, git: "pushed" });
    expect(sim.state.repos[API].ignore).toContain(".mcp.json");
  });

  it("Add it to .gitignore: the unignored key's file is ignored from then on", async () => {
    const sim = createSim();
    await sim.tools.gitignore_add({ repo: API, pattern: ".claude/settings.local.json" });
    const k = (await sim.tools.agent_keys({})).keys.find((x) => x.rel === ".claude/settings.local.json")!;
    expect(k).toMatchObject({ git: "ignored", gitWords: "git ignores this file, so it stays on this machine." });
  });

  it("Replace it at opens only the sites wat knows, and changes nothing", async () => {
    const sim = createSim();
    const before = JSON.stringify(sim.state.crew);
    expect(await sim.tools.key_page_open({ site: "Anthropic" })).toEqual({ ok: true, url: "https://console.anthropic.com/settings/keys", message: "Opened Anthropic's keys page." });
    expect(await sim.tools.key_page_open({ site: "GitHub" })).toMatchObject({ ok: true, url: "https://github.com/settings/tokens" });
    await expect(sim.tools.key_page_open({ site: "evil.example" } as never)).rejects.toThrow();
    expect(JSON.stringify(sim.state.crew)).toBe(before);
    expect((await sim.undo.plan()).can).toBe("none");
  });

  it("reset puts the story back to its start", async () => {
    const sim = createSim();
    await sim.tools.process_kill({ pid: 52114 });
    const { keys } = await sim.tools.agent_keys({});
    await sim.tools.agent_key_remove({ file: keys[1]!.file, id: keys[1]!.id });
    sim.agents.reset();
    expect((await sim.tools.agents_list({})).agents).toHaveLength(3);
    expect((await sim.tools.agent_keys({})).keys).toHaveLength(2);
  });
});
