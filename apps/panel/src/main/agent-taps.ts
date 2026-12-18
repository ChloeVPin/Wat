/**
 * Agents tap you: a tab whose program is waiting on you, or has finished, says so on its tab, and
 * with one system notification when you aren't looking at it (Settings' "Tell me when it finishes").
 * What a program said is read in terminal/status.ts (OSC 7501, OSC 9 and 777, an agent's bell);
 * here each tab keeps its records, answers the protocol's query, and tells the terminal's page.
 * The page shows the tab's mark (renderer/term-status.ts) and says when the tab has been looked at.
 *
 * The only bytes written back into a tab are the protocol's own answer to its query.
 */
import { ipcMain, Notification } from "electron";
import { agentOf } from "./terminal/agentrun";
import type { SaidEvent } from "./terminal/log";
import type { TermSession } from "./terminal/session";
import { parseNotify, parseStatus, STATUS_REPLY, StatusBoard, statusWords, type TabStatus } from "./terminal/status";

type Host = {
  /** whether the person is looking at this tab: wat's window in front, focused, on this tab */
  looking: (s: TermSession) => boolean;
  /** Settings' "Tell me when it finishes" */
  notify: () => boolean;
  /** to the terminal's page */
  tell: (session: string, status: (TabStatus & { says: { title: string; body: string } | null }) | null) => void;
  /** a notification was clicked: wat's terminal comes forward on that tab */
  front: (session: string) => void;
  /** whether a message came from wat's terminal page */
  fromTerminal: (e: Electron.IpcMainEvent) => boolean;
  session: (id: string) => TermSession | null;
};

let host: Host | null = null;
const boards = new Map<string, StatusBoard>();
/** what each tab showed last, so a notification goes out once per change */
const last = new Map<string, string>();
/** what the page was told last for each tab (a working agent reports often; the page hears changes) */
const told = new Map<string, string>();
/** when each tab last sent a notification: at most one every 10 s */
const notifiedAt = new Map<string, number>();
const live = new Set<Notification>();
/** For the checks: the notifications this run sent. */
const sent: { session: string; title: string; body: string; shown: boolean }[] = [];
(globalThis as { __watTaps?: unknown }).__watTaps = { sent: () => sent.slice(), boards: () => [...boards].map(([id, b]) => ({ id, show: b.show(), spoke: b.spoke })) };

const boardOf = (id: string) => {
  let b = boards.get(id);
  if (!b) boards.set(id, (b = new StatusBoard()));
  return b;
};
/** The coding agent running in the tab now, by its command line ("Claude Code"), or null. */
const agentIn = (s: TermSession) => {
  const cmd = s.log.current()?.command;
  return cmd ? agentOf(cmd) : null;
};

export function startAgentTaps(h: Host) {
  host = h;
  // The page: this tab has been looked at (it came to the front, or the window got the keys).
  ipcMain.on("term:status:seen", (e, id: unknown) => {
    if (!h.fromTerminal(e) || typeof id !== "string") return;
    const s = h.session(id);
    const b = boards.get(id);
    if (s && b?.seen()) update(s);
  });
}

/** What a program in tab `s` said (window.ts hears it from the tab's marks). */
export function heard(s: TermSession, ev: SaidEvent) {
  const b = boardOf(s.id);
  let changed = false;
  switch (ev.type) {
    case "status": {
      const r = parseStatus(ev.body);
      if (r === "query") {
        // (answered before the program's DA1 query is: this reaches the pty first)
        if (s.alive) s.write(STATUS_REPLY);
        return;
      }
      if (r) changed = b.apply(r);
      break;
    }
    case "notify": {
      const n = parseNotify(ev.code, ev.body);
      if (n) changed = b.tap(agentIn(s), n.title ? `${n.title}${n.body ? `: ${n.body}` : ""}` : n.body);
      break;
    }
    case "bell": {
      // a bell counts only from a coding agent: a shell's tab completion rings it too
      const who = agentIn(s);
      if (who) changed = b.tap(who, null);
      break;
    }
    case "prompt":
      changed = b.settle();
      break;
  }
  if (changed) update(s);
}

/** The tab's shell ended: its records go with it. */
export function gone(id: string) {
  boards.delete(id);
  last.delete(id);
  told.delete(id);
  notifiedAt.delete(id);
}

function update(s: TermSession) {
  const h = host;
  const b = boards.get(s.id);
  if (!h || !b) return;
  // looking right at it: a done or failed record has been seen as it came
  if (h.looking(s)) b.seen();
  const show = b.show();
  const says = show ? statusWords(show, agentIn(s)) : null;
  const tab = show ? { ...show, says } : null;
  const json = JSON.stringify(tab);
  if (told.get(s.id) !== json) h.tell(s.id, tab);
  told.set(s.id, json);
  const key = show ? `${show.state}\0${show.kind ?? ""}\0${show.msg ?? ""}` : "";
  const before = last.get(s.id) ?? "";
  last.set(s.id, key);
  if (!show || !says || key === before || h.looking(s) || !h.notify()) return;
  const now = Date.now();
  if (now - (notifiedAt.get(s.id) ?? 0) < 10_000) return;
  notifiedAt.set(s.id, now);
  notifyNow(s.id, says);
}

function notifyNow(session: string, says: { title: string; body: string }) {
  const record = { session, title: says.title, body: says.body, shown: false };
  sent.push(record);
  if (sent.length > 50) sent.shift();
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: says.title, body: says.body, silent: false });
    live.add(n);
    const done = () => live.delete(n);
    n.on("click", () => (done(), host?.front(session)));
    n.on("close", done);
    n.on("failed", done);
    n.show();
    record.shown = true;
    setTimeout(done, 10 * 60_000).unref();
  } catch {
    // no notification service on this desktop: the tab's mark still says it
  }
}

