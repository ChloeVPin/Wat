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
 *
 * A server's peek (the page's term-peek.ts) reads its last lines from that same log. From there,
 * Ask wat asks about those lines as a selection would, and Restart, for one still running, sends
 * Ctrl+C to its tab first (service-restart.ts). A server that keeps restarting is noticed by
 * service-watch.ts, and its chip says so.
 */
import { containerServices, detachedContainers, nextServices, peekLines, restartLine, runId, serviceOfPid, type Detached, type Probe, type Service, type TabState } from "@wat/tools/services";
import { dockerRows, probeServices, shellQuote } from "@wat/tools/node";
import type { CommandEntry } from "./log";
import type { TermSession } from "./session";
import { restartInTab, type Restarted } from "./service-restart";
import { restartWatch, type WatcherSaid } from "./service-watch";

/** `loop`: it keeps restarting, and the few words its chip says about that. */
export type ServiceChip = Pick<Service, "id" | "tab" | "kind" | "name" | "port" | "status" | "exitCode" | "startedAt" | "endedAt" | "pid" | "container"> & { command: string; loop: { count: number; text: string } | null };
export type ServiceAction = "open" | "stop" | "restart" | "dismiss" | "fix";
/** What a peek shows: the last lines, and the line its Restart would type (null: none it can type). */
export type ServicePeek = { lines: string[]; runs: string | null; running: boolean };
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
  /** ask wat about lines a command printed, as a selection of them is asked about */
  askAbout?: (s: TermSession, text: string, cwd: string) => void;
  restartIn?: typeof restartInTab;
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
  const watch = restartWatch();
  /** what each running command's watcher has printed about crashes and restarts */
  const heard = new Map<string, WatcherSaid>();
  /** a tab whose server Restart is bringing back: its chip reads "starting" until the new one shows */
  const held = new Map<string, { id: string; until: number }>();

  const states = (): TabState[] => {
    heard.clear();
    return d.tabs().map((s) => {
      const all = s.log.entries();
      const last = all.at(-1);
      const ended = last?.running ? all.at(-2) : last;
      if (last?.running) heard.set(last.id, { crashes: last.crashes, reloads: last.reloads });
      return { tab: s.id, shellPid: s.pid, running: last?.running ? tabCommand(last) : null, last: ended ? tabCommand(ended) : null };
    });
  };
  const shown = (s: Service): Service => (held.get(s.tab)?.id === s.id ? { ...s, status: "starting", exitCode: null, endedAt: null, pid: null, ports: [] } : s);
  const all = () => [...services.map(shown), ...containers.filter((c) => !dismissed.has(c.id))];
  const loopOf = (s: Service) => {
    const l = s.endedAt === null && !s.container && !held.has(s.tab) ? watch.loop(s.id, now()) : null;
    return l ? { count: l.count, text: l.text } : null;
  };
  const tell = () => {
    const chips: ServiceChip[] = all().map((s) => ({ id: s.id, tab: s.tab, kind: s.kind, name: s.name, port: s.port, status: s.status, exitCode: s.exitCode, startedAt: s.startedAt, endedAt: s.endedAt, pid: s.pid, container: s.container, command: d.redact(s.command).slice(0, 200), loop: loopOf(s) }));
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
      const alive = new Set([...probe.tree].flat(2));
      watch.look(services, (pid) => alive.has(pid), (id) => heard.get(id) ?? null, now());
      for (const [tab, h] of held) {
        const back = services.some((s) => s.tab === tab && s.endedAt === null && s.id !== h.id);
        if (back) dismissed.add(h.id);
        if (back || now() > h.until) held.delete(tab);
      }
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
    /** A chip's peek: its last lines. Null for a container, or a chip whose command the log no longer has. */
    peek(id: string): ServicePeek | null {
      const s = all().find((x) => x.id === id);
      const session = s && !s.container ? d.tabs().find((t) => t.id === s.tab) : undefined;
      const entry = session?.log.find(id);
      if (!s || !session || !entry) return null;
      const line = restartLine({ command: entry.command, cwd: entry.cwd }, session.log.cwd, shellQuote);
      // eslint-disable-next-line no-control-regex
      return { lines: peekLines(entry.output), runs: /[\u0000\r\n\u001b]/.test(line) ? null : d.redact(line), running: s.endedAt === null };
    },
    /** Ask wat about a chip's last lines, the way a selection of them is asked about. */
    ask(id: string): boolean {
      const s = all().find((x) => x.id === id);
      const session = s && !s.container ? d.tabs().find((t) => t.id === s.tab) : undefined;
      const entry = session?.log.find(id);
      const lines = entry ? peekLines(entry.output) : [];
      if (!session || !entry || !lines.length || !d.askAbout) return false;
      d.askAbout(session, lines.join("\n"), entry.cwd);
      return true;
    },
    /**
     * The peek's Restart: the command this tab's own log holds, typed there again. One still
     * running gets Ctrl+C first, and nothing is typed unless its tab is back at a prompt.
     */
    async restart(id: string): Promise<Restarted> {
      const s = all().find((x) => x.id === id);
      const session = s && !s.container ? d.tabs().find((t) => t.id === s.tab) : undefined;
      const entry = session?.log.find(id);
      if (!s || !session || !entry) return "gone";
      if (held.has(s.tab)) return "busy";
      const live = s.endedAt === null;
      d.front(s.tab);
      if (live) {
        // its ending is wat's doing, not a crash, and its chip waits for the new one
        stoppedIds.add(s.id);
        held.set(s.tab, { id: s.id, until: now() + 10_000 });
        tell();
      }
      const line = restartLine({ command: entry.command, cwd: entry.cwd }, session.log.cwd, shellQuote);
      const done = await (d.restartIn ?? restartInTab)(session, s.id, line);
      if (done !== "typed") held.delete(s.tab);
      if (done === "busy") stoppedIds.delete(s.id);
      if (done === "typed" && !live) dismissed.add(s.id);
      void look();
      return done;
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
