import { describe, expect, it } from "vitest";
import { loopWords, mayBeWatcher, restartLoop, restartTimes, watcherSays, type RestartEvent } from "../src/restarts.ts";

const s = (n: number) => n * 1000;
/** A server under a loop that brings it back: up, then down and up again every `every` seconds, `times` times. */
function cycles(times: number, every: number, from = 0, how: "port" | "pid" = "port"): RestartEvent[] {
  const out: RestartEvent[] = [{ at: s(from), kind: "up" }];
  for (let i = 1; i <= times; i++) {
    const at = s(from + i * every);
    if (how === "port") out.push({ at: at - s(1), kind: "down" }, { at, kind: "up" });
    else out.push({ at, kind: "pid" });
  }
  return out;
}

describe("restartTimes: when it came back on its own", () => {
  it("the port drops and returns", () => {
    expect(restartTimes(cycles(3, 10))).toEqual([s(10), s(20), s(30)]);
  });
  it("the listening process was replaced between two looks", () => {
    expect(restartTimes(cycles(3, 10, 0, "pid"))).toEqual([s(10), s(20), s(30)]);
  });
  it("starting up is not a restart, and neither is going down for good", () => {
    expect(restartTimes([{ at: 0, kind: "up" }])).toEqual([]);
    expect(restartTimes([{ at: 0, kind: "up" }, { at: s(5), kind: "down" }])).toEqual([]);
  });
  it("a crash line and the port dropping are one fall, in either order", () => {
    const a: RestartEvent[] = [{ at: 0, kind: "up" }, { at: s(5), kind: "crash" }, { at: s(6), kind: "down" }, { at: s(8), kind: "up" }];
    const b: RestartEvent[] = [{ at: 0, kind: "up" }, { at: s(5), kind: "down" }, { at: s(6), kind: "crash" }, { at: s(8), kind: "up" }];
    expect(restartTimes(a)).toEqual([s(8)]);
    expect(restartTimes(b)).toEqual([s(8)]);
  });
  it("crash lines alone (a watcher with no port): each one after the first means it came back in between", () => {
    const ev: RestartEvent[] = [s(0), s(10), s(20), s(30)].map((at) => ({ at, kind: "crash" }));
    expect(restartTimes(ev)).toEqual([s(10), s(20), s(30)]);
  });
  it("a restart its watcher made because you saved a file is yours", () => {
    const save = (at: number): RestartEvent[] => [{ at: s(at), kind: "reload" }, { at: s(at + 0.5), kind: "down" }, { at: s(at + 1.5), kind: "up" }];
    expect(restartTimes([{ at: 0, kind: "up" }, ...save(10), ...save(25), ...save(40)])).toEqual([]);
    // (and the process replaced by it, too)
    expect(restartTimes([{ at: 0, kind: "up" }, { at: s(10), kind: "reload" }, { at: s(11), kind: "pid" }])).toEqual([]);
  });
  it("crashed, then you saved and it came back: yours", () => {
    expect(restartTimes([{ at: 0, kind: "up" }, { at: s(5), kind: "crash" }, { at: s(5.5), kind: "down" }, { at: s(20), kind: "reload" }, { at: s(21), kind: "up" }])).toEqual([]);
  });
  it("restarted for a change again and again, each within seconds of coming back: something keeps changing its files", () => {
    const ev: RestartEvent[] = [{ at: 0, kind: "up" }];
    for (let i = 1; i <= 4; i++) ev.push({ at: s(i * 2 - 1), kind: "reload" }, { at: s(i * 2 - 0.6), kind: "down" }, { at: s(i * 2), kind: "up" });
    expect(restartTimes(ev)).toEqual([s(1), s(3), s(5), s(7)]);
  });
  it("in any order the events came in", () => {
    const ev = cycles(3, 10);
    expect(restartTimes([...ev].reverse())).toEqual(restartTimes(ev));
  });
});

describe("restartLoop: what the item says", () => {
  it("nothing for one restart, or two", () => {
    expect(restartLoop(cycles(1, 10), s(11))).toBeNull();
    expect(restartLoop(cycles(2, 10), s(21))).toBeNull();
  });
  it("3 restarts within a minute: it says so", () => {
    expect(restartLoop(cycles(3, 10), s(31))).toEqual({ count: 3, since: s(10), last: s(30), text: "restarted 3 times in a minute" });
  });
  it("only after the third, as the restarts come", () => {
    const ev = cycles(5, 6);
    const said = [6, 12, 18, 24, 30].map((t) => restartLoop(ev.filter((e) => e.at <= s(t)), s(t))?.text ?? null);
    expect(said).toEqual([null, null, "restarted 3 times in a minute", "restarted 4 times in a minute", "restarted 5 times in a minute"]);
  });
  it("3 restarts spread over more than a minute are no loop", () => {
    expect(restartLoop(cycles(3, 40), s(121))).toBeNull();
  });
  it("it keeps saying it while they keep coming, with the time they took", () => {
    const ev = cycles(12, 15);
    expect(restartLoop(ev, s(181))?.text).toBe("restarted 12 times in 3 minutes");
  });
  it("between two restarts it doesn't go and come back (no flicker); a calm minute ends it", () => {
    const ev = cycles(4, 20);
    const at = (t: number) => restartLoop(ev.filter((e) => e.at <= s(t)), s(t));
    for (let t = 50; t < 60; t += 1) expect(at(t), `at ${t}s`).toBeNull();
    for (let t = 60; t <= 140; t += 0.5) expect(at(t)?.count, `at ${t}s`).toBe(t < 80 ? 3 : 4);
    expect(at(141)).toBeNull();
  });
  it("a new run starts the count again", () => {
    const ev = [...cycles(4, 5), ...cycles(3, 5, 200).slice(1)];
    expect(restartLoop(ev, s(216))?.text).toBe("restarted 3 times in a minute");
  });
  it("a nodemon user saving now and then never sees it", () => {
    const ev: RestartEvent[] = [{ at: 0, kind: "up" }];
    for (let t = 8; t < 300; t += 9) ev.push({ at: s(t), kind: "reload" }, { at: s(t + 0.4), kind: "down" }, { at: s(t + 1.4), kind: "up" });
    for (let t = 10; t < 300; t += 10) expect(restartLoop(ev.filter((e) => e.at <= s(t)), s(t))).toBeNull();
  });
  it("the words", () => {
    expect(loopWords(4, s(40))).toBe("restarted 4 times in a minute");
    expect(loopWords(9, s(61))).toBe("restarted 9 times in 2 minutes");
  });
});

describe("watcherSays: a watcher's own lines", () => {
  it("crashes", () => {
    for (const l of [
      "[nodemon] app crashed - waiting for file changes before starting...",
      "Failed running 'src/server.js'. Waiting for file changes before restarting...",
      "api-1 exited with code 1",
      "web-1  exited with code 2",
      "[0] node src/server.js exited with code 1",
      "PM2      | App [api:0] exited with code [1] via signal [SIGINT]",
      "error: Forever detected script exited with code: 1",
      "[Finished running. Exit status: 101]",
    ]) expect(watcherSays(l), l).toBe("crash");
  });
  it("restarts for a change", () => {
    for (const l of [
      "[nodemon] restarting due to changes...",
      "Restarting 'src/server.js'",
      "[tsx] change in src/queue.ts, restarting",
      "[INFO] 10:41:02 Restarting: /Users/sam/code/api/src/app.ts has been modified",
      "PM2      | Change detected on path src/app.js for app api - restarting",
      "WARNING:  WatchFiles detected changes in 'app/main.py'. Reloading...",
      " * Detected change in '/Users/sam/code/site/app.py', reloading",
      "/Users/sam/code/shop/shop/settings.py changed, reloading.",
      "Found a change in next.config.js. Restarting the server to apply the changes...",
    ]) expect(watcherSays(l), l).toBe("reload");
  });
  it("not: a stop, a clean exit, or ordinary lines", () => {
    for (const l of [
      "api-1 exited with code 0", "api-1 exited with code 130", "api-1 exited with code 143", "[nodemon] starting `node src/server.js`", "api listening on http://localhost:8787",
      "Error: connect ECONNREFUSED 127.0.0.1:6379", "the restart button", "", "   ",
    ]) expect(watcherSays(l), JSON.stringify(l)).toBeNull();
  });
  it("its quick first look lets every one of them through", () => {
    for (const l of ["[nodemon] app crashed", "api-1 exited with code 1", "Restarting 'x'", "[tsx] change in a.ts, rerunning", "Failed running 'x'", "detected changes in 'a'. Reloading..."]) expect(mayBeWatcher(l), l).toBe(true);
    expect(mayBeWatcher("GET / 200 in 12ms\nready on :3000")).toBe(false);
  });
});
