import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  captureOutput, cleanScrollback, detectReader, findCommand, iterm, kitty, lastCommandOutput, stripAnsi, tailBytes, tailLines, terminalApp,
  terminalName, tmux, wezterm, zellij, type Exec, type ExecResult,
} from "../src/capture.ts";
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
    expect(r.why).toMatch(/not allowed to read iTerm2/);
    expect(r.fix).toMatch(/Automation/);
    expect(`${r.why} ${r.fix}`.split("\n")).toHaveLength(1);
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
      // Typed before the shell is ready, the line is echoed ahead of the prompt (slow on macOS).
      for (let i = 0; i < 100 && !/^\$\s*$/m.test(tmux("capture-pane", "-p", "-t", "cap").stdout); i++) await new Promise((res) => setTimeout(res, 50));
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

// ── Finding the last command's output ──

describe("lastCommandOutput", () => {
  const out = (lines: string[], cmd: string | null) => lastCommandOutput(lines.join("\n"), cmd);

  it("stops at an earlier `wat` typed after the command, with the same prompt", () => {
    const r = out(["$ npm test", "FAIL src/a.test.ts", "  expected 1 to be 2", "$ wat", "wat → panel", "$ wat why", ""], "npm test");
    expect(r).toEqual({ text: "$ npm test\nFAIL src/a.test.ts\n  expected 1 to be 2", found: true });
  });

  it("never runs past a space-prefixed command the hook did not record", () => {
    const r = out(["$ make", "make: *** [all] Error 2", "$  cat .env.local", "SECRET=hunter2", "$ wat"], "make");
    expect(r.text).toBe("$ make\nmake: *** [all] Error 2");
    expect(r.text).not.toMatch(/hunter2/);
  });

  it("stops at an empty Enter on the same prompt", () => {
    expect(out(["% cargo build", "error[E0425]: cannot find value", "%", "%", "% wat"], "cargo build").text).toBe("% cargo build\nerror[E0425]: cannot find value");
  });

  it("does not stop at tool output that merely looks like a short prompt (yarn's `$ vite build`)", () => {
    const r = out(["$ yarn build", "yarn run v1.22.19", "$ vite build", "error during build:", "Error: boom", "$ wat"], "yarn build");
    expect(r.text).toBe("$ yarn build\nyarn run v1.22.19\n$ vite build\nerror during build:\nError: boom");
  });

  it("a distinctive prompt ends the output at the next command of any kind", () => {
    const r = out(["~/app ❯ npm run dev", "Error: listen EADDRINUSE", "~/app ❯ ls", "a b", "~/app ❯ wat"], "npm run dev");
    expect(r.text).toBe("~/app ❯ npm run dev\nError: listen EADDRINUSE");
  });

  it("drops a two-line prompt's header that was printed again before `wat`", () => {
    const screen = ["~/code/api on main", "❯ git push", "rejected: non-fast-forward", "", "~/code/api on main", "❯ wat"];
    expect(out(screen, "git push").text).toBe("❯ git push\nrejected: non-fast-forward");
  });

  it("finds the command with a right-hand prompt after it", () => {
    const screen = ["❯ pnpm test                                   ~/app 12:01", "boom", "❯ wat                                         ~/app 12:02"];
    expect(out(screen, "pnpm test").text).toBe("❯ pnpm test                                   ~/app 12:01\nboom");
  });

  it("finds a long command the terminal wrapped over two lines", () => {
    const cmd = "docker compose -f docker-compose.dev.yml up --build api worker";
    const screen = ["$ docker compose -f docker-compose.dev.yml up --b", "uild api worker", "Error: port is already allocated", "$ wat"];
    const r = out(screen, cmd);
    expect(r.found).toBe(true);
    expect(r.text).toBe(screen.slice(0, 3).join("\n"));
    expect(findCommand(screen, cmd)).toEqual({ start: 0, end: 1, prompt: "$ " });
  });

  it("matches the command only after a prompt, not inside a word", () => {
    expect(findCommand(["$ ls", "tools", "$ wat"], "ls", 2)).toMatchObject({ start: 0 });
    expect(findCommand(["build tools"], "ls")).toBeNull();
  });

  it("takes the last time the command was run", () => {
    const r = out(["$ npm test", "old failure", "$ npm test", "new failure", "$ wat"], "npm test");
    expect(r.text).toBe("$ npm test\nnew failure");
  });

  it("keeps the whole tail when the command scrolled away (long output)", () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    const r = out([...lines, "$ wat"], "npm run build");
    expect(r.found).toBe(false);
    expect(r.text.split("\n")).toHaveLength(300);
  });

  it("strips colours and carriage returns", () => {
    expect(lastCommandOutput("$ make\r\n\x1b[31merror\x1b[0m\r\n$ wat\r\n", "make").text).toBe("$ make\nerror");
  });
});

// ── Each terminal's reader, with a fake exec ──

const ok = (stdout: string): ExecResult => ({ status: 0, stdout, stderr: "" });
function fake(answer: (cmd: string, args: string[]) => ExecResult): Exec & { calls: string[][] } {
  const calls: string[][] = [];
  const exec = ((cmd: string, args: string[]) => {
    calls.push([cmd, ...args]);
    return answer(cmd, args);
  }) as unknown as Exec & { calls: string[][] };
  exec.calls = calls;
  return exec;
}
const ENOENT: ExecResult = { status: null, stdout: "", stderr: "", error: "ENOENT" };

// Up to 0.43 the path is a required positional argument and there is no --pane-id.
const oldZellij = (write: (file: string) => void) =>
  fake((_cmd, args) => {
    const file = args[3];
    if (!file || file.startsWith("-")) return { status: 2, stdout: "", stderr: "error: Found argument '--pane-id' which wasn't expected, or isn't valid in this context\n" };
    write(file);
    return ok("");
  });

describe("readers", () => {
  it("tmux: capture-pane of the pane wat runs in, wrapped lines joined", () => {
    const exec = fake(() => ok("$ make\nboom\n"));
    expect(tmux.read({ TMUX_PANE: "%3" }, exec)).toEqual({ ok: true, text: "$ make\nboom\n" });
    expect(exec.calls).toEqual([["tmux", "capture-pane", "-p", "-J", "-S", "-200", "-t", "%3"]]);
    const down = tmux.read({}, fake(() => ({ status: 1, stdout: "", stderr: "no server running on /tmp/tmux-0/default\n" })));
    expect(down).toMatchObject({ ok: false, why: "tmux capture-pane failed: no server running on /tmp/tmux-0/default" });
  });

  it("Zellij 0.44+: dump-screen of the pane wat runs in, to stdout, no file", () => {
    const home = tmpDir();
    const exec = fake(() => ok("$ cargo run\nerror: could not compile\n$ wat\n"));
    const r = zellij.read({ WAT_HOME: home, ZELLIJ: "0", ZELLIJ_SESSION_NAME: "dev", ZELLIJ_PANE_ID: "3" }, exec);
    expect(r).toEqual({ ok: true, text: "$ cargo run\nerror: could not compile\n$ wat\n" });
    expect(exec.calls).toEqual([["zellij", "action", "dump-screen", "--full", "--pane-id", "3"]]);
    expect(existsSync(join(home, "tmp"))).toBe(false);
    // no pane id in the environment: the focused pane, which is where wat was typed
    const focused = fake(() => ok("$ make\n"));
    zellij.read({ WAT_HOME: home, ZELLIJ_PANE_ID: "x; rm" }, focused);
    expect(focused.calls).toEqual([["zellij", "action", "dump-screen", "--full"]]);
    const missing = zellij.read({ WAT_HOME: home }, fake(() => ENOENT));
    expect(missing).toMatchObject({ ok: false, why: "the `zellij` command is not on PATH" });
  });

  it("Zellij up to 0.43: dump-screen --full into a private file that is removed afterwards", () => {
    const home = tmpDir();
    let target = "";
    const exec = oldZellij((file) => {
      target = file;
      writeFileSync(file, "$ cargo run\nerror: could not compile\n$ wat\n");
    });
    const r = zellij.read({ WAT_HOME: home, ZELLIJ: "0", ZELLIJ_SESSION_NAME: "dev", ZELLIJ_PANE_ID: "3" }, exec);
    expect(r).toEqual({ ok: true, text: "$ cargo run\nerror: could not compile\n$ wat\n" });
    expect(exec.calls[1]!).toEqual(["zellij", "action", "dump-screen", "--full", target]);
    expect(target.startsWith(join(home, "tmp"))).toBe(true);
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(join(home, "tmp"))).toEqual([]);

    // The server may write the dump a moment after the client exits: another process writes it
    // 150 ms later, while the reader waits for it (a timer in this process could not fire then).
    const slow = oldZellij((file) => void spawn("sh", ["-c", 'sleep 0.15; printf "$ make\\nboom\\n" > "$1"', "sh", file], { stdio: "ignore" }));
    expect(zellij.read({ WAT_HOME: home }, slow)).toEqual({ ok: true, text: "$ make\nboom\n" });

    // Never written at all: it gives up within a second instead of hanging.
    const t0 = Date.now();
    expect(zellij.read({ WAT_HOME: home }, oldZellij(() => {}))).toEqual({ ok: false, why: "zellij did not write the screen dump", fix: "update Zellij" });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(readdirSync(join(home, "tmp"))).toEqual([]);

    const ancient = zellij.read({ WAT_HOME: home }, fake(() => ({ status: 2, stdout: "", stderr: "error: unexpected argument '--full'\n" })));
    expect(ancient).toMatchObject({ ok: false, why: expect.stringMatching(/unexpected argument '--full'/), fix: "update Zellij" });
  });

  it("kitty: get-text of this window, everything in scrollback", () => {
    const exec = fake(() => ok("$ go test ./...\n--- FAIL: TestX\n$ wat\n"));
    const r = kitty.read({ KITTY_WINDOW_ID: "7" }, exec);
    expect(r).toEqual({ ok: true, text: "$ go test ./...\n--- FAIL: TestX\n$ wat" });
    expect(exec.calls[0]).toEqual(["kitty", "@", "get-text", "--extent", "all", "--match", "id:7"]);
  });

  it("kitty: remote control off, or no answer, says exactly what to put in kitty.conf", () => {
    const off = kitty.read({ KITTY_WINDOW_ID: "1" }, fake(() => ({ status: 1, stdout: "", stderr: "Error: Remote control is disabled. Add allow_remote_control to your kitty.conf\n" })));
    expect(off).toEqual({ ok: false, why: "kitty remote control is off", fix: "add  allow_remote_control yes  to kitty.conf, then restart kitty" });
    const silent = kitty.read({ KITTY_WINDOW_ID: "1" }, fake(() => ({ status: null, stdout: "", stderr: "", error: "ETIMEDOUT" })));
    expect(silent).toMatchObject({ ok: false, why: "kitty remote control is off" });
    const missing = kitty.read({ KITTY_WINDOW_ID: "1" }, fake(() => ENOENT));
    expect(missing).toMatchObject({ ok: false, why: "the `kitty` command is not on PATH" });
  });

  it("kitty: a window id that is not a number is never passed on", () => {
    const exec = fake(() => ok("x"));
    kitty.read({ KITTY_WINDOW_ID: "1 --extent selection" }, exec);
    expect(exec.calls[0]).toEqual(["kitty", "@", "get-text", "--extent", "all"]);
  });

  it("WezTerm: cli get-text of this pane with 200 lines of scrollback", () => {
    const exec = fake(() => ok("$ npm start\nError\n$ wat\n"));
    expect(wezterm.read({ WEZTERM_PANE: "4" }, exec)).toEqual({ ok: true, text: "$ npm start\nError\n$ wat\n" });
    expect(exec.calls).toEqual([["wezterm", "cli", "get-text", "--start-line=-200", "--pane-id", "4"]]);
  });

  it("WezTerm: finds the CLI next to the GUI when it is not on PATH (macOS app bundle)", () => {
    const exec = fake((cmd) => (cmd === "wezterm" ? ENOENT : ok("text")));
    const env = { WEZTERM_PANE: "0", WEZTERM_EXECUTABLE: "/Applications/WezTerm.app/Contents/MacOS/wezterm-gui" };
    expect(wezterm.read(env, exec)).toEqual({ ok: true, text: "text" });
    expect(exec.calls.map((c) => c[0])).toEqual(["wezterm", "/Applications/WezTerm.app/Contents/MacOS/wezterm"]);
    const old = wezterm.read({ WEZTERM_PANE: "0" }, fake(() => ({ status: 2, stdout: "", stderr: "error: unrecognized subcommand 'get-text'\n" })));
    expect(old).toMatchObject({ ok: false, fix: "update WezTerm (20230320 or newer)" });
  });

  it("iTerm2 and Terminal.app go through osascript", () => {
    const exec = fake(() => ok("x\n"));
    iterm.read({}, exec);
    terminalApp.read({}, exec);
    expect(exec.calls.map((c) => c[0])).toEqual(["osascript", "osascript"]);
  });
});

describe("detectReader", () => {
  it("multiplexers win over the terminal they run in", () => {
    expect(detectReader({ TMUX: "/tmp/t,1,0", KITTY_WINDOW_ID: "1", TERM_PROGRAM: "tmux" }, "linux")).toBe(tmux);
    expect(detectReader({ ZELLIJ: "0", ZELLIJ_SESSION_NAME: "s", WEZTERM_PANE: "1" }, "linux")).toBe(zellij);
  });
  it("knows each terminal by what it puts in the environment", () => {
    expect(detectReader({ KITTY_WINDOW_ID: "3", TERM: "xterm-kitty" }, "linux")).toBe(kitty);
    expect(detectReader({ WEZTERM_PANE: "0" }, "darwin")).toBe(wezterm);
    expect(detectReader({ TERM_PROGRAM: "WezTerm" }, "linux")).toBe(wezterm);
    expect(detectReader({ TERM_PROGRAM: "iTerm.app" }, "darwin")).toBe(iterm);
    expect(detectReader({ TERM_PROGRAM: "Apple_Terminal" }, "darwin")).toBe(terminalApp);
    expect(detectReader({ TERM_PROGRAM: "iTerm.app" }, "linux")).toBeNull();
    expect(detectReader({ TERM_PROGRAM: "ghostty" }, "darwin")).toBeNull();
  });
  it("names the terminals it cannot read", () => {
    expect(terminalName({ TERM_PROGRAM: "ghostty" })).toBe("Ghostty");
    expect(terminalName({ TERM_PROGRAM: "vscode" })).toBe("VS Code's terminal");
    expect(terminalName({ TERM: "alacritty" })).toBe("Alacritty");
    expect(terminalName({})).toBeNull();
  });
});

describe("captureOutput for every reader", () => {
  const env = (extra: Record<string, string>) => ({ WAT_HOME: tmpDir(), ...extra });
  const screen = "$ ls\na b\n$ npm test\nFAIL x\n$ wat\n";

  it.each([
    ["tmux", { TMUX: "s,1,0", TMUX_PANE: "%1" }, "linux"],
    ["kitty", { KITTY_WINDOW_ID: "2" }, "linux"],
    ["wezterm", { WEZTERM_PANE: "2" }, "linux"],
    ["iterm", { TERM_PROGRAM: "iTerm.app" }, "darwin"],
    ["terminal", { TERM_PROGRAM: "Apple_Terminal" }, "darwin"],
  ] as const)("%s: only the last command's output", (source, extra, platform) => {
    const r = captureOutput(entry("npm test"), { env: env(extra), platform, exec: fake(() => ok(screen)) });
    expect(r).toEqual({ output: "$ npm test\nFAIL x", source });
  });

  it("zellij: only the last command's output", () => {
    expect(captureOutput(entry("npm test"), { env: env({ ZELLIJ: "0", ZELLIJ_SESSION_NAME: "s" }), platform: "linux", exec: fake(() => ok(screen)) })).toEqual({ output: "$ npm test\nFAIL x", source: "zellij" });
    const exec = oldZellij((file) => writeFileSync(file, screen));
    expect(captureOutput(entry("npm test"), { env: env({ ZELLIJ: "0", ZELLIJ_SESSION_NAME: "s" }), platform: "linux", exec })).toEqual({ output: "$ npm test\nFAIL x", source: "zellij" });
  });

  it("does not read this screen for a command that ran in another terminal", () => {
    const e = { ...entry("npm test"), tty: "/dev/pts/9" };
    const r = captureOutput(e, { env: env({ TMUX: "s,1,0" }), platform: "linux", tty: "/dev/pts/2", exec: neverExec });
    expect(r).toEqual({ output: null, source: "none", why: "it ran in another terminal" });
  });

  it("says why and how to fix it when the reader fails", () => {
    const r = captureOutput(entry("npm test"), { env: env({ KITTY_WINDOW_ID: "2" }), platform: "linux", exec: fake(() => ({ status: 1, stdout: "", stderr: "Remote control is disabled" })) });
    expect(r).toEqual({ output: null, source: "none", why: "kitty remote control is off", fix: "add  allow_remote_control yes  to kitty.conf, then restart kitty" });
  });

  it("an empty screen (cleared) is no output, not an empty string", () => {
    const r = captureOutput(entry("npm test"), { env: env({ TMUX: "s,1,0" }), platform: "linux", exec: fake(() => ok("$ wat\n\n\n")) });
    expect(r).toEqual({ output: null, source: "none", why: "its output is no longer on screen" });
  });
});
