/**
 * "wat 0.1.7 is out": once a day wat asks GitHub for its newest release, and when that is newer
 * than the running app, wat's terminal shows one quiet line with a link to the release's page.
 * Installing it stays yours: the note stops at the link.
 *
 * This file decides (where to ask, whether it is time, what came back, what to show). It does no
 * I/O: update-fetch.ts makes the one request, update-run.ts keeps the file and the timer.
 */

/** The one place wat asks, with no key and nothing of yours: the newest release of wat. */
export const RELEASES_API = "https://api.github.com/repos/ChloeVPin/Wat/releases/latest";
/** A version's page: what's new in it, and its downloads. Built from the version number alone. */
export const releasePage = (version: string) => `https://github.com/ChloeVPin/Wat/releases/tag/v${version}`;
export const DAY = 24 * 60 * 60 * 1000;
/** The longest "what's new" line kept from a release's notes. */
const SUMMARY_MAX = 90;

/** What ~/.wat/update.json keeps between launches. */
export type UpdateState = {
  /** when wat last asked (ms), whatever came of it; null: never */
  asked: number | null;
  /** the newest release the last good answer named */
  latest: { version: string; summary: string } | null;
  /** the newest version whose note was put away (×): it, and anything older, stay quiet */
  dismissed: string | null;
};
/** What the terminal's top band shows. */
export type UpdateNote = { version: string; url: string; summary: string };

type Parsed = { core: [number, number, number]; pre: boolean };
/** `v0.1.6` or `0.1.6`, with a prerelease or build part (`-beta.1`, `+abc`) noted; anything else null. */
function parse(v: unknown): Parsed | null {
  if (typeof v !== "string") return null;
  const m = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})([-+][0-9A-Za-z.+-]*)?$/.exec(v.trim());
  return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: !!m[4]?.startsWith("-") } : null;
}

/** A release's version as wat shows it (`0.1.7`): only a plain x.y.z tag, never a prerelease. */
export function versionOf(tag: unknown): string | null {
  const m = typeof tag === "string" ? /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(tag.trim()) : null;
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null;
}

/** Whether `a` is a newer version than `b`. One that can't be read is never newer; 0.2.0 is newer than 0.2.0-beta.1. */
export function newer(a: string, b: string): boolean {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! > y.core[i]!;
  return !x.pre && y.pre;
}

/**
 * Where this copy of wat asks, or null for nowhere. `WAT_UPDATE_CHECK=0` turns it off;
 * `WAT_UPDATE_URL` (http or https) names another place to ask, for the checks' own fake release.
 * A copy run from a checkout (unpackaged: development, the e2e, CI) asks only where
 * `WAT_UPDATE_URL` says, so no check ever reaches api.github.com by accident.
 */
export function updateSource(env: Record<string, string | undefined>, packaged: boolean): string | null {
  if (env.WAT_UPDATE_CHECK === "0") return null;
  const custom = env.WAT_UPDATE_URL?.trim();
  if (custom) {
    try {
      const u = new URL(custom);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
    } catch {
      return null;
    }
  }
  return packaged ? RELEASES_API : null;
}

/** The file's state, every field checked (a hand-edited or broken file is a fresh start). */
export function stateOf(json: unknown): UpdateState {
  const o = (json && typeof json === "object" && !Array.isArray(json) ? json : {}) as Record<string, unknown>;
  const asked = typeof o.asked === "number" && Number.isFinite(o.asked) && o.asked > 0 ? o.asked : null;
  const l = (o.latest && typeof o.latest === "object" ? o.latest : {}) as Record<string, unknown>;
  const version = versionOf(l.version);
  const latest = version ? { version, summary: typeof l.summary === "string" ? plain(l.summary) : "" } : null;
  return { asked, latest, dismissed: versionOf(o.dismissed) };
}

/** Whether to ask now: the switch is on and the last ask was a day ago or more (or is in the future: the clock went back). */
export function due(state: UpdateState, now: number, on: boolean): boolean {
  if (!on) return false;
  if (state.asked === null) return true;
  return now - state.asked >= DAY || now < state.asked;
}

/** Markdown and odd characters out, spaces squeezed, cut short: text for one line. */
function plain(s: string): string {
  const t = s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>~|]/g, "")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > SUMMARY_MAX ? t.slice(0, SUMMARY_MAX - 1).trimEnd() + "…" : t;
}

/**
 * One line about what is new, from the release: its notes' first heading ("## What's new: a
 * redesign, and what runs here" gives "a redesign, and what runs here"), else its title when that
 * says more than the tag. Plain text; "" when there is nothing to say.
 */
export function summaryOf(body: unknown, name: unknown, version: string): string {
  const heading = typeof body === "string" ? /^#{1,3}[ \t]+(.+)$/m.exec(body)?.[1] : undefined;
  const said = heading ? plain(heading).replace(/^what['’]s new\b[\s:,.\-–]*(in\s+(wat\s+)?v?[\d.]+[\s:,.\-–]*)?/i, "").trim() : "";
  if (said) return said;
  const title = typeof name === "string" ? plain(name) : "";
  return title && !new RegExp(`^(wat\\s+)?v?${version.replace(/\./g, "\\.")}$`, "i").test(title) ? title : "";
}

/** The release GitHub's answer names, or null: not an answer, a draft, a prerelease, a tag that isn't x.y.z. */
export function releaseOf(json: unknown): { version: string; summary: string } | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.draft === true || o.prerelease === true) return null;
  const version = versionOf(o.tag_name);
  return version ? { version, summary: summaryOf(o.body, o.name, version) } : null;
}

/** The state after an ask: a release the answer named is kept; a failed ask keeps what was known. */
export function afterAsk(state: UpdateState, json: unknown): UpdateState {
  const release = releaseOf(json);
  return release ? { ...state, latest: release } : state;
}

/** The state once a version's note is put away: it, and anything older, stay quiet. */
export function dismiss(state: UpdateState, version: string): UpdateState {
  const v = versionOf(version);
  if (!v || (state.dismissed && !newer(v, state.dismissed))) return state;
  return { ...state, dismissed: v };
}

/** The note to show, or none: the switch is on, the newest release is newer than this app, and its note wasn't put away. */
export function noteFor(state: UpdateState, current: string, on: boolean): UpdateNote | null {
  const l = state.latest;
  if (!on || !l || !newer(l.version, current)) return null;
  if (state.dismissed && !newer(l.version, state.dismissed)) return null;
  return { version: l.version, url: releasePage(l.version), summary: l.summary };
}
