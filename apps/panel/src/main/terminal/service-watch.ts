/**
 * What the services strip notices about a server that keeps restarting. The rule is the pure one
 * in @wat/tools/restarts; this only collects its events, at each look the keeper (services.ts)
 * takes: the port went away or came back while the command kept running, the process listening
 * was replaced, its watcher printed a crash line or a restart for a change (log.ts counts those
 * as they are printed). In memory, for each running command, the last 15 minutes of them.
 */
import { restartLoop, type RestartEvent, type RestartLoop } from "@wat/tools/restarts";
import type { Service } from "@wat/tools/services";

export type WatcherSaid = { crashes?: number; reloads?: number };
type Seen = { status: Service["status"]; pid: number | null; crashes: number; reloads: number };

const KEEP_MS = 15 * 60_000;
const MAX_EVENTS = 400;

export function restartWatch() {
  const events = new Map<string, RestartEvent[]>();
  const seen = new Map<string, Seen>();
  const add = (id: string, kind: RestartEvent["kind"], at: number) => {
    const list = events.get(id) ?? [];
    list.push({ at, kind });
    while (list.length > MAX_EVENTS || (list.length && at - list[0]!.at > KEEP_MS)) list.shift();
    events.set(id, list);
  };
  return {
    /**
     * One look: the services now, whether a process is still there, and what each running
     * command's watcher has said so far.
     */
    look(services: readonly Service[], alive: (pid: number) => boolean, said: (id: string) => WatcherSaid | null, now: number) {
      const live = services.filter((s) => s.endedAt === null && !s.container);
      for (const s of live) {
        const w = said(s.id) ?? {};
        const now1: Seen = { status: s.status, pid: s.pid, crashes: w.crashes ?? 0, reloads: w.reloads ?? 0 };
        const was = seen.get(s.id) ?? { status: "starting", pid: null, crashes: 0, reloads: 0 };
        // (a restart for a change is said before its port goes, so it comes first)
        for (let i = was.reloads; i < now1.reloads; i++) add(s.id, "reload", now);
        for (let i = was.crashes; i < now1.crashes; i++) add(s.id, "crash", now);
        if (was.status === "up" && s.status === "starting") add(s.id, "down", now);
        else if (was.status !== "up" && s.status === "up") add(s.id, "up", now);
        // the same port, another process: the one before it is gone (a cluster's workers taking turns are not)
        else if (s.status === "up" && was.pid !== null && s.pid !== null && was.pid !== s.pid && !alive(was.pid)) add(s.id, "pid", now);
        seen.set(s.id, now1);
      }
      // what ended, or went, is forgotten
      const ids = new Set(live.map((s) => s.id));
      for (const id of [...seen.keys()]) if (!ids.has(id)) (seen.delete(id), events.delete(id));
    },
    /** Whether this running command keeps restarting, and the words for its item. */
    loop: (id: string, now: number): RestartLoop | null => restartLoop(events.get(id) ?? [], now),
    /** For the checks: the events kept for it. */
    events: (id: string): RestartEvent[] => [...(events.get(id) ?? [])],
  };
}
