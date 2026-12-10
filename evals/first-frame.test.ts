/**
 * The first frame (packages/library/src/host/firstFacts.ts): the error line wat circles before the
 * model has said anything, and the screen a question most likely gets. Both read only what the
 * model is sent, so the inputs here are outputs as the context carries them: redacted, sometimes
 * coloured, sometimes huge, sometimes with nothing that says "error" at all.
 */
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "@wat/library";
import { redact } from "@wat/tools/redact";
import { deniedScript, errorLine, errorPort, firstFrameOf, foundRows, intentOf, missingModule, outputLines, questionPort, type FoundRow } from "../packages/library/src/host/firstFacts.ts";

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.context;

describe("errorLine: the one line wat circles", () => {
  it("an error code names the line, and is what is circled", () => {
    expect(errorLine(ex("port").last.output)).toEqual({ line: "Error: listen EADDRINUSE: address already in use :::3000", mark: "EADDRINUSE", by: "code" });
    const enoent = "Error: ENOENT: no such file or directory, open '/Users/sam/code/api/.env.local'\n    at Object.openSync (node:fs:573:18)\n{\n  code: 'ENOENT'\n}";
    expect(errorLine(enoent)).toMatchObject({ line: "Error: ENOENT: no such file or directory, open '/Users/sam/code/api/.env.local'", mark: "ENOENT" });
    expect(errorLine("npm ERR! code E404\nnpm ERR! 404 Not Found - GET https://registry.npmjs.org/lefpad")).toMatchObject({ line: "npm ERR! code E404", mark: "E404" });
    expect(errorLine("npm ERR! code EACCES\nnpm ERR! syscall mkdir")).toMatchObject({ mark: "EACCES" });
  });

  it("a wrapper's code after the real failure is not the one circled", () => {
    const out = "> app@1.0.0 dev\n> node server.js\n\nError: listen EADDRINUSE: address already in use :::8080\n ELIFECYCLE  Command failed with exit code 1.";
    expect(errorLine(out)).toMatchObject({ mark: "EADDRINUSE" });
    const pnpm = "src/index.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\n ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  api@1.0.0 build: `tsc`\nExit status 2";
    expect(errorLine(pnpm)).toMatchObject({ line: "src/index.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.", mark: "TS2322", by: "words" });
    // ...but a wrapper's line is better than nothing
    expect(errorLine(" ELIFECYCLE  Command failed with exit code 1.")).toMatchObject({ mark: "ELIFECYCLE", by: "code" });
  });

  it("an errno code beats an ERR_ code on the same line or later", () => {
    expect(errorLine("ERR_PNPM_ENOSPC  ENOSPC: no space left on device, write")).toMatchObject({ mark: "ENOSPC" });
    expect(errorLine("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'zod'")).toMatchObject({ mark: "ERR_MODULE_NOT_FOUND" });
  });

  it("all-caps words that only look like codes are not circled", () => {
    expect(errorLine("ERROR in ./src/app.ts\nModule build failed")).toMatchObject({ line: "ERROR in ./src/app.ts", mark: "ERROR", by: "words" });
    expect(errorLine("EXPECTED 3 got 4\nfailed: 1 test")).toMatchObject({ line: "failed: 1 test", mark: "failed" });
  });

  it("without a code, the first line that reads as a failure, circling its most telling words", () => {
    expect(errorLine("fatal: not a git repository (or any of the parent directories): .git")).toMatchObject({ mark: "fatal", by: "words" });
    expect(errorLine("zsh: permission denied: ./scripts/deploy.sh")).toMatchObject({ mark: "permission denied" });
    expect(errorLine("node:internal/modules/cjs/loader:1252\n  throw err;\n  ^\n\nError: Cannot find module 'dotenv'\nRequire stack:")).toMatchObject({ line: "Error: Cannot find module 'dotenv'", mark: "Cannot find module" });
    expect(errorLine("Traceback (most recent call last):\n  File \"x.py\", line 1\nModuleNotFoundError: No module named 'requests'")).toMatchObject({ mark: "ModuleNotFoundError" });
    expect(errorLine("To github.com:sam/api.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs")).toMatchObject({ line: "! [rejected] main -> main (non-fast-forward)", mark: "rejected" });
  });

  it("no line that says anything: the last line, circled only when short", () => {
    expect(errorLine("Compiling...\nDone in 0.3s\nexit status 3")).toEqual({ line: "exit status 3", mark: "exit status 3", by: "last" });
    const long = "x".repeat(60);
    expect(errorLine(`a\n${long}`)).toEqual({ line: long, mark: "", by: "last" });
    expect(errorLine("")).toBeNull();
    expect(errorLine(null)).toBeNull();
    expect(errorLine("\n \n\t\n")).toBeNull();
  });

  it("colours, CRLF and progress bars are read the way the terminal showed them", () => {
    const ansi = "\x1b[1m\x1b[31mError\x1b[39m\x1b[22m: listen \x1b[33mEADDRINUSE\x1b[39m: address already in use :::3000\r\n";
    expect(errorLine(ansi)).toMatchObject({ line: "Error: listen EADDRINUSE: address already in use :::3000", mark: "EADDRINUSE" });
    const osc = "\x1b]0;npm run dev\x07\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\ fatal: boom";
    expect(errorLine(osc)).toMatchObject({ line: "link fatal: boom", mark: "fatal" });
    const bar = "downloading 10%\rdownloading 50%\rdownloading 100%\r\nERR! failed to fetch\r\n";
    expect(outputLines(bar)).toEqual(["downloading 100%", "ERR! failed to fetch"]);
    expect(errorLine(bar)).toMatchObject({ line: "ERR! failed to fetch", mark: "failed" });
  });

  it("a secret in the output stays redacted: the line comes from the redacted text, and nothing redacted is circled", () => {
    const token = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789";
    const raw = `Error: Bad credentials for ${token} (EAUTH)\n`;
    const { text } = redact(raw);
    const got = errorLine(text)!;
    expect(got.line).not.toContain(token);
    expect(got.line).toContain("[redacted:");
    expect(got.mark).toBe("EAUTH");
    // and a marker is never mistaken for a code
    expect(errorLine("token [redacted:api-key] rejected")).toMatchObject({ mark: "rejected" });
  });

  it("huge output: only the end is read, quickly, and a long line is cut around what is circled", () => {
    const big = Array.from({ length: 200_000 }, (_, i) => `ok line ${i}`).join("\n") + "\nError: listen EADDRINUSE: address already in use :::3000";
    const t = performance.now();
    expect(errorLine(big)).toMatchObject({ mark: "EADDRINUSE" });
    expect(performance.now() - t).toBeLessThan(200);
    const minified = "a".repeat(5000) + " TypeError: x is not a function " + "b".repeat(5000);
    const got = errorLine(minified)!;
    expect(got.mark).toBe("TypeError");
    expect(got.line.length).toBeLessThanOrEqual(152);
    expect(got.line).toContain("TypeError");
    expect(got.line.startsWith("…") && got.line.endsWith("…")).toBe(true);
  });

  it("every recorded failure in the examples gets a line wat would circle", () => {
    for (const e of EXAMPLES.filter((x) => !x.context.question && x.context.last.exit)) {
      const got = errorLine(e.context.last.output);
      expect(got, e.id).not.toBeNull();
      expect(got!.mark, e.id).not.toBe("");
      expect(got!.line.includes(got!.mark), e.id).toBe(true);
    }
  });
});

describe("errorPort: the port a failure is about", () => {
  it("reads node, vite and rails", () => {
    expect(errorPort(ex("port").last.output)).toBe(3000);
    expect(errorPort("  VITE v5.0.0\nError: Port 5173 is already in use")).toBe(5173);
    expect(errorPort('Address already in use - bind(2) for "127.0.0.1" port 3000 (Errno::EADDRINUSE)')).toBe(3000);
    expect(errorPort("Error: listen EADDRINUSE: address already in use 0.0.0.0:8080")).toBe(8080);
  });
  it("is null when no line says a port is taken", () => {
    expect(errorPort("Error: ENOENT: no such file or directory, open 'port 3000.txt'")).toBeNull();
    expect(errorPort("Error: That port is already in use.")).toBeNull();
    expect(errorPort(null)).toBeNull();
  });
});

describe("intentOf: the screen a question most likely gets", () => {
  const cases: [string, ReturnType<typeof intentOf>][] = [
    ["why is my disk full", "disk"],
    ["what's eating my disk", "disk"],
    ["free up some space", "disk"],
    ["what's running", "ports"],
    ["which dev servers are still up", "ports"],
    ["kill whatever is on 5173", "port"],
    ["why is port 4321 busy", "port"],
    ["what's on localhost:3000", "port"],
    ["which branches can I delete", "branches"],
    ["undo my last commit", "undo"],
    ["I committed my .env by mistake", "undo"],
    ["what did I do yesterday", "standup"],
    ["make demo.mov a gif under 10mb", "media"],
    ["is docker eating my laptop", null], // docker and disk: not plain
    ["why won't docker start", "docker"],
    ["clean up", null],
    ["write me a haiku", null],
    ["delete merged branches and free disk space", null],
    ["what did I do on 2026-12-08", "standup"],
    ["", null],
  ];
  it.each(cases)("%s", (q, want) => expect(intentOf(q)).toBe(want));

  it("a named port is read as a number in range, never a date or a size", () => {
    expect(questionPort("kill whatever is on 5173")).toBe(5173);
    expect(questionPort("stop the thing on port 99999")).toBeNull();
    expect(questionPort("what did I do on 2026-12-08")).toBeNull();
    expect(questionPort("make it under 10mb")).toBeNull();
  });
});

describe("firstFrameOf: what can be drawn before the model writes", () => {
  it("a failed command, a question, or the machine today", () => {
    expect(firstFrameOf(null, ex("port").last)).toMatchObject({ kind: "failure", cmd: "npm run dev", exit: 1, port: 3000, error: { mark: "EADDRINUSE" } });
    expect(firstFrameOf(ex("disk").question, ex("disk").last)).toEqual({ kind: "question", question: "what's eating my disk", intent: "disk", port: null });
    expect(firstFrameOf(null, ex("home").last)).toEqual({ kind: "home" });
    // a failure with nothing captured still is one; the frame just has no line to circle
    expect(firstFrameOf(null, { cmd: "make", exit: 2, output: null })).toMatchObject({ kind: "failure", error: null });
    // nothing known yet (the context hasn't arrived)
    expect(firstFrameOf(null, null)).toBeNull();
    expect(firstFrameOf("  ", null)).toBeNull();
  });
});

/** A row as it reads, with mono bits in backticks. */
const said = (rows: FoundRow[]) => rows.map((r) => `${r.pending ? "… " : ""}${r.parts.map((p) => (typeof p === "string" ? p : `\`${p.code}\``)).join("")}${r.tone ? ` [${r.tone}]` : ""}`);

describe("missingModule and deniedScript: what a failure names that wat can look at", () => {
  it("a package as its package name, never a path or one of Node's own", () => {
    expect(missingModule("Error: Cannot find module 'express'\nRequire stack:\n- /a/server.js")).toBe("express");
    expect(missingModule("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'lodash/fp' imported from /a/b.js")).toBe("lodash");
    expect(missingModule("Module not found: Error: Can't resolve '@tanstack/react-query' in '/a/src'")).toBe("@tanstack/react-query");
    expect(missingModule("[vite] Failed to resolve import \"zod\" from \"src/a.ts\"")).toBe("zod");
    for (const o of ["Cannot find module './config'", "Cannot find module '/abs/x'", "Cannot find module 'node:fs'", "Cannot find module '../up'", "nothing here"]) expect(missingModule(o)).toBeNull();
  });
  it("a script as an absolute path under the folder it ran in", () => {
    expect(deniedScript("zsh: permission denied: ./scripts/deploy.sh", "/Users/sam/code/api")).toBe("/Users/sam/code/api/scripts/deploy.sh");
    expect(deniedScript("bash: ./deploy.sh: Permission denied", "/Users/sam/code/api/")).toBe("/Users/sam/code/api/deploy.sh");
    expect(deniedScript("zsh: permission denied: ../x.sh", "/Users/sam/code/api")).toBeNull();
    expect(deniedScript("zsh: permission denied: /etc/x.sh", "/Users/sam/code/api")).toBeNull();
    expect(deniedScript("zsh: permission denied: ./x.sh", null)).toBeNull();
  });
});

describe("foundRows: what the first frame says wat found while the model thinks", () => {
  const port = firstFrameOf(null, ex("port").last);
  it("a read still out is a pencil row that says what it is looking at; back, it says what it found", () => {
    const out = { tool: "port_owner", args: { port: 3000 } };
    expect(said(foundRows(port, [out], []))).toEqual(["… Who's on `:3000`"]);
    expect(said(foundRows(port, [{ ...out, out: { port: 3000, pid: 18059, command: "node /a/next dev", project: "old-landing" } }], []))).toEqual(["old-landing (`node · pid 18059`) is on `:3000` [bad]"]);
    expect(said(foundRows(port, [{ ...out, out: { port: 3000, free: true } }], []))).toEqual(["`:3000` is free now [ok]"]);
    // the row keeps its key from pencil to ink, so the frame doesn't move when a read lands
    expect(foundRows(port, [out], [])[0]!.key).toBe(foundRows(port, [{ ...out, out: { port: 3000, free: true } }], [])[0]!.key);
  });
  it("a read that failed says nothing, and nothing is made up", () => {
    expect(foundRows(port, [{ tool: "port_owner", args: { port: 3000 }, error: "lsof failed" }], [])).toEqual([]);
    expect(foundRows(null, [{ tool: "port_owner", args: { port: 3000 }, out: { pid: 1 } }], [])).toEqual([]);
  });
  it("the toolchain is a line only when the failure is about Node, or a package it couldn't find", () => {
    const tc = (output: string, out: unknown, project = "dashboard") => said(foundRows(firstFrameOf(null, { cmd: "pnpm dev", exit: 1, output }), [{ tool: "toolchain", args: { cwd: "/a" }, out }], [], project));
    const node = { node: { installed: "v22.3.0", required: ">=24", satisfies: false }, packageManager: { name: "pnpm", lockfile: "pnpm-lock.yaml" }, versionManagers: ["nvm"] };
    expect(tc("ERR_PNPM_UNSUPPORTED_ENGINE Unsupported engine", node)).toEqual(["Node `22.3.0` here; dashboard needs `>=24` [bad]"]);
    expect(tc("Error: Cannot find module 'express'", node)).toEqual(["dashboard uses `pnpm` (`pnpm-lock.yaml`)"]);
    expect(tc("Error: Cannot find module 'express'", { ...node, packageManager: {} })).toEqual([]);
    // a port failure in a Node project: the toolchain says nothing worth a line (and no pencil row for it either)
    expect(tc("Error: listen EADDRINUSE: address already in use :::3000", { ...node, node: { installed: "v22.3.0", satisfies: true } })).toEqual([]);
    expect(said(foundRows(port, [{ tool: "toolchain", args: { cwd: "/a" } }], []))).toEqual([]);
    expect(tc("Unsupported engine", { node: {} })).toEqual(["No `node` on the PATH here [bad]"]);
  });
  it("what wat looked at itself comes first, then the reads in the order they were planned, three at most", () => {
    const frame = firstFrameOf(null, { cmd: "node server.js", exit: 1, output: "Error: Cannot find module 'express'" });
    const rows = foundRows(
      frame,
      [
        { tool: "toolchain", args: { cwd: "/a" }, out: { node: { installed: "v22.3.0" }, packageManager: { name: "npm" } } },
        { tool: "docker_summary", args: {}, out: { running: false } },
        { tool: "git_status", args: { repo: "/a" }, out: { branch: "main", upstream: "origin/main", ahead: 2, behind: 1 } },
      ],
      [{ kind: "module", name: "express", installed: false, listed: true }],
      "api",
    );
    expect(said(rows)).toEqual(["`express` isn't in node_modules; package.json lists it [bad]", "api uses `npm`", "Docker isn't running here [bad]"]);
    // a package that is installed is not news
    expect(foundRows(frame, [], [{ kind: "module", name: "express", installed: true, listed: true }])).toEqual([]);
    expect(said(foundRows(frame, [], [{ kind: "mode", path: "/a/deploy.sh", mode: 0o644 }]))).toEqual(["`deploy.sh` has no run bit (mode 644) [bad]"]);
  });
  it("a question and the home screen get the lines of their own reads", () => {
    const disk = firstFrameOf("what's eating my disk", null);
    expect(said(foundRows(disk, [{ tool: "disk_junk", args: {}, out: { totalBytes: 2_400_000_000, items: [{}, {}, {}] } }], []))).toEqual(["`2.4 GB` in 3 folders of build output and caches"]);
    const home = firstFrameOf(null, ex("home").last);
    expect(said(foundRows(home, [{ tool: "ports_list", args: {}, out: { ports: [{ port: 5173 }, { port: 3000 }] } }, { tool: "git_branches", args: { mergedOnly: true } }], []))).toEqual(["2 servers on `:3000 :5173`", "… Branches"]);
  });
});
