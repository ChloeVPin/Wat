/**
 * The demo machine. An in-memory world that satisfies the exact same tool contract as the
 * real one, so the screens (and the model) cannot tell the difference. Mutations change
 * this state: killing the process really frees the port here.
 */
import { FREE_PORT, guard, isMutation, packageName, type Branch, type Commit, type JunkItem, type PortInfo, type ToolImpls } from "@wat/tools/specs";
import { lastWorkday, localDate, type WatContext } from "@wat/library";

const HOME = "/Users/sam";
const CODE = `${HOME}/code`;
const GB = 1e9, MB = 1e6;
const now = () => Date.now();
const ago = (ms: number) => new Date(now() - ms).toISOString();
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/*
 * Test switches (any page):
 *   &slow=<ms>              every read on the demo machine takes that much longer, to watch a
 *                           screen wait for its data (it must never say "nothing" before it's in)
 *   &fail-read=tool[:n],…   the first n reads (default 1) of that tool fail, so Try again works
 *   &fail-first=tool[:n],…  the first n calls (default 1) of that tool fail, changes included,
 *                           without touching the machine: a chain stops part way, then can finish
 */
const SEARCH = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
const SLOW = Math.max(0, Number(SEARCH.get("slow")) || 0);
const read = (ms: number) => sleep(ms + SLOW);
const failFirst = (param: string) =>
  new Map(
    (SEARCH.get(param) ?? "")
      .split(",")
      .map((s) => s.trim().split(":"))
      .filter(([t]) => !!t)
      .map(([t, n]) => [t!, Math.max(1, Number(n) || 1)] as const),
  );

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** What the demo's npm registry has, and each package's latest version. */
const REGISTRY: Record<string, string> = {
  dotenv: "16.4.7", zod: "3.24.1", express: "4.21.2", lodash: "4.17.21", chalk: "5.4.1", "@types/node": "22.10.2", "@types/express": "5.0.0",
  axios: "1.7.9", "date-fns": "4.1.0", uuid: "11.0.3", pg: "8.13.1", ioredis: "5.4.2", "node-fetch": "3.3.2", commander: "12.1.0",
};

export type TermLine = { kind: "cmd" | "out" | "err" | "ok" | "dim"; text: string };
export type HistoryEntry = { id: string; cmd: string; cwd: string; exit: number; output: string; at: number };

function makeJunk(): JunkItem[] {
  const r = rng(7);
  const stale: [string, string, number][] = [
    ["old-landing", "node_modules", 290], ["old-landing", "next", 290], ["hackathon-2025", "node_modules", 410], ["hackathon-2025", "next", 410],
    ["client-acme", "node_modules", 204], ["client-acme", "dist", 204], ["rust-raytracer", "target", 330], ["blog-v2", "node_modules", 150],
    ["blog-v2", "next", 150], ["ml-notebooks", "venv", 260], ["shop-prototype", "node_modules", 122], ["shop-prototype", "next", 122],
    ["cli-experiments", "node_modules", 98], ["cli-experiments", "dist", 98], ["tauri-notes", "node_modules", 175], ["tauri-notes", "target", 175],
    ["scraper", "venv", 301], ["scraper", "node_modules", 301], ["portfolio-2024", "node_modules", 512], ["portfolio-2024", "dist", 512],
    ["invoice-bot", "node_modules", 133], ["invoice-bot", "build", 133], ["graphql-playground", "node_modules", 221], ["dotfiles-site", "node_modules", 365],
    ["dotfiles-site", "dist", 365], ["game-jam", "node_modules", 188], ["game-jam", "build", 188], ["wasm-audio", "target", 240],
    ["wasm-audio", "node_modules", 240], ["newsletter", "node_modules", 111], ["newsletter", "next", 111], ["old-api", "node_modules", 444],
    ["old-api", "dist", 444], ["rn-weather", "node_modules", 280], ["rn-weather", "build", 280], ["design-tokens", "node_modules", 160],
    ["design-tokens", "dist", 160], ["expo-todo", "node_modules", 199], ["docs-archive", "node_modules", 320], ["docs-archive", "next", 320],
    ["sveltekit-try", "node_modules", 145], ["remix-try", "node_modules", 143], ["remix-try", "build", 143], ["astro-try", "node_modules", 141],
    ["astro-try", "dist", 141], ["llm-evals", "venv", 95], ["llm-evals", "node_modules", 95], ["chrome-ext", "node_modules", 230],
    ["chrome-ext", "dist", 230], ["k8s-lab", "node_modules", 270], ["monorepo-old", "node_modules", 390], ["monorepo-old", "dist", 390],
    ["monorepo-old", "next", 390], ["payments-spike", "node_modules", 118], ["payments-spike", "dist", 118], ["zig-toy", "target", 207],
    ["storybook-old", "node_modules", 255], ["storybook-old", "build", 255], ["electron-clip", "node_modules", 310], ["electron-clip", "dist", 310],
    ["three-demo", "node_modules", 168], ["three-demo", "dist", 168], ["DerivedData", "derived-data", 97],
  ];
  const weight: Record<string, number> = { node_modules: 1, next: 0.55, dist: 0.12, build: 0.2, target: 2.6, venv: 1.3, "derived-data": 9 };
  const raw = stale.map(([, kind]) => weight[kind] * (0.45 + r() * 1.1));
  const scale = (41.2 * GB) / raw.reduce((a, b) => a + b, 0);
  const dirName: Record<string, string> = { node_modules: "node_modules", next: ".next", dist: "dist", build: "build", target: "target", venv: ".venv" };
  const items: JunkItem[] = stale.map(([project, kind, days], i) => ({
    path: kind === "derived-data" ? `${HOME}/Library/Developer/Xcode/DerivedData` : `${CODE}/${project}/${dirName[kind]}`,
    kind: kind as JunkItem["kind"],
    project,
    bytes: Math.round(raw[i] * scale),
    modifiedAt: ago(days * DAY),
    staleDays: days,
  }));
  const fresh: [string, string, number, number][] = [
    ["new-app", "node_modules", 0, 0.61 * GB], ["new-app", "next", 0, 0.34 * GB], ["api", "node_modules", 1, 0.42 * GB],
    ["docs", "node_modules", 6, 0.38 * GB], ["wat", "node_modules", 0, 0.52 * GB], ["pnpm store", "pnpm-store", 2, 6.4 * GB], ["Homebrew cache", "brew-cache", 21, 2.9 * GB],
  ];
  for (const [project, kind, days, bytes] of fresh)
    items.push({
      path: kind === "pnpm-store" ? `${HOME}/Library/pnpm/store` : kind === "brew-cache" ? `${HOME}/Library/Caches/Homebrew` : `${CODE}/${project}/${dirName[kind]}`,
      kind: kind as JunkItem["kind"], project, bytes: Math.round(bytes), modifiedAt: ago(days * DAY), staleDays: days,
    });
  return items;
}

const sha = (r: () => number) => Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(r() * 16)]).join("");

export function createSim(onTerminal: (lines: TermLine[]) => void = () => {}) {
  const r = rng(42);
  const mk = (subject: string, at: number, pushed: boolean, files: [string, "A" | "M" | "D"][]): Commit => {
    const s = sha(r);
    const fs = files.map(([path, status]) => ({ path, status, secret: /(^|\/)\.env(\.|$)|\.pem$|id_rsa/.test(path) && !/example|sample/.test(path) }));
    return { sha: s, short: s.slice(0, 7), subject, author: "Sam", at: ago(at), pushed, files: fs, hasSecrets: fs.some((f) => f.secret) };
  };

  const state = {
    ports: [
      { port: 3000, free: false, pid: 48211, command: "node /Users/sam/code/old-landing/node_modules/.bin/next dev", cwd: `${CODE}/old-landing`, project: "old-landing", startedAt: ago(3 * DAY + 4 * HOUR), uptimeSec: (3 * DAY + 4 * HOUR) / 1000, rssBytes: 184 * MB, user: "sam", isDocker: false },
      { port: 5173, free: false, pid: 61904, command: "node /Users/sam/code/docs/node_modules/.bin/vite", cwd: `${CODE}/docs`, project: "docs", startedAt: ago(5 * HOUR), uptimeSec: (5 * HOUR) / 1000, rssBytes: 96 * MB, user: "sam", isDocker: false },
      { port: 8787, free: false, pid: 60233, command: "node /Users/sam/code/api/node_modules/.bin/tsx watch src/server.ts", cwd: `${CODE}/api`, project: "api", startedAt: ago(26 * HOUR), uptimeSec: (26 * HOUR) / 1000, rssBytes: 142 * MB, user: "sam", isDocker: false },
      { port: 5432, free: false, pid: 1877, command: "com.docker.backend postgres:16", cwd: `${CODE}/api`, project: "api", startedAt: ago(6 * DAY), uptimeSec: (6 * DAY) / 1000, rssBytes: 61 * MB, user: "sam", isDocker: true },
    ] as PortInfo[],
    repos: {
      [`${CODE}/api`]: {
        name: "api", branch: "main", upstream: "origin/main",
        commits: [
          mk("ship it", 2 * MIN, false, [["src/routes/checkout.ts", "A"], ["src/server.ts", "M"], [".env", "A"]]),
          mk("Add rate limiter to public routes", 20 * HOUR, true, [["src/middleware/rate-limit.ts", "A"], ["src/server.ts", "M"]]),
          mk("Fix flaky webhook signature test", 22 * HOUR, true, [["test/webhook.test.ts", "M"]]),
          mk("Bump drizzle to 0.44", 26 * HOUR, true, [["package.json", "M"], ["pnpm-lock.yaml", "M"]]),
          mk("Return 404 for unknown orgs", 2 * DAY, true, [["src/routes/org.ts", "M"]]),
          mk("Scaffold orders table", 3 * DAY, true, [["src/db/schema.ts", "M"], ["drizzle/0007_orders.sql", "A"]]),
        ],
        staged: [] as string[], unstaged: [] as string[], ignore: ["node_modules", "dist"] as string[], backups: [] as { ref: string; commit: Commit }[],
        /** commits on origin this clone doesn't have yet (someone pushed first) */
        incoming: [] as Commit[],
      },
    },
    /** package.json of each project: what it depends on, and the manager its lockfile says */
    projects: {
      [`${CODE}/api`]: { name: "api", manager: "pnpm", deps: { "drizzle-orm": "^0.44.0", hono: "^4.6.14", zod: "^3.24.1" } as Record<string, string>, devDeps: { tsx: "^4.19.2", vitest: "^2.1.8" } as Record<string, string> },
      [`${CODE}/new-app`]: { name: "new-app", manager: "npm", deps: { next: "16.1.0", react: "19.2.0", "react-dom": "19.2.0" } as Record<string, string>, devDeps: { typescript: "^5.7.2" } as Record<string, string> },
    } as Record<string, { name: string; manager: "npm" | "pnpm" | "yarn" | "bun"; deps: Record<string, string>; devDeps: Record<string, string> }>,
    /** file modes of the scripts in the demo's code folders */
    modes: { [`${CODE}/api/scripts/deploy.sh`]: 0o644, [`${CODE}/api/scripts/seed.js`]: 0o644 } as Record<string, number>,
    /** whether the Docker daemon is up */
    docker: true,
    branches: [
      // (remoteMerged: origin's copy is merged into origin's main too; new-app's fix/nav-overflow got a fix pushed after it merged)
      { repo: `${CODE}/api`, repoName: "api", name: "main", merged: true, current: true, isDefault: true, hasRemote: true, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(2 * MIN), staleDays: 0 },
      { repo: `${CODE}/api`, repoName: "api", name: "fix/webhook-retry", merged: true, current: false, isDefault: false, hasRemote: true, remoteMerged: true, originHost: "github.com", lastCommitAt: ago(9 * DAY), staleDays: 9 },
      { repo: `${CODE}/api`, repoName: "api", name: "feat/rate-limit", merged: true, current: false, isDefault: false, hasRemote: true, remoteMerged: true, originHost: "github.com", lastCommitAt: ago(2 * DAY), staleDays: 2 },
      { repo: `${CODE}/api`, repoName: "api", name: "chore/drizzle-bump", merged: true, current: false, isDefault: false, hasRemote: false, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(4 * DAY), staleDays: 4 },
      { repo: `${CODE}/api`, repoName: "api", name: "spike/edge-runtime", merged: false, current: false, isDefault: false, hasRemote: false, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(34 * DAY), staleDays: 34 },
      { repo: `${CODE}/new-app`, repoName: "new-app", name: "main", merged: true, current: false, isDefault: true, hasRemote: true, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(1 * DAY), staleDays: 1 },
      { repo: `${CODE}/new-app`, repoName: "new-app", name: "feat/pricing-page", merged: false, current: true, isDefault: false, hasRemote: true, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(3 * HOUR), staleDays: 0 },
      { repo: `${CODE}/new-app`, repoName: "new-app", name: "fix/nav-overflow", merged: true, current: false, isDefault: false, hasRemote: true, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(12 * DAY), staleDays: 12 },
      { repo: `${CODE}/new-app`, repoName: "new-app", name: "feat/onboarding", merged: true, current: false, isDefault: false, hasRemote: false, remoteMerged: false, originHost: "github.com", lastCommitAt: ago(20 * DAY), staleDays: 20 },
      { repo: `${CODE}/docs`, repoName: "docs", name: "main", merged: true, current: true, isDefault: true, hasRemote: true, remoteMerged: false, originHost: "gitlab.com", lastCommitAt: ago(1 * DAY), staleDays: 1 },
      { repo: `${CODE}/docs`, repoName: "docs", name: "rewrite-quickstart", merged: true, current: false, isDefault: false, hasRemote: true, remoteMerged: true, originHost: "gitlab.com", lastCommitAt: ago(15 * DAY), staleDays: 15 },
    ] as Branch[],
    /** branches deleted here that origin still has */
    onOrigin: [] as Branch[],
    junk: makeJunk(),
    history: [] as HistoryEntry[],
    clipboard: "",
    trashed: 0,
  };

  const repoOf = (path: string) => {
    const repo = state.repos[path as keyof typeof state.repos];
    if (!repo) throw new Error(`${path} is not a repository on the demo machine`);
    return repo;
  };
  const portInfo = (port: number): PortInfo => {
    const p = state.ports.find((x) => x.port === port);
    return p ? { ...p, uptimeSec: Math.round((now() - Date.parse(p.startedAt)) / 1000) } : FREE_PORT(port);
  };

  const yesterdayWork = () => {
    const wd = new Date(lastWorkday() + "T09:00:00");
    const at = (h: number, m: number) => new Date(wd.getTime() + h * HOUR + m * MIN).toISOString();
    const c = (subject: string, h: number, m: number, f: number, i: number, d: number) => {
      const s = sha(rng(subject.length * 31 + h));
      return { sha: s, short: s.slice(0, 7), subject, at: at(h, m), filesChanged: f, insertions: i, deletions: d };
    };
    return [
      { repo: `${CODE}/api`, repoName: "api", commits: [c("Add rate limiter to public routes", 7, 12, 2, 96, 4), c("Fix flaky webhook signature test", 5, 40, 1, 14, 9), c("Bump drizzle to 0.44", 1, 5, 2, 31, 31), c("Return 404 for unknown orgs", 0, 30, 1, 8, 2)] },
      { repo: `${CODE}/new-app`, repoName: "new-app", commits: [c("Pricing page: plan cards and toggle", 6, 2, 5, 212, 18), c("Fix nav overflow on small screens", 3, 48, 2, 11, 6), c("Wire checkout button to api", 2, 20, 3, 54, 3)] },
      { repo: `${CODE}/docs`, repoName: "docs", commits: [c("Rewrite quickstart around wat init", 4, 15, 4, 120, 88), c("Add troubleshooting for port conflicts", 3, 5, 1, 42, 0)] },
    ];
  };

  const impls: ToolImpls = {
    async last_context() {
      await read(80);
      const h = state.history[state.history.length - 1];
      if (!h) return { historyId: "", cmd: "", exit: 0, cwd: CODE, output: "", at: new Date().toISOString(), captured: false };
      return { historyId: h.id, cmd: h.cmd, exit: h.exit, cwd: h.cwd, output: h.output, at: new Date(h.at).toISOString(), captured: !!h.output };
    },
    async port_owner({ port }) {
      await read(110);
      return portInfo(port);
    },
    async ports_list() {
      await read(300);
      return { ports: state.ports.map((p) => portInfo(p.port)), hidden: 0 };
    },
    async process_top({ sort, limit }) {
      await read(200);
      const list = state.ports.map((p, i) => ({ pid: p.pid, name: p.command.split(" ")[0], command: p.command, cpu: [38.2, 3.1, 1.4, 0.3][i] ?? 0.1, memBytes: p.rssBytes, project: p.project }));
      list.sort((a, b) => (sort === "mem" ? b.memBytes - a.memBytes : b.cpu - a.cpu));
      return { processes: list.slice(0, limit) };
    },
    async git_log({ repo, n }) {
      await read(240);
      const g = repoOf(repo);
      return { repo, repoName: g.name, branch: g.branch, upstream: g.upstream, commits: g.commits.slice(0, n) };
    },
    async git_status({ repo }) {
      await read(150);
      const g = repoOf(repo);
      return { repo, branch: g.branch, upstream: g.upstream, ahead: g.commits.filter((c) => !c.pushed).length, behind: g.incoming.length, staged: g.staged, unstaged: g.unstaged, untracked: [], clean: !g.staged.length && !g.unstaged.length };
    },
    async git_branches({ repos, mergedOnly }) {
      await read(320);
      return { branches: state.branches.filter((b) => (!repos?.length || repos.includes(b.repo)) && (!mergedOnly || b.merged)) };
    },
    async repos_scan() {
      await read(200);
      return { repos: ["api", "new-app", "docs"].map((name) => ({ path: `${CODE}/${name}`, name, branch: "main", dirty: name === "new-app", lastCommitAt: ago(DAY) })) };
    },
    async disk_junk() {
      await read(650);
      return { totalBytes: state.junk.reduce((s, i) => s + i.bytes, 0), items: state.junk, scannedAt: new Date().toISOString() };
    },
    async docker_summary() {
      await read(250);
      return { running: state.docker, images: [{ id: "a1b2c3", repo: "postgres", tag: "16", bytes: 432 * MB, createdAt: ago(40 * DAY), inUse: true }, { id: "d4e5f6", repo: "node", tag: "18-alpine", bytes: 181 * MB, createdAt: ago(300 * DAY), inUse: false }], volumes: [{ name: "api_pgdata", bytes: 1.2 * GB, inUse: true }], reclaimableBytes: 181 * MB };
    },
    async media_probe({ path }) {
      await read(220);
      const ok = /demo\.(mov|mp4)$/.test(path);
      return { path, exists: ok, durationSec: ok ? 24.4 : 0, width: ok ? 1920 : 0, height: ok ? 1080 : 0, fps: ok ? 30 : 0, bytes: ok ? 48.3 * MB : 0, codec: ok ? "h264" : "" };
    },
    async commits_since({ since }) {
      await read(380);
      const repos = yesterdayWork();
      const t = Date.parse(since);
      return { since: Number.isNaN(t) ? new Date(lastWorkday()).toISOString() : new Date(t).toISOString(), total: repos.reduce((s, r) => s + r.commits.length, 0), repos };
    },
    async toolchain({ cwd }) {
      await read(180);
      const old = cwd.endsWith("/dashboard");
      return { node: { required: old ? ">=22" : ">=20", installed: old ? "v18.19.0" : "v22.11.0", satisfies: !old }, packageManager: { name: "npm", version: "10.9.0", lockfile: "package-lock.json" }, versionManagers: ["nvm"], nvmrc: "" };
    },

    async process_kill({ pid, signal }) {
      await sleep(420);
      const p = state.ports.find((x) => x.pid === pid);
      if (!p) return { ok: false, pid, signal: signal ?? "SIGTERM", stillRunning: false, message: `No process with pid ${pid}.` };
      if (p.isDocker) throw new Error("That port belongs to Docker. Stop its container instead.");
      state.ports = state.ports.filter((x) => x.pid !== pid);
      return { ok: true, pid, signal: signal ?? "SIGTERM", stillRunning: false, message: `Stopped ${p.project} (pid ${pid}).` };
    },
    async command_rerun({ historyId, env }) {
      await sleep(250);
      const h = state.history.find((x) => x.id === historyId);
      if (!h) throw new Error("That command is no longer in the history.");
      const prefix = Object.entries(env ?? {}).map(([k, v]) => `${k}=${v} `).join("");
      const command = prefix + h.cmd;
      const port = Number(env?.PORT ?? 3000);
      const lines: TermLine[] = [{ kind: "cmd", text: command }];
      // Nothing on the demo machine changed what the command needs: it fails the same way again,
      // and the shell hook records that a moment later, as a real terminal's would.
      const failsAgain = (output: string) => {
        lines.push(...output.split("\n").map((text) => ({ kind: "err" as const, text })));
        const again = `h_${now()}_r${Math.floor(Math.random() * 99)}`;
        setTimeout(() => record(again, command, h.cwd, h.exit || 1, output), 500);
      };
      // What the fixes wat can make change: the package is in, the script can run, Docker is up.
      const fixedNow = (): TermLine[] | null => {
        const mod = /Cannot find module '([^']+)'/.exec(h.output)?.[1];
        if (mod) {
          const dir = Object.keys(state.projects).find((d) => h.cwd === d || h.cwd.startsWith(`${d}/`));
          const p = dir ? state.projects[dir] : undefined;
          return p && (mod in p.deps || mod in p.devDeps) ? [{ kind: "out", text: "Seeded 42 rows into orders." }] : null;
        }
        const script = /permission denied: (\S+)/.exec(h.output)?.[1];
        if (script) {
          const file = script.startsWith("/") ? script : `${h.cwd}/${script.replace(/^\.\//, "")}`;
          return (state.modes[file] ?? 0) & 0o100 ? [{ kind: "out", text: "Deploying api to staging…" }, { kind: "ok", text: "✓ Deployed in 4.2s" }] : null;
        }
        if (/Docker daemon/.test(h.output))
          return state.docker ? [{ kind: "out", text: "[+] Running 2/2" }, { kind: "ok", text: " ✔ Container api-postgres-1  Started" }, { kind: "ok", text: " ✔ Container api-redis-1     Started" }] : null;
        return null;
      };
      const fixed = h.exit ? fixedNow() : null;
      if (fixed) {
        lines.push(...fixed);
        const again = `h_${now()}_r${Math.floor(Math.random() * 99)}`;
        setTimeout(() => record(again, command, h.cwd, 0, fixed.map((l) => l.text).join("\n")), 500);
      } else if (/npm run dev|next dev/.test(h.cmd)) {
        if (state.ports.some((p) => p.port === port)) {
          failsAgain(`Error: listen EADDRINUSE: address already in use :::${port}`);
        } else {
          lines.push({ kind: "dim", text: "> new-app@0.1.0 dev" }, { kind: "dim", text: "> next dev" }, { kind: "out", text: "" });
          // Like the real thing: the command is sent, and the server takes a moment to come up.
          setTimeout(() => {
            state.ports.push({ port, free: false, pid: 70000 + Math.floor(Math.random() * 999), command: "node /Users/sam/code/new-app/node_modules/.bin/next dev", cwd: h.cwd, project: "new-app", startedAt: new Date().toISOString(), uptimeSec: 0, rssBytes: 121 * MB, user: "sam", isDocker: false });
            onTerminal([{ kind: "ok", text: `  ▲ Next.js 16.1.0` }, { kind: "out", text: `  - Local:  http://localhost:${port}` }, { kind: "ok", text: "  ✓ Ready in 1.2s" }]);
          }, 1300);
        }
      } else if (h.exit) failsAgain(h.output);
      else lines.push({ kind: "dim", text: "(rerun on the demo machine)" });
      onTerminal(lines);
      return { ok: true, method: "terminal" as const, command, message: "Sent to your terminal." };
    },
    async git_undo_commit({ repo, mode, message }) {
      await sleep(350);
      const g = repoOf(repo);
      const head = g.commits[0];
      if (!head) throw new Error("There is no commit to undo.");
      if (head.pushed) throw new Error("That commit is already pushed. Revert it instead.");
      if (mode === "amend-message") {
        g.commits[0] = { ...head, subject: message || head.subject };
        return { ok: true, mode, sha: head.sha, message: "Message updated." };
      }
      g.commits = g.commits.slice(1);
      g.backups.push({ ref: `refs/wat/backup/${Math.floor(now() / 1000)}`, commit: head });
      const paths = head.files.map((f) => f.path);
      if (mode === "soft") g.staged.push(...paths);
      else g.unstaged.push(...paths);
      return { ok: true, mode, sha: head.sha, message: mode === "soft" ? "Commit undone. Changes are staged." : "Commit undone. Changes are in your files." };
    },
    async git_discard_last({ repo }) {
      await sleep(350);
      const g = repoOf(repo);
      const head = g.commits[0];
      if (!head) throw new Error("There is no commit to discard.");
      const ref = `refs/wat/backup/${Math.floor(now() / 1000)}`;
      g.backups.push({ ref, commit: head });
      g.commits = g.commits.slice(1);
      return { ok: true, backupRef: ref, sha: head.sha, message: `Discarded. Backup at ${ref}.` };
    },
    async git_revert({ repo, sha: target }) {
      await sleep(350);
      const g = repoOf(repo);
      const c = g.commits.find((x) => x.sha === target || x.short === target);
      if (!c) throw new Error("That commit isn't on this branch.");
      const rv = mk(`Revert "${c.subject}"`, 0, false, c.files.map((f) => [f.path, f.status === "A" ? "D" : "M"]));
      g.commits.unshift(rv);
      return { ok: true, newSha: rv.sha, message: "Reverted with a new commit." };
    },
    async gitignore_add({ repo, pattern }) {
      await sleep(160);
      const g = repoOf(repo);
      const added = !g.ignore.includes(pattern);
      if (added) g.ignore.push(pattern);
      return { ok: true, added, message: added ? `${pattern} added to .gitignore.` : `${pattern} was already ignored.` };
    },
    async git_untrack({ repo, path }) {
      await sleep(160);
      const g = repoOf(repo);
      g.staged = g.staged.filter((p) => p !== path);
      return { ok: true, message: `${path} is no longer tracked. The file is still on disk.` };
    },
    async git_delete_branches({ repo, branches, remote }) {
      await sleep(400);
      const deleted: string[] = [], skipped: { name: string; reason: string }[] = [];
      for (const name of branches) {
        const b = state.branches.find((x) => x.repo === repo && x.name === name) ?? (remote ? state.onOrigin.find((x) => x.repo === repo && x.name === name) : undefined);
        if (remote) {
          // Only what origin itself has merged, never its default branch: as the real tool.
          if (!b || !b.hasRemote) skipped.push({ name, reason: "origin has no such branch" });
          else if (b.isDefault || name === "main" || name === "master") skipped.push({ name, reason: "it is the default branch" });
          else if (!b.remoteMerged) skipped.push({ name, reason: "origin's copy isn't merged into main" });
          else {
            deleted.push(name);
            b.hasRemote = false;
          }
          continue;
        }
        if (!b) skipped.push({ name, reason: "not found" });
        else if (b.current || b.isDefault) skipped.push({ name, reason: "checked out or default" });
        else if (!b.merged) skipped.push({ name, reason: "not fully merged" });
        else deleted.push(name);
      }
      if (!remote) {
        // Still on origin after a local delete: remembered for the second step.
        state.onOrigin.push(...state.branches.filter((b) => b.repo === repo && deleted.includes(b.name) && b.hasRemote));
        state.branches = state.branches.filter((b) => !(b.repo === repo && deleted.includes(b.name)));
      }
      if (!deleted.length && skipped.length) throw new Error(`git refused: ${skipped.map((s) => `${s.name} is ${s.reason}`).join(", ")}.`);
      return { ok: true, deleted, skipped, message: remote ? `Deleted ${deleted.length} on origin.` : `Deleted ${deleted.length}.` };
    },
    async trash_paths({ paths }) {
      await sleep(900);
      const set = new Set(paths);
      const hit = state.junk.filter((i) => set.has(i.path));
      const bytesFreed = hit.reduce((s, i) => s + i.bytes, 0);
      state.junk = state.junk.filter((i) => !set.has(i.path));
      state.trashed += bytesFreed;
      return { ok: true, bytesFreed, trashed: hit.map((i) => i.path), refused: paths.filter((p) => !hit.some((i) => i.path === p)).map((path) => ({ path, reason: "outside your code folders" })), message: "Moved to Trash." };
    },
    async docker_remove() {
      await sleep(500);
      return { ok: true, bytesFreed: 181 * MB, message: "Removed." };
    },
    async media_convert({ input, width, fps, start, end, format }) {
      await sleep(1800);
      const h = Math.round((width / 1920) * 1080);
      return { ok: true, output: input.replace(/\.[^.]+$/, "") + `-wat.${format}`, bytes: Math.round(width * h * fps * Math.max(0, end - start) * 0.104), message: "Saved." };
    },
    async package_add({ cwd, names, dev }) {
      await sleep(900);
      const out = { ok: false, manager: "", project: "", added: [] as string[], command: "", message: "" };
      // The nearest package.json up from cwd, inside the code folder.
      const dir = Object.keys(state.projects).find((d) => cwd === d || cwd.startsWith(`${d}/`));
      if (!dir) return { ...out, message: `${cwd.replace(HOME, "~")} isn't inside a Node project wat can see (no package.json).` };
      const p = state.projects[dir]!;
      const bare = names.map(packageName);
      const has = bare.filter((n) => n in p.deps || n in p.devDeps);
      const command = [p.manager, p.manager === "npm" ? "install" : "add", ...(dev ? [p.manager === "npm" ? "--save-dev" : p.manager === "pnpm" ? "-D" : "--dev"] : []), ...names].join(" ");
      if (has.length) return { ...out, manager: p.manager, project: p.name, command, message: `${has.join(", ")} ${has.length === 1 ? "is" : "are"} already in ${p.name}'s package.json. Run ${p.manager} install instead.` };
      const unknown = bare.filter((n) => !REGISTRY[n]);
      onTerminal([{ kind: "dim", text: `(wat ran ${command} in ~/code/${p.name})` }]);
      if (unknown.length) return { ...out, manager: p.manager, project: p.name, command, message: `${p.manager} couldn't add ${unknown.join(", ")}: ${unknown[0]} is not in the npm registry.` };
      for (const n of bare) (dev ? p.devDeps : p.deps)[n] = `^${REGISTRY[n]}`;
      return { ...out, ok: true, manager: p.manager, project: p.name, added: bare.map((n) => `${n}@${REGISTRY[n]}`), command, message: `Added ${bare.map((n) => `${n} ${REGISTRY[n]}`).join(", ")} to ${p.name} with ${p.manager}.` };
    },
    async docker_start() {
      if (state.docker) return { ok: true, running: true, message: "Docker was already running." };
      onTerminal([{ kind: "dim", text: "(wat ran open -a Docker)" }]);
      await sleep(2400);
      state.docker = true;
      return { ok: true, running: true, message: "Docker is running. Docker Desktop took 3 s to start." };
    },
    async chmod_exec({ path }) {
      await sleep(200);
      const mode = state.modes[path];
      const short = path.replace(HOME, "~");
      const octal = (m: number) => m.toString(8).padStart(3, "0");
      if (!path.startsWith(`${CODE}/`)) return { ok: false, path, mode: "", message: `${short} is outside your code folders, so wat won't change it.` };
      if (mode === undefined) return { ok: false, path, mode: "", message: `${short} doesn't exist.` };
      if (mode & 0o100) return { ok: true, path, mode: octal(mode), message: `${short} could already run (mode ${octal(mode)}).` };
      state.modes[path] = mode | 0o100;
      return { ok: true, path, mode: octal(mode | 0o100), message: `${short} can run now (mode ${octal(mode)} → ${octal(mode | 0o100)}).` };
    },
    async git_pull_rebase({ repo }) {
      await sleep(1100);
      const g = repoOf(repo);
      const no = (message: string) => ({ ok: false, backupRef: "", pulled: 0, replayed: 0, message });
      if (g.staged.length || g.unstaged.length) return no("You have uncommitted changes. Commit or stash them first: wat only rebases a clean tree.");
      const backupRef = `refs/wat/backup/${Math.floor(now() / 1000)}`;
      g.backups.push({ ref: backupRef, commit: g.commits[0]! });
      const mine = g.commits.filter((c) => !c.pushed);
      const pulled = g.incoming.length;
      if (!pulled) return { ok: true, backupRef, pulled: 0, replayed: mine.length, message: `${g.branch} was already up to date with ${g.upstream}.` };
      // Theirs land under yours; yours get new shas, as a rebase gives them.
      const replayed = mine.map((c) => {
        const s = sha(r);
        return { ...c, sha: s, short: s.slice(0, 7) };
      });
      g.commits = [...replayed, ...g.incoming.map((c) => ({ ...c, pushed: true })), ...g.commits.filter((c) => c.pushed)];
      g.incoming = [];
      return { ok: true, backupRef, pulled, replayed: mine.length, message: `Pulled ${pulled} new commit${pulled === 1 ? "" : "s"} from ${g.upstream}${mine.length ? ` and replayed your ${mine.length} on top` : ""}. The old state is kept at ${backupRef}.` };
    },
    async git_push({ repo, commits }) {
      await sleep(900);
      const g = repoOf(repo);
      const [remote, branch] = [g.upstream.split("/")[0] ?? "origin", g.upstream.split("/").slice(1).join("/") || g.branch];
      const no = (message: string) => ({ ok: false, remote, branch, pushed: 0, message });
      const mine = g.commits.filter((c) => !c.pushed);
      if (!mine.length) return no(`Nothing to push: ${g.branch} has no commits that ${g.upstream} doesn't.`);
      if (mine.length !== commits) return no(`There ${mine.length === 1 ? "is 1 commit" : `are ${mine.length} commits`} to push now, not ${commits}. Nothing was pushed.`);
      const secrets = [...new Set(mine.flatMap((c) => c.files.filter((f) => f.secret && f.status !== "D").map((f) => f.path)))];
      if (secrets.length) return no(`Your commits add ${secrets.slice(0, 3).join(", ")}, and wat won't push secrets. Take ${secrets.length === 1 ? "it" : "them"} out of the commits first (wat undo my last commit).`);
      if (g.incoming.length) return no(`${g.upstream} has commits you don't have, so the push was refused. Nothing was pushed: pull first.`);
      onTerminal([{ kind: "dim", text: `(wat ran git push ${remote} ${g.branch}: ${mine.length} commit${mine.length === 1 ? "" : "s"} to github.com:sam/api.git)` }]);
      for (const c of mine) c.pushed = true;
      return { ok: true, remote, branch, pushed: mine.length, message: `Pushed ${mine.length} commit${mine.length === 1 ? "" : "s"} to ${g.upstream}.` };
    },
    async clipboard_copy({ text }) {
      state.clipboard = text;
      try { await navigator.clipboard?.writeText(text); } catch { /* demo clipboard only */ }
      return { ok: true };
    },
    async open_url({ url }) {
      const u = new URL(url);
      if (!["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) && !u.hostname.endsWith(".localhost")) throw new Error("wat only opens localhost links.");
      onTerminal([{ kind: "dim", text: `(the demo machine would open ${url})` }]);
      return { ok: true, message: "Opened." };
    },
  };

  /**
   * Set the api repo up for one story: "env" (the last commit, unpushed, adds .env) or "push"
   * (two commits of yours unpushed, three new ones on origin). Scenarios call it, so each starts
   * from its own state whatever was clicked before.
   */
  function shapeApi(story: "env" | "push") {
    const g = state.repos[`${CODE}/api`]!;
    const pushed = g.commits.filter((c) => c.pushed && !/^(?:Add webhook retries|Retry webhooks with backoff)$/.test(c.subject));
    if (story === "env") {
      const ship = g.commits.find((c) => c.subject === "ship it") ?? mk("ship it", 2 * MIN, false, [["src/routes/checkout.ts", "A"], ["src/server.ts", "M"], [".env", "A"]]);
      g.commits = [ship, ...pushed.filter((c) => c !== ship)];
      g.incoming = [];
    } else {
      g.commits = [
        mk("Add webhook retries", 6 * MIN, false, [["src/webhooks/retry.ts", "A"], ["src/webhooks/index.ts", "M"]]),
        mk("Retry webhooks with backoff", 9 * MIN, false, [["src/webhooks/retry.ts", "M"]]),
        ...pushed.filter((c) => c.subject !== "ship it"),
      ];
      g.incoming = [
        mk("Rename orders.total to orders.amount", 25 * MIN, true, [["src/db/schema.ts", "M"]]),
        mk("Add /healthz", 40 * MIN, true, [["src/routes/health.ts", "A"]]),
        mk("Bump hono to 4.6.14", 55 * MIN, true, [["package.json", "M"], ["pnpm-lock.yaml", "M"]]),
      ];
    }
    g.staged = [];
    g.unstaged = [];
  }

  /** Run a "terminal command" on the demo machine and record it like the shell hook would. */
  function record(id: string, cmd: string, cwd: string, exit: number, output: string) {
    state.history.push({ id, cmd, cwd, exit, output, at: now() });
  }

  function context(question: string | null): WatContext {
    const h = state.history[state.history.length - 1];
    const cwd = h?.cwd ?? CODE;
    const repo = state.repos[cwd as keyof typeof state.repos];
    const name = cwd.split("/").pop() ?? "";
    const projects: Record<string, WatContext["project"]> = {
      "new-app": { name: "new-app", scripts: { dev: "next dev", build: "next build" }, enginesNode: ">=20", nodeVersion: "v22.11.0", packageManager: "npm", versionManagers: ["nvm"], portFromEnv: true },
      api: { name: "api", scripts: { dev: "tsx watch src/server.ts", test: "vitest" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm", versionManagers: ["nvm"], portFromEnv: true },
      dashboard: { name: "dashboard", scripts: { dev: "vite" }, enginesNode: ">=22", nodeVersion: "v18.19.0", packageManager: "npm", versionManagers: ["nvm"], portFromEnv: false },
    };
    return {
      question,
      last: { historyId: h?.id ?? null, cmd: h?.cmd ?? null, exit: h?.exit ?? null, cwd, output: h?.output || null, outputSource: h?.output ? "tmux" : "none", secondsAgo: h ? Math.round((now() - h.at) / 1000) : null },
      project: projects[name] ?? null,
      git: repo
        ? { repo: cwd, branch: repo.branch, upstream: repo.upstream, ahead: repo.commits.filter((c) => !c.pushed).length, behind: repo.incoming.length, lastCommit: repo.commits[0] ? { subject: repo.commits[0].subject, pushed: repo.commits[0].pushed, secretFiles: repo.commits[0].files.filter((f) => f.secret).map((f) => f.path) } : null }
        : null,
      mediaFiles: cwd.endsWith("/Desktop") ? ["demo.mov"] : [],
      os: "macOS 15.2 (demo machine)",
      home: HOME,
      today: localDate(new Date()),
      lastWorkday: lastWorkday(),
    };
  }

  // &fail-read: those reads fail their first n times (after their usual wait), then work.
  // &fail-first: the same for any tool, changes too (they fail before touching anything).
  const failing = [...[...failFirst("fail-read")].filter(([name]) => !isMutation(name)), ...failFirst("fail-first")];
  for (const [name, n] of failing) {
    const impl = impls[name as keyof ToolImpls] as ((a: unknown) => Promise<unknown>) | undefined;
    if (!impl) continue;
    let left = n;
    (impls as Record<string, unknown>)[name] = async (args: unknown) => {
      if (left <= 0) return impl(args);
      left--;
      await read(150);
      throw new Error(`${name} failed on the demo machine (simulated).`);
    };
  }

  return { state, tools: guard(impls), record, context, shapeApi, HOME, CODE };
}

export type Sim = ReturnType<typeof createSim>;
