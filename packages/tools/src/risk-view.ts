/**
 * What the agent guard's screen says about a risky command: one item per risky part, in plain
 * words, from the facts read off this machine (node/risk-facts.ts). Pure: facts in, words out.
 * Names of files, branches and volumes only; never a file's contents.
 */
import { formatBytes, tildify, timeAgo } from "./format.ts";
import { redactCommand } from "./redact.ts";
import { safeVersion, type Risk, type RiskKind, type SafeVersion } from "./risk.ts";

export type Where = "repo" | "home" | "outside" | "is-home" | "is-root" | "is-repo" | "system" | "unknown";
export type PathFacts = {
  /** as typed on the command line */
  shown: string;
  /** the whole path; null when only running it would say (`$DIR`) */
  path: string | null;
  kind: "dir" | "file" | "link" | "missing" | "unknown";
  /** files and folders inside, and their size; `partial` when wat stopped counting (too many, or too slow) */
  entries: number;
  bytes: number;
  partial: boolean;
  where: Where;
  /** files git tracks under it, and how many of those have uncommitted changes */
  tracked: number;
  modified: number;
  /** git ignores it */
  ignored: boolean;
};

export type RiskFacts =
  | { kind: "git-force-push"; repo: string | null; branch: string | null; remote: string | null; remoteBranch: string | null; tracking: boolean; lost: number; lostSubjects: string[]; ahead: number; fetchedAt: string | null; /** the remote branch's commit as this clone last fetched it (short sha) */ remoteTip?: string | null }
  | { kind: "git-reset-hard"; repo: string | null; branch: string | null; files: string[]; count: number; untracked: number; commits: number; commitSubjects: string[] }
  | { kind: "git-discard"; repo: string | null; files: string[]; count: number }
  | { kind: "git-clean"; repo: string | null; would: string[]; count: number }
  | { kind: "rm-recursive" | "chmod-recursive"; repo: string | null; paths: PathFacts[]; more: number }
  | { kind: "docker-prune"; available: boolean; containers: string[]; images: number; volumes: string[]; networks: number }
  | { kind: "docker-volume-rm"; available: boolean; volumes: { name: string; exists: boolean; usedBy: string[] }[] }
  | { kind: "compose-down-volumes"; available: boolean; volumes: string[]; containers: string[] }
  | { kind: "pipe-to-shell" | "sql-drop" | "dd-device" | "format-disk" };

export type Stakes = "low" | "medium" | "high";
export type GuardFact = { label: string; value: string; code?: boolean; tone?: "bad" | "good" | "plain" };
export type GuardItem = {
  kind: RiskKind;
  /** the risky part of the line, as typed */
  segment: string;
  title: string;
  /** completes "it would …" (the deny reason the agent reads is built from it) */
  would: string;
  stakes: Stakes;
  facts: GuardFact[];
  /** names of what would go: commits, files, folders, volumes */
  list?: { label: string; items: string[]; more: number };
  /** what the screen draws for it, where there is something to draw */
  picture?: GuardPicture;
  notes: string[];
};
/**
 * The drawing beside an item: counts and names only, the same ones the words give.
 *  commits: the remote's branch with the commits a force push would drop, and yours that would go up
 *  files:   uncommitted or untracked files that would go
 *  folders: what an rm -rf names, each with its size
 *  script:  a script fetched from a host and run unseen
 */
export type GuardPicture =
  | { kind: "commits"; there: string; lost: number; ahead: number }
  | { kind: "files"; verb: "discard" | "delete"; names: string[]; total: number }
  | { kind: "folders"; folders: { name: string; size: string; stakes: Stakes }[]; more: number }
  | { kind: "script"; host: string; shell: string; root: boolean };

export type GuardView = {
  id: string;
  /** the whole command, secrets redacted */
  command: string;
  /** where it would run, from home */
  cwd: string;
  /** who is asking: "Claude Code", or "an agent" */
  agent: string;
  items: GuardItem[];
  safe: SafeVersion | null;
  stakes: Stakes;
  /** seconds until wat hands the question back to the agent's own prompt */
  timeoutSec: number;
};

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const LIST = 8;
const listOf = (label: string, all: string[], total = all.length) => (all.length ? { label, items: all.slice(0, LIST), more: Math.max(0, total - Math.min(all.length, LIST)) } : undefined);

const WHERE: Record<Where, string> = {
  repo: "inside this repo",
  home: "in your home folder",
  outside: "outside your home folder",
  "is-home": "your home folder itself",
  "is-root": "the whole disk",
  "is-repo": "the whole repo",
  system: "a system folder",
  unknown: "",
};

function pathLine(p: PathFacts): string {
  if (p.kind === "unknown") return "wat can't tell what this is until it runs";
  if (p.kind === "missing") return "not there";
  const size = p.kind === "dir" ? `${p.partial ? "at least " : ""}${n(p.entries, "file")}, ${p.partial ? "over " : ""}${formatBytes(p.bytes)}` : formatBytes(p.bytes);
  const git = p.where !== "repo" && p.where !== "is-repo" ? "" : p.tracked ? `${n(p.tracked, "tracked file")}${p.modified ? `, ${p.modified} with uncommitted changes` : ""}` : p.ignored ? "ignored by git" : "not tracked by git";
  return [size, WHERE[p.where], git].filter(Boolean).join(" · ");
}
function pathStakes(p: PathFacts): Stakes {
  if (p.kind === "missing") return "low";
  if (p.kind === "unknown" || p.where === "unknown") return "medium";
  if (p.where === "is-home" || p.where === "is-root" || p.where === "system" || p.where === "is-repo") return "high";
  if (p.where === "repo") return p.tracked ? (p.modified ? "high" : "medium") : p.ignored ? "low" : "medium";
  return p.where === "outside" ? "high" : "medium";
}
const worst = (all: Stakes[]): Stakes => (all.includes("high") ? "high" : all.includes("medium") ? "medium" : "low");

const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
/** What to draw for a risky part; undefined where words say it all, or nothing was read. */
export function pictureOf(r: Risk, f: RiskFacts | null): GuardPicture | undefined {
  if (!f) return r.kind === "pipe-to-shell" && r.host ? { kind: "script", host: r.host, shell: r.shell, root: r.sudo } : undefined;
  switch (f.kind) {
    case "git-force-push":
      return f.tracking && f.remote && f.remoteBranch ? { kind: "commits", there: `${f.remote}/${f.remoteBranch}`, lost: f.lost, ahead: f.ahead } : undefined;
    case "git-reset-hard":
    case "git-discard":
      return f.count ? { kind: "files", verb: "discard", names: f.files.slice(0, 4).map(base), total: f.count } : undefined;
    case "git-clean":
      return f.count ? { kind: "files", verb: "delete", names: f.would.slice(0, 4).map(base), total: f.count } : undefined;
    case "rm-recursive": {
      const there = f.paths.filter((p) => p.kind !== "missing" && p.kind !== "unknown");
      if (!there.length) return undefined;
      return { kind: "folders", folders: there.slice(0, 3).map((p) => ({ name: base(p.shown), size: `${p.partial ? "over " : ""}${formatBytes(p.bytes)}`, stakes: pathStakes(p) })), more: there.length - Math.min(3, there.length) + f.more };
    }
    case "pipe-to-shell":
      return r.kind === "pipe-to-shell" && r.host ? { kind: "script", host: r.host, shell: r.shell, root: r.sudo } : undefined;
    default:
      return undefined;
  }
}

/** One risky part and what was read about it, in words. `facts` may be missing (it couldn't be read in time). */
export function describeRisk(r: Risk, f: RiskFacts | null, o: { home?: string; now?: number } = {}): GuardItem {
  const tilde = (p: string) => tildify(p, o.home);
  const sudo: GuardFact[] = r.sudo ? [{ label: "Runs as", value: "root (sudo)", tone: "bad" }] : [];
  const where: GuardFact[] = r.dir ? [{ label: "In", value: r.dir, code: true }] : [];
  const picture = pictureOf(r, f);
  const item = (x: Omit<GuardItem, "kind" | "segment">): GuardItem => ({ kind: r.kind, segment: r.segment.trim(), ...x, facts: [...x.facts, ...where, ...sudo], ...(picture ? { picture } : {}) });

  switch (r.kind) {
    case "git-force-push": {
      const g = f?.kind === "git-force-push" ? f : null;
      const target = g?.remote && g.remoteBranch ? `${g.remote}/${g.remoteBranch}` : r.mirror ? `every branch on ${g?.remote ?? r.remote ?? "the remote"}` : (g?.remote ?? r.remote ?? "the remote");
      const fetched = g?.fetchedAt ? timeAgo(g.fetchedAt, o.now) : null;
      const facts: GuardFact[] = [];
      if (g?.remote) facts.push({ label: "Remote", value: g.remote, code: true });
      if (g?.remoteBranch) facts.push({ label: "Branch", value: g.remoteBranch, code: true });
      if (g?.tracking) {
        facts.push({ label: "Commits there it would drop", value: String(g.lost), tone: g.lost ? "bad" : "good" });
        facts.push({ label: "Your commits it would push", value: String(g.ahead) });
      }
      facts.push({ label: "As of", value: fetched ? `your last fetch, ${fetched}` : "what this clone last saw" });
      const notes = ["wat did not fetch: this is what your clone knew of the remote. Someone may have pushed since."];
      if (g && !g.tracking) notes.unshift(`This clone has no record of ${target}, so wat can't count what would be lost.`);
      if (r.mirror) notes.unshift("--mirror overwrites every branch and tag there, and deletes the ones you don't have.");
      const would = !g?.tracking
        ? `overwrite ${target}, and wat can't see what is there`
        : g.lost
          ? `overwrite ${target} and drop ${n(g.lost, "commit")} that ${g.lost === 1 ? "is" : "are"} only there`
          : `overwrite ${target} (nothing there you don't have, as of your last fetch)`;
      return item({ title: `Force push to ${target}`, would, stakes: !g?.tracking || g.lost || r.mirror ? "high" : "medium", facts, list: g ? listOf("Commits it would drop", g.lostSubjects, g.lost) : undefined, notes });
    }
    case "git-reset-hard": {
      const g = f?.kind === "git-reset-hard" ? f : null;
      const target = r.target && !/^HEAD$/i.test(r.target) ? r.target : null;
      if (!g) return item({ title: "Reset --hard", would: "discard every uncommitted change to tracked files", stakes: "high", facts: [], notes: ["wat couldn't read this repo in time, so it can't say which files."] });
      const parts = [g.count ? `discard uncommitted changes in ${n(g.count, "file")}` : "", g.commits ? `drop ${n(g.commits, "commit")} from ${g.branch ?? "this branch"}` : ""].filter(Boolean);
      const facts: GuardFact[] = [{ label: "Files with uncommitted changes", value: String(g.count), tone: g.count ? "bad" : "good" }];
      if (target) facts.push({ label: "Resets to", value: target, code: true }, { label: "Commits it would take off the branch", value: String(g.commits), tone: g.commits ? "bad" : "good" });
      const notes: string[] = [];
      if (g.untracked) notes.push(`${n(g.untracked, "untracked file")} would stay: reset doesn't touch them.`);
      if (g.commits) notes.push("Those commits stay in the reflog for a while (git reflog), but no branch would point at them.");
      return item({
        title: target ? `Reset --hard to ${target}` : "Reset --hard",
        would: parts.length ? parts.join(" and ") : "change nothing: the working tree is clean",
        stakes: g.count ? "high" : g.commits ? "medium" : "low",
        facts,
        list: listOf("Changes it would discard", g.files, g.count) ?? listOf("Commits it would take off", g.commitSubjects, g.commits),
        notes,
      });
    }
    case "git-discard": {
      const g = f?.kind === "git-discard" ? f : null;
      const scope = r.everything ? "the whole working tree" : r.paths.map((p) => p.value).join(", ");
      if (!g) return item({ title: `Discard changes in ${scope}`, would: `discard uncommitted changes in ${scope}`, stakes: "high", facts: [], notes: ["wat couldn't read this repo in time, so it can't say which files."] });
      return item({
        title: g.count ? `Discard changes in ${n(g.count, "file")}` : "Nothing to discard",
        would: g.count ? `discard uncommitted changes in ${n(g.count, "file")}` : "change nothing: those files have no uncommitted changes",
        stakes: g.count ? "high" : "low",
        facts: [{ label: "Files with uncommitted changes", value: String(g.count), tone: g.count ? "bad" : "good" }, ...(r.source ? [{ label: "Replaced with", value: r.source, code: true }] : [])],
        list: listOf("Changes it would discard", g.files, g.count),
        notes: g.count ? ["git keeps no copy of uncommitted changes: once discarded they are gone."] : [],
      });
    }
    case "git-clean": {
      const g = f?.kind === "git-clean" ? f : null;
      const what = r.ignored === "only" ? "ignored files" : r.ignored === "also" ? "untracked and ignored files" : "untracked files";
      if (!g) return item({ title: `Clean out ${what}`, would: `delete ${what}${r.dirs ? " and folders" : ""}`, stakes: "high", facts: [], notes: ["wat couldn't read this repo in time, so it can't say which."] });
      return item({
        title: g.count ? `Delete ${n(g.count, "untracked item")}` : "Nothing to clean",
        would: g.count ? `delete ${n(g.count, r.dirs ? "untracked file or folder" : "untracked file", r.dirs ? "untracked files and folders" : "untracked files")}` : "delete nothing: there is nothing untracked to remove",
        stakes: g.count ? (r.ignored === "only" ? "medium" : "high") : "low",
        facts: [{ label: "It would remove", value: n(g.count, "item"), tone: g.count ? "bad" : "good" }, ...(r.ignored !== "no" ? [{ label: "Including", value: "what .gitignore ignores (builds, .env files)", tone: "bad" as const }] : [])],
        list: listOf("It would delete", g.would, g.count),
        notes: g.count ? ["These were never committed, so git can't bring them back. They are deleted, not moved to the Trash."] : [],
      });
    }
    case "rm-recursive":
    case "chmod-recursive": {
      const g = f && (f.kind === "rm-recursive" || f.kind === "chmod-recursive") ? f : null;
      const rm = r.kind === "rm-recursive";
      const names = r.paths.map((p) => p.value);
      const shown = names.length ? names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "") : "whatever the pipe names";
      const verb = rm ? "delete" : `change ${r.program === "chmod" ? "permissions" : r.program === "chown" ? "the owner" : "the group"} (${r.change}) on everything under`;
      const paths = g?.paths ?? [];
      const stakes = !rm ? "high" : paths.length ? worst(paths.map(pathStakes)) : "medium";
      const there = paths.filter((p) => p.kind !== "missing" && p.kind !== "unknown");
      const entries = there.reduce((a, p) => a + (p.kind === "dir" ? p.entries : 1), 0);
      const bytes = there.reduce((a, p) => a + p.bytes, 0);
      const partial = there.some((p) => p.partial);
      const total = there.length ? ` (${partial ? "at least " : ""}${n(entries, "file")}${rm ? `, ${partial ? "over " : ""}${formatBytes(bytes)}` : ""})` : "";
      const notes: string[] = [];
      if (rm && r.via === "find") notes.push("find deletes what it matches under these folders; wat counted everything in them.");
      if (rm && r.via === "xargs") notes.push("The paths come down a pipe, so wat can't see them before it runs.");
      if (rm && paths.length && stakes === "low") notes.push(paths.every((p) => p.kind === "missing") ? "Low stakes: nothing is there to delete." : "Low stakes: git ignores it and tracks nothing in it. It can be built or installed again.");
      else if (rm) notes.push("rm deletes for good: nothing goes to the Trash.");
      if (!rm) notes.push("Changing permissions or owners across a whole tree is hard to put back: there is no record of what each file had.");
      if (g?.more) notes.push(`And ${n(g.more, "more path")} wat didn't look at.`);
      return item({
        title: rm ? `Delete ${shown}` : `${r.program} -R on ${shown}`,
        would: `${verb} ${shown}${total}${rm && stakes === "low" && there.length ? ", which git ignores" : ""}`,
        stakes,
        facts: paths.slice(0, 6).map((p) => ({ label: p.shown, value: pathLine(p), tone: pathStakes(p) === "high" ? ("bad" as const) : pathStakes(p) === "low" ? ("good" as const) : ("plain" as const) })),
        notes,
      });
    }
    case "pipe-to-shell": {
      const host = r.host ?? "the network";
      const facts: GuardFact[] = [];
      if (r.url) facts.push({ label: "From", value: r.url, code: true });
      if (r.host) facts.push({ label: "Host", value: r.host, code: true });
      facts.push({ label: "Run by", value: r.shell, code: true });
      if (r.secure === false) facts.push({ label: "Connection", value: "http, not encrypted: anyone on the way can change it", tone: "bad" });
      return item({
        title: `Run a script from ${host}, unseen`,
        would: `run whatever ${r.url ?? host} sends back${r.sudo ? ", as root" : ""}, without anyone reading it first`,
        stakes: "high",
        facts,
        notes: ["The script is fetched and run in one go: nobody, not you and not the agent, sees it first. wat did not fetch it."],
      });
    }
    case "docker-prune": {
      const g = f?.kind === "docker-prune" ? f : null;
      const scope = r.scope === "system" ? "everything Docker isn't using" : `unused ${r.scope === "builder" ? "build cache" : `${r.scope}s`}`;
      if (!g?.available) return item({ title: `Prune ${scope}`, would: `remove ${scope}${r.volumes && r.scope === "system" ? ", volumes included" : ""}`, stakes: r.volumes ? "high" : "medium", facts: [], notes: ["Docker isn't answering, so wat can't list what would go."] });
      const parts = [g.containers.length ? n(g.containers.length, "stopped container") : "", g.images ? n(g.images, r.all ? "unused image" : "dangling image") : "", r.volumes && g.volumes.length ? n(g.volumes.length, "volume") : "", g.networks ? n(g.networks, "unused network") : ""].filter(Boolean);
      return item({
        title: `Prune ${scope}`,
        would: parts.length ? `remove ${parts.join(", ")}` : "remove nothing: Docker has nothing unused",
        stakes: r.volumes && g.volumes.length ? "high" : parts.length ? "medium" : "low",
        facts: [
          { label: "Stopped containers", value: String(g.containers.length) },
          { label: r.all ? "Images no container uses" : "Dangling images", value: String(g.images) },
          ...(r.volumes ? [{ label: "Volumes nothing uses", value: String(g.volumes.length), tone: g.volumes.length ? ("bad" as const) : ("good" as const) }] : []),
        ],
        list: r.volumes ? listOf("Volumes it would delete", g.volumes) : listOf("Containers it would remove", g.containers),
        notes: r.volumes && g.volumes.length ? ["A volume holds data (a database's files). Deleted volumes can't be brought back."] : [],
      });
    }
    case "docker-volume-rm": {
      const g = f?.kind === "docker-volume-rm" ? f : null;
      const used = g?.volumes.filter((v) => v.usedBy.length) ?? [];
      return item({
        title: `Delete ${n(r.names.length, "Docker volume")}`,
        would: `delete the Docker ${r.names.length === 1 ? "volume" : "volumes"} ${r.names.join(", ")} and the data in ${r.names.length === 1 ? "it" : "them"}`,
        stakes: "high",
        facts: (g?.volumes ?? []).slice(0, 6).map((v) => ({ label: v.name, value: !v.exists ? "not there" : v.usedBy.length ? `used by ${v.usedBy.join(", ")}` : "no container uses it", code: false, tone: v.exists ? ("bad" as const) : ("good" as const) })),
        notes: [g?.available === false ? "Docker isn't answering, so wat can't say what is in them." : "A deleted volume can't be brought back.", ...(used.length ? ["Docker refuses to delete a volume a container still uses, unless it is forced."] : [])],
      });
    }
    case "compose-down-volumes": {
      const g = f?.kind === "compose-down-volumes" ? f : null;
      return item({
        title: "Stop the project and delete its volumes",
        would: g?.volumes.length ? `stop the compose project and delete ${n(g.volumes.length, "volume")} with ${g.volumes.length === 1 ? "its" : "their"} data` : "stop the compose project and delete its volumes with their data",
        stakes: "high",
        facts: g?.available ? [{ label: "Containers it stops", value: String(g.containers.length) }, { label: "Volumes it deletes", value: String(g.volumes.length), tone: g.volumes.length ? "bad" : "good" }] : [],
        list: g ? listOf("Volumes it would delete", g.volumes) : undefined,
        notes: [g?.available === false ? "Docker isn't answering, so wat can't list the volumes." : "-v deletes the named volumes too: a database in one loses its data."],
      });
    }
    case "sql-drop":
      return item({
        title: `${r.what}${r.name ? ` ${r.name}` : ""}`,
        would: `run ${r.what}${r.name ? ` on ${r.name}` : ""} through ${r.client}: ${r.what === "TRUNCATE" ? "every row in it is gone" : "it and its data are gone"}`,
        stakes: "high",
        facts: [{ label: "Statement", value: r.statement, code: true }, { label: "Through", value: r.client, code: true }],
        notes: ["wat can't see the database, so it can't say how much is in it. Without a backup there is no undo."],
      });
    case "dd-device":
      return item({ title: `Overwrite ${r.device}`, would: `write straight over the device ${r.device}: whatever is on it is gone`, stakes: "high", facts: [{ label: "Device", value: r.device, code: true }], notes: ["dd doesn't ask and doesn't check it is the disk you meant."] });
    case "format-disk":
      return item({ title: `Format ${r.device ?? "a disk"}`, would: `format ${r.device ?? "a disk"} with ${r.program}: whatever is on it is gone`, stakes: "high", facts: [{ label: "With", value: r.program, code: true }, ...(r.device ? [{ label: "Device", value: r.device, code: true }] : [])], notes: ["A new filesystem replaces what was there."] });
  }
  void tilde;
}

/**
 * `what_if`'s answer: what a command would do, from the facts read about each risky part (the
 * real machine's, or the demo machine's). What is shown never carries a secret typed on the line;
 * `safe.run` is the safer line exactly as it would be typed, for Copy.
 */
export function whatIfView(o: { command: string; cwd: string; repo: string | null; risks: Risk[]; facts: (RiskFacts | null)[]; home?: string; now?: number }) {
  const items = o.risks.map((r, i) => {
    const item = describeRisk(r, o.facts[i] ?? null, { home: o.home, now: o.now });
    return { ...item, segment: redactCommand(item.segment).text, picture: item.picture as Record<string, unknown> | undefined };
  });
  // `wat trash --` for an rm -rf: the person asking has wat on their PATH (they just typed it)
  const safer = safeVersion(o.command, o.risks, { wat: "wat", facts: o.facts });
  return {
    command: redactCommand(o.command).text,
    cwd: o.cwd,
    repo: o.repo ?? "",
    items,
    safe: safer ? { ...safer, command: redactCommand(safer.command).text, run: safer.command } : null,
    stakes: items.length ? worst(items.map((i) => i.stakes)) : ("none" as const),
  };
}

/** The whole question, ready for the screen. */
export function guardView(o: { id: string; command: string; cwd: string; agent: string; risks: Risk[]; facts: (RiskFacts | null)[]; safe: SafeVersion | null; timeoutSec: number; home?: string; now?: number }): GuardView {
  const items = o.risks.map((r, i) => describeRisk(r, o.facts[i] ?? null, { home: o.home, now: o.now }));
  return { id: o.id, command: o.command, cwd: tildify(o.cwd, o.home), agent: o.agent, items, safe: o.safe, stakes: worst(items.map((i) => i.stakes)), timeoutSec: o.timeoutSec };
}

export type GuardChoice = "allow" | "deny" | "safe";
/** What the agent is told. `ask`: wat has no answer, and the agent's own permission prompt decides. */
export type GuardAnswer = { decision: "allow" | "deny" | "ask"; reason: string; safe?: string };

/** The answer for the agent, from what the person clicked. Never "allow" for anything but a click on Allow. */
export function guardAnswer(view: Pick<GuardView, "items" | "safe">, choice: GuardChoice): GuardAnswer {
  const would = view.items.map((i) => i.would).join("; ");
  if (choice === "allow") return { decision: "allow", reason: "The user allowed this one command in wat." };
  if (choice === "safe" && view.safe) return { decision: "deny", reason: `The user chose the safe version in wat. Don't run the original; run this instead: ${view.safe.command}`, safe: view.safe.command };
  return { decision: "deny", reason: `The user denied this in wat: it would ${would}.` };
}
/** No click: wat hands the question back. */
export const guardUnanswered = (why: "timeout" | "closed" | "error" | "busy", sec?: number): GuardAnswer => ({
  decision: "ask",
  reason:
    why === "timeout" ? `wat showed this to the user and got no answer in ${sec ?? 60} s, so it is asked here instead.` : why === "closed" ? "wat's panel was closed without an answer, so it is asked here instead." : why === "busy" ? "wat is already asking about another command, so this one is asked here instead." : "wat couldn't show this, so it is asked here instead.",
});

/** The JSON a Claude Code PreToolUse hook prints (exit 0). */
export function claudeHookOutput(a: GuardAnswer): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: a.decision, permissionDecisionReason: a.reason } });
}
