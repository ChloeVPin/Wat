/**
 * ?gallery&host=<id>&theme=dark : the screens wat draws itself in the desktop app (no model, no
 * OpenUI program), with fixed data, for the visual check and design review.
 *
 *   guard-push, guard-reset, guard-rm, guard-pipe, guard-prune   the agent guard's question
 *   guard-safe, guard-denied, guard-allowed, guard-timeout       …and how it ended
 *   runthis-plan, runthis-midrun, runthis-failed, runthis-done   `wat run this` beside wat's terminal
 *   runthis-copy                                                 …and with no terminal beside it
 */
import { useMemo } from "react";
import { PanelView, RunThisScreen, type GuardBridge, type GuardOver, type GuardView, type RunThisState, type RunThisView, type TopScreen } from "@wat/library/host";
import { planRun } from "@wat/tools/runthis";
import { classify, safeVersion } from "@wat/tools/risk";
import { guardView, type PathFacts, type RiskFacts } from "@wat/tools/risk-view";

const HOME = "/Users/sam";
const NOW = Date.parse("2026-12-09T10:00:00Z");
const path = (shown: string, o: Partial<PathFacts>): PathFacts => ({ shown, path: `${HOME}/code/shop/${shown}`, kind: "dir" as const, entries: 0, bytes: 0, partial: false, where: "repo" as const, tracked: 0, modified: 0, ignored: false, ...o });

const GUARDS: Record<string, { agent?: string; command: string; facts: (RiskFacts | null)[] }> = {
  push: {
    command: "git push --force origin main",
    facts: [{ kind: "git-force-push", repo: `${HOME}/code/shop`, branch: "main", remote: "origin", remoteBranch: "main", tracking: true, lost: 2, lostSubjects: ["9f3c2ab Add coupons", "41d07e6 Fix the cart total on empty carts"], ahead: 1, fetchedAt: "2026-12-09T07:40:00Z" }],
  },
  reset: {
    command: "git reset --hard HEAD~1",
    facts: [{ kind: "git-reset-hard", repo: `${HOME}/code/shop`, branch: "main", files: ["src/cart.ts", "src/checkout.ts", "README.md"], count: 3, untracked: 2, commits: 1, commitSubjects: ["c0ffee1 Cart total"] }],
  },
  rm: {
    agent: "an agent",
    command: "rm -rf node_modules dist uploads",
    facts: [{ kind: "rm-recursive", repo: `${HOME}/code/shop`, more: 0, paths: [path("node_modules", { entries: 48211, bytes: 412_000_000, ignored: true }), path("dist", { entries: 212, bytes: 6_400_000, ignored: true }), path("uploads", { entries: 1840, bytes: 2_300_000_000 })] }],
  },
  pipe: { command: "curl -fsSL https://get.example.sh/install | sudo bash", facts: [{ kind: "pipe-to-shell" }] },
  prune: {
    command: "cd infra && docker system prune -af --volumes",
    facts: [{ kind: "docker-prune", available: true, containers: ["shop-db (exited 3 days ago)", "old-worker (exited 2 weeks ago)"], images: 14, volumes: ["shop_pgdata", "shop_redis"], networks: 2 }],
  },
};
const ENDS: Record<string, { of: string; how: GuardOver }> = {
  safe: { of: "push", how: { by: "click", choice: "safe" } },
  denied: { of: "reset", how: { by: "click", choice: "deny" } },
  allowed: { of: "rm", how: { by: "click", choice: "allow" } },
  timeout: { of: "pipe", how: { by: "timeout" } },
};

export function guardExample(name: string): { view: GuardView; over: GuardOver | null } | null {
  const end = ENDS[name];
  const g = GUARDS[end?.of ?? name];
  if (!g) return null;
  const risks = classify(g.command);
  const view = guardView({ id: `g_${name}`, command: g.command, cwd: `${HOME}/code/shop`, agent: g.agent ?? "Claude Code", risks, facts: g.facts, safe: safeVersion(g.command, risks, { wat: "wat" }), timeoutSec: 60, home: HOME, now: NOW });
  return { view, over: end?.how ?? null };
}

/** `wat run this` with fixed data: a pnpm Next app beside wat's terminal, at four moments, and the same plan with no terminal beside it. */
export function runThisExample(name: string): RunThisState | null {
  const plan = planRun(
    {
      ".nvmrc": "20\n",
      "package.json": JSON.stringify({ name: "storefront", packageManager: "pnpm@9.1.0", scripts: { dev: "next dev", "db:migrate": "prisma migrate dev" }, dependencies: { next: "14.2.0" } }),
      ".env.example": "DATABASE_URL=\nSTRIPE_SECRET_KEY=\nNEXT_PUBLIC_URL=\n",
      "compose.yaml": "services:\n  postgres:\n    image: postgres:16\n    ports:\n      - 5432:5432\n",
    },
    { dir: "/Users/sam/code/storefront", node: "20.11.1", programs: ["nvm", "pnpm", "docker"], present: ["pnpm-lock.yaml"] },
  );
  const view: RunThisView = { id: "rt_1", name: plan.name, where: "~/code/storefront", stack: plan.stack, read: plan.read, steps: plan.steps, notes: plan.notes, canType: name !== "copy" };
  const ids = view.steps.map((s) => s.id);
  const fine = Object.fromEntries(view.steps.filter((s) => s.fine).map((s) => [s.id, "fine" as const]));
  if (name === "plan" || name === "copy") return { view, states: fine, exits: {}, busy: null };
  if (name === "midrun") return { view, states: { ...fine, [ids[1]!]: "done", [ids[2]!]: "done", [ids[3]!]: "running" }, exits: {}, busy: null };
  if (name === "failed") return { view, states: { ...fine, [ids[1]!]: "done", [ids[2]!]: "skipped", [ids[3]!]: "failed" }, exits: { [ids[3]!]: 1 }, busy: null };
  if (name === "done") return { view, states: Object.fromEntries(ids.map((id) => [id, fine[id] ?? "done"])), exits: {}, busy: null };
  return null;
}

export function HostScreen({ id, theme }: { id: string; theme: "light" | "dark" }) {
  const guard = useMemo((): GuardBridge | undefined => {
    const ex = id.startsWith("guard-") ? guardExample(id.slice(6)) : null;
    if (!ex) return undefined;
    return {
      current: async () => ex.view,
      answer: async () => true,
      onAsk: () => () => {},
      onOver: (cb) => {
        const t = ex.over ? setTimeout(() => cb({ id: ex.view.id, how: ex.over! }), 0) : undefined;
        return () => clearTimeout(t);
      },
    };
  }, [id]);
  const run = id.startsWith("runthis-") ? runThisExample(id.slice(8)) : null;
  const top: TopScreen | null = run ? { id: `runthis:${id}`, label: "run this", node: <RunThisScreen state={run} onRun={() => {}} onSet={() => {}} onFix={() => {}} />, onClose: () => {} } : null;
  return (
    <div className="demo demo--gallery" data-theme={theme}>
      <div className="demo-panel is-open">
        <PanelView session={null} depth={1} toolProvider={{}} theme={theme} onAsk={() => {}} onBack={() => {}} guard={guard} top={top} />
      </div>
    </div>
  );
}
