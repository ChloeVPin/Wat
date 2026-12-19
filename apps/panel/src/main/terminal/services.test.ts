import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceKeeper, type ServiceChip } from "./services";
import { restartInTab } from "./service-restart";
import type { TermSession } from "./session";
import type { CommandEntry } from "./log";

type Fake = { s: TermSession; entries: CommandEntry[]; typed: string[]; wrote: string[]; busy: boolean; cwd: string; onWrite?: (data: string) => void };
function tab(id: string, pid: number): Fake {
  const f: Fake = { entries: [], typed: [], wrote: [], busy: false, cwd: "/home/me/site", s: null as unknown as TermSession };
  f.s = {
    id, pid, alive: true,
    log: { entries: () => f.entries, find: (x: string) => f.entries.find((e) => e.id === x) ?? null, current: () => f.entries.find((e) => e.running) ?? null, get busy() { return f.busy; }, get ready() { return !f.busy; }, get cwd() { return f.cwd; } },
    typeLine: (line: string) => (f.busy ? false : (f.typed.push(line), true)),
    write: (data: string) => void (f.wrote.push(data), f.onWrite?.(data)),
  } as unknown as TermSession;
  return f;
}
const entry = (id: string, command: string, o: Partial<CommandEntry> = {}): CommandEntry => ({ id, command, cwd: "/home/me/site", startedAt: 1000, endedAt: null, exitCode: null, output: "", running: true, ...o }) as CommandEntry;

function keeper(tabs: Fake[], probe: { tree: [number, number[]][]; listeners: { pid: number; port: number }[] }) {
  const sent: ServiceChip[][] = [];
  const did: string[] = [];
  const asked: { tab: string; text: string; cwd: string }[] = [];
  let at = 5000;
  const k = serviceKeeper({
    tabs: () => tabs.map((t) => t.s),
    send: (chips) => void sent.push(chips),
    home: "/home/me",
    showLocal: (show) => void did.push(`show ${JSON.stringify(show)}`),
    openCaught: (id) => void did.push(`fix ${id}`),
    front: (id) => void did.push(`front ${id}`),
    open: (url) => void did.push(`open ${url}`),
    redact: (c) => c.replace(/sk-\w+/g, "[redacted]"),
    askAbout: (s, text, cwd) => void asked.push({ tab: s.id, text, cwd }),
    restartIn: (t, id, line) => restartInTab(t, id, line, { wait: 40, every: 2, settle: 4 }),
    probe: async () => ({ tree: new Map(probe.tree), listeners: probe.listeners }),
    docker: async () => [],
    now: () => at,
    every: 1_000_000,
  });
  return { k, sent, did, asked, tick: (ms: number) => (at += ms) };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test("a server in a tab becomes a chip with its port; the buttons do what they say and nothing else", async () => {
  const t = tab("aa11", 100);
  t.entries.push(entry("t_aa11_1", "API_KEY=sk-abcdefgh node server.js"));
  t.busy = true;
  const probe = { tree: [[100, [200]]] as [number, number[]][], listeners: [{ pid: 200, port: 4321 }] };
  const { k, sent, did } = keeper([t], probe);
  k.changed(t.s);
  await settle();
  assert.equal(sent.length, 1);
  const chip = sent[0]![0]!;
  assert.deepEqual({ name: chip.name, port: chip.port, status: chip.status, pid: chip.pid }, { name: "site", port: 4321, status: "up", pid: 200 });
  assert.ok(!chip.command.includes("sk-abcdefgh"), "the page never gets a secret typed on the command line");
  // running: no restart, no dismiss, no fix
  assert.equal(k.act(chip.id, "restart"), false);
  assert.equal(k.act(chip.id, "dismiss"), false);
  assert.equal(k.act(chip.id, "fix"), false);
  assert.equal(k.act("t_zz_9", "stop"), false);
  assert.equal(k.act(chip.id, "open"), true);
  assert.equal(k.act(chip.id, "stop"), true);
  assert.deepEqual(did, ["open http://localhost:4321", 'show {"kind":"port","port":4321}']);
  assert.deepEqual(t.typed, [], "nothing is typed by Stop or Open");
  // wat's Stop ended it: "stopped", and Restart types the log's own command back, once, at the prompt
  k.killed(200);
  t.entries[0] = entry("t_aa11_1", "API_KEY=sk-abcdefgh node server.js", { running: false, endedAt: 6000, exitCode: 143 });
  t.busy = false;
  probe.listeners = [];
  k.changed(t.s, t.entries[0]);
  await settle();
  assert.equal(sent.at(-1)![0]!.status, "stopped");
  assert.equal(k.act(chip.id, "restart"), true);
  assert.deepEqual(t.typed, ["API_KEY=sk-abcdefgh node server.js"]);
  await settle();
  assert.deepEqual(sent.at(-1), [], "the old chip goes once its command was typed again");
});

test("a crash keeps its chip with the exit code; the duck opens the fix; Restart waits for a prompt and goes back to the folder", async () => {
  const t = tab("bb22", 100);
  t.entries.push(entry("t_bb22_1", "npm run dev"));
  t.busy = true;
  const probe = { tree: [[100, [200]], [200, [201]]] as [number, number[]][], listeners: [{ pid: 201, port: 3000 }] };
  const { k, sent, did } = keeper([t], probe);
  k.changed(t.s);
  await settle();
  assert.equal(sent.at(-1)![0]!.status, "up");
  t.entries[0] = entry("t_bb22_1", "npm run dev", { running: false, endedAt: 7000, exitCode: 1 });
  t.busy = false;
  k.changed(t.s, t.entries[0]);
  await settle();
  const chip = sent.at(-1)![0]!;
  assert.deepEqual({ status: chip.status, exitCode: chip.exitCode, port: chip.port }, { status: "crashed", exitCode: 1, port: 3000 });
  assert.equal(k.act(chip.id, "open"), false);
  assert.equal(k.act(chip.id, "stop"), false);
  assert.equal(k.act(chip.id, "fix"), true);
  assert.deepEqual(did, ["fix t_bb22_1"]);
  t.busy = true;
  assert.equal(k.act(chip.id, "restart"), false, "not while the tab runs something");
  t.busy = false;
  t.cwd = "/home/me/other dir";
  assert.equal(k.act(chip.id, "restart"), true);
  assert.deepEqual(t.typed, ["cd /home/me/site && npm run dev"]);
});

test("a dismissed chip stays gone; a closed tab takes its chips with it", async () => {
  const t = tab("cc33", 100);
  t.entries.push(entry("t_cc33_1", "vite"));
  t.busy = true;
  const tabs = [t];
  const { k, sent } = keeper(tabs, { tree: [[100, [200]]], listeners: [{ pid: 200, port: 5173 }] });
  k.changed(t.s);
  await settle();
  t.entries[0] = entry("t_cc33_1", "vite", { running: false, endedAt: 7000, exitCode: 2 });
  t.busy = false;
  k.changed(t.s, t.entries[0]);
  await settle();
  assert.equal(sent.at(-1)![0]!.status, "crashed");
  assert.equal(k.act("t_cc33_1", "dismiss"), true);
  await settle();
  assert.deepEqual(sent.at(-1), []);
  k.changed(t.s);
  await settle();
  assert.deepEqual(k.list(), []);
  tabs.pop();
  k.changed();
  await settle();
  assert.deepEqual(k.list(), []);
});

test("a server that keeps restarting: its chip says so after the third time, and not before", async () => {
  const t = tab("dd44", 100);
  t.entries.push(entry("t_dd44_1", "pnpm dev"));
  t.busy = true;
  const probe = { tree: [[100, [200]], [200, [201]]] as [number, number[]][], listeners: [{ pid: 201, port: 3000 }] };
  const { k, sent, tick } = keeper([t], probe);
  const look = async () => (tick(1000), k.changed(t.s), await settle());
  await look();
  assert.equal(sent.at(-1)![0]!.loop, null);
  const said: (string | null)[] = [];
  for (let i = 0; i < 4; i++) {
    // the port goes, a new process takes it
    probe.listeners = [];
    probe.tree = [[100, [200]]];
    await look();
    probe.listeners = [{ pid: 202 + i, port: 3000 }];
    probe.tree = [[100, [200]], [200, [202 + i]]];
    await look();
    said.push(sent.at(-1)![0]!.loop?.text ?? null);
  }
  assert.deepEqual(said, [null, null, "restarted 3 times in a minute", "restarted 4 times in a minute"]);
  // a crash line from its watcher, and a new process, faster than a look
  t.entries[0] = { ...t.entries[0]!, crashes: 1 };
  probe.listeners = [{ pid: 300, port: 3000 }];
  probe.tree = [[100, [200]], [200, [300]]];
  await look();
  assert.equal(sent.at(-1)![0]!.loop?.text, "restarted 5 times in a minute");
  // a minute and more with no restart: it says nothing again
  tick(61_000);
  await look();
  assert.equal(sent.at(-1)![0]!.loop, null);
});

test("a peek reads the last lines and types nothing; Ask hands them over; Restart sends Ctrl+C, then the same command", async () => {
  const t = tab("ee55", 100);
  const output = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  t.entries.push(entry("t_ee55_1", "pnpm dev", { output }));
  t.busy = true;
  const probe = { tree: [[100, [200]]] as [number, number[]][], listeners: [{ pid: 200, port: 3000 }] };
  const { k, sent, did, asked } = keeper([t], probe);
  k.changed(t.s);
  await settle();
  const peek = k.peek("t_ee55_1")!;
  assert.deepEqual(peek, { lines: output.split("\n").slice(-8), runs: "pnpm dev", running: true });
  assert.equal(k.peek("t_zz_1"), null);
  assert.deepEqual([t.typed, t.wrote], [[], []], "a peek only reads");
  assert.equal(k.ask("t_ee55_1"), true);
  assert.deepEqual(asked, [{ tab: "ee55", text: peek.lines.join("\n"), cwd: "/home/me/site" }]);
  assert.deepEqual([t.typed, t.wrote], [[], []], "asking types nothing");
  // Ctrl+C ends it at once
  t.onWrite = (data) => {
    if (data !== "\x03") return;
    t.entries[0] = entry("t_ee55_1", "pnpm dev", { running: false, endedAt: 6000, exitCode: 130, output });
    t.busy = false;
  };
  assert.equal(await k.restart("t_ee55_1"), "typed");
  assert.deepEqual(t.wrote, ["\x03"]);
  assert.deepEqual(t.typed, ["pnpm dev"]);
  assert.ok(did.includes("front ee55"), "its tab comes to the front");
  await settle();
  assert.deepEqual(sent.at(-1)!.map((c) => [c.id, c.status]), [["t_ee55_1", "starting"]], "it reads as starting until the new one shows");
  t.entries.push(entry("t_ee55_2", "pnpm dev", { startedAt: 6100 }));
  t.busy = true;
  k.changed(t.s);
  await settle();
  assert.deepEqual(sent.at(-1)!.map((c) => [c.id, c.status, c.loop]), [["t_ee55_2", "up", null]]);
});

test("Restart: still running after Ctrl+C, nothing more is typed; never on another command", async () => {
  const t = tab("ff66", 100);
  t.entries.push(entry("t_ff66_1", "pnpm dev"));
  t.busy = true;
  const { k, sent } = keeper([t], { tree: [[100, [200]]], listeners: [{ pid: 200, port: 3000 }] });
  k.changed(t.s);
  await settle();
  assert.equal(await k.restart("t_ff66_1"), "still-running");
  assert.deepEqual([t.wrote, t.typed], [["\x03"], []]);
  await settle();
  assert.equal(sent.at(-1)![0]!.status, "up", "its chip is as it was");
  assert.equal(k.act("t_ff66_1", "restart"), false, "a chip's own Restart is still only for one that ended");
  assert.equal(await k.restart("t_nope_1"), "gone");
});
