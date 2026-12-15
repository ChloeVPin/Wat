/**
 * Undo, for real: every inverse in scratch repos and folders, and every way it refuses when the
 * world changed since wat acted (it then changes nothing and says how to do it by hand).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createNodeTools, inRun, listActions, passUndo, planUndo, runUndo } from "../src/node/index.ts";
import { commit, makeRepo, sandbox, sh, write, type Sandbox } from "./helpers.ts";

// Each git test spawns a few dozen git processes. Alone that is well under a second; inside
// `pnpm check` on a 4-core CI runner, beside the visual, flow and e2e browsers, one test was seen
// to take over 30 s (the whole file 83 s). The git describes get room for that; what they check is
// the same.
const GIT = { timeout: 120_000 };

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
const head = (repo: string) => sh(repo, "git", "rev-parse", "HEAD");
const status = (repo: string) => sh(repo, "git", "status", "--porcelain");
const linux = process.platform === "linux";

beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });

/** Plan, check the plan names what it should, run it: the two presses of Ctrl+Z. */
async function undoOnce() {
  const plan = await planUndo();
  return { plan, done: plan.can === "run" ? await runUndo(plan.id) : null };
}
/** Everything undo has left to do is set aside, so each test starts from its own changes. */
async function clearLog() {
  for (let i = 0; i < 50; i++) {
    const plan = await planUndo();
    if (plan.can === "none") return;
    if (plan.can === "how") await passUndo(plan.id);
    else if (!(await runUndo(plan.id)).ok) await passUndo(plan.id);
  }
}

describe.skipIf(!linux)("trash: put back from exactly where wat put it", () => {
  const trash = () => path.join(sb.home, ".local/share/Trash");
  const junk = (name: string) => {
    const proj = path.join(sb.root, name);
    write(path.join(proj, "package.json"), "{}");
    write(path.join(proj, "node_modules/dep/index.js"), `// ${name}`);
    return path.join(proj, "node_modules");
  };

  it("names every folder, puts each back, and takes its .trashinfo out of the Trash", async () => {
    await clearLog();
    const a = junk("put-a");
    const b = junk("put-b");
    expect((await tools.trash_paths({ paths: [a, b] })).ok).toBe(true);
    expect(existsSync(a) || existsSync(b)).toBe(false);

    const plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: "Put 2 folders back from the Trash?", items: ["~/code/put-a/node_modules", "~/code/put-b/node_modules"], button: "Put them back", did: "Moved 2 folders to the Trash" });
    expect(plan.blocked).toBeUndefined();

    const done = await runUndo(plan.id);
    expect(done).toMatchObject({ ok: true, title: "2 folders are back", items: ["~/code/put-a/node_modules", "~/code/put-b/node_modules"] });
    expect(readFileSync(path.join(a, "dep/index.js"), "utf8")).toBe("// put-a");
    expect(readFileSync(path.join(b, "dep/index.js"), "utf8")).toBe("// put-b");
    expect(readdirSync(path.join(trash(), "info")).filter((n) => n.startsWith("node_modules"))).toEqual([]);
    expect((await listActions()).at(-1)).toMatchObject({ tool: "trash_paths", undone: true });
    expect(await planUndo()).toMatchObject({ can: "none" });
  });

  it("a folder made again where it was stays; the other comes back; the Trash keeps the first", async () => {
    await clearLog();
    const a = junk("again-a");
    const b = junk("again-b");
    await tools.trash_paths({ paths: [a, b] });
    mkdirSync(a); // npm install made a new node_modules meanwhile
    write(path.join(a, "fresh.txt"), "new");

    const plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: "Put node_modules back from the Trash?", items: ["~/code/again-b/node_modules"], button: "Put it back" });
    expect(plan.blocked).toEqual(["~/code/again-a/node_modules: something is in its place again"]);
    expect(plan.steps?.[0]?.text).toBe("Open Files, go to Trash, select it and click Restore.");

    const done = await runUndo(plan.id);
    expect(done).toMatchObject({ ok: true, title: "node_modules is back", items: ["~/code/again-b/node_modules"] });
    expect(done.note).toMatch(/1 folder couldn't: ~\/code\/again-a\/node_modules: something is in its place again/);
    expect(readFileSync(path.join(a, "fresh.txt"), "utf8")).toBe("new"); // never overwritten
    expect(existsSync(path.join(b, "dep/index.js"))).toBe(true);
    expect(readdirSync(path.join(trash(), "files")).some((n) => n.startsWith("node_modules") && existsSync(path.join(trash(), "files", n, "dep/index.js")) && readFileSync(path.join(trash(), "files", n, "dep/index.js"), "utf8") === "// again-a")).toBe(true);
  });

  it("refuses, changing nothing, when the Trash was emptied, the project is gone, or the record was tampered with", async () => {
    await clearLog();
    // emptied
    const a = junk("emptied");
    await tools.trash_paths({ paths: [a] });
    const placed = (await listActions()).at(-1)!.inverse as { items: Array<{ from: string; at: string; info: string }> };
    rmSync(placed.items[0]!.at, { recursive: true });
    let plan = await planUndo();
    expect(plan).toMatchObject({ can: "how", title: "It's gone from the Trash", items: ["~/code/emptied/node_modules: it's no longer in the Trash"] });
    expect(await runUndo(plan.id)).toMatchObject({ ok: false });
    expect(existsSync(a)).toBe(false);
    plan = await passUndo(plan.id);
    expect(plan.can).toBe("none");

    // the project it came from is gone
    const b = junk("project-gone");
    await tools.trash_paths({ paths: [b] });
    rmSync(path.dirname(b), { recursive: true });
    plan = await planUndo();
    expect(plan).toMatchObject({ can: "how", title: "How to get it back", items: ["~/code/project-gone/node_modules: its folder ~/code/project-gone is gone"] });
    expect(plan.steps).toEqual([{ text: "Open Files, go to Trash, select it and click Restore." }]);
    await passUndo(plan.id);

    // the .trashinfo now says it came from somewhere else
    const c = junk("info-changed");
    await tools.trash_paths({ paths: [c] });
    const info = ((await listActions()).at(-1)!.inverse as { items: Array<{ info: string }> }).items[0]!.info;
    writeFileSync(info, readFileSync(info, "utf8").replace("info-changed", "elsewhere"));
    plan = await planUndo();
    expect(plan.items).toEqual(["~/code/info-changed/node_modules: the Trash's note on where it came from has changed"]);
    await passUndo(plan.id);

    // a log that points undo outside the Trash, or at a place wat never takes folders from
    const { logAction } = await import("../src/node/undo.ts");
    const victim = path.join(sb.home, "Documents/taxes");
    write(path.join(victim, "2025.pdf"), "x");
    await logAction("trash_paths", { paths: [] }, { kind: "trash", items: [{ from: path.join(sb.root, "x/node_modules"), at: victim }] });
    plan = await planUndo();
    expect(plan.items).toEqual(["~/code/x/node_modules: wat's record of where it is in the Trash is broken"]);
    await passUndo(plan.id);
    const d = junk("outside-target");
    await tools.trash_paths({ paths: [d] });
    const rec = ((await listActions()).at(-1)!.inverse as { items: Array<{ from: string; at: string; info: string }> }).items[0]!;
    await logAction("trash_paths", { paths: [] }, { kind: "trash", items: [{ ...rec, from: path.join(sb.home, ".ssh") }] });
    plan = await planUndo();
    expect(plan.items).toEqual(["~/.ssh: it wasn't somewhere wat moves folders from"]);
    expect(existsSync(path.join(sb.home, ".ssh"))).toBe(false);
    expect(existsSync(path.join(victim, "2025.pdf"))).toBe(true);
  });

  it("a known cache's folders come back into the cache", async () => {
    await clearLog();
    const cache = path.join(sb.home, ".npm/_cacache");
    write(path.join(cache, "index-v5/aa/entry"), "e");
    write(path.join(cache, "content-v2/bb/blob"), "b");
    await tools.trash_paths({ paths: [cache] });
    const { plan, done } = await undoOnce();
    expect(plan.items.sort()).toEqual(["~/.npm/_cacache/content-v2", "~/.npm/_cacache/index-v5"]);
    expect(done).toMatchObject({ ok: true, title: "2 folders are back" });
    expect(readFileSync(path.join(cache, "index-v5/aa/entry"), "utf8")).toBe("e");
  });
});

describe("commits: back from refs/wat/backup only while HEAD and the index are where wat left them", GIT, () => {
  it("soft: names the commit, restores it, and the second undo finds nothing", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-soft");
    const second = commit(repo, "a.txt", "a", "add a");
    await tools.git_undo_commit({ repo, mode: "soft" });
    const plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: 'Bring back "add a"?', items: [`${second.slice(0, 7)} add a`], button: "Bring it back", note: "It goes back on main, as it was. Your files aren't touched." });
    const done = await runUndo(plan.id);
    expect(done).toMatchObject({ ok: true, title: '"add a" is back', items: [`main is at ${second.slice(0, 7)} again`] });
    expect(head(repo)).toBe(second);
    expect(status(repo)).toBe("");
    expect(await planUndo()).toMatchObject({ can: "none" });
  });

  it("mixed: the index follows the commit again, so nothing shows as changed", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-mixed");
    const second = commit(repo, "a.txt", "a", "add a");
    await tools.git_undo_commit({ repo, mode: "mixed" });
    expect(status(repo)).toBe("?? a.txt");
    const { done } = await undoOnce();
    expect(done).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(status(repo)).toBe("");
  });

  it("refuses when HEAD moved, and when the index changed, naming the backup and the command", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-refuse");
    commit(repo, "a.txt", "a", "add a");
    await tools.git_undo_commit({ repo, mode: "soft" });
    sh(repo, "git", "commit", "-q", "-m", "other");
    const moved = head(repo);
    let plan = await planUndo();
    expect(plan).toMatchObject({ can: "how", title: "How to undo it by hand" });
    expect(plan.steps?.[0]?.text).toMatch(/^main has moved since .* "add a" is kept at refs\/wat\/backup\/\d+\.$/);
    expect(plan.steps?.[1]).toMatchObject({ text: 'To put "add a" back on top of what you have now:', cmd: expect.stringMatching(/^git cherry-pick [0-9a-f]{7}$/) });
    expect(await runUndo(plan.id)).toMatchObject({ ok: false });
    expect(head(repo)).toBe(moved);
    await passUndo(plan.id);

    const repo2 = makeRepo(sb.root, "u-index");
    commit(repo2, "a.txt", "a", "add a");
    await tools.git_undo_commit({ repo: repo2, mode: "soft" });
    const at = head(repo2);
    write(path.join(repo2, "b.txt"), "b");
    sh(repo2, "git", "add", "b.txt");
    plan = await planUndo();
    expect(plan.steps).toEqual([
      { text: expect.stringMatching(/^What's staged in u-index has changed since, so wat left it\. "add a" is kept at refs\/wat\/backup\/\d+\.$/) },
      { text: "To bring the commit back and keep what you staged:", cmd: expect.stringMatching(/^git reset --soft refs\/wat\/backup\/\d+$/) },
    ]);
    expect(head(repo2)).toBe(at);
    expect(status(repo2)).toBe("A  a.txt\nA  b.txt");
  });

  it("the plan it was given must still be the plan when it runs", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-stale");
    commit(repo, "a.txt", "a", "add a");
    await tools.git_undo_commit({ repo, mode: "soft" });
    const plan = await planUndo();
    await tools.gitignore_add({ repo, pattern: "dist/" }); // a newer change lands between the two presses
    expect(await runUndo(plan.id)).toMatchObject({ ok: false, title: "That changed" });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("dist/\n");
    expect(status(repo)).toBe("A  a.txt\n?? .gitignore");
  });

  it("a discarded commit comes back only on a clean tree", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-discard");
    const second = commit(repo, "a.txt", "precious", "add a");
    await tools.git_discard_last({ repo });
    write(path.join(repo, "README.md"), "dirty\n");
    let plan = await planUndo();
    expect(plan).toMatchObject({ can: "how" });
    expect(plan.steps?.[0]?.text).toMatch(/aren't committed, so wat left it\. Commit or stash them, then press undo again/);
    expect(plan.steps?.[1]?.cmd).toMatch(/^git merge --ff-only refs\/wat\/backup\/\d+$/);
    sh(repo, "git", "checkout", "-q", "--", "README.md");
    plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: "Bring back the commit you threw away?", note: "Its changes come back into your files, on main." });
    expect(await runUndo(plan.id)).toMatchObject({ ok: true });
    expect(head(repo)).toBe(second);
    expect(readFileSync(path.join(repo, "a.txt"), "utf8")).toBe("precious");
  });

  it("amend-message: the old message back, nothing else", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-amend");
    const old = commit(repo, "a.txt", "a", "tpyo");
    await tools.git_undo_commit({ repo, mode: "amend-message", message: "typo" });
    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ title: "Put the old message back?", items: ["was: tpyo", "now: typo"] });
    expect(done).toMatchObject({ ok: true, title: "The old message is back" });
    expect(head(repo)).toBe(old);
  });
});

describe(".gitignore, tracking, branches", GIT, () => {
  it("takes out exactly the line wat added, and only while .gitignore is as wat left it", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-ignore");
    writeFileSync(path.join(repo, ".gitignore"), "node_modules"); // no newline at the end
    await tools.gitignore_add({ repo, pattern: ".env" });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("node_modules\n.env\n");
    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ can: "run", title: "Take .env back out of .gitignore?", items: ["~/code/u-ignore/.gitignore"], note: "Only the line wat added goes." });
    expect(done).toMatchObject({ ok: true, title: ".env is out of .gitignore" });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("node_modules"); // byte for byte

    await tools.gitignore_add({ repo, pattern: ".env" });
    writeFileSync(path.join(repo, ".gitignore"), "node_modules\n.env\ncoverage\n"); // edited since
    const p = await planUndo();
    expect(p).toMatchObject({ can: "how", steps: [{ text: "You've changed .gitignore since, so wat left it. To undo it by hand, delete the line .env from ~/code/u-ignore/.gitignore." }] });
    expect(await runUndo(p.id)).toMatchObject({ ok: false });
    expect(readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("node_modules\n.env\ncoverage\n");
  });

  it("puts the index entry git_untrack removed back, unless it's tracked again", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-track");
    commit(repo, ".env", "TOKEN=x\n", "oops");
    await tools.git_untrack({ repo, path: ".env" });
    expect(status(repo)).toBe("D  .env\n?? .env");
    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ title: "Track .env again?", items: [".env in u-track"] });
    expect(done).toMatchObject({ ok: true, title: "git tracks .env again" });
    expect(status(repo)).toBe("");

    await tools.git_untrack({ repo, path: ".env" });
    sh(repo, "git", "add", ".env");
    expect(await planUndo()).toMatchObject({ can: "how", steps: [{ text: "git tracks .env again already." }] });
  });

  it("brings deleted branches back at their shas, but never over a branch of the same name", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-branches");
    sh(repo, "git", "branch", "done-1");
    sh(repo, "git", "branch", "done-2");
    const sha = head(repo).slice(0, 7);
    await tools.git_delete_branches({ repo, branches: ["done-1", "done-2"] });
    sh(repo, "git", "checkout", "-q", "-b", "done-2"); // a new branch of that name
    commit(repo, "n.txt", "n", "new work");
    const newTip = head(repo);
    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ can: "run", title: "Bring back done-1?", items: [`done-1 at ${sha}`], blocked: ["done-2: there's a branch with that name again"], note: "In u-branches, each where it was." });
    expect(done).toMatchObject({ ok: true, title: "done-1 is back" });
    expect(sh(repo, "git", "rev-parse", "done-2")).toBe(newTip);
  });

  it("branches deleted on origin: how, with the exact pushes", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-remote");
    const remote = path.join(sb.base, "u-remote.git");
    sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
    sh(repo, "git", "remote", "add", "origin", remote);
    sh(repo, "git", "push", "-q", "-u", "origin", "main");
    sh(repo, "git", "branch", "feature");
    sh(repo, "git", "push", "-q", "origin", "feature");
    const sha = head(repo);
    await tools.git_delete_branches({ repo, branches: ["feature"], remote: true });
    expect(await planUndo()).toMatchObject({ can: "how", steps: [{ text: "Putting a branch back on origin is a push, so wat leaves it to you. In u-remote, run:", cmd: `git push origin ${sha}:refs/heads/feature` }] });
  });
});

describe("a button's changes go back together", GIT, () => {
  it("the .env fix (undo commit, untrack, ignore): one plan, newest first, all three undone", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-env");
    const ship = commit(repo, ".env", "TOKEN=x\n", "ship it");
    await inRun("run7", async () => {
      await tools.git_undo_commit({ repo, mode: "soft" });
      await tools.git_untrack({ repo, path: ".env" });
      await tools.gitignore_add({ repo, pattern: ".env" });
    });
    const plan = await planUndo();
    expect(plan).toMatchObject({
      can: "run",
      title: "Undo all 3 of those changes?",
      items: ["Take .env out of .gitignore", "Track .env again", 'Bring back "ship it"'],
      button: "Undo them",
      did: "Undid the last commit, then stopped tracking .env and added .env to .gitignore",
    });
    const done = await runUndo(plan.id);
    expect(done).toMatchObject({ ok: true, title: "All 3 undone", items: [".env is out of .gitignore", "git tracks .env again", '"ship it" is back'] });
    expect(head(repo)).toBe(ship);
    expect(status(repo)).toBe("");
    expect(existsSync(path.join(repo, ".gitignore"))).toBe(false);
  });

  it("what can't go back is named with how; the rest goes back; then the how; then the change before", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-part");
    const earlier = path.join(sb.root, "u-part-junk/node_modules");
    write(path.join(sb.root, "u-part-junk/package.json"), "{}");
    write(path.join(earlier, "x.js"), "x");
    await tools.trash_paths({ paths: [earlier] }); // an earlier change, another press
    const ship = commit(repo, ".env", "TOKEN=x\n", "ship it");
    await inRun("run8", async () => {
      await tools.git_undo_commit({ repo, mode: "soft" });
      await tools.git_untrack({ repo, path: ".env" });
      await tools.gitignore_add({ repo, pattern: ".env" });
    });
    writeFileSync(path.join(repo, ".gitignore"), ".env\n*.log\n");
    let plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: "Undo 2 of those 3 changes?", items: ["Track .env again", 'Bring back "ship it"'], blocked: ["Added .env to .gitignore"] });
    expect(plan.steps?.[0]?.text).toMatch(/You've changed \.gitignore since/);
    const done = await runUndo(plan.id);
    expect(done).toMatchObject({ ok: true, title: "2 of 3 undone" });
    expect(head(repo)).toBe(ship);

    plan = await planUndo(); // the one left: how
    expect(plan).toMatchObject({ can: "how", items: [] });
    expect(plan.steps?.[0]?.text).toMatch(/delete the line \.env/);
    plan = await passUndo(plan.id); // set aside: next is the change before it
    expect(plan).toMatchObject({ can: "run", title: "Put node_modules back from the Trash?", items: ["~/code/u-part-junk/node_modules"] });
  });
});

describe("chmod, packages and a stopped process", () => {
  it("chmod: names the mode change both ways", async () => {
    await clearLog();
    const f = path.join(sb.root, "u-mode/run.sh");
    write(f, "#!/bin/sh\n");
    sh(sb.root, "chmod", "644", f);
    await tools.chmod_exec({ path: f });
    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ title: "Take the run bit off run.sh?", items: ["~/code/u-mode/run.sh  744 → 644"] });
    expect(done).toMatchObject({ ok: true, title: "run.sh is back to 644" });
  });

  it("a stopped process: says it can't be undone, and offers the command that started it in its terminal", async () => {
    await clearLog();
    const { logAction } = await import("../src/node/undo.ts");
    const cwd = path.join(sb.root, "old-landing");
    write(path.join(cwd, "package.json"), JSON.stringify({ name: "old-landing" }));
    const at = Date.now();
    // the hook records `npm run dev` as it ends, when it is stopped
    write(path.join(sb.watHome, "history.jsonl"), JSON.stringify({ id: "h1", cmd: "npm run dev", cwd, exit: 143, started: Math.floor(at / 1000) - 3600, duration: 3600, tty: "/dev/pts/9" }) + "\n");
    await logAction("process_kill", { pid: 4242 }, { kind: "process", pid: 4242, name: "node", cwd, command: "node /x/next dev", at });
    expect(await planUndo()).toMatchObject({
      can: "run",
      title: "Start old-landing again?",
      did: "Stopped node (pid 4242)",
      items: ["npm run dev", "in ~/code/old-landing"],
      note: "Stopping it can't be undone, but this types the command that started it into the terminal it ran in.",
      button: "Start it again",
    });

    // something has run in that terminal since: no typing into it; the command to run by hand
    write(path.join(sb.watHome, "history.jsonl"), [
      JSON.stringify({ id: "h1", cmd: "npm run dev", cwd, exit: 143, started: Math.floor(at / 1000) - 3600, duration: 3600, tty: "/dev/pts/9" }),
      JSON.stringify({ id: "h2", cmd: "ls", cwd, exit: 0, started: Math.floor(at / 1000) + 5, duration: 0, tty: "/dev/pts/9" }),
    ].join("\n") + "\n");
    expect(await planUndo()).toMatchObject({
      can: "how",
      title: "Stopping old-landing can't be undone",
      steps: [{ text: "A stopped process can't be brought back as it was. To start old-landing again, run this in ~/code/old-landing:", cmd: "cd ~/code/old-landing && node /x/next dev" }],
    });
  });
});

describe("pull and push", GIT, () => {
  function pair(name: string): { repo: string; other: string } {
    const repo = makeRepo(sb.root, name);
    const remote = path.join(sb.base, `${name}.git`);
    sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
    sh(repo, "git", "remote", "add", "origin", remote);
    sh(repo, "git", "push", "-q", "-u", "origin", "main");
    const other = path.join(sb.base, `${name}-other`);
    sh(sb.base, "git", "clone", "-q", remote, other);
    return { repo, other };
  }

  it("a pull goes back to the backup only while HEAD is where the pull left it", async () => {
    await clearLog();
    const { repo, other } = pair("u-pull");
    for (const n of [1, 2]) commit(other, `t${n}.txt`, `${n}`, `theirs ${n}`);
    sh(other, "git", "push", "-q");
    const mine = commit(repo, "m.txt", "m", "mine");
    await tools.git_pull_rebase({ repo });
    const plan = await planUndo();
    expect(plan).toMatchObject({ can: "run", title: "Go back to before the pull?", items: [`main back to ${mine.slice(0, 7)} mine`, "the 2 commits it pulled leave main (they stay on origin/main)"], button: "Go back" });

    commit(repo, "late.txt", "l", "committed after the pull");
    const moved = head(repo);
    const p2 = await planUndo();
    expect(p2).toMatchObject({ can: "how" });
    expect(p2.steps?.[1]).toEqual({ text: "To go back to before the pull, dropping anything committed since:", cmd: expect.stringMatching(/^git reset --keep refs\/wat\/backup\/\d+$/) });
    expect(await runUndo(plan.id)).toMatchObject({ ok: false });
    expect(await runUndo(p2.id)).toMatchObject({ ok: false });
    expect(head(repo)).toBe(moved);
  });

  it("a push can't be taken back: how, with the exact revert of what was pushed", async () => {
    await clearLog();
    const { repo } = pair("u-push");
    const was = head(repo).slice(0, 7);
    const now = commit(repo, "p.txt", "p", "to push").slice(0, 7);
    expect((await tools.git_push({ repo, commits: 1 })).ok).toBe(true);
    expect(await planUndo()).toMatchObject({
      can: "how",
      title: "A push can't be taken back",
      steps: [{ text: "A push can't be taken back: others may already have the commit. To undo what it changed, revert and push again, in u-push:", cmd: `git revert --no-edit ${was}..${now} && git push` }],
    });
  });
});

describe("an agent's saved key and its saved work", GIT, () => {
  it("a key taken out goes back with Ctrl+Z, and only while the file is as wat left it", async () => {
    await clearLog();
    const { keyId } = await import("../src/node/agents.ts");
    const repo = makeRepo(sb.root, "u-key");
    const file = path.join(repo, ".claude/settings.local.json");
    const key = ["sk", "ant", "api03", "u7Qm2LpR9vT4nW8yZ1aB3cD5eF6gH"].join("-");
    const rule = `Bash(curl -H "x-api-key: ${key}" https://api.anthropic.com)`;
    const before = JSON.stringify({ permissions: { allow: ["Bash(ls)", rule] } }, null, 2) + "\n";
    write(file, before);
    expect(await tools.agent_key_remove({ file, id: keyId(file, "permissions.allow[1]", rule) })).toMatchObject({ ok: true });
    const out = readFileSync(file, "utf8");
    expect(out).not.toContain(key);

    const { plan, done } = await undoOnce();
    expect(plan).toMatchObject({ can: "run", title: "Put settings.local.json back as it was?", items: ["~/code/u-key/.claude/settings.local.json"], button: "Put it back" });
    expect(done).toMatchObject({ ok: true, title: "settings.local.json is as it was" });
    expect(readFileSync(file, "utf8")).toBe(before);

    // taken out again, then the agent writes to the file: undo leaves it and says how
    expect(await tools.agent_key_remove({ file, id: keyId(file, "permissions.allow[1]", rule) })).toMatchObject({ ok: true });
    writeFileSync(file, out.replace("Bash(ls)", "Bash(pwd)"));
    // a plain copy back would undo what changed since too: compare first, and say so
    expect(await planUndo()).toMatchObject({ can: "how", title: "How to undo it by hand", steps: [
      { text: expect.stringContaining("changed since") },
      { text: "Compare wat's copy of the file as it was with the file now:", cmd: expect.stringMatching(/^diff -u ~\/\.wat\/backups\/\S+ ~\/code\/u-key\/\.claude\/settings\.local\.json$/) },
      { text: "Copying it back puts the approval back, and undoes everything that changed since:", cmd: expect.stringMatching(/^cp ~\/\.wat\/backups\/\S+ ~\/code\/u-key\/\.claude\/settings\.local\.json$/) },
    ] });
  });

  it("saved work: nothing in the folder to put back; how to delete the branch", async () => {
    await clearLog();
    const repo = makeRepo(sb.root, "u-save");
    commit(repo, "a.txt", "a\n", "a");
    write(path.join(repo, "a.txt"), "a, changed\n");
    const r = await tools.work_save({ path: repo, agent: "Codex" }) as { ok: boolean; branch: string };
    expect(r.ok).toBe(true);
    expect(await planUndo()).toMatchObject({
      can: "how",
      steps: [{ text: `Nothing in the folder changed; the copy is on the branch ${r.branch}. To delete it, run this in u-save:`, cmd: `git branch -D ${r.branch}` }],
    });
  });
});
