/**
 * The demo machine. An in-memory world that satisfies the exact same tool contract as the
 * real one, so the screens (and the model) cannot tell the difference. Mutations change
 * this state: killing the process really frees the port here.
 */
import { FREE_PORT, guard, isMutation, packageName, type Branch, type Commit, type JunkItem, type PortInfo, type ToolImpls } from "@wat/tools/specs";
import { lastWorkday, localDate, type WatContext } from "@wat/library";
import { emptyGuide, GuideError, metBy, parseGuide, recordMet, type Guide } from "@wat/tools/guide";
import type { PracticeHost, UndoBridge, UndoDone, UndoPlan, UndoStep } from "@wat/library/host";
import { matchNote, noteById, segmentsOf } from "@wat/tools/notes";
import { formatBytes, formatDuration } from "@wat/tools/format";
import { classify } from "@wat/tools/risk";
import { reachable, resolveRev } from "@wat/tools/gitgraph";
import { whatIfView, type RiskFacts } from "@wat/tools/risk-view";
import { crewStart, demoAgents } from "./agents-sim";
import { demoRuns, runsStart } from "./runs-sim";
import { changedStart, demoChanged } from "./changed-sim";
import { firstErrorLine, passOffer, practicable, recordTyped, setPledge, typedIn } from "@wat/tools/practice";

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

/**
 * `chain`: the press a change is part of, read as it starts (the panel's currentChain): the changes
 * of one press are undone together, as in the app.
 */
/**
 * Where the demo keeps its field guide. The page's is localStorage (as the app's is a file in
 * ~/.wat); the gallery's is in memory, seeded per state. `load` returns the stored text.
 */
export type GuideStore = { load(): string | null; save(text: string): void; setAside(text: string): void };
export const GUIDE_KEY = "wat.field-guide.v1";
export const localGuide: GuideStore = {
  load: () => {
    try {
      return globalThis.localStorage?.getItem(GUIDE_KEY) ?? null;
    } catch {
      return null;
    }
  },
  save: (text) => {
    try {
      globalThis.localStorage?.setItem(GUIDE_KEY, text);
    } catch {
      /* storage full or off: the guide just won't keep */
    }
  },
  setAside: (text) => {
    try {
      globalThis.localStorage?.setItem(`${GUIDE_KEY}.bad-${Date.now()}`, text);
      globalThis.localStorage?.removeItem(GUIDE_KEY);
    } catch {
      /* nothing to do */
    }
  },
};
export function memoryGuide(seed?: Guide | string): GuideStore {
  let text: string | null = seed === undefined ? null : typeof seed === "string" ? seed : JSON.stringify(seed);
  return { load: () => text, save: (t) => void (text = t), setAside: () => void (text = null) };
}

export function createSim(onTerminal: (lines: TermLine[]) => void = () => {}, chain: () => string | undefined = () => undefined, guideStore: GuideStore = localGuide) {
  const r = rng(42);
  const mk = (subject: string, at: number, pushed: boolean, files: [string, "A" | "M" | "D"][], author = "Sam"): Commit => {
    const s = sha(r);
    const fs = files.map(([path, status]) => ({ path, status, secret: /(^|\/)\.env(\.|$)|\.pem$|id_rsa/.test(path) && !/example|sample/.test(path) }));
    return { sha: s, short: s.slice(0, 7), subject, author, at: ago(at), pushed, files: fs, hasSecrets: fs.some((f) => f.secret) };
  };

  // A new server's pid counts up from here, so the same steps draw the same screen.
  let nextPid = 70630;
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
    trashItems: [
      { name: "invoices-2024.zip", kind: "file" as const, bytes: 184 * MB, trashedAt: ago(2 * DAY), originalPath: `${HOME}/Downloads/invoices-2024.zip`, volume: `${HOME}/.Trash`, path: `${HOME}/.Trash/invoices-2024.zip` },
      { name: "node_modules 2026-12-06 14.32.10", kind: "folder" as const, bytes: 610 * MB, trashedAt: ago(4 * DAY), originalPath: `${CODE}/old-landing/node_modules`, volume: `${HOME}/.Trash`, path: `${HOME}/.Trash/node_modules 2026-12-06 14.32.10` },
      { name: "screenshots", kind: "folder" as const, bytes: 92 * MB, trashedAt: ago(8 * HOUR), originalPath: "", volume: `${HOME}/.Trash`, path: `${HOME}/.Trash/screenshots` },
    ],
    history: [] as HistoryEntry[],
    clipboard: "",
    trashed: 0,
    /** the coding agents at work, and the keys in their settings (wat show me my agents) */
    crew: crewStart(HOME, CODE),
    /** what each folder runs on its own (wat what runs here); the stranger's starter kit arrives with git clone */
    runs: runsStart(CODE),
    /** what Claude Code changed in api (wat what changed) */
    changed: changedStart(CODE),
  };

  /** What the demo machine's folders run on their own. */
  const runs = demoRuns({ world: state.runs, home: HOME, now });
  /** What the agent changed in api, worth a look. */
  const changed = demoChanged({ world: state.changed, code: CODE, now });

  /** The coding agents at work on the demo machine (wat show me my agents). */
  const agents = demoAgents({
    crew: state.crew, home: HOME, code: CODE, now, ports: () => state.ports,
    commitOn: (repo, subject) => state.repos[repo as keyof typeof state.repos]?.commits.find((c) => c.subject === subject)?.short ?? "",
  });

  /** Each commit's parent as last seen, so a backup keeps its history after its branch moves on. */
  const parentOf = new Map<string, string>();
  const everSeen = new Map<string, Commit>();
  /** Where the demo's history goes on below the oldest commit it has. */
  const OLDER = "0".repeat(40);
  /** Record the parents the repo's lists imply: newest first, origin's new commits on top of the newest pushed one. */
  const remember = (g: (typeof state.repos)[keyof typeof state.repos]) => {
    for (const c of [...g.commits, ...g.incoming]) everSeen.set(c.sha, c);
    g.commits.forEach((c, i) => parentOf.set(c.sha, g.commits[i + 1]?.sha ?? OLDER));
    const base = g.commits.find((c) => c.pushed)?.sha ?? OLDER;
    g.incoming.forEach((c, i) => parentOf.set(c.sha, g.incoming[i + 1]?.sha ?? base));
  };
  const repoOf = (path: string) => {
    const repo = state.repos[path as keyof typeof state.repos];
    if (!repo) throw new Error(`${path} is not a repository on the demo machine`);
    // (before anything changes it: every tool and terminal command comes through here first)
    remember(repo);
    return repo;
  };
  /** The demo repo drawn the way the real git_graph reads one. */
  const graphOf = (path: string, n: number) => {
    const g = repoOf(path);
    // (a commit only a backup keeps still has the parents it had)
    const known = new Map<string, Commit>([...everSeen, ...[...g.commits, ...g.incoming].map((c) => [c.sha, c] as const)]);
    const pushedTip = g.commits.find((c) => c.pushed);
    const remoteTip = g.incoming[0] ?? pushedTip;
    const backups = g.backups.slice(-2).reverse();
    // newest first, children before parents: walk down from every tip, newest tip first
    const tips = [g.commits[0], g.incoming[0], ...backups.map((b) => b.commit)].filter((c): c is Commit => !!c).sort((a, b) => b.at.localeCompare(a.at));
    const order: Commit[] = [];
    const placed = new Set<string>();
    // a commit goes in once every child that will be drawn is in (topo order), newest ready one first
    const reach = new Set<string>();
    for (const t of tips) for (let s: string | undefined = t.sha; s && known.has(s) && !reach.has(s); s = parentOf.get(s)) reach.add(s);
    const kids = new Map<string, number>();
    for (const s of reach) { const p = parentOf.get(s)!; if (reach.has(p)) kids.set(p, (kids.get(p) ?? 0) + 1); }
    // tips newest first; then, like git log --topo-order, a line's next commit comes straight after it
    const ready = [...reach].filter((s) => !kids.get(s)).map((s) => known.get(s)!).sort((a, b) => b.at.localeCompare(a.at));
    while (ready.length && order.length < n) {
      const c = ready.shift()!;
      if (placed.has(c.sha)) continue;
      placed.add(c.sha);
      order.push(c);
      const p = parentOf.get(c.sha)!;
      if (reach.has(p)) { const left = (kids.get(p) ?? 1) - 1; kids.set(p, left); if (!left) ready.unshift(known.get(p)!); }
    }
    const inWindow = new Set(order.map((c) => c.sha));
    const refs = [
      ...(g.commits[0] ? [{ name: g.branch, kind: "branch" as const, sha: g.commits[0].sha }] : []),
      ...(remoteTip ? [{ name: g.upstream, kind: "remote" as const, sha: remoteTip.sha }] : []),
      ...backups.map((b) => ({ name: "wat backup", kind: "backup" as const, sha: b.commit.sha, at: new Date(Number(b.ref.split("/").pop()!.split("-")[0]) * 1000).toISOString() })),
    ].filter((r) => inWindow.has(r.sha));
    const changed = [...g.staged, ...g.unstaged];
    return {
      repo: path, repoName: g.name, branch: g.branch, head: g.commits[0]?.sha ?? "", upstream: g.upstream,
      ahead: g.commits.filter((c) => !c.pushed).length, behind: g.incoming.length,
      commits: order.map((c) => ({ sha: c.sha, short: c.short, subject: c.subject, author: c.author, at: c.at, parents: [parentOf.get(c.sha)!], onRemote: c.pushed, mine: c.author === "Sam", files: c.files.length })),
      refs,
      more: order.some((c) => !inWindow.has(parentOf.get(c.sha)!)),
      work: { staged: g.staged.length, unstaged: g.unstaged.length, untracked: 0, changed: new Set(changed).size, files: [...new Set(changed)].slice(0, 6) },
      stashes: 0, operation: "", fetchedAt: ago(4 * MIN),
    };
  };
  const portInfo = (port: number): PortInfo => {
    const p = state.ports.find((x) => x.port === port);
    return p ? { ...p, uptimeSec: Math.round((now() - Date.parse(p.startedAt)) / 1000) } : FREE_PORT(port);
  };

  const yesterdayWork = () => {
    const wd = new Date(lastWorkday() + "T09:00:00");
    const at = (h: number, m: number) => new Date(wd.getTime() + h * HOUR + m * MIN).toISOString();
    const c = (subject: string, h: number, m: number, f: number, i: number, d: number, branch?: string) => {
      const s = sha(rng(subject.length * 31 + h));
      return { sha: s, short: s.slice(0, 7), subject, at: at(h, m), filesChanged: f, insertions: i, deletions: d, ...(branch ? { branch } : {}) };
    };
    return [
      { repo: `${CODE}/api`, repoName: "api", commits: [c("Add rate limiter to public routes", 7, 12, 2, 96, 4, "rate-limits"), c("Fix flaky webhook signature test", 5, 40, 1, 14, 9), c("Bump drizzle to 0.44", 1, 5, 2, 31, 31), c("Return 404 for unknown orgs", 0, 30, 1, 8, 2)] },
      { repo: `${CODE}/new-app`, repoName: "new-app", commits: [c("Pricing page: plan cards and toggle", 6, 2, 5, 212, 18), c("Fix nav overflow on small screens", 3, 48, 2, 11, 6), c("Wire checkout button to api", 2, 20, 3, 54, 3)] },
      { repo: `${CODE}/docs`, repoName: "docs", commits: [c("Rewrite quickstart around wat init", 4, 15, 4, 120, 88), c("Add troubleshooting for port conflicts", 3, 5, 1, 42, 0)] },
    ];
  };

  /** The field guide as stored; one that isn't a field guide is set aside (never deleted) and the read says so, as the app's does. */
  const loadGuide = (): Guide => {
    const text = guideStore.load();
    if (text == null) return emptyGuide();
    try {
      return parseGuide(text);
    } catch (e) {
      if (!(e instanceof GuideError) || e.kind === "newer") throw new Error(`Your field guide ${e instanceof Error ? e.message : "couldn't be read"}.`);
      guideStore.setAside(text);
      throw new Error(`~/.wat/field-guide.json: ${e.message}. Set aside as field-guide.bad.json; the next fix starts a new one.`);
    }
  };

  const impls: ToolImpls = {
    async field_guide() {
      await read(60);
      return loadGuide();
    },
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
    async process_info({ pid }) {
      await read(120);
      const p = state.ports.find((x) => x.pid === pid);
      if (!p) return { pid, running: false, name: "", command: "", cwd: "", project: "", startedAt: "", uptimeSec: 0, rssBytes: 0, user: "", ports: [], since: "", memory: "", state: "No process has this pid now." };
      const uptimeSec = Math.round((now() - Date.parse(p.startedAt)) / 1000);
      const since = formatDuration(uptimeSec);
      return { pid, running: true, name: p.command.split(" ")[0]!, command: p.command, cwd: p.cwd, project: p.project, startedAt: p.startedAt, uptimeSec, rssBytes: p.rssBytes, user: p.user, ports: [p.port], since, memory: formatBytes(p.rssBytes), state: `Running for ${since}` };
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
    async git_graph({ repo, n }) {
      await read(260);
      return graphOf(repo, n);
    },
    async what_if({ command, cwd }) {
      await read(240);
      const risks = classify(command);
      const at = (Object.keys(state.repos) as (keyof typeof state.repos)[]).find((p) => cwd === p || cwd.startsWith(`${p}/`)) ?? null;
      const g = at ? repoOf(at) : null;
      // what the guard would read on a real machine, read off the demo's repo instead
      const facts = risks.map((r): RiskFacts | null => {
        if (!g || !at) return null;
        const [remote = "origin", ...rest] = g.upstream.split("/");
        if (r.kind === "git-force-push") {
          const remoteTip = g.incoming[0] ?? g.commits.find((c) => c.pushed);
          return { kind: "git-force-push", repo: at, branch: g.branch, remote, remoteBranch: rest.join("/") || g.branch, tracking: true, lost: g.incoming.length, lostSubjects: g.incoming.map((c) => `${c.short} ${c.subject}`), ahead: g.commits.filter((c) => !c.pushed).length, fetchedAt: ago(4 * MIN), remoteTip: remoteTip?.short ?? null };
        }
        if (r.kind === "git-reset-hard") {
          const files = [...new Set([...g.staged, ...g.unstaged])];
          // the commits it would take the branch off: on HEAD's line, not on the target's (as git's own rev-list target..HEAD)
          const graph = graphOf(at, 40);
          const to = r.target && !/^HEAD$/i.test(r.target) ? resolveRev(graph, r.target) : null;
          const off = to ? graph.commits.filter((c) => reachable(graph, [graph.head]).has(c.sha) && !reachable(graph, [to]).has(c.sha)) : [];
          return { kind: "git-reset-hard", repo: at, branch: g.branch, files, count: files.length, untracked: 0, commits: off.length, commitSubjects: off.slice(0, 20).map((c) => `${c.short} ${c.subject}`) };
        }
        return null;
      });
      return whatIfView({ command, cwd, repo: at, risks, facts, home: HOME, now: now() });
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
    async trash_list({ sort, limit }) {
      await read(360);
      const items = [...state.trashItems].sort((a, b) => sort === "date" ? Date.parse(b.trashedAt) - Date.parse(a.trashedAt) : b.bytes - a.bytes);
      return { items: items.slice(0, limit), totalBytes: state.trashItems.reduce((s, i) => s + i.bytes, 0), count: state.trashItems.length, truncated: state.trashItems.length > limit, message: "" };
    },
    async folder_find({ name, under, withSize, limit }) {
      await read(420);
      const root = under || HOME;
      const folders = [
        `${HOME}/Documents/invoices`, `${HOME}/Documents/invoices/2025`, `${CODE}/invoice-bot`, `${CODE}/client-acme/invoices`,
        `${HOME}/Downloads/invoices-backup`, `${CODE}/api`, `${CODE}/new-app`, `${CODE}/docs`, `${HOME}/Pictures/ducks`,
      ];
      const sizeOf = (p: string) => p.includes("invoice") ? 248 * MB : p.includes("api") ? 1.8 * GB : p.includes("new-app") ? 1.3 * GB : 420 * MB;
      const matches = folders
        .filter((p) => (p === root || p.startsWith(root + "/")) && p.split("/").pop()!.toLowerCase().includes(name.toLowerCase()))
        .slice(0, limit)
        .map((p) => ({ path: p, name: p.split("/").pop()!, modifiedAt: ago(5 * DAY), bytes: withSize ? Math.round(sizeOf(p)) : 0, inCodeRoot: p.startsWith(CODE + "/") }));
      return { matches, searched: [`${root} (demo index)`], truncated: false };
    },
    async folder_size({ path: p, top }) {
      await read(520);
      const trees: Record<string, { bytes: number; files: number; children: { name: string; bytes: number; kind: "file" | "folder" | "other"; reclaimable?: boolean }[] }> = {
        [`${HOME}/Downloads`]: { bytes: 18.4 * GB, files: 812, children: [
          { name: "invoices-current.zip", bytes: 5.8 * GB, kind: "file" }, { name: "screen-recordings", bytes: 4.9 * GB, kind: "folder" },
          { name: "client-assets", bytes: 3.1 * GB, kind: "folder" }, { name: "installer-images", bytes: 2.2 * GB, kind: "folder" },
          { name: "demo.mov", bytes: 48.3 * MB, kind: "file" },
        ] },
        [`${HOME}/Documents/invoices`]: { bytes: 248 * MB, files: 143, children: [
          { name: "2025", bytes: 171 * MB, kind: "folder" }, { name: "2026", bytes: 68 * MB, kind: "folder" }, { name: "receipts.pdf", bytes: 9 * MB, kind: "file" },
        ] },
      };
      const found = trees[p] ?? (p.startsWith(`${CODE}/`) ? { bytes: 1.4 * GB, files: 4200, children: [
        { name: "node_modules", bytes: 820 * MB, kind: "folder" as const, reclaimable: true }, { name: ".next", bytes: 310 * MB, kind: "folder" as const, reclaimable: true }, { name: "src", bytes: 42 * MB, kind: "folder" as const },
      ] } : null);
      if (!found || !p.startsWith(HOME + "/")) throw new Error(`${p} is not a folder in the demo home.`);
      return { path: p, bytes: Math.round(found.bytes), files: found.files, children: found.children.map((c) => ({ ...c, bytes: Math.round(c.bytes) })).slice(0, top), partial: false, message: "" };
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
      const agent = agents.stop(pid);
      if (agent) return agent;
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
        // Several services side by side ([server], [worker]): each one starts once what stopped it
        // is fixed; the run as a whole works once they all do.
        if (/^\[[\w-]+\] /m.test(h.output)) {
          const dir = Object.keys(state.projects).find((d) => h.cwd === d || h.cwd.startsWith(`${d}/`));
          const p = dir ? state.projects[dir] : undefined;
          const services = new Map<string, string[]>();
          for (const line of h.output.split("\n")) {
            const m = /^\[([\w-]+)\] /.exec(line);
            if (m) services.set(m[1]!, [...(services.get(m[1]!) ?? []), line]);
          }
          const stillStuck = (lines: string[]) => {
            const text = lines.join("\n");
            const mod = /Cannot find module '([^']+)'/.exec(text)?.[1];
            if (mod && !(p && (mod in p.deps || mod in p.devDeps))) return true;
            const port = /EADDRINUSE: address already in use \S*?:(\d+)/.exec(text)?.[1];
            if (port && state.ports.some((x) => x.port === Number(port))) return true;
            if (/Docker daemon/.test(text) && !state.docker) return true;
            const script = /(\S+\.sh): Permission denied/.exec(text)?.[1]?.replace(/^\.\//, "");
            if (script && !((state.modes[`${h.cwd}/${script}`] ?? 0o755) & 0o100)) return true;
            return false;
          };
          const stuck = [...services.values()].filter(stillStuck);
          if (stuck.length) {
            failsAgain(stuck.flat().join("\n"));
            return [];
          }
          return [...services.keys()].map((name) => ({ kind: "ok" as const, text: `[${name}] ready` }));
        }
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
      if (fixed && !fixed.length) {
        /* still failing, said above */
      } else if (fixed) {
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
            state.ports.push({ port, free: false, pid: nextPid++, command: "node /Users/sam/code/new-app/node_modules/.bin/next dev", cwd: h.cwd, project: "new-app", startedAt: new Date().toISOString(), uptimeSec: 0, rssBytes: 121 * MB, user: "sam", isDocker: false });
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
      agents.ignored(repo, pattern);
      return { ok: true, added, message: added ? `${pattern} added to .gitignore.` : `${pattern} was already ignored.` };
    },
    async git_untrack({ repo, path }) {
      await sleep(160);
      const g = repoOf(repo);
      g.staged = g.staged.filter((p) => p !== path);
      agents.untracked(repo, path);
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
      for (const i of hit) {
        const name = i.path.split("/").pop()!;
        state.trashItems.unshift({ name, kind: "folder", bytes: i.bytes, trashedAt: new Date().toISOString(), originalPath: i.path, volume: `${HOME}/.Trash`, path: `${HOME}/.Trash/${name}` });
      }
      return { ok: true, bytesFreed, trashed: hit.map((i) => i.path), refused: paths.filter((p) => !hit.some((i) => i.path === p)).map((path) => ({ path, reason: "outside your code folders" })), message: "Moved to Trash." };
    },
    async reveal_path({ path: p }) {
      await sleep(180);
      if (!p.startsWith(HOME + "/")) return { ok: false, path: p, message: "That path is outside the demo home." };
      onTerminal([{ kind: "dim", text: `(the demo machine would reveal ${p.replace(HOME, "~")} in Finder)` }]);
      return { ok: true, path: p, message: "Shown in Finder." };
    },
    async trash_put_back({ path: p, originalPath }) {
      await sleep(350);
      const item = state.trashItems.find((i) => i.path === p);
      if (!item) return { ok: false, path: p, originalPath, message: "It is no longer in the demo Trash." };
      if (!item.originalPath || item.originalPath !== originalPath) return { ok: false, path: p, originalPath, message: "The demo Trash does not know where it came from." };
      state.trashItems = state.trashItems.filter((i) => i.path !== p);
      return { ok: true, path: p, originalPath, message: `Put ${item.name} back where it was.` };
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
    async agents_list() {
      await read(260);
      return agents.list();
    },
    async agent_keys() {
      await read(220);
      return agents.keys();
    },
    async work_save({ path, agent }) {
      await sleep(380);
      const out = agents.save(path, agent);
      if (out.ok) onTerminal([{ kind: "dim", text: `(wat copied ${out.files} files from ${agents.folderOf(path)} to ${out.branch}; the folder wasn't touched)` }]);
      return out;
    },
    async agent_key_remove({ file, id }) {
      await sleep(240);
      return agents.keyOut(file, id);
    },
    async folder_autoruns({ path }) {
      await read(240);
      return runs.read(path);
    },
    async autorun_off({ path, id }) {
      await sleep(220);
      return runs.off(path, id);
    },
    async what_changed({ path }) {
      await read(260);
      return changed.read(path);
    },
    async file_put_back(a) {
      await sleep(220);
      return changed.putBack(a);
    },
    async key_page_open({ site }) {
      const page = agents.page(site);
      if (!page) return { ok: false, url: "", message: `wat doesn't know where ${site} keys are replaced.` };
      onTerminal([{ kind: "dim", text: `(the demo machine would open ${page.url})` }]);
      return { ok: true, url: page.url, message: `Opened ${page.site}'s keys page.` };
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
        mk("Retry webhooks with backoff", 9 * MIN, false, [["src/webhooks/backoff.ts", "A"]]),
        ...pushed.filter((c) => c.subject !== "ship it"),
      ];
      g.incoming = [
        mk("Rename orders.total to orders.amount", 25 * MIN, true, [["src/db/schema.ts", "M"]], "Rae"),
        mk("Add /healthz", 40 * MIN, true, [["src/routes/health.ts", "A"]], "Rae"),
        mk("Bump hono to 4.6.14", 55 * MIN, true, [["package.json", "M"], ["pnpm-lock.yaml", "M"]], "Rae"),
      ];
    }
    // (old backups belong to another story)
    g.backups = [];
    g.staged = [];
    g.unstaged = [];
  }

  /** Run a "terminal command" on the demo machine and record it like the shell hook would. */
  function record(id: string, cmd: string, cwd: string, exit: number, output: string) {
    state.history.push({ id, cmd, cwd, exit, output, at: now() });
  }

  /** Lines selected in a tab, for the next bare ask only (0.1.7's Ask about what you selected). */
  let selected: { text: string; cmd: string | null; cwd: string } | null = null;
  const select = (s: typeof selected) => void (selected = s);
  function context(question: string | null): WatContext {
    const h = state.history[state.history.length - 1];
    const s = question ? null : selected;
    selected = null;
    const cwd = s?.cwd ?? h?.cwd ?? CODE;
    const repo = state.repos[cwd as keyof typeof state.repos];
    const name = cwd.split("/").pop() ?? "";
    const projects: Record<string, WatContext["project"]> = {
      "new-app": { name: "new-app", scripts: { dev: "next dev", build: "next build" }, enginesNode: ">=20", nodeVersion: "v22.11.0", packageManager: "npm", versionManagers: ["nvm"], portFromEnv: true },
      shop: { name: "shop", scripts: { dev: "next dev", build: "next build" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm", versionManagers: ["nvm"], portFromEnv: false },
      api: { name: "api", scripts: { dev: "tsx watch src/server.ts", test: "vitest" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm", versionManagers: ["nvm"], portFromEnv: true },
      dashboard: { name: "dashboard", scripts: { dev: "vite" }, enginesNode: ">=22", nodeVersion: "v18.19.0", packageManager: "npm", versionManagers: ["nvm"], portFromEnv: false },
    };
    return {
      question,
      last: s
        ? { historyId: null, cmd: s.cmd, exit: null, cwd, output: s.text, outputSource: "selection", secondsAgo: 0 }
        : { historyId: h?.id ?? null, cmd: h?.cmd ?? null, exit: h?.exit ?? null, cwd, output: h?.output || null, outputSource: h?.output ? "tmux" : "none", secondsAgo: h ? Math.round((now() - h.at) / 1000) : null },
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


  /* ---- Undo, as the app's (packages/tools/src/node/undo.ts) -----------------------------------
   * Each change wat makes here is kept with the parts of the machine it touched, as they were
   * before and after. Undo puts the newest back (with the others of the same press, newest first)
   * only if those parts are still exactly as wat left them; otherwise it says how to by hand. A
   * repo's parts are as fine as the app's rules: a commit undo minds the commits and what is staged
   * (HEAD and the index), a .gitignore line only the ignore list. The demo machine is a Mac, so the
   * Trash words are Finder's. */
  type Part = "junk" | "branches" | "projects" | "modes" | "keys" | "runs" | "changed" | `repo:${string}`;
  type RepoField = "commits" | "staged" | "unstaged" | "ignore" | "incoming";
  /** `repo`: the whole repo before and after (for the words); `stopped`: the process process_kill stopped, as it was (what started it, and where) */
  type Done = { id: string; tool: string; args: Record<string, unknown>; out: Record<string, unknown>; at: string; run?: string; parts: Part[]; before: string[]; after: string[]; repo?: [string, string]; stopped?: PortInfo; agent?: { name: string; cwd: string; command: string }; undone?: boolean };
  const changes: Done[] = [];
  let ids = 0;
  const partsOf = (tool: string, args: Record<string, unknown>): Part[] | null => {
    const repo = (...fields: RepoField[]): Part[] => fields.map((f) => `repo:${String(args.repo)}:${f}` as const);
    switch (tool) {
      case "trash_paths": return ["junk"];
      case "git_undo_commit": return args.mode === "amend-message" ? repo("commits") : repo("commits", args.mode === "soft" ? "staged" : "unstaged");
      case "git_discard_last": case "git_revert": return repo("commits");
      case "git_pull_rebase": return repo("commits", "incoming");
      case "gitignore_add": return repo("ignore");
      case "git_untrack": return repo("staged");
      case "git_delete_branches": return ["branches"];
      case "package_add": return ["projects"];
      case "chmod_exec": return ["modes"];
      case "agent_key_remove": return ["keys"];
      case "autorun_off": return ["runs"];
      case "file_put_back": return ["changed"];
      // changed, but nothing wat can put back: undo says how
      case "process_kill": case "git_push": case "docker_remove": case "media_convert": case "work_save": return [];
      // nothing to take back (a copy, a page, Docker started) or typed into the terminal
      default: return null;
    }
  };
  type Repo = (typeof state.repos)[keyof typeof state.repos];
  /** "repo:/Users/sam/code/api:staged" → that repo and field */
  const field = (p: Part) => {
    const at = p.lastIndexOf(":");
    return [state.repos[p.slice(5, at) as keyof typeof state.repos] as Repo, p.slice(at + 1) as RepoField] as const;
  };
  const take = (p: Part) => {
    if (p === "junk") return JSON.stringify({ junk: state.junk, trashed: state.trashed });
    if (p === "branches") return JSON.stringify({ b: state.branches, o: state.onOrigin });
    if (p === "projects") return JSON.stringify(state.projects);
    if (p === "modes") return JSON.stringify(state.modes);
    if (p === "keys") return agents.snapshot();
    if (p === "runs") return runs.snapshot();
    if (p === "changed") return changed.snapshot();
    const [g, f] = field(p);
    return JSON.stringify(g[f]);
  };
  const put = (p: Part, json: string) => {
    const v = JSON.parse(json);
    if (p === "junk") Object.assign(state, { junk: v.junk, trashed: v.trashed });
    else if (p === "branches") Object.assign(state, { branches: v.b, onOrigin: v.o });
    else if (p === "projects") state.projects = v;
    else if (p === "modes") state.modes = v;
    else if (p === "keys") agents.restore(json);
    else if (p === "runs") runs.restore(json);
    else if (p === "changed") changed.restore(json);
    else {
      const [g, f] = field(p);
      (g as Record<RepoField, unknown>)[f] = v;
    }
  };
  for (const name of Object.keys(impls)) {
    if (!isMutation(name)) continue;
    const impl = impls[name as keyof ToolImpls] as unknown as (a: Record<string, unknown>) => Promise<Record<string, unknown>>;
    (impls as Record<string, unknown>)[name] = async (args: Record<string, unknown>) => {
      const run = chain();
      const parts = partsOf(name, args ?? {});
      const before = parts?.map(take) ?? [];
      const stopped = name === "process_kill" ? state.ports.find((p) => p.pid === args?.pid) : undefined;
      const stoppedAgent = name === "process_kill" ? agents.find(Number(args?.pid)) : null;
      const agent = stoppedAgent ? { name: stoppedAgent.name, cwd: stoppedAgent.cwd, command: stoppedAgent.command } : undefined;
      const whole = () => JSON.stringify(state.repos[String(args?.repo) as keyof typeof state.repos] ?? null);
      const was = whole();
      const out = await impl(args);
      const after = parts?.map(take) ?? [];
      if (parts && out?.ok === true && (!parts.length || before.some((b, i) => b !== after[i])))
        changes.push({ id: `c${++ids}`, tool: name, args: args ?? {}, out, at: new Date().toISOString(), run, parts, before, after, repo: [was, whole()], stopped, agent });
      return out;
    };
  }

  const tilde = (p: string) => p.replace(HOME, "~");
  const base = (p: string) => p.split("/").pop() ?? p;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const octal = (m: number) => m.toString(8).padStart(3, "0");
  const repoAt = (json: string) => JSON.parse(json) as Repo;
  const shaOf = (name: string) => sha(rng([...name].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 9973)).slice(0, 7);
  const finderHow = (many: boolean) => `Open the Trash in Finder, select ${many ? "them" : "it"} and choose File → Put Back.`;

  function did(c: Done): string {
    const a = c.args;
    switch (c.tool) {
      case "trash_paths": return `Moved ${plural((c.out.trashed as string[]).length, "folder")} to the Trash`;
      case "git_undo_commit": return a.mode === "amend-message" ? "Rewrote the last commit's message" : "Undid the last commit";
      case "git_discard_last": return "Threw away the last commit";
      case "git_revert": return "Reverted a commit";
      case "gitignore_add": return `Added ${String(a.pattern)} to .gitignore`;
      case "git_untrack": return `Stopped tracking ${String(a.path)}`;
      case "git_delete_branches": return `Deleted ${plural((c.out.deleted as string[]).length, "branch", "branches")}${a.remote ? " on origin" : ""}`;
      case "git_pull_rebase": return "Pulled and replayed your commits";
      case "git_push": return "Pushed";
      case "package_add": return `Added ${list((a.names as string[]) ?? [])}`;
      case "chmod_exec": return `Made ${base(String(a.path))} runnable`;
      case "process_kill": return c.agent ? `Stopped ${c.agent.name} (pid ${String(a.pid)})` : c.stopped?.project ? `Stopped ${c.stopped.project} (pid ${String(a.pid)})` : `Stopped pid ${String(a.pid)}`;
      case "work_save": return "Saved an agent's work to a branch";
      case "agent_key_remove": return `Took a saved key out of ${base(String(a.file))}`;
      case "file_put_back": {
        const w = changed.what(String(a.path), String(a.file));
        return w === "added" ? `Moved ${base(String(a.file))} into wat's backups` : w === "deleted" ? `Made ${base(String(a.file))} again` : `Put ${base(String(a.file))} back as it was`;
      }
      case "autorun_off": {
        const w = runs.what(String(a.path), String(a.id));
        if (w?.kind === "file") return `Moved ${base(w.file)} aside`;
        return w?.took ? `Took ${w.took} out of ${base(w.file)}` : `Turned off something ${w ? `in ${base(w.file)}` : "a folder runs"}`;
      }
      case "docker_remove": return "Removed Docker images or volumes";
      case "media_convert": return "Converted a clip";
      default: return c.tool;
    }
  }

  type Look =
    | { ok: true; line: string; title: string; items: string[]; note?: string; button: string; done: { title: string; items: string[]; note?: string; message: string }; side?: () => void }
    | { ok: false; line: string; title: string; items: string[]; steps: UndoStep[] };
  const how = (c: Done, title: string, steps: UndoStep[], items: string[] = []): Look => ({ ok: false, line: did(c), title, items, steps });

  /** What putting `c` back would do, if its part of the machine is as wat left it (`now`: that part as it would be by then). */
  function lookAt(c: Done, now: (p: Part) => string): Look {
    const a = c.args;
    const moved = c.parts.some((p, i) => now(p) !== c.after[i]);
    switch (c.tool) {
      case "trash_paths": {
        const paths = (c.out.trashed as string[]).map(tilde);
        const many = paths.length !== 1;
        if (moved) return how(c, `How to get ${many ? "them" : "it"} back`, [{ text: finderHow(many) }], paths);
        const what = many ? `${paths.length} folders` : base(paths[0]!);
        return { ok: true, line: `Put ${plural(paths.length, "folder")} back from the Trash`, title: `Put ${what} back from the Trash?`, items: paths, note: many ? "Each goes back where it was." : "It goes back where it was.", button: many ? "Put them back" : "Put it back", done: { title: many ? `${paths.length} folders are back` : `${what} is back`, items: paths, note: many ? "Each where it was before." : "Where it was before.", message: `Put back ${plural(paths.length, "folder")}.` } };
      }
      case "git_undo_commit": case "git_discard_last": case "git_pull_rebase": case "git_revert": {
        const repo = String(a.repo);
        const was = repoAt(c.repo![0]), is = repoAt(c.repo![1]);
        const head = was.commits[0]!;
        const quoted = `"${head.subject}"`;
        const on = was.branch;
        const ref = is.backups[is.backups.length - 1]?.ref ?? "refs/wat/backup/…";
        const amend = c.tool === "git_undo_commit" && a.mode === "amend-message";
        if (moved) {
          const steps: UndoStep[] = [{ text: `${on} in ${base(repo)} has changed since, so wat left it. ${quoted} is kept at ${ref}.` }];
          if (amend) steps.push({ text: "To give the last commit its old message back:", cmd: `git commit --amend --only -C ${head.short}` });
          else if (c.tool === "git_pull_rebase") steps.push({ text: "To go back to before the pull, dropping anything committed since:", cmd: `git reset --keep ${ref}` });
          else if (c.tool === "git_revert") steps.push({ text: "To revert the revert:", cmd: `git revert --no-edit ${is.commits[0]!.short}` });
          else steps.push({ text: `To put ${quoted} back on top of what you have now:`, cmd: `git cherry-pick ${head.short}` });
          return how(c, "How to undo it by hand", steps, [`${head.short} ${head.subject}`]);
        }
        if (c.tool === "git_pull_rebase") {
          const pulled = was.incoming.length;
          return { ok: true, line: "Go back to before the pull", title: "Go back to before the pull?", items: [`${on} back to ${head.short} ${head.subject}`, ...(pulled ? [`the ${plural(pulled, "commit")} it pulled leave ${on} (they stay on ${was.upstream})`] : [])], note: "Your files go back with it.", button: "Go back", done: { title: "Back to before the pull", items: [`${on} is at ${head.short} again`], message: `Back to ${head.short}, as before the pull.` } };
        }
        if (c.tool === "git_revert") {
          const rv = is.commits[0]!;
          return { ok: true, line: `Take back "${rv.subject}"`, title: "Take back the revert?", items: [`${rv.short} ${rv.subject}`], note: "The revert commit is dropped. A backup of it is kept.", button: "Take it back", done: { title: "The revert is gone", items: [`${rv.short} ${rv.subject}`], note: `A backup is at refs/wat/backup/${Math.floor(Date.now() / 1000)}.`, message: "Undone." } };
        }
        if (c.tool === "git_discard_last") return { ok: true, line: `Bring back ${quoted}`, title: "Bring back the commit you threw away?", items: [`${head.short} ${head.subject}`], note: `Its changes come back into your files, on ${on}.`, button: "Bring it back", done: { title: `${quoted} is back`, items: [`${on} is at ${head.short} again`], note: "Its changes are in your files.", message: `Restored commit ${head.short}.` } };
        if (amend) return { ok: true, line: `Put back the message ${quoted}`, title: "Put the old message back?", items: [`was: ${head.subject}`, `now: ${is.commits[0]!.subject}`], note: "Only the message changes.", button: "Put it back", done: { title: "The old message is back", items: [head.subject], message: `Restored commit ${head.short}.` } };
        return { ok: true, line: `Bring back ${quoted}`, title: `Bring back ${quoted}?`, items: [`${head.short} ${head.subject}`], note: `It goes back on ${on}, as it was. Your files aren't touched.`, button: "Bring it back", done: { title: `${quoted} is back`, items: [`${on} is at ${head.short} again`], note: a.mode === "mixed" ? "Its changes are committed again." : undefined, message: `Restored commit ${head.short}.` } };
      }
      case "gitignore_add": {
        const pattern = String(a.pattern);
        const file = `${tilde(String(a.repo))}/.gitignore`;
        if (moved) return how(c, "How to undo it by hand", [{ text: `You've changed .gitignore since, so wat left it. To undo it by hand, delete the line ${pattern} from ${file}.` }]);
        return { ok: true, line: `Take ${pattern} out of .gitignore`, title: `Take ${pattern} back out of .gitignore?`, items: [file], note: "Only the line wat added goes.", button: "Take it out", done: { title: `${pattern} is out of .gitignore`, items: [file], message: `Removed ${pattern} from .gitignore.` } };
      }
      case "git_untrack": {
        const file = String(a.path), name = base(String(a.repo));
        if (moved) return how(c, "How to undo it by hand", [{ text: `What's staged in ${name} has changed since, so wat left it. To track ${file} again:`, cmd: `git add ${file}` }]);
        return { ok: true, line: `Track ${file} again`, title: `Track ${file} again?`, items: [`${file} in ${name}`], note: "git goes back to tracking it as it was. The file itself isn't touched.", button: "Track it again", done: { title: `git tracks ${file} again`, items: [`${file} in ${name}`], message: `git tracks ${file} again.` } };
      }
      case "git_delete_branches": {
        const names = c.out.deleted as string[];
        const repo = String(a.repo);
        if (a.remote) return how(c, "How to undo it by hand", [{ text: `Putting ${names.length === 1 ? "a branch" : "branches"} back on origin is a push, so wat leaves it to you. In ${base(repo)}, run:`, cmd: names.map((n) => `git push origin ${shaOf(n)}:refs/heads/${n}`).join(" && ") }], names);
        if (moved) return how(c, "How to undo it by hand", [{ text: `The branches in ${base(repo)} have changed since, so wat left them. To bring one back:`, cmd: `git branch ${names[0]} ${shaOf(names[0]!)}` }], names);
        const many = names.length !== 1;
        return { ok: true, line: `Bring back ${plural(names.length, "branch", "branches")}`, title: many ? `Bring back ${names.length} branches?` : `Bring back ${names[0]}?`, items: names.map((n) => `${n} at ${shaOf(n)}`), note: `In ${base(repo)}, each where it was.`, button: many ? "Bring them back" : "Bring it back", done: { title: many ? `${names.length} branches are back` : `${names[0]} is back`, items: names, message: `Restored ${list(names)}.` } };
      }
      case "package_add": {
        const names = ((c.out.added as string[]) ?? []).map((n) => n.replace(/@[^@]*$/, ""));
        const project = String(c.out.project), manager = String(c.out.manager);
        const command = `${manager} ${manager === "npm" ? "uninstall" : "remove"} ${names.join(" ")}`;
        if (moved) return how(c, "How to undo it by hand", [{ text: `${project}'s package.json has changed since, so wat left it. To take ${list(names)} out:`, cmd: `cd ~/code/${project} && ${command}` }]);
        return { ok: true, line: `Remove ${list(names)}`, title: `Remove ${list(names)} from ${project}?`, items: names, note: `wat runs ${command} in ~/code/${project}.`, button: "Remove", done: { title: `${list(names)} ${names.length === 1 ? "is" : "are"} out of ${project}`, items: names, message: `Removed ${list(names)} from ${project} with ${manager}.` }, side: () => onTerminal([{ kind: "dim", text: `(wat ran ${command} in ~/code/${project})` }]) };
      }
      case "chmod_exec": {
        const file = String(a.path);
        const from = (JSON.parse(c.before[0]!) as Record<string, number>)[file] ?? 0o644;
        const to = (JSON.parse(c.after[0]!) as Record<string, number>)[file] ?? from;
        if (moved) return how(c, "How to undo it by hand", [{ text: `${base(file)} has changed since, so wat left it.` }, { text: "To take the bit off yourself:", cmd: `chmod u-x ${tilde(file)}` }]);
        return { ok: true, line: `Take the run bit off ${base(file)}`, title: `Take the run bit off ${base(file)}?`, items: [`${tilde(file)}  ${octal(to)} → ${octal(from)}`], note: "It goes back to the mode it had.", button: "Take it off", done: { title: `${base(file)} is back to ${octal(from)}`, items: [tilde(file)], message: `${base(file)} is back to mode ${octal(from)}.` } };
      }
      case "process_kill": {
        if (c.agent) {
          const ag = c.agent;
          return how(c, `Stopping ${ag.name} can't be undone`, [{ text: `A stopped process can't be brought back as it was. Its changes are still in ${tilde(ag.cwd)}. To start ${ag.name} there again:`, cmd: `cd ${tilde(ag.cwd)} && ${ag.command.split(" ").pop()}` }]);
        }
        const p = c.stopped;
        const who = p?.project || `pid ${String(a.pid)}`;
        return how(c, `Stopping ${who} can't be undone`, [{ text: `A stopped process can't be brought back as it was.${p ? ` To start ${who} again, run this in ${tilde(p.cwd)}:` : ""}`, ...(p ? { cmd: `cd ${tilde(p.cwd)} && ${p.command}` } : {}) }]);
      }
      case "git_push": {
        const n = Number(c.out.pushed) || 1;
        return how(c, "A push can't be taken back", [{ text: `A push can't be taken back: others may already have ${n === 1 ? "the commit" : "the commits"}. To undo what ${n === 1 ? "it" : "they"} changed, revert and push again, in ${base(String(a.repo))}:`, cmd: `git revert --no-edit HEAD~${n}..HEAD && git push` }]);
      }
      case "docker_remove": return how(c, "How to undo it by hand", [{ text: "Removed Docker images can be pulled or rebuilt again; removed volumes cannot be restored." }]);
      case "work_save": {
        const branch = String(c.out.branch), repo = String(a.path);
        return how(c, "How to undo it by hand", [{ text: `Nothing in the folder changed; the copy is on the branch ${branch}. To delete it, run this in ${base(repo)}:`, cmd: `git branch -D ${branch}` }]);
      }
      case "agent_key_remove": {
        const file = String(a.file), name = base(file);
        if (moved) return how(c, "How to undo it by hand", [{ text: `${name} has changed since wat took the key out, so wat left it.` }, { text: "wat's copy of the file as it was:", cmd: `cp ~/.wat/backups/${name} ${tilde(file)}` }]);
        return { ok: true, line: `Put ${name} back`, title: `Put ${name} back as it was?`, items: [tilde(file)], note: "The saved approval, key and all, goes back into the file.", button: "Put it back", done: { title: `${name} is as it was`, items: [tilde(file)], message: `Put ${tilde(file)} back as it was.` } };
      }
      case "autorun_off": {
        const w = runs.what(String(a.path), String(a.id));
        const name = base(w?.file ?? "the file");
        const file = w ? tilde(`${w.top}/${w.file}`) : "the file";
        if (w?.kind === "file") {
          if (moved) return how(c, "How to undo it by hand", [{ text: `Something is at ${file} again, so wat left it.` }, { text: "wat's copy of the file as it was:", cmd: `cp ~/.wat/backups/${name} ${file}` }]);
          return { ok: true, line: `Put ${name} back`, title: `Put ${name} back?`, items: [file], note: "It goes back where it was, and runs again.", button: "Put it back", done: { title: `${name} is back`, items: [file], message: `${file} is back where it was.` } };
        }
        if (moved) return how(c, "How to undo it by hand", [{ text: `${file} has changed since wat changed it, so wat left it.` }, { text: "wat's copy of the file as it was:", cmd: `cp ~/.wat/backups/${name} ${file}` }]);
        return { ok: true, line: `Put ${name} back`, title: `Put ${name} back as it was?`, items: [file], note: "What wat turned off goes back into the file, and runs again.", button: "Put it back", done: { title: `${name} is as it was`, items: [file], message: `${file} is back as it was.` } };
      }
      case "file_put_back": {
        const w = changed.what(String(a.path), String(a.file));
        const name = base(String(a.file));
        const file = tilde(`${String(a.path)}/${String(a.file)}`);
        if (moved) return how(c, "How to undo it by hand", [{ text: `${file} has changed since wat put it back, so wat left it.` }, { text: "wat's copy of the file as the agent left it:", cmd: `cp ~/.wat/backups/${name} ${file}` }]);
        if (w === "added") return { ok: true, line: `Put ${name} back`, title: `Put ${name} back?`, items: [file], note: "It goes back where it was.", button: "Put it back", done: { title: `${name} is back`, items: [file], message: `${file} is back where it was.` } };
        if (w === "deleted") return { ok: true, line: `Take ${name} away again`, title: `Take ${name} away again?`, items: [file], note: "It goes into wat's backups, so the folder is as the agent left it.", button: "Take it away", done: { title: `${name} is gone again`, items: [file], message: `${file} is gone again. wat kept a copy in its backups.` } };
        return { ok: true, line: `Bring back the changed ${name}`, title: `Bring back the changed ${name}?`, items: [file], note: "The file goes back to how the agent left it.", button: "Bring it back", done: { title: `${name} is as the agent left it`, items: [file], message: `${file} is back as the agent left it.` } };
      }
      case "media_convert": return how(c, "How to undo it by hand", [{ text: `The original is untouched. Delete ${tilde(String(c.out.output))} if you don't want the converted file.` }]);
      default: return how(c, "How to undo it by hand", [{ text: "wat can't undo this one itself." }]);
    }
  }

  const NOTHING: UndoPlan = { id: "", can: "none", title: "Nothing to undo", items: [], note: "wat hasn't changed anything that it can put back." };
  /** The next undo: the newest change not undone, with the others its press made, newest first; each looked at as the ones before it in the group would leave the machine. */
  function next(): { group: Done[]; looks: Look[]; plan: UndoPlan } {
    const left = changes.filter((c) => !c.undone);
    const last = left[left.length - 1];
    if (!last) return { group: [], looks: [], plan: NOTHING };
    const group = [last];
    for (let i = left.length - 2; i >= 0 && last.run && left[i]!.run === last.run; i--) group.push(left[i]!);
    const virtual = new Map<Part, string>();
    const looks = group.map((c) => {
      const l = lookAt(c, (p) => virtual.get(p) ?? take(p));
      if (l.ok) c.parts.forEach((p, i) => virtual.set(p, c.before[i]!));
      return l;
    });
    // what the press did, oldest first: "Undid the last commit, then stopped tracking .env and added .env to .gitignore"
    const [first, ...then] = [...group].reverse().map(did);
    const head = { id: last.id, at: last.at, did: then.length ? `${first}, then ${list(then.map((d) => d.charAt(0).toLowerCase() + d.slice(1)))}` : first! };
    if (group.length === 1) {
      const l = looks[0]!;
      return { group, looks, plan: l.ok ? { ...head, can: "run", title: l.title, items: l.items, note: l.note, button: l.button } : { ...head, can: "how", title: l.title, items: l.items, steps: l.steps } };
    }
    const ready = looks.filter((l) => l.ok);
    const stuck = looks.filter((l): l is Extract<Look, { ok: false }> => !l.ok);
    const steps = stuck.flatMap((l) => l.steps);
    if (!ready.length) return { group, looks, plan: { ...head, can: "how", title: "How to undo it by hand", items: group.map(did), steps } };
    return {
      group,
      looks,
      plan: {
        ...head,
        can: "run",
        title: stuck.length ? `Undo ${ready.length} of those ${group.length} changes?` : `Undo ${group.length === 2 ? "both" : `all ${group.length}`} of those changes?`,
        items: ready.map((l) => l.line),
        note: stuck.length ? "The rest of what that press did goes back, newest first." : "They were made together, so they go back together, newest first.",
        button: "Undo them",
        blocked: stuck.length ? stuck.map((l) => l.line) : undefined,
        steps: steps.length ? steps : undefined,
      },
    };
  }

  const undo: UndoBridge = {
    async plan() {
      await sleep(120);
      return next().plan;
    },
    async run(id) {
      await sleep(500);
      const { group, looks, plan } = next();
      if (!group.length) return { ok: false, title: "Nothing to undo", items: [], message: "Nothing to undo." };
      if (plan.id !== id) return { ok: false, title: "That changed", items: [], message: "What undo would do has changed since you looked. Look again before it runs." };
      if (plan.can !== "run") return { ok: false, title: plan.title, items: plan.items, steps: plan.steps, message: (plan.steps ?? []).map((s) => (s.cmd ? `${s.text} ${s.cmd}` : s.text)).join(" ") };
      const done: { title: string; items: string[]; note?: string; message: string }[] = [];
      group.forEach((c, i) => {
        const l = looks[i]!;
        if (!l.ok) return;
        c.parts.forEach((p, j) => put(p, c.before[j]!));
        c.undone = true;
        l.side?.();
        done.push(l.done);
      });
      if (group.length === 1) return { ok: true, ...done[0]! } satisfies UndoDone;
      const all = done.length === group.length;
      return { ok: true, title: all ? (group.length === 2 ? "Both undone" : `All ${group.length} undone`) : `${done.length} of ${group.length} undone`, items: done.map((d) => d.title), steps: plan.steps, message: done.map((d) => d.message).join(" ") };
    },
    async pass(id) {
      await sleep(80);
      const { group, plan } = next();
      if (plan.id === id && plan.can === "how") for (const c of group) c.undone = true;
      return next().plan;
    },
  };

  /**
   * A line typed into the demo terminal yourself (not `wat`): the few commands wat's fixes run, done
   * to the demo machine the way the real command does it, without any of wat's guards (no backup
   * ref, no secrets check, no undo log, no field guide run). Recorded as the shell hook would, once
   * it ends. null: not something the demo machine knows; nothing happens and nothing is recorded.
   */
  function shell(text: string, cwd = state.history[state.history.length - 1]?.cwd ?? `${CODE}/api`): { exit: number; lines: TermLine[] } | null {
    const segs = segmentsOf(text).map((x) => x.trim().split(/\s+/).filter(Boolean));
    if (!segs.length || !step(segs[0]!, cwd, true)) return null;
    const lines: TermLine[] = [];
    let exit = 0;
    for (const [i, w] of segs.entries()) {
      const r = step(w, cwd, false);
      if (!r) {
        lines.push({ kind: "dim", text: `(the demo machine doesn't run ${w.join(" ")}${i ? "; it stops here" : ""})` });
        break;
      }
      lines.push(...r.out.map((t) => ({ kind: r.exit ? ("err" as const) : ("out" as const), text: t })));
      exit = r.exit;
      if (exit) break;
    }
    record(`h_${now()}_t${Math.floor(Math.random() * 999)}`, text.trim(), cwd, exit, exit ? lines.filter((l) => l.kind === "err").map((l) => l.text).join("\n") : "");
    return { exit, lines };
  }
  /** One && segment of a typed line. `dry`: only whether the demo machine knows it. */
  function step(w: string[], cwd: string, dry: boolean): { exit: number; out: string[] } | null {
    const [cmd, ...a] = w;
    const ok = (...out: string[]) => ({ exit: 0, out });
    const no = (exit: number, ...out: string[]) => ({ exit, out });
    const repo = state.repos[cwd as keyof typeof state.repos];
    if (repo) remember(repo);
    if (cmd === "git" && (a[0] === "pull" || a[0] === "push")) {
      if (dry) return ok();
      if (!repo) return no(128, "fatal: not a git repository (or any of the parent directories): .git");
      const mine = repo.commits.filter((c) => !c.pushed);
      if (a[0] === "pull") {
        const rebase = a.includes("--rebase") || a.includes("-r");
        if (!repo.incoming.length) return ok("Already up to date.");
        if (!rebase && mine.length) return no(128, "hint: You have divergent branches and need to specify how to reconcile them.", "fatal: Need to specify how to reconcile divergent branches.");
        if (rebase && (repo.staged.length || repo.unstaged.length)) return no(128, "error: cannot pull with rebase: You have unstaged changes.", "error: Please commit or stash them.");
        // As git does it: theirs under yours, yours with new shas. Nothing kept to go back to.
        const replayed = mine.map((c) => ({ ...c, sha: sha(r), short: "" })).map((c) => ({ ...c, short: c.sha.slice(0, 7) }));
        const n = repo.incoming.length;
        repo.commits = [...replayed, ...repo.incoming.map((c) => ({ ...c, pushed: true })), ...repo.commits.filter((c) => c.pushed)];
        repo.incoming = [];
        return ok(`From github.com:sam/api`, `   ${n} new commit${n === 1 ? "" : "s"} on ${repo.upstream}`, mine.length ? `Successfully rebased and updated refs/heads/${repo.branch}.` : "Fast-forward");
      }
      if (repo.incoming.length) return no(1, "To github.com:sam/api.git", ` ! [rejected]        ${repo.branch} -> ${repo.branch} (fetch first)`, "error: failed to push some refs to 'github.com:sam/api.git'");
      if (!mine.length) return ok("Everything up-to-date");
      for (const c of mine) c.pushed = true;
      return ok("To github.com:sam/api.git", `   ${repo.branch} -> ${repo.branch}`);
    }
    if (cmd === "kill" && a.length && a.every((x) => /^-?\w+$/.test(x))) {
      if (dry) return ok();
      const pid = Number(a.filter((x) => !x.startsWith("-"))[0]);
      const p = state.ports.find((x) => x.pid === pid);
      if (!p) return no(1, `kill: kill ${pid} failed: no such process`);
      state.ports = state.ports.filter((x) => x.pid !== pid);
      return ok();
    }
    if (cmd === "chmod" && a.length === 2 && /^(?:u?\+x|[0-7]{3})$/.test(a[0]!)) {
      if (dry) return ok();
      const path = a[1]!.startsWith("/") ? a[1]! : a[1]!.startsWith("~/") ? `${HOME}${a[1]!.slice(1)}` : `${cwd}/${a[1]!.replace(/^\.\//, "")}`;
      const mode = state.modes[path];
      if (mode === undefined) return no(1, `chmod: ${a[1]}: No such file or directory`);
      state.modes[path] = /^[0-7]{3}$/.test(a[0]!) ? parseInt(a[0]!, 8) : mode | (a[0]!.startsWith("u") ? 0o100 : 0o111);
      return ok();
    }
    if ((cmd === "pnpm" || cmd === "yarn" || cmd === "bun") && a[0] === "add" || (cmd === "npm" && (a[0] === "install" || a[0] === "i") && a.length > 1)) {
      if (dry) return ok();
      const dir = Object.keys(state.projects).find((d) => cwd === d || cwd.startsWith(`${d}/`));
      if (!dir) return no(1, `${cmd} ERR! enoent Could not read package.json`);
      const p = state.projects[dir]!;
      const names = a.slice(1).filter((x) => !x.startsWith("-"));
      const dev = a.some((x) => /^(?:-D|--save-dev|--dev)$/.test(x));
      const unknown = names.map(packageName).find((n) => !REGISTRY[n]);
      if (unknown) return no(1, cmd === "pnpm" ? ` ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/${unknown}: Not Found - 404` : `${cmd} error 404 Not Found - GET https://registry.npmjs.org/${unknown}`);
      for (const n of names.map(packageName)) (dev ? p.devDeps : p.deps)[n] = `^${REGISTRY[n]}`;
      return ok(`+ ${names.map((n) => `${packageName(n)} ${REGISTRY[packageName(n)]}`).join(", ")}`);
    }
    if (cmd === "open" && a[0] === "-a" && /^docker$/i.test(a.slice(1).join(" "))) {
      if (dry) return ok();
      state.docker = true;
      return ok();
    }
    return null;
  }

  /**
   * Your turn on the demo machine: its one terminal is the one wat was called from, so the hook can
   * always see it. What it saw is the demo history; pledges and typed commands go in the demo's
   * field guide (localStorage on the page), the way the app's main process keeps them.
   */
  const saveGuide = (f: (g: Guide) => Guide) => {
    let g: Guide;
    try {
      g = loadGuide();
    } catch {
      if (guideStore.load() != null) throw new Error("Your field guide couldn't be read.");
      g = emptyGuide();
    }
    guideStore.save(JSON.stringify(f(g)));
  };
  const known = (id: unknown): string => {
    if (typeof id !== "string" || !practicable(id)) throw new Error("not a command wat asks you to type");
    return id;
  };
  const counted = new Set<string>();
  const practice: PracticeHost = {
    can: async () => true,
    seen: async (since) =>
      state.history
        .filter((h) => h.at > since && !/^wat(?:\s|$)/.test(h.cmd))
        .map((h) => ({ id: h.id, cmd: h.cmd, exit: h.exit, at: h.at, cwd: h.cwd, ...(h.exit && h.output ? { line: firstErrorLine(h.output) } : {}) })),
    pledge: async (id, on) => saveGuide((g) => setPledge(g, known(id), on)),
    pass: async (id) => saveGuide((g) => passOffer(g, known(id))),
    typed: async (id, entryId) => {
      const note = noteById(known(id))!;
      const h = state.history.find((x) => x.id === entryId);
      if (!h || h.exit !== 0 || !segmentsOf(h.cmd).some((x) => matchNote(note.tool, x.trim().split(/\s+/).join(" "))?.note.id === note.id)) throw new Error("wat didn't see that command end well in your terminal");
      if (counted.has(h.id)) return null;
      counted.add(h.id);
      saveGuide((g) => recordTyped(g, { id: note.id, at: new Date(h.at).toISOString(), in: typedIn(h.cwd, HOME) }));
      return null;
    },
  };

  // The field guide: a change that worked and ran one of wat's noted commands draws a line on its
  // page, written before the screen hears it worked (as the app's main process does).
  const guarded = guard(impls);
  const tools: typeof guarded = Object.fromEntries(
    Object.entries(guarded).map(([name, fn]) => [
      name,
      !isMutation(name)
        ? fn
        : async (args: Record<string, unknown>) => {
            const out = await fn(args);
            const met = metBy(name, args, out, { platform: "mac", home: HOME, cwd: state.history[state.history.length - 1]?.cwd ?? `${CODE}/api` });
            if (met) {
              let g: Guide;
              try {
                g = loadGuide();
              } catch {
                // (set aside: start again; a newer wat's guide is left as it is)
                if (guideStore.load() != null) return out;
                g = emptyGuide();
              }
              guideStore.save(JSON.stringify(recordMet(g, met)));
            }
            return out;
          },
    ]),
  );

  return { state, tools, record, context, select, shapeApi, undo, HOME, CODE, guide: guideStore, shell, practice, agents, runs, changed };
}

export type Sim = ReturnType<typeof createSim>;
