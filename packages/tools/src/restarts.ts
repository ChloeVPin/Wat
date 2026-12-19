/**
 * A server that keeps restarting: worked out from timed events about one running command (the
 * services strip's item, services.ts). Pure: the main process only collects the events.
 *
 * The events, as the strip sees them about once a second:
 *  - `up`: its port is there again (or for the first time); `down`: its port went away while the
 *    command kept running; `pid`: between two looks the process listening was replaced by another.
 *  - `crash`: its watcher printed a crash line (nodemon's "app crashed", "exited with code 1", ...).
 *  - `reload`: its watcher printed that it restarts it for a change ("restarting due to changes").
 *
 * A restart is the server coming back after it went down on its own: the port returns, the process
 * is replaced, or a crash line comes again (it came back in between). A restart its watcher made
 * for a file you saved is yours and doesn't count, unless it restarts again within a few seconds
 * of coming back, which no one saves that fast: then something keeps changing its files (a server
 * writing into the folder its watcher watches).
 *
 * It is a loop once 3 restarts fall within a minute, and stays one while they keep coming, each
 * within a minute of the last. A single restart says nothing, and the words don't come and go
 * between two restarts: they go after a calm minute.
 */

export type RestartEvent = { at: number; kind: "up" | "down" | "pid" | "crash" | "reload" };
export type RestartLoop = {
  /** restarts in this run of them */
  count: number;
  /** the first and the last of them (ms) */
  since: number;
  last: number;
  /** "restarted 4 times in a minute" */
  text: string;
};

/** A crash line and the port dropping, this close together, are the same fall. */
const SAME_MS = 2000;
/** The port dropping this soon after the watcher said it restarts it for a change: that restart. */
const ASKED_MS = 4000;
/** A restart for a change this soon after it came back (or after the last one): nobody saves that fast. */
const QUICK_MS = 3000;
/** Restarts this close keep a run going; a minute without one ends it. */
const WITHIN_MS = 60_000;
/** Restarts within a minute that make a loop. */
const LEAST = 3;

/** When it restarted on its own: the times it came back, oldest first. */
export function restartTimes(events: readonly RestartEvent[]): number[] {
  const list = [...events].sort((a, b) => a.at - b.at);
  const out: number[] = [];
  /** it went down on its own at this time, and hasn't been seen back yet */
  let fell: number | null = null;
  let back = -Infinity;
  let reload = -Infinity;
  for (const e of list) {
    if (e.kind === "reload") {
      // (a restart you asked for, unless it barely ran since it last came back)
      if (e.at - Math.max(back, reload) <= QUICK_MS) out.push(e.at);
      reload = e.at;
      // (down after a crash, and now restarted for a change: it comes back because you saved)
      fell = null;
    } else if (e.kind === "crash") {
      if (fell !== null && e.at - fell <= SAME_MS) continue;
      // (it crashed again: it came back in between, unseen)
      if (fell !== null) out.push(e.at);
      fell = e.at;
    } else if (e.kind === "down") {
      if (fell !== null || e.at - reload <= ASKED_MS) continue;
      fell = e.at;
    } else {
      // up, or a new process listening
      if (fell !== null) out.push(e.at);
      else if (e.kind === "pid" && e.at - reload > ASKED_MS) out.push(e.at);
      fell = null;
      back = e.at;
    }
  }
  return out;
}

/** "restarted 4 times in a minute", "restarted 12 times in 3 minutes". */
export function loopWords(count: number, spanMs: number): string {
  const minutes = Math.max(1, Math.ceil(spanMs / 60_000));
  return `restarted ${count} times in ${minutes === 1 ? "a minute" : `${minutes} minutes`}`;
}

/** Whether it is in a restart loop now, and what its item says. Null for no loop. */
export function restartLoop(events: readonly RestartEvent[], now: number): RestartLoop | null {
  const times = restartTimes(events);
  const last = times.at(-1);
  if (last === undefined || now - last > WITHIN_MS) return null;
  // the run of restarts that ends with the last one: each within a minute of the one before
  let start = times.length - 1;
  while (start > 0 && times[start]! - times[start - 1]! <= WITHIN_MS) start--;
  const run = times.slice(start);
  const loop = run.some((t, i) => i >= LEAST - 1 && t - run[i - LEAST + 1]! <= WITHIN_MS);
  if (!loop) return null;
  return { count: run.length, since: run[0]!, last, text: loopWords(run.length, last - run[0]!) };
}

/** Exit codes that are a stop (Ctrl+C, a plain kill), not a crash. */
const STOPS = new Set([0, 130, 143]);
const CRASH = [
  // nodemon; node --watch; ts-node-dev; cargo watch
  /\bapp crashed\b/i,
  /^Failed running '/,
  /\[Finished running\. Exit status: [1-9]/,
];
// docker compose ("api-1 exited with code 1"), concurrently, pm2, forever, supervisor
const EXITED = /\bexited with (?:exit )?code:? \[?(\d+)/i;
const RELOAD = [
  // nodemon; node --watch; tsx watch; ts-node-dev; pm2-dev
  /\brestarting due to changes\b/i,
  /^Restarting '/,
  /^\[tsx\] .*\b(?:restarting|rerunning)\b/i,
  /\bRestarting: .* has been modified/,
  /\bchange detected on path .*restarting/i,
  // uvicorn, Flask, Django; Next.js after its config changed
  /\bdetected changes? in .*reloading\b/i,
  /\bchanged, reloading\.?$/,
  /\bRestarting the server to apply the changes\b/,
];

/** What a line a watcher printed says about the program it runs: it crashed, or it restarts it for a change. */
export function watcherSays(line: string): "crash" | "reload" | null {
  const l = line.trim();
  if (!l || l.length > 400) return null;
  if (CRASH.some((r) => r.test(l))) return "crash";
  const exited = EXITED.exec(l);
  if (exited) return STOPS.has(Number(exited[1])) ? null : "crash";
  return RELOAD.some((r) => r.test(l)) ? "reload" : null;
}

/** A cheap first look at a chunk of output: whether any line in it could be one `watcherSays` reads. */
export const mayBeWatcher = (text: string): boolean => /crash|exit|fail|restart|rerun|reload/i.test(text);
