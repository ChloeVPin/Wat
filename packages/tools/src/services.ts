/**
 * Live services: the long-running things started from wat's terminal tabs (dev servers, watchers,
 * containers), worked out from each tab's command log, the process tree under its shell, and who
 * listens on which port. Pure: the same inputs give the same chips.
 *
 * The rule, per tab:
 *  - The command running in the tab is a service once a process under the tab's shell listens on
 *    a TCP port (whatever it is called), or when its command line is one of the known long-running
 *    ones (`serviceLike`): a dev server is "starting" until its port shows, a watcher or a
 *    foreground `docker compose up` is "up" after two seconds.
 *  - When it ends: stopped through wat's Stop → "stopped" (the chip offers Restart). Exit 0, or a
 *    signal you sent yourself (Ctrl+C 130, a hangup 129, a plain kill 143) → gone. Anything else →
 *    "crashed", with the exit code, until it is dismissed or the tab runs a service again.
 *  - A dev server by name that dies before wat ever saw it up (the port was taken) is "crashed" too.
 *  - Containers a tab started detached (`docker compose up -d`, `docker run -d`) are listed from
 *    docker's own `ps` (`containerServices`).
 *  - Nothing else in a tab is a service: `sleep 100`, an editor, a build.
 */
import { commandOf, parseLine, type Word } from "./risk.ts";

export type ServiceKind = "server" | "watcher" | "containers";
export type ServiceStatus = "starting" | "up" | "crashed" | "stopped";
export type Service = {
  /** the terminal log entry that started it (`t_<tab>_<n>`), or `c_<container id>` */
  id: string;
  tab: string;
  kind: ServiceKind;
  /** the project folder's name */
  name: string;
  /** the command as typed (Restart types this back) */
  command: string;
  cwd: string;
  /** the process to stop: the one listening, else the tab's foreground command */
  pid: number | null;
  /** the lowest port it listens on, and all of them */
  port: number | null;
  ports: number[];
  status: ServiceStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  /** a container, by docker's name (Stop names this, not a pid) */
  container?: string;
};

export type TabCommand = { id: string; command: string; cwd: string; startedAt: number; endedAt: number | null; exitCode: number | null };
export type TabState = { tab: string; shellPid: number; running: TabCommand | null; last: TabCommand | null };
export type Probe = { tree: Map<number, number[]>; listeners: { pid: number; port: number }[] };

const RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const SERVE_SCRIPT = /^(?:dev|start|serve|server|preview|develop|storybook|docs:dev|dev:.+|start:.+|serve:.+)$/;
const WATCH_SCRIPT = /^(?:watch|watch:.+|test:watch|build:watch|tdd)$/;
/** Programs that serve until stopped, with the sub-commands that do (null: any). */
const SERVERS: Record<string, RegExp | null> = {
  next: /^(?:dev|start)$/, nuxt: /^(?:dev|preview|start)$/, astro: /^(?:dev|preview)$/, remix: /^dev$/, gatsby: /^develop$/, ng: /^serve$/, nx: /^(?:serve|dev)$/, turbo: /^(?:dev|start|serve)$/,
  hugo: /^(?:server|serve)$/, jekyll: /^(?:serve|s)$/, rails: /^(?:s|server)$/, flask: /^run$/, mix: /^phx\.server$/, caddy: /^run$/, wrangler: /^dev$/, expo: /^start$/, webpack: /^serve$/, "react-scripts": /^start$/,
  uvicorn: null, gunicorn: null, hypercorn: null, puma: null, nodemon: null, "http-server": null, "live-server": null, "json-server": null, serve: null, "webpack-dev-server": null, "redis-server": null, "next-server": null, storybook: /^dev$/, "start-storybook": null, air: null,
};
const WATCH_FLAG = /^(?:-w|--watch|--watchAll|--watch-all)$/;

const sub = (args: Word[]) => args.find((a) => !a.value.startsWith("-"))?.value ?? "";

function kindOf(name: string, args: Word[]): ServiceKind | null {
  const values = args.map((a) => a.value);
  const first = sub(args);
  if (RUNNERS.has(name)) {
    // npm run dev, pnpm dev, yarn start, bun run --watch x.ts, pnpm exec vite, npx/dlx below
    if (first === "exec" || first === "dlx" || first === "x") {
      const rest = args.slice(args.findIndex((a) => a.value === first) + 1).filter((a) => a.value !== "--");
      const inner = rest.find((a) => !a.value.startsWith("-"));
      return inner ? kindOf(inner.value.split("/").pop()!, rest.slice(rest.indexOf(inner) + 1)) : null;
    }
    const script = first === "run" || first === "run-script" ? (args.slice(args.findIndex((a) => a.value === first) + 1).find((a) => !a.value.startsWith("-"))?.value ?? "") : first;
    if (SERVE_SCRIPT.test(script)) return "server";
    if (WATCH_SCRIPT.test(script)) return "watcher";
    if (name === "bun" && values.some((v) => v === "--watch" || v === "--hot")) return "watcher";
    return null;
  }
  if (name === "npx" || name === "bunx" || name === "pnpx") {
    const inner = args.find((a) => !a.value.startsWith("-"));
    return inner ? kindOf(inner.value.split("/").pop()!.replace(/@[^/]*$/, ""), args.slice(args.indexOf(inner) + 1)) : null;
  }
  if (name === "docker" || name === "podman" || name === "docker-compose") {
    const compose = name === "docker-compose" || first === "compose";
    const rest = compose && name !== "docker-compose" ? args.slice(args.findIndex((a) => a.value === "compose") + 1) : args;
    const verb = sub(rest.filter((a, i) => !(rest[i - 1]?.value === "-f" || rest[i - 1]?.value === "-p" || rest[i - 1]?.value === "--file" || rest[i - 1]?.value === "--project-name")));
    const detached = values.some((v) => v === "-d" || v === "--detach" || /^-[a-z]*d[a-z]*$/.test(v));
    if (compose && verb === "up") return detached ? null : "containers";
    if (!compose && first === "run") return detached ? null : "containers";
    return null;
  }
  if (name === "vite") return first === "" || first === "dev" || first === "serve" || first === "preview" ? "server" : null;
  if (name === "tsc" || name === "tsup" || name === "esbuild" || name === "rollup" || name === "tailwindcss" || name === "sass" || name === "webpack" || name === "jest") {
    if (name === "webpack" && first === "serve") return "server";
    return values.some((v) => WATCH_FLAG.test(v)) ? "watcher" : null;
  }
  if (name === "vitest") return first === "run" || values.includes("--run") ? null : first === "" || first === "watch" || first === "dev" ? "watcher" : null;
  if (name === "cargo") return first === "watch" ? "watcher" : null;
  if (name === "php") return values.includes("-S") ? "server" : null;
  if (/^python[\d.]*$/.test(name)) {
    const m = values.indexOf("-m");
    if (m >= 0) return /^(?:http\.server|SimpleHTTPServer|uvicorn|gunicorn|flask)$/.test(values[m + 1] ?? "") ? "server" : null;
    return /(?:^|\/)manage\.py$/.test(first) && values.includes("runserver") ? "server" : null;
  }
  if (name === "make" || name === "just") return SERVE_SCRIPT.test(first) ? "server" : WATCH_SCRIPT.test(first) ? "watcher" : null;
  if (Object.prototype.hasOwnProperty.call(SERVERS, name)) {
    const need = SERVERS[name]!;
    return need === null || need.test(first) ? "server" : null;
  }
  return null;
}

/**
 * Whether a command line, by its words alone, starts something that runs until stopped. The last
 * part of a `cd app && npm run dev` chain is what keeps running, so that is what is read. Null
 * for anything else, and for anything sent to the background or detached.
 */
export function serviceLike(command: string): ServiceKind | null {
  let segments;
  try {
    segments = parseLine(command).segments;
  } catch {
    return null;
  }
  // (what follows a pipe reads the service's output: `npm run dev | tee log` is still the dev server)
  let i = segments.length - 1;
  while (i > 0 && (segments[i]!.before === "|" || segments[i]!.before === "|&")) i--;
  const seg = segments[i];
  if (!seg || /(?:^|[^&])&\s*$/.test(command.trim())) return null;
  const c = commandOf(seg.words);
  return c ? kindOf(c.name, c.args) : null;
}

/** What a tab started detached, for docker's own list: a compose project (by its folder) or one container. */
export function detachedContainers(command: string): "compose" | "run" | null {
  let segments;
  try {
    segments = parseLine(command).segments;
  } catch {
    return null;
  }
  for (const seg of segments) {
    const c = commandOf(seg.words);
    if (!c || !(c.name === "docker" || c.name === "podman" || c.name === "docker-compose")) continue;
    const values = c.args.map((a) => a.value);
    const detached = values.some((v) => v === "-d" || v === "--detach" || /^-[a-z]*d[a-z]*$/.test(v));
    if (!detached) continue;
    if ((c.name === "docker-compose" || values.includes("compose")) && values.includes("up")) return "compose";
    if (values[0] === "run") return "run";
  }
  return null;
}

/** The folder's name, the way a tab shows it. */
export function serviceName(cwd: string, home = ""): string {
  const p = cwd.replace(/\/+$/, "");
  if (!p) return "/";
  if (home && p === home.replace(/\/+$/, "")) return "~";
  return p.split("/").pop() || "/";
}

/** "8s", "4m", "2h 5m", "3d". */
export function uptime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

const below = (tree: Map<number, number[]>, root: number): Set<number> => {
  const out = new Set<number>();
  const stack = [root];
  while (stack.length) for (const c of tree.get(stack.pop()!) ?? []) if (!out.has(c)) (out.add(c), stack.push(c));
  return out;
};
/** Exit codes that mean you ended it yourself: fine, Ctrl+C, a hangup, a plain kill. */
const QUIET_EXIT = new Set([0, 130, 129, 143]);
const SETTLE_MS = 2000;
const FRESH_MS = 6000;
export const MAX_SERVICES = 8;

/**
 * The services now, from the ones a moment ago and a fresh look.
 *  `stopped`, `stoppedIds`: pids wat's own Stop ended, or the services they belonged to (so their
 *  command ending is "stopped", not "crashed").
 *  `dismissed`: chips the person closed.
 */
export function nextServices(prev: Service[], tabs: TabState[], probe: Probe, now: number, o: { stopped?: ReadonlySet<number>; stoppedIds?: ReadonlySet<string>; dismissed?: ReadonlySet<string>; home?: string } = {}): Service[] {
  const out: Service[] = [];
  const gone = o.dismissed ?? new Set<string>();
  for (const t of tabs) {
    const mine = prev.filter((s) => s.tab === t.tab && !s.container);
    const r = t.running;
    let live: Service | null = null;
    if (r) {
      const pids = below(probe.tree, t.shellPid);
      const heard = probe.listeners.filter((l) => pids.has(l.pid)).sort((a, b) => a.port - b.port);
      const ports = [...new Set(heard.map((l) => l.port))];
      const was = mine.find((s) => s.id === r.id) ?? null;
      const kind = was?.kind ?? (ports.length ? "server" : serviceLike(r.command));
      if (kind) {
        const settled = now - r.startedAt >= SETTLE_MS;
        // the foreground command itself: the shell's child that everything else hangs under
        const top = (probe.tree.get(t.shellPid) ?? []).find((p) => heard.some((l) => l.pid === p || below(probe.tree, p).has(l.pid))) ?? (probe.tree.get(t.shellPid) ?? []).at(-1) ?? null;
        live = {
          id: r.id, tab: t.tab, kind, name: serviceName(r.cwd, o.home), command: r.command, cwd: r.cwd,
          pid: heard[0]?.pid ?? top ?? was?.pid ?? null,
          port: ports[0] ?? null, ports,
          status: ports.length ? "up" : kind === "server" ? "starting" : settled ? "up" : "starting",
          exitCode: null, startedAt: r.startedAt, endedAt: null,
        };
      }
    }
    // What ended: the service this tab was running, or a dev server that died before it was ever seen.
    const l = t.last;
    let ended: Service | null = null;
    if (l && l.endedAt !== null && l.id !== r?.id) {
      const was = mine.find((s) => s.id === l.id) ?? null;
      if (was && (was.status === "crashed" || was.status === "stopped")) ended = was;
      else if (was) {
        const byWat = (was.pid !== null && !!o.stopped?.has(was.pid)) || !!o.stoppedIds?.has(was.id);
        if (byWat) ended = { ...was, status: "stopped", exitCode: l.exitCode, endedAt: l.endedAt, pid: null, ports: [], port: was.port };
        else if (l.exitCode !== null && !QUIET_EXIT.has(l.exitCode)) ended = { ...was, status: "crashed", exitCode: l.exitCode, endedAt: l.endedAt, pid: null, ports: [], port: was.port };
      } else if (!gone.has(l.id) && l.exitCode !== null && !QUIET_EXIT.has(l.exitCode) && now - l.endedAt < FRESH_MS) {
        const kind = serviceLike(l.command);
        if (kind === "server" || kind === "containers") ended = { id: l.id, tab: t.tab, kind, name: serviceName(l.cwd, o.home), command: l.command, cwd: l.cwd, pid: null, port: null, ports: [], status: "crashed", exitCode: l.exitCode, endedAt: l.endedAt, startedAt: l.startedAt };
      }
    }
    // An older chip of this tab that ended stays until the tab runs a service again (or it is dismissed).
    const older = mine.filter((s) => (s.status === "crashed" || s.status === "stopped") && s.id !== ended?.id && s.id !== live?.id);
    if (!live) for (const s of older.slice(-1)) if (!ended && !gone.has(s.id)) out.push(s);
    if (ended && !gone.has(ended.id) && !(live && live.command === ended.command)) out.push(ended);
    if (live && !gone.has(live.id)) out.push(live);
  }
  // containers are kept by whoever lists them (containerServices), for tabs that are still open
  const open = new Set(tabs.map((t) => t.tab));
  for (const s of prev) if (s.container && open.has(s.tab) && !gone.has(s.id)) out.push(s);
  return out.sort((a, b) => a.startedAt - b.startedAt).slice(-MAX_SERVICES);
}

export type DockerRow = { id: string; name: string; state: string; status: string; ports: number[]; exitCode: number | null; project: string | null; workdir: string | null; createdAt: number | null };

/** `docker ps -a --no-trunc --format '{{json .}}'`: one JSON object per line. Published host ports only. */
export function parseDockerPs(text: string): DockerRow[] {
  const rows: DockerRow[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
    const id = str("ID"), name = str("Names").split(",")[0] ?? "";
    if (!/^[0-9a-f]{12,64}$/.test(id) || !/^[\w][\w.-]*$/.test(name)) continue;
    const ports = [...new Set([...str("Ports").matchAll(/(?:^|[\s,])(?:[\d.]+|\[[0-9a-f:]*\]|:::?)?:(\d+)->/g)].map((m) => Number(m[1])).filter((p) => p >= 1 && p <= 65535))].sort((a, b) => a - b);
    const labels = Object.fromEntries(str("Labels").split(",").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const).filter(([k]) => k));
    const exit = /^Exited \((\d+)\)/.exec(str("Status"));
    const created = Date.parse(str("CreatedAt").replace(/ ([+-]\d{4}) \w+$/, " $1"));
    rows.push({ id, name, state: str("State"), status: str("Status"), ports, exitCode: exit ? Number(exit[1]) : null, project: labels["com.docker.compose.project"] || null, workdir: labels["com.docker.compose.project.working_dir"] || null, createdAt: Number.isFinite(created) ? created : null });
  }
  return rows;
}

/** A tab's detached start, to look for in docker's list: a compose project by its folder, or one container by the id `docker run -d` printed. */
export type Detached = { tab: string; entry: string; command: string; cwd: string; at: number; how: "compose" | "run"; id: string | null };

/** The container id `docker run -d` prints: a line of 64 hex digits, the last such line. */
export function runId(output: string): string | null {
  const ids = output.split("\n").map((l) => l.trim()).filter((l) => /^[0-9a-f]{64}$/.test(l));
  return ids.at(-1) ?? null;
}

/** Chips for the containers wat's tabs started detached. Running → up; exited non-zero → crashed; exited 0 or removed → gone. */
export function containerServices(rows: DockerRow[], started: Detached[], home = ""): Service[] {
  const out: Service[] = [];
  const seen = new Set<string>();
  for (const d of started) {
    const hits = d.how === "compose" ? rows.filter((r) => r.workdir !== null && r.workdir.replace(/\/+$/, "") === d.cwd.replace(/\/+$/, "")) : rows.filter((r) => d.id !== null && r.id === d.id);
    for (const r of hits) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const running = r.state === "running" || r.state === "restarting";
      const crashed = r.state === "exited" && r.exitCode !== null && !QUIET_EXIT.has(r.exitCode) && r.exitCode !== 137;
      if (!running && !crashed) continue;
      out.push({ id: `c_${r.id.slice(0, 12)}`, tab: d.tab, kind: "containers", name: r.name, command: d.command, cwd: d.cwd, pid: null, port: r.ports[0] ?? null, ports: r.ports, status: running ? "up" : "crashed", exitCode: crashed ? r.exitCode : null, startedAt: r.createdAt ?? d.at, endedAt: null, container: r.name });
    }
  }
  void home;
  return out;
}

/** What a chip says: "site", ":3000", "up 4m" / "starting" / "crashed, exit 1" / "stopped". */
export function chipText(s: Service, now: number): { name: string; port: string; state: string } {
  const state = s.status === "up" ? `up ${uptime(now - s.startedAt)}` : s.status === "starting" ? "starting" : s.status === "crashed" ? `crashed${s.exitCode !== null ? `, exit ${s.exitCode}` : ""}` : "stopped";
  return { name: s.name, port: s.port !== null ? `:${s.port}` : "", state };
}

/** The service a pid belongs to: the one it is, or the one whose tab it runs under. */
export function serviceOfPid(services: Service[], tabs: Pick<TabState, "tab" | "shellPid">[], tree: Map<number, number[]>, pid: number): Service | null {
  const live = services.filter((s) => !s.container && s.endedAt === null);
  const own = live.find((s) => s.pid === pid);
  if (own) return own;
  for (const t of tabs) if (below(tree, t.shellPid).has(pid)) return live.find((s) => s.tab === t.tab) ?? null;
  return null;
}

/** What Restart types: the command as it was typed, from the folder it was typed in. */
export function restartLine(s: Pick<Service, "command" | "cwd">, tabCwd: string, quote: (s: string) => string): string {
  const same = s.cwd.replace(/\/+$/, "") === tabCwd.replace(/\/+$/, "");
  return same || !s.cwd ? s.command : `cd ${quote(s.cwd)} && ${s.command}`;
}

/** A service's last lines, for its peek: the last `n` of what its command printed, blank edges gone, a long line cut. */
export function peekLines(output: string, n = 8): string[] {
  const lines = output.replace(/\s+$/, "").split("\n").map((l) => l.replace(/\s+$/, "").replace(/\t/g, "  "));
  const last = lines.slice(-n);
  while (last.length && !last[0]!.trim()) last.shift();
  return last.map((l) => (l.length > 300 ? `${l.slice(0, 299)}…` : l));
}

/** What the peek's Restart button says: "Restart pnpm dev", a long command cut short (its tooltip has it whole). */
export function restartLabel(command: string, max = 26): string {
  const c = command.trim().replace(/\s+/g, " ");
  return `Restart ${c.length > max ? `${c.slice(0, max - 1).trimEnd()}…` : c}`;
}
