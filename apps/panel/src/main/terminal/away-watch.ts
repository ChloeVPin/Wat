/**
 * While you were away, the watching half (the rules and the words are @wat/tools/away). A break
 * is what the system calls one: no key or mouse for five minutes, the screen locked, or the
 * machine asleep. Back from one, if something happened in wat's terminal worth a card, the panel
 * beside the terminal opens on it the next time wat's terminal is in front, without taking the keys.
 *
 * What it keeps is a few dozen events in memory (a tab, a log entry, the command line with keys
 * taken out), never written down, and forgotten after twelve hours. A row's button names a row
 * of the card on show; the host only brings that tab forward and opens a screen that reads.
 */
import { app, ipcMain, powerMonitor } from "electron";
import { AWAY_AFTER_SEC, awayCard, type AwayCard, type AwayEvent } from "@wat/tools/away";
import { shouldNotify } from "./alerts";
import type { CommandEntry } from "./log";

type Host = {
  /** Settings' switch */
  on: () => boolean;
  /** wat's terminal window has the keys */
  focused: () => boolean;
  home: string;
  /** open the panel beside the terminal on the card, without taking the keys */
  show: (card: AwayCard) => void;
  /** bring the tab forward; false when it is gone */
  front: (session: string) => boolean;
  /** wat caught that failure and can open its fix */
  fixable: (entry: string) => boolean;
  fix: (entry: string) => void;
  changed: (entry: string) => void;
  /** whether an invoke came from the panel docked in wat's terminal */
  fromDock: (e: Electron.IpcMainInvokeEvent) => boolean;
};

const KEEP_MS = 12 * 3600_000;
/** back at the machine but not at wat: the card waits this long for wat's terminal to come forward */
const WAIT_MS = 2 * 3600_000;
const events: AwayEvent[] = [];
/** tabs whose agent is waiting on you now */
const waiting = new Set<string>();
let host: Host | null = null;
/** when the break began; null while you are here */
let leftAt: number | null = null;
let pending: { since: number; back: number } | null = null;
let rows: Map<string, AwayEvent> = new Map();
let lastCard: AwayCard | null = null;

function keep(ev: AwayEvent) {
  events.push(ev);
  while (events.length > 80 || (events.length && ev.at - events[0]!.at > KEEP_MS)) events.shift();
}

/** A command ended in tab `session`: kept when it is a job (as a finish notification counts one) or a failure wat catches. */
export function noteEnd(session: string, e: CommandEntry, catches: boolean, afterSec: number) {
  if (e.endedAt === null || e.exitCode === null || e.exitCode === 130) return;
  const job = shouldNotify(e, { notify: true, notifyAfterSec: afterSec, focused: false, visible: false });
  if (!job && !(catches && e.exitCode !== 0)) return;
  const base = { at: e.endedAt, session, entry: e.id, command: e.command, took: e.endedAt - e.startedAt, cwd: e.cwd };
  keep(e.exitCode === 0 ? { kind: "done", ...base } : { kind: "failed", ...base, exit: e.exitCode });
}

/** An agent that stopped in tab `session` left changes worth a look. */
export function noteChanged(session: string, entry: string, who: string, files: number, worth: number, cwd: string) {
  keep({ kind: "changed", at: Date.now(), session, entry, who, files, worth, cwd });
}

/** What a tab's mark says now (agent-taps.ts): waiting on you, or done with what you asked. */
export function noteTap(session: string, st: { state: string; says: { title: string; body: string } | null } | null) {
  if (st?.state === "blocked") waiting.add(session);
  else waiting.delete(session);
  if (!st?.says || (st.state !== "blocked" && st.state !== "done")) return;
  keep({ kind: st.state === "blocked" ? "asked" : "said", at: Date.now(), session, title: st.says.title, body: st.says.body });
}

function back(now: number) {
  if (leftAt === null) return;
  const since = leftAt;
  leftAt = null;
  // (the screen locked for a moment is not a break)
  if (now - since < AWAY_AFTER_SEC * 1000) return;
  pending = { since, back: now };
  show();
}

function show() {
  const h = host;
  if (!h || !pending) return;
  if (Date.now() - pending.back > WAIT_MS || !h.on()) return void (pending = null);
  if (!h.focused()) return;
  const { since, back: at } = pending;
  pending = null;
  const r = awayCard(events, { since, back: at, home: h.home, waiting: (s) => waiting.has(s), fixable: h.fixable });
  if (!r) return;
  rows = r.events;
  lastCard = r.card;
  h.show(r.card);
}

function idleSec(): number {
  try {
    return powerMonitor.getSystemIdleTime();
  } catch {
    return 0;
  }
}

export function startAway(h: Host) {
  host = h;
  // Every 15 s while you're here; every 2 s while you're away, so the card is there when you are.
  const tick = () => {
    const s = idleSec();
    if (leftAt === null && s >= AWAY_AFTER_SEC) leftAt = Date.now() - s * 1000;
    else if (leftAt !== null && s < 30) back(Date.now());
    setTimeout(tick, leftAt === null ? 15_000 : 2_000).unref();
  };
  setTimeout(tick, 15_000).unref();
  const leave = () => void (leftAt ??= Date.now());
  powerMonitor.on("lock-screen", leave);
  powerMonitor.on("suspend", leave);
  app.on("browser-window-focus", () => setTimeout(show, 300));
  ipcMain.handle("wat:away:open", (e, id: unknown) => {
    const ev = typeof id === "string" && h.fromDock(e) ? rows.get(id) : undefined;
    if (!ev || !h.front(ev.session)) return false;
    if (ev.kind === "failed" && h.fixable(ev.entry)) h.fix(ev.entry);
    else if (ev.kind === "changed") h.changed(ev.entry);
    return true;
  });
}

// (for the checks, e2e-tier2.cjs: a break can't be waited out there)
(globalThis as { __watAway?: unknown }).__watAway = {
  leave: (agoMs: number) => void (leftAt = Date.now() - agoMs),
  back: () => back(Date.now()),
  card: () => lastCard,
  events: () => events.map((e) => ({ kind: e.kind, session: e.session })),
};
