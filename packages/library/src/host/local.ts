/**
 * Screens wat draws by itself, without a model: who holds a port, and what a process is. A port or
 * a pid clicked in wat's terminal opens one. Each is a fixed program with one number in it, checked
 * here to be a whole number in range, so nothing from the terminal's output is ever part of a
 * program. Opening one only reads; stopping the process is the same button as on any screen, and
 * asks first.
 *
 * `wat if <command>` is the third: what a command would do here, read before it runs. The command
 * goes into the program only as a quoted string (JSON's quoting, which Lang reads the same way),
 * and the only button copies the safer version wat worked out. Nothing in it runs the command.
 *
 * "show me my agents" is the fourth: the coding agents running here and the keys their settings
 * hold. A fixed program with no value from the question in it; every button asks first.
 *
 * "what runs here" is the fifth: what the folder the question was asked in runs on its own. The
 * folder goes in only as a quoted string; its one button asks first, and Ctrl+Z puts it back.
 *
 * "what changed" is the sixth: what changed in that folder since an agent started there (or since
 * its branch left the main one), only what deserves a look. The folder goes in as a quoted string,
 * and an agent start wat's terminal saw only as ten hex digits; its one button asks first.
 */
import { gitOpOf } from "@wat/tools/gitgraph";
import { classify } from "@wat/tools/risk";

export type LocalScreen = { kind: "port"; port: number } | { kind: "process"; pid: number } | { kind: "runs"; path: string } | { kind: "changed"; path: string; start?: string };

const whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/** The question shown above the screen and its program; null for anything that isn't one of these. */
export function localProgram(show: unknown): { question: string; program: string } | null {
  const s = (show && typeof show === "object" ? show : {}) as { kind?: unknown; port?: unknown; pid?: unknown; path?: unknown; start?: unknown };
  // a folder the terminal just cloned (its duck was clicked): what it runs on its own
  const folder = typeof s.path === "string" && /^(?:\/|[A-Za-z]:[\\/])/.test(s.path) && s.path.length <= 4096 && !/[\0\n\r]/.test(s.path) ? s.path : null;
  if (s.kind === "runs" && folder) return { question: "what runs here", program: runsProgram(folder) };
  // an agent that finished in wat's terminal (its duck was clicked): what it changed
  if (s.kind === "changed" && folder) return { question: "what changed", program: whatChangedProgram(folder, typeof s.start === "string" ? s.start : undefined) };
  if (s.kind === "port" && whole(s.port, 1, 65535)) {
    const port = s.port;
    return {
      question: `what's on port ${port}`,
      program: [
        "root = Screen([card])",
        `owner = Query("port_owner", {port: ${port}}, {port: ${port}, free: false, pid: 0}, 3)`,
        'kill = Mutation("process_kill", {pid: owner.pid})',
        `card = FixCard("What's on port ${port}", "Stopping it asks first, then lets it shut down cleanly.", [], null, [who], [stop])`,
        `who = PortOwner(${port}, owner)`,
        'stop = ActionButton("Stop it", "kill " + owner.pid, Action([@Run(kill), @Run(owner)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped")',
      ].join("\n"),
    };
  }
  if (s.kind === "process" && whole(s.pid, 1, 99_999_999)) {
    const pid = s.pid;
    return {
      question: `what is pid ${pid}`,
      program: [
        "root = Screen([card])",
        `p = Query("process_info", {pid: ${pid}}, {pid: ${pid}, running: true, name: "", command: "", cwd: "", project: "", memory: "", user: "", state: "Looking…"}, 5)`,
        `kill = Mutation("process_kill", {pid: ${pid}})`,
        `card = FixCard("Process ${pid}", p.state, [], null, [runs, dir, project, memory, user], [stop])`,
        'runs = Fact("Runs", p.command, true)',
        'dir = Fact("Started in", p.cwd, true)',
        'project = Fact("Project", p.project)',
        'memory = Fact("Memory", p.memory)',
        'user = Fact("User", p.user)',
        `stop = ActionButton("Stop it", "kill ${pid}", Action([@Run(kill), @Run(p)]), "primary", kill, "Stop " + p.name + " (pid ${pid})?", "Stopped")`,
      ].join("\n"),
    };
  }
  return null;
}

const IF = /^(?:wat\s+)?if\s+(\S[\s\S]*)$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The command in `wat if <command>` (or "if <command>" typed in the panel), when wat can read it
 * without a model: a git command it can draw, or a line the guard knows is risky. Anything else
 * ("if I delete node_modules will it break") is null and goes to the model as a question.
 */
export function asksWhatIf(question: string | null | undefined): string | null {
  if (typeof question !== "string") return null;
  const m = IF.exec(question.trim());
  const cmd = m?.[1]?.trim() ?? "";
  if (!cmd || cmd.length > 4000 || CONTROL.test(cmd)) return null;
  return gitOpOf(cmd) || classify(cmd).length > 0 ? cmd : null;
}

/** The WhatIf screen for one command in one folder; the history is drawn only for git, in a repo. */
export function whatIfProgram(command: string, at: { cwd: string; repo: string | null }): string {
  const q = (v: string) => JSON.stringify(v);
  const drawn = !!at.repo && !!gitOpOf(command);
  return [
    "root = Screen([w])",
    `facts = Query("what_if", {command: ${q(command)}, cwd: ${q(at.cwd)}}, {items: []})`,
    ...(drawn ? [`graph = Query("git_graph", {repo: ${q(at.repo!)}, n: 14}, {commits: []})`] : []),
    'copy = Mutation("clipboard_copy", {text: facts.safe.run})',
    `w = WhatIf(${q(command)}, facts, ${drawn ? "graph" : "null"}, [c])`,
    'c = ActionButton("Copy the safe version", facts.safe.command, Action([@Run(copy)]), "primary", copy, null, "Copied")',
  ].join("\n");
}

/** "what runs here", "is this repo safe to open", "check this clone": what the folder runs on its own, drawn with no model. */
const RUNS_HERE = /^(?:wat\s+)?(?:what\s+(?:runs|will\s+run|would\s+run)\s+(?:here|in\s+(?:here|this\s+(?:folder|repo|project|clone))|on\s+its\s+own(?:\s+here)?|when\s+I\s+open\s+(?:it|this(?:\s+(?:folder|repo|project))?))|what\s+does\s+(?:this|the)\s+(?:folder|repo|project|clone)\s+run(?:\s+on\s+its\s+own)?|is\s+(?:this|the)\s+(?:folder|repo|project|clone)\s+safe(?:\s+to\s+open)?|is\s+it\s+safe\s+to\s+open\s+(?:this|the|it)(?:\s+(?:folder|repo|project|clone))?|check\s+(?:this|the)\s+(?:folder|repo|project|clone)|runs\s+here)\s*[?.!]*$/i;
export function asksRunsHere(question: string | null | undefined): boolean {
  return typeof question === "string" && RUNS_HERE.test(question.trim());
}

/** What a folder runs on its own: one read of `cwd`, and the one button, which asks first. */
export function runsProgram(cwd: string): string {
  return [
    "root = Screen([r])",
    '$folder = ""',
    '$id = ""',
    `runs = Query("folder_autoruns", {path: ${JSON.stringify(cwd)}}, {items: [], checked: []})`,
    'off = Mutation("autorun_off", {path: $folder, id: $id})',
    "r = RunsHere(runs, $folder, $id, Action([@Run(off), @Run(runs)]), off)",
  ].join("\n");
}

/** "what changed", "what did the agent change", "what did claude do here": what changed that deserves a look, drawn with no model. */
const AGENT_WORD = String.raw`(?:it|the\s+agents?|my\s+agents?|the\s+ai|claude(?:\s+code)?|codex|gemini(?:\s+cli)?|cursor|copilot|aider|amp|opencode)`;
const WHERE_CHANGED = String.raw`(?:\s+(?:here|in\s+here|in\s+(?:this|my|the)\s+(?:folder|repo|project|branch)))?`;
const WHAT_CHANGED = new RegExp(
  String.raw`^(?:wat\s+)?(?:show\s+me\s+)?(?:what(?:['’]s|\s+has|\s+have)?\s+changed|what\s+${AGENT_WORD}\s+(?:just\s+)?changed|what\s+did\s+${AGENT_WORD}\s+(?:just\s+)?(?:change|do|touch))${WHERE_CHANGED}\s*[?.!]*$`,
  "i",
);
export function asksWhatChanged(question: string | null | undefined): boolean {
  return typeof question === "string" && WHAT_CHANGED.test(question.trim());
}

/** What changed in `cwd` that deserves a look: one read, and the one button, which asks first. `start`: an agent start wat's terminal saw. */
export function whatChangedProgram(cwd: string, start?: string): string {
  const args = start && /^[0-9a-f]{10}$/.test(start) ? `{path: ${JSON.stringify(cwd)}, start: "${start}"}` : `{path: ${JSON.stringify(cwd)}}`;
  return [
    "root = Screen([w])",
    '$folder = ""',
    '$file = ""',
    '$id = ""',
    '$since = ""',
    `changes = Query("what_changed", ${args}, {items: [], others: []})`,
    'back = Mutation("file_put_back", {path: $folder, file: $file, id: $id, since: $since})',
    "w = WhatChanged(changes, $folder, $file, $id, $since, Action([@Run(back), @Run(changes)]), back)",
  ].join("\n");
}

/** "show me my agents", "wat agents", "what are my agents doing": the agents screen, drawn with no model. */
const AGENTS = /^(?:wat\s+)?(?:(?:my\s+)?(?:coding\s+)?agents(?:\s+running)?|(?:show|draw|list)(?:\s+me)?(?:\s+all)?(?:\s+(?:my|the))?\s+(?:coding\s+)?agents(?:\s+(?:running|at\s+work))?|what(?:['’]s|\s+is|\s+are)\s+my\s+(?:coding\s+)?agents\s+(?:doing|up\s+to)|(?:which|what)\s+(?:coding\s+)?agents\s+are\s+running)\s*[?.!]*$/i;
export function asksAgents(question: string | null | undefined): boolean {
  return typeof question === "string" && AGENTS.test(question.trim());
}

/** The agents screen: who runs where (read again every 5 s), and the keys in their settings. */
export function agentsProgram(): string {
  return [
    "root = Screen([m])",
    '$pid = 0',
    '$folder = ""',
    '$who = ""',
    '$keyFile = ""',
    '$keyId = ""',
    '$keyRepo = ""',
    '$keyRel = ""',
    '$site = ""',
    'agents = Query("agents_list", {}, {agents: [], overlaps: []}, 5)',
    'keys = Query("agent_keys", {}, {keys: [], elsewhere: 0})',
    'kill = Mutation("process_kill", {pid: $pid})',
    'save = Mutation("work_save", {path: $folder, agent: $who})',
    'keyOut = Mutation("agent_key_remove", {file: $keyFile, id: $keyId})',
    'untrack = Mutation("git_untrack", {repo: $keyRepo, path: $keyRel})',
    'ignore = Mutation("gitignore_add", {repo: $keyRepo, pattern: $keyRel})',
    'ignoreOnly = Mutation("gitignore_add", {repo: $keyRepo, pattern: $keyRel})',
    'page = Mutation("key_page_open", {site: $site})',
    "m = AgentsMap(agents, keys, $pid, $folder, $who, $keyFile, $keyId, $keyRepo, $keyRel, $site, Action([@Run(kill), @Run(agents)]), kill, Action([@Run(save), @Run(agents)]), save, Action([@Run(keyOut), @Run(keys)]), keyOut, Action([@Run(untrack), @Run(ignore), @Run(keys)]), ignore, Action([@Run(ignoreOnly), @Run(keys)]), ignoreOnly, Action([@Run(page)]), page)",
  ].join("\n");
}
