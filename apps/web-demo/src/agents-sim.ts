/**
 * The coding agents on the demo machine, for wat show me my agents: Claude Code in api, Codex in a
 * worktree of api that changed one of the same files, Gemini CLI in landing, and two keys in api's
 * agent settings. Fixed data; nothing here runs anything. The words come from the same functions
 * the app uses (overlapsOf, keyGitWords, pageOfSite, savedBranchName), so the demo can't say what
 * the app wouldn't.
 */
import { keyGitWords, overlapsOf, pageOfSite, savedBranchName, type KeyGit } from "@wat/tools/agents";
import type { ToolOutput } from "@wat/tools/specs";

type AgentsOut = ToolOutput<"agents_list">;
type KeysOut = ToolOutput<"agent_keys">;
type Row = AgentsOut["agents"][number];
type Key = KeysOut["keys"][number];
type PortLike = { port: number; pid: number; command: string };

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, MB = 1e6;

/** One agent as the demo keeps it: what agents_list reads, with times as "how long ago". */
type Agent = Omit<Row, "startedAt" | "uptimeSec" | "lastWriteAt" | "ports" | "changedCount" | "folder" | "uncommitted" | "guard"> & {
  /** what the guard asked about today, and how long ago the last question was */
  guard?: { asked: number; stopped: number; allowed: number; handedBack: number; last: { command: string; end: "allowed" | "denied" | "safe" | "handed-back"; ago: number } };
  startedAgo: number;
  /** ms since it last wrote a file it hasn't committed; null when none */
  wroteAgo: number | null;
  /** pids of the servers it started: their ports are read from the demo's own list */
  serverPids: number[];
};

/** A key as the demo keeps it: its git state moves when the file is ignored or untracked. */
type Saved = Omit<Key, "gitWords" | "commit"> & { commitSubject: string };
/** What the demo machine has: in the sim's state, so a check can see exactly what a button changed. */
export type Crew = { agents: Agent[]; keys: Saved[]; out: Array<[string, { key: Saved; index: number }]>; saved: string[] };

/** The story's start: three agents at work, two keys in api's agent settings. */
export function crewStart(home: string, code: string): Crew {
  const api = `${code}/api`;
  const agents: Agent[] = [
    {
      id: "52114", kind: "claude", name: "Claude Code", pid: 52114, command: "claude", cwd: api,
      rssBytes: 486 * MB, processes: 7, startedBy: null, serverPids: [60233],
      repo: api, repoName: "api", project: "api", linked: false,
      branch: "feat/checkout", base: "main", ahead: 1, unpushed: 1,
      uncommittedFiles: ["src/auth/session.ts", "src/routes/checkout.ts"],
      changed: ["src/auth/session.ts", "src/routes/checkout.ts", "src/server.ts"],
      startedAgo: 1 * HOUR + 52 * MIN, wroteAgo: 3 * MIN,
      // it squashed its commit and wanted to force-push the branch: the guard gave it the lease instead
      guard: { asked: 1, stopped: 1, allowed: 0, handedBack: 0, last: { command: "git push --force origin feat/checkout", end: "safe", ago: 41 * MIN } },
    },
    {
      id: "58830", kind: "codex", name: "Codex", pid: 58830, command: "codex", cwd: `${code}/api-auth`,
      rssBytes: 212 * MB, processes: 3, startedBy: null, serverPids: [],
      repo: `${code}/api-auth`, repoName: "api-auth", project: "api", linked: true,
      branch: "codex/session-refresh", base: "main", ahead: 0, unpushed: 0,
      uncommittedFiles: ["src/auth/session.ts", "src/auth/tokens.ts", "test/auth.test.ts"],
      changed: ["src/auth/session.ts", "src/auth/tokens.ts", "test/auth.test.ts"],
      startedAgo: 38 * MIN, wroteAgo: 12 * SEC,
    },
    {
      id: "61377", kind: "gemini", name: "Gemini CLI", pid: 61377, command: "node /opt/homebrew/bin/gemini", cwd: `${code}/landing`,
      rssBytes: 158 * MB, processes: 2, startedBy: null, serverPids: [],
      repo: `${code}/landing`, repoName: "landing", project: "landing", linked: false,
      branch: "main", base: "origin/main", ahead: 0, unpushed: 0,
      uncommittedFiles: ["app/page.tsx"],
      changed: ["app/page.tsx"],
      startedAgo: 9 * MIN, wroteAgo: 6 * MIN,
    },
  ];
  const keys: Saved[] = [
    {
      // "Yes, don't ask again" on a curl with the key in it: Claude Code saved the command as typed
      id: "a3f91c2e7b604d18", agent: "claude", name: "Claude Code",
      file: `${api}/.claude/settings.local.json`, shown: "~/code/api/.claude/settings.local.json",
      repo: api, repoName: "api", rel: ".claude/settings.local.json", at: "permissions.allow[3]", where: "approval",
      kind: "anthropic-key", what: "an Anthropic API key",
      setting: 'Bash(curl -H "x-api-key: [Anthropic key]" https://api.anthropic.com/v1/models)',
      git: "unignored", remote: "", site: "Anthropic", removable: true, tracked: false, commitSubject: "",
    },
    {
      // a GitHub token in the MCP server's env, committed with the rest of .mcp.json and pushed
      id: "7c2d04b9e1a85f36", agent: "claude", name: "Claude Code",
      file: `${api}/.mcp.json`, shown: "~/code/api/.mcp.json",
      repo: api, repoName: "api", rel: ".mcp.json", at: "mcpServers.github.env.GITHUB_PERSONAL_ACCESS_TOKEN", where: "env",
      kind: "github-token", what: "a GitHub token",
      setting: "GITHUB_PERSONAL_ACCESS_TOKEN: [GitHub token]",
      git: "pushed", remote: "origin/main", site: "GitHub", removable: false, tracked: true, commitSubject: "Bump drizzle to 0.44",
    },
  ];
  // (home is in the shown paths above as ~)
  void home;
  return { agents, keys, out: [], saved: [] };
}

export function demoAgents(o: { crew: Crew; home: string; code: string; now: () => number; ports: () => PortLike[]; commitOn: (repo: string, subject: string) => string }) {
  const { home, code, crew } = o;
  const tilde = (p: string) => (p === home ? "~" : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  const iso = (msAgo: number) => new Date(o.now() - msAgo).toISOString();

  const row = (a: Agent): Row => {
    const { startedAgo, wroteAgo, serverPids, guard, ...rest } = a;
    const ports = o.ports().filter((p) => serverPids.includes(p.pid)).map((p) => ({ port: p.port, pid: p.pid, program: p.command.includes("node") ? "node" : p.command.split(/\s+/)[0]!.split("/").pop()! }));
    return {
      ...rest,
      folder: tilde(a.cwd),
      startedAt: iso(startedAgo),
      uptimeSec: Math.round(startedAgo / 1000),
      ports,
      uncommitted: a.uncommittedFiles.length,
      changedCount: a.changed.length,
      lastWriteAt: wroteAgo == null ? "" : iso(wroteAgo),
      guard: guard ? { ...guard, last: { command: guard.last.command, end: guard.last.end, at: iso(guard.last.ago) } } : null,
    };
  };

  const severity: Record<KeyGit, number> = { pushed: 0, committed: 1, tracked: 2, unignored: 3, ignored: 4, none: 5 };
  const keyRow = (k: Saved): Key => {
    const { commitSubject, ...rest } = k;
    const commit = commitSubject ? o.commitOn(k.repo, commitSubject) : "";
    return { ...rest, commit, gitWords: keyGitWords(k.git, { remote: k.remote, commit }) };
  };

  return {
    /** Back to the story's start: every scenario that opens the screen calls it. */
    reset() {
      Object.assign(crew, crewStart(home, code));
    },
    list(): AgentsOut {
      const rows = crew.agents.map(row);
      const overlaps = overlapsOf(rows.map((r) => ({ id: r.id, folder: r.repo, project: r.project, changed: r.changed }))).map((ov) => ({
        kind: ov.kind,
        agents: ov.agents,
        files: ov.files.slice(0, 20),
        count: ov.files.length,
        where: ov.kind === "same-folder" ? tilde(ov.folder) : ov.project,
      }));
      return { agents: rows, overlaps, scannedAt: new Date(o.now()).toISOString() };
    },
    keys(): KeysOut {
      return { keys: [...crew.keys].sort((a, b) => severity[a.git] - severity[b.git]).map(keyRow), elsewhere: 1, scannedAt: new Date(o.now()).toISOString() };
    },
    find: (pid: number) => crew.agents.find((a) => a.pid === pid) ?? null,
    stop(pid: number): ToolOutput<"process_kill"> | null {
      const a = crew.agents.find((x) => x.pid === pid);
      if (!a) return null;
      crew.agents = crew.agents.filter((x) => x !== a);
      return { ok: true, pid, signal: "SIGTERM", stillRunning: false, message: `Stopped ${a.name} (pid ${pid}). Its changes stay in ${tilde(a.cwd)}.` };
    },
    save(path: string, who?: string): ToolOutput<"work_save"> {
      const a = crew.agents.find((x) => x.repo === path);
      if (!a) throw new Error(`${path} is not a repository on the demo machine`);
      const files = a.uncommittedFiles.length;
      if (!files) return { ok: false, branch: "", sha: "", files: 0, message: "Nothing here is uncommitted: all of its work is in commits already." };
      let branch = savedBranchName(who || a.name, new Date(o.now()));
      for (let i = 2; crew.saved.includes(branch); i++) branch = `${savedBranchName(who || a.name, new Date(o.now()))}-${i}`;
      crew.saved.push(branch);
      const sha = [...branch].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 5381).toString(16).padStart(7, "0").slice(0, 7);
      return { ok: true, branch, sha, files, message: `Saved ${files === 1 ? "1 file" : `${files} files`} to ${branch}. The agent's folder is as it was.` };
    },
    keyOut(file: string, id: string): ToolOutput<"agent_key_remove"> {
      const index = crew.keys.findIndex((k) => k.id === id && k.file === file);
      const k = crew.keys[index];
      if (!k) return { ok: false, message: "That key isn't in the file any more." };
      if (k.where !== "approval") return { ok: false, message: "Only a saved approval can be taken out; this key is part of a setting the agent needs." };
      crew.keys = crew.keys.filter((x) => x !== k);
      crew.out.push([id, { key: k, index }]);
      return { ok: true, message: `Took it out of ${k.shown}. The agent will ask before running that command again.` };
    },
    /** The keys as they are now, and back again: undo's view of them. */
    snapshot: () => JSON.stringify({ keys: crew.keys, out: crew.out }),
    restore(json: string) {
      const v = JSON.parse(json) as Pick<Crew, "keys" | "out">;
      crew.keys = v.keys;
      crew.out = v.out;
    },
    /** gitignore_add on a key's file: git ignores it from now on (what's in commits stays there). */
    ignored(repo: string, pattern: string) {
      for (const k of crew.keys) if (k.repo === repo && k.rel === pattern && !k.tracked && (k.git === "unignored" || k.git === "none")) k.git = "ignored";
    },
    /** git_untrack on a key's file: no longer tracked; pushed or committed copies stay in history. */
    untracked(repo: string, path: string) {
      for (const k of crew.keys)
        if (k.repo === repo && k.rel === path && k.tracked) {
          k.tracked = false;
          if (k.git === "tracked") k.git = "unignored";
        }
    },
    page(site: string) {
      return pageOfSite(site);
    },
    /** For undo's words: what a work_save copied, and where. */
    folderOf: (path: string) => tilde(path),
  };
}

export type DemoAgents = ReturnType<typeof demoAgents>;
