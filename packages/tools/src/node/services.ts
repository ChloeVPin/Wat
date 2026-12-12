/** What the services strip looks at: the process tree, who under these shells listens, docker's own list. */
import { parseDockerPs, type DockerRow, type Probe } from "../services.ts";
import { run } from "./exec.ts";
import { descendants, parseLsof, parseTree } from "./ports.ts";

/**
 * Who listens, of `pids`, leaving out sockets they merely inherited: a port the shell itself or
 * the app that started it also holds open was opened before the command was (a child keeps its
 * parent's open sockets unless told otherwise), so it is not the command's.
 */
export function ownListeners(all: { pid: number; port: number }[], pids: ReadonlySet<number>, parents: ReadonlySet<number>): { pid: number; port: number }[] {
  const inherited = new Set(all.filter((l) => parents.has(l.pid)).map((l) => l.port));
  return all.filter((l) => pids.has(l.pid) && !inherited.has(l.port)).map((l) => ({ pid: l.pid, port: l.port }));
}

/**
 * One cheap look: `ps` for the tree, and `lsof` only for the processes under these shells (none
 * under them: no lsof at all). Never throws; a look that failed sees nothing.
 */
export async function probeServices(shellPids: number[], self: number = process.pid): Promise<Probe> {
  const ps = await run("ps", ["-axo", "pid=,ppid="], { timeout: 3_000 });
  const tree = parseTree(ps.stdout);
  const pids = new Set<number>();
  for (const sh of shellPids) for (const p of descendants(tree, sh)) if (p !== sh) pids.add(p);
  if (pids.size === 0) return { tree, listeners: [] };
  const parents = new Set([self, ...shellPids]);
  const r = await run("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", [...parents, ...[...pids].slice(0, 400)].join(","), "-F", "pn"], { timeout: 3_000 });
  return { tree, listeners: ownListeners(parseLsof(r.stdout), pids, parents) };
}

/** docker's containers, running and ended. Empty when docker is not there or not answering. */
export async function dockerRows(): Promise<DockerRow[]> {
  const r = await run("docker", ["ps", "-a", "--no-trunc", "--format", "{{json .}}"], { timeout: 4_000 });
  return r.ok ? parseDockerPs(r.stdout) : [];
}
