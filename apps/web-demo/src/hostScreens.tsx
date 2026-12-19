/**
 * ?gallery&host=<id>&theme=dark : the screens wat draws itself in the desktop app (no model, no
 * OpenUI program), with fixed data, for the visual check and design review.
 *
 *   guard-push, guard-reset, guard-rm, guard-pipe, guard-prune   the agent guard's question
 *   guard-safe, guard-denied, guard-allowed, guard-timeout       …and how it ended
 *   runthis-plan, runthis-midrun, runthis-failed, runthis-done   `wat run this` beside wat's terminal
 *   runthis-copy                                                 …and with no terminal beside it
 *   share-fixed, share-typed, share-saved                        a share card's preview, and after saving
 *   away-needs, away-quiet                                       back from a break: something needs you, or nothing does
 */
import { useEffect, useMemo, useState } from "react";
import { AwayScreen, dataUrl, PanelView, renderShareCard, RunThisScreen, ShareCardScreen, type ShareBridge, type ShareState, type GuardBridge, type GuardOver, type GuardView, type RunThisState, type RunThisView, type TopScreen } from "@wat/library/host";
import { planRun } from "@wat/tools/runthis";
import { awayCard } from "@wat/tools/away";
import { awayEvents } from "./away-sim";
import { buildShareCard, cardFileName, type ShareInput } from "@wat/tools/sharecard";
import { classify, safeVersion } from "@wat/tools/risk";
import { guardView, type PathFacts, type RiskFacts } from "@wat/tools/risk-view";

const HOME = "/Users/sam";
const NOW = Date.parse("2026-12-09T10:00:00Z");
const path = (shown: string, o: Partial<PathFacts>): PathFacts => ({ shown, path: `${HOME}/code/shop/${shown}`, kind: "dir" as const, entries: 0, bytes: 0, partial: false, where: "repo" as const, tracked: 0, modified: 0, ignored: false, ...o });

const RESET: RiskFacts[] = [{ kind: "git-reset-hard", repo: `${HOME}/code/shop`, branch: "main", files: ["src/cart.ts", "src/checkout.ts", "README.md"], count: 3, untracked: 2, commits: 1, commitSubjects: ["c0ffee1 Cart total"] }];
const GUARDS: Record<string, { agent?: string; command: string; facts: (RiskFacts | null)[] }> = {
  push: {
    command: "git push --force origin main",
    facts: [{ kind: "git-force-push", repo: `${HOME}/code/shop`, branch: "main", remote: "origin", remoteBranch: "main", tracking: true, lost: 2, lostSubjects: ["9f3c2ab Add coupons", "41d07e6 Fix the cart total on empty carts"], ahead: 1, fetchedAt: "2026-12-09T07:40:00Z", remoteTip: "9f3c2ab" }],
  },
  reset: {
    command: "git reset --hard HEAD~1",
    facts: RESET,
  },
  // (the web demo's 0.1.3 chip: the same reset, asked by Codex)
  codex: {
    agent: "Codex",
    command: "git reset --hard HEAD~1",
    facts: RESET,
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
  const view = guardView({ id: `g_${name}`, command: g.command, cwd: `${HOME}/code/shop`, agent: g.agent ?? "Claude Code", risks, facts: g.facts, safe: safeVersion(g.command, risks, { wat: "wat", facts: g.facts }), timeoutSec: 60, home: HOME, now: NOW });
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

/** Back from a break with fixed data: the demo's scene, or two jobs that finished and nothing else. */
export function awayExample(name: string) {
  const all = awayEvents(NOW, "npm install");
  const events = name === "quiet" ? all.filter((e) => e.kind === "done") : name === "needs" ? all : [];
  return awayCard(events, { since: NOW - 42 * 60_000, back: NOW, home: HOME, fixable: (e) => e === "d1" })?.card ?? null;
}

const SHARES: Record<string, ShareInput> = {
  fixed: { kind: "fixed", problem: "Port 3000 is taken", error: "Error: listen EADDRINUSE: address already in use :::3000", fixed: "Stopped old-landing, pnpm dev is running", command: "kill 4127 && pnpm dev", home: HOME },
  typed: { kind: "typed", problem: "main is 2 commits behind origin", error: "! [rejected] main -> main (non-fast-forward)", fixed: "Typed by hand, exit 0", command: "git pull --rebase", home: HOME, at: "2026-12-09T10:00:00Z" },
};
/** A share card's preview with fixed data: drawn here as the desktop app draws it. */
function useShareExample(name: string | null): ShareState | null {
  const [state, setState] = useState<ShareState | null>(null);
  useEffect(() => {
    const input = name ? SHARES[name === "saved" ? "fixed" : name] : null;
    if (!input) return setState(null);
    let live = true;
    const card = buildShareCard(input);
    void renderShareCard(card).then((png) => live && setState({ card, png, url: dataUrl(png), saved: name === "saved" ? { ok: true, path: "~/Downloads/wat-card-20261209-100000.png", copied: true } : null, saving: false, where: "It is saved in ~/Downloads" }));
    return () => void (live = false);
  }, [name]);
  return state;
}

/** The web demo's share cards: the same drawing; "saving" is a download, and the browser's clipboard. */
export const browserShare: ShareBridge = {
  where: async () => "Your browser downloads it",
  save: async (png) => {
    const blob = new Blob([png as BlobPart], { type: "image/png" });
    const name = cardFileName(new Date());
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    const copied = await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]).then(() => true, () => false);
    return { ok: true, path: name, copied };
  },
};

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
  const shared = useShareExample(id.startsWith("share-") ? id.slice(6) : null);
  const away = id.startsWith("away-") ? awayExample(id.slice(5)) : null;
  const top: TopScreen | null = away
    ? { id: `away:${id}`, label: "while you were away", node: <AwayScreen card={away} onOpen={() => {}} onDone={() => {}} />, onClose: () => {} }
    : shared
    ? { id: `share:${id}`, label: "share card", node: <ShareCardScreen state={shared} onSave={() => {}} onDone={() => {}} />, onClose: () => {} }
    : run ? { id: `runthis:${id}`, label: "run this", node: <RunThisScreen state={run} onRun={() => {}} onSet={() => {}} onFix={() => {}} />, onClose: () => {} } : null;
  return (
    <div className="demo demo--gallery" data-theme={theme}>
      <div className="demo-panel is-open">
        <PanelView session={null} depth={1} toolProvider={{}} theme={theme} onAsk={() => {}} onBack={() => {}} guard={guard} top={top} />
      </div>
    </div>
  );
}
