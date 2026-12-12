import { describe, expect, it } from "vitest";
import { parseArgs, pipedCommand } from "../src/main.ts";

describe("parseArgs", () => {
  it("no args asks with no question", () => {
    expect(parseArgs([])).toEqual({ kind: "ask", question: null });
  });

  it("free text becomes the question", () => {
    expect(parseArgs(["undo", "my", "last", "commit"])).toEqual({ kind: "ask", question: "undo my last commit" });
    expect(parseArgs(["what's eating my disk"])).toEqual({ kind: "ask", question: "what's eating my disk" });
  });

  it("subcommands only match exactly; otherwise they are part of a question", () => {
    expect(parseArgs(["status"])).toEqual({ kind: "status" });
    expect(parseArgs(["toggle"])).toEqual({ kind: "toggle" });
    expect(parseArgs(["doctor"])).toEqual({ kind: "doctor" });
    expect(parseArgs(["forget"])).toEqual({ kind: "forget" });
    expect(parseArgs(["forget", "my", "last", "commit"])).toEqual({ kind: "ask", question: "forget my last commit" });
    expect(parseArgs(["status", "of", "my", "branch"])).toEqual({ kind: "ask", question: "status of my branch" });
    expect(parseArgs(["run", "the", "migrations"])).toEqual({ kind: "ask", question: "run the migrations" });
    expect(parseArgs(["init", "a", "repo"])).toEqual({ kind: "ask", question: "init a repo" });
    expect(parseArgs(["--", "status"])).toEqual({ kind: "ask", question: "status" });
    expect(parseArgs(["--"])).toEqual({ kind: "ask", question: null });
  });

  it("init", () => {
    expect(parseArgs(["init", "zsh"])).toEqual({ kind: "init", shell: "zsh" });
    expect(parseArgs(["init", "bash"])).toEqual({ kind: "init", shell: "bash" });
    expect(parseArgs(["init", "fish"])).toEqual({ kind: "init", shell: "fish" });
    expect(parseArgs(["init"])).toEqual({ kind: "init-help" });
  });

  it("setup takes an optional shell and --yes; anything else is a question", () => {
    expect(parseArgs(["setup"])).toEqual({ kind: "setup", args: { shell: null, yes: false } });
    expect(parseArgs(["setup", "fish", "--yes"])).toEqual({ kind: "setup", args: { shell: "fish", yes: true } });
    expect(parseArgs(["setup", "-y", "bash"])).toEqual({ kind: "setup", args: { shell: "bash", yes: true } });
    expect(parseArgs(["setup", "my", "laptop"])).toEqual({ kind: "ask", question: "setup my laptop" });
  });

  it("run keeps the command verbatim, including its own flags", () => {
    expect(parseArgs(["run", "--", "npm", "test", "--", "--watch"])).toEqual({
      kind: "run",
      command: ["npm", "test", "--", "--watch"],
    });
    expect(parseArgs(["run"]).kind).toBe("error");
    expect(parseArgs(["run", "--"]).kind).toBe("error");
  });

  it("`wat run this` is a question (the panel answers it with the folder's own steps), not `wat run --`", () => {
    expect(parseArgs(["run", "this"])).toEqual({ kind: "ask", question: "run this" });
  });

  it("help, version and unknown options", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["-h"])).toEqual({ kind: "help" });
    expect(parseArgs(["--version"])).toEqual({ kind: "version" });
    expect(parseArgs(["--nope"]).kind).toBe("error");
  });
});

describe("pipedCommand", () => {
  it("strips the trailing wat stage", () => {
    expect(pipedCommand("npm test 2>&1 | wat")).toBe("npm test 2>&1");
    expect(pipedCommand("npm test |& wat why did it fail")).toBe("npm test");
    expect(pipedCommand("a | b | noglob wat huh?")).toBe("a | b");
    expect(pipedCommand("cargo build &| wat")).toBe("cargo build"); // fish
  });
  it("is null when unknown", () => {
    expect(pipedCommand(undefined)).toBeNull();
    expect(pipedCommand("wat")).toBeNull();
    expect(pipedCommand("echo wat")).toBeNull();
  });
});
