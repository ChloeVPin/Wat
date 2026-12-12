/**
 * The services strip's keeper: which long-running things wat's tabs started, looked at about once
 * a second while any tab is running a command (and not at all otherwise). The rule of what counts
 * is the pure one in @wat/tools/services; this file feeds it the tabs' logs and a fresh look at
 * the processes, and carries out what a chip's buttons ask for.
 *
 * What a button does here: Open opens http://localhost:<port> in the browser. Stop opens wat's
 * panel on that program, where stopping it asks first and names the pid. Restart types the
 * command the tab's own log holds back into that tab, after the click, only at a prompt. Nothing
 * the page sends is typed anywhere: it names a chip and a button, never a command.
 */
import { containerServices, detachedContainers, nextServices, restartLine, runId, serviceOfPid, type Detached, type Probe, type Service, type TabState } from "@wat/tools/services";
import { dockerRows, probeServices, shellQuote } from "@wat/tools/node";
import type { CommandEntry } from "./log";
import type { TermSession } from "./session";

export type ServiceChip = Pick<Service, "id" | "tab" | "kind" | "name" | "port" | "status" | "exitCode" | "startedAt" | "endedAt" | "pid" | "container"> & { command: string };
export type ServiceAction = "open" | "stop" | "restart" | "dismiss" | "fix";
type Deps = {
  tabs: () => TermSession[];
  send: (chips: ServiceChip[]) => void;
  home: string;
  showLocal: (show: { kind: "port"; port: number } | { kind: "process"; pid: number }) => void;
  openCaught: (entryId: string) => void;
  front: (tab: string) => void;
  /** open a web address in the browser */
  open: (url: string) => void;
  redact: (command: string) => string;
  probe?: (shells: number[]) => Promise<Probe>;
  docker?: typeof dockerRows;
  now?: () => number;
  every?: number;
};

const tabCommand = (e: CommandEntry) => ({ id: e.id, command: e.command, cwd: e.cwd, startedAt: e.startedAt, endedAt: e.endedAt, exitCode: e.exitCode });

export function serviceKeeper(d: Deps) {
  const now = d.now ?? Date.now;
  const every = d.every ?? 1000;
  let services: Service[] = [];
  let containers: Service[] = [];
  let detached: Detached[] = [];
  let lastTree: Probe["tree"] = new Map();
  const dismissed = new Set<string>();
  const stoppedIds = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  let looking = false;
  let again = false;
  let said = "";
  let dockerAt = 0;

  const states = (): TabState[] =>
    d.tabs().map((s) => {
      const all = s.log.entries();
      const last = all.at(-1);
      const ended = last?.running ? all.at(-2) : last;
      return { tab: s.id, shellPid: s.pid, running: last?.running ? tabCommand(last) : null, last: ended ? tabCommand(ended) : null };
    });
  const all = () => [...services, ...containers.filter((c) => !dismissed.has(c.id))];
  const tell = () => {
    const chips: ServiceChip[] = all().map((s) => ({ id: s.id, tab: s.tab, kind: s.kind, name: s.name, port: s.port, status: s.status, exitCode: s.exitCode, startedAt: s.startedAt, endedAt: s.endedAt, pid: s.pid, container: s.container, command: d.redact(s.command).slice(0, 200) }));
    const text = JSON.stringify(chips);
    if (text === said) return;
    said = text;
    d.send(chips);
  };

  async function look() {
    if (looking) return void (again = true);
    looking = true;
    try {
      const tabs = states();
      const busy = tabs.filter((t) => t.running);
      // (no tab is running anything: nothing to look for, and what ended is read from the logs alone)
      const probe: Probe = busy.length ? await (d.probe ?? probeServices)(busy.map((t) => t.shellPid)) : { tree: new Map(), listeners: [] };
      if (busy.length) lastTree = probe.tree;
      services = nextServices(services, states(), probe, now(), { stoppedIds, dismissed, home: d.home });
      const open = new Set(tabs.map((t) => t.tab));
      detached = detached.filter((x) => open.has(x.tab));
      if (detached.length && now() - dockerAt >= 3 * every) {
        dockerAt = now();
        containers = containerServices(await (d.docker ?? dockerRows)(), detached, d.home);
        if (!containers.length && detached.every((x) => now() - x.at > 60_000)) detached = [];
      } else if (!detached.length) containers = [];
      tell();
    } catch {
      /* a look that failed changes nothing */
    } finally {
      looking = false;
      const wanted = again;
      again = false;
      if (wanted) void look();
      else plan();
    }
  }
  function plan() {
    if (timer) clearTimeout(timer);
    timer = null;
    const busy = d.tabs().some((s) => s.log.busy);
    // ended chips need no looking; they change only when their tab runs something (a `changed`)
    if (!busy && !detached.length) return;
    timer = setTimeout(() => void look(), busy ? every : 3 * every);
    timer.unref?.();
  }

  return {
    /** a command started or ended in a tab, a tab opened or closed */
    changed(s?: TermSession, ended?: CommandEntry) {
      if (s && ended && !ended.running && ended.exitCode === 0) {
        const how = detachedContainers(ended.command);
        if (how) {
          detached = [...detached.filter((x) => x.entry !== ended.id), { tab: s.id, entry: ended.id, command: ended.command, cwd: ended.cwd, at: now(), how, id: how === "run" ? runId(ended.output) : null }].slice(-6);
          dockerAt = 0;
        }
      }
      void look();
    },
    /** wat's own Stop is ending this pid: its service ending is "stopped", not a crash. `yes` false: the stop didn't happen. */
    killed(pid: number, yes = true) {
      const s = serviceOfPid(services, states(), lastTree, pid);
      if (!s) return;
      if (yes) stoppedIds.add(s.id);
      else if (s.endedAt === null) stoppedIds.delete(s.id);
      if (stoppedIds.size > 50) stoppedIds.delete(stoppedIds.values().next().value!);
      void look();
    },
    /** a chip's button. True when something was done. */
    act(id: string, action: ServiceAction): boolean {
      const s = all().find((x) => x.id === id);
      if (!s) return false;
      const session = d.tabs().find((t) => t.id === s.tab);
      const ended = s.status === "crashed" || s.status === "stopped";
      if (action === "open") {
        if (s.port === null || ended) return false;
        d.open(`http://localhost:${s.port}`);
        return true;
      }
      if (action === "stop") {
        if (ended) return false;
        if (s.container) {
          // (the chip asked first, naming the container; the command is typed where it shows)
          if (!session || !/^[\w][\w.-]*$/.test(s.container)) return false;
          d.front(s.tab);
          return session.typeLine(`docker stop ${s.container}`);
        }
        if (s.port !== null) d.showLocal({ kind: "port", port: s.port });
        else if (s.pid !== null) d.showLocal({ kind: "process", pid: s.pid });
        else return false;
        return true;
      }
      if (action === "restart") {
        if (!ended || s.container || !session || session.log.busy) return false;
        // the command this tab's own log holds, never one the page names
        const entry = session.log.find(s.id);
        if (!entry) return false;
        d.front(s.tab);
        const typed = session.typeLine(restartLine({ command: entry.command, cwd: entry.cwd }, session.log.cwd, shellQuote));
        if (typed) (dismissed.add(s.id), void look());
        return typed;
      }
      if (action === "dismiss") {
        if (!ended) return false;
        dismissed.add(s.id);
        if (dismissed.size > 200) dismissed.delete(dismissed.values().next().value!);
        void look();
        return true;
      }
      if (action === "fix") {
        if (s.status !== "crashed" || s.container) return false;
        d.openCaught(s.id);
        return true;
      }
      return false;
    },
    list: () => all(),
    /** the page loaded again: it is told afresh */
    reset() {
      services = [];
      containers = [];
      detached = [];
      said = "";
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
