/**
 * The coding agents running on this machine, and the keys their settings files hold. Pure: the
 * node side (node/agents.ts) reads the process list, git and the files; this module decides which
 * processes are agents, which of them touch the same work, and which saved settings hold a key, so
 * every case is tested without a machine and the web demo's simulated one draws the same thing.
 *
 * An agent is one of the five wat's guard knows (agent-hooks.ts): Claude Code, Codex, Copilot CLI,
 * Gemini CLI and the Cursor CLI. A process counts when its program is the agent's own (`claude`,
 * `node …/claude`, Claude Code's native build in `…/claude/versions/2.1.3`), not when it is one of
 * the agent's helpers (an MCP server, a sandbox, `claude mcp serve`). An agent that starts another
 * copy of itself (Gemini CLI relaunches itself; npm's `codex` starts the native one) is one agent.
 */
import { AGENT_HOOKS, AGENT_IDS, type AgentId } from "./agent-hooks.ts";
import { looksSecretKey, redact } from "./redact.ts";

export { AGENT_IDS, type AgentId };

/** What the screen calls each agent: the guard's own names. */
export const agentName = (id: AgentId): string => AGENT_HOOKS[id].name;

/* ---- The process list ------------------------------------------------------------------------- */

/** One line of `ps -axo pid=,ppid=,uid=,rss=,etimes=,command=` (etimes: seconds since it started). */
export type ProcRow = { pid: number; ppid: number; uid: number; rssKb: number; ageSec: number; command: string };

/** `ps -axo pid=,ppid=,uid=,rss=,etime=,command=`, run with LC_ALL=C. `etime` is [[dd-]hh:]mm:ss (macOS has no etimes). */
export function parseProcs(text: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line);
    if (!m) continue;
    const age = elapsed(m[5]!);
    if (age === null || !m[6]) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), uid: Number(m[3]), rssKb: Number(m[4]), ageSec: age, command: m[6]! });
  }
  return rows;
}

/** `ps`'s etime, `[[dd-]hh:]mm:ss` (or plain seconds, as etimes prints), in seconds; null when it isn't one. */
export function elapsed(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  const m = /^(?:(\d+)-)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  return Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3]) * 60 + Number(m[4]);
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** Programs that run another program's script: `node /opt/homebrew/bin/claude`. */
const RUNTIME = /^(?:node|nodejs|bun|deno)(?:\d[\d.]*)?$/;

/**
 * Subcommands that are not a working session: setting things up, a server for another program
 * (`claude mcp serve`, `codex mcp-server`), signing in, a version check.
 */
const NOT_A_SESSION: Record<AgentId, RegExp> = {
  // (bg-pty-host and bg-spare are the background service's helpers; daemon is the service itself,
  // whose sessions are processes of their own; agents is the view that lists them)
  claude: /^(?:mcp|update|upgrade|doctor|install|setup-token|config|migrate-installer|plugin|auth|gateway|daemon|agents|bg-pty-host|bg-spare|--version|-v|--help|-h)$/,
  // app-server and exec are sessions (the VS Code extension runs app-server); the rest set up or serve
  codex: /^(?:mcp|mcp-server|login|logout|completion|debug|update|doctor|features|plugin|sandbox|execpolicy|responses-api-proxy|tcp-tunnel|git-credential|--version|-V|--help|-h)$/,
  copilot: /^(?:mcp|login|logout|update|version|help|completion|config|plugin|skill|lsp|instruction|sandbox|--version|-v|--help|-h)$/,
  gemini: /^(?:mcp|extensions|--version|-v|--help|-h)$/,
  cursor: /^(?:mcp|login|logout|status|whoami|update|upgrade|install-shell-integration|plugin|sessions|--version|-v|--help|-h)$/,
};

/**
 * Google's Antigravity CLI, Gemini CLI's successor: the native `agy` (~/.local/bin/agy), listed with
 * Gemini CLI's. Its own helpers aren't sessions; `agy run` and `agy acp` are. `antigravity` is left
 * out: on a Mac with the Antigravity IDE that name can be the IDE's.
 */
const AGY_NOT_A_SESSION = /^(?:mcp|plugin|models|agents|agent|update|changelog|install|help|remote-control|mic-serve|--version|-v|-V|--help|-h)$/;

/**
 * Cursor's CLI became Grok Build (2026-11-30): `grok` (or `gork`), a native agent-host from
 * ~/.grok/downloads. Its card says Grok Build; it is still listed with Cursor's.
 */
const GROK = /(?:^|\/)(?:grok|gork)$|\/\.grok\/(?:bin\/(?:grok|gork|agent)|downloads\/agent-host-[^/]+)$|(?:^|\/)agent-host-[\w.+-]+$/;
/** The legacy Cursor launcher runs its bundled node as `exec -a "$0"`: `~/.local/bin/agent --use-system-ca …/cursor-agent/versions/<v>/index.js`. */
const CURSOR_SCRIPT = /\/cursor-agent\/versions\/[^/]+\/(?:cursor-agent|index\.js)$|\/cursor-cli\/[^/]+\/dist-package\/(?:cursor-agent|index\.js)$/;

/** Which agent a command line runs, or null: its program (or the script a runtime runs) is the agent's own. */
export function agentOf(command: string): AgentId | null {
  const words = command.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let i = 0;
  const flagsThen = (from: number) => {
    let j = from;
    while (j < words.length && words[j]!.startsWith("-")) j++;
    return j;
  };
  if (RUNTIME.test(base(words[0]!))) {
    // the runtime's own flags come before the script: node --no-warnings --max-old-space-size=8192 …/gemini
    i = flagsThen(1);
  } else if (/^(?:agent|cursor-agent)$/.test(base(words[0]!)) && CURSOR_SCRIPT.test(words[flagsThen(1)] ?? "")) {
    // a runtime renamed to its launcher (exec -a "$0"): the script after its flags is what runs.
    // Only under the launcher's own name: `vim …/cursor-agent/versions/x/index.js` is vim.
    i = flagsThen(1);
  }
  const exe = words[i] ?? "";
  const name = base(exe);
  // its own helpers re-run the same program with a flag that says so: not a session
  if (words.some((w) => /^--codex-run-as-/.test(w))) return null;
  // inside an agent's npm package only its entry point is the agent (its sandbox and helpers aren't)
  const entry = /^(?:cli|index|main|npm-loader|claude|codex|gemini|copilot|cursor-agent)(?:\.[mc]?js|\.exe)?$/.test(name);
  const inPkg = (pkg: string) => entry && exe.includes(`/${pkg}/`);
  let kind: AgentId | null = null;
  // claude.exe: the npm package's bin, which the native build replaces on install
  if (name === "claude" || name === "claude.exe" || inPkg("@anthropic-ai/claude-code") || /\/claude\/versions\/\d[\w.+-]*$/.test(exe)) kind = "claude";
  else if (name === "codex" || inPkg("@openai/codex")) kind = "codex";
  else if (name === "gemini" || name === "agy" || inPkg("@google/gemini-cli")) kind = "gemini";
  else if (name === "copilot" || inPkg("@github/copilot")) kind = "copilot";
  else if (name === "cursor-agent" || CURSOR_SCRIPT.test(exe) || GROK.test(exe)) kind = "cursor";
  if (!kind) return null;
  const sub = words.slice(i + 1).find((w) => !w.startsWith("-") || /^--?(?:version|help|[vVh])$/.test(w));
  return sub && (name === "agy" ? AGY_NOT_A_SESSION : NOT_A_SESSION[kind]).test(sub) ? null : kind;
}

/** What a card calls the agent a command runs: its own name, or the successor's (Grok Build, Antigravity CLI). */
export function agentLabel(kind: AgentId, command: string): string {
  const first = command.trim().split(/\s+/)[0] ?? "";
  if (kind === "cursor" && GROK.test(first)) return "Grok Build";
  if (kind === "gemini" && base(first) === "agy") return "Antigravity CLI";
  return agentName(kind);
}

/** An agent found in the process list: its own pid, the processes it started, and who started it. */
export type FoundAgent = {
  kind: AgentId;
  pid: number;
  command: string;
  ageSec: number;
  /** the agent and everything it started, without other agents it started (they are found on their own) */
  tree: number[];
  rssKb: number;
  /** the agent that started this one, as it is listed (Claude Code running `codex exec`) */
  startedBy: { kind: AgentId; pid: number } | null;
};

/**
 * The agents among `rows`. `skip`: processes that are wat's own (the agent wat itself runs as a
 * model, through ACP), never listed. `uid`: only this user's (-1: anyone's).
 */
export function findAgents(rows: ProcRow[], skip: ReadonlySet<number> = new Set(), uid = -1): FoundAgent[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const kids = new Map<number, number[]>();
  for (const r of rows) {
    if (r.pid === r.ppid) continue;
    if (!kids.has(r.ppid)) kids.set(r.ppid, []);
    kids.get(r.ppid)!.push(r.pid);
  }
  const kindOf = new Map<number, AgentId>();
  for (const r of rows) {
    if (skip.has(r.pid) || (uid >= 0 && r.uid !== uid)) continue;
    const k = agentOf(r.command);
    if (k) kindOf.set(r.pid, k);
  }
  /** The nearest agent above `pid`, and whether one of the same kind is anywhere above it. */
  const above = (pid: number, kind: AgentId) => {
    let nearest: { kind: AgentId; pid: number } | null = null;
    const seen = new Set<number>();
    for (let p = byPid.get(pid)?.ppid; p && !seen.has(p); p = byPid.get(p)?.ppid) {
      seen.add(p);
      const k = kindOf.get(p);
      if (!k) continue;
      if (k === kind) return { same: true, nearest };
      nearest ??= { kind: k, pid: p };
    }
    return { same: false, nearest };
  };
  const tops = [...kindOf].filter(([pid, kind]) => !above(pid, kind).same);
  const topPids = new Set(tops.map(([pid]) => pid));
  return tops
    .map(([pid, kind]) => {
      // its processes, down to (not into) another agent that is listed on its own
      const tree: number[] = [];
      const stack = [pid];
      while (stack.length) {
        const p = stack.pop()!;
        tree.push(p);
        for (const c of kids.get(p) ?? []) if (!topPids.has(c) && !skip.has(c)) stack.push(c);
      }
      const row = byPid.get(pid)!;
      return {
        kind, pid, command: row.command, ageSec: row.ageSec,
        tree: tree.sort((a, b) => a - b),
        rssKb: tree.reduce((n, p) => n + (byPid.get(p)?.rssKb ?? 0), 0),
        startedBy: above(pid, kind).nearest,
      };
    })
    .sort((a, b) => b.ageSec - a.ageSec || a.pid - b.pid);
}

/* ---- Work that overlaps ----------------------------------------------------------------------- */

/** What two or more agents touch at once. */
export type Overlap =
  /** working in the very same folder: every change either makes lands in the other's work */
  | { kind: "same-folder"; folder: string; agents: string[]; files: string[] }
  /** different folders of one project (worktrees, or two clones of one remote) that changed the same files */
  | { kind: "same-files"; project: string; agents: string[]; files: string[] };

/** An agent as overlapsOf needs it: where it works and what it has changed there. */
export type AgentWork = {
  id: string;
  /** the folder git's work tree starts at; "" outside git */
  folder: string;
  /** what makes two folders one project: git's common folder, or origin's URL when there is one */
  project: string;
  /** repo-relative files it changed, committed or not, since its branch left the base */
  changed: string[];
};

/** Agents in one folder, and agents in different folders of one project that changed the same files. */
export function overlapsOf(agents: AgentWork[]): Overlap[] {
  const out: Overlap[] = [];
  const inGit = agents.filter((a) => a.folder);
  const byFolder = new Map<string, AgentWork[]>();
  for (const a of inGit) byFolder.set(a.folder, [...(byFolder.get(a.folder) ?? []), a]);
  for (const [folder, list] of byFolder) {
    if (list.length < 2) continue;
    out.push({ kind: "same-folder", folder, agents: list.map((a) => a.id), files: [...new Set(list.flatMap((a) => a.changed))].sort() });
  }
  // one entry per folder of a project; folders sharing a project are compared pairwise
  const byProject = new Map<string, { folder: string; ids: string[]; changed: Set<string> }[]>();
  for (const [folder, list] of byFolder) {
    const project = list[0]!.project;
    if (!project) continue;
    const entry = { folder, ids: list.map((a) => a.id), changed: new Set(list.flatMap((a) => a.changed)) };
    byProject.set(project, [...(byProject.get(project) ?? []), entry]);
  }
  for (const [project, folders] of byProject) {
    for (let i = 0; i < folders.length; i++) {
      for (let j = i + 1; j < folders.length; j++) {
        const a = folders[i]!, b = folders[j]!;
        const files = [...a.changed].filter((f) => b.changed.has(f)).sort();
        if (files.length) out.push({ kind: "same-files", project, agents: [...a.ids, ...b.ids], files });
      }
    }
  }
  return out;
}

/* ---- Keys in agents' settings ------------------------------------------------------------------ */

/**
 * The files an agent writes its settings, saved approvals and MCP servers into, inside a project
 * (`rel` from the project's top folder) and in the home folder. The project ones are the ones that
 * end up in git: "don't ask again" stores the command as typed, a key on the line included.
 */
export const PROJECT_FILES: Array<{ agent: AgentId; rel: string; name?: string }> = [
  { agent: "claude", rel: ".claude/settings.local.json" },
  { agent: "claude", rel: ".claude/settings.json" },
  { agent: "claude", rel: ".mcp.json" },
  { agent: "gemini", rel: ".gemini/settings.json" },
  { agent: "copilot", rel: ".github/copilot/settings.local.json" },
  { agent: "copilot", rel: ".github/copilot/settings.json" },
  { agent: "copilot", rel: ".github/mcp.json" },
  { agent: "cursor", rel: ".cursor/cli.json" },
  { agent: "cursor", rel: ".cursor/mcp.json" },
  { agent: "cursor", rel: ".cursor/permissions.json" },
  { agent: "cursor", rel: ".grok/config.toml", name: "Grok Build" },
  { agent: "codex", rel: ".codex/config.toml" },
];
/**
 * Project files anywhere in a repo that git would show (tracked, or not ignored), as git pathspecs:
 * Claude Code before 2.1.211 saved approvals in the folder it was started in, not the repo's top.
 */
export const PROJECT_GLOBS: Array<{ agent: AgentId; glob: string; re: RegExp }> = [
  { agent: "claude", glob: "**/.claude/settings.local.json", re: /(?:^|\/)\.claude\/settings\.local\.json$/ },
  { agent: "claude", glob: "**/.claude/settings.json", re: /(?:^|\/)\.claude\/settings\.json$/ },
  { agent: "codex", glob: ".codex/rules/*.rules", re: /^\.codex\/rules\/[^/]+\.rules$/ },
];

/**
 * Home files: only on this machine, unless a dotfiles repo tracks them. `dirs`: the variables that
 * move them, first set one wins: its folder replaces the file's first folder (CODEX_HOME holds
 * config.toml), or with `tail` holds that path, or with `home` stands in for the home folder
 * (GEMINI_CLI_HOME/.gemini/settings.json).
 */
export type HomeFile = { agent: AgentId; rel: string; name?: string; dirs?: Array<{ env: string; tail?: string; home?: boolean }> };
export const HOME_FILES: HomeFile[] = [
  { agent: "claude", rel: ".claude/settings.json", dirs: [{ env: "CLAUDE_CONFIG_DIR" }] },
  { agent: "claude", rel: ".claude/settings.local.json", dirs: [{ env: "CLAUDE_CONFIG_DIR" }] },
  { agent: "claude", rel: ".claude.json", dirs: [{ env: "CLAUDE_CONFIG_DIR", tail: ".claude.json" }] },
  { agent: "codex", rel: ".codex/config.toml", dirs: [{ env: "CODEX_HOME" }] },
  // "don't ask again for commands that start with …" appends a prefix_rule here
  { agent: "codex", rel: ".codex/rules/default.rules", dirs: [{ env: "CODEX_HOME" }] },
  { agent: "gemini", rel: ".gemini/settings.json", dirs: [{ env: "GEMINI_CLI_HOME", home: true }] },
  // "Allow for all future sessions"
  { agent: "gemini", rel: ".gemini/policies/auto-saved.toml", dirs: [{ env: "GEMINI_CLI_HOME", home: true }] },
  { agent: "gemini", rel: ".gemini/antigravity-cli/settings.json", name: "Antigravity CLI" },
  { agent: "copilot", rel: ".copilot/config.json", dirs: [{ env: "COPILOT_HOME" }] },
  { agent: "copilot", rel: ".copilot/settings.json", dirs: [{ env: "COPILOT_HOME" }] },
  { agent: "copilot", rel: ".copilot/mcp-config.json", dirs: [{ env: "COPILOT_HOME" }] },
  // "Don't ask again in this repo" (and the older file of the same name without .json)
  { agent: "copilot", rel: ".copilot/permissions-config.json", dirs: [{ env: "COPILOT_HOME" }] },
  { agent: "copilot", rel: ".copilot/permissions-config", dirs: [{ env: "COPILOT_HOME" }] },
  { agent: "cursor", rel: ".cursor/cli-config.json", dirs: [{ env: "CURSOR_CONFIG_DIR" }, { env: "XDG_CONFIG_HOME", tail: "cursor/cli-config.json" }] },
  { agent: "cursor", rel: ".cursor/mcp.json" },
  { agent: "cursor", rel: ".cursor/permissions.json" },
  { agent: "cursor", rel: ".grok/config.toml", name: "Grok Build", dirs: [{ env: "GROK_HOME" }] },
];
/** Where a home file is on this machine, its agent's variables considered. Only absolute folders count. */
export function homeFilePath(f: HomeFile, home: string, env: Record<string, string | undefined>): string {
  const join = (...xs: string[]) => xs.filter(Boolean).join("/").replace(/\/{2,}/g, "/");
  for (const d of f.dirs ?? []) {
    const v = env[d.env];
    if (!v || !v.startsWith("/")) continue;
    if (d.home) return join(v, f.rel);
    return join(v, d.tail ?? f.rel.split("/").slice(1).join("/"));
  }
  return join(home, f.rel);
}

/** Kinds of key redact.ts names, as a person says them. */
export const KEY_WORDS: Record<string, string> = {
  "anthropic-key": "an Anthropic API key",
  "api-key": "an API key (sk-…)",
  "github-token": "a GitHub token",
  "aws-access-key": "an AWS access key",
  "aws-secret-key": "an AWS secret key",
  "gcp-api-key": "a Google API key",
  "stripe-key": "a Stripe key",
  "slack-token": "a Slack token",
  "npm-token": "an npm token",
  jwt: "a signed token (JWT)",
  bearer: "a bearer token",
  "basic-auth": "a password (basic auth)",
  "url-credentials": "a password in a URL",
  "private-key": "a private key",
  env: "a secret value",
  secret: "a secret value",
};
/** Where each kind of key is replaced: fixed pages, never a URL from a file or a model. */
export const KEY_PAGES: Record<string, { site: string; url: string }> = {
  "anthropic-key": { site: "Anthropic", url: "https://console.anthropic.com/settings/keys" },
  "github-token": { site: "GitHub", url: "https://github.com/settings/tokens" },
  "aws-access-key": { site: "AWS", url: "https://console.aws.amazon.com/iam/home#/security_credentials" },
  "aws-secret-key": { site: "AWS", url: "https://console.aws.amazon.com/iam/home#/security_credentials" },
  "gcp-api-key": { site: "Google Cloud", url: "https://console.cloud.google.com/apis/credentials" },
  "stripe-key": { site: "Stripe", url: "https://dashboard.stripe.com/apikeys" },
  "slack-token": { site: "Slack", url: "https://api.slack.com/apps" },
};
const OPENAI_PAGE = { site: "OpenAI", url: "https://platform.openai.com/api-keys" };
/** OpenAI's own sk- keys say so (sk-proj-, sk-svcacct-, sk-admin-); a bare sk- could be anyone's. */
export const pageFor = (kind: string, raw = ""): { site: string; url: string } | null =>
  KEY_PAGES[kind] ?? (kind === "api-key" && /\bsk-(?:proj|svcacct|admin)-/.test(raw) ? OPENAI_PAGE : null);
/** A site's keys page, by the name agent_keys gives it (key_page_open opens only these). */
export const pageOfSite = (site: string): { site: string; url: string } | null =>
  Object.values(KEY_PAGES).find((p) => p.site === site) ?? (site === "OpenAI" ? OPENAI_PAGE : null);

/** The branch work_save makes: wat/saved/claude-code-20261214-153012 (local time). */
export function savedBranchName(agent: string, at: Date = new Date()): string {
  const slug = agent.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
  const p = (n: number) => String(n).padStart(2, "0");
  return `wat/saved/${slug}-${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
}

/** One setting that holds a key. */
export type FoundKey = {
  /** where in the file: `permissions.allow[3]`, `mcpServers.github.env.GITHUB_TOKEN`, line 12 */
  at: string;
  /** a saved approval ("don't ask again"), an env value, or another setting */
  where: "approval" | "env" | "setting";
  /** the kinds redact.ts found, most specific first */
  kinds: string[];
  /** the setting with every key replaced by its kind: Bash(curl -H "x-api-key: [Anthropic key]" …) */
  shown: string;
  /** the setting exactly as saved: used to find it again and to look for it in git's history. Never shown, never sent. */
  raw: string;
  /** in a JSON file, the keys down to it (a key may have dots in it: a project's path) */
  path?: Array<string | number>;
};

/**
 * A saved approval in a JSON settings file: an entry of a list that lets a command run without
 * asking. Claude Code's permissions.allow and old allowedTools, Gemini's tools.allowed, Copilot's
 * per-folder commandIdentifiers and allowedUrls, the Agents Window's allowlists. Only these can be
 * taken out, because taking one out only makes the agent ask again. A deny or ask rule
 * (permissions.deny, permissions.ask, tools.exclude) is the opposite: taking it out would let the
 * agent do more. tools.core lists the only tools there are, so taking an entry out takes the tool
 * away. A key in any of those is shown, and left where it is.
 */
const APPROVAL_PATH = /^(?:permissions\.allow|projects\..+\.allowedTools|allowedTools|tools\.allowed|locations\..+\.tool_approvals\[\d+\]\.commandIdentifiers|allowedUrls|terminalAllowlist|mcpAllowlist)\[\d+\]$/;
const KIND_ORDER = Object.keys(KEY_WORDS);
const MARK_RE = /\[redacted:([a-z0-9-]+)\]/g;
const SHORT: Record<string, string> = { "anthropic-key": "Anthropic key", "api-key": "API key", "github-token": "GitHub token", "aws-access-key": "AWS key", "aws-secret-key": "AWS secret", "gcp-api-key": "Google key", "stripe-key": "Stripe key", "slack-token": "Slack token", "npm-token": "npm token", jwt: "token", bearer: "token", "basic-auth": "password", "url-credentials": "password", "private-key": "private key", env: "secret", secret: "secret" };
/** `[redacted:anthropic-key]` → `[Anthropic key]`, cut to `max` characters. */
export const shownKey = (redacted: string, max = 160): string => {
  const s = redacted.replace(MARK_RE, (_m, k: string) => `[${SHORT[k] ?? "secret"}]`);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * A setting's name that says it holds a secret by itself: GITHUB_TOKEN, apiKey, password. A bare
 * "Key" doesn't (cacheKey, impressionKey, sortKey): outside env and headers such a name needs one
 * of these words.
 */
const SECRET_NAME = /(?:token|secret|passw(?:or)?d|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth(?:orization)?$|bearer)/i;

/**
 * A key in one string value, as redact.ts sees it. `name` is the setting it is the value of; in an
 * env or headers block (`env`) any secret-looking name counts (OPENAI_API_KEY), elsewhere only a
 * name that says so outright.
 */
function keyIn(raw: string, name: string | null, env = true): { kinds: string[]; shown: string } | null {
  const r = redact(raw);
  let kinds = Object.keys(r.counts);
  let shown = r.text;
  // a password in a URL is often a token of a known kind (https://sam:ghp_…@github.com): say which
  if (kinds.includes("url-credentials")) {
    const inner = Object.keys(redact(raw.replace(/:\/\/([^\s/:@]*):([^\s/@]+)@/g, ":// $1 $2 @")).counts).filter((k) => k !== "url-credentials");
    kinds = [...new Set([...inner, ...kinds])];
  }
  // redact.ts errs toward hiding: any NAME=value line with an upper-case name is "env" to it
  // (PORT=3001 npm run dev). Here that counts only when the name itself says secret.
  if (kinds.length === 1 && kinds[0] === "env") {
    const assigned = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)=/.exec(raw)?.[1];
    if (!assigned || !looksSecretKey(assigned)) kinds = [];
  }
  // A value under a secret-looking name (GITHUB_TOKEN: "abc…") counts too: redact reads NAME=value lines.
  if (!kinds.length && name && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name) && looksSecretKey(name) && (env || SECRET_NAME.test(name))) {
    const asEnv = redact(`${name}=${raw}`);
    if (Object.keys(asEnv.counts).length) {
      kinds = Object.keys(asEnv.counts);
      // the name says the whole value is the secret: none of it is shown (redaction reads a line,
      // or up to a ; or a quote, and a PGP block or "abc;def" would show what follows)
      shown = `[redacted:${kinds.includes("env") ? "secret" : kinds[0]}]`;
    }
  }
  if (!kinds.length) return null;
  kinds.sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b));
  // one line at most: a key's later lines (a private key's body, a heredoc) never reach a card
  const firstLine = shown.split(/\r?\n/)[0]!;
  return { kinds, shown: shownKey(firstLine === shown ? shown : `${firstLine.trimEnd()} …`) };
}

/** Every setting in a JSON settings file that holds a key. Null when the text isn't JSON. */
export function keysInJson(text: string): FoundKey[] | null {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  const out: FoundKey[] = [];
  const walk = (v: unknown, at: string, path: Array<string | number>, name: string | null, inEnv: boolean, depth: number) => {
    if (depth > 12 || out.length >= 100) return;
    if (typeof v === "string") {
      const k = keyIn(v, name, inEnv);
      if (k) out.push({ at, where: APPROVAL_PATH.test(at) ? "approval" : inEnv ? "env" : "setting", kinds: k.kinds, shown: k.shown, raw: v, path });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`, [...path, i], name, inEnv, depth + 1));
    else if (v && typeof v === "object") {
      for (const [key, x] of Object.entries(v as Record<string, unknown>)) {
        // history in ~/.claude.json is what was typed, not a setting: wat leaves the person's history
        // alone; cached feature flags and the like are the agent's own bookkeeping
        if (key === "history" || key === "pastedContents" || /^cached[A-Z]/.test(key)) continue;
        walk(x, at ? `${at}.${key}` : key, [...path, key], key, inEnv || key === "env" || key === "headers", depth + 1);
      }
    }
  };
  walk(root, "", [], null, false, 0);
  return out;
}

/** Every line of a TOML or rules file that holds a key (`prefix_rule(pattern = ["curl", "-H", "Bearer sk-…"])`). */
export function keysInLines(text: string): FoundKey[] {
  const out: FoundKey[] = [];
  const lines = text.split("\n");
  // inside a TOML [….env] or [….headers] table every name is an environment variable or a header
  let envTable = false;
  for (let i = 0; i < lines.length && out.length < 100; i++) {
    const line = lines[i]!.replace(/\r$/, "");
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const table = /^\s*\[\[?([^\]]+)\]\]?\s*$/.exec(line);
    if (table) {
      envTable = /(?:^|\.)(?:env|headers|http_headers)$/.test(table[1]!.trim());
      continue;
    }
    // `name = value`: the value is read on its own, under its name (a whole line would make every
    // sort_key = "x" a secret to redact.ts); anything else (a rule's pattern list) as a whole
    const assign = /^\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\s*$/.exec(line);
    const value = assign ? assign[2]!.replace(/^"((?:[^"\\]|\\.)*)"$|^'([^']*)'$/, (_m, d?: string, q?: string) => d ?? q ?? "") : "";
    const k = assign && !/\bprefix_rule\b/.test(line) ? keyIn(value, assign[1]!, envTable) : keyIn(line, null);
    // a rule saved by an approval: Codex's prefix_rule and network_rule, Gemini's auto-saved commandPrefix and argsPattern
    // (a rule that forbids or asks is no approval: Codex's decision="forbidden")
    const approval = /\b(?:prefix_rule|network_rule|pattern|commandPrefix|argsPattern)\b/.test(line) && !/\bdecision\s*=\s*["'](?:forbidden|deny|prompt|ask)["']/.test(line);
    if (k) out.push({ at: `line ${i + 1}`, where: approval ? "approval" : "setting", kinds: k.kinds, shown: k.shown, raw: line });
  }
  return out;
}

/** The keys in one settings file: as JSON when it is JSON (Copilot's permissions-config has no .json), else line by line (TOML, rules). */
export const keysInFile = (_rel: string, text: string): FoundKey[] => (/^\s*[{[]/.test(text) ? keysInJson(text) : null) ?? keysInLines(text);

/**
 * A saved approval taken out of a JSON settings file: the array entry at `at` whose value is
 * still `raw`. Only that entry and the comma beside it are cut out of the text; every other byte of
 * the file stays as it was (its numbers, its spacing, its line endings). Null when the entry isn't
 * there any more (the file changed), `at` isn't a saved approval, or the cut wouldn't leave exactly
 * the same settings less that one entry.
 */
export function withoutApproval(text: string, at: string, raw: string, keyPath?: Array<string | number>): string | null {
  if (!APPROVAL_PATH.test(at)) return null;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  let keys: Array<string | number>;
  let index: number;
  if (keyPath?.length && typeof keyPath.at(-1) === "number") {
    // the walker's own path: exact, whatever dots a key has in it
    keys = keyPath.slice(0, -1);
    index = keyPath.at(-1) as number;
  } else {
    const m = /^(.*)\[(\d+)\]$/.exec(at)!;
    index = Number(m[2]);
    // `projects./Users/sam/code/api.allowedTools`: the project's key is a path with dots in it
    const pm = /^projects\.(.+)\.allowedTools$/.exec(m[1]!);
    keys = pm ? ["projects", pm[1]!, "allowedTools"] : m[1]!.split(".");
  }
  // what the settings must be afterwards
  let node: unknown = root;
  for (const k of keys) {
    if (!node || typeof node !== "object") return null;
    if (typeof k === "number" ? !Array.isArray(node) : Array.isArray(node)) return null;
    node = (node as Record<string | number, unknown>)[k];
  }
  if (!Array.isArray(node) || node[index] !== raw) return null;
  return withoutJsonAt(text, [...keys, index]);
}

/**
 * A JSON text with one value taken out: the array entry or the object member at `keyPath`. Only
 * it and the comma beside it are cut; every other byte stays as it was. Null when the text isn't
 * JSON (comments included), nothing is at `keyPath`, or the cut wouldn't leave exactly the same
 * value less that one entry.
 */
export function withoutJsonAt(text: string, keyPath: ReadonlyArray<string | number>): string | null {
  if (!keyPath.length) return null;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  const keys = keyPath.slice(0, -1);
  const last = keyPath.at(-1)!;
  // what the value must be afterwards
  let node: unknown = root;
  for (const k of keys) {
    if (!node || typeof node !== "object") return null;
    if (typeof k === "number" ? !Array.isArray(node) : Array.isArray(node)) return null;
    node = (node as Record<string | number, unknown>)[k];
  }
  if (typeof last === "number") {
    if (!Array.isArray(node) || last < 0 || last >= node.length) return null;
    node.splice(last, 1);
  } else {
    if (!node || typeof node !== "object" || Array.isArray(node) || !Object.hasOwn(node, last)) return null;
    delete (node as Record<string, unknown>)[last];
  }
  // the same entry, found in the text
  const outer = spanAt(text, keys);
  if (!outer) return null;
  let cut: [number, number];
  if (typeof last === "number") {
    if (text[outer.start] !== "[") return null;
    const items = elementsOf(text, outer.start);
    const it = items?.[last];
    if (!items || !it) return null;
    if (items.length === 1) cut = [outer.start + 1, outer.end - 1]; // the only entry: the list becomes []
    else if (last < items.length - 1) cut = [it.start, items[last + 1]!.start]; // the entry, its comma, the space to the next
    else cut = [items[last - 1]!.end, it.end]; // the last: the comma before it, then it
  } else {
    if (text[outer.start] !== "{") return null;
    const members = membersOf(text, outer.start);
    // a repeated key: JSON.parse keeps the last, and every copy of it has to go
    if (!members || members.filter((m) => m.key === last).length !== 1) return null;
    const i = members.findIndex((m) => m.key === last);
    const m = members[i]!;
    if (members.length === 1) cut = [outer.start + 1, outer.end - 1]; // the only member: the object becomes {}
    else if (i < members.length - 1) cut = [m.keyStart, members[i + 1]!.keyStart];
    else cut = [members[i - 1]!.end, m.end];
  }
  const next = text.slice(0, cut[0]) + text.slice(cut[1]);
  try {
    return JSON.stringify(JSON.parse(next)) === JSON.stringify(root) ? next : null;
  } catch {
    return null;
  }
}

/* A JSON text read just far enough to know where each value starts and ends (JSON.parse has
 * checked it already). */
type Span = { start: number; end: number };
const skipWs = (t: string, i: number) => {
  while (i < t.length && (t[i] === " " || t[i] === "\t" || t[i] === "\n" || t[i] === "\r")) i++;
  return i;
};
function skipString(t: string, i: number): number {
  for (i++; i < t.length; i++) {
    if (t[i] === "\\") i++;
    else if (t[i] === '"') return i + 1;
  }
  return -1;
}
function skipValue(t: string, i: number): number {
  i = skipWs(t, i);
  const c = t[i];
  if (c === '"') return skipString(t, i);
  if (c === "{" || c === "[") {
    const parts = c === "{" ? membersOf(t, i) : elementsOf(t, i);
    return parts ? parts.end : -1;
  }
  const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(t.slice(i, i + 512));
  return m ? i + m[0].length : -1;
}
/** An object's members (`{` at `i`): each key, decoded, and where its value is. */
function membersOf(t: string, i: number): (Array<{ key: string; keyStart: number } & Span> & { end: number }) | null {
  const out = [] as unknown as Array<{ key: string; keyStart: number } & Span> & { end: number };
  i = skipWs(t, i + 1);
  if (t[i] === "}") return Object.assign(out, { end: i + 1 });
  for (;;) {
    const k0 = skipWs(t, i);
    const k1 = skipString(t, k0);
    if (k1 < 0) return null;
    i = skipWs(t, k1);
    if (t[i] !== ":") return null;
    const start = skipWs(t, i + 1);
    const end = skipValue(t, start);
    if (end < 0) return null;
    out.push({ key: JSON.parse(t.slice(k0, k1)) as string, keyStart: k0, start, end });
    i = skipWs(t, end);
    if (t[i] === ",") i++;
    else if (t[i] === "}") return Object.assign(out, { end: i + 1 });
    else return null;
  }
}
/** An array's elements (`[` at `i`), and where the array ends. */
function elementsOf(t: string, i: number): (Span[] & { end: number }) | null {
  const out = [] as unknown as Span[] & { end: number };
  i = skipWs(t, i + 1);
  if (t[i] === "]") return Object.assign(out, { end: i + 1 });
  for (;;) {
    const start = skipWs(t, i);
    const end = skipValue(t, start);
    if (end < 0) return null;
    out.push({ start, end });
    i = skipWs(t, end);
    if (t[i] === ",") i++;
    else if (t[i] === "]") return Object.assign(out, { end: i + 1 });
    else return null;
  }
}
/** Where the value at `keys` is in the text (a repeated key: the last one, as JSON.parse reads it). */
function spanAt(t: string, keys: Array<string | number>): Span | null {
  let start = skipWs(t, 0);
  for (const k of keys) {
    if (typeof k === "number") {
      if (t[start] !== "[") return null;
      const el = elementsOf(t, start)?.[k];
      if (!el) return null;
      start = el.start;
    } else {
      if (t[start] !== "{") return null;
      const m = membersOf(t, start)?.filter((x) => x.key === k).at(-1);
      if (!m) return null;
      start = m.start;
    }
  }
  const end = skipValue(t, start);
  return end < 0 ? null : { start, end };
}

/* ---- Words ------------------------------------------------------------------------------------ */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a git state of a key means for it, in a sentence. */
export type KeyGit = "pushed" | "committed" | "tracked" | "unignored" | "ignored" | "none";
export function keyGitWords(state: KeyGit, extra: { remote?: string; commit?: string } = {}): string {
  switch (state) {
    case "pushed":
      return `It is in a commit ${extra.remote ? `on ${extra.remote}` : "on origin"}${extra.commit ? ` (${extra.commit})` : ""}: it has left this machine. Replace it.`;
    case "committed":
      return `It is in a commit${extra.commit ? ` (${extra.commit})` : ""} that isn't pushed yet.`;
    case "tracked":
      return "git tracks this file: your next commit takes the key with it.";
    case "unignored":
      return "git doesn't ignore this file: a git add . would commit it.";
    case "ignored":
      return "git ignores this file, so it stays on this machine.";
    case "none":
      return "Only on this machine.";
  }
}

/** The title of the screen: how many agents, and what they share. */
export function agentsTitle(n: number): string {
  return n === 0 ? "No agents running" : `${plural(n, "agent")} at work`;
}

/* ── what the agent guard asked about today ── */

/** How a guard question ended: Allow once, Deny, the safe version, or no answer (the agent's own prompt decided). */
export const GUARD_ENDS = ["allowed", "denied", "safe", "handed-back"] as const;
export type GuardEnd = (typeof GUARD_ENDS)[number];
/** One question, as ~/.wat/guard-log.jsonl keeps it (node/guardlog.ts). */
export type GuardLine = { at: string; agent: AgentId; cwd: string; command: string; end: GuardEnd };
/** An agent's day with the guard. */
export type AgentGuard = { asked: number; stopped: number; allowed: number; handedBack: number; last: { command: string; end: GuardEnd; at: string } };

// (an agent working in / outside git counts only what it asked from / itself, not from everywhere)
const within = (p: string, root: string) => !!root && (p === root || (root !== "/" && p.startsWith(root.endsWith("/") ? root : `${root}/`)));
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * What the guard asked about today for an agent of this kind working in this folder (its repo, or
 * its folder outside git). The guard knows which agent asked and from where, not which process: two
 * agents of one kind in one folder share their day. Null when it asked nothing.
 */
export function guardToday(lines: readonly GuardLine[], agent: { kind: AgentId; cwd: string; repo: string }, now = Date.now()): AgentGuard | null {
  const root = agent.repo || agent.cwd;
  const mine = lines.filter((l) => l.agent === agent.kind && within(l.cwd, root) && sameDay(Date.parse(l.at), now));
  const last = mine.at(-1);
  if (!last) return null;
  const n = (...ends: GuardEnd[]) => mine.filter((l) => ends.includes(l.end)).length;
  return { asked: mine.length, stopped: n("denied", "safe"), allowed: n("allowed"), handedBack: n("handed-back"), last: { command: last.command, end: last.end, at: last.at } };
}

const ENDED: Record<GuardEnd, string> = {
  denied: "and you denied it",
  safe: "and you gave it the safe version instead",
  allowed: "and you allowed it once",
  "handed-back": "and with no answer, its own settings decided",
};
/** The card's words for that day: a sentence that leads into the command it ends on. */
export function guardWords(g: AgentGuard): { says: string; command: string } {
  if (g.asked === 1) return { says: `Today the guard asked you about one of its commands, ${ENDED[g.last.end]}:`, command: g.last.command };
  const parts = [g.stopped && `stopped ${g.stopped}`, g.allowed && `allowed ${g.allowed}`, g.handedBack && `left ${g.handedBack} to its own settings`].filter(Boolean) as string[];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return { says: `Today the guard asked you about ${g.asked} of its commands: you ${list}. The last one:`, command: g.last.command };
}

/** The sentence under the title: the overlap that matters most, or that there is none. */
export function agentsLede(agents: Array<{ id: string; name: string }>, overlaps: Array<Pick<Overlap, "kind" | "agents" | "files">>, keys: number): string {
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? "an agent";
  const out: string[] = [];
  const folder = overlaps.find((o) => o.kind === "same-folder");
  const files = overlaps.find((o) => o.kind === "same-files");
  if (folder) out.push(`${both(folder.agents.map(nameOf))} work in the same folder, so their changes mix.`);
  if (files) out.push(`${both(files.agents.map(nameOf))} ${files.agents.length === 2 ? "both" : "all"} changed ${files.files.length === 1 ? files.files[0] : `the same ${plural(files.files.length, "file")}`}.`);
  if (!out.length && agents.length > 1) out.push("Each works on its own files. None of them changed the same file.");
  if (!out.length && agents.length === 1) out.push("Nothing else is working on its files.");
  if (keys) out.push(`${plural(keys, "key")} saved in agent settings.`);
  return out.join(" ");
}
/** "Claude Code and Codex"; two of one kind are "Two Claude Code sessions". */
function both(names: string[]): string {
  const uniq = [...new Set(names)];
  if (uniq.length === 1) return `${names.length === 2 ? "Two" : names.length} ${uniq[0]} sessions`;
  return uniq.length === 2 ? `${uniq[0]} and ${uniq[1]}` : `${uniq.slice(0, -1).join(", ")} and ${uniq.at(-1)}`;
}
