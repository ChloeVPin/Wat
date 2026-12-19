import { describe, expect, it } from "vitest";
import { ownListeners } from "../src/node/services.ts";
import { ownOf } from "../src/node/ports.ts";
import { chipText, containerServices, detachedContainers, nextServices, parseDockerPs, peekLines, restartLabel, runId, serviceLike, serviceName, uptime, type Probe, type Service, type TabCommand, type TabState } from "../src/services.ts";

describe("serviceLike: which command lines run until stopped", () => {
  it("dev servers, by their runner's script or their own name", () => {
    for (const c of [
      "npm run dev", "npm start", "pnpm dev", "pnpm run dev -- --port 4000", "yarn dev", "yarn start", "bun run dev", "bun dev", "npm run start:api", "pnpm storybook",
      "next dev", "next start -p 3001", "vite", "vite preview", "npx vite --host", "pnpm exec vite", "pnpm dlx serve dist", "npx http-server -p 8080", "astro dev", "nuxt dev",
      "python3 -m http.server 8000", "python -m uvicorn app:app", "python manage.py runserver", "uvicorn main:app --reload", "gunicorn app:app", "flask run", "rails s", "rails server -p 4000", "php -S localhost:8000",
      "hugo server", "nodemon server.js", "mix phx.server", "make dev", "just serve", "wrangler dev", "webpack serve",
      "cd app && npm run dev", "PORT=4000 npm run dev", "env NODE_ENV=development pnpm dev", "sudo caddy run", "npm run dev | tee dev.log", "npm run dev 2>&1 | tee dev.log",
    ]) expect(serviceLike(c), c).toBe("server");
  });
  it("watchers", () => {
    for (const c of ["tsc --watch", "tsc -w -p .", "npm run watch", "pnpm test:watch", "vitest", "vitest watch", "jest --watch", "cargo watch -x test", "tailwindcss -i a.css -o b.css --watch", "esbuild src/a.ts --watch", "bun --watch run x.ts"]) expect(serviceLike(c), c).toBe("watcher");
  });
  it("containers in the foreground", () => {
    for (const c of ["docker compose up", "docker compose -f dev.yml up --build", "docker-compose up", "docker run --rm -p 5432:5432 postgres:16", "podman run nginx"]) expect(serviceLike(c), c).toBe("containers");
  });
  it("not: builds, one-off scripts, tests that end, anything detached or in the background", () => {
    for (const c of [
      "npm run build", "npm test", "npm install", "pnpm i", "yarn", "vite build", "next build", "tsc", "tsc -p .", "vitest run", "jest", "cargo build", "cargo run", "node server.js", "python app.py", "sleep 100",
      "vim src/dev.ts", "git status", "echo npm run dev", "docker compose up -d", "docker run -d nginx", "docker compose down", "docker ps", "npm run dev &", "ls | grep dev", "rails console", "flask routes", "make", "make build", "", "   ", "npm run", "'unclosed",
    ]) expect(serviceLike(c), JSON.stringify(c)).toBeNull();
  });
  it("detached containers are read from docker's own list instead", () => {
    expect(detachedContainers("docker compose up -d")).toBe("compose");
    expect(detachedContainers("cd infra && docker compose up --build -d db")).toBe("compose");
    expect(detachedContainers("docker run -d -p 6379:6379 redis")).toBe("run");
    expect(detachedContainers("docker run -dp 6379:6379 redis")).toBe("run");
    expect(detachedContainers("docker compose up")).toBeNull();
    expect(detachedContainers("docker compose down -v")).toBeNull();
    expect(detachedContainers("echo docker run -d")).toBeNull();
  });
});

describe("names and times", () => {
  it("the folder's name", () => {
    expect(serviceName("/home/sam/code/site", "/home/sam")).toBe("site");
    expect(serviceName("/home/sam/", "/home/sam")).toBe("~");
    expect(serviceName("/")).toBe("/");
  });
  it("uptime", () => {
    expect([0, 8_000, 59_999, 60_000, 3_599_000, 3_600_000, 7_500_000, 90_000_000].map(uptime)).toEqual(["0s", "8s", "59s", "1m", "59m", "1h", "2h 5m", "1d"]);
    expect(uptime(-5)).toBe("0s");
  });
});

const T0 = 1_700_000_000_000;
const cmd = (id: string, command: string, o: Partial<TabCommand> = {}): TabCommand => ({ id, command, cwd: "/home/sam/code/site", startedAt: T0, endedAt: null, exitCode: null, ...o });
const tab = (running: TabCommand | null, last: TabCommand | null = null, o: Partial<TabState> = {}): TabState => ({ tab: "a", shellPid: 100, running, last, ...o });
/** shell 100 → npm 200 → node 201 (and another tab's shell 300 → 400) */
const tree = new Map<number, number[]>([[1, [100, 300]], [100, [200]], [200, [201]], [300, [400]]]);
const probe = (listeners: Probe["listeners"] = []): Probe => ({ tree, listeners });
const step = (prev: Service[], tabs: TabState[], p: Probe, at: number, o = {}) => nextServices(prev, tabs, p, at, { home: "/home/sam", ...o });

describe("nextServices", () => {
  it("a dev server: starting by name, up once its process tree listens, with the port and the pid to stop", () => {
    const run = cmd("t_a_1", "npm run dev");
    let s = step([], [tab(run)], probe(), T0 + 500);
    expect(s).toMatchObject([{ id: "t_a_1", tab: "a", kind: "server", name: "site", status: "starting", port: null, pid: 200 }]);
    s = step(s, [tab(run)], probe([{ pid: 201, port: 3000 }, { pid: 201, port: 24678 }, { pid: 400, port: 5000 }, { pid: 999, port: 80 }]), T0 + 1500);
    expect(s).toMatchObject([{ status: "up", port: 3000, ports: [3000, 24678], pid: 201 }]);
    expect(chipText(s[0]!, T0 + 125_000)).toEqual({ name: "site", port: ":3000", state: "up 2m" });
  });

  it("anything that listens is a service, whatever it is called; what doesn't and isn't known is not", () => {
    expect(step([], [tab(cmd("t_a_1", "node server.js"))], probe([{ pid: 201, port: 8080 }]), T0 + 300)).toMatchObject([{ kind: "server", status: "up", port: 8080 }]);
    expect(step([], [tab(cmd("t_a_1", "node build.js"))], probe(), T0 + 30_000)).toEqual([]);
    expect(step([], [tab(cmd("t_a_1", "sleep 100"))], probe([{ pid: 400, port: 5000 }]), T0 + 30_000)).toEqual([]);
    expect(step([], [tab(null)], probe([{ pid: 201, port: 8080 }]), T0)).toEqual([]);
  });

  it("a watcher is up after two seconds, with no port", () => {
    const run = cmd("t_a_1", "tsc --watch");
    expect(step([], [tab(run)], probe(), T0 + 500)[0]).toMatchObject({ kind: "watcher", status: "starting" });
    const s = step([], [tab(run)], probe(), T0 + 2500);
    expect(s[0]).toMatchObject({ status: "up", port: null });
    expect(chipText(s[0]!, T0 + 2500)).toEqual({ name: "site", port: "", state: "up 2s" });
  });

  it("it ends: exit 0 or your own Ctrl+C and it is gone; any other exit is crashed, with the code", () => {
    const run = cmd("t_a_1", "npm run dev");
    const up = step([], [tab(run)], probe([{ pid: 201, port: 3000 }]), T0 + 1000);
    for (const code of [0, 130, 143, 129]) expect(step(up, [tab(null, { ...run, endedAt: T0 + 5000, exitCode: code })], probe(), T0 + 5100), String(code)).toEqual([]);
    const crashed = step(up, [tab(null, { ...run, endedAt: T0 + 5000, exitCode: 1 })], probe(), T0 + 5100);
    expect(crashed).toMatchObject([{ id: "t_a_1", status: "crashed", exitCode: 1, port: 3000, pid: null, endedAt: T0 + 5000 }]);
    expect(chipText(crashed[0]!, T0 + 9000)).toEqual({ name: "site", port: ":3000", state: "crashed, exit 1" });
    // it stays crashed while other things run in the tab…
    const later = step(crashed, [tab(cmd("t_a_2", "git status", { startedAt: T0 + 6000 }), { ...run, endedAt: T0 + 5000, exitCode: 1 })], probe(), T0 + 6100);
    expect(later).toMatchObject([{ id: "t_a_1", status: "crashed" }]);
    const idle = step(later, [tab(null, cmd("t_a_2", "git status", { startedAt: T0 + 6000, endedAt: T0 + 6200, exitCode: 0 }))], probe(), T0 + 7000);
    expect(idle).toMatchObject([{ id: "t_a_1", status: "crashed" }]);
    // …until it is dismissed, or the same thing is started again
    expect(step(idle, [tab(null, cmd("t_a_2", "git status", { endedAt: T0 + 6200, exitCode: 0 }))], probe(), T0 + 8000, { dismissed: new Set(["t_a_1"]) })).toEqual([]);
    const again = step(idle, [tab(cmd("t_a_3", "npm run dev", { startedAt: T0 + 9000 }), cmd("t_a_2", "git status", { endedAt: T0 + 6200, exitCode: 0 }))], probe(), T0 + 9100);
    expect(again).toMatchObject([{ id: "t_a_3", status: "starting" }]);
  });

  it("stopped through wat's Stop is stopped, not crashed, whatever the exit code", () => {
    const run = cmd("t_a_1", "npm run dev");
    const up = step([], [tab(run)], probe([{ pid: 201, port: 3000 }]), T0 + 1000);
    const s = step(up, [tab(null, { ...run, endedAt: T0 + 5000, exitCode: 1 })], probe(), T0 + 5100, { stopped: new Set([201]) });
    expect(s).toMatchObject([{ status: "stopped", exitCode: 1, port: 3000 }]);
    expect(chipText(s[0]!, T0 + 6000).state).toBe("stopped");
    expect(step(s, [tab(null, { ...run, endedAt: T0 + 5000, exitCode: 1 })], probe(), T0 + 60_000)).toMatchObject([{ status: "stopped" }]);
  });

  it("a dev server that dies before it was ever up (the port was taken) is crashed; other failed commands are not services", () => {
    const dead = cmd("t_a_1", "npm run dev", { endedAt: T0 + 800, exitCode: 1 });
    expect(step([], [tab(null, dead)], probe(), T0 + 1000)).toMatchObject([{ id: "t_a_1", status: "crashed", exitCode: 1, port: null }]);
    expect(step([], [tab(null, dead)], probe(), T0 + 60_000)).toEqual([]); // old news when wat first looks
    expect(step([], [tab(null, dead)], probe(), T0 + 1000, { dismissed: new Set(["t_a_1"]) })).toEqual([]);
    expect(step([], [tab(null, cmd("t_a_1", "npm test", { endedAt: T0 + 800, exitCode: 1 }))], probe(), T0 + 1000)).toEqual([]);
    expect(step([], [tab(null, cmd("t_a_1", "npm run dev", { endedAt: T0 + 800, exitCode: 130 }))], probe(), T0 + 1000)).toEqual([]);
  });

  it("each tab has its own; a closed tab takes its chips with it; the order is by start", () => {
    const a = tab(cmd("t_a_1", "npm run dev", { startedAt: T0 + 50 }));
    const b = tab(cmd("t_b_1", "python3 -m http.server 5000", { cwd: "/home/sam/code/docs", startedAt: T0 }), null, { tab: "b", shellPid: 300 });
    const s = step([], [a, b], probe([{ pid: 201, port: 3000 }, { pid: 400, port: 5000 }]), T0 + 1000);
    expect(s.map((x) => [x.tab, x.name, x.port])).toEqual([["b", "docs", 5000], ["a", "site", 3000]]);
    expect(step(s, [a], probe([{ pid: 201, port: 3000 }]), T0 + 2000).map((x) => x.tab)).toEqual(["a"]);
  });

  it("a server whose port went away for a moment is starting again, not gone", () => {
    const run = cmd("t_a_1", "node server.js");
    const up = step([], [tab(run)], probe([{ pid: 201, port: 8080 }]), T0 + 300);
    expect(step(up, [tab(run)], probe(), T0 + 5000)).toMatchObject([{ id: "t_a_1", status: "starting", port: null }]);
  });
});

describe("containers", () => {
  const ps = [
    JSON.stringify({ ID: "a".repeat(64), Names: "shop-db-1", State: "running", Status: "Up 3 minutes", Ports: "0.0.0.0:5432->5432/tcp, :::5432->5432/tcp", Labels: "com.docker.compose.project=shop,com.docker.compose.project.working_dir=/home/sam/code/shop", CreatedAt: "2026-12-09 09:57:00 +0000 UTC" }),
    JSON.stringify({ ID: "b".repeat(64), Names: "shop-worker-1", State: "exited", Status: "Exited (1) 2 minutes ago", Ports: "", Labels: "com.docker.compose.project=shop,com.docker.compose.project.working_dir=/home/sam/code/shop", CreatedAt: "2026-12-09 09:57:00 +0000 UTC" }),
    JSON.stringify({ ID: "c".repeat(64), Names: "shop-migrate-1", State: "exited", Status: "Exited (0) 2 minutes ago", Ports: "", Labels: "com.docker.compose.project.working_dir=/home/sam/code/shop" }),
    JSON.stringify({ ID: "d".repeat(64), Names: "cache", State: "running", Status: "Up 1 hour", Ports: "127.0.0.1:6379->6379/tcp, 8001/tcp", Labels: "" }),
    JSON.stringify({ ID: "e".repeat(64), Names: "someone-elses", State: "running", Status: "Up", Ports: "0.0.0.0:9000->9000/tcp", Labels: "com.docker.compose.project.working_dir=/srv/other" }),
    "not json", '{"ID":"zz","Names":"bad id"}', '{"ID":"' + "f".repeat(64) + '","Names":"$(rm -rf ~)"}', "",
  ].join("\n");
  it("docker ps is read row by row: names, published ports, exit codes, the compose folder", () => {
    const rows = parseDockerPs(ps);
    expect(rows.map((r) => r.name)).toEqual(["shop-db-1", "shop-worker-1", "shop-migrate-1", "cache", "someone-elses"]);
    expect(rows[0]).toMatchObject({ state: "running", ports: [5432], workdir: "/home/sam/code/shop", project: "shop", exitCode: null });
    expect(rows[0]!.createdAt).toBe(Date.parse("2026-12-09T09:57:00Z"));
    expect(rows[1]).toMatchObject({ state: "exited", exitCode: 1, ports: [] });
    expect(rows[3]).toMatchObject({ ports: [6379], workdir: null });
  });
  it("only what wat's tabs started: a compose project by its folder, a run by the id it printed", () => {
    const rows = parseDockerPs(ps);
    const out = `Unable to find image\n${"d".repeat(64)}\n`;
    expect(runId(out)).toBe("d".repeat(64));
    expect(runId("nothing here")).toBeNull();
    const s = containerServices(rows, [
      { tab: "a", entry: "t_a_4", command: "docker compose up -d", cwd: "/home/sam/code/shop", at: T0, how: "compose", id: null },
      { tab: "b", entry: "t_b_2", command: "docker run -d -p 6379:6379 redis", cwd: "/home/sam", at: T0, how: "run", id: runId(out) },
    ]);
    expect(s.map((x) => [x.container, x.status, x.port, x.exitCode, x.tab])).toEqual([["shop-db-1", "up", 5432, null, "a"], ["shop-worker-1", "crashed", null, 1, "a"], ["cache", "up", 6379, null, "b"]]);
    expect(s[0]).toMatchObject({ id: "c_aaaaaaaaaaaa", kind: "containers", pid: null, name: "shop-db-1" });
    expect(containerServices(rows, [])).toEqual([]);
    // they ride along in nextServices while their tab is open
    const kept = nextServices(s, [tab(null)], probe(), T0);
    expect(kept.map((x) => x.container)).toEqual(["shop-db-1", "shop-worker-1"]);
  });
});

describe("ownListeners", () => {
  it("leaves out a socket the command inherited from its shell or from the app", () => {
    const all = [{ pid: 1, port: 36283 }, { pid: 10, port: 36283 }, { pid: 11, port: 36283 }, { pid: 11, port: 3000 }, { pid: 99, port: 8080 }];
    expect(ownListeners(all, new Set([11, 12]), new Set([1, 10]))).toEqual([{ pid: 11, port: 3000 }]);
  });
});

describe("ownOf: what is wat's own, and what merely runs in its terminal", () => {
  const tree = new Map<number, number[]>([[1, [10, 11]], [10, [20]], [20, [21]], [11, [30]]]);
  it("everything the app started is its own", () => {
    expect([...ownOf(tree, 1)].sort((a, b) => a - b)).toEqual([1, 10, 11, 20, 21, 30]);
  });
  it("a terminal tab's shell stays wat's; what the person runs under it is theirs", () => {
    expect([...ownOf(tree, 1, [10])].sort((a, b) => a - b)).toEqual([1, 10, 11, 30]);
    expect([...ownOf(tree, 1, [99])].sort((a, b) => a - b)).toEqual([1, 10, 11, 20, 21, 30]);
  });
});

describe("the peek: a service's last lines, and what Restart says", () => {
  it("the last 8 lines of what it printed, without the blank ones at either end", () => {
    const out = ["> api@1.4.0 dev", "> nodemon src/server.js", "", ...Array.from({ length: 10 }, (_, i) => `line ${i + 1}`), "", "  "].join("\n");
    expect(peekLines(out)).toEqual(["line 3", "line 4", "line 5", "line 6", "line 7", "line 8", "line 9", "line 10"]);
    expect(peekLines("a\n\n\nb", 3)).toEqual(["b"]);
    expect(peekLines("a\n\nb", 3)).toEqual(["a", "", "b"]);
    expect(peekLines("")).toEqual([]);
  });
  it("tabs become spaces and a long line is cut", () => {
    expect(peekLines("\tat x")).toEqual(["  at x"]);
    expect(peekLines("x".repeat(500))[0]).toHaveLength(300);
  });
  it("Restart names the command, cut short when it is long", () => {
    expect(restartLabel("pnpm dev")).toBe("Restart pnpm dev");
    expect(restartLabel("  docker   compose up ")).toBe("Restart docker compose up");
    expect(restartLabel("pnpm --filter @acme/web run dev -- --port 4000")).toBe("Restart pnpm --filter @acme/web r…");
  });
});
