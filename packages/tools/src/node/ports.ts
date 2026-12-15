/** Listening ports and processes: lsof + ps, parsed by pure functions. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FREE_PORT, type PortInfo, type ToolOutput } from "../specs.ts";
import { getRoots } from "./allowlist.ts";
import { mapLimit, run, sleep } from "./exec.ts";
import { withInverse } from "./inverse.ts";
import { formatBytes, formatDuration } from "../format.ts";
import { redactCommand } from "../redact.ts";

export type LsofListener = { pid: number; command: string; uid: number; user: string; port: number; address: string };

/**
 * Parse `lsof -nP -iTCP -sTCP:LISTEN -F pcnuL` field output: one field per line, the
 * first character is the field id (p pid, c command, u uid, L login, f fd, n name).
 * One entry per (pid, port).
 */
export function parseLsof(text: string): LsofListener[] {
  const out: LsofListener[] = [];
  const seen = new Set<string>();
  let pid = 0, command = "", uid = -1, user = "";
  for (const line of text.split("\n")) {
    if (!line) continue;
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") {
      pid = Number.parseInt(val, 10) || 0; command = ""; uid = -1; user = "";
    } else if (tag === "c") command = val;
    else if (tag === "u") uid = Number.parseInt(val, 10);
    else if (tag === "L") user = val;
    else if (tag === "n") {
      if (!pid) continue;
      const local = val.split("->")[0]!.replace(/\s+\(.*\)$/, "");
      const m = /^(.*):(\d+)$/.exec(local);
      if (!m) continue;
      const port = Number(m[2]);
      if (!(port >= 1 && port <= 65535)) continue;
      const key = `${pid}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ pid, command, uid: Number.isNaN(uid) ? -1 : uid, user, port, address: m[1]! });
    }
  }
  return out;
}

export type PsInfo = { startedAt: string; rssBytes: number; user: string; command: string };

/** Parse one line of `ps -o lstart=,rss=,user=,command= -p <pid>` (run with LC_ALL=C). */
export function parsePs(line: string): PsInfo | null {
  const m = /^\s*(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{1,2}:\d{2}:\d{2}\s+\d{4})\s+(\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line.split("\n").find((l) => l.trim()) ?? "");
  if (!m) return null;
  const t = Date.parse(m[1]!.replace(/\s+/g, " "));
  return {
    startedAt: Number.isNaN(t) ? "" : new Date(t).toISOString(),
    rssBytes: Number(m[2]) * 1024,
    user: m[3]!,
    command: m[4]!,
  };
}

export function isDockerCommand(command: string): boolean {
  return /com\.docker|docker-proxy|vpnkit/i.test(command);
}

export async function processCwd(pid: number): Promise<string> {
  if (process.platform === "linux") {
    try { return await fs.readlink(`/proc/${pid}/cwd`); } catch { /* try lsof */ }
  }
  const r = await run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeout: 4_000 });
  for (const line of r.stdout.split("\n")) if (line.startsWith("n") && line.length > 1) return line.slice(1);
  return "";
}

const projectCache = new Map<string, { at: number; name: string }>();

/** Nearest package.json `name` walking up from `cwd` (stops at $HOME and /), else the folder name. */
export async function projectName(cwd: string, home: string = os.homedir()): Promise<string> {
  if (!cwd || !path.isAbsolute(cwd)) return "";
  const cached = projectCache.get(cwd);
  if (cached && Date.now() - cached.at < 30_000) return cached.name;
  let name = "";
  let dir = cwd;
  for (let i = 0; i < 12; i++) {
    if (dir === home || dir === path.parse(dir).root) break;
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as { name?: unknown };
      if (typeof pkg.name === "string" && pkg.name.trim()) { name = pkg.name.trim(); break; }
    } catch { /* keep walking */ }
    dir = path.dirname(dir);
  }
  if (!name) name = cwd === home ? "~" : path.basename(cwd);
  projectCache.set(cwd, { at: Date.now(), name });
  return name;
}

export async function psInfo(pid: number): Promise<PsInfo | null> {
  const r = await run("ps", ["-o", "lstart=,rss=,user=,command=", "-p", String(pid)], { timeout: 4_000 });
  return r.ok ? parsePs(r.stdout) : null;
}

async function describe(l: LsofListener, home: string): Promise<PortInfo> {
  const [ps, cwd] = await Promise.all([psInfo(l.pid), processCwd(l.pid)]);
  const command = ps?.command || l.command;
  const startedAt = ps?.startedAt ?? "";
  return {
    port: l.port,
    free: false,
    pid: l.pid,
    command,
    cwd,
    project: await projectName(cwd, home),
    startedAt,
    uptimeSec: startedAt ? Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000)) : 0,
    rssBytes: ps?.rssBytes ?? 0,
    user: ps?.user || l.user,
    isDocker: isDockerCommand(command) || isDockerCommand(l.command),
  };
}

const myUid = () => (typeof process.getuid === "function" ? process.getuid() : -1);

export async function portOwner(port: number, home: string = os.homedir()): Promise<PortInfo> {
  const r = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-F", "pcnuL"], { timeout: 6_000 });
  if (r.missing) throw new Error("lsof is not installed, so ports can't be inspected");
  const listeners = parseLsof(r.stdout).filter((l) => l.port === port);
  if (listeners.length === 0) return FREE_PORT(port);
  // Prefer the user's own process; among several (forked workers) the oldest pid is the parent.
  listeners.sort((a, b) => Number(b.uid === myUid()) - Number(a.uid === myUid()) || a.pid - b.pid);
  return describe(listeners[0]!, home);
}

/** Parse `ps -axo pid=,ppid=`: each pid's children. */
export function parseTree(text: string): Map<number, number[]> {
  const kids = new Map<number, number[]>();
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]), ppid = Number(m[2]);
    if (!kids.has(ppid)) kids.set(ppid, []);
    kids.get(ppid)!.push(pid);
  }
  return kids;
}

/** `root` and every process below it. */
export function descendants(kids: Map<number, number[]>, root: number): Set<number> {
  const out = new Set<number>([root]);
  const stack = [root];
  while (stack.length) for (const c of kids.get(stack.pop()!) ?? []) if (!out.has(c)) (out.add(c), stack.push(c));
  return out;
}

/** `own` and what it started, without what runs under the `guests` among them (the guests themselves stay). */
export function ownOf(kids: Map<number, number[]>, own: number, guests: readonly number[] = []): Set<number> {
  const out = descendants(kids, own);
  for (const g of guests) if (out.has(g)) for (const p of descendants(kids, g)) if (p !== g) out.delete(p);
  return out;
}

/**
 * wat's own processes: `own` (the app's main process) and everything it started (Electron's
 * helpers, its bridge and DevTools listeners, a clipboard helper). wat never lists or stops these.
 * Without `own`, only this process. `guests` are the shells of wat's own terminal: wat started
 * those, but what the person runs in them (a dev server, a watcher) is theirs, listed and
 * stoppable like any other program of theirs.
 */
export async function ownProcesses(own?: number, guests: readonly number[] = []): Promise<Set<number>> {
  if (!own) return new Set([process.pid]);
  const r = await run("ps", ["-axo", "pid=,ppid="], { timeout: 4_000 });
  return ownOf(r.ok ? parseTree(r.stdout) : new Map(), own, guests);
}

/** Programs a dev server runs as (the first word of its command, without its folder). */
const DEV_EXE = /^(?:node|nodejs|bun|bunx|deno|tsx|ts-node|nodemon|npm|npx|pnpm|yarn|vite|next|next-server|nuxt|astro|webpack|esbuild|parcel|turbo|wrangler|workerd|python[\d.]*|uvicorn|gunicorn|hypercorn|flask|ruby|rails|puma|unicorn|php|go|air|cargo|java|dotnet|mix|beam\.smp|hugo|jekyll|caddy)$/i;
const SYSTEM_DIR = /^\/(?:usr|bin|sbin|System|Library|opt|private|var|snap|etc|proc|Applications|tmp)(?:\/|$)/;

/**
 * Whether a listener is a dev server worth showing: Docker's published ports, anything started
 * inside a code root, or a dev runtime (node, vite, python, go…) started from a project folder.
 * Not: system services, desktop apps, tools started from / or from a dot folder in home.
 */
export function isDevServer(p: Pick<PortInfo, "command" | "cwd" | "isDocker">, home: string, roots: string[]): boolean {
  if (p.isDocker) return true;
  const cwd = p.cwd.replace(/\/+$/, "");
  if (cwd && roots.some((r) => cwd === r || cwd.startsWith(r.replace(/\/+$/, "") + "/"))) return true;
  const exe = path.basename(p.command.trim().split(/\s+/)[0] ?? "");
  if (!DEV_EXE.test(exe)) return false;
  if (!cwd || cwd === "/" || cwd === home) return false;
  if (cwd.startsWith(home + "/")) return !cwd.slice(home.length + 1).startsWith(".");
  return !SYSTEM_DIR.test(cwd);
}

export async function portsList(home: string = os.homedir(), self?: number, guests: readonly number[] = []): Promise<ToolOutput<"ports_list">> {
  const [r, own] = await Promise.all([run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcnuL"], { timeout: 8_000 }), ownProcesses(self, guests)]);
  if (r.missing) throw new Error("lsof is not installed, so ports can't be inspected");
  const uid = myUid();
  const byPort = new Map<number, LsofListener>();
  for (const l of parseLsof(r.stdout)) {
    if (uid >= 0 && l.uid !== uid) continue;
    if (own.has(l.pid)) continue;
    const prev = byPort.get(l.port);
    if (!prev || l.pid < prev.pid) byPort.set(l.port, l);
  }
  const all = await mapLimit([...byPort.values()], 6, (l) => describe(l, home));
  const roots = getRoots(home);
  const ports = all.filter((p) => isDevServer(p, home, roots)).sort((a, b) => a.port - b.port);
  return { ports, hidden: all.length - ports.length };
}

/** The program a command line runs, without its folder: `/usr/bin/node serve.js` → `node`. */
export const programName = (command: string): string => path.basename(command.trim().split(/\s+/)[0] ?? "");

/** One process by pid, for the card a pid in the terminal opens. Reads only; a pid that is gone says so. */
export async function processInfo(pid: number, home: string = os.homedir()): Promise<ToolOutput<"process_info">> {
  const gone = { pid, running: false, name: "", command: "", cwd: "", project: "", startedAt: "", uptimeSec: 0, rssBytes: 0, user: "", ports: [], since: "", memory: "", state: "No process has this pid now." };
  const ps = await psInfo(pid);
  if (!ps) return gone;
  const [cwd, listening] = await Promise.all([processCwd(pid), run("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-F", "pcnuL"], { timeout: 4_000 })]);
  const uptimeSec = ps.startedAt ? Math.max(0, Math.round((Date.now() - Date.parse(ps.startedAt)) / 1000)) : 0;
  const since = formatDuration(uptimeSec);
  return {
    pid, running: true, name: programName(ps.command), command: ps.command, cwd, project: await projectName(cwd, home),
    startedAt: ps.startedAt, uptimeSec, rssBytes: ps.rssBytes, user: ps.user,
    ports: [...new Set(parseLsof(listening.stdout).filter((l) => l.pid === pid).map((l) => l.port))].sort((a, b) => a - b),
    since, memory: formatBytes(ps.rssBytes), state: since ? `Running for ${since}` : "Running",
  };
}

export async function processTop(args: { sort: "cpu" | "mem"; limit: number }, home: string = os.homedir()): Promise<ToolOutput<"process_top">> {
  const [a, b] = await Promise.all([
    run("ps", ["-axo", "pid=,pcpu=,rss=,comm="], { timeout: 6_000 }),
    run("ps", ["-axo", "pid=,command="], { timeout: 6_000 }),
  ]);
  if (!a.ok) throw new Error("ps failed: " + a.stderr.trim());
  const commands = new Map<number, string>();
  for (const line of b.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m) commands.set(Number(m[1]), m[2]!.trim());
  }
  const rows: Array<{ pid: number; name: string; command: string; cpu: number; memBytes: number }> = [];
  for (const line of a.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    const comm = m[4]!.trim();
    const command = commands.get(pid) ?? comm;
    if (/^ps -axo /.test(command)) continue;
    rows.push({ pid, name: path.basename(comm) || comm, command, cpu: Number(m[2]), memBytes: Number(m[3]) * 1024 });
  }
  rows.sort((x, y) => (args.sort === "mem" ? y.memBytes - x.memBytes : y.cpu - x.cpu) || y.memBytes - x.memBytes);
  const top = rows.slice(0, args.limit);
  const processes = await mapLimit(top, 6, async (p) => ({ ...p, project: await projectName(await processCwd(p.pid), home) }));
  return { processes };
}

const PROTECTED_NAMES = new Set(["launchd", "systemd", "windowserver", "kernel_task", "loginwindow", "init"]);
const PROTECTED_PREFIXES = ["/System/", "/usr/libexec/", "/sbin/", "/usr/sbin/"];

/** Why this command must never be killed by wat, or null when it is fair game. */
export function protectedReason(comm: string, command: string): string | null {
  const exe = command.trim().split(/\s+/)[0] ?? "";
  for (const c of [comm.trim(), exe, command.trim()]) {
    if (!c) continue;
    if (PROTECTED_PREFIXES.some((p) => c.startsWith(p))) return "it is a system process";
  }
  for (const c of [comm.trim(), exe]) {
    const base = path.basename(c).replace(/^-/, "").replace(/:$/, "").toLowerCase();
    if (PROTECTED_NAMES.has(base)) return `${base} is a system process`;
  }
  return null;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

async function isZombieOrGone(pid: number): Promise<boolean> {
  const r = await run("ps", ["-o", "stat=", "-p", String(pid)], { timeout: 3_000 });
  const stat = r.stdout.trim();
  return !r.ok || stat === "" || stat.startsWith("Z");
}

export async function processKill(args: { pid: number; signal?: "SIGTERM" | "SIGKILL" }, self?: number, guests: readonly number[] = []): Promise<ToolOutput<"process_kill">> {
  const { pid } = args;
  const signal = args.signal === "SIGKILL" ? "SIGKILL" : "SIGTERM";
  const no = (message: string, stillRunning = true) => ({ ok: false, pid, signal, stillRunning, message });

  if (!Number.isInteger(pid) || pid <= 1) return no("Refusing to stop pid 0 or 1.");
  if (pid === process.pid || pid === process.ppid || (await ownProcesses(self, guests)).has(pid)) return no("Refusing to stop wat itself.");
  const uid = myUid();
  if (uid < 0) return no("Stopping processes is not supported on this platform.");

  const [a, b] = await Promise.all([
    run("ps", ["-o", "uid=,comm=", "-p", String(pid)], { timeout: 4_000 }),
    run("ps", ["-o", "command=", "-p", String(pid)], { timeout: 4_000 }),
  ]);
  const m = /^\s*(\d+)\s+(.*)$/.exec(a.stdout.split("\n").find((l) => l.trim()) ?? "");
  if (!a.ok || !m) return no(`No process with pid ${pid}; it may have already exited.`, false);
  const ownerUid = Number(m[1]);
  const comm = m[2]!.trim();
  const command = b.stdout.trim();
  if (ownerUid !== uid) return no("Refusing to stop a process owned by another user.");
  let exe = "";
  if (process.platform === "linux") exe = await fs.readlink(`/proc/${pid}/exe`).catch(() => "");
  const why = protectedReason(comm, command) ?? (exe ? protectedReason(exe, exe) : null);
  if (why) return no(`Refusing to stop ${path.basename(comm) || pid}: ${why}.`);

  // Where it ran, for undo: a stopped process can't come back, but the command that started it can be run again.
  const cwd = await processCwd(pid).catch(() => "");
  try {
    process.kill(pid, signal);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return no(`Process ${pid} already exited.`, false);
    return no(`Could not signal ${pid}: ${code ?? (e as Error).message}`);
  }
  const deadline = Date.now() + 1_500;
  let gone = false;
  while (Date.now() < deadline) {
    await sleep(75);
    if (!alive(pid)) { gone = true; break; }
  }
  if (!gone) gone = await isZombieOrGone(pid);
  const name = path.basename(comm) || String(pid);
  const result = {
    ok: gone,
    pid,
    signal,
    stillRunning: !gone,
    message: gone
      ? `Stopped ${name} (pid ${pid}).`
      : signal === "SIGTERM"
        ? `${name} (pid ${pid}) ignored the polite stop and is still running. You can force it.`
        : `${name} (pid ${pid}) is still running after SIGKILL.`,
  };
  // (the command goes into ~/.wat/actions.jsonl and onto the undo screen: secrets redacted, as everywhere)
  return gone ? withInverse(result, { kind: "process", pid, name, cwd, command: redactCommand(command).text.slice(0, 400), at: Date.now() }) : result;
}
