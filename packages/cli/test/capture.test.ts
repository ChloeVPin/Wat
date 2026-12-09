import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { captureOutput, cleanScrollback, stripAnsi, tailBytes, tailLines, type Exec } from "../src/capture.ts";
import type { HistoryEntry } from "../src/history.ts";
import { cleanupTmp, has, tmpDir } from "./helpers.ts";

afterAll(cleanupTmp);

const entry = (cmd: string, id = "h_1_1"): HistoryEntry => ({
  id, cmd, cwd: "/tmp", exit: 1, started: 0, duration: 0, tty: null, tmuxPane: null,
});
const neverExec: Exec = () => {
  throw new Error("must not execute anything");
};

describe("text helpers", () => {
  it("stripAnsi removes colours and OSC titles", () => {
    expect(stripAnsi("\x1b[31mred\x1b[0m \x1b]0;title\x07ok \x1b[1;2mx\x1b[m")).toBe("red ok x");
  });
  it("tailBytes keeps whole characters", () => {
    const out = tailBytes("é".repeat(10), 5);
    expect(out).toBe("éé");
    expect(tailBytes("short", 100)).toBe("short");
  });
  it("tailLines", () => {
    expect(tailLines("a\nb\nc", 2)).toBe("b\nc");
  });
});

describe("cleanScrollback", () => {
  const screen = ["$ ls", "a  b", "$ npm run dev", "", "Error: listen EADDRINUSE :::3000", "    at Server.listen", "$ wat", "", ""].join("\n");

  it("drops the trailing line where wat was typed", () => {
    expect(cleanScrollback(screen)).toBe("$ ls\na  b\n$ npm run dev\n\nError: listen EADDRINUSE :::3000\n    at Server.listen");
  });
  it("starts at the failing command when it can be found", () => {
    expect(cleanScrollback(screen, "npm run dev")).toBe("$ npm run dev\n\nError: listen EADDRINUSE :::3000\n    at Server.listen");
  });
  it("handles fancy prompts and questions", () => {
    expect(cleanScrollback("~/app ❯ make\nboom\n~/app ❯ wat why did this fail?   \n")).toBe("~/app ❯ make\nboom");
    expect(cleanScrollback("➜  app git:(main) ✗ noglob wat huh\n")).toBe("");
  });
  it("leaves output alone when the last line is not a wat line", () => {
    expect(cleanScrollback("$ cat wat.txt\nwatch out\n")).toBe("$ cat wat.txt\nwatch out");
  });
});

describe("captureOutput order", () => {
  it("(1) uses the wat run capture for that history id and runs nothing", () => {
    const home = tmpDir();
    mkdirSync(join(home, "capture"));
    writeFileSync(join(home, "capture", "h_1_1.log"), "\x1b[31mboom\x1b[0m\n");
    const r = captureOutput(entry("make"), { env: { WAT_HOME: home, TMUX: "x", TMUX_PANE: "%1" }, exec: neverExec });
    expect(r).toEqual({ output: "boom\n", source: "run" });
  });

  it("never reads a capture through a hostile id", () => {
    const home = tmpDir();
    writeFileSync(join(home, "secret.log"), "secret");
    mkdirSync(join(home, "capture"));
    const r = captureOutput(entry("make", "../secret"), { env: { WAT_HOME: home }, platform: "linux", exec: neverExec });
    expect(r).toEqual({ output: null, source: "none" });
  });

  it("(2) tmux, with the right arguments", () => {
    const calls: string[][] = [];
    const exec: Exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: "$ make\nboom\n$ wat\n", stderr: "" };
    };
    const r = captureOutput(entry("make"), { env: { WAT_HOME: tmpDir(), TMUX: "/tmp/s,1,0", TMUX_PANE: "%7" }, platform: "darwin", exec });
    expect(r).toEqual({ output: "$ make\nboom", source: "tmux" });
    expect(calls).toEqual([["tmux", "capture-pane", "-p", "-J", "-S", "-200", "-t", "%7"]]);
  });

  it("(3) iTerm2 via osascript (fake osascript — not executable on Linux)", () => {
    const calls: string[][] = [];
    const exec: Exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: "% make\nboom\n% wat\n\n\n", stderr: "" };
    };
    const r = captureOutput(entry("make"), { env: { WAT_HOME: tmpDir(), TERM_PROGRAM: "iTerm.app" }, platform: "darwin", exec });
    expect(r).toEqual({ output: "% make\nboom", source: "iterm" });
    expect(calls[0]).toEqual(["osascript", "-e", 'tell application "iTerm2" to tell current session of current window to get contents']);
  });

  it("(3) Terminal.app keeps the last 200 lines", () => {
    const history = Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n") + "\n% wat\n";
    const calls: string[][] = [];
    const exec: Exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: history, stderr: "" };
    };
    const r = captureOutput(null, { env: { WAT_HOME: tmpDir(), TERM_PROGRAM: "Apple_Terminal" }, platform: "darwin", exec });
    expect(r.source).toBe("terminal");
    const lines = r.output!.split("\n");
    expect(lines).toHaveLength(200);
    expect(lines.at(-1)).toBe("line 499");
    expect(calls[0]![2]).toBe('tell application "Terminal" to get history of selected tab of front window');
  });

  it("explains the Automation permission error (-1743) in one line", () => {
    const exec: Exec = () => ({
      status: 1,
      stdout: "",
      stderr: "execution error: Not authorized to send Apple events to iTerm2. (-1743)\n",
    });
    const r = captureOutput(null, { env: { WAT_HOME: tmpDir(), TERM_PROGRAM: "iTerm.app" }, platform: "darwin", exec });
    expect(r.output).toBeNull();
    expect(r.source).toBe("none");
    expect(r.note).toMatch(/Automation/);
    expect(r.note!.split("\n")).toHaveLength(1);
  });

  it("(4) none: no osascript off macOS, nothing executed", () => {
    const r = captureOutput(entry("make"), { env: { WAT_HOME: tmpDir(), TERM_PROGRAM: "iTerm.app" }, platform: "linux", exec: neverExec });
    expect(r).toEqual({ output: null, source: "none" });
  });
});

describe.skipIf(!has("tmux"))("tmux for real", () => {
  it("captures a failing command's output from a detached session", async () => {
    const sock = `wat-test-${process.pid}`;
    const tmux = (...args: string[]) => spawnSync("tmux", ["-L", sock, ...args], { encoding: "utf8" });
    try {
      const started = tmux("new-session", "-d", "-s", "cap", "-x", "120", "-y", "40", "env PS1='$ ' sh");
      expect(started.status).toBe(0);
      const info = tmux("display-message", "-p", "-t", "cap", "#{socket_path},#{pid},0 #{pane_id}").stdout.trim();
      const [tmuxEnv, pane] = info.split(" ") as [string, string];
      tmux("send-keys", "-t", "cap", "-l", "ls /definitely/not/here");
      tmux("send-keys", "-t", "cap", "Enter");
      tmux("send-keys", "-t", "cap", "-l", "wat why");
      tmux("send-keys", "-t", "cap", "Enter");

      const env = { ...process.env, WAT_HOME: tmpDir(), TMUX: tmuxEnv, TMUX_PANE: pane };
      let r = captureOutput(entry("ls /definitely/not/here"), { env, platform: "linux" });
      for (let i = 0; i < 50 && !(r.output ?? "").includes("wat: "); i++) {
        // wait for the shell to have run both lines ("sh: wat: not found" is printed last)
        await new Promise((res) => setTimeout(res, 100));
        r = captureOutput(null, { env, platform: "linux" });
      }
      r = captureOutput(entry("ls /definitely/not/here"), { env, platform: "linux" });
      expect(r.source).toBe("tmux");
      expect(r.output).toMatch(/^\$ ls \/definitely\/not\/here\n/);
      expect(r.output).toMatch(/No such file or directory/);
    } finally {
      tmux("kill-server");
    }
  });
});
