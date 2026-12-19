/**
 * The web demo's "Back from a break" (0.1.8): Sam was away for 42 minutes. Claude Code asked a
 * question in api, npm install failed in dashboard, and two jobs finished in web. The card is the
 * app's own (@wat/library/host AwayScreen), from the app's own rules (@wat/tools/away); here the
 * events are made up, and a row's button fronts that tab or opens the failure's recorded fix.
 */
import { useMemo, useRef } from "react";
import { awayCard, type AwayCard, type AwayEvent, type AwayRow } from "@wat/tools/away";
import { AwayScreen, type AwayBridge, type TopScreen } from "@wat/library/host";
import type { TermLine } from "./sim";

export const AWAY_MIN = 42;
const HOME = "/Users/sam";

/* ── web: the tests, then the build, both run before the break ── */
export const AWAY_WEB_LINES: TermLine[] = [
  { kind: "cmd", text: "pnpm test" },
  { kind: "out", text: " Test Files  38 passed (38)" },
  { kind: "out", text: "      Tests  412 passed (412)" },
  { kind: "dim", text: "   Duration  1m 3s" },
  { kind: "cmd", text: "pnpm build" },
  { kind: "out", text: "vite v6.0.3 building for production..." },
  { kind: "out", text: "✓ 1843 modules transformed." },
  { kind: "out", text: "dist/assets/index-4f1c2a.js   412.80 kB │ gzip: 131.02 kB" },
  { kind: "dim", text: "✓ built in 4m 12s" },
];

/** What happened in the demo's tabs while Sam was away, minutes before now. */
export function awayEvents(now: number, dashboardCmd: string): AwayEvent[] {
  const ago = (m: number) => now - m * 60_000;
  return [
    { kind: "done", at: ago(37), session: "web", entry: "w1", command: "pnpm test", took: 63_000, cwd: `${HOME}/code/web` },
    { kind: "failed", at: ago(31), session: "dashboard", entry: "d1", command: dashboardCmd, took: 48_000, exit: 1, cwd: `${HOME}/code/dashboard` },
    { kind: "done", at: ago(26), session: "web", entry: "w2", command: "pnpm build", took: 252_000, cwd: `${HOME}/code/web` },
    { kind: "asked", at: ago(12), session: "api", title: "Claude Code has a question", body: "Keep the old /v1 webhook route, or remove it?" },
  ];
}

/** The card's bridge in the demo: the scene hands it a card, and a row's button goes through `go`. */
export function useDemoAway(go: (ev: AwayEvent) => boolean) {
  const to = useRef(go);
  to.current = go;
  return useMemo(() => {
    const subs = new Set<(card: unknown) => void>();
    let rows = new Map<string, AwayEvent>();
    const bridge: AwayBridge = {
      onCard: (cb) => (subs.add(cb), () => void subs.delete(cb)),
      open: async (id) => {
        const ev = rows.get(id);
        return !!ev && to.current(ev);
      },
    };
    const show = (events: AwayEvent[], now: number) => {
      const r = awayCard(events, { since: now - AWAY_MIN * 60_000, back: now, home: HOME, fixable: (e) => e === "d1" });
      if (!r) return;
      rows = r.events;
      for (const cb of subs) cb(r.card);
    };
    return { bridge, show };
  }, []);
}

/** The panel's top screen while the card is on show. */
export function awayTop(away: { card: AwayCard | null; gone: string | null; open: (r: AwayRow) => Promise<void>; close: () => void }, done: () => void): TopScreen | null {
  return away.card ? { id: away.card.id, label: "while you were away", node: <AwayScreen card={away.card} gone={away.gone} onOpen={(r) => void away.open(r)} onDone={done} />, onClose: away.close } : null;
}
