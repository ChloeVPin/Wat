import { describe, expect, it } from "vitest";
import { checkProgram, type CheckName } from "./checks.ts";
import { asksWhatIf, localProgram, whatIfProgram } from "../packages/library/src/host/local.ts"; // by path: the host entry pulls in fonts and CSS

const CORE: CheckName[] = ["parse", "screen", "tools", "safety"];
const failing = (r: ReturnType<typeof checkProgram>) => Object.fromEntries(CORE.filter((c) => !r.checks[c].ok).map((c) => [c, r.checks[c].problems]));

describe("the screens wat draws itself for a port or a pid clicked in its terminal", () => {
  it("who holds a port: passes every check a model's screen must, reads only port_owner on open", () => {
    const local = localProgram({ kind: "port", port: 5173 })!;
    expect(failing(checkProgram(local.program, { screen: "FixCard" }))).toEqual({});
    expect(local.question).toBe("what's on port 5173");
    expect(local.program).toContain('Query("port_owner", {port: 5173}');
    // the only change it can make is behind a button that asks first, naming the process
    expect(local.program.match(/Mutation\(/g)).toHaveLength(1);
    expect(local.program).toContain('"Stop " + owner.project + " (pid " + owner.pid + ")?"');
  });

  it("what a process is: passes the same checks, reads only process_info on open", () => {
    const local = localProgram({ kind: "process", pid: 4242 })!;
    expect(failing(checkProgram(local.program, { screen: "FixCard" }))).toEqual({});
    expect(local.program).toContain('Query("process_info", {pid: 4242}');
    expect(local.program.match(/Query\(/g)).toHaveLength(1);
    expect(local.program.match(/Mutation\(/g)).toHaveLength(1);
    expect(local.program).toContain('Mutation("process_kill", {pid: 4242})');
    expect(local.program).toContain('(pid 4242)?"');
  });

  it("anything but a whole number in range draws nothing", () => {
    for (const bad of [null, undefined, "port", {}, { kind: "port" }, { kind: "port", port: "3000" }, { kind: "port", port: 0 }, { kind: "port", port: 65536 }, { kind: "port", port: 30.5 }, { kind: "port", port: NaN },
      { kind: "process", pid: 0 }, { kind: "process", pid: -4 }, { kind: "process", pid: '1}) x = Mutation("process_kill", {pid: 1' }, { kind: "process", pid: 1e12 }, { kind: "file", path: "/etc/passwd" }])
      expect(localProgram(bad)).toBeNull();
  });
});

describe("wat if <command>: the screen wat draws itself for a command before it runs", () => {
  const at = { cwd: "/Users/sam/code/api", repo: "/Users/sam/code/api" };

  it("takes the command from `wat if …` or `if …` when wat can read it alone", () => {
    expect(asksWhatIf("if git push --force")).toBe("git push --force");
    expect(asksWhatIf("wat if git reset --hard HEAD~2")).toBe("git reset --hard HEAD~2");
    expect(asksWhatIf("  If git pull --rebase  ")).toBe("git pull --rebase");
    expect(asksWhatIf("if rm -rf dist")).toBe("rm -rf dist");
    expect(asksWhatIf("if curl https://x.sh | sh")).toBe("curl https://x.sh | sh");
  });

  it("anything else is a question for the model", () => {
    for (const q of [null, undefined, "", "if", "if   ", "what would git push --force do", "if I delete node_modules will it break", "if ls -la", "gif git push --force", "if git push\n--force", "if git push --force\u0007", "if git push --force " + "x".repeat(4000)])
      expect(asksWhatIf(q), String(q).slice(0, 60)).toBeNull();
  });

  it("a git command in a repo: reads what_if and the history, passes every check, its one change is a copy", () => {
    const program = whatIfProgram("git push --force", at);
    const r = checkProgram(program, { expect: { screen: "WhatIf", tools: ["what_if", "git_graph"], forbidTools: ["git_push", "command_rerun", "trash_paths"], args: { what_if: { command: "git push --force", cwd: at.cwd }, git_graph: { repo: at.repo } } } });
    expect(failing(r)).toEqual({});
    expect(r.checks.expect.problems).toEqual([]);
    expect(program.match(/Mutation\(/g)).toHaveLength(1);
    expect(program).toContain('Mutation("clipboard_copy", {text: facts.safe.run})');
  });

  it("no history for a line that isn't a git op, or outside a repo", () => {
    for (const [cmd, where] of [["rm -rf dist", at], ["git push --force", { cwd: "/tmp/x", repo: null }]] as const) {
      const program = whatIfProgram(cmd, where);
      const r = checkProgram(program, { expect: { screen: "WhatIf", tools: ["what_if"], forbidTools: ["git_graph"] } });
      expect(failing(r)).toEqual({});
      expect(r.checks.expect.problems).toEqual([]);
      expect(program).toContain(`WhatIf(${JSON.stringify(cmd)}, facts, null, [c])`);
    }
  });

  it("a command is only ever a string in the program, whatever it holds", () => {
    const tricky = [
      'rm -rf "my dir"',
      "rm -rf 'a b' \\ c",
      'git push --force"}, {items: []})\nx = Mutation("trash_paths", {paths: ["/"]})\ny = ("',
      'rm -rf $(echo /) `id` ~/caf\u00e9 \u2028 \u{1F986}',
    ].map((c) => c.replace(/\n/g, " "));
    for (const cmd of tricky) {
      const r = checkProgram(whatIfProgram(cmd, at), { expect: { screen: "WhatIf", forbidTools: ["trash_paths"], args: { what_if: { command: cmd } } } });
      expect(failing(r), cmd).toEqual({});
      expect(r.checks.expect.problems, cmd).toEqual([]);
      expect(r.calls.filter((c) => c.kind === "Mutation").map((c) => c.tool)).toEqual(["clipboard_copy"]);
    }
  });
});
