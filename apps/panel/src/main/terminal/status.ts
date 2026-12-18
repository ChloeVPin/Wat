/**
 * What a program in a tab says about itself: working, waiting on you, done. Three ways in.
 *
 * - OSC 7501, the program status protocol (https://www.superlogical.com/rex/docs/build/program-status,
 *   rev 0.4). Claude Code speaks it (2.1.295 and later) once the terminal answers its query, with
 *   nothing to turn on. A tab holds a record per id; a report replaces its record whole.
 * - OSC 9 (`9;text`) and OSC 777 (`777;notify;title;body`): a program asking for a notification.
 *   Codex sends OSC 9 when it wants you. `9;4;...` and other `9;<digits>;` forms are progress, not
 *   a notification, and are left alone.
 * - The bell, only while a known coding agent runs in the tab (agentrun.ts): Codex rings it where it
 *   can't tell OSC 9 will be heard.
 *
 * A tab where a program said 7501 once is told by 7501 alone from then on: its bells and OSC 9 are
 * the same news again.
 *
 * (Rules only, no Electron: index.ts and window.ts show the result.)
 */

export type StatusState = "idle" | "working" | "done" | "blocked" | "error";
export type StatusKind = "permission" | "question" | "auth";
export type StatusReport = {
  state: StatusState | "clear";
  /** "" is the root record */
  id: string;
  kind: StatusKind | null;
  app: string | null;
  title: string | null;
  msg: string | null;
  progress: number | null;
};
export type StatusRecord = Omit<StatusReport, "state"> & { state: StatusState; at: number };

const STATES = ["idle", "working", "done", "blocked", "error"] as const;
const KINDS = ["permission", "question", "auth"] as const;
/** What wat answers `OSC 7501 ; ? ST` with: the only bytes the protocol ever writes back. */
export const STATUS_REPLY = `\x1b]7501;?:states=${STATES.join(",")}:kinds=${KINDS.join(",")}\x1b\\`;

/** Limits from the spec: the whole sequence, a key, title and msg (encoded and decoded), app, id. */
const MAX_BODY = 4096;
const MAX_KEY = 16;
const MAX_TITLE = [256, 192] as const;
const MAX_MSG = [2732, 2048] as const;
const APP = /^[A-Za-z0-9_.+-]{1,32}$/;
const SEGMENT = /^[A-Za-z0-9_.+-]{1,32}$/;
const VALUE = /^[A-Za-z0-9_.,+/=-]*$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Records one tab keeps (the spec asks for at least 64): past this the stalest goes. */
export const MAX_RECORDS = 64;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** base64 → text; null if it doesn't decode, isn't UTF-8, or holds a control character. */
function text64(v: string, [enc, dec]: readonly [number, number]): string | null {
  if (v.length > enc || !B64.test(v) || v.replace(/=+$/, "").length % 4 === 1) return null;
  const bytes = Buffer.from(v, "base64");
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return [...s].length > dec || CONTROL.test(s) ? null : s;
}

/**
 * The body of an OSC 7501 after `7501;`: "query", a report, or null when it is to be ignored
 * (no state, a state this terminal doesn't know, a bad id, a broken limit, base64 that doesn't
 * decode). A malformed pair is skipped and the rest applies, as the spec says.
 */
export function parseStatus(body: string): StatusReport | "query" | null {
  if (body === "?") return "query";
  if (body.length > MAX_BODY) return null;
  const pairs = new Map<string, string>();
  for (const raw of body.split(":")) {
    const eq = raw.indexOf("=");
    if (eq <= 0) continue;
    const key = raw.slice(0, eq).trim();
    const value = raw.slice(eq + 1).trim();
    // (an id it can't read would land the report on another record: the report goes, not just the pair)
    if (key === "id" && !VALUE.test(value)) return null;
    if (!/^[a-z]+$/.test(key) || key.length > MAX_KEY || !VALUE.test(value)) continue;
    pairs.set(key, value);
  }
  const state = pairs.get("state");
  if (state !== "clear" && !(STATES as readonly string[]).includes(state ?? "")) return null;
  const id = pairs.get("id") ?? "";
  if (id && (id.length > 128 || id.split("/").length > 8 || !id.split("/").every((s) => SEGMENT.test(s)))) return null;
  const decode = (key: "title" | "msg") => {
    const v = pairs.get(key);
    if (v === undefined || v === "") return { ok: true, text: null };
    const t = text64(v, key === "title" ? MAX_TITLE : MAX_MSG);
    return { ok: t !== null, text: t };
  };
  const title = decode("title");
  const msg = decode("msg");
  if (!title.ok || !msg.ok) return null;
  const kind = pairs.get("kind");
  const progress = pairs.get("progress");
  const app = pairs.get("app");
  return {
    state: state as StatusReport["state"],
    id,
    kind: state === "blocked" && (KINDS as readonly string[]).includes(kind ?? "") ? (kind as StatusKind) : null,
    app: app && APP.test(app) ? app : null,
    title: title.text,
    msg: msg.text,
    progress: (state === "working" || state === "blocked") && progress && /^\d{1,3}$/.test(progress) && Number(progress) <= 100 ? Number(progress) : null,
  };
}

/** A notification a program asked for: OSC 9 or OSC 777 (body without the number), or null. */
export function parseNotify(code: "9" | "777", body: string): { title: string; body: string } | null {
  const clean = (s: string, max: number) => {
    // eslint-disable-next-line no-control-regex
    const t = s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
  };
  if (code === "9") {
    // ConEmu's progress (9;4;st;pr) and the other 9;<number>; forms are not notifications
    if (/^\d+(;|$)/.test(body)) return null;
    const t = clean(body, 200);
    return t ? { title: "", body: t } : null;
  }
  const [what, title = "", ...rest] = body.split(";");
  if (what !== "notify") return null;
  const t = clean(title, 100);
  const b = clean(rest.join(";"), 200);
  return t || b ? { title: t, body: b } : null;
}

/** What a tab shows: the most pressing record (waiting on you, then failed, then done, then working). */
export type TabStatus = { state: "blocked" | "error" | "done" | "working"; kind: StatusKind | null; app: string | null; title: string | null; msg: string | null };
const RANK: Record<StatusState, number> = { blocked: 4, error: 3, done: 2, working: 1, idle: 0 };

/** One tab's records, as the spec keeps them. */
export class StatusBoard {
  private readonly records = new Map<string, StatusRecord>();
  /** a program in this tab spoke 7501: bells and OSC 9 here are the same news again */
  spoke = false;
  constructor(private readonly now: () => number = Date.now) {}

  /** Apply a report. True when what the tab shows may have changed. */
  apply(r: StatusReport): boolean {
    this.spoke = true;
    if (r.state === "clear") {
      if (!r.id) {
        const had = this.records.size > 0;
        this.records.clear();
        return had;
      }
      let gone = false;
      for (const id of [...this.records.keys()]) if (id === r.id || id.startsWith(`${r.id}/`)) gone = this.records.delete(id) || gone;
      return gone;
    }
    this.records.delete(r.id);
    this.records.set(r.id, { ...r, state: r.state, at: this.now() });
    while (this.records.size > MAX_RECORDS) this.records.delete(this.records.keys().next().value!);
    return true;
  }

  /** A new prompt, or the program in the tab ended: working, blocked and idle go; done and error stay. */
  settle(): boolean {
    let changed = false;
    for (const [id, r] of this.records) if (r.state === "working" || r.state === "blocked" || r.state === "idle") changed = this.records.delete(id) || changed;
    return changed;
  }

  /** The person looked at the tab: done and error have been seen. */
  seen(): boolean {
    let changed = false;
    for (const [id, r] of this.records) if (r.state === "done" || r.state === "error") changed = this.records.delete(id) || changed;
    return changed;
  }

  /** A bell or an OSC 9 from an agent in a tab that never spoke 7501: it wants you, as a done record would. */
  tap(app: string | null, msg: string | null): boolean {
    if (this.spoke) return false;
    this.records.delete("\0tap");
    this.records.set("\0tap", { id: "\0tap", state: "done", kind: null, app, title: null, msg, progress: null, at: this.now() });
    return true;
  }

  show(): TabStatus | null {
    let best: StatusRecord | null = null;
    for (const r of this.records.values()) if (RANK[r.state] > 0 && (!best || RANK[r.state] > RANK[best.state] || (RANK[r.state] === RANK[best.state] && r.at >= best.at))) best = r;
    return best ? { state: best.state as TabStatus["state"], kind: best.kind, app: best.app, title: best.title, msg: best.msg } : null;
  }
}

/** `claude-code` → "Claude Code"; an app wat doesn't know keeps its own name. */
export function appName(app: string | null, fallback: string | null = null): string | null {
  const known: Record<string, string> = { "claude-code": "Claude Code", claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", "gemini-cli": "Gemini CLI", opencode: "OpenCode", copilot: "Copilot CLI", aider: "Aider", amp: "Amp", goose: "Goose", cursor: "Cursor", "cursor-agent": "Cursor" };
  return (app && known[app.toLowerCase()]) || app || fallback;
}

/** What the tab's tooltip and the notification say. null: nothing worth a notification (working). */
export function statusWords(s: TabStatus, who: string | null): { title: string; body: string } | null {
  const name = appName(s.app, who) ?? "A program";
  const what = s.msg ?? s.title ?? "";
  switch (s.state) {
    case "blocked":
      return { title: `${name} ${s.kind === "question" ? "has a question" : s.kind === "auth" ? "needs you to sign in" : s.kind === "permission" ? "is asking to go on" : "is waiting on you"}`, body: what };
    case "done":
      return { title: `${name} is done`, body: what };
    case "error":
      return { title: `${name} stopped with an error`, body: what };
    default:
      return null;
  }
}
