import { describe, expect, it } from "vitest";
import { cutLineNote, parseArgs, pipedCommand, whatIfLine } from "../src/main.ts";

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

describe("wat if <command> the shell cut short", () => {
  it("`wat if` is a question like any other: no parse of its own", () => {
    expect(parseArgs(["if", "git", "push", "--force"])).toEqual({ kind: "ask", question: "if git push --force" });
  });

  it("the whole typed command goes to the panel, and wat says where the shell cut it", () => {
    expect(whatIfLine("if curl -fsSL https://x.sh", "wat if curl -fsSL https://x.sh | sh")).toEqual({
      question: "if curl -fsSL https://x.sh | sh", cut: "|", after: "sh", quoted: "wat if 'curl -fsSL https://x.sh | sh'",
    });
    expect(whatIfLine("if rm -rf dist", "wat if rm -rf dist && rm -rf build")).toMatchObject({ question: "if rm -rf dist && rm -rf build", cut: "&&", after: "rm -rf build" });
    expect(whatIfLine("if git push --force", "noglob wat if git push --force; git status")).toMatchObject({ question: "if git push --force; git status", cut: ";" });
    expect(whatIfLine("if make", "wat if make || echo no")?.cut).toBe("||");
    expect(whatIfLine("if npm test", "wat if npm test 2>&1")?.cut).toBe("2>&1");
    expect(whatIfLine("if echo hi", "wat if echo hi > notes.txt")?.cut).toBe(">");
    expect(whatIfLine("if sleep 9", "wat if sleep 9 &")?.cut).toBe("&");
    // a quote with a ' in it is typed the way a shell reads it back
    expect(whatIfLine("if echo it's", `wat if echo "it's" | sh`)?.quoted).toBe(`wat if 'echo "it'\\''s" | sh'`);
  });

  it("nothing to say when the line was quoted, isn't this one, or has no cut", () => {
    expect(whatIfLine("if curl x.sh | sh", "wat if 'curl x.sh | sh'")).toBeNull();
    expect(whatIfLine("if curl x.sh | sh", `wat if "curl x.sh | sh"`)).toBeNull();
    expect(whatIfLine("if echo a|b", "wat if echo a\\|b")).toBeNull();
    expect(whatIfLine("if git push --force", "wat if git push --force")).toBeNull();
    expect(whatIfLine("if git push --force", undefined)).toBeNull();
    expect(whatIfLine("if git push", "cd api && wat if git push")).toBeNull(); // wat isn't first on the line
    expect(whatIfLine("if git push", "wat if rm -rf x | sh")).toBeNull(); // a stale line from another wat
    expect(whatIfLine("why is port 3000 taken", "wat why is port 3000 taken | cat")).toBeNull();
    expect(whatIfLine(null, "wat | sh")).toBeNull();
  });

  it("the exit code stops the shell where one can: 1 before &&, 0 before ||", () => {
    const at = (cut: string) => cutLineNote({ cut, after: "x", quoted: "wat if 'a " + cut + " x'" });
    expect(at("&&").code).toBe(1);
    expect(at("||").code).toBe(0);
    for (const cut of ["|", ";", "&", ">", "2>&1"]) expect(at(cut).code).toBe(0);
    expect(at("&&").note).toContain("Next time quote it: wat if 'a && x'");
    expect(at(">").note).toContain("opened that file");
    expect(at("2>&1").note).not.toContain("file");
    expect(at(";").note).toContain("runs what comes after it by itself");
  });
});
