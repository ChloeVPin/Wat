/** Reads started while the model thinks (../prefetch.ts): what is planned, and what the cache serves. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WatContext } from "@wat/library";
import { isMutation } from "@wat/tools/specs";
import { planReads, readKey, ReadCache, TTL_MS } from "../prefetch";

const ctx = (over: Omit<Partial<WatContext>, "last"> & { last?: Partial<WatContext["last"]> } = {}): WatContext =>
  ({
    question: null,
    project: null,
    git: { repo: "/Users/sam/code/api", branch: "main", upstream: null, ahead: 0, behind: 0, lastCommit: null },
    mediaFiles: [],
    os: "Darwin 24",
    home: "/Users/sam",
    today: "2026-12-10",
    lastWorkday: "2026-12-09",
    ...over,
    last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null, ...over.last },
  }) as WatContext;

const tick = () => new Promise((r) => setImmediate(r));

test("the plan: one plain question gets that screen's read, a failure its fix's, bare wat the home screen's", () => {
  assert.deepEqual(planReads(ctx({ question: "what's eating my disk" })), [{ tool: "disk_junk", args: {} }]);
  assert.deepEqual(planReads(ctx({ question: "what's running" })), [{ tool: "ports_list", args: {} }]);
  assert.deepEqual(planReads(ctx({ question: "kill whatever is on port 5173" })), [{ tool: "port_owner", args: { port: 5173 } }]);
  assert.deepEqual(planReads(ctx({ question: "undo my last commit" })), [{ tool: "git_log", args: { repo: "/Users/sam/code/api", n: 5 } }]);
  assert.deepEqual(planReads(ctx({ question: "what did I do yesterday" })), [{ tool: "commits_since", args: { since: "2026-12-09" } }]);
  // a media question reads only a file it names, in the folder it was asked in
  assert.deepEqual(planReads(ctx({ question: "make demo.mov a gif", mediaFiles: ["demo.mov", "b.mp4"] })), [{ tool: "media_probe", args: { path: "/Users/sam/code/api/demo.mov" } }]);
  assert.deepEqual(planReads(ctx({ question: "make a gif", mediaFiles: ["demo.mov", "b.mp4"] })), []);
  // nothing plain, nothing read
  assert.deepEqual(planReads(ctx({ question: "clean up" })), []);
  assert.deepEqual(planReads(ctx({ question: "free disk space and delete merged branches" })), []);
  // undo without a repo: there is no argument to give
  assert.deepEqual(planReads(ctx({ question: "undo my last commit", git: null })), []);

  const port = ctx({ last: { cmd: "npm run dev", exit: 1, output: "Error: listen EADDRINUSE: address already in use :::3000\n    at Server.setupListenHandle" } });
  assert.deepEqual(planReads(port), [{ tool: "port_owner", args: { port: 3000 } }]);
  const node = ctx({ last: { cmd: "pnpm install", exit: 1, output: 'ERR_PNPM_UNSUPPORTED_ENGINE  Unsupported engine for dashboard: wanted: {"node":">=22"} (current: {"node":"v18.19.0"})' } });
  assert.deepEqual(planReads(node), [{ tool: "toolchain", args: { cwd: "/Users/sam/code/api" } }]);
  assert.deepEqual(planReads(ctx({ last: { cmd: "make", exit: 2, output: "make: *** No rule to make target 'all'.  Stop." } })), []);

  assert.deepEqual(planReads(ctx()).map((r) => r.tool), ["ports_list", "disk_junk", "git_branches", "commits_since"]);
});

test("never a mutation: not planned, not prefetched, not served", async () => {
  for (const c of [ctx(), ctx({ question: "what's eating my disk" }), ctx({ question: "kill whatever is on port 3000" })])
    for (const r of planReads(c)) assert.equal(isMutation(r.tool), false, r.tool);
  const cache = new ReadCache();
  cache.begin("a");
  let ran = 0;
  cache.prefetch("process_kill", { pid: 123 }, async () => (ran++, { ok: true }));
  cache.prefetch("command_rerun", { historyId: "h1" }, async () => (ran++, { ok: true }));
  await tick();
  assert.equal(ran, 0);
  assert.equal(cache.size, 0);
  assert.equal(cache.take("process_kill", { pid: 123 }), null);
});

test("a key is the tool and its arguments as the tool sees them", () => {
  assert.equal(readKey("git_log", { repo: "/r" }), readKey("git_log", { n: 5, repo: "/r" }));
  assert.equal(readKey("git_branches", { mergedOnly: null }), readKey("git_branches", {}));
  assert.notEqual(readKey("port_owner", { port: 3000 }), readKey("port_owner", { port: 3001 }));
  assert.notEqual(readKey("git_branches", {}), readKey("git_branches", { mergedOnly: true }));
  assert.equal(readKey("port_owner", { port: "3000" }), null);
  assert.equal(readKey("no_such_tool", {}), null);
});

test("served once, to the same read; different arguments miss", async () => {
  const cache = new ReadCache();
  cache.begin("a");
  let reads = 0;
  cache.prefetch("port_owner", { port: 3000 }, async () => ({ port: 3000, pid: 41, n: ++reads }));
  cache.prefetch("port_owner", { port: 3000 }, async () => ({ n: ++reads })); // already out: not read twice
  assert.equal(cache.take("port_owner", { port: 3001 }), null);
  const hit = cache.take("port_owner", { port: 3000 });
  assert.ok(hit);
  assert.deepEqual(await hit, { port: 3000, pid: 41, n: 1 });
  assert.equal(reads, 1);
  // the answer went to that read: the next one (a poll) goes to the machine
  assert.equal(cache.take("port_owner", { port: 3000 }), null);
  assert.deepEqual(cache.log.map((l) => l.kind), ["prefetch", "miss", "hit", "miss"]);
});

test("a read asked while the prefetch is still out joins it", async () => {
  const cache = new ReadCache();
  cache.begin("a");
  let release!: (v: unknown) => void;
  let reads = 0;
  cache.prefetch("disk_junk", {}, () => (reads++, new Promise((r) => (release = r))));
  await tick();
  const joined = cache.take("disk_junk", {});
  assert.ok(joined);
  release({ totalBytes: 1 });
  assert.deepEqual(await joined, { totalBytes: 1 });
  assert.equal(reads, 1);
});

test("an answer older than the TTL, or from another ask, is not served", async () => {
  let now = 1_000;
  const cache = new ReadCache({ now: () => now });
  cache.begin("a");
  cache.prefetch("ports_list", {}, async () => ({ ports: [] }));
  await tick();
  now += TTL_MS + 1;
  assert.equal(cache.take("ports_list", {}), null);

  cache.prefetch("ports_list", {}, async () => ({ ports: [] }));
  await tick();
  now += TTL_MS - 1;
  assert.ok(cache.take("ports_list", {}), "just inside the TTL");

  cache.prefetch("disk_junk", {}, async () => ({ totalBytes: 0 }));
  cache.begin("b");
  assert.equal(cache.take("disk_junk", {}), null, "a new ask starts empty");
});

test("an ask that was overtaken while it gathered its context starts no reads, and none of its reads go to the next", async () => {
  const cache = new ReadCache();
  let started = 0;
  const read = async () => (started++, { repo: "/Users/sam/code/a" });
  cache.begin("a");
  // wat is asked again (from another folder) before ask a's context is built ...
  cache.begin("b");
  // ... then ask a plans its reads from its own context
  cache.prefetch("git_log", { repo: "/Users/sam/code/a", n: 5 }, read, "a");
  await tick();
  assert.equal(started, 0, "a read for an ask that is no longer the current one was started");
  assert.equal(cache.take("git_log", { repo: "/Users/sam/code/a", n: 5 }), null, "ask b was served ask a's read");
  // ask b's own read is kept for b
  cache.prefetch("git_log", { repo: "/Users/sam/code/b", n: 5 }, read, "b");
  await tick();
  assert.ok(cache.take("git_log", { repo: "/Users/sam/code/b", n: 5 }));
});

test("any mutation clears everything, in flight or in; a read after it goes to the machine", async () => {
  const cache = new ReadCache();
  cache.begin("a");
  cache.prefetch("port_owner", { port: 3000 }, async () => ({ pid: 41 }));
  let late!: (v: unknown) => void;
  cache.prefetch("ports_list", {}, () => new Promise((r) => (late = r)));
  await tick();
  cache.mutated("process_kill");
  assert.equal(cache.size, 0);
  assert.equal(cache.take("port_owner", { port: 3000 }), null);
  late({ ports: [{ pid: 41 }] });
  await tick();
  assert.equal(cache.take("ports_list", {}), null, "a read that was out when the machine changed is not served either");
  // and the log says so, in order (what the e2e run checks against)
  const kinds = cache.log.map((l) => `${l.kind}:${l.gen}`);
  assert.deepEqual(kinds, ["prefetch:0", "prefetch:0", "mutation:1", "miss:1", "miss:1"]);
});

test("a prefetch that failed is not served", async () => {
  const cache = new ReadCache();
  cache.begin("a");
  cache.prefetch("git_branches", {}, async () => {
    throw new Error("git is busy");
  });
  await tick();
  await tick();
  assert.equal(cache.take("git_branches", {}), null);
});
