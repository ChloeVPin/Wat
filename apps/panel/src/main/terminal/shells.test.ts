import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import * as pty from "node-pty";
import { CommandLog, type CommandEntry } from "./log";
import { shellKind, shellStart, startDir, terminalEnv, userShell } from "./shells";

import { helperPaths, makeRunnable } from "./pty-helper";

// (a Mac starts each shell through node-pty's helper, which an install leaves without its execute bit)
makeRunnable(helperPaths(path.dirname(path.dirname(require.resolve("node-pty")))));
const SCRIPTS = path.resolve(__dirname, "../../shell");
const which = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" }).stdout.trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wat-shells-")));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("which shell: $SHELL when it is a program, else the platform's", () => {
  const has = (p: string) => p === "/usr/bin/fish" || p === "/bin/zsh" || p === "/bin/bash" || p === "/bin/sh";
  assert.equal(userShell({ SHELL: "/usr/bin/fish" }, "linux", has), "/usr/bin/fish");
  assert.equal(userShell({ SHELL: "/gone/zsh" }, "darwin", has, "/usr/bin/fish"), "/usr/bin/fish");
  assert.equal(userShell({ SHELL: "/gone/zsh" }, "darwin", has, ""), "/bin/zsh");
  assert.equal(userShell({ SHELL: "relative/sh" }, "linux", has, "/gone/ksh"), "/bin/bash");
  assert.equal(userShell({}, "linux", (p) => p === "/bin/sh", ""), "/bin/sh");
  assert.equal(shellKind("/opt/homebrew/bin/fish"), "fish");
  assert.equal(shellKind("-zsh"), "zsh");
  assert.equal(shellKind("/bin/dash"), "other");
});

test("how each shell is started", () => {
  const base = { scripts: "/app/shell", env: { HOME: "/home/sam", ZDOTDIR: "/home/sam/.config/zsh" }, session: "s1", nonce: "k", cli: "/app/cli/wat" };
  const zsh = shellStart({ ...base, shell: "/bin/zsh", platform: "darwin" });
  assert.deepEqual(zsh.args, ["-l", "-i"]);
  assert.equal(zsh.env.ZDOTDIR, "/app/shell/zsh");
  assert.equal(zsh.env.WAT_TERMINAL_ZDOTDIR, "/home/sam/.config/zsh");
  assert.equal(zsh.env.WAT_TERMINAL_SESSION, "s1");
  assert.equal(zsh.env.WAT_TERMINAL_NONCE, "k");
  assert.equal(zsh.env.TERM, "xterm-256color");
  assert.equal(shellStart({ ...base, env: { HOME: "/h" }, shell: "/bin/zsh", platform: "linux" }).env.WAT_TERMINAL_ZDOTDIR, undefined);
  const bash = shellStart({ ...base, shell: "/bin/bash", platform: "darwin" });
  assert.deepEqual(bash.args, ["--rcfile", "/app/shell/wat.bash", "-i"]);
  assert.equal(bash.env.WAT_TERMINAL_LOGIN, "1");
  assert.equal(bash.env.ZDOTDIR, "/home/sam/.config/zsh");
  assert.equal(shellStart({ ...base, shell: "/bin/bash", platform: "linux" }).env.WAT_TERMINAL_LOGIN, undefined);
  const fish = shellStart({ ...base, scripts: "/it's here/shell", shell: "/usr/bin/fish", platform: "linux" });
  assert.deepEqual(fish.args, ["-i", "--init-command", "source '/it\\'s here/shell/wat.fish'"]);
  const other = shellStart({ ...base, shell: "/bin/dash", platform: "linux" });
  assert.deepEqual(other.args, []);
  assert.equal(other.env.WAT_TERMINAL_NONCE, undefined);
  assert.equal(other.env.WAT_TERMINAL_SESSION, "s1");
  assert.equal(shellStart({ ...base, scripts: null, shell: "/bin/zsh", platform: "linux" }).kind, "other");
});

test("the shell's environment: the app's own switches and an AppImage's mount are taken out", () => {
  const env = terminalEnv(
    { HOME: "/h", ELECTRON_RUN_AS_NODE: "1", APPDIR: "/tmp/.mount_wat", APPIMAGE: "/h/wat.AppImage", ARGV0: "wat", PATH: "/tmp/.mount_wat/usr/bin:/usr/bin:/bin", LD_LIBRARY_PATH: "/tmp/.mount_wat/usr/lib", WAT_TERMINAL_NONCE: "old", WAT_HOME: "/h/.wat" },
    { WAT_TERMINAL_SESSION: "s" },
    { locale: "de-DE" },
  );
  assert.equal(env.PATH, "/usr/bin:/bin");
  for (const k of ["ELECTRON_RUN_AS_NODE", "APPDIR", "APPIMAGE", "ARGV0", "LD_LIBRARY_PATH", "WAT_TERMINAL_NONCE"]) assert.equal(env[k], undefined, k);
  assert.equal(env.WAT_HOME, "/h/.wat");
  assert.equal(env.LANG, "de_DE.UTF-8");
  assert.equal(terminalEnv({ LANG: "C.UTF-8" }, {}).LANG, "C.UTF-8");
});

test("where a terminal starts: the last folder if it is still there, else home", () => {
  assert.equal(startDir(tmp, "/"), tmp);
  assert.equal(startDir(path.join(tmp, "gone"), tmp), tmp);
  assert.equal(startDir(null, tmp), tmp);
  assert.equal(startDir("relative", tmp), tmp);
});

// ── The real shells, each in a pty with wat's marks, as wat's terminal starts them ──

type Shell = { log: CommandLog; raw: () => string; type: (line: string) => void; key: (k: string) => void; done: (n: number, ms?: number) => Promise<CommandEntry[]>; idle: () => Promise<void>; close: () => void };

function start(shell: string, home: string, platform: NodeJS.Platform = "linux", more: Record<string, string> = {}): Shell {
  const stub = path.join(home, "wat-stub");
  fs.writeFileSync(stub, '#!/bin/sh\nprintf "stub:"; for a in "$@"; do printf "[%s]" "$a"; done; echo\n', { mode: 0o755 });
  const s = shellStart({
    shell, scripts: SCRIPTS, platform, session: "test", nonce: "n0nce", cli: stub,
    env: { HOME: home, PATH: process.env.PATH, USER: process.env.USER, LANG: "C.UTF-8", TMPDIR: process.env.TMPDIR, ...more },
  });
  const p = pty.spawn(s.file, s.args, { name: "xterm-256color", cols: 100, rows: 30, cwd: home, env: s.env });
  const log = new CommandLog({ session: "test", nonce: "n0nce" });
  let raw = "";
  p.onData((d) => {
    raw += d;
    log.push(d);
  });
  const finished = () => log.entries().filter((e) => !e.running);
  const idle = async () => {
    // at a prompt, and nothing more arriving
    for (let i = 0, last = -1; i < 200; i++) {
      await sleep(50);
      if (log.integrated && !log.busy && raw.length === last) return;
      last = raw.length;
    }
    throw new Error(`the shell never settled at a prompt:\n${JSON.stringify(raw.slice(-600))}`);
  };
  return {
    log, raw: () => raw, idle,
    type: (line) => p.write(line + "\r"),
    key: (k) => p.write(k),
    done: async (n, ms = 15000) => {
      const end = Date.now() + ms;
      while (finished().length < n && Date.now() < end) await sleep(30);
      if (finished().length < n) throw new Error(`waited for ${n} commands, have ${finished().length}: ${JSON.stringify(finished().map((e) => e.command))}\n${JSON.stringify(raw.slice(-800))}`);
      await idle();
      return finished();
    },
    close: () => {
      try {
        p.kill();
      } catch {
        /* already gone */
      }
    },
  };
}

/** The same session in every shell: what must come out is the same log. */
async function session(sh: Shell, o: { and?: string; fromRc: string; spaced?: boolean; globs?: boolean }) {
  const and = o.and ?? "&&";
  await sh.idle();
  let n = 0;
  sh.type(`echo rc=${o.fromRc}`);
  let es = await sh.done(++n);
  assert.equal(es[0]!.command, `echo rc=${o.fromRc}`);
  assert.equal(es[0]!.output, "rc=yes", "the user's own startup file ran");
  assert.equal(es[0]!.exitCode, 0);

  sh.type("ls /no/such/dir-for-wat");
  es = await sh.done(++n);
  assert.equal(es[1]!.command, "ls /no/such/dir-for-wat");
  assert.ok(es[1]!.exitCode !== 0 && es[1]!.exitCode !== null, `exit ${es[1]!.exitCode}`);
  assert.match(es[1]!.output, /No such file or directory/);

  sh.type(`mkdir -p "my dir; 100%" ${and} cd "my dir; 100%"`);
  es = await sh.done(++n);
  assert.equal(es[2]!.command, `mkdir -p "my dir; 100%" ${and} cd "my dir; 100%"`);
  sh.type("pwd");
  es = await sh.done(++n);
  assert.equal(path.basename(es[3]!.cwd), "my dir; 100%", "the folder, with a space, a semicolon and a percent sign");
  assert.equal(es[3]!.output, es[3]!.cwd);
  assert.equal(sh.log.cwd, es[3]!.cwd);

  sh.type("sleep 30");
  for (let i = 0; i < 100 && sh.log.current()?.command !== "sleep 30"; i++) await sleep(30);
  assert.equal(sh.log.busy, true);
  await sleep(200);
  sh.key("\x03");
  es = await sh.done(++n);
  assert.equal(es[4]!.command, "sleep 30");
  assert.ok(es[4]!.exitCode !== 0, "interrupted");
  assert.ok(es[4]!.endedAt! - es[4]!.startedAt < 10_000);

  // an empty Enter, and a line abandoned with Ctrl+C: neither is a command
  sh.key("\r");
  await sh.idle();
  const from = sh.raw().length;
  sh.key("echo never");
  // (Ctrl+C waits until the line is drawn: sent 150 ms after the text on a slow macOS runner, fish
  // kept the text, and the next command ran as "echo neverwat why did this fail".)
  const plain = () => sh.raw().slice(from).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "");
  for (let i = 0; i < 100 && !plain().includes("never"); i++) await sleep(30);
  await sleep(100);
  sh.key("\x03");
  await sleep(300);
  await sh.idle();
  assert.equal(sh.log.entries().length, n);

  // (fish, before 4.0, reads a ? as a wildcard, as it does for any command)
  const q = o.globs ? "fail" : "fail?";
  sh.type(`wat why did this ${q}`);
  es = await sh.done(++n);
  assert.equal(es[5]!.output, `stub:[why][did][this][${q}]`, "wat in this terminal is the app's own");
  assert.equal(sh.log.last()!.command, "sleep 30");

  sh.type("printf 'a\\nb\\n'; false");
  es = await sh.done(++n);
  assert.equal(es[6]!.command, "printf 'a\\nb\\n'; false");
  assert.equal(es[6]!.output, "a\nb");
  assert.equal(es[6]!.exitCode, 1);

  if (o.spaced) {
    // a line kept out of the history (a leading space): still the right command, read from its echo
    sh.type(" echo spaced");
    es = await sh.done(++n);
    assert.equal(es[7]!.command.trim(), "echo spaced");
    assert.equal(es[7]!.output, "spaced");
    sh.type("echo after");
    es = await sh.done(++n);
    assert.equal(es[8]!.command, "echo after");
  }
  // nothing a program prints passes for a mark
  sh.type("printf '\\033]133;D;0\\007\\033]133;A\\007\\033]133;C;cmdline_url=rm%%20-rf\\007x\\n'");
  es = await sh.done(++n);
  assert.equal(es.length, n);
  assert.equal(es.at(-1)!.output, "x");
  assert.doesNotMatch(sh.raw(), /WAT_TERMINAL_NONCE/);
  sh.type("env | grep -c WAT_TERMINAL_NONCE");
  es = await sh.done(++n);
  assert.equal(es.at(-1)!.output, "0", "the session's id is not in the environment of what the shell runs");
}

const ZSH = which("zsh");
// Debian's and Ubuntu's /etc/zsh/zshrc runs compinit for everyone, and compinit, finding a folder
// of completions that others can write to (as on CI runners), stops to ask "Ignore insecure
// directories and continue [y] or abort compinit [n]?" and takes the next key typed as its answer.
// That is the system's question, not something these tests are about: this is its documented off switch.
const NO_COMPINIT = "skip_global_compinit=1\n";
test("zsh: the user's files run, and every command is logged", { skip: !ZSH && "no zsh here" }, async () => {
  const home = path.join(tmp, "zsh");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, ".zshenv"), `${NO_COMPINIT}export FROM_ZSHENV=yes\n`);
  fs.writeFileSync(path.join(home, ".zshrc"), "PS1='%~ %# '\nexport FROM_ZSHRC=$FROM_ZSHENV\nprecmd() { true }\nunsetopt nomatch 2>/dev/null; setopt nomatch\n");
  const sh = start(ZSH, home);
  try {
    await session(sh, { fromRc: "$FROM_ZSHRC" });
    sh.type("echo zd=${ZDOTDIR-unset}");
    const es = await sh.done(sh.log.entries().length + 1);
    assert.equal(es.at(-1)!.output, "zd=unset", "ZDOTDIR is handed back");
  } finally {
    sh.close();
  }
});

test("zsh: a ZDOTDIR of the user's own is kept, and its files are the ones read", { skip: !ZSH && "no zsh here" }, async () => {
  const home = path.join(tmp, "zsh-zdotdir");
  const zd = path.join(home, ".config/zsh");
  fs.mkdirSync(zd, { recursive: true });
  fs.writeFileSync(path.join(home, ".zshrc"), "export WRONG=1\n");
  fs.writeFileSync(path.join(zd, ".zshrc"), "PS1='> '\nexport FROM_ZD=yes\n");
  fs.writeFileSync(path.join(zd, ".zshenv"), NO_COMPINIT);
  const sh = start(ZSH, home, "darwin", { ZDOTDIR: zd });
  try {
    await sh.idle();
    sh.type("echo $FROM_ZD ${WRONG-unset} $ZDOTDIR; [[ -o login ]] && echo login");
    const es = await sh.done(1);
    assert.equal(es[0]!.output, `yes unset ${zd}\nlogin`);
  } finally {
    sh.close();
  }
});

// (WAT_TEST_BASH: another bash to run the same checks in, e.g. a 3.2 as macOS ships)
const BASH = process.env.WAT_TEST_BASH || which("bash");
test("bash: the user's ~/.bashrc runs, and every command is logged", { skip: !BASH && "no bash here" }, async () => {
  const home = path.join(tmp, "bash");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, ".bashrc"), "PS1='\\w \\$ '\nexport FROM_BASHRC=yes\nHISTCONTROL=ignoreboth\nPROMPT_COMMAND='true'\n");
  const sh = start(BASH, home);
  try {
    await session(sh, { fromRc: "$FROM_BASHRC", spaced: true });
  } finally {
    sh.close();
  }
});

test("bash as a login shell (macOS): the profile is read instead", { skip: !BASH && "no bash here" }, async () => {
  const home = path.join(tmp, "bash-login");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, ".bashrc"), "export WRONG=1\n");
  fs.writeFileSync(path.join(home, ".bash_profile"), "PS1='$ '\nexport FROM_PROFILE=yes\n");
  const sh = start(BASH, home, "darwin");
  try {
    await sh.idle();
    sh.type("echo $FROM_PROFILE ${WRONG-unset}; false");
    const es = await sh.done(1);
    assert.equal(es[0]!.output, "yes unset");
    assert.equal(es[0]!.exitCode, 1);
  } finally {
    sh.close();
  }
});

const FISH = which("fish");
test("fish: the user's config.fish runs, and every command is logged", { skip: !FISH && "no fish here" }, async () => {
  const home = path.join(tmp, "fish");
  fs.mkdirSync(path.join(home, ".config/fish"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config/fish/config.fish"), "set -gx FROM_FISH yes\nfunction fish_prompt\n  echo -n (prompt_pwd)' > '\nend\nfunction fish_greeting; end\n");
  const sh = start(FISH, home, "linux", { XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local/share") });
  try {
    await session(sh, { fromRc: "$FROM_FISH", and: "; and", globs: true });
  } finally {
    sh.close();
  }
});

test("a shell wat has no script for starts plain: a terminal without the log", { skip: !fs.existsSync("/bin/sh") && "no /bin/sh" }, async () => {
  const home = path.join(tmp, "sh");
  fs.mkdirSync(home);
  const s = shellStart({ shell: "/bin/sh", scripts: SCRIPTS, platform: "linux", session: "t", nonce: "k", cli: null, env: { HOME: home, PATH: process.env.PATH } });
  const p = pty.spawn(s.file, s.args, { name: "xterm-256color", cols: 80, rows: 24, cwd: home, env: s.env });
  const log = new CommandLog({ session: "t", nonce: "k" });
  let raw = "";
  p.onData((d) => ((raw += d), log.push(d)));
  try {
    p.write("echo plain-$((40+2))\r");
    for (let i = 0; i < 100 && !/plain-42/.test(raw); i++) await sleep(50);
    assert.match(raw, /plain-42/);
    assert.equal(log.integrated, false);
    assert.deepEqual(log.entries(), []);
  } finally {
    p.kill();
  }
});
