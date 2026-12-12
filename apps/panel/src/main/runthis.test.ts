import assert from "node:assert/strict";
import { test } from "node:test";
import { planRun } from "@wat/tools/runthis";
import { RunThisDesk } from "./runthis";

const files = { "package.json": JSON.stringify({ name: "shop", scripts: { dev: "vite" } }), ".env.example": "API_KEY=\n" };
const desk = () => new RunThisDesk({ plan: async (dir) => planRun(dir.endsWith("/empty") ? {} : files, { dir, present: ["pnpm-lock.yaml"] }), home: "/home/me", quote: (s) => (/^[\w/.-]+$/.test(s) ? s : `'${s}'`) });

test("a plan is kept by id; the page gets ~ for home and whether steps can be typed", async () => {
  const d = desk();
  const v = await d.open("/home/me/code/shop", "aa11");
  assert.ok(v);
  assert.deepEqual({ id: v.id, name: v.name, where: v.where, canType: v.canType }, { id: "rt_1", name: "shop", where: "~/code/shop", canType: true });
  assert.deepEqual(v.steps.map((s) => s.command), ["pnpm install", "cp .env.example .env", "pnpm dev"]);
  assert.equal((await d.open("/home/me/code/shop", null))!.canType, false);
  assert.equal(await d.open("/home/me/empty", "aa11"), null);
  assert.equal(await d.open("relative", "aa11"), null);
});

test("only a kept step's own command is typed, from the plan's folder", async () => {
  const d = desk();
  const v = (await d.open("/home/me/code/my shop", "aa11"))!;
  assert.deepEqual(d.line(v.id, "s1", "/home/me/code/my shop"), { session: "aa11", line: "pnpm install" });
  assert.deepEqual(d.line(v.id, "s1", "/home/me"), { session: "aa11", line: "cd '/home/me/code/my shop' && pnpm install" });
  assert.equal(d.line(v.id, "rm -rf ~", "/home/me"), null);
  assert.equal(d.line("rt_99", "s1", "/home/me"), null);
  assert.equal(d.command(v.id, "s2"), "cp .env.example .env");
  const floating = (await d.open("/home/me/code/shop", null))!;
  assert.equal(d.line(floating.id, "s1", "/home/me/code/shop"), null, "a plan with no terminal beside it types nothing");
});

test("how a step ended is read from the tab's log: exit 0, a failure, Ctrl+C", async () => {
  const d = desk();
  const v = (await d.open("/home/me/code/shop", "aa11"))!;
  d.typed(v.id, "s1", "aa11", "pnpm install");
  assert.equal(d.onCommand("bb22", { type: "start", entry: { id: "t_bb22_1", command: "pnpm install", exitCode: null } }), null, "another tab's command is not this step");
  assert.deepEqual(d.onCommand("aa11", { type: "start", entry: { id: "t_aa11_4", command: "pnpm install", exitCode: null } }), { plan: v.id, step: "s1", state: "running", exitCode: null });
  assert.equal(d.onCommand("aa11", { type: "end", entry: { id: "t_aa11_3", command: "ls", exitCode: 0 } }), null);
  assert.deepEqual(d.onCommand("aa11", { type: "end", entry: { id: "t_aa11_4", command: "pnpm install", exitCode: 1 } }), { plan: v.id, step: "s1", state: "failed", exitCode: 1 });
  assert.equal(d.entryOf(v.id, "s1"), "t_aa11_4");
  assert.equal(d.onCommand("aa11", { type: "end", entry: { id: "t_aa11_4", command: "pnpm install", exitCode: 1 } }), null, "told once");
  d.typed(v.id, "s3", "aa11", "pnpm dev");
  d.onCommand("aa11", { type: "start", entry: { id: "t_aa11_5", command: "pnpm dev", exitCode: null } });
  assert.equal(d.onCommand("aa11", { type: "end", entry: { id: "t_aa11_5", command: "pnpm dev", exitCode: 130 } })!.state, "stopped");
  d.typed(v.id, "s2", "aa11", "cp .env.example .env");
  assert.equal(d.onCommand("aa11", { type: "start", entry: { id: "t_aa11_6", command: "ls", exitCode: null } }), null, "something else was typed first");
  assert.equal(d.onCommand("aa11", { type: "start", entry: { id: "t_aa11_7", command: "cp .env.example .env", exitCode: null } }), null);
  assert.equal(d.entryOf(v.id, "s2"), null);
});
