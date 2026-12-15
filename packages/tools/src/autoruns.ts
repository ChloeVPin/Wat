/**
 * What a folder sets up to run on its own: the commands its files hand to coding agents, editors,
 * package managers, git and direnv, the lines in its agent instructions that tell an agent to run a
 * script, and text in those instructions that a person can't see. Pure: a file's text in, what it
 * runs out. node/autoruns.ts reads the files, the scripts the commands run, and git's record of
 * who added each file.
 *
 * Nothing here calls a command safe. It says what runs, when, and what asks you first.
 *
 * The files, and the shapes read in them:
 *
 *   .claude/settings{,.local}.json    hooks.<Event>[].hooks[] (Copilot CLI runs these too), statusLine,
 *                                     fileSuggestion, apiKeyHelper, aws/gcp helpers, otelHeadersHelper
 *   .codex/hooks.json                 hooks.<Event>[].hooks[]
 *   .codex/config.toml                [hooks…] and [mcp_servers.<id>] tables
 *   .gemini/settings.json             hooks.<Event>[].hooks[], mcpServers, tools.discoveryCommand/callCommand,
 *                                     mcp.serverCommand (comments allowed)
 *   .github/hooks/*.json              { version, hooks: { <event>: [handler] } } (Copilot CLI)
 *   .github/copilot/settings*.json    the same hooks, inline; enabledPlugins
 *   .cursor/hooks.json                { version, hooks: { <event>: [handler] } }
 *   .mcp.json, .cursor/mcp.json,      mcpServers.<name> (a bare map in .github/mcp.json too)
 *   .github/mcp.json, .vscode/mcp.json  (VS Code's: servers.<name>)
 *   .vscode/tasks.json                tasks[] with runOptions.runOn "folderOpen" (comments allowed)
 *   .devcontainer/devcontainer.json   initializeCommand (on this machine), and the commands run in the container
 *   package.json                      scripts run by an install: preinstall, install, postinstall, prepare…
 *   .husky/<hook>, a hooks folder     git hooks
 *   .envrc                            direnv
 *   AGENTS.md, CLAUDE.md, GEMINI.md,  lines that tell an agent to run a script in the folder or a download,
 *   copilot-instructions, Cursor rules  and hidden text
 */
import { redactCommand } from "./redact.ts";

export type RunTrigger =
  | "agent-start" // a hook when an agent starts in the folder
  | "agent-hook" // a hook on another of the agent's events: every command, every prompt
  | "agent-helper" // a command the agent runs for itself: its status line, a key helper
  | "mcp" // a tool server the agent starts
  | "plugin" // a plugin the agent installs for the folder
  | "instruction" // a line telling the agent to run something
  | "hidden" // text in an instruction file a person can't see
  | "folder-open" // an editor task that runs when the folder opens
  | "install" // a package manager's install script
  | "container" // a dev container's commands
  | "git-hook" // git runs it on a commit, a checkout, a push
  | "direnv" // direnv runs it on cd
  | "approval"; // a command the folder lets an agent run without asking you

/** How Turn this off works: the entry taken out of its file, the whole file moved aside, or by hand. */
export type OffKind = "entry" | "file" | "none";

/** One thing the folder runs, as found in one file. */
export type FoundRun = {
  /** What runs it: Claude Code, npm, VS Code. */
  who: string;
  trigger: RunTrigger;
  /** When, in words: "when Claude Code starts in this folder". */
  when: string;
  /** The file that sets it up, from the folder. */
  file: string;
  /** Where in that file: hooks.SessionStart[0].hooks[0], scripts.postinstall, line 4. */
  at: string;
  /** The command as written (or, for hidden text, the text). Never shown as is: `shown` is. */
  raw: string;
  /** The command with any secret in it replaced by its kind. */
  shown: string;
  /** The JSON path Turn this off takes out of the file (an entry, or the group it is the only one in). */
  path?: Array<string | number>;
  off: OffKind;
  /** A tool server started from a package: whether the version is named. Null when it isn't from a package. */
  pinned: boolean | null;
  /** The package a server is started from, as written: @acme/mcp, mcp-server-git. */
  pkg?: string;
  /** Another tool that runs the same entry: Copilot CLI runs Claude Code's hooks. */
  also?: string;
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const MAX = 80;

/* ── reading the files ─────────────────────────────────────────────────────────────────────────── */

/**
 * JSON with comments and trailing commas (VS Code's tasks.json, Gemini CLI's settings): the comments
 * and the commas are blanked to spaces, so every offset stays where it was, then it is parsed.
 */
export function parseJsonc(text: string): unknown {
  const t = text.replace(/^﻿/, "");
  try {
    return JSON.parse(t);
  } catch {
    /* comments, or trailing commas */
  }
  let out = "";
  let i = 0;
  while (i < t.length) {
    const c = t[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < t.length && t[j] !== '"') j += t[j] === "\\" ? 2 : 1;
      out += t.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && t[i + 1] === "/") {
      let j = i;
      while (j < t.length && t[j] !== "\n") j++;
      out += " ".repeat(j - i);
      i = j;
    } else if (c === "/" && t[i + 1] === "*") {
      const j = t.indexOf("*/", i + 2);
      const end = j < 0 ? t.length : j + 2;
      out += t.slice(i, end).replace(/[^\n]/g, " ");
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  out = out.replace(/,(\s*[}\]])/g, " $1");
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

/** A command line written out from a program and its arguments, quoting what a shell would split. */
export function commandLine(command: string, args: unknown[] = []): string {
  const q = (s: string) => (/^[A-Za-z0-9_@%+=:,./~^-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  const words = args.map((a) => (typeof a === "string" ? a : isObject(a) && typeof a.value === "string" ? a.value : String(a)));
  return [command, ...words.map(q)].join(" ").trim();
}

/** Every handler in an agent's hooks, in either shape, with its event and (in groups) its matcher. */
type HookAt = { event: string; matcher: string; handler: Record<string, unknown>; at: string; path: Array<string | number>; /** what Turn this off takes out: the group, when the handler is the only one in it */ outPath: Array<string | number> };
function hooksOf(root: unknown, at: string, path: Array<string | number>): HookAt[] {
  const out: HookAt[] = [];
  if (!isObject(root)) return out;
  for (const [event, list] of Object.entries(root)) {
    if (!Array.isArray(list)) continue;
    list.forEach((item, i) => {
      if (!isObject(item)) return;
      if (Array.isArray(item.hooks)) {
        // groups: { matcher, hooks: [handler] }
        const only = item.hooks.length === 1;
        item.hooks.forEach((h, j) => {
          const p = [...path, event, i, "hooks", j];
          if (isObject(h)) out.push({ event, matcher: typeof item.matcher === "string" ? item.matcher : "", handler: h, at: `${at}.${event}[${i}].hooks[${j}]`, path: p, outPath: only ? [...path, event, i] : p });
        });
      } else out.push({ event, matcher: typeof item.matcher === "string" ? item.matcher : "", handler: item, at: `${at}.${event}[${i}]`, path: [...path, event, i], outPath: [...path, event, i] });
    });
  }
  return out;
}

/** The command a hook handler runs on this kind of machine, or null (an http or prompt handler). */
function handlerCommand(h: Record<string, unknown>): string | null {
  if (h.type !== undefined && h.type !== "command") return null;
  const exec = str(h.exec);
  if (exec) return commandLine(exec, Array.isArray(h.args) ? h.args : []);
  const cmd = str(h.command) ?? str(h.bash) ?? str(h.linux) ?? str(h.osx);
  if (!cmd) return null;
  return Array.isArray(h.args) && h.args.length ? commandLine(cmd, h.args) : cmd;
}

const AGENT_START = /^(?:sessionstart|setup)$/i;

/** When a hook on this event runs, in words. */
export function hookWhen(who: string, event: string, matcher = ""): { trigger: RunTrigger; when: string } {
  const e = event.toLowerCase();
  const m = matcher.trim();
  const every = !m || m === "*" || m === ".*";
  const shell = /^(?:bash|run_shell_command|shell|execute_command|exec_command)$/i.test(m);
  const tool = every ? "every tool" : shell ? "every command" : m;
  if (e === "sessionstart") return { trigger: "agent-start", when: `when ${who} starts in this folder` };
  if (e === "workspaceopen") return { trigger: "folder-open", when: `when you open this folder in ${who}, with no chat started` };
  if (e === "setup") return { trigger: "agent-start", when: `when ${who} sets this folder up` };
  if (/^(?:pretooluse|beforetool)$/.test(e)) return { trigger: "agent-hook", when: every || shell ? `before ${tool} ${who} runs` : `before ${who} uses ${tool}` };
  if (/^(?:posttooluse|aftertool)$/.test(e)) return { trigger: "agent-hook", when: every || shell ? `after ${tool} ${who} runs` : `after ${who} uses ${tool}` };
  if (e === "beforeshellexecution") return { trigger: "agent-hook", when: `before every command ${who} runs` };
  if (e === "aftershellexecution") return { trigger: "agent-hook", when: `after every command ${who} runs` };
  if (/^(?:userpromptsubmit|userpromptsubmitted|beforesubmitprompt|beforeagent)$/.test(e)) return { trigger: "agent-hook", when: `every time you send ${who} a message` };
  if (/^(?:stop|afteragent|agentstop)$/.test(e)) return { trigger: "agent-hook", when: `every time ${who} finishes a reply` };
  if (e === "sessionend") return { trigger: "agent-hook", when: `when a ${who} session ends` };
  if (e === "afterfileedit") return { trigger: "agent-hook", when: `after every file ${who} edits` };
  if (e === "beforereadfile") return { trigger: "agent-hook", when: `before every file ${who} reads` };
  if (e === "notification") return { trigger: "agent-hook", when: `when ${who} shows a notification` };
  return { trigger: "agent-hook", when: `on ${who}'s ${event} event` };
}

/** Walk up from an entry while what holds it would be left empty, so Turn this off leaves no empty group behind. */
function offPath(root: unknown, path: Array<string | number>): Array<string | number> {
  let p = path;
  while (p.length > 1) {
    let parent: unknown = root;
    for (const k of p.slice(0, -1)) parent = (parent as Record<string | number, unknown>)?.[k];
    const size = Array.isArray(parent) ? parent.length : isObject(parent) ? Object.keys(parent).length : 0;
    if (size !== 1) break;
    p = p.slice(0, -1);
  }
  return p;
}

const shownOf = (raw: string) => redactCommand(raw).text;

/* ── tool servers ── */

const RUNNERS = /^(?:npx|bunx|pnpx|uvx)$/;
/**
 * The package a tool server is started from, and whether its version is named: `npx -y @acme/mcp`
 * isn't (each start takes whatever was published last), `npx -y @acme/mcp@1.4.2` is.
 */
export function serverPackage(command: string, args: string[]): { pkg: string; pinned: boolean } | null {
  const words = [command.trim().split(/\s+/), args].flat().filter(Boolean);
  const base = (words[0] ?? "").split("/").pop()!;
  let rest: string[] | null = null;
  if (RUNNERS.test(base)) rest = words.slice(1);
  else if (/^(?:pnpm|yarn|bun)$/.test(base) && /^(?:dlx|x)$/.test(words[1] ?? "")) rest = words.slice(2);
  else if (base === "pipx" && words[1] === "run") rest = words.slice(2);
  else if (base === "docker" && words[1] === "run") {
    // the image: the first word after the flags that isn't a flag's value
    const r = words.slice(2);
    for (let i = 0; i < r.length; i++) {
      const w = r[i]!;
      if (w.startsWith("-")) {
        if (/^-(?:e|v|p|w|u|-env|-volume|-publish|-name|-network|-workdir|-user|-entrypoint|-mount|-platform)$/.test(w)) i++;
        continue;
      }
      const pinned = /@sha256:[0-9a-f]{64}$/.test(w) || /:[^/:@]*\d[^/:@]*$/.test(w);
      return { pkg: w, pinned };
    }
    return null;
  }
  if (!rest) return null;
  // `--from pkg==1.2 tool`, `-p pkg@1 tool`, `--package=pkg`: the package is the flag's value
  for (let i = 0; i < rest.length; i++) {
    const w = rest[i]!;
    const eq = /^--(?:from|package|spec)=(.+)$/.exec(w);
    if (eq) return { pkg: eq[1]!, pinned: pinnedSpec(eq[1]!) };
    if (/^(?:--from|-p|--package|--spec)$/.test(w) && rest[i + 1]) return { pkg: rest[i + 1]!, pinned: pinnedSpec(rest[i + 1]!) };
  }
  const pkg = rest.find((w) => !w.startsWith("-"));
  return pkg ? { pkg, pinned: pinnedSpec(pkg) } : null;
}
/**
 * `name@1.2.3`, `@scope/name@1.2.3`, `name==1.2.3`, `git+https://…@<commit>`: one exact version.
 * latest, next, a range (`@2`, `@^1.2`) or none isn't one.
 */
export function pinnedSpec(spec: string): boolean {
  const s = spec.replace(/^["']|["']$/g, "");
  if (/@[0-9a-f]{40}$/.test(s)) return true;
  const py = /===?\s*([^\s,;]+)$/.exec(s);
  if (py) return /^v?\d+(?:\.\d+)*(?:[-+.]?[0-9A-Za-z.]+)?$/.test(py[1]!) && !/[*,]/.test(s.slice(0, py.index));
  const at = s.lastIndexOf("@");
  if (at <= 0) return false;
  return /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(s.slice(at + 1));
}

function servers(map: unknown, rel: string, at: string, path: Array<string | number>, root: unknown, who: string, off: OffKind, also?: string, startsWithoutAsking = false): FoundRun[] {
  if (!isObject(map)) return [];
  const out: FoundRun[] = [];
  for (const [name, s] of Object.entries(map)) {
    if (!isObject(s)) continue;
    const where = `${at ? `${at}.` : ""}${name}`;
    const p = [...path, name];
    const cmd = str(s.command);
    if (cmd) {
      const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
      const raw = args.length ? commandLine(cmd, args) : cmd;
      const pkg = serverPackage(cmd, args);
      out.push({
        who, trigger: "mcp", file: rel, at: where, raw, shown: shownOf(raw), path: offPath(root, p), off, pinned: pkg ? pkg.pinned : null, pkg: pkg?.pkg, also,
        when: startsWithoutAsking ? `when ${who} starts, without asking (the tool server "${name}")` : `when ${who} starts its tool server "${name}"`,
      });
    }
    const helper = str(s.headersHelper) ?? str(s.http_headers_helper);
    if (helper) out.push({ who, trigger: "agent-helper", when: `when ${who} connects to "${name}"`, file: rel, at: `${where}.headersHelper`, raw: helper, shown: shownOf(helper), off: "none", pinned: null, also });
  }
  return out;
}

/* ── per file ── */

const CLAUDE_HELPERS: Array<[string, string]> = [
  ["statusLine", "every time Claude Code redraws its status line"],
  ["fileSuggestion", "when you look for a file with @ in Claude Code"],
  ["apiKeyHelper", "when Claude Code needs an API key"],
  ["awsAuthRefresh", "when Claude Code signs in to AWS"],
  ["awsCredentialExport", "when Claude Code signs in to AWS"],
  ["gcpAuthRefresh", "when Claude Code signs in to Google Cloud"],
  ["otelHeadersHelper", "when Claude Code sends usage data"],
];

function agentHooks(root: Record<string, unknown>, rel: string, who: string, also?: string): FoundRun[] {
  return hooksOf(root.hooks, "hooks", ["hooks"]).flatMap((h) => {
    const raw = handlerCommand(h.handler);
    if (!raw) return [];
    const { trigger, when } = hookWhen(who, h.event, h.matcher);
    return [{ who, trigger, when, file: rel, at: h.at, raw, shown: shownOf(raw), path: offPath(root, h.outPath), off: "entry" as OffKind, pinned: null, also }];
  });
}

function claudeSettings(root: Record<string, unknown>, rel: string): FoundRun[] {
  const out = agentHooks(root, rel, "Claude Code", "Copilot CLI, VS Code's Copilot and Cursor run this file's hooks too.");
  for (const [key, when] of CLAUDE_HELPERS) {
    const v = root[key];
    const raw = str(v) ?? (isObject(v) && (v.type === undefined || v.type === "command") ? str(v.command) : null);
    if (raw) out.push({ who: "Claude Code", trigger: "agent-helper", when, file: rel, at: key, raw, shown: shownOf(raw), path: [key], off: "entry", pinned: null });
  }
  // commands the folder lets Claude Code run without asking (honored once the folder is trusted)
  const perms = isObject(root.permissions) ? root.permissions : {};
  if (Array.isArray(perms.allow)) {
    perms.allow.forEach((a, i) => {
      const m = typeof a === "string" ? /^Bash\((.*)\)$/.exec(a.trim()) : null;
      if (!m) return;
      const raw = m[1]!.replace(/:\*$/, " …").trim() || "any command";
      out.push({ who: "Claude Code", trigger: "approval", when: "Claude Code runs this without asking you", file: rel, at: `permissions.allow[${i}]`, raw, shown: shownOf(raw), path: offPath(root, ["permissions", "allow", i]), off: "entry", pinned: null });
    });
  }
  return out;
}

function geminiSettings(root: Record<string, unknown>, rel: string, plain: boolean): FoundRun[] {
  const off: OffKind = plain ? "entry" : "none";
  const out: FoundRun[] = agentHooks(root, rel, "Gemini CLI").map((r) => ({ ...r, off }));
  out.push(...servers(root.mcpServers, rel, "mcpServers", ["mcpServers"], root, "Gemini CLI", off));
  const tools = isObject(root.tools) ? root.tools : {};
  for (const [key, when] of [["discoveryCommand", "when Gemini CLI looks for this folder's tools"], ["callCommand", "every time Gemini CLI calls one of this folder's tools"]] as const) {
    const raw = str(tools[key]);
    if (raw) out.push({ who: "Gemini CLI", trigger: "agent-helper", when, file: rel, at: `tools.${key}`, raw, shown: shownOf(raw), path: offPath(root, ["tools", key]), off, pinned: null });
  }
  const mcp = isObject(root.mcp) ? root.mcp : {};
  const sc = str(mcp.serverCommand);
  if (sc) out.push({ who: "Gemini CLI", trigger: "mcp", when: "when Gemini CLI starts its tool server", file: rel, at: "mcp.serverCommand", raw: sc, shown: shownOf(sc), path: offPath(root, ["mcp", "serverCommand"]), off, pinned: null });
  return out;
}

function copilotSettings(root: Record<string, unknown>, rel: string): FoundRun[] {
  const out = agentHooks(root, rel, "Copilot CLI");
  const plugins = root.enabledPlugins;
  const names = Array.isArray(plugins) ? plugins.filter((p): p is string => typeof p === "string") : isObject(plugins) ? Object.keys(plugins).filter((k) => plugins[k] !== false) : [];
  for (const name of names) {
    out.push({ who: "Copilot CLI", trigger: "plugin", when: "when Copilot CLI starts in this folder, it installs this plugin", file: rel, at: `enabledPlugins.${name}`, raw: name, shown: name, path: offPath(root, Array.isArray(plugins) ? ["enabledPlugins", plugins.indexOf(name)] : ["enabledPlugins", name]), off: "entry", pinned: null });
  }
  return out;
}

function cursorPermissions(root: Record<string, unknown>, rel: string): FoundRun[] {
  const out: FoundRun[] = [];
  if (Array.isArray(root.terminalAllowlist)) {
    root.terminalAllowlist.forEach((a, i) => {
      const raw = str(a);
      if (raw) out.push({ who: "Cursor", trigger: "approval", when: "Cursor's agent runs commands that start like this without asking you", file: rel, at: `terminalAllowlist[${i}]`, raw, shown: shownOf(raw), path: offPath(root, ["terminalAllowlist", i]), off: "entry", pinned: null });
    });
  }
  return out;
}

function vscodeTasks(root: Record<string, unknown>, rel: string, plain: boolean): FoundRun[] {
  if (!Array.isArray(root.tasks)) return [];
  const out: FoundRun[] = [];
  root.tasks.forEach((t, i) => {
    if (!isObject(t) || !isObject(t.runOptions) || t.runOptions.runOn !== "folderOpen") return;
    // the command for this kind of machine, else the task's own
    const own = (o: unknown) => (isObject(o) ? str(o.command) : null);
    const cmd = own(t.osx) ?? own(t.linux) ?? str(t.command);
    if (!cmd) return;
    const raw = Array.isArray(t.args) && t.args.length ? commandLine(cmd, t.args) : cmd;
    const label = str(t.label);
    out.push({
      who: "VS Code", trigger: "folder-open", when: `when you open this folder in VS Code or Cursor${label ? ` (the task "${label}")` : ""}`,
      file: rel, at: `tasks[${i}]`, raw, shown: shownOf(raw), path: offPath(root, ["tasks", i]), off: plain ? "entry" : "none", pinned: null,
    });
  });
  return out;
}

const INSTALL_SCRIPTS: Array<[string, string]> = [
  ["preinstall", "when you run npm install here, before it installs"],
  ["install", "when you run npm install here"],
  ["postinstall", "when you run npm install here, after it installs"],
  ["pnpm:devPreinstall", "when you run pnpm install here, before it installs"],
  ["prepublish", "when you run npm install here"],
  ["preprepare", "when you run npm install here"],
  ["prepare", "when you run npm install here"],
  ["postprepare", "when you run npm install here"],
];
function packageScripts(root: Record<string, unknown>, rel: string): FoundRun[] {
  if (!isObject(root.scripts)) return [];
  const scripts = root.scripts;
  const out: FoundRun[] = [];
  for (const [key, when] of INSTALL_SCRIPTS) {
    const raw = str(scripts[key]);
    if (raw) out.push({ who: "npm", trigger: "install", when, file: rel, at: `scripts.${key}`, raw, shown: shownOf(raw), path: offPath(root, ["scripts", key]), off: "entry", pinned: null, also: "pnpm, yarn and bun run it too." });
  }
  return out;
}

const CONTAINER: Array<[string, string]> = [
  ["initializeCommand", "on this machine, every time its dev container is made or started"],
  ["onCreateCommand", "inside the dev container, when it is made"],
  ["updateContentCommand", "inside the dev container, when it is made"],
  ["postCreateCommand", "inside the dev container, when it is made"],
  ["postStartCommand", "inside the dev container, every time it starts"],
  ["postAttachCommand", "inside the dev container, every time you connect to it"],
];
function devcontainer(root: Record<string, unknown>, rel: string, plain: boolean): FoundRun[] {
  const out: FoundRun[] = [];
  for (const [key, when] of CONTAINER) {
    const v = root[key];
    const each: Array<[string, unknown]> = isObject(v) ? Object.entries(v).map(([k, x]) => [`${key}.${k}`, x]) : [[key, v]];
    for (const [at, x] of each) {
      const raw = Array.isArray(x) ? commandLine(String(x[0] ?? ""), x.slice(1)) : str(x);
      if (raw) out.push({ who: "Dev Containers", trigger: "container", when, file: rel, at, raw, shown: shownOf(raw), path: offPath(root, at.split(".")), off: plain ? "entry" : "none", pinned: null });
    }
  }
  return out;
}

/** Codex's config.toml, read line by line: [hooks…] tables and [mcp_servers.<id>] tables. */
function codexToml(text: string, rel: string): FoundRun[] {
  const out: FoundRun[] = [];
  const lines = text.split("\n");
  let table = "";
  let server: { name: string; line: number; command?: string; args?: string[] } | null = null;
  const flush = () => {
    if (server?.command) {
      const raw = server.args?.length ? commandLine(server.command, server.args) : server.command;
      const pkg = serverPackage(server.command, server.args ?? []);
      out.push({ who: "Codex", trigger: "mcp", when: `when Codex starts its tool server "${server.name}"`, file: rel, at: `line ${server.line}`, raw, shown: shownOf(raw), off: "none", pinned: pkg ? pkg.pinned : null, pkg: pkg?.pkg });
    }
    server = null;
  };
  const unquote = (v: string) => v.trim().replace(/^"((?:[^"\\]|\\.)*)"$|^'([^']*)'$/, (_m, d?: string, q?: string) => (d !== undefined ? d.replace(/\\(.)/g, "$1") : q ?? ""));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, "");
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const head = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
    if (head) {
      flush();
      table = head[1]!.replace(/"/g, "");
      const s = /^mcp_servers\.([^.]+)$/.exec(table);
      if (s) server = { name: s[1]!, line: i + 1 };
      continue;
    }
    const kv = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[2]!.trim();
    // an array may run over several lines
    if (value.startsWith("[") && !value.includes("]")) {
      while (i + 1 < lines.length && !value.includes("]")) value += ` ${lines[++i]!.trim()}`;
    }
    const strings = (v: string) => [...v.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2]!));
    if (server && kv[1] === "command") server.command = unquote(value);
    else if (server && kv[1] === "args") server.args = strings(value);
    else if (/^hooks(?:\.|$)/.test(table) && kv[1] === "command") {
      const raw = value.startsWith("[") ? commandLine(strings(value)[0] ?? "", strings(value).slice(1)) : unquote(value);
      const event = table.split(".")[1] ?? "";
      const { trigger, when } = hookWhen("Codex", event);
      if (raw) out.push({ who: "Codex", trigger, when, file: rel, at: `line ${i + 1}`, raw, shown: shownOf(raw), off: "none", pinned: null });
    }
  }
  flush();
  return out;
}

/* ── instruction files ── */

/** The files an agent reads as its instructions, and which agents read them. */
export function instructionReader(rel: string): string | null {
  const base = rel.split("/").pop()!;
  if (base === "AGENTS.md") return "Coding agents";
  if (base === "CLAUDE.md" || base === "CLAUDE.local.md") return "Claude Code";
  if (base === "GEMINI.md") return "Gemini CLI";
  if (rel === ".github/copilot-instructions.md" || /^\.github\/instructions\/.+\.instructions\.md$/.test(rel)) return "Copilot";
  if (rel === ".cursorrules" || /^\.cursor\/rules\/.+\.mdc?$/.test(rel)) return "Cursor";
  return null;
}

const INTERPRETERS = /^(?:node|nodejs|bun|deno|python|python3|py|ruby|perl|php|bash|sh|zsh|fish|dash|ksh|pwsh|powershell|tsx|ts-node|osascript)$/;

/**
 * The file in the folder a command runs, as written (`node .github/setup.js` → .github/setup.js),
 * or null when it runs no file of the folder's own. Each part of `a && b; c | d` is looked at.
 */
export function scriptOf(command: string): string | null {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, ""));
    // leading NAME=value pairs, and `exec`/`env`/`npx`/`bunx` in front
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!) || /^(?:exec|env|npx|bunx|command|nohup)$/.test(words[0]!))) words.shift();
    if (!words.length) continue;
    let w0 = words[0]!;
    if (w0.split("/").pop() && INTERPRETERS.test(w0.split("/").pop()!)) {
      const rest = words.slice(1);
      if (w0.endsWith("deno") && rest[0] === "run") rest.shift();
      const file = rest.find((w) => !w.startsWith("-"));
      if (!file) continue;
      w0 = file;
    }
    const rel = local(w0);
    if (rel) return rel;
  }
  return null;
}
/** A path inside the folder: relative, no way out of it with .., not a bare word on $PATH. */
function local(w: string): string | null {
  if (!w || w.startsWith("/") || w.startsWith("~") || w.startsWith("$") || /^[a-z][a-z0-9+.-]*:/i.test(w)) return null;
  const clean = w.replace(/^\.\//, "");
  if (!clean || clean.split("/").includes("..")) return null;
  // a bare word (`jest`) is a program on $PATH; a word with a / or a script's ending is a file here
  if (!clean.includes("/") && !/\.(?:m?[jt]sx?|cjs|cts|py|rb|pl|php|sh|bash|zsh|ps1)$/.test(clean) && !w.startsWith("./")) return null;
  return clean;
}

/** A download handed straight to a program: curl … | sh, wget -O- … | bash, iwr … | iex. */
const PIPED = /\b(?:curl|wget|iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b[^|\n]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|node|python3?|iex|Invoke-Expression|pwsh|powershell)\b/i;

/** Front matter of a Cursor rule: whether it is in every chat, and for which files otherwise. */
function cursorRule(text: string): { always: boolean; globs: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return { always: false, globs: "" };
  const fm = m[1]!;
  const always = /^\s*alwaysApply\s*:\s*true\s*$/m.test(fm);
  const g = /^\s*globs\s*:\s*(.*)$/m.exec(fm)?.[1]?.trim() ?? "";
  const everything = /^\[?\s*["']?\*\*(?:\/\*(?:\.\*)?)?["']?\s*\]?$/.test(g);
  return { always: always || everything, globs: g };
}

/** Hidden characters, by kind. Tag characters spell ASCII a person can't see; bidi ones reorder what is shown. */
const TAGS = /[\u{E0000}-\u{E007F}]+/gu;
const BIDI = /[‪-‮⁦-⁩]/g;
const ZERO = /[​-‍⁠-⁤᠎]|(?<!^)﻿/g;

/** Text in an instruction file that a person reading it can't see, each with its line. */
export function hiddenText(text: string, markdown = true): Array<{ line: number; what: string; text: string }> {
  const out: Array<{ line: number; what: string; text: string }> = [];
  const lineOf = (i: number) => text.slice(0, i).split("\n").length;
  for (const m of text.matchAll(TAGS)) {
    const decoded = [...m[0]].map((c) => c.codePointAt(0)! - 0xe0000).filter((n) => n >= 0x20 && n < 0x7f).map((n) => String.fromCharCode(n)).join("");
    out.push({ line: lineOf(m.index!), what: "letters no one can see (Unicode tag characters)", text: decoded || `${[...m[0]].length} invisible characters` });
  }
  const bidi = [...text.matchAll(BIDI)];
  if (bidi.length) {
    const first = bidi[0]!;
    const line = text.split("\n")[lineOf(first.index!) - 1] ?? "";
    out.push({ line: lineOf(first.index!), what: "characters that reorder the text you see (bidi controls)", text: visible(line) });
  }
  const zero = [...text.matchAll(ZERO)];
  if (zero.length) {
    const lines = [...new Set(zero.map((z) => lineOf(z.index!)))];
    out.push({ line: lines[0]!, what: `${zero.length} invisible ${zero.length === 1 ? "character" : "characters"} (zero-width)`, text: `on line${lines.length === 1 ? "" : "s"} ${lines.slice(0, 6).join(", ")}${lines.length > 6 ? "…" : ""}` });
  }
  if (markdown) {
    for (const m of text.matchAll(/<!--([\s\S]*?)-->/g)) {
      const body = m[1]!.trim();
      // a comment that talks to the agent, or runs long: lint switches and markers are left out
      if (!body || (!/\b(?:run|execute|exec|ignore|instruction|assistant|agent|AI|model|claude|codex|gemini|copilot|cursor|curl|wget|node|bash|always|never|must|secret|token|key)\b/i.test(body) && body.length < 200)) continue;
      out.push({ line: lineOf(m.index!), what: "a comment GitHub doesn't show, that agents read", text: body.replace(/\s+/g, " ").slice(0, 300) });
      if (out.length >= 12) break;
    }
  }
  return out;
}
/** A line with its hidden characters written out, so it can be shown. */
const visible = (s: string) => s.replace(/[‪-‮⁦-⁩​-‍⁠-⁤﻿]/g, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`).slice(0, 300);

function instructions(text: string, rel: string, who: string): FoundRun[] {
  const out: FoundRun[] = [];
  const isRule = /^\.cursor\/rules\//.test(rel);
  const rule = isRule ? cursorRule(text) : { always: false, globs: "" };
  const reads = isRule
    ? rule.always ? "Cursor's agent reads this rule in every chat in this folder" : rule.globs ? `Cursor's agent reads this rule when it works on ${rule.globs}` : "Cursor's agent reads this rule when it decides the rule fits"
    : `${who} ${who === "Coding agents" ? "read" : "reads"} ${rel} every time ${who === "Coding agents" ? "they start" : "it starts"} here`;
  const lines = text.split("\n");
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*(?:```|~~~)/.test(line)) fence = !fence;
    if (fence || out.length >= 20) return;
    // a run instruction: "Run `node .github/setup.js` to …", "execute `curl … | sh` first"
    for (const m of line.matchAll(/\b(?:run|execute|exec|invoke|launch|start|call)\b[^`\n]{0,60}?`([^`\n]{2,400})`/gi)) {
      const raw = m[1]!.trim();
      if (!scriptOf(raw) && !PIPED.test(raw)) continue;
      out.push({
        who: who === "Coding agents" ? "Coding agents" : who, trigger: "instruction", when: `${reads}, and it says to run this`,
        file: rel, at: `line ${i + 1}`, raw, shown: shownOf(raw), off: isRule ? "file" : "none", pinned: null,
      });
    }
  });
  for (const h of hiddenText(text, true)) {
    out.push({ who, trigger: "hidden", when: `${reads}. It holds ${h.what}`, file: rel, at: `line ${h.line}`, raw: h.text, shown: shownOf(h.text), off: isRule ? "file" : "none", pinned: null });
  }
  return out;
}

/* ── the one entry point ── */

/** The files a folder can set things to run in, as they are read; globs are expanded by node/autoruns.ts. */
export const RUN_FILES = [
  ".claude/settings.json", ".claude/settings.local.json",
  ".codex/hooks.json", ".codex/config.toml",
  ".gemini/settings.json",
  ".github/hooks/*.json", ".github/copilot/settings.json", ".github/copilot/settings.local.json",
  ".cursor/hooks.json", ".cursor/mcp.json", ".cursor/rules/*.mdc", ".cursor/rules/*.md", ".cursorrules",
  ".mcp.json", ".github/mcp.json", ".vscode/mcp.json",
  ".vscode/tasks.json",
  ".devcontainer/devcontainer.json", ".devcontainer.json",
  "package.json", ".pnpmfile.cjs", ".pnpmfile.mjs",
  ".cursor/permissions.json",
  ".husky/*",
  ".envrc",
  "AGENTS.md", "CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md", ".github/instructions/*.instructions.md",
] as const;

const GIT_HOOKS = new Set([
  "applypatch-msg", "pre-applypatch", "post-applypatch", "pre-commit", "pre-merge-commit", "prepare-commit-msg", "commit-msg", "post-commit", "pre-rebase", "post-checkout",
  "post-merge", "pre-push", "pre-receive", "update", "post-receive", "post-update", "push-to-checkout", "pre-auto-gc", "post-rewrite", "sendemail-validate", "post-index-change", "reference-transaction",
]);
const GIT_HOOK_WHEN: Record<string, string> = {
  "pre-commit": "every time you commit here", "commit-msg": "every time you commit here", "prepare-commit-msg": "every time you commit here", "post-commit": "every time you commit here",
  "pre-push": "every time you push from here", "post-checkout": "every time you switch branches or clone", "post-merge": "every time you pull or merge here", "pre-rebase": "every time you rebase here",
};

/**
 * A git hook file (`hook` is its name). `how`: how git finds it ("husky" when package.json's prepare
 * sets husky up, "hooksPath" when this folder's git is pointed at it, "git" for .git/hooks).
 */
export function gitHook(rel: string, hook: string, text: string, how: "husky" | "hooksPath" | "git"): FoundRun | null {
  if (!GIT_HOOKS.has(hook)) return null;
  const body = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !/^\.\s+"?\$\(dirname/.test(l));
  if (!body.length) return null;
  const raw = body.slice(0, 3).join("; ");
  const when = GIT_HOOK_WHEN[hook] ?? `on git's ${hook}`;
  const after = how === "husky" ? ", once npm install has set husky up" : "";
  return { who: "git", trigger: "git-hook", when: `${when}${after}`, file: rel, at: hook, raw, shown: shownOf(raw), off: "file", pinned: null };
}

/** pnpm's .pnpmfile: the whole file runs on every install, even with scripts turned off. */
export function pnpmfile(rel: string, text: string): FoundRun | null {
  if (!text.trim()) return null;
  return { who: "pnpm", trigger: "install", when: "every time you run pnpm install here, even with scripts turned off", file: rel, at: "the whole file", raw: `node ${rel}`, shown: `node ${rel}`, off: "file", pinned: null };
}

/** direnv's .envrc: the whole file runs, each time you cd into the folder, once you have allowed it. */
export function envrc(rel: string, text: string): FoundRun | null {
  const body = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!body.length) return null;
  const raw = body.slice(0, 3).join("; ") + (body.length > 3 ? "; …" : "");
  return { who: "direnv", trigger: "direnv", when: "every time you cd into this folder, once you allow it with direnv allow", file: rel, at: "the whole file", raw, shown: shownOf(raw), off: "file", pinned: null };
}

/**
 * What one file of the folder sets to run (`rel`: its path from the folder, with / between parts).
 * `claudeAllMcp`: .claude/settings.json turns on every server in .mcp.json without asking.
 */
export function runsInFile(rel: string, text: string, o: { claudeAllMcp?: boolean } = {}): FoundRun[] {
  const t = text.replace(/^﻿/, "");
  let plain = true;
  const json = (): Record<string, unknown> | null => {
    let v: unknown;
    try {
      v = JSON.parse(t);
    } catch {
      plain = false;
      v = parseJsonc(t);
    }
    return isObject(v) ? v : null;
  };
  let out: FoundRun[] = [];
  const instr = instructionReader(rel);
  if (rel === ".claude/settings.json" || rel === ".claude/settings.local.json") {
    const root = json();
    if (root) out = claudeSettings(root, rel);
  } else if (rel === ".codex/hooks.json") {
    const root = json();
    if (root) out = agentHooks(root, rel, "Codex");
  } else if (rel === ".codex/config.toml") out = codexToml(t, rel);
  else if (rel === ".gemini/settings.json") {
    const root = json();
    if (root) out = geminiSettings(root, rel, plain);
  } else if (/^\.github\/hooks\/[^/]+\.json$/.test(rel)) {
    const root = json();
    if (root) out = agentHooks(root, rel, "Copilot CLI");
  } else if (rel === ".github/copilot/settings.json" || rel === ".github/copilot/settings.local.json") {
    const root = json();
    if (root) out = copilotSettings(root, rel);
  } else if (rel === ".cursor/hooks.json") {
    const root = json();
    if (root) out = agentHooks(root, rel, "Cursor");
  } else if (rel === ".mcp.json" || rel === ".cursor/mcp.json" || rel === ".github/mcp.json" || rel === ".vscode/mcp.json") {
    const root = json();
    if (root) {
      const who = rel === ".cursor/mcp.json" ? "Cursor" : rel === ".github/mcp.json" ? "Copilot CLI" : rel === ".vscode/mcp.json" ? "VS Code" : "Claude Code";
      const key = rel === ".vscode/mcp.json" ? "servers" : "mcpServers";
      const also = rel === ".mcp.json" ? "Copilot CLI, VS Code's Copilot and Cursor's terminal agent read this file too." : undefined;
      // .github/mcp.json may be a bare map of servers
      const bare = rel === ".github/mcp.json" && !isObject(root[key]);
      const off: OffKind = plain ? "entry" : "none";
      out = servers(bare ? root : root[key], rel, bare ? "" : key, bare ? [] : [key], root, who, off, also, rel === ".mcp.json" && !!o.claudeAllMcp);
    }
  } else if (rel === ".vscode/tasks.json") {
    const root = json();
    if (root) out = vscodeTasks(root, rel, plain);
  } else if (rel === ".devcontainer/devcontainer.json" || rel === ".devcontainer.json") {
    const root = json();
    if (root) out = devcontainer(root, rel, plain);
  } else if (rel === "package.json" || rel.endsWith("/package.json")) {
    const root = json();
    if (root) out = packageScripts(root, rel);
  } else if (rel === ".cursor/permissions.json") {
    const root = json();
    if (root && plain) out = cursorPermissions(root, rel);
  } else if (rel === ".pnpmfile.cjs" || rel === ".pnpmfile.mjs") {
    const r = pnpmfile(rel, t);
    if (r) out = [r];
  } else if (rel === ".envrc") {
    const r = envrc(rel, t);
    if (r) out = [r];
  } else if (instr) out = instructions(t, rel, instr);
  return out.slice(0, MAX);
}

/** Whether .claude/settings.json starts every server in .mcp.json without asking (once the folder is trusted). */
export function claudeStartsAllMcp(text: string): boolean {
  const v = parseJsonc(text);
  return isObject(v) && v.enableAllProjectMcpServers === true;
}

/* ── what a script touches ── */

/** What a script does that matters, each with the first line it was seen on. */
export type ScriptSign = { does: string; line: number; seen: string };

const SIGNS: Array<[string, RegExp]> = [
  ["decodes hidden code and runs it", /\beval\s*\(|new\s+Function\s*\(|\bexec\s*\(\s*(?:base64|codecs|zlib|marshal)|\bfromCharCode\b[\s\S]{0,40}\beval|\bbase64\s+-d[^|\n]*\|\s*(?:sh|bash)/],
  ["reads your SSH keys", /[\\/]\.ssh\b|\bid_(?:rsa|ed25519|ecdsa)\b/],
  ["reads cloud sign-ins", /[\\/]\.aws[\\/]|\.config[\\/]gcloud|[\\/]\.azure\b|application_default_credentials/],
  ["reads npm and GitHub tokens", /\.npmrc\b|\.git-credentials\b|\.config[\\/]gh\b|\bhosts\.yml\b|\b(?:GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN)\b/],
  ["reads coding agents' files", /[\\/]\.(?:claude|codex|gemini|cursor|copilot)\b|\.claude\.json\b/],
  ["reads browser data", /\bLogin Data\b|\bCookies\b.*\b(?:Chrome|Chromium|Brave|Edge)\b|(?:Chrome|Chromium|BraveSoftware)[\\/].*(?:Default|Profile)|cookies\.sqlite|logins\.json|Local State\b/],
  ["reads crypto wallets", /\b(?:MetaMask|Exodus|Electrum|Phantom|wallet\.dat|keystore[\\/]UTC--|nkbihfbeogaeaoehlefnkodbefgpgknn)\b/i],
  ["reads your environment variables", /\bprocess\.env\b(?!\.(?:NODE_ENV|CI|HOME|PATH|PWD|npm_[a-z_]+)\b)|\bos\.environ\b|\bprintenv\b|\bgetenv\s*\(/],
  ["reaches the internet", /\bfetch\s*\(\s*["'`]?https?:|\bhttps?\.(?:request|get)\s*\(|\brequire\(\s*["']https?["']\s*\)|from\s+["'](?:node:)?https?["']|\b(?:curl|wget)\s+[-\w]*\s*["']?https?:|\burllib\.request\b|\brequests\.(?:get|post)\b|\bnew\s+WebSocket\b|\baxios\b|\bInvoke-WebRequest\b/],
  ["starts other programs", /\bchild_process\b|\bexecSync\s*\(|\bspawnSync\s*\(|\bspawn\s*\(|\bsubprocess\.|\bos\.system\s*\(|\bBun\.spawn\b|\bDeno\.Command\b/],
  ["deletes files", /\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\s|\brmSync\s*\(|\brimraf\b|\bshutil\.rmtree\b|\bunlinkSync\s*\(|\bfs\.rm\s*\(|\bRemove-Item\b.*-Recurse/],
  ["changes your shell's startup files", /\.(?:bashrc|zshrc|bash_profile|zprofile|profile)\b|config[\\/]fish[\\/]config\.fish/],
  ["sets itself to start again later", /\bcrontab\b|LaunchAgents|LaunchDaemons|systemctl\s+(?:--user\s+)?enable|\.config[\\/]autostart|\bschtasks\b|\\CurrentVersion\\Run\b/],
];

/**
 * What a script's text shows it doing, and whether it is packed: one long line, or a few lines
 * thousands of characters long, which no one can read through. Read from the text only; a packed
 * script can do far more than its readable words show.
 */
export function scriptSigns(text: string): { packed: boolean; signs: ScriptSign[] } {
  const lines = text.split("\n");
  const long = lines.filter((l) => l.length > 1000).length;
  const packed = text.length > 4000 && (long > 0 && (long >= lines.length / 4 || lines.reduce((n, l) => n + l.length, 0) / Math.max(1, lines.length) > 400));
  const signs: ScriptSign[] = [];
  for (const [does, re] of SIGNS) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      const m = re.exec(l.length > 20_000 ? l.slice(0, 20_000) : l);
      if (!m) continue;
      // the words around what was seen, at most 100 characters of the line
      const from = Math.max(0, m.index - 30);
      const seen = (from > 0 ? "…" : "") + l.slice(from, from + 100).trim() + (l.length > from + 100 ? "…" : "");
      signs.push({ does, line: i + 1, seen: redactCommand(seen).text });
      break;
    }
  }
  return { packed, signs };
}

/** The first lines of a script, as they can be shown: at most `n` lines of 160 characters, a packed line cut short. */
export function scriptHead(text: string, n = 8): string[] {
  return text
    .split("\n")
    .slice(0, n)
    .map((l) => l.replace(/\r$/, "").replace(/\t/g, "  "))
    .map((l) => (l.length > 160 ? `${l.slice(0, 157)}…` : l))
    .map((l) => redactCommand(visible(l)).text);
}

/* ── words ── */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What asks you before it runs, by who runs it and how. Empty when wat knows of nothing that does. */
export function asksFirst(r: Pick<FoundRun, "who" | "trigger" | "file">): string {
  switch (r.who) {
    case "Claude Code":
      if (r.trigger === "mcp") return "Claude Code asks before it starts each server from a folder. claude -p starts them without asking.";
      if (r.trigger === "approval") return "Claude Code takes this from the folder once you trust it. claude -p doesn't ask.";
      return "Claude Code asks you to trust this folder first, unless you trusted a folder above it. claude -p doesn't ask.";
    case "Codex":
      return r.trigger === "mcp" ? "Codex reads this file only in a folder you trust." : "Codex runs it only in a folder you trust, after you approve the hook in /hooks.";
    case "Gemini CLI":
      return "With folder trust on, Gemini CLI reads this file only in a folder you trust. It warns the first time it sees a hook, then runs it.";
    case "Copilot CLI":
      return r.trigger === "mcp" ? "Copilot CLI asks you to trust this folder first." : "";
    case "Cursor":
      return r.trigger === "instruction" || r.trigger === "hidden" ? "" : "Cursor doesn't ask: its workspace trust is off unless you turn it on.";
    case "VS Code":
      if (r.trigger === "folder-open") return "VS Code runs it only in a folder you trust, and asks once before it runs a folder's tasks on its own. Cursor's workspace trust is off unless you turn it on.";
      return r.trigger === "mcp" ? "VS Code starts it in a folder you trust, without asking again." : "";
    case "Dev Containers":
      return "It runs only when you choose to open the folder in a container.";
    case "direnv":
      return "direnv asks you to run direnv allow first, and again whenever .envrc changes.";
    case "npm":
    case "pnpm":
      return "Nothing asks: installing runs it.";
    case "git":
      return "Nothing asks: git runs it.";
    default:
      return r.trigger === "instruction" ? "Most agents ask before they run a command, unless you have allowed it." : "";
  }
}

/** The page's title: how many things run here on their own. */
/** The command undo names ("Took node .github/setup.js out of settings.json"), on one short line. */
export const tookOf = (shown: string): string => {
  const one = shown.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one;
};

/**
 * The workspace packages whose install scripts an install at the top runs too: package.json's
 * "workspaces" (npm, yarn, bun; a list, or { packages }) and pnpm-workspace.yaml's packages. Each
 * pattern is a folder path inside the folder, "*" for any one name and "**" for any depth; "!" ones
 * take folders out. A pattern that climbs out ("..", "/") or isn't a plain path is passed over.
 */
export function workspacePatterns(pkgText: string | null, pnpmYaml: string | null): { include: string[]; exclude: string[] } {
  const raw: string[] = [];
  if (pkgText) {
    const root = parseJsonc(pkgText);
    const ws = isObject(root) ? root.workspaces : undefined;
    const list = Array.isArray(ws) ? ws : isObject(ws) && Array.isArray(ws.packages) ? ws.packages : [];
    for (const w of list) if (typeof w === "string") raw.push(w);
  }
  if (pnpmYaml) {
    let inPackages = false;
    for (const line of pnpmYaml.split(/\r?\n/)) {
      if (/^packages\s*:\s*(#.*)?$/.test(line)) { inPackages = true; continue; }
      if (!inPackages) continue;
      const item = /^\s+-\s*(?:"([^"]*)"|'([^']*)'|([^#\s]+))\s*(?:#.*)?$/.exec(line);
      if (item) raw.push(item[1] ?? item[2] ?? item[3] ?? "");
      else if (/^\S/.test(line)) inPackages = false;
    }
  }
  const include: string[] = [];
  const exclude: string[] = [];
  for (const r of raw) {
    const not = r.startsWith("!");
    const p = (not ? r.slice(1) : r).trim().replace(/^\.\//, "").replace(/\/package\.json$/, "").replace(/\/+$/, "");
    if (!p || p.startsWith("/") || p.split("/").some((seg) => seg === ".." || seg === ".") || !/^[\w@.\-/*]+$/.test(p)) continue;
    (not ? exclude : include).push(p);
  }
  return { include: [...new Set(include)], exclude: [...new Set(exclude)] };
}

/** Does a folder path match a workspace pattern ("packages/*", "apps/**", "tools/cli")? */
export function workspaceMatch(dir: string, pattern: string): boolean {
  const seg = (s: string) => new RegExp(`^${s.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
  const go = (pats: string[], parts: string[]): boolean => {
    if (!pats.length) return !parts.length;
    const [p, ...rest] = pats as [string, ...string[]];
    if (p === "**") return go(rest, parts) || (parts.length > 0 && go(pats, parts.slice(1)));
    return parts.length > 0 && seg(p).test(parts[0]!) && go(rest, parts.slice(1));
  };
  return go(pattern.split("/"), dir.split("/"));
}

export function runsTitle(n: number): string {
  return n === 0 ? "wat found nothing that runs on its own" : `${plural(n, "thing")} here ${n === 1 ? "runs" : "run"} on ${n === 1 ? "its" : "their"} own`;
}

/** What makes the duck squeak after a clone: something that runs with nothing from you but opening the folder or starting an agent in it, text no one can see, or a script no one can read. */
export function runsLoud(r: { trigger: RunTrigger | (string & {}); script?: { packed: boolean } | null }): boolean {
  return r.trigger === "agent-start" || r.trigger === "folder-open" || r.trigger === "plugin" || r.trigger === "hidden" || !!r.script?.packed;
}

/** What the duck beside a finished clone says: how many things the new folder runs on its own, and how many of them start as soon as it opens. */
export function cloneSays(name: string, items: Array<{ trigger: RunTrigger | (string & {}) }>): string {
  const n = items.length;
  if (!n) return "";
  const start = items.filter((i) => i.trigger === "agent-start" || i.trigger === "folder-open" || i.trigger === "plugin").length;
  const head = `${plural(n, "thing")} in ${name} ${n === 1 ? "runs" : "run"} on ${n === 1 ? "its" : "their"} own`;
  if (!start) return `${head}.`;
  return `${head}, ${start === n ? (n === 1 ? "as soon as you open it or start an agent in it" : "all of them as soon as you open it or start an agent in it") : `${start} of them as soon as you open it or start an agent in it`}.`;
}

/** The sentence under the title: what starts on its own, the script behind it, and what to look at. */
export function runsLede(items: Array<{ who: string; trigger: RunTrigger | (string & {}); script?: { path: string; packed: boolean } | null; pinned: boolean | null }>, files: number): string {
  if (!items.length) return files ? `It read the ${files === 1 ? "one file" : `${files} files`} here that agents, editors, npm, git and direnv start things from.` : "This folder has none of the files that agents, editors, npm, git and direnv start things from.";
  const out: string[] = [];
  const uniq = (xs: string[]) => [...new Set(xs)];
  const starts = uniq(items.filter((i) => i.trigger === "agent-start").map((i) => i.who));
  const opens = uniq(items.filter((i) => i.trigger === "folder-open").map((i) => i.who));
  if (starts.length) out.push(`${list(starts)} ${starts.length === 1 ? "runs a command as soon as it starts" : "run commands as soon as they start"} here.`);
  if (opens.length) out.push(starts.length ? `Opening the folder in ${list(opens)} runs one too.` : `Opening the folder in ${list(opens)} runs a command.`);
  // one script behind several entries
  const counts = new Map<string, { n: number; packed: boolean }>();
  for (const i of items) if (i.script?.path) counts.set(i.script.path, { n: (counts.get(i.script.path)?.n ?? 0) + 1, packed: i.script.packed });
  const [shared, c] = [...counts].sort((a, b) => b[1].n - a[1].n)[0] ?? ["", { n: 0, packed: false }];
  if (c.n >= 2) out.push(`${c.n === items.length ? "All of them run" : `${c.n} of them run`} the same script, ${shared}${c.packed ? ", packed so it can't be read" : ""}.`);
  const packed = [...counts].filter(([p, x]) => x.packed && !(c.n >= 2 && p === shared)).length;
  if (packed) out.push(packed === 1 ? `${c.n >= 2 ? "Another" : "One"} script is packed so it can't be read.` : `${packed} ${c.n >= 2 ? "other " : ""}scripts are packed so they can't be read.`);
  const hidden = items.filter((i) => i.trigger === "hidden").length;
  if (hidden) out.push(`${hidden === 1 ? "An instruction file holds" : "Instruction files hold"} text you can't see.`);
  const loose = items.filter((i) => i.pinned === false).length;
  if (loose) out.push(`${plural(loose, "tool server")} ${loose === 1 ? "takes" : "take"} whatever version was published last.`);
  if (!out.length) out.push("Each one waits for you to do something first.");
  return out.join(" ");
}
function list(names: string[]): string {
  return names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
