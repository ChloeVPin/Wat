/**
 * What wat 0.1.2 added, as the demo page plays it: all of it fixed data on the demo machine. No
 * command here runs anywhere; the "agent", the clone and the servers are lines in a fake terminal.
 */
import type { Example } from "@wat/library";
import type { RunThisView } from "@wat/library/host";
import { planRun } from "@wat/tools/runthis";
import type { ShareInput } from "@wat/tools/sharecard";
import type { TermLine } from "./sim";

export type Feature = { id: "catch" | "link" | "guard" | "runthis" | "crash" | "share"; chip: string; hint: string };
export const FEATURES: Feature[] = [
  { id: "catch", chip: "A dev server fails", hint: "wat caught it: a red stroke and a duck beside npm run dev. Click the duck, or press {fix}, for the fix." },
  { id: "link", chip: "Click a port in the output", hint: "Ports, pids and file:line in the output are links. Click localhost:5173 to see who holds it." },
  { id: "guard", chip: "Claude Code force-pushes", hint: "A coding agent asked to run something risky. wat shows what it would drop: allow it once, deny it, or use the safe version." },
  { id: "runthis", chip: "Run a fresh clone", hint: "wat run this read the project's own files. Each step is typed into the terminal on your click." },
  { id: "crash", chip: "A service crashes", hint: "api crashed and its chip turned red. Click the duck on the chip for the fix, then Restart." },
  { id: "share", chip: "Share a fix", hint: "A card of a fix that worked, drawn here. Saving it downloads the PNG; nothing is uploaded." },
];

const HOME = "/Users/sam";
const out = (text: string, kind: TermLine["kind"] = "out"): TermLine[] => text.split("\n").map((t) => ({ kind, text: t }));

/* ── a port, a pid and a file:line in ordinary output ── */
export const LINK_LINES: TermLine[] = [
  { kind: "cmd", text: "npm run lint" },
  ...out("> new-app@0.1.0 lint\n> next lint", "dim"),
  ...out("\nsrc/app/page.tsx:12:7  Warning: 'total' is assigned a value but never used.\n\n1 warning. The docs preview is still up on localhost:5173 (pid 61904)."),
];

/* ── the tab a docs server has been running in since the morning ── */
export const DOCS_LINES: TermLine[] = [{ kind: "cmd", text: "pnpm dev" }, ...out("> docs@2.3.0 dev\n> vite", "dim"), { kind: "out", text: "" }, { kind: "ok", text: "  VITE v7.0.4  ready in 412 ms" }, { kind: "out", text: "  Local:   http://localhost:5173/" }];

/* ── the agent guard: Claude Code, in a tab of its own, about to force-push ── */
export const AGENT_LINES: TermLine[] = [
  { kind: "cmd", text: "claude" },
  { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> squash the last two commits and push" },
  { kind: "out", text: "" },
  { kind: "out", text: "● Squashed “Cart total” and “Fix typo” into one commit." },
  { kind: "out", text: "● Bash(git push --force origin main)" },
  { kind: "dim", text: "  ↳ waiting: wat is asking you first" },
];
export const AGENT_AFTER: Record<"allow" | "deny" | "safe" | "closed", TermLine[]> = {
  allow: [
    { kind: "out", text: "  ↳ To github.com:sam/shop.git" },
    { kind: "out", text: "     + 9f3c2ab...c0ffee1 main -> main (forced update)" },
    { kind: "out", text: "● Pushed. origin/main now matches this branch." },
    { kind: "dim", text: "(allowed once: the 2 commits that were only on origin are gone)" },
  ],
  deny: [
    { kind: "err", text: "  ↳ Denied by wat: the person said no to git push --force origin main" },
    { kind: "out", text: "● I won't force-push. Your squash is committed here; origin is as it was." },
  ],
  safe: [
    { kind: "dim", text: "  ↳ wat: not that one. Run git branch kept/main-9f3c2ab origin/main && git push --force-with-lease origin main instead" },
    { kind: "out", text: "● Bash(git branch kept/main-9f3c2ab origin/main && git push --force-with-lease origin main)" },
    { kind: "out", text: "  ↳ To github.com:sam/shop.git" },
    { kind: "out", text: "     + 9f3c2ab...c0ffee1 main -> main (forced update)" },
    { kind: "out", text: "● Pushed. The 2 commits that were only on origin are on a branch here, kept/main-9f3c2ab." },
  ],
  closed: [{ kind: "dim", text: "  ↳ wat's panel was put away: Claude Code asks in its own prompt instead (the demo stops here)" }],
};

/* ── wat run this, in a clone made a moment ago ── */
export const CLONE_LINES: TermLine[] = [{ kind: "cmd", text: "git clone git@github.com:sam/storefront.git && cd storefront" }, ...out("Cloning into 'storefront'...\nReceiving objects: 100% (412/412), 1.08 MiB | 6.20 MiB/s, done.")];
export function runThisPlan(n: number): RunThisView {
  const plan = planRun(
    {
      ".nvmrc": "22\n",
      "package.json": JSON.stringify({ name: "storefront", packageManager: "pnpm@9.15.0", scripts: { dev: "next dev", setup: "node scripts/setup.js" }, dependencies: { next: "16.1.0" } }),
      ".env.example": "DATABASE_URL=\nSTRIPE_SECRET_KEY=\nNEXT_PUBLIC_URL=\n",
    },
    { dir: `${HOME}/code/storefront`, node: "22.11.0", programs: ["nvm", "pnpm"], present: ["pnpm-lock.yaml"] },
  );
  return { id: `rt_${n}`, name: plan.name, where: "~/code/storefront", stack: plan.stack, read: plan.read, steps: plan.steps, notes: plan.notes, canType: true };
}
/** What a step's command "prints" in the fake terminal, and how long it "takes". */
export function stepOutput(kind: string, port: number): { lines: TermLine[]; ms: number } {
  if (kind === "install") return { ms: 1500, lines: out("Lockfile is up to date, resolution step is skipped\nPackages: +312\nProgress: resolved 312, reused 312, downloaded 0, added 312, done\nDone in 4.1s") };
  if (kind === "env") return { ms: 500, lines: [] };
  if (kind === "setup") return { ms: 1200, lines: [...out("> storefront@0.1.0 setup\n> node scripts/setup.js", "dim"), { kind: "out", text: "" }, { kind: "out", text: "Seeded 24 products into storefront.db" }] };
  if (kind === "dev")
    return {
      ms: 1300,
      lines: [...out("> storefront@0.1.0 dev\n> next dev", "dim"), { kind: "out", text: "" }, ...(port !== 3000 ? [{ kind: "dim" as const, text: ` ⚠ Port 3000 is in use, using ${port} instead.` }] : []), { kind: "ok", text: "  ▲ Next.js 16.1.0" }, { kind: "out", text: `  - Local:  http://localhost:${port}` }, { kind: "ok", text: "  ✓ Ready in 1.4s" }],
    };
  return { ms: 700, lines: [] };
}

/* ── a server that was up, and then wasn't ── */
export const CRASH_CMD = "pnpm dev";
export const CRASH_OUT = "Error: Cannot find module 'ioredis'\nRequire stack:\n- /Users/sam/code/api/src/queue.ts\n- /Users/sam/code/api/src/server.ts\n    at Function._resolveFilename (node:internal/modules/cjs/loader:1249:15) {\n  code: 'MODULE_NOT_FOUND'\n}\n\nNode.js v22.11.0";
const API_UP: TermLine[] = [...out("> api@1.4.0 dev\n> tsx watch src/server.ts", "dim"), { kind: "out", text: "" }, { kind: "ok", text: "api listening on http://localhost:8787" }];
export const CRASH_LINES: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...API_UP, { kind: "dim", text: "[tsx] change in src/queue.ts, restarting" }, ...out(CRASH_OUT, "err")];
export const RESTART_UP: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...API_UP];
export const RESTART_DOWN: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...out("> api@1.4.0 dev\n> tsx watch src/server.ts\n", "dim"), ...out(CRASH_OUT, "err")];

/** The recorded fix for that crash (the demo's alone: not a gallery state, not a few-shot). */
export const CRASH_EXAMPLE: Example = {
  id: "crash", label: "pnpm dev → the server crashed: Cannot find module", screen: "FixCard",
  context: {
    question: null, mediaFiles: [], os: "macOS 15.2", home: HOME, today: "2026-12-09", lastWorkday: "2026-12-08",
    last: { historyId: "h_1765302500000_s1", cmd: CRASH_CMD, exit: 1, cwd: `${HOME}/code/api`, output: CRASH_OUT, outputSource: "tmux", secondsAgo: 4 },
    project: { name: "api", scripts: { dev: "tsx watch src/server.ts" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" },
    git: null,
  },
  lang: `root = Screen([card])
add = Mutation("package_add", {cwd: "/Users/sam/code/api", names: ["ioredis"]})
card = FixCard("ioredis isn't installed", "The api server restarted after src/queue.ts changed. That file now loads ioredis, and api doesn't list it in package.json.", ["Error: Cannot find module 'ioredis'"], "Cannot find module", null, [fix], "missing-module")
fix = ActionButton("Add ioredis", "pnpm add ioredis", @Run(add), "primary", add, "Add ioredis to api with pnpm?", "Added ioredis")`,
};

/* ── a share card, of the fix the page opens with ── */
export const SHARE_CARD: ShareInput = { kind: "fixed", problem: "Port 3000 is taken", error: "Error: listen EADDRINUSE: address already in use :::3000", fixed: "Stopped old-landing, npm run dev is running", command: "kill 48211 && npm run dev", home: HOME };
