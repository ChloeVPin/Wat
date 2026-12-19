import assert from "node:assert/strict";
import { test } from "node:test";
import type { Service } from "@wat/tools/services";
import { restartWatch } from "./service-watch";

const svc = (o: Partial<Service>): Service => ({ id: "t_a_1", tab: "a", kind: "server", name: "api", command: "pnpm dev", cwd: "/w/api", pid: 201, port: 3000, ports: [3000], status: "up", exitCode: null, startedAt: 0, endedAt: null, ...o });
const up = (pid: number) => svc({ pid, status: "up" });
const down = svc({ pid: 200, port: null, ports: [], status: "starting" });

test("the port going and coming back, three times in a minute: its chip says so", () => {
  const w = restartWatch();
  const alive = () => false;
  w.look([up(201)], alive, () => null, 1000);
  for (let i = 0; i < 3; i++) {
    w.look([down], alive, () => null, 5000 + i * 10_000);
    w.look([up(202 + i)], alive, () => null, 6000 + i * 10_000);
    if (i < 2) assert.equal(w.loop("t_a_1", 6000 + i * 10_000), null, "once or twice says nothing");
  }
  assert.deepEqual(w.events("t_a_1").map((e) => e.kind), ["up", "down", "up", "down", "up", "down", "up"], "the first is it starting");
  assert.equal(w.loop("t_a_1", 27_000)?.text, "restarted 3 times in a minute");
});

test("a new process on the same port counts only once the one before it is gone", () => {
  const w = restartWatch();
  let living = new Set([201, 202]);
  w.look([up(201)], (p) => living.has(p), () => null, 1000);
  w.look([up(202)], (p) => living.has(p), () => null, 2000);
  assert.deepEqual(w.events("t_a_1").map((e) => e.kind), ["up"], "workers taking turns on one port");
  living = new Set([203]);
  w.look([up(203)], (p) => living.has(p), () => null, 3000);
  assert.deepEqual(w.events("t_a_1").map((e) => e.kind), ["up", "pid"]);
});

test("what its watcher printed is counted once, and an ended command is forgotten", () => {
  const w = restartWatch();
  let said = { crashes: 0, reloads: 0 };
  w.look([up(201)], () => false, () => said, 1000);
  said = { crashes: 2, reloads: 1 };
  w.look([up(201)], () => false, () => said, 2000);
  w.look([up(201)], () => false, () => said, 3000);
  assert.deepEqual(w.events("t_a_1").map((e) => e.kind), ["up", "reload", "crash", "crash"]);
  w.look([svc({ endedAt: 4000, status: "crashed" })], () => false, () => said, 4000);
  assert.deepEqual(w.events("t_a_1"), []);
  assert.equal(w.loop("t_a_1", 4000), null);
});
