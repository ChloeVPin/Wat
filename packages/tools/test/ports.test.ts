import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuardedNodeTools, createNodeTools, listActions, undoLast } from "../src/node/index.ts";
import { descendants, isDevServer, parseTree } from "../src/node/ports.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
const children: ChildProcess[] = [];
let tools: ReturnType<typeof createNodeTools>;

beforeAll(() => { sb = sandbox(); tools = createNodeTools(); });
afterAll(() => { for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL"); });

/** Start `node -e <http server>` in `cwd`; resolves with the port it listens on. */
function startServer(cwd: string, extra = ""): Promise<{ child: ChildProcess; port: number }> {
  return new Promise((resolve, reject) => {
    const code = `${extra}const s=require("http").createServer((q,r)=>r.end("ok"));s.listen(0,"127.0.0.1",()=>console.log(s.address().port));`;
    const child = spawn(process.execPath, ["-e", code], { cwd, stdio: ["ignore", "pipe", "inherit"] });
    children.push(child);
    child.once("error", reject);
    child.stdout!.once("data", (d: Buffer) => resolve({ child, port: Number(String(d).trim()) }));
  });
}

const exited = (child: ChildProcess) => new Promise<void>((r) => (child.exitCode !== null || child.signalCode !== null ? r() : child.once("exit", () => r())));

async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise((r) => srv.close(r));
  return port;
}

describe("process_info", () => {
  it("says a pid that is gone is gone, with nothing made up", async () => {
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    const pid = child.pid!;
    await exited(child);
    const info = await tools.process_info({ pid });
    expect(info).toMatchObject({ pid, running: false, name: "", command: "", cwd: "", ports: [], rssBytes: 0 });
    expect(info.state).toMatch(/No process/);
  });
  it("refuses what is not a pid", async () => {
    const guarded = createGuardedNodeTools();
    await expect(guarded.process_info({ pid: -1 } as never)).rejects.toThrow();
    await expect(guarded.process_info({ pid: "1; rm -rf /" } as never)).rejects.toThrow();
  });
});

describe("port_owner + process_kill round trip", () => {
  it("finds the process behind a port, then stops it", async () => {
    const cwd = path.join(sb.root, "my-api");
    mkdirSync(path.join(cwd, "src"), { recursive: true });
    writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "@acme/my-api" }));
    const { child, port } = await startServer(path.join(cwd, "src"));

    const info = await tools.port_owner({ port });
    expect(info).toMatchObject({ port, free: false, pid: child.pid, cwd: path.join(cwd, "src"), project: "@acme/my-api", isDocker: false });
    expect(info.command).toContain("createServer");
    expect(info.user).not.toBe("");
    expect(info.rssBytes).toBeGreaterThan(1_000_000);
    expect(Math.abs(Date.parse(info.startedAt) - Date.now())).toBeLessThan(120_000);
    expect(info.uptimeSec).toBeLessThan(120);

    const list = await tools.ports_list({});
    expect(list.ports.find((p) => p.port === port)).toMatchObject({ pid: child.pid, project: "@acme/my-api" });
    expect([...list.ports].sort((a, b) => a.port - b.port)).toEqual(list.ports);

    const proc = await tools.process_info({ pid: child.pid! });
    expect(proc).toMatchObject({ pid: child.pid, running: true, name: "node", cwd: path.join(cwd, "src"), project: "@acme/my-api", ports: [port] });
    expect(proc.command).toContain("createServer");
    expect(proc.rssBytes).toBeGreaterThan(1_000_000);
    expect(proc.memory).toMatch(/MB$/);
    expect(proc.state).toMatch(/^Running/);

    const top = await tools.process_top({ sort: "mem", limit: 50 });
    expect(top.processes.length).toBeGreaterThan(0);
    expect(top.processes.length).toBeLessThanOrEqual(50);
    expect([...top.processes].sort((a, b) => b.memBytes - a.memBytes).map((p) => p.pid)).toEqual(top.processes.map((p) => p.pid));
    expect(top.processes[0]).toMatchObject({ pid: expect.any(Number), name: expect.any(String), cpu: expect.any(Number) });

    const res = await tools.process_kill({ pid: info.pid });
    expect(res).toMatchObject({ ok: true, pid: child.pid, signal: "SIGTERM", stillRunning: false });
    await exited(child);
    expect(child.signalCode).toBe("SIGTERM");
    expect(await tools.port_owner({ port })).toEqual({ port, free: true, pid: 0, command: "", cwd: "", project: "", startedAt: "", uptimeSec: 0, rssBytes: 0, user: "", isDocker: false });

    const last = (await listActions()).at(-1)!;
    // undo can't bring it back; with no shell history of what started it, it says so and gives the command
    expect(last).toMatchObject({ tool: "process_kill", args: { pid: child.pid }, inverse: { kind: "process", pid: child.pid, cwd: path.join(cwd, "src"), command: expect.stringContaining("createServer") } });
    expect(await undoLast()).toMatchObject({ ok: false, message: expect.stringMatching(/can't be brought back/) });

    // already gone
    expect(await tools.process_kill({ pid: child.pid! })).toMatchObject({ ok: false, stillRunning: false });
  });

  it("SIGTERM that is ignored reports stillRunning; SIGKILL only when asked", async () => {
    const cwd = path.join(sb.root, "stubborn");
    mkdirSync(cwd, { recursive: true });
    const { child, port } = await startServer(cwd, 'process.on("SIGTERM",()=>{});');
    const n = (await listActions()).length;

    const soft = await tools.process_kill({ pid: child.pid! });
    expect(soft).toMatchObject({ ok: false, signal: "SIGTERM", stillRunning: true });
    expect((await tools.port_owner({ port })).pid).toBe(child.pid);
    expect((await tools.port_owner({ port })).project).toBe("stubborn"); // no package.json → folder name
    expect((await listActions()).length).toBe(n); // a failed stop is not logged

    const hard = await tools.process_kill({ pid: child.pid!, signal: "SIGKILL" });
    expect(hard).toMatchObject({ ok: true, signal: "SIGKILL", stillRunning: false });
    await exited(child);
    expect(child.signalCode).toBe("SIGKILL");
    expect((await tools.port_owner({ port })).free).toBe(true);
  });

  it("reports a free port as free", async () => {
    const port = await freePort();
    expect(await tools.port_owner({ port })).toMatchObject({ port, free: true, pid: 0 });
  });

  it("refuses pid 1, itself, its parent and invalid input", async () => {
    expect(await tools.process_kill({ pid: 1 })).toMatchObject({ ok: false, stillRunning: true });
    expect(await tools.process_kill({ pid: process.pid })).toMatchObject({ ok: false, message: expect.stringMatching(/itself/) });
    expect(await tools.process_kill({ pid: process.ppid })).toMatchObject({ ok: false, message: expect.stringMatching(/itself/) });
    const guarded = createGuardedNodeTools();
    await expect(guarded.process_kill({ pid: 0 })).rejects.toThrow(/invalid arguments/);
    await expect(guarded.process_kill({ pid: -5 })).rejects.toThrow(/invalid arguments/);
    await expect(guarded.process_kill({ pid: 123, signal: "SIGSTOP" })).rejects.toThrow(/invalid arguments/);
    await expect(guarded.port_owner({ port: 70000 })).rejects.toThrow(/invalid arguments/);
    await expect(guarded.port_owner({ port: "3000; rm -rf /" })).rejects.toThrow(/invalid arguments/);
  });
});

describe("ports_list shows dev servers, never wat itself", () => {
  it("leaves out wat's own process tree, and won't stop any of it", async () => {
    const cwd = path.join(sb.root, "mine");
    mkdirSync(cwd, { recursive: true });
    // A server this process started stands in for wat's own listeners (its bridge, DevTools, a helper).
    const { child, port } = await startServer(cwd);
    const self = createNodeTools({ own: process.pid });
    expect((await tools.ports_list({})).ports.some((p) => p.port === port)).toBe(true);
    expect((await self.ports_list({})).ports.some((p) => p.port === port)).toBe(false);
    expect(await self.process_kill({ pid: child.pid! })).toMatchObject({ ok: false, message: expect.stringMatching(/itself/) });
    expect(child.exitCode).toBe(null);
  });

  it("counts listeners that aren't dev servers instead of listing them", async () => {
    const home = "/home/sam";
    const roots = ["/home/sam/code"];
    const dev = (command: string, cwd: string, isDocker = false) => isDevServer({ command, cwd, isDocker }, home, roots);
    expect(dev("node /home/sam/code/site/node_modules/.bin/next dev", "/home/sam/code/site")).toBe(true);
    expect(dev("/usr/bin/python3 -m http.server", "/home/sam/code/api")).toBe(true);
    expect(dev("vite", "/home/sam/sideprojects/blog")).toBe(true);
    expect(dev("anything-at-all --serve", "/home/sam/code/tool/bin")).toBe(true);
    expect(dev("com.docker.backend", "/", true)).toBe(true);
    // system services, apps, tools started from home or a dot folder in it
    expect(dev("/usr/sbin/sshd -D", "/")).toBe(false);
    expect(dev("/opt/env-manager --listen 0.0.0.0:4000", "/")).toBe(false);
    expect(dev("xsel --clipboard --input", "/home/sam/.cache")).toBe(false);
    expect(dev("node /home/sam/.vscode/extensions/server.js", "/home/sam/.vscode")).toBe(false);
    expect(dev("/Applications/Spotify.app/Contents/MacOS/Spotify", "/")).toBe(false);
    expect(dev("node server.js", "/home/sam")).toBe(false);
    expect(dev("redis-server *:6379", "/usr/local/var/db/redis")).toBe(false);
  });

  it("finds a process tree from ps", () => {
    const kids = parseTree("  10   1\n  11  10\n  12  11\n  13   1\n garbage\n");
    expect([...descendants(kids, 10)].sort()).toEqual([10, 11, 12]);
    expect([...descendants(kids, 13)]).toEqual([13]);
  });
});
