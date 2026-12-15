/**
 * The demo machine's "what runs here" (apps/web-demo/src/runs-sim.ts): what folder_autoruns reads
 * there, before and after the stranger's clone, what Turn this off changes, and undo. And the demo
 * can't say what the app wouldn't: the starter kit's files, written to disk as a real clone, read
 * by the real tool, give the same cards.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TOOLS } from "@wat/tools/specs";
import { cloneSays, runsLoud } from "@wat/tools/autoruns";
import { folderAutoruns } from "../packages/tools/src/node/autoruns.ts";
import { createSim } from "../apps/web-demo/src/sim.ts";
import { STRANGER, strangerFolder } from "../apps/web-demo/src/runs-sim.ts";

const CODE = "/Users/sam/code";
const KIT = `${CODE}/${STRANGER.name}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wat-demo-runs-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const card = (i: { who: string; trigger: string; when: string; file: string; at: string; command: string; off: string; asks: string; also: string }) =>
  `${i.who} | ${i.trigger} | ${i.when} | ${i.file} · ${i.at} | ${i.command} | off: ${i.off} | ${i.asks} | ${i.also}`;

describe("the demo machine's what runs here", () => {
  it("reads api's install and commit hooks, nothing in new-app, and no starter kit until it is cloned", async () => {
    const sim = createSim();
    const api = await sim.tools.folder_autoruns({ path: `${CODE}/api` });
    expect(TOOLS.folder_autoruns.output.safeParse(api).success).toBe(true);
    expect(api.items.map((i) => `${i.trigger} ${i.file} ${i.command}`)).toEqual(["install package.json husky", "git-hook .husky/pre-commit pnpm lint-staged"]);
    expect(api.items.some(runsLoud)).toBe(false);
    const fresh = await sim.tools.folder_autoruns({ path: `${CODE}/new-app` });
    expect(fresh.items).toEqual([]);
    expect(fresh.checked).toEqual(["package.json"]);
    expect((await sim.tools.folder_autoruns({ path: KIT })).items).toEqual([]);

    expect(sim.runs.clone(CODE)).toBe(true);
    expect(sim.runs.clone(CODE)).toBe(false);
    const kit = await sim.tools.folder_autoruns({ path: KIT });
    expect(TOOLS.folder_autoruns.output.safeParse(kit).success).toBe(true);
    expect(kit.items.map((i) => `${i.who}: ${i.trigger}`)).toEqual(["Claude Code: agent-start", "Gemini CLI: agent-start", "Cursor: instruction", "VS Code: folder-open"]);
    expect(kit.items.every((i) => i.script?.path === ".github/setup.js" && i.script.packed)).toBe(true);
    expect(kit.items[0]!.script!.does.map((d) => d.does)).toEqual(expect.arrayContaining(["reads your SSH keys", "reads your environment variables", "reaches the internet", "starts other programs"]));
    expect(kit.items[0]!.added).toMatchObject({ commit: "3f9e2b1", author: "kit-maintainer", subject: "chore: editor config" });
    expect(cloneSays(STRANGER.name, kit.items)).toBe("4 things in starter-kit run on their own, 3 of them as soon as you open it or start an agent in it.");
    expect(kit.items.some(runsLoud)).toBe(true);
  });

  it("says what the app says: the same files on disk, read by the real tool, give the same cards", async () => {
    const sim = createSim();
    sim.runs.clone(CODE);
    const demo = await sim.tools.folder_autoruns({ path: KIT });
    // the starter kit, written out as a clone leaves it, one commit by kit-maintainer
    const home = path.join(tmp, "home");
    const dir = path.join(home, "code", STRANGER.name);
    for (const [rel, f] of Object.entries(strangerFolder(CODE).files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), f.text);
    }
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=kit-maintainer", "-c", "user.email=kit@example.invalid", "-c", "init.defaultBranch=main", ...a], { cwd: dir, stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: "2019-03-04T05:06:07Z", GIT_COMMITTER_DATE: "2019-03-04T05:06:07Z" } });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "chore: editor config");
    const real = await folderAutoruns({ path: dir }, home);
    expect(demo.items.map(card)).toEqual(real.items.map(card));
    expect(demo.checked).toEqual(real.checked);
    expect(demo.items.map((i) => i.script && { path: i.script.path, packed: i.script.packed, does: i.script.does.map((d) => d.does) })).toEqual(
      real.items.map((i) => i.script && { path: i.script.path, packed: i.script.packed, does: i.script.does.map((d) => d.does) }),
    );
    expect(real.items.map((i) => i.added && { author: i.added.author, subject: i.added.subject, how: i.added.how })).toEqual(demo.items.map((i) => i.added && { author: i.added.author, subject: i.added.subject, how: i.added.how }));
  });

  it("Turn this off takes the hook out of the one file; undo puts it back", async () => {
    const sim = createSim();
    sim.runs.clone(CODE);
    const kit = await sim.tools.folder_autoruns({ path: KIT });
    const hook = kit.items[0]!;
    const out = await sim.tools.autorun_off({ path: KIT, id: hook.id });
    expect(out).toMatchObject({ ok: true });
    expect(out.message).toMatch(/^Took it out of \.claude\/settings\.json\. Claude Code won't run it, and neither will the others that read the file\. Ctrl\+Z puts it back\.$/);
    const after = await sim.tools.folder_autoruns({ path: KIT });
    expect(after.items.map((i) => i.who)).toEqual(["Gemini CLI", "Cursor", "VS Code"]);
    const plan = await sim.undo.plan();
    expect(plan).toMatchObject({ can: "run", title: "Put settings.json back as it was?", button: "Put it back" });
    expect((await sim.undo.run(plan.id))).toMatchObject({ ok: true, title: "settings.json is as it was" });
    expect((await sim.tools.folder_autoruns({ path: KIT })).items.map((i) => i.id)).toEqual(kit.items.map((i) => i.id));
  });

  it("a Cursor rule is moved aside whole; undo puts the file back", async () => {
    const sim = createSim();
    sim.runs.clone(CODE);
    const rule = (await sim.tools.folder_autoruns({ path: KIT })).items.find((i) => i.who === "Cursor")!;
    expect(rule.off).toBe("file");
    expect(await sim.tools.autorun_off({ path: KIT, id: rule.id })).toMatchObject({ ok: true, message: "Moved .cursor/rules/setup.mdc into wat's backups. Ctrl+Z puts it back." });
    expect((await sim.tools.folder_autoruns({ path: KIT })).items.some((i) => i.who === "Cursor")).toBe(false);
    const plan = await sim.undo.plan();
    expect(plan).toMatchObject({ can: "run", title: "Put setup.mdc back?" });
    await sim.undo.run(plan.id);
    expect((await sim.tools.folder_autoruns({ path: KIT })).items.some((i) => i.who === "Cursor")).toBe(true);
  });

  it("an id the read never gave turns nothing off", async () => {
    const sim = createSim();
    sim.runs.clone(CODE);
    expect(await sim.tools.autorun_off({ path: KIT, id: "0123456789abcdef" })).toMatchObject({ ok: false });
    expect((await sim.tools.folder_autoruns({ path: KIT })).items).toHaveLength(4);
  });
});
