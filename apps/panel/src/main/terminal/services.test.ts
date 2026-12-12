import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceKeeper, type ServiceChip } from "./services";
import type { TermSession } from "./session";
import type { CommandEntry } from "./log";

type Fake = { s: TermSession; entries: CommandEntry[]; typed: string[]; busy: boolean; cwd: string };
function tab(id: string, pid: number): Fake {
  const f: Fake = { entries: [], typed: [], busy: false, cwd: "/home/me/site", s: null as unknown as TermSession };
  f.s = {
    id, pid,
    log: { entries: () => f.entries, find: (x: string) => f.entries.find((e) => e.id === x) ?? null, get busy() { return f.busy; }, get cwd() { return f.cwd; } },
    typeLine: (line: string) => (f.busy ? false : (f.typed.push(line), true)),
  } as unknown as TermSession;
  return f;
}
const entry = (id: string, command: string, o: Partial<CommandEntry> = {}): CommandEntry => ({ id, command, cwd: "/home/me/site", startedAt: 1000, endedAt: null, exitCode: null, output: "", running: true, ...o }) as CommandEntry;

function keeper(tabs: Fake[], probe: { tree: [number, number[]][]; listeners: { pid: number; port: number }[] }) {
  const sent: ServiceChip[][] = [];
  const did: string[] = [];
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
    probe: async () => ({ tree: new Map(probe.tree), listeners: probe.listeners }),
    docker: async () => [],
    now: () => at,
    every: 1_000_000,
  });
  return { k, sent, did, tick: (ms: number) => (at += ms) };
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
