import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLI, cleanEnv, cleanupTmp, fakeApp, runCli, tmpDir, type FakeApp } from "./helpers.ts";

let app: FakeApp;
let home: string;
let env: Record<string, string>;

beforeEach(async () => {
  app = await fakeApp();
  home = tmpDir();
  app.writeRuntime(home);
  env = cleanEnv({ WAT_HOME: home });
});
afterEach(async () => {
  await app.close();
});
afterAll(cleanupTmp);

const asks = () => app.seen.filter((s) => s.url === "/ask");
const historyLines = () =>
  readFileSync(join(home, "history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);

const CONTEXT_KEYS = ["at", "cmd", "cwd", "exit", "historyId", "output", "outputSource", "term", "tmuxPane", "tty"];

describe("wat (ask)", () => {
  it("sends the last non-wat command with question null, and stays quiet", async () => {
    writeFileSync(
      join(home, "history.jsonl"),
      [
        { id: "h_1_1", cmd: "npm run dev", cwd: "/x/new-app", exit: 1, started: 1, duration: 5, tty: null, tmuxPane: null },
        { id: "h_2_2", cmd: "wat", cwd: "/x/new-app", exit: 0, started: 2, duration: 5, tty: null, tmuxPane: null },
      ].map((e) => JSON.stringify(e)).join("\n") + "\n",
    );
    const cwd = tmpDir();
    const r = await runCli([], { env, cwd });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("wat → panel\n");
    // Honest: it could not read this terminal, says what the panel does know, and how to send the rest.
    expect(r.stderr).toBe(
      "wat: can't read this terminal's output, so the panel only knows `npm run dev` failed (exit 1).\n" +
        "     For the full output:  npm run dev 2>&1 | wat   or   wat run -- npm run dev\n",
    );
    expect(asks()).toHaveLength(1);
    const body = asks()[0]!.body as { question: unknown; context: Record<string, unknown> };
    expect(asks()[0]!.auth).toBe(`Bearer ${app.token}`);
    expect(Object.keys(body).sort()).toEqual(["context", "question"]);
    expect(Object.keys(body.context).sort()).toEqual(CONTEXT_KEYS);
    expect(body.question).toBeNull();
    expect(body.context).toMatchObject({
      historyId: "h_1_1", cmd: "npm run dev", exit: 1, output: null, outputSource: "none", tty: null, tmuxPane: null,
    });
    expect(statSync(body.context.cwd as string).ino).toBe(statSync(cwd).ino);
    expect(new Date(body.context.at as string).toISOString()).toBe(body.context.at);
  });

  it("joins free text into the question; works with no history at all", async () => {
    const r = await runCli(["undo", "my", "last", "commit"], { env });
    expect(r.code).toBe(0);
    const body = asks()[0]!.body as { question: unknown; context: Record<string, unknown> };
    expect(body.question).toBe("undo my last commit");
    expect(body.context).toMatchObject({ historyId: null, cmd: null, exit: null, outputSource: "none" });
  });

  it("wat if: the panel gets the whole command the shell cut, nothing goes into the pipe, && stops", async () => {
    const r = await runCli(["if", "rm", "-rf", "dist"], { env: { ...env, WAT_PENDING_CMD: "wat if rm -rf dist && rm -rf build" } });
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("your shell cut this line at &&");
    expect(r.stderr).toContain("Next time quote it: wat if 'rm -rf dist && rm -rf build'");
    expect((asks()[0]!.body as { question: unknown }).question).toBe("if rm -rf dist && rm -rf build");
  });

  it("wat if, typed whole: an ordinary question, and nothing written into a pipe", async () => {
    const r = await runCli(["if", "git", "push", "--force"], { env: { ...env, WAT_PENDING_CMD: "wat if git push --force" } });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe("");
    expect((asks()[0]!.body as { question: unknown }).question).toBe("if git push --force");
  });

  it("warns when runtime.json is not 0600 but still works", async () => {
    app.writeRuntime(home, {}, 0o644);
    const r = await runCli(["hm"], { env });
    expect(r.code).toBe(0);
    expect(r.stderr).toMatch(/warning: .*runtime\.json has mode 0644/);
  });

  it("exits 2 with a one-screen message when the app is not running", async () => {
    const empty = tmpDir();
    const r = await runCli([], { env: cleanEnv({ WAT_HOME: empty }) });
    if (process.platform === "darwin") return; // `open -ga wat` could genuinely start an installed app
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/can't reach the wat app/);
    expect(r.stderr).toMatch(/Start the wat app/);
    expect(r.stderr.trim().split("\n").length).toBeLessThan(20);
    expect(app.seen).toHaveLength(0);
  });

  it("launches the app with WAT_APP_CMD when it is not running", async () => {
    const fresh = tmpDir();
    const json = JSON.stringify({ port: app.port, token: app.token, pid: process.pid });
    const cmd = `sleep 0.3; umask 077; printf '%s' '${json}' > '${join(fresh, "runtime.json")}'`;
    const r = await runCli(["hello"], { env: cleanEnv({ WAT_HOME: fresh, WAT_APP_CMD: cmd }) });
    expect(r.code).toBe(0);
    expect(asks()).toHaveLength(1);
  });
});

describe("pipe mode", () => {
  it("passes stdin through unchanged and sends it as the output", async () => {
    const input = "line 1\n\x1b[31mError: boom\x1b[0m\n✓ unicode\nno trailing newline";
    const r = await runCli(["why", "did", "it", "fail"], { env: { ...env, WAT_PENDING_CMD: "npm test 2>&1 | wat why did it fail" }, input });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(input);
    expect(r.stderr).toBe("");
    const body = asks()[0]!.body as { question: unknown; context: Record<string, unknown> };
    expect(body.question).toBe("why did it fail");
    expect(Object.keys(body.context).sort()).toEqual(CONTEXT_KEYS);
    expect(body.context).toMatchObject({ outputSource: "pipe", output: input, historyId: null, cmd: "npm test 2>&1", exit: null });
  });

  it("is byte-transparent for binary data and keeps only the last 64KB", async () => {
    const big = Buffer.alloc(300 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = 97 + (i % 26);
    big[10] = 0xff; // invalid UTF-8 must still pass through untouched
    const r = await new Promise<{ code: number | null; out: Buffer }>((resolve, reject) => {
      // raw-buffer variant of runCli
      const child = spawn(process.execPath, [CLI], { env, stdio: ["pipe", "pipe", "inherit"] });
      const chunks: Buffer[] = [];
      child.stdout.on("data", (c: Buffer) => chunks.push(c));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, out: Buffer.concat(chunks) }));
      child.stdin.end(big);
    });
    expect(r.code).toBe(0);
    expect(r.out.equals(big)).toBe(true);
    const ctx = (asks()[0]!.body as { context: { output: string; cmd: unknown } }).context;
    expect(Buffer.byteLength(ctx.output)).toBe(64 * 1024);
    expect(ctx.output).toBe(big.subarray(big.length - 64 * 1024).toString("utf8"));
    expect(ctx.cmd).toBeNull();
  });

  it("empty stdin (wat </dev/null) falls back to the normal path", async () => {
    const r = await runCli([], { env, input: "" });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("wat → panel\n");
    expect((asks()[0]!.body as { context: { outputSource: string } }).context.outputSource).toBe("none");
  });

  it("still passes output through when the app is down (exit 2)", async () => {
    if (process.platform === "darwin") return;
    const r = await runCli([], { env: cleanEnv({ WAT_HOME: tmpDir() }), input: "some output\n" });
    expect(r.stdout).toBe("some output\n");
    expect(r.code).toBe(2);
  });
});

describe("wat run", () => {
  it("tees output, preserves the exit code, writes capture + history + last-output", async () => {
    const r = await runCli(["run", "--", "sh", "-c", "echo hi; echo err >&2; exit 3"], { env });
    expect(r.code).toBe(3);
    expect(r.stdout).toBe("hi\n");
    expect(r.stderr).toBe("err\n");

    const lines = historyLines();
    expect(lines).toHaveLength(1);
    const e = lines[0]!;
    expect(Object.keys(e).sort()).toEqual(["cmd", "cwd", "duration", "exit", "id", "source", "started", "tmuxPane", "tty"]);
    expect(e).toMatchObject({ cmd: "sh -c 'echo hi; echo err >&2; exit 3'", exit: 3, source: "run", tty: null, tmuxPane: null });
    expect(e.id).toMatch(/^h_\d{13}_\d+$/);

    const files = readdirSync(join(home, "capture"));
    expect(files).toEqual([`${e.id as string}.log`]);
    const captured = readFileSync(join(home, "capture", files[0]!), "utf8");
    expect(captured.split("\n").sort()).toEqual(["", "err", "hi"]);
    expect(readFileSync(join(home, "last-output.log"), "utf8")).toBe(captured);
    expect(app.seen).toHaveLength(0); // wat run never talks to the app
  });

  it("a following wat sends that capture (source run) without re-running anything", async () => {
    const marker = join(tmpDir(), "ran");
    await runCli(["run", "--", "sh", "-c", `echo x >> '${marker}'; echo 'Error: nope'; exit 1`], { env });
    const r = await runCli([], { env });
    expect(r.code).toBe(0);
    expect(r.stderr).toBe("");
    const ctx = (asks()[0]!.body as { context: Record<string, unknown> }).context;
    expect(ctx).toMatchObject({ outputSource: "run", output: "Error: nope\n", exit: 1, historyId: historyLines()[0]!.id });
    expect(readFileSync(marker, "utf8")).toBe("x\n"); // ran exactly once
  });

  it("keeps only the tail of huge output (256KB cap) and forwards everything", async () => {
    const r = await runCli(["run", "--", "node", "-e", "process.stdout.write('a'.repeat(400000)+'THE-END')"], { env });
    expect(r.code).toBe(0);
    expect(r.stdout.length).toBe(400007);
    const file = join(home, "capture", readdirSync(join(home, "capture"))[0]!);
    expect(statSync(file).size).toBe(256 * 1024);
    expect(readFileSync(file, "utf8").endsWith("THE-END")).toBe(true);
  });

  it("reports a missing command as 127 and passes stdin through", async () => {
    const missing = await runCli(["run", "--", "definitely-not-a-command-xyz"], { env });
    expect(missing.code).toBe(127);
    expect(missing.stderr).toMatch(/command not found/);
    expect(historyLines().at(-1)).toMatchObject({ exit: 127 });
    const cat = await runCli(["run", "--", "cat"], { env, input: "from stdin\n" });
    expect(cat.stdout).toBe("from stdin\n");
  });

  it("reports death by signal as 128+n", async () => {
    const r = await runCli(["run", "--", "sh", "-c", "kill -TERM $$"], { env });
    expect(r.code).toBe(143);
  });
});

describe("other commands", () => {
  it("toggle posts /toggle", async () => {
    const r = await runCli(["toggle"], { env });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
    expect(app.seen.at(-1)).toMatchObject({ method: "POST", url: "/toggle", auth: `Bearer ${app.token}` });
  });

  it("status reports app, hook and last command", async () => {
    const before = await runCli(["status"], { env });
    expect(before.code).toBe(0);
    expect(before.stdout).toMatch(/app: {3}reachable \(pid \d+, port \d+\)/);
    expect(before.stdout).toMatch(/hook: {2}not installed — run {2}wat setup {2}\(or add {2}(eval "\$\(wat init (zsh|bash)\)"|wat init fish \| source) {2}in ~\/\S+\)/);
    expect(before.stdout).toMatch(/last: {2}nothing recorded yet/);

    writeFileSync(
      join(home, "history.jsonl"),
      JSON.stringify({ id: "h_1_1", cmd: "npm run dev", cwd: "/x", exit: 1, started: Date.now() - 5000, duration: 100, tty: null, tmuxPane: null }) + "\n",
    );
    const after = await runCli(["status"], { env: { ...env, WAT_SHELL_HOOK: "zsh" } });
    expect(after.stdout).toMatch(/hook: {2}installed \(zsh, active in this shell\)/);
    expect(after.stdout).toMatch(/last: {2}npm run dev {2}\(exit 1, \ds ago\)/);

    const down = await runCli(["status"], { env: cleanEnv({ WAT_HOME: tmpDir() }) });
    expect(down.code).toBe(1);
    expect(down.stdout).toMatch(/app: {3}not running/);
  });

  it("forget empties the field guide and says so", async () => {
    const wh = tmpDir();
    writeFileSync(join(wh, "field-guide.json"), '{"v":1,"since":"","entries":[],"pledges":[],"passed":{}}');
    const r = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Field guide emptied/);
    expect(existsSync(join(wh, "field-guide.json"))).toBe(false);
    const again = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(again.stdout).toMatch(/already empty/);
    expect(again.stdout).not.toMatch(/guard/);
  });

  it("forget also deletes the guard's record of what it asked about", async () => {
    const wh = tmpDir();
    writeFileSync(join(wh, "field-guide.json"), '{"v":1,"since":"","entries":[],"pledges":[],"passed":{}}');
    writeFileSync(join(wh, "guard-log.jsonl"), '{"at":"2026-12-18T10:42:07.000Z","agent":"claude","cwd":"/a","command":"git push --force","end":"safe"}\n');
    const r = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("Field guide emptied. The next fix wat runs starts a new one.\nDeleted the guard's record of the commands it asked you about.\n");
    expect(existsSync(join(wh, "field-guide.json"))).toBe(false);
    expect(existsSync(join(wh, "guard-log.jsonl"))).toBe(false);
    writeFileSync(join(wh, "guard-log.jsonl"), "\n");
    const log = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(log.stdout).toBe("The field guide is already empty.\nDeleted the guard's record of the commands it asked you about.\n");
  });

  it("forget also deletes the screens wat's terminal kept for its tabs", async () => {
    const wh = tmpDir();
    mkdirSync(join(wh, "screens"), { recursive: true, mode: 0o700 });
    writeFileSync(join(wh, "screens", "a1b2c3d4e5.screen"), '{"v":1,"at":0,"cols":80,"rows":24}\nhello');
    const r = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("The field guide is already empty.\nDeleted the screens wat's terminal kept for your tabs.\n");
    expect(existsSync(join(wh, "screens"))).toBe(false);
    const again = await runCli(["forget"], { env: cleanEnv({ WAT_HOME: wh }) });
    expect(again.stdout).toBe("The field guide is already empty.\n");
  });

  it("doctor lists every check and fails when something is broken", async () => {
    const r = await runCli(["doctor"], { env });
    expect(r.code).toBe(1); // hook is not installed in this sandbox
    expect(r.stdout).toMatch(/FAIL {2}shell hook not installed/);
    expect(r.stdout).toMatch(/ok {4}wat app reachable on 127\.0\.0\.1:\d+/);
    expect(r.stdout).toMatch(/output capture here:/);
    expect(r.stdout).toMatch(/cmd 2>&1 \| wat/);
    expect(r.stdout).toMatch(/1 problem found/);

    writeFileSync(
      join(home, "history.jsonl"),
      JSON.stringify({ id: "h_1_1", cmd: "ls", cwd: "/x", exit: 0, started: Date.now(), duration: 1, tty: null, tmuxPane: null }) + "\n",
    );
    const good = await runCli(["doctor"], { env: { ...env, WAT_SHELL_HOOK: "bash" } });
    expect(good.stdout).toMatch(/all good\./);
    expect(good.code).toBe(0);
  });

  it("--help, --version, init and bad usage", async () => {
    const help = await runCli(["--help"], { env });
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/wat run -- <cmd…>/);
    expect(help.stdout.split("\n").length).toBeLessThan(40);
    const version = await runCli(["--version"], { env });
    expect(version.stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
    const zsh = await runCli(["init", "zsh"], { env });
    expect(zsh.stdout).toMatch(/add-zsh-hook precmd __wat_precmd/);
    const bash = await runCli(["init", "bash"], { env });
    expect(bash.stdout).toMatch(/PROMPT_COMMAND/);
    const fish = await runCli(["init", "fish"], { env });
    expect(fish.stdout).toMatch(/--on-event fish_postexec/);
    // Bare `wat init` explains; into a pipe or an eval it writes nothing that could run.
    const bare = await runCli(["init"], { env: { ...env, SHELL: "/bin/zsh" } });
    expect(bare.code).toBe(1);
    expect(bare.stdout).toBe("");
    expect(bare.stderr).toMatch(/^Add this line to ~\/\.zshrc:\n\n {2}eval "\$\(wat init zsh\)"\n/);
    expect(bare.stderr).toMatch(/wat setup/);
    expect(existsSync(join(home, "history.jsonl"))).toBe(false);
    expect(app.seen).toHaveLength(0);
  });
});

describe("honest about missing output", () => {
  const write = (e: Record<string, unknown>) => writeFileSync(join(home, "history.jsonl"), JSON.stringify({ id: "h_1_1", cwd: "/x", started: 1, duration: 1, tty: null, tmuxPane: null, ...e }) + "\n");

  it("names the terminal and its fix when a reader fails (kitty with remote control off)", async () => {
    write({ cmd: "go test ./...", exit: 1 });
    const bin = tmpDir();
    writeFileSync(join(bin, "kitty"), "#!/bin/sh\necho 'Error: Remote control is disabled. Add allow_remote_control to your kitty.conf' >&2\nexit 1\n", { mode: 0o755 });
    const r = await runCli([], { env: { ...env, KITTY_WINDOW_ID: "3", PATH: `${bin}:${env.PATH}` } });
    expect(r.code).toBe(0);
    expect(r.stderr).toBe(
      "wat: kitty remote control is off, so the panel only knows `go test ./...` failed (exit 1).\n" +
        "     For the full output:  go test ./... 2>&1 | wat   or   wat run -- go test ./...\n" +
        "     To read it next time: add  allow_remote_control yes  to kitty.conf, then restart kitty\n",
    );
    expect((asks()[0]!.body as { context: Record<string, unknown> }).context).toMatchObject({ output: null, outputSource: "none" });
  });

  it("reads kitty's scrollback when it can, and sends only the last command's output", async () => {
    write({ cmd: "go test ./...", exit: 1 });
    const bin = tmpDir();
    const args = join(bin, "args");
    writeFileSync(join(bin, "kitty"), `#!/bin/sh\necho "$@" > '${args}'\nprintf '$ ls\\na b\\n$ go test ./...\\n--- FAIL: TestX\\n$ wat\\n'\n`, { mode: 0o755 });
    const r = await runCli([], { env: { ...env, KITTY_WINDOW_ID: "3", PATH: `${bin}:${env.PATH}` } });
    expect(r.stderr).toBe("");
    expect(readFileSync(args, "utf8")).toBe("@ get-text --extent all --match id:3\n");
    expect((asks()[0]!.body as { context: Record<string, unknown> }).context).toMatchObject({ output: "$ go test ./...\n--- FAIL: TestX", outputSource: "kitty" });
  });

  it("uses a placeholder for commands that would not paste back as-is", async () => {
    write({ cmd: "cat a | grep b && make", exit: 2 });
    const r = await runCli([], { env: { ...env, TERM_PROGRAM: "ghostty" } });
    expect(r.stderr).toMatch(/^wat: Ghostty doesn't let wat read its output, so the panel only knows `cat a \| grep b && make` failed \(exit 2\)\.\n/);
    expect(r.stderr).toMatch(/cmd 2>&1 \| wat {3}or {3}wat run -- cmd/);
  });

  it("says nothing when the last command worked, and points at wat setup when there is no hook", async () => {
    write({ cmd: "ls", exit: 0 });
    expect((await runCli([], { env })).stderr).toBe("");
    writeFileSync(join(home, "history.jsonl"), "");
    expect((await runCli([], { env })).stderr).toBe("wat: no shell hook in this terminal, so wat can't see what just failed. Set it up once: wat setup\n");
    // a question doesn't depend on the last failure: no hint then
    expect((await runCli(["whats", "eating", "my", "disk"], { env })).stderr).toBe("");
    expect((await runCli([], { env: { ...env, WAT_SHELL_HOOK: "zsh" } })).stderr).toBe("");
  });
});

describe("doctor: output capture in this terminal", () => {
  it("tries the reader for real and reports what works, or exactly what to fix", async () => {
    writeFileSync(join(home, "history.jsonl"), JSON.stringify({ id: "h_1_1", cmd: "ls", cwd: "/x", exit: 0, started: Date.now(), duration: 1, tty: null, tmuxPane: null }) + "\n");
    const bin = tmpDir();
    writeFileSync(join(bin, "wezterm"), "#!/bin/sh\nprintf 'a\\nb\\nc\\n'\n", { mode: 0o755 });
    const good = await runCli(["doctor"], { env: { ...env, WAT_SHELL_HOOK: "zsh", WEZTERM_PANE: "1", PATH: `${bin}:${env.PATH}` } });
    expect(good.stdout).toMatch(/ok {4}output capture here: WezTerm via wezterm cli get-text \(read 3 lines just now\)/);
    expect(good.stdout).toMatch(/WezTerm.*← this terminal/);
    expect(good.stdout).toMatch(/kitty +needs {2}allow_remote_control yes {2}in kitty\.conf/);
    expect(good.stdout).toMatch(/ok {4}failure nudge on/);
    expect(good.code).toBe(0);

    writeFileSync(join(bin, "kitty"), "#!/bin/sh\necho 'Remote control is disabled' >&2; exit 1\n", { mode: 0o755 });
    const off = await runCli(["doctor"], { env: { ...env, WAT_SHELL_HOOK: "zsh", KITTY_WINDOW_ID: "1", PATH: `${bin}:${env.PATH}` } });
    expect(off.stdout).toMatch(/FAIL {2}output capture here: kitty — kitty remote control is off\n {8}→ add {2}allow_remote_control yes {2}to kitty\.conf, then restart kitty/);
    expect(off.code).toBe(1);

    const none = await runCli(["doctor"], { env: { ...env, WAT_SHELL_HOOK: "fish", TERM_PROGRAM: "vscode", WAT_NUDGE: "0" } });
    expect(none.stdout).toMatch(/-- {4}output capture here: VS Code's terminal doesn't let other programs read its output\n {8}→ send it yourself/);
    expect(none.stdout).toMatch(/-- {4}failure nudge off \(WAT_NUDGE=0\)/);
    expect(none.code).toBe(0);
  });
});
