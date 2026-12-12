import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { startSession, type TermSession } from "./session";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wat-session-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SH = fs.existsSync("/bin/sh") ? "/bin/sh" : "";
const skip = !SH && "no /bin/sh";
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function open(): { s: TermSession; out: () => string; exits: number[] } {
  let out = "";
  const exits: number[] = [];
  const s = startSession({
    shell: SH, scripts: null, cli: null, cwd: tmp, cols: 80, rows: 24,
    env: { HOME: tmp, PATH: process.env.PATH, LANG: "C.UTF-8", PS1: "$ " },
    sink: { data: (d) => (out += d), event: () => {}, exit: (code) => exits.push(code) },
  });
  return { s, out: () => out, exits };
}
const said = async (o: { out: () => string }, re: RegExp, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (re.test(o.out())) return true;
    await sleep(30);
  }
  return false;
};

test("ending a shell waits until it is gone, and says so once", { skip }, async () => {
  const o = open();
  o.s.write("echo up-$((6 * 7))\r");
  assert.ok(await said(o, /up-42/), "the shell answers");
  assert.equal(o.s.alive, true);
  await o.s.end();
  assert.equal(o.s.alive, false);
  assert.equal(running(o.s.pid), false, "the shell's process is gone");
  assert.equal(o.exits.length, 1, "its exit was heard, once");
});

test("a shell that has gone takes nothing more: writing, resizing, killing and ending it again are quiet", { skip }, async () => {
  const o = open();
  o.s.write("exit 3\r");
  for (let i = 0; i < 200 && o.s.alive; i++) await sleep(30);
  assert.equal(o.s.alive, false);
  assert.deepEqual(o.exits, [3]);
  assert.doesNotThrow(() => {
    o.s.write("echo late\r");
    o.s.resize(100, 30);
    o.s.ack(10);
    o.s.kill();
    o.s.kill();
  });
  assert.equal(o.s.typeLine("echo late"), false);
  const t0 = Date.now();
  await o.s.end();
  await o.s.end();
  assert.ok(Date.now() - t0 < 200, "nothing to wait for");
  assert.deepEqual(o.exits, [3], "and no second exit");
});

test("a shell that ignores the hang-up is killed, and ending it still returns", { skip }, async () => {
  const o = open();
  o.s.write("trap '' HUP; echo deaf-$((6 * 7))\r");
  assert.ok(await said(o, /deaf-42/));
  const t0 = Date.now();
  await o.s.end(1200);
  const took = Date.now() - t0;
  for (let i = 0; i < 50 && running(o.s.pid); i++) await sleep(20);
  assert.equal(o.s.alive, false);
  assert.equal(running(o.s.pid), false);
  assert.ok(took < 1200, `ended in ${took} ms, before the last resort`);
  assert.equal(o.exits.length, 1);
});

test("several shells end together", { skip }, async () => {
  const all = [open(), open(), open()];
  for (const o of all) o.s.write("echo up\r");
  await Promise.all(all.map((o) => said(o, /up/)));
  await Promise.all(all.map((o) => o.s.end()));
  assert.deepEqual(all.map((o) => o.s.alive), [false, false, false]);
  assert.deepEqual(all.map((o) => o.exits.length), [1, 1, 1]);
});
