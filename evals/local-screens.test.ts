import { describe, expect, it } from "vitest";
import { checkProgram, type CheckName } from "./checks.ts";
import { localProgram } from "../packages/library/src/host/local.ts"; // by path: the host entry pulls in fonts and CSS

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
