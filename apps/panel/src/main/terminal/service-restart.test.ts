import assert from "node:assert/strict";
import { test } from "node:test";
import { restartInTab, type RestartTab } from "./service-restart";
import type { CommandEntry } from "./log";

/** A tab whose command ends `after` looks once Ctrl+C reaches it (never, with null). */
function tab(running: string | null, after: number | null) {
  const f = { wrote: [] as string[], typed: [] as string[], busy: running !== null, ready: running === null, alive: true, looks: 0 };
  let left = -1;
  const t: RestartTab = {
    get alive() { return f.alive; },
    write: (data: string) => {
      f.wrote.push(data);
      if (data === "\x03" && after !== null) left = after;
    },
    typeLine: (line: string) => (f.busy ? false : (f.typed.push(line), true)),
    log: {
      get busy() {
        f.looks++;
        if (left === 0) (f.busy = false, (left = -1));
        else if (left > 0) left--;
        return f.busy;
      },
      get ready() { return !f.busy && (f.ready = true); },
      current: () => (f.busy && running ? ({ id: running } as CommandEntry) : null),
    },
  };
  return { f, t };
}
/** a clock that moves only when the restart sleeps */
const fast = () => {
  let at = 0;
  return { wait: 40, every: 1, settle: 5, sleep: (ms: number) => ((at += ms), Promise.resolve()), now: () => at };
};

test("a running server: Ctrl+C, then, once its tab is at a prompt, the same command", async () => {
  const { f, t } = tab("t_a_1", 3);
  assert.equal(await restartInTab(t, "t_a_1", "pnpm dev", fast()), "typed");
  assert.deepEqual(f.wrote, ["\x03"]);
  assert.deepEqual(f.typed, ["pnpm dev"]);
});

test("still running after Ctrl+C: nothing more is typed, and it says so", async () => {
  const { f, t } = tab("t_a_1", null);
  assert.equal(await restartInTab(t, "t_a_1", "pnpm dev", fast()), "still-running");
  assert.deepEqual(f.wrote, ["\x03"], "one Ctrl+C, never a second");
  assert.deepEqual(f.typed, []);
});

test("another command in that tab, or no tab: nothing is sent at all", async () => {
  const other = tab("t_a_2", 1);
  assert.equal(await restartInTab(other.t, "t_a_1", "pnpm dev", fast()), "busy");
  assert.deepEqual([other.f.wrote, other.f.typed], [[], []]);
  const closed = tab("t_a_1", 1);
  closed.f.alive = false;
  assert.equal(await restartInTab(closed.t, "t_a_1", "pnpm dev", fast()), "gone");
  assert.deepEqual([closed.f.wrote, closed.f.typed], [[], []]);
});

test("one that already ended: typed at the prompt, no Ctrl+C", async () => {
  const { f, t } = tab(null, null);
  assert.equal(await restartInTab(t, "t_a_1", "cd /home/me/site && pnpm dev", fast()), "typed");
  assert.deepEqual(f.wrote, []);
  assert.deepEqual(f.typed, ["cd /home/me/site && pnpm dev"]);
});

test("timers stretched by the system: it still gives up when the clock says 5 seconds", async () => {
  const { f, t } = tab("t_a_1", null);
  let at = 0;
  // (each 50 ms sleep takes a whole second, as on a Mac that thinks the app is idle)
  const slow = { wait: 5000, every: 50, sleep: () => ((at += 1000), Promise.resolve()), now: () => at };
  assert.equal(await restartInTab(t, "t_a_1", "pnpm dev", slow), "still-running");
  assert.equal(at, 5000, "five sleeps, not a hundred");
  assert.deepEqual(f.typed, []);
});
