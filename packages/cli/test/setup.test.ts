import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applySetup, COMMENT, detectShell, findHookLine, hookLine, planSetup, rcFile, renderDiff } from "../src/setup.ts";
import { CLI, cleanEnv, cleanupTmp, has, runCli, tmpDir } from "./helpers.ts";

afterAll(cleanupTmp);

describe("what goes where", () => {
  it("one line per shell", () => {
    expect(hookLine("zsh")).toBe('eval "$(wat init zsh)"');
    expect(hookLine("bash")).toBe('eval "$(wat init bash)"');
    expect(hookLine("fish")).toBe("wat init fish | source");
  });

  it("the rc file each shell actually reads", () => {
    expect(rcFile("zsh", {}, "linux", "/h")).toBe("/h/.zshrc");
    expect(rcFile("zsh", { ZDOTDIR: "/h/.config/zsh" }, "darwin", "/h")).toBe("/h/.config/zsh/.zshrc");
    expect(rcFile("fish", {}, "darwin", "/h")).toBe("/h/.config/fish/config.fish");
    expect(rcFile("fish", { XDG_CONFIG_HOME: "/x" }, "linux", "/h")).toBe("/x/fish/config.fish");
    expect(rcFile("bash", {}, "linux", "/h")).toBe("/h/.bashrc");
  });

  it("bash on macOS: login shells read ~/.bash_profile, unless it hands over to ~/.bashrc", () => {
    const home = tmpDir();
    expect(rcFile("bash", {}, "darwin", home)).toBe(join(home, ".bash_profile"));
    writeFileSync(join(home, ".bash_profile"), "export PATH=$HOME/bin:$PATH\n");
    expect(rcFile("bash", {}, "darwin", home)).toBe(join(home, ".bash_profile"));
    writeFileSync(join(home, ".bash_profile"), "[ -f ~/.bashrc ] && . ~/.bashrc\n");
    expect(rcFile("bash", {}, "darwin", home)).toBe(join(home, ".bashrc"));
  });

  it("finds an active hook line, not a commented-out one or another shell's", () => {
    expect(findHookLine('alias x=y\neval "$(wat init zsh)"\n', "zsh")).toBe(2);
    expect(findHookLine('# eval "$(wat init zsh)"\n', "zsh")).toBeNull();
    expect(findHookLine('eval "$(wat init bash)"\n', "zsh")).toBeNull();
    expect(findHookLine("  wat init fish | source\n", "fish")).toBe(1);
    expect(findHookLine('command -v wat >/dev/null && eval "$(wat init zsh)"', "zsh")).toBe(1);
  });

  it("the shell to set up: the loaded hook's, else the login shell's", () => {
    expect(detectShell({ WAT_SHELL_HOOK: "fish", SHELL: "/bin/zsh" }, 1, "linux")).toBe("fish");
    expect(detectShell({ SHELL: "/usr/local/bin/bash" }, 1, "linux")).toBe("bash"); // pid 1 is not a shell
    expect(detectShell({}, 1, "linux")).toBe("zsh");
  });
});

describe("planning, diff and writing", () => {
  const file = (text: string | null, name = ".zshrc"): string => {
    const p = join(tmpDir(), name);
    if (text !== null) writeFileSync(p, text, { mode: 0o640 });
    return p;
  };

  it("appends after a blank line, completing a last line that has no newline", () => {
    expect(planSetup("zsh", file("a\n")).addition).toBe(`\n${COMMENT}\neval "$(wat init zsh)"\n`);
    expect(planSetup("zsh", file("a\n\n")).addition).toBe(`${COMMENT}\neval "$(wat init zsh)"\n`);
    expect(planSetup("zsh", file("a")).addition).toBe(`\n\n${COMMENT}\neval "$(wat init zsh)"\n`);
    expect(planSetup("zsh", file("")).addition).toBe(`${COMMENT}\neval "$(wat init zsh)"\n`);
    expect(planSetup("zsh", file(null))).toMatchObject({ exists: false, addition: `${COMMENT}\neval "$(wat init zsh)"\n` });
  });

  it("is idempotent", () => {
    const p = planSetup("zsh", file('x\neval "$(wat init zsh)"\n'));
    expect(p).toMatchObject({ already: 2, addition: "" });
    expect(applySetup(p)).toEqual({ backup: null });
  });

  it("shows a unified diff with two lines of context", () => {
    const p = planSetup("zsh", file("one\ntwo\nthree\n"));
    expect(renderDiff(p, false, "/nowhere")).toBe(
      [`--- ${p.file}`, `+++ ${p.file}`, "@@ -2,2 +2,5 @@", " two", " three", "+", `+${COMMENT}`, '+eval "$(wat init zsh)"'].join("\n"),
    );
    const bare = planSetup("zsh", file("last"));
    expect(renderDiff(bare, false, "/nowhere").split("\n").slice(3)).toEqual(["-last", "\\ No newline at end of file", "+last", "+", `+${COMMENT}`, '+eval "$(wat init zsh)"']);
    const fresh = planSetup("fish", join(tmpDir(), "fish", "config.fish"));
    expect(renderDiff(fresh, false, "/nowhere").split("\n")).toEqual(["--- /dev/null", `+++ ${fresh.file}`, "@@ -0,0 +1,2 @@", `+${COMMENT}`, "+wat init fish | source"]);
  });

  it("backs the file up (same bytes, same mode) before appending, and keeps its mode", () => {
    const p = planSetup("zsh", file("export A=1\n"));
    const { backup } = applySetup(p, new Date(2026, 11, 9, 23, 59, 7));
    expect(backup).toBe(`${p.file}.wat-backup-20261209-235907`);
    expect(readFileSync(backup!, "utf8")).toBe("export A=1\n");
    expect(statSync(backup!).mode & 0o777).toBe(0o640);
    expect(readFileSync(p.file, "utf8")).toBe(`export A=1\n\n${COMMENT}\neval "$(wat init zsh)"\n`);
    expect(statSync(p.file).mode & 0o777).toBe(0o640);
    // A second backup in the same second never overwrites the first.
    const again = applySetup(planSetup("bash", p.file), new Date(2026, 11, 9, 23, 59, 7));
    expect(again.backup).toBe(`${p.file}.wat-backup-20261209-235907-1`);
  });

  it("writes through a symlinked rc file (dotfile managers) instead of replacing the link", () => {
    const dir = tmpDir();
    mkdirSync(join(dir, "dotfiles"));
    writeFileSync(join(dir, "dotfiles", "zshrc"), "x\n");
    symlinkSync(join(dir, "dotfiles", "zshrc"), join(dir, ".zshrc"));
    applySetup(planSetup("zsh", join(dir, ".zshrc")));
    expect(readFileSync(join(dir, "dotfiles", "zshrc"), "utf8")).toMatch(/wat init zsh/);
  });

  it("creates a missing fish config (and its directory) without a backup", () => {
    const p = planSetup("fish", join(tmpDir(), ".config", "fish", "config.fish"));
    expect(applySetup(p)).toEqual({ backup: null });
    expect(readFileSync(p.file, "utf8")).toBe(`${COMMENT}\nwat init fish | source\n`);
  });

  it("refuses to write when the file changed after the diff was shown", () => {
    const p = planSetup("zsh", file("a\n"));
    writeFileSync(p.file, "a\nb\n");
    expect(() => applySetup(p)).toThrow(/changed while wat was asking/);
    expect(readFileSync(p.file, "utf8")).toBe("a\nb\n");
  });
});

describe("wat setup (the CLI)", () => {
  const home = (): { home: string; env: Record<string, string> } => {
    const h = tmpDir();
    const bin = join(h, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "wat"), "#!/bin/sh\n", { mode: 0o755 });
    return { home: h, env: cleanEnv({ HOME: h, WAT_HOME: join(h, ".wat"), PATH: `${bin}:${process.env.PATH}` }) };
  };

  it("--yes: shows the diff, backs up, appends; a second run changes nothing", async () => {
    const { home: h, env } = home();
    writeFileSync(join(h, ".zshrc"), "alias gs='git status'\n");
    const r = await runCli(["setup", "zsh", "--yes"], { env });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^wat setup for zsh adds 2 lines to the end of ~\/\.zshrc:\n\n--- ~\/\.zshrc\n\+\+\+ ~\/\.zshrc\n@@ -1,1 \+1,4 @@\n alias gs='git status'\n\+\n\+# wat: knows which command just failed\n\+eval "\$\(wat init zsh\)"\n/);
    expect(r.stdout).toMatch(/Added to ~\/\.zshrc\. Backup: ~\/\.zshrc\.wat-backup-\d{8}-\d{6}\nOpen a new terminal, or run: {2}source ~\/\.zshrc\n$/);
    expect(readFileSync(join(h, ".zshrc"), "utf8")).toBe(`alias gs='git status'\n\n${COMMENT}\neval "$(wat init zsh)"\n`);
    const backups = readdirSync(h).filter((f) => f.startsWith(".zshrc.wat-backup-"));
    expect(backups).toHaveLength(1);

    const again = await runCli(["setup", "zsh", "--yes"], { env });
    expect(again.code).toBe(0);
    expect(again.stdout).toBe("wat is already set up for zsh: ~/.zshrc, line 4. Nothing to change.\nOpen a new terminal, or run:  source ~/.zshrc\n");
    expect(readdirSync(h).filter((f) => f.startsWith(".zshrc.wat-backup-"))).toHaveLength(1);
  });

  it("without a terminal to ask in, changes nothing", async () => {
    const { home: h, env } = home();
    writeFileSync(join(h, ".bashrc"), "x\n");
    // detached: a new session with no controlling terminal, so /dev/tty cannot be opened
    const r = await new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const c = spawn(process.execPath, [CLI, "setup", "bash"], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      c.stdout.on("data", (d: Buffer) => (out += d));
      c.stderr.on("data", (d: Buffer) => (err += d));
      c.on("close", (code) => resolve({ code, out, err }));
    });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/\+eval "\$\(wat init bash\)"/);
    expect(r.err).toBe("wat setup: no terminal to ask in, so nothing changed. Run it in a terminal, or add --yes.\n");
    expect(readFileSync(join(h, ".bashrc"), "utf8")).toBe("x\n");
    expect(readdirSync(h).some((f) => f.includes("wat-backup"))).toBe(false);
  });

  it("warns when `wat` is not on PATH, since a new shell could not run the line", async () => {
    const h = tmpDir();
    const r = await runCli(["setup", "fish", "--yes"], { env: cleanEnv({ HOME: h, PATH: "/usr/bin:/bin" }) });
    expect(r.stdout).toMatch(/`wat` is not on your PATH/);
    expect(existsSync(join(h, ".config", "fish", "config.fish"))).toBe(true);
  });

  it.skipIf(!has("tmux"))("asks in the terminal: n leaves the file alone, y writes it", async () => {
    const { home: h, env } = home();
    // The file bash reads: ~/.bash_profile on macOS, where Terminal opens login shells.
    const rc = process.platform === "darwin" ? ".bash_profile" : ".bashrc";
    const rcRe = rc.replace(".", "\\.");
    writeFileSync(join(h, rc), "export EDITOR=vi\n");
    chmodSync(join(h, rc), 0o644);
    const sock = `wat-setup-${process.pid}`;
    const tmux = (...a: string[]) => spawnSync("tmux", ["-L", sock, "-f", "/dev/null", ...a], { encoding: "utf8", env });
    const screen = () => tmux("capture-pane", "-p", "-J", "-t", "s").stdout;
    const until = async (re: RegExp): Promise<void> => {
      for (let i = 0; i < 80 && !re.test(screen()); i++) await new Promise((r) => setTimeout(r, 100));
      expect(screen()).toMatch(re);
    };
    try {
      tmux("new-session", "-d", "-s", "s", "-x", "120", "-y", "40", "-c", h, "sh");
      tmux("send-keys", "-t", "s", "-l", `'${process.execPath}' '${CLI}' setup bash; echo "exit=$?"`);
      tmux("send-keys", "-t", "s", "Enter");
      await until(new RegExp(`Add 2 lines to ~/${rcRe} \\(a backup is kept\\)\\? \\[y/N\\] $`, "m"));
      expect(screen()).toMatch(/\+eval "\$\(wat init bash\)"/);
      tmux("send-keys", "-t", "s", "n", "Enter");
      await until(/Nothing changed\.\nexit=1/);
      expect(readFileSync(join(h, rc), "utf8")).toBe("export EDITOR=vi\n");

      tmux("send-keys", "-t", "s", "-l", `clear; '${process.execPath}' '${CLI}' setup bash; echo "exit=$?"`);
      tmux("send-keys", "-t", "s", "Enter");
      await until(/\[y\/N\] $/m);
      tmux("send-keys", "-t", "s", "y", "Enter");
      await until(/exit=0/);
      expect(readFileSync(join(h, rc), "utf8")).toBe(`export EDITOR=vi\n\n${COMMENT}\neval "$(wat init bash)"\n`);
      expect(screen()).toMatch(new RegExp(`Added to ~/${rcRe}\\. Backup: ~/${rcRe}\\.wat-backup-`));
    } finally {
      tmux("kill-server");
    }
  });

  it.skipIf(!has("tmux"))("bare `wat init` in a terminal prints exactly what to add", async () => {
    const { home: h, env } = home();
    const sock = `wat-init-${process.pid}`;
    // tmux hands its panes SHELL only if that names a program that exists (else the account's
    // shell, or /bin/sh), and fish isn't always in /usr/bin (Homebrew's on macOS): a stand-in,
    // which passes the pane's command (`fish -c <command>`) to sh.
    const fish = join(h, "shells", "fish");
    mkdirSync(join(h, "shells"));
    writeFileSync(fish, '#!/bin/sh\nexec /bin/sh "$@"\n', { mode: 0o755 });
    const tmux = (...a: string[]) => spawnSync("tmux", ["-L", sock, "-f", "/dev/null", ...a], { encoding: "utf8", env: { ...env, SHELL: fish } });
    try {
      // Typed in a shell wat has no hook for, so $SHELL decides. Not `sh`: on macOS that is bash.
      tmux("new-session", "-d", "-s", "s", "-x", "160", "-y", "20", "-c", h, existsSync("/bin/dash") ? "/bin/dash" : "sh");
      tmux("send-keys", "-t", "s", "-l", `NO_COLOR=1 '${process.execPath}' '${CLI}' init; echo "exit=$?"`);
      tmux("send-keys", "-t", "s", "Enter");
      let text = "";
      // (the typed line holds `echo "exit=$?"` too: wait for the line it prints)
      for (let i = 0; i < 50 && !/^exit=\d+$/m.test(text); i++) {
        await new Promise((r) => setTimeout(r, 100));
        text = tmux("capture-pane", "-p", "-t", "s").stdout;
      }
      expect(text).toMatch(/Add this line to ~\/\.config\/fish\/config\.fish:\n\n {2}wat init fish \| source\n\nOr run {2}wat setup {2}to add it for you/);
      expect(text).toMatch(/exit=0/);
    } finally {
      tmux("kill-server");
    }
  });
});
