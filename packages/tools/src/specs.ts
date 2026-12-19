/**
 * The tool contract. These are the ONLY things a generated screen can read or do.
 * Browser-safe: zod only, no Node imports. Implementations live in ./node (real
 * machine) and apps/web-demo (simulated machine); both must satisfy these schemas.
 */
import { z } from "zod/v4";
import { Guide } from "./guide.ts";

const iso = z.string().describe("ISO 8601 timestamp");
const bytes = z.number().describe("bytes");
const scopedPath = z.string().min(1).max(4096).refine((s) => s.startsWith("/") && !s.includes("\0") && !s.split("/").includes(".."), "an absolute path without .. or NUL bytes");

// ───────────────────────── shared shapes ─────────────────────────

export const PortInfo = z.object({
  port: z.number(),
  free: z.boolean().describe("true when nothing is listening on the port"),
  pid: z.number().describe("0 when free"),
  command: z.string().describe("full command line"),
  cwd: z.string().describe("directory the process was started from"),
  project: z.string().describe("nearest package.json name, or folder name"),
  startedAt: iso,
  uptimeSec: z.number(),
  rssBytes: bytes,
  user: z.string(),
  isDocker: z.boolean(),
});
export type PortInfo = z.infer<typeof PortInfo>;

export const FREE_PORT = (port: number): PortInfo => ({
  port, free: true, pid: 0, command: "", cwd: "", project: "", startedAt: "", uptimeSec: 0,
  rssBytes: 0, user: "", isDocker: false,
});

export const CommitFile = z.object({
  path: z.string(),
  status: z.enum(["A", "M", "D", "R"]),
  secret: z.boolean().describe("file name looks like it holds secrets (.env, *.pem, id_rsa...)"),
});
export const Commit = z.object({
  sha: z.string(),
  short: z.string(),
  subject: z.string(),
  author: z.string(),
  at: iso,
  pushed: z.boolean().describe("true when the commit exists on the upstream branch"),
  files: z.array(CommitFile),
  hasSecrets: z.boolean(),
});
export type Commit = z.infer<typeof Commit>;

export const Branch = z.object({
  repo: z.string(), repoName: z.string(), name: z.string(),
  merged: z.boolean().describe("fully merged into the default branch"),
  current: z.boolean(), isDefault: z.boolean(), hasRemote: z.boolean(),
  remoteMerged: z.boolean().default(false).describe("origin has this branch and every commit of it is in the default branch: deleting it there drops no commit"),
  originHost: z.string().default("").describe("where origin lives (github.com); empty when the repo has no origin"),
  lastCommitAt: iso, staleDays: z.number(),
});
export type Branch = z.infer<typeof Branch>;

export const GraphRef = z.object({
  name: z.string().describe("main, origin/main, v1.2 or \"wat backup\""),
  kind: z.enum(["branch", "remote", "tag", "backup"]),
  sha: z.string(),
  at: iso.optional().describe("when a wat backup was made"),
  upstream: z.string().optional().describe("a branch's upstream (origin/main), when it has one"),
});
export const GraphCommit = z.object({
  sha: z.string(), short: z.string(), subject: z.string(), author: z.string(), at: iso,
  parents: z.array(z.string()).describe("full shas, first parent first; a merge has two or more"),
  onRemote: z.boolean().describe("a remote-tracking branch holds it: origin had it at the last fetch"),
  mine: z.boolean().describe("authored by this clone's user.email"),
  files: z.number().describe("files it changed"),
});
export const GitGraphOut = z.object({
  repo: z.string(), repoName: z.string(),
  branch: z.string().describe("empty when HEAD is detached"),
  head: z.string().describe("the commit HEAD is on; empty in a repo with no commits"),
  upstream: z.string().describe("empty when the branch has no upstream"),
  ahead: z.number(), behind: z.number(),
  commits: z.array(GraphCommit).describe("newest first, children before parents"),
  refs: z.array(GraphRef),
  more: z.boolean().describe("history goes on below the oldest commit shown"),
  work: z.object({
    staged: z.number(), unstaged: z.number(), untracked: z.number(),
    changed: z.number().describe("tracked files with any uncommitted change, each counted once"),
    files: z.array(z.string()).describe("the first few changed file names"),
  }),
  stashes: z.number(),
  operation: z.string().describe("merge, rebase, cherry-pick, revert or bisect when one is half done; empty otherwise"),
  fetchedAt: z.string().describe("ISO time of the last fetch; empty when never"),
});

/** One risky part of a command and what was read about it: the agent guard's own words (risk-view.ts). */
export const RiskItem = z.object({
  kind: z.string().describe("git-force-push, git-reset-hard, rm-recursive…"),
  segment: z.string().describe("the risky part of the line, as typed"),
  title: z.string(),
  would: z.string().describe("completes \"it would …\""),
  stakes: z.enum(["low", "medium", "high"]),
  facts: z.array(z.object({ label: z.string(), value: z.string(), code: z.boolean().optional(), tone: z.enum(["bad", "good", "plain"]).optional() })),
  list: z.object({ label: z.string(), items: z.array(z.string()), more: z.number() }).optional(),
  picture: z.record(z.string(), z.unknown()).optional().describe("what the guard draws for it"),
  notes: z.array(z.string()),
});
export const WhatIfOut = z.object({
  command: z.string(),
  cwd: z.string(),
  repo: z.string().describe("the git repo cwd is in; empty when none"),
  items: z.array(RiskItem).describe("one per risky part; empty when wat sees nothing risky in it"),
  safe: z.object({ command: z.string().describe("as shown: a secret typed on the line is redacted"), run: z.string().describe("exactly as it would be typed, for Copy"), label: z.string(), why: z.string() }).nullable().describe("wat's version of the line: each risky part swapped for wat's own form of it (label and why say what changes), where every risky part has one"),
  stakes: z.enum(["none", "low", "medium", "high"]),
});

export const AgentKind = z.enum(["claude", "codex", "copilot", "gemini", "cursor"]);
export const AgentRow = z.object({
  id: z.string().describe("the agent's pid as a string: the same while it runs"),
  kind: AgentKind,
  name: z.string().describe("Claude Code, Codex, Copilot, Gemini CLI or Cursor"),
  pid: z.number(),
  command: z.string().describe("its command line, redacted"),
  cwd: z.string().describe("the folder it works in; empty when it can't be read"),
  folder: z.string().describe("cwd with ~ for the home folder"),
  startedAt: iso, uptimeSec: z.number(),
  rssBytes: bytes.describe("memory of the agent and everything it started"),
  processes: z.number().describe("it and the processes it started that still run"),
  ports: z.array(z.object({ port: z.number(), pid: z.number(), program: z.string() })).describe("ports something it started listens on"),
  startedBy: z.object({ name: z.string(), pid: z.number() }).nullable().describe("the agent that started this one"),
  repo: z.string().describe("the git folder it works in (where its work tree starts); empty outside git"),
  repoName: z.string().describe("that folder's name (a worktree's own name)"),
  project: z.string().describe("the project: origin's repo name, or the main folder's"),
  linked: z.boolean().describe("its folder is a linked worktree of the project, not the main one"),
  branch: z.string().describe("empty on a detached HEAD"),
  base: z.string().describe("the branch its changes are counted from (main, or origin/main on main); empty when only uncommitted work is counted"),
  ahead: z.number().describe("commits on its branch that base doesn't have"),
  unpushed: z.number().describe("commits its upstream doesn't have"),
  uncommitted: z.number().describe("files changed or new and in no commit: what a crash or a reset would lose"),
  uncommittedFiles: z.array(z.string()),
  changed: z.array(z.string()).describe("files it changed since its branch left base, committed or not (the first 40)"),
  changedCount: z.number(),
  lastWriteAt: z.string().describe("ISO time a file it hasn't committed last changed; empty when none"),
  guard: z
    .object({
      asked: z.number(),
      stopped: z.number().describe("denied, or wat's version run instead"),
      allowed: z.number().describe("allowed once"),
      handedBack: z.number().describe("no answer: the agent's own permission settings decided"),
      last: z.object({ command: z.string().describe("as the guard's panel showed it, secrets redacted"), end: z.enum(["allowed", "denied", "safe", "handed-back"]), at: iso }),
    })
    .nullable()
    .optional()
    .describe("what the agent guard asked you about today for an agent of this kind in this folder; null when nothing"),
});
export const ChangedRow = z.object({
  id: z.string().describe("which file: file_put_back takes it"),
  path: z.string().describe("from the folder's top"),
  from: z.string().describe("where a moved file was; empty otherwise"),
  status: z.enum(["added", "changed", "deleted", "moved"]),
  kinds: z.array(z.enum(["runs", "key", "tests", "ci", "deps", "lockfile", "deleted"])).describe("what about it stands out, the weightiest first"),
  says: z.array(z.string()).describe("one line for each thing that stands out"),
  lines: z.array(z.string()).describe("its changed lines with a little around them, secrets taken out: \"+ …\" put in, \"- …\" taken out, \"  …\" kept, \"…\" between parts"),
  back: z.enum(["text", "aside", "make", "none"]).describe("how Put this file back works: text, its old text written back; aside, the new file moved into wat's backups; make, the deleted file made again; none, by hand"),
});
export const AgentOverlap = z.object({
  kind: z.enum(["same-folder", "same-files"]).describe("same-folder: two agents in one folder, their changes mix; same-files: different folders of one project changed the same files"),
  agents: z.array(z.string()).describe("the ids of the agents"),
  files: z.array(z.string()).describe("the files (the first 20)"),
  count: z.number(),
  where: z.string().describe("the folder (same-folder) or the project (same-files)"),
});
export const AutorunRow = z.object({
  id: z.string().describe("which entry: autorun_off takes it"),
  who: z.string().describe("what runs it: Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor, VS Code, Dev Containers, npm, git, direnv, Coding agents"),
  trigger: z.enum(["agent-start", "agent-hook", "agent-helper", "mcp", "plugin", "instruction", "hidden", "folder-open", "install", "container", "git-hook", "direnv", "approval"]).describe("agent-start: a hook when an agent starts here; approval: a command the folder lets an agent run without asking; instruction: a line telling agents to run it; hidden: text in an instruction file no one can see"),
  when: z.string().describe("when it runs, in words"),
  asks: z.string().describe("what asks you before it runs; empty when wat knows of nothing that does"),
  file: z.string().describe("the file that sets it up, from the folder's top"),
  at: z.string().describe("where in that file: hooks.SessionStart[0].hooks[0], scripts.postinstall, line 4"),
  command: z.string().describe("exactly what runs, any secret replaced by its kind; for hidden text, the text"),
  also: z.string().describe("another tool that runs it too; empty when none"),
  off: z.enum(["entry", "file", "none"]).describe("how Turn this off works: entry, taken out of the file; file, the file moved into wat's backups; none, by hand"),
  pinned: z.boolean().nullable().describe("a tool server started from a package: true when its version is named; null when not from a package"),
  pkg: z.string().describe("that package, as written"),
  script: z
    .object({
      path: z.string().describe("the file the command runs, from the folder's top"),
      bytes: z.number(),
      lines: z.number().describe("-1 when it was too big to count"),
      head: z.array(z.string()).describe("its first lines, cut to 160 characters, secrets replaced"),
      packed: z.boolean().describe("packed into lines too long to read through"),
      does: z.array(z.object({ does: z.string().describe("reads your SSH keys, reaches the internet…"), line: z.number(), seen: z.string().describe("the words on that line it was seen in") })),
    })
    .nullable(),
  added: z
    .object({ commit: z.string(), author: z.string(), date: z.string().describe("the date the commit says; it can be set to anything"), subject: z.string(), how: z.enum(["line", "file"]).describe("line: the commit that put this text in; file: the file's last change") })
    .nullable(),
  tracked: z.boolean().describe("git tracks the file: it came with the folder"),
});
export const SavedKey = z.object({
  id: z.string().describe("which key: agent_key_remove takes it"),
  agent: AgentKind, name: z.string(),
  file: z.string().describe("the settings file, absolute"),
  shown: z.string().describe("the file with ~ for home"),
  repo: z.string().describe("the git repo that has the file"),
  repoName: z.string(),
  rel: z.string().describe("the file's path in that repo"),
  at: z.string().describe("where in the file: permissions.allow[3], mcpServers.github.env.GITHUB_TOKEN, line 12"),
  where: z.enum(["approval", "env", "setting"]).describe("approval: a command saved with \"don't ask again\""),
  kind: z.string().describe("anthropic-key, github-token, bearer…"),
  what: z.string().describe("the kind in words: an Anthropic API key"),
  setting: z.string().describe("the setting with the key replaced by its kind; never the key"),
  git: z.enum(["pushed", "committed", "tracked", "unignored", "ignored", "none"]),
  gitWords: z.string().describe("what that means, in a sentence"),
  commit: z.string().describe("the newest commit that has it"),
  remote: z.string().describe("a remote branch that has it (origin/main)"),
  site: z.string().describe("where this kind of key is replaced (Anthropic, GitHub…); empty when wat doesn't know"),
  removable: z.boolean().describe("a saved approval wat can take out of the file"),
  tracked: z.boolean().describe("git tracks the file"),
});

export const JunkKind = z.enum([
  "node_modules", "next", "dist", "build", "target", "venv", "derived-data",
  "docker", "brew-cache", "pnpm-store", "other",
]);
export const JunkItem = z.object({
  path: z.string(), kind: JunkKind, project: z.string(), bytes,
  modifiedAt: iso, staleDays: z.number().describe("days since the project was last touched"),
});
export type JunkItem = z.infer<typeof JunkItem>;

// ───────────────────────── command_rerun env ─────────────────────────

/**
 * Variables a rerun never sets: each makes the user's command load or run other code (a preloaded
 * library, a shell startup file, a pager or editor, a replaced PATH, interpreter options). PORT=3001
 * is what env is for. NODE_OPTIONS only with flags that load nothing (the heap size, legacy OpenSSL).
 * A list can't be complete: the guard also makes every button show each KEY=value it sets.
 */
const CODE_ENV = /^(?:LD_\w+|DYLD_\w+|BASH_ENV|ENV|BASH_FUNC_\w*|PROMPT_COMMAND|PS[0-4]|SHELLOPTS|BASHOPTS|IFS|CDPATH|PATH|HOME|ZDOTDIR|GIT_\w+|SSH_ASKPASS|EDITOR|VISUAL|PAGER|MANPAGER|BROWSER|NODE_PATH|NPM_CONFIG_\w+|YARN_\w+|PYTHON\w+|PERL5\w+|PERLLIB|RUBYOPT|RUBYLIB|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|RUSTC\w*|RUSTFLAGS|CARGO_\w+|GOFLAGS|MAKEFLAGS|CC|CXX|SHELL|GCONV_PATH)$/i;
const SAFE_NODE_FLAG = /^--(?:max-old-space-size=\d+|openssl-legacy-provider|enable-source-maps|no-deprecation|no-warnings|trace-warnings|trace-deprecation|stack-trace-limit=\d+)$/;

/** Why command_rerun must not set `key=value`, or null when it may. (Either case: npm reads npm_config_* too.) */
export function rerunEnvProblem(key: string, value: string): string | null {
  if (key.toUpperCase() === "NODE_OPTIONS") return value.trim().split(/\s+/).filter(Boolean).every((f) => SAFE_NODE_FLAG.test(f)) ? null : "NODE_OPTIONS with flags that can load code";
  return CODE_ENV.test(key) ? `${key}, which can make the command run other code` : null;
}

/**
 * A recorded command split into what only set the scene and its own work: a leading `clear;` or
 * `cd dir &&` (as in `clear; npm run dev`, `cd ~/code/api && npm start`), kept exactly as typed,
 * and the rest. `cd` is the folder the last such `cd` went to, as written ("~" for a bare cd).
 * A rerun's variables go in front of the work (`clear; PORT=3001 npm run dev`), where they reach it.
 */
export function splitRerun(cmd: string): { prelude: string; main: string; cd: string | null } {
  const STEP = /^\s*(clear|cd(?:\s+("[^"]*"|'[^']*'|[^\s;&|"'`$()]+))?)\s*(?:;|&&)\s*/;
  let rest = cmd;
  let cd: string | null = null;
  for (let m = STEP.exec(rest); m && m[0].length < rest.length; m = STEP.exec(rest)) {
    if (m[1]!.startsWith("cd")) cd = m[2] ? m[2].replace(/^(["'])(.*)\1$/, "$2") : "~";
    rest = rest.slice(m[0].length);
  }
  return { prelude: cmd.slice(0, cmd.length - rest.length).trimStart(), main: rest.trim(), cd };
}

/** A command with several steps (`a && b`, `a; b`, `a | b`): variables set in front of it reach only the first. */
export function isCompound(cmd: string): boolean {
  return /;|&&|\|\||\||\n/.test(cmd.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ""));
}

// ───────────────────────── package_add names ─────────────────────────

/**
 * A plain registry package as the user would type it: `dotenv`, `@types/node`, optionally with a
 * version range (`zod@^4`, `react@19.1.0`, `vite@latest`). Never a flag, a URL, `git:`, `file:`,
 * `link:`, `npm:` (an alias), a path or a tarball: those install code from somewhere else.
 */
const PKG_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
const PKG_RANGE = /^(?:latest|next|\*|[xX]|(?:\^|~|>=|<=|>|<|=)?v?\d+(?:\.(?:\d+|[xX*]))?(?:\.(?:\d+|[xX*]))?(?:-[0-9A-Za-z.-]+)?)$/;

/** Why `spec` is not a plain registry package, or null when it is. */
export function packageSpecProblem(spec: string): string | null {
  if (typeof spec !== "string" || !spec) return "empty";
  if (spec.length > 214) return "longer than a package name can be";
  const at = spec.indexOf("@", 1);
  const name = at > 0 ? spec.slice(0, at) : spec;
  const range = at > 0 ? spec.slice(at + 1) : null;
  if (!PKG_NAME.test(name)) return `"${spec}" is not a package name (no flags, URLs, git:, file:, link:, npm: or paths)`;
  if (/\.(?:tgz|tar|tar\.gz)$/i.test(name) || name === "node_modules" || name === "favicon.ico") return `"${spec}" would install a file, not a package from the registry`;
  if (range !== null && !PKG_RANGE.test(range)) return `"${range}" is not a version range wat installs (^1.2, ~1.2.3, 1.x, latest)`;
  return null;
}
/** The package name without its version range: "@types/node@^22" → "@types/node". */
export const packageName = (spec: string) => {
  const at = spec.indexOf("@", 1);
  return at > 0 ? spec.slice(0, at) : spec;
};
const PackageSpec = z.string().superRefine((s, ctx) => {
  const p = packageSpecProblem(s);
  if (p) ctx.addIssue({ code: "custom", message: p });
});

// ───────────────────────── tool table ─────────────────────────

type Def = {
  description: string;
  input: z.ZodObject<any>;
  output: z.ZodType;
  mutation?: boolean;
  destructive?: boolean;
  /** not destructive, but still asks first: its button needs a `confirm` naming what it touches (it edits the project, or leaves the machine) */
  asks?: boolean;
};
const def = <D extends Def>(d: D) => d;

export const TOOLS = {
  // ── queries ──
  last_context: def({
    description: "The last terminal command wat knows about: command, exit code, cwd and redacted output tail.",
    input: z.object({}),
    output: z.object({
      historyId: z.string(), cmd: z.string(), exit: z.number(), cwd: z.string(),
      output: z.string(), at: iso, captured: z.boolean().describe("false when no output could be captured"),
    }),
  }),
  port_owner: def({
    description: "Who is listening on a TCP port: process, the project folder it was started from, uptime and memory. `free` is true when nobody is.",
    input: z.object({ port: z.number().int().min(1).max(65535) }),
    output: PortInfo,
  }),
  ports_list: def({
    description: "Dev servers listening on TCP ports (the user's own, started from a project folder, and Docker's), with process and project. `hidden` counts the other listeners left out: system services and apps.",
    input: z.object({}),
    output: z.object({ ports: z.array(PortInfo), hidden: z.number().default(0) }),
  }),
  process_top: def({
    description: "Top processes by CPU or memory.",
    input: z.object({ sort: z.enum(["cpu", "mem"]).default("cpu"), limit: z.number().int().min(1).max(50).default(8) }),
    output: z.object({ processes: z.array(z.object({
      pid: z.number(), name: z.string(), command: z.string(), cpu: z.number(), memBytes: bytes, project: z.string(),
    })) }),
  }),
  process_info: def({
    description: "One process by its pid: what it runs, the folder it was started from, its project, how long it has been running, its memory, the ports it listens on. `running` is false when there is no such process (the other fields are then empty).",
    input: z.object({ pid: z.number().int().positive().max(99_999_999) }),
    output: z.object({
      pid: z.number(), running: z.boolean(), name: z.string().describe("the program, without its folder"), command: z.string().describe("full command line"),
      cwd: z.string(), project: z.string(), startedAt: iso, uptimeSec: z.number(), rssBytes: bytes, user: z.string(),
      ports: z.array(z.number()).describe("TCP ports it listens on"),
      since: z.string().describe("how long it has been running, in words"), memory: z.string().describe("its memory, in words"),
      state: z.string().describe("one line: running for how long, or that it is gone"),
    }),
  }),
  git_log: def({
    description: "Recent commits of a repo with per-commit file list, pushed/unpushed status and secret-looking files flagged.",
    input: z.object({ repo: z.string().describe("absolute repo path"), n: z.number().int().min(1).max(30).default(5) }),
    output: z.object({
      repo: z.string(), repoName: z.string(), branch: z.string(),
      upstream: z.string().describe("empty when the branch has no upstream"),
      commits: z.array(Commit),
    }),
  }),
  git_status: def({
    description: "Working tree status of a repo.",
    input: z.object({ repo: z.string() }),
    output: z.object({
      repo: z.string(), branch: z.string(), upstream: z.string(), ahead: z.number(), behind: z.number(),
      staged: z.array(z.string()), unstaged: z.array(z.string()), untracked: z.array(z.string()), clean: z.boolean(),
    }),
  }),
  git_graph: def({
    description: "A repo's history for drawing: the commits around HEAD (newest first, with parents), the branch, remote, tag and wat backup names on them, what origin had at the last fetch, and how much is uncommitted. Read-only, never fetches.",
    input: z.object({ repo: z.string().describe("absolute repo path"), n: z.number().int().min(2).max(40).default(14) }),
    output: GitGraphOut,
  }),
  what_if: def({
    description: "What a shell command would do if it ran in cwd, read off this machine without running it: the agent guard's facts for each risky part (commits a force push drops, uncommitted files a reset discards, what is in a folder rm -rf names), and wat's version of the line where there is one. Read-only; nothing runs.",
    input: z.object({ command: z.string().min(1).max(4000), cwd: scopedPath }),
    output: WhatIfOut,
  }),
  git_branches: def({
    description: "Local branches across repos with merged/stale status.",
    input: z.object({ repos: z.array(z.string()).optional(), mergedOnly: z.boolean().optional() }),
    output: z.object({ branches: z.array(Branch) }),
  }),
  repos_scan: def({
    description: "Git repos under the configured code roots.",
    input: z.object({ roots: z.array(z.string()).optional() }),
    output: z.object({ repos: z.array(z.object({
      path: z.string(), name: z.string(), branch: z.string(), dirty: z.boolean(), lastCommitAt: iso,
    })) }),
  }),
  disk_junk: def({
    description: "Reclaimable developer junk under the code roots and known caches: node_modules, build output, virtualenvs, DerivedData, package caches. Sizes and staleness included.",
    input: z.object({ roots: z.array(z.string()).optional() }),
    output: z.object({ totalBytes: bytes, items: z.array(JunkItem), scannedAt: iso }),
  }),
  docker_summary: def({
    description: "Docker daemon state, images and volumes with reclaimable size.",
    input: z.object({}),
    output: z.object({
      running: z.boolean(),
      images: z.array(z.object({ id: z.string(), repo: z.string(), tag: z.string(), bytes, createdAt: iso, inUse: z.boolean() })),
      volumes: z.array(z.object({ name: z.string(), bytes, inUse: z.boolean() })),
      reclaimableBytes: bytes,
    }),
  }),
  media_probe: def({
    description: "Duration, dimensions, frame rate and size of a video file.",
    input: z.object({ path: z.string() }),
    output: z.object({
      path: z.string(), exists: z.boolean(), durationSec: z.number(), width: z.number(), height: z.number(),
      fps: z.number(), bytes, codec: z.string(),
    }),
  }),
  commits_since: def({
    description: "The user's commits across all repos since a point in time, grouped by repo.",
    input: z.object({ since: z.string().describe('ISO date or git-style "yesterday", "last friday"'), author: z.string().optional() }),
    output: z.object({
      since: iso, total: z.number(),
      repos: z.array(z.object({
        repo: z.string(), repoName: z.string(),
        commits: z.array(z.object({
          sha: z.string(), short: z.string(), subject: z.string(), at: iso, filesChanged: z.number(), insertions: z.number(), deletions: z.number(),
          branch: z.string().optional().describe("set when the commit is not on the repo's default branch yet: the branch it is on"),
        })),
      })),
    }),
  }),
  toolchain: def({
    description: "Required vs installed Node version, package manager and version managers for a project folder.",
    input: z.object({ cwd: z.string() }),
    output: z.object({
      node: z.object({ required: z.string(), installed: z.string(), satisfies: z.boolean() }),
      packageManager: z.object({ name: z.string(), version: z.string(), lockfile: z.string() }),
      versionManagers: z.array(z.string()),
      nvmrc: z.string(),
    }),
  }),
  trash_list: def({
    description: "What is in the OS Trash: item names, file/folder kind, sizes, deletion dates and original locations when the Trash format records them. Never file contents. Volumes are included where the OS exposes their Trash.",
    input: z.object({ sort: z.enum(["size", "date"]).default("size"), limit: z.number().int().min(1).max(100).default(50) }),
    output: z.object({
      items: z.array(z.object({
        name: z.string(), kind: z.enum(["file", "folder"]), bytes, trashedAt: iso, originalPath: z.string(), volume: z.string(), path: z.string().describe("current absolute path inside the Trash"),
      })),
      totalBytes: bytes,
      count: z.number(),
      truncated: z.boolean(),
      message: z.string().describe("empty, or exactly what permission/problem kept the Trash from being read"),
    }),
  }),
  folder_find: def({
    description: "Find folders by name inside the user's home folder (or a narrower folder inside it). Returns folder paths, names, modification dates and optionally sizes. Never file contents; private folders are skipped.",
    input: z.object({
      name: z.string().min(1).max(80).refine((s) => !s.includes("/") && !s.includes("\0"), "a folder name, not a path"),
      under: scopedPath.optional().describe("absolute path inside the read scope"),
      withSize: z.boolean().default(false),
      limit: z.number().int().min(1).max(20).default(10),
    }),
    output: z.object({
      matches: z.array(z.object({ path: z.string(), name: z.string(), modifiedAt: iso, bytes, inCodeRoot: z.boolean() })),
      searched: z.array(z.string()),
      truncated: z.boolean(),
    }),
  }),
  folder_size: def({
    description: "How big a folder inside the user's home folder is, with its biggest direct children. Never reads file contents; private folders are refused. `partial` means the time budget ran out or some children could not be measured.",
    input: z.object({ path: scopedPath, top: z.number().int().min(1).max(12).default(8) }),
    output: z.object({
      path: z.string(), bytes, files: z.number(),
      children: z.array(z.object({ name: z.string(), bytes, kind: z.enum(["file", "folder", "other"]), reclaimable: z.boolean().optional().describe("true when this direct child is developer junk the existing DiskMap/trash_paths flow can reclaim") })),
      partial: z.boolean(),
      message: z.string(),
    }),
  }),

  agents_list: def({
    description: "The coding agents running on this machine (Claude Code, Codex, Copilot CLI, Gemini CLI, Antigravity CLI, Cursor's agent, Grok Build): for each, the folder and branch it works in, what it changed since its branch left the base and how much isn't committed, when it last wrote a file, its memory, the ports what it started listens on, and what the agent guard asked you about today. `overlaps`: agents in one folder, and agents in different folders of one project that changed the same files. Read-only.",
    input: z.object({}),
    output: z.object({ agents: z.array(AgentRow), overlaps: z.array(AgentOverlap), scannedAt: iso }),
  }),
  agent_keys: def({
    description: "Keys saved in coding agents' settings files (a command approved with \"don't ask again\" is saved as typed, a key in it included), in every repo under the code roots and in the home folder: which kind of key, which file, and whether git has it (pushed, in a commit, tracked, would be added, ignored). Never the key itself. `elsewhere`: keys in your own settings that no repo tracks.",
    input: z.object({}),
    output: z.object({ keys: z.array(SavedKey), elsewhere: z.number(), scannedAt: iso }),
  }),

  folder_autoruns: def({
    description: "What a folder runs on its own: hooks and helpers in coding agents' settings (Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor), the tool servers they start, VS Code tasks that run when the folder opens, dev container commands, npm install scripts, git hooks, .envrc, lines in AGENTS.md, CLAUDE.md and Cursor rules that tell an agent to run a script, and text in those files no one can see. For each: when it runs, what asks first, the script it runs (size, first lines, what it touches) and the commit that added it. Read-only; never says a command is safe.",
    input: z.object({ path: scopedPath.describe("the folder") }),
    output: z.object({ path: z.string(), top: z.string().describe("where its files were read: the git work tree's top, or the folder"), repo: z.boolean(), items: z.array(AutorunRow), checked: z.array(z.string()).describe("the files read, from the top"), scannedAt: iso }),
  }),

  what_changed: def({
    description: "What changed in a folder since a coding agent started there (when wat's terminal saw it start), or else since its branch left the main one: the files that deserve a look, each with why (something new that runs on its own, a key written into a file, tests deleted, taken out or skipped, CI edited, packages added or changed, a lockfile changed alone, a file deleted) and its changed lines with secrets taken out, then how many other files changed. Read-only; never calls a change good or bad.",
    input: z.object({ path: scopedPath.describe("the folder"), start: z.string().regex(/^[0-9a-f]{10}$/).optional().describe("one agent start wat's terminal saw; the newest in this folder when left out") }),
    output: z.object({
      path: z.string(), top: z.string().describe("the git work tree's top"), repo: z.boolean(),
      since: z.object({
        kind: z.enum(["agent", "branch", "push", "commit", "none"]).describe("agent: since an agent started; branch: since this branch left the main one; push: since the last push; commit: since the last commit; none: no commit yet"),
        who: z.string().describe("the agent, for agent"), at: z.string().describe("when the agent started (ISO), for agent"),
        ref: z.string().describe("the short commit compared with"), name: z.string().describe("the main branch, for branch"),
        key: z.string().describe("what file_put_back's since takes"),
      }),
      files: z.number().describe("files changed in all"),
      items: z.array(ChangedRow),
      others: z.array(z.string()).describe("the other changed files, where nothing stood out (the first 40)"),
      unread: z.number().describe("changed files wat didn't read: too many, or not knowable from when the agent started"),
      scannedAt: iso,
    }),
  }),

  field_guide: def({
    description: "The person's field guide: which of wat's commands they have met (a wat button ran it), how often, when, in which folder, and what it did the last time. Counts, dates and one line each; nothing else. Feeds FieldGuide and Home's guide row.",
    input: z.object({}),
    output: Guide,
  }),

  // ── mutations (run only from a user click) ──
  process_kill: def({
    mutation: true, destructive: true,
    description: "Stop a user-owned process. SIGTERM by default; SIGKILL only as an explicit second attempt. Refuses system and other users' processes.",
    input: z.object({ pid: z.number().int().positive(), signal: z.enum(["SIGTERM", "SIGKILL"]).optional() }),
    output: z.object({ ok: z.boolean(), pid: z.number(), signal: z.string(), stillRunning: z.boolean(), message: z.string() }),
  }),
  command_rerun: def({
    mutation: true,
    description: "Re-send a recorded command to the user's terminal (or copy it when the terminal can't be driven). `env` adds variables in front, e.g. {PORT: \"3001\"}.",
    input: z.object({ historyId: z.string(), env: z.record(z.string(), z.string()).optional() }),
    output: z.object({ ok: z.boolean(), method: z.enum(["tmux", "iterm", "terminal", "clipboard"]), command: z.string(), message: z.string() }),
  }),
  git_undo_commit: def({
    mutation: true,
    description: 'Undo the last commit without losing work. "soft" keeps changes staged, "mixed" keeps them unstaged, "amend-message" only rewrites the message.',
    input: z.object({ repo: z.string(), mode: z.enum(["soft", "mixed", "amend-message"]), message: z.string().optional() }),
    output: z.object({ ok: z.boolean(), mode: z.string(), sha: z.string(), message: z.string() }),
  }),
  git_discard_last: def({
    mutation: true, destructive: true,
    description: "Drop the last commit AND its changes. Always creates refs/wat/backup/<ts> first so it can be restored.",
    input: z.object({ repo: z.string() }),
    output: z.object({ ok: z.boolean(), backupRef: z.string(), sha: z.string(), message: z.string() }),
  }),
  git_revert: def({
    mutation: true,
    description: "Create a new commit that reverses a pushed commit (history is kept, so it suits a branch others pulled).",
    input: z.object({ repo: z.string(), sha: z.string() }),
    output: z.object({ ok: z.boolean(), newSha: z.string(), message: z.string() }),
  }),
  gitignore_add: def({
    mutation: true,
    description: "Append a pattern to the repo's .gitignore (no duplicates).",
    input: z.object({ repo: z.string(), pattern: z.string() }),
    output: z.object({ ok: z.boolean(), added: z.boolean(), message: z.string() }),
  }),
  git_untrack: def({
    mutation: true,
    description: "Stop tracking a file but keep it on disk (git rm --cached).",
    input: z.object({ repo: z.string(), path: z.string() }),
    output: z.object({ ok: z.boolean(), message: z.string() }),
  }),
  git_delete_branches: def({
    mutation: true, destructive: true,
    description: "Delete merged local branches with `git branch -d` (never -D). `remote: true` deletes them on origin instead, only those origin has merged into the default branch: a separate explicit step that leaves the machine.",
    input: z.object({ repo: z.string(), branches: z.array(z.string()), remote: z.boolean().optional() }),
    output: z.object({ ok: z.boolean(), deleted: z.array(z.string()), skipped: z.array(z.object({ name: z.string(), reason: z.string() })), message: z.string() }),
  }),
  trash_paths: def({
    mutation: true, destructive: true,
    description: "Move folders to the OS Trash (never rm). Only paths inside configured code roots and known cache locations are accepted.",
    input: z.object({ paths: z.array(z.string()) }),
    output: z.object({ ok: z.boolean(), bytesFreed: bytes, trashed: z.array(z.string()), refused: z.array(z.object({ path: z.string(), reason: z.string() })), message: z.string() }),
  }),
  docker_remove: def({
    mutation: true, destructive: true,
    description: "Remove unused Docker images and/or volumes by id/name.",
    input: z.object({ images: z.array(z.string()).optional(), volumes: z.array(z.string()).optional() }),
    output: z.object({ ok: z.boolean(), bytesFreed: bytes, message: z.string() }),
  }),
  media_convert: def({
    mutation: true,
    description: "Convert a clip with ffmpeg into a NEW file (never overwrites).",
    input: z.object({
      input: z.string(), output: z.string().optional(), width: z.number().int().min(64).max(3840),
      fps: z.number().min(1).max(60), start: z.number().min(0), end: z.number().min(0),
      format: z.enum(["gif", "mp4", "webm"]).default("gif"),
    }),
    output: z.object({ ok: z.boolean(), output: z.string(), bytes, message: z.string() }),
  }),
  package_add: def({
    mutation: true, asks: true,
    description: "Add packages to the project in `cwd` with the package manager its lockfile (or packageManager field) names: wat finds the manager, never the screen. Plain registry names only (dotenv, @types/node, zod@^4). Refuses a name already in package.json (its install is missing, not the dependency).",
    input: z.object({
      cwd: z.string().describe("absolute project folder (last.cwd)"),
      names: z.array(PackageSpec).min(1).max(8),
      dev: z.boolean().optional().describe("add as devDependencies"),
    }),
    output: z.object({ ok: z.boolean(), manager: z.string(), project: z.string(), added: z.array(z.string()), command: z.string(), message: z.string() }),
  }),
  docker_start: def({
    mutation: true, asks: true,
    description: "Start the Docker daemon without sudo (macOS: Docker Desktop; Linux: Docker Desktop or the docker service when no password is needed), then wait up to 60 s for it to answer. Says exactly what happened, and the command to run when it can't start Docker itself.",
    input: z.object({}),
    output: z.object({ ok: z.boolean(), running: z.boolean(), message: z.string() }),
  }),
  chmod_exec: def({
    mutation: true, asks: true,
    description: "Let the user run one file: adds only the owner's execute bit (u+x). The file must be a regular file inside the code roots; symlinks are refused.",
    input: z.object({ path: z.string().describe("absolute path of the file") }),
    output: z.object({ ok: z.boolean(), path: z.string(), mode: z.string().describe('octal, e.g. "755"'), message: z.string() }),
  }),
  git_pull_rebase: def({
    mutation: true, asks: true,
    description: "Bring in the new commits from the branch's upstream and replay the local ones on top (`git pull --rebase`, never --force). Writes refs/wat/backup/<ts> first. On a conflict it runs `git rebase --abort`, so nothing changes, and says so.",
    input: z.object({ repo: z.string() }),
    output: z.object({ ok: z.boolean(), backupRef: z.string(), pulled: z.number(), replayed: z.number(), message: z.string() }),
  }),
  git_push: def({
    mutation: true, asks: true,
    description: "Push the current branch to its upstream (never --force). `commits` is how many commits the button says it pushes: refused when that is no longer true, and when a commit adds a secret-looking file (.env, keys). Leaves the machine: its confirm names the remote branch and the count.",
    input: z.object({ repo: z.string(), commits: z.number().int().min(1).max(500) }),
    output: z.object({ ok: z.boolean(), remote: z.string(), branch: z.string(), pushed: z.number(), message: z.string() }),
  }),
  reveal_path: def({
    mutation: true,
    description: "Reveal an existing file or folder in the OS file manager (Finder on macOS, Files on Linux). Only paths inside the read-only home scope; it changes nothing on disk.",
    input: z.object({ path: scopedPath }),
    output: z.object({ ok: z.boolean(), path: z.string(), message: z.string() }),
  }),
  trash_put_back: def({
    mutation: true, asks: true,
    description: "Put one item back from the OS Trash to a known original location. Refuses when the original place is occupied, when the Trash metadata does not prove where it came from, or when the destination is outside the places wat may change.",
    input: z.object({ path: scopedPath.describe("current absolute path inside the Trash"), originalPath: scopedPath }),
    output: z.object({ ok: z.boolean(), path: z.string(), originalPath: z.string(), message: z.string() }),
  }),
  work_save: def({
    mutation: true, asks: true,
    description: "Save the uncommitted work in a folder (an agent's) to a new branch, wat/saved/<agent>-<time>: changed and new files, copied through a staging area of wat's own. The folder, its staging area, its branch and HEAD are left exactly as they are, so a running agent doesn't notice.",
    input: z.object({ path: z.string().describe("the agent's git folder (agents_list repo)"), agent: z.string().max(40).optional().describe("whose work, for the branch name: Claude Code") }),
    output: z.object({ ok: z.boolean(), branch: z.string(), sha: z.string(), files: z.number(), message: z.string() }),
  }),
  agent_key_remove: def({
    mutation: true, asks: true,
    description: "Take one saved approval that holds a key out of an agent's settings file (an agent_keys id). wat keeps a copy of the file first; the agent asks again before that command.",
    input: z.object({ file: scopedPath, id: z.string().regex(/^[0-9a-f]{16}$/) }),
    output: z.object({ ok: z.boolean(), message: z.string() }),
  }),
  autorun_off: def({
    mutation: true, asks: true,
    description: "Turn off one thing a folder runs on its own (a folder_autoruns id): the entry taken out of its file, every other byte left as it was, or the whole file (a Cursor rule, a git hook, .envrc) moved into wat's backups. wat keeps a copy first; Ctrl+Z puts it back.",
    input: z.object({ path: scopedPath.describe("the folder"), id: z.string().regex(/^[0-9a-f]{16}$/) }),
    output: z.object({ ok: z.boolean(), message: z.string() }),
  }),
  file_put_back: def({
    mutation: true, asks: true,
    description: "Put one file a what_changed read showed back as it was: its old text written back, a file that is new moved into wat's backups, or a deleted file made again. Refuses when the file changed since the read. wat keeps a copy first; Ctrl+Z undoes it.",
    input: z.object({
      path: scopedPath.describe("the folder"),
      file: z.string().min(1).max(4096).describe("the file, from the folder's top"),
      id: z.string().regex(/^[0-9a-f]{16}$/).describe("the what_changed item id"),
      since: z.string().regex(/^(?:|agent:[0-9a-f]{10}|[0-9a-f]{40,64})$/).describe("what_changed since.key"),
    }),
    output: z.object({ ok: z.boolean(), message: z.string() }),
  }),
  key_page_open: def({
    mutation: true,
    description: "Open the page where a kind of key is replaced, in the browser: Anthropic, OpenAI, GitHub, AWS, Google Cloud, Stripe or Slack (agent_keys site). Changes nothing.",
    input: z.object({ site: z.enum(["Anthropic", "OpenAI", "GitHub", "AWS", "Google Cloud", "Stripe", "Slack"]) }),
    output: z.object({ ok: z.boolean(), url: z.string(), message: z.string() }),
  }),
  clipboard_copy: def({
    mutation: true,
    description: "Copy text to the clipboard.",
    input: z.object({ text: z.string() }),
    output: z.object({ ok: z.boolean() }),
  }),
  open_url: def({
    mutation: true,
    description: "Open a localhost URL in the browser. Non-localhost URLs are refused.",
    input: z.object({ url: z.string() }),
    output: z.object({ ok: z.boolean(), message: z.string() }),
  }),
} as const;

export type ToolName = keyof typeof TOOLS;
export type ToolInput<N extends ToolName> = z.input<(typeof TOOLS)[N]["input"]>;
export type ToolOutput<N extends ToolName> = z.infer<(typeof TOOLS)[N]["output"]>;
export type ToolImpls = { [N in ToolName]: (args: z.infer<(typeof TOOLS)[N]["input"]>) => Promise<ToolOutput<N>> };

export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];
export const isMutation = (name: string) => !!(TOOLS as Record<string, Def>)[name]?.mutation;
export const isDestructive = (name: string) => !!(TOOLS as Record<string, Def>)[name]?.destructive;
/** Its button asks first, naming what it touches: destructive tools, and the ones that edit the project or leave the machine. */
export const asksFirst = (name: string) => isDestructive(name) || !!(TOOLS as Record<string, Def>)[name]?.asks;

/** ToolSpec[] for OpenUI prompt generation (MCP-like shape). */
export function toolSpecs() {
  return TOOL_NAMES.map((name) => {
    const t = TOOLS[name] as Def;
    return {
      name,
      description: t.description,
      inputSchema: z.toJSONSchema(t.input) as Record<string, unknown>,
      outputSchema: z.toJSONSchema(t.output) as Record<string, unknown>,
      annotations: { readOnlyHint: !t.mutation, destructiveHint: !!t.destructive },
    };
  });
}

/**
 * A null where an argument is optional means "not given": a program cut off mid-call
 * (`{mergedOnly: ` at the end of the stream) is closed with nulls, and a model may write
 * null for "no value". A required argument that is null is still refused.
 */
export function dropNullOptionals(input: z.ZodObject<any>, args: unknown): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const shape = input.shape as Record<string, z.ZodType>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) if (!(v === null && shape[k]?.safeParse(undefined).success)) out[k] = v;
  return out;
}

/**
 * Wrap implementations so every call is zod-validated on the way in. Unknown tools
 * and bad args throw; this is the single choke point between a generated screen
 * and the machine.
 */
export function guard(impls: Partial<ToolImpls>): Record<string, (args: Record<string, unknown>) => Promise<unknown>> {
  const out: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {};
  for (const name of TOOL_NAMES) {
    const impl = impls[name] as ((a: unknown) => Promise<unknown>) | undefined;
    out[name] = async (args) => {
      if (!impl) throw new Error(`${name} is not available on this machine`);
      const input = (TOOLS[name] as Def).input;
      const parsed = input.safeParse(dropNullOptionals(input, args ?? {}));
      if (!parsed.success) throw new Error(`${name}: invalid arguments (${parsed.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")})`);
      return impl(parsed.data);
    };
  }
  return out;
}
