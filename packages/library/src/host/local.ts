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
 */
import { gitOpOf } from "@wat/tools/gitgraph";
import { classify } from "@wat/tools/risk";

export type LocalScreen = { kind: "port"; port: number } | { kind: "process"; pid: number };

const whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

/** The question shown above the screen and its program; null for anything that isn't one of the two. */
export function localProgram(show: unknown): { question: string; program: string } | null {
  const s = (show && typeof show === "object" ? show : {}) as { kind?: unknown; port?: unknown; pid?: unknown };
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
