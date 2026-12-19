/**
 * While you were away: back from a break, one card says what happened in wat's terminal while you
 * were gone. What failed (with its fix), which agent is waiting on you, what an agent changed, and
 * what finished. It shows only when something needs you, or when two or more jobs finished; after
 * a quiet break nothing shows.
 *
 * Rules and words only, the same in the app and the web demo. The app's main process watches the
 * machine (apps/panel/src/main/terminal/away-watch.ts) and keeps the events; a row names a tab and
 * a log entry there, never a command, and its button only brings that tab forward and opens a
 * screen that reads.
 */
import { redact, redactCommand } from "./redact.ts";

/** Idle this long (or locked, or asleep) and you are away. */
export const AWAY_AFTER_SEC = 300;
/** The most rows a card shows; the rest are counted under them. */
export const AWAY_ROWS = 5;

type Base = { at: number; session: string };
/** Something that happened in one of wat's tabs. `cwd` is the command's folder as the shell had it. */
export type AwayEvent =
  | (Base & { kind: "failed"; entry: string; command: string; took: number; exit: number | null; cwd: string })
  | (Base & { kind: "done"; entry: string; command: string; took: number; cwd: string })
  | (Base & { kind: "changed"; entry: string; who: string; files: number; worth: number; cwd: string })
  /** an agent in the tab is waiting on you (a question, a sign-in, a permission), in its own words */
  | (Base & { kind: "asked"; title: string; body: string })
  /** an agent in the tab said it is done with what you asked */
  | (Base & { kind: "said"; title: string; body: string });

export type AwayButton = "fix" | "changed" | "answer" | "go";
export type AwayRow = { id: string; kind: "asked" | "failed" | "changed" | "done"; title: string; detail: string; button: AwayButton };
export type AwayCard = { id: string; lede: string; rows: AwayRow[]; more: number };

export const AWAY_BUTTON: Record<AwayButton, string> = { fix: "Open the fix", changed: "See what changed", answer: "Answer it", go: "Go to it" };

/** `8 min`, `1 h 20 min`: how long you were gone, the way a person says it. */
export function goneFor(ms: number): string {
  const m = Math.max(1, Math.round((Number.isFinite(ms) ? ms : 0) / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** `8s`, `1m 12s`, `2h 5m` (as the finish notifications say it). */
export function tookFor(ms: number): string {
  const s = Math.round(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

const clip = (s: string, max: number) => {
  const line = s.replace(/\s+/g, " ").trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
};
/** The command as a row names it: keys out, and without the settings in front of it (`FOO=1 pnpm test` is `pnpm test`). */
const line = (command: string) => clip(redactCommand(command).text.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, ""), 48);
const tilde = (cwd: string, home: string) => (home && (cwd === home || cwd.startsWith(home + "/")) ? "~" + cwd.slice(home.length) : cwd);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const RANK = { asked: 0, failed: 1, changed: 2, done: 3, said: 3 } as const;

export type AwayOpts = {
  /** when you left, and when you came back (ms) */
  since: number;
  back: number;
  home?: string;
  /** whether the tab is still waiting on you now: an answered question is no news */
  waiting?: (session: string) => boolean;
  /** whether wat caught that failure and can open its fix */
  fixable?: (entry: string) => boolean;
};

/**
 * The card for a break, or null when nothing is worth one. Its rows say what needs you first (a
 * waiting agent, then a failure, then an agent's changes), then what finished, newest first.
 * `events` maps each row's id to the event it is about.
 */
export function awayCard(all: readonly AwayEvent[], o: AwayOpts): { card: AwayCard; events: Map<string, AwayEvent> } | null {
  const home = o.home ?? "";
  const during = all.filter((e) => e.at >= o.since && e.at <= o.back);
  // an agent that ended with changes worth a look: that is the news, not that its command ended
  const changed = new Set(during.flatMap((e) => (e.kind === "changed" ? [e.entry] : [])));
  // what an agent said: only the last thing each tab said, and a question only while it still waits
  const lastSaid = new Map<string, AwayEvent>();
  for (const e of during) if (e.kind === "asked" || e.kind === "said") lastSaid.set(e.session, e);
  const kept = during.filter((e) => {
    if (e.kind === "failed" || e.kind === "done") return !changed.has(e.entry);
    if (e.kind === "asked" || e.kind === "said") return lastSaid.get(e.session) === e && (e.kind === "said" || (o.waiting?.(e.session) ?? true));
    return true;
  });
  const needs = kept.filter((e) => e.kind === "asked" || e.kind === "failed" || e.kind === "changed").length;
  const finished = kept.length - needs;
  if (!needs && finished < 2) return null;
  kept.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
  const events = new Map<string, AwayEvent>();
  const rows = kept.slice(0, AWAY_ROWS).map((e, i): AwayRow => {
    const id = `r${i}`;
    events.set(id, e);
    switch (e.kind) {
      case "asked":
      case "said":
        return { id, kind: e.kind === "asked" ? "asked" : "done", title: clip(redact(e.title).text, 60), detail: clip(redact(e.body).text, 90), button: e.kind === "asked" ? "answer" : "go" };
      case "failed":
        return {
          id,
          kind: "failed",
          title: `${line(e.command)} failed`,
          detail: [tilde(e.cwd, home), [e.exit != null ? `exit ${e.exit}` : "", e.took >= 1000 ? `after ${tookFor(e.took)}` : ""].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
          button: o.fixable?.(e.entry) ? "fix" : "go",
        };
      case "changed":
        return { id, kind: "changed", title: `${e.who || "The agent"} changed ${plural(e.files, "file")}`, detail: `${tilde(e.cwd, home)} · ${e.worth === 1 ? "one is" : `${e.worth} are`} worth a look`, button: "changed" };
      case "done":
        return { id, kind: "done", title: `${line(e.command)} finished`, detail: `${tilde(e.cwd, home)} · ${tookFor(e.took)}`, button: "go" };
    }
  });
  const jobs = finished ? `${finished} ${finished === 1 ? "job" : "jobs"} finished` : "";
  const what = needs ? `${needs === 1 ? "One thing needs you" : `${needs} things need you`}${jobs ? `, and ${jobs}` : ""}.` : `Nothing needs you. ${jobs[0]!.toUpperCase()}${jobs.slice(1)}.`;
  return { card: { id: `away:${o.since}`, lede: `Gone ${goneFor(o.back - o.since)}. ${what}`, rows, more: kept.length - rows.length }, events };
}
