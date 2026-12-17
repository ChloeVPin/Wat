import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bashHook } from "../src/hooks/bash.ts";
import { fishHook } from "../src/hooks/fish.ts";
import { zshHook } from "../src/hooks/zsh.ts";
import { CLI, HOOK_DIR, cleanEnv, cleanupTmp, fakeApp, has, tmpDir } from "./helpers.ts";

afterAll(cleanupTmp);

type Shell = "bash" | "zsh";

/**
 * Timing the hooks. The clock is read from outside the shell: fish has none without forking
 * date(1), macOS's date has no %N, and macOS's /bin/bash (3.2) no EPOCHREALTIME. A run of `n`
 * commands, less a run of none (the shell's start-up and the hook's sourcing), per command.
 *
 * The limits come from GitHub's ubuntu runner, where these run beside the typechecks: the worst
 * readings over its runs so far (µs per command) were bash 1363, zsh 605, fish 1649 recorded, and
 * 521 / 493 / 1974 for a failed command with the app listening (fish forks curl for the nudge).
 * Each limit is about three times the worst reading, and at most 5 ms.
 * Under load each reading is the best of several runs: the others also time whatever else the
 * machine was doing (a parallel typecheck once made one run 10x the usual).
 *
 * GitHub's macOS runner is slower at all of it (process start, appending a file, connecting to
 * the app): its worst readings so far were bash 2747, zsh 1583, fish 2278 recorded, and 1118 /
 * 5507 / 8519 for a failed command with the app listening (fish's nudge read 4262, 7317 and
 * 8519 µs in three runs). Its limits are about three times those.
 *
 * On a CI runner (CI is set) fish's nudge gets 10 ms: on Dec 15 the ubuntu runners read 5071, 5179
 * and 6912 µs for it with no hook changed, while fish alone took 1021 to 1914 µs there (521 µs on
 * the machine where the 5 ms was set).
 *
 * zsh's record gets 4 ms there too: on Dec 17 one ubuntu runner read every shell about 2.7 times its
 * usual (zsh's failed command 1318 µs without the app, against 493) and zsh's record 2112 µs, with no
 * hook changed. And on a CI runner a timing test that misses runs again, up to twice: on Dec 16 a
 * macOS runner read zsh's nudge 25095 µs, five times its worst before. A slow hook misses every
 * time; a busy runner seldom three times in a row. Run anywhere else, every limit stays as above
 * and nothing runs again.
 */
const MAC = process.platform === "darwin";
const CI = !!process.env.CI;
const RECORD_LIMIT_US = MAC ? { bash: 8000, zsh: 5000, fish: 7000 } : { bash: 4000, zsh: CI ? 4000 : 2000, fish: 5000 };
/** For the timing tests: on a CI runner one that misses runs again, up to twice. */
const TIMED = { retry: CI ? 2 : 0 };
const nudgeLimit = (shell: "bash" | "zsh" | "fish"): number => (MAC ? 25_000 : CI && shell === "fish" ? 10_000 : 5000);
function shellArgs(shell: "bash" | "zsh" | "fish", prog: string): string[] {
  return shell === "fish" ? ["--no-config", "-c", prog] : ["-c", prog];
}
function loopOf(shell: "bash" | "zsh" | "fish", n: number, body: string): string {
  return shell === "fish" ? `for i in (seq ${n}); ${body}; end` : `i=0; while (( i++ < ${n} )); do ${body}; done`;
}
/** Wall time of one run, in µs. Throws with the shell's stderr if it wrote any. */
function runMicros(shell: "bash" | "zsh" | "fish", prog: string, env: Record<string, string>): number {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(shell, shellArgs(shell, prog), { encoding: "utf8", env });
  const t = Number(process.hrtime.bigint() - t0) / 1000;
  if (r.stderr) throw new Error(r.stderr);
  return t;
}
/** The best of `runs` runs: the hook's own cost (the others also time whatever else the machine was doing). */
function bestMicros(shell: "bash" | "zsh" | "fish", prog: string, env: Record<string, string>, runs = 5): number {
  let best = Infinity;
  for (let k = 0; k < runs; k++) best = Math.min(best, runMicros(shell, prog, env));
  return best;
}
const UTF8 = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";
/** `ls` of a missing path: GNU ls exits 2, the BSD ls of macOS 1. */
const LS_MISSING = spawnSync("ls", ["/no/such/dir-for-wat"]).status;
/** The tests' bash (macOS's /bin/bash is 3.2): before 4.2 the hook's clock counts whole seconds. */
const BASH_V = (spawnSync("bash", ["-c", 'echo "${BASH_VERSINFO[0]} ${BASH_VERSINFO[1]}"'], { encoding: "utf8" }).stdout ?? "0 0").trim().split(" ").map(Number);
const bashAtLeast = (major: number, minor: number): boolean => BASH_V[0]! > major || (BASH_V[0] === major && BASH_V[1]! >= minor);
const interactiveArgs: Record<Shell, string[]> = { bash: ["--norc", "--noprofile", "-i"], zsh: ["-f", "-i"] };

interface Session {
  home: string;
  watHome: string;
  entries: Array<Record<string, unknown>>;
  raw: string;
  stderr: string;
}

/** Runs a real interactive shell, feeding it `lines` as if typed, with the hook from `wat init`. */
function session(shell: Shell, lines: string[], opts: { env?: Record<string, string>; prelude?: string[]; watHome?: string } = {}): Session {
  const home = tmpDir();
  const watHome = opts.watHome ?? join(home, "dot wat"); // a space in the path, on purpose
  const script = [...(opts.prelude ?? []), `eval "$(node '${CLI}' init ${shell})"`, ...lines, ""].join("\n");
  const r = spawnSync(shell, interactiveArgs[shell], {
    input: script,
    encoding: "utf8",
    cwd: home,
    timeout: 15000,
    env: cleanEnv({ HOME: home, WAT_HOME: watHome, HISTFILE: join(home, "hist"), LC_ALL: UTF8, HISTCONTROL: "ignoreboth", PS1: "$ ", ...opts.env }),
  });
  const file = join(watHome, "history.jsonl");
  const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
  const entries = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
  return { home, watHome, entries, raw, stderr: r.stderr };
}

const NASTY = [
  `echo "double \\"quoted\\"" 'single' \`echo tick\``,
  `echo back\\\\slash \\n C:\\\\dir\\\\`,
  `echo $HOME \${PATH:0:3} $(echo sub) "$((1+1))"`,
  `echo ✓ 日本語 émoji 🙂`,
  `printf '%s\\n' "{\\"json\\": [1, 2]}"`,
  `echo "first line\nsecond line"`,
  `echo "a;b|c&d" > /dev/null 2>&1 < /dev/null; false`,
];
const EXPECTED_CMDS = NASTY;

function sharedHookTests(shell: Shell): void {
  it("is the same text the CLI prints", () => {
    const printed = spawnSync(process.execPath, [CLI, "init", shell], { encoding: "utf8" }).stdout;
    expect(printed).toBe(shell === "bash" ? bashHook : zshHook);
    expect(printed).toBe(readFileSync(join(HOOK_DIR, `wat.${shell}`), "utf8"));
  });

  it("passes a syntax check", () => {
    const r = spawnSync(shell, ["-n", join(HOOK_DIR, `wat.${shell}`)], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("JSON-escapes every control character, quotes, backslashes and unicode", () => {
    let nasty = "";
    for (let i = 1; i < 128; i++) nasty += String.fromCharCode(i);
    nasty += ' "q" \\ \\\\ \\n $x `y` ✓ 日本語 🙂 \u00e9 </script> & %s %d \\u0041';
    const r = spawnSync(shell, ["-c", `. "$HOOK"; __wat_json_escape "$NASTY"; printf '"%s"' "$REPLY"`], {
      encoding: "utf8",
      env: cleanEnv({ HOOK: join(HOOK_DIR, `wat.${shell}`), NASTY: nasty, LC_ALL: UTF8 }),
    });
    expect(r.stderr).toBe("");
    // eslint-disable-next-line no-control-regex
    expect(r.stdout).not.toMatch(/[\x00-\x1f\x7f]/);
    expect(JSON.parse(r.stdout)).toBe(nasty);
  });

  it("records one valid JSON line per command, for nasty commands", () => {
    const s = session(shell, NASTY);
    expect(s.entries.map((e) => e.cmd)).toEqual(EXPECTED_CMDS);
    expect(s.raw.split("\n").filter(Boolean)).toHaveLength(NASTY.length);
    for (const e of s.entries) {
      expect(Object.keys(e)).toEqual(["id", "cmd", "cwd", "exit", "started", "duration", "tty", "tmuxPane"]);
      expect(e.id).toMatch(/^h_\d{13}_\d+$/);
      expect(statSync(e.cwd as string).ino).toBe(statSync(s.home).ino);
      expect(Math.abs((e.started as number) - Date.now())).toBeLessThan(60_000);
      expect(e.duration).toBeGreaterThanOrEqual(0);
      expect(e.tty).toBeNull(); // no terminal in this test
      expect(e.tmuxPane).toBeNull();
    }
    expect(s.entries.at(-1)!.exit).toBe(1);
    expect(s.entries[0]!.exit).toBe(0);
  });

  it("records exit codes, durations and the directory the command ran in", () => {
    const seconds = shell === "bash" && !bashAtLeast(4, 2);
    const s = session(shell, ["(exit 42)", seconds ? "sleep 1.1" : "sleep 0.3", "mkdir sub && cd sub", "false", "sh -c 'kill -9 $$'"]);
    expect(s.entries.map((e) => e.exit)).toEqual([42, 0, 0, 1, 137]);
    expect(s.entries[1]!.duration).toBeGreaterThanOrEqual(seconds ? 1000 : 250);
    expect(s.entries[1]!.duration).toBeLessThan(5000);
    expect(s.entries[2]!.cwd).not.toMatch(/sub$/); // where it was typed
    expect(s.entries[3]!.cwd).toMatch(/\/sub$/);
  });

  it("does not record commands that start with a space, or empty lines", () => {
    const s = session(shell, ["echo one", " echo SECRET-TOKEN", "", "   ", "echo one", "echo two"], {
      prelude: shell === "zsh" ? ["setopt HIST_IGNORE_SPACE"] : [],
    });
    expect(s.raw).not.toMatch(/SECRET/);
    expect(s.entries.map((e) => e.cmd)).toEqual(["echo one", "echo one", "echo two"]);
  });

  it("does not record space-prefixed commands even when the shell keeps them in history", () => {
    const s = session(shell, ["echo one", " echo SECRET-TOKEN", "echo two"], { env: { HISTCONTROL: "" } });
    expect(s.raw).not.toMatch(/SECRET/);
    expect(s.entries.map((e) => e.cmd)).toEqual(["echo one", "echo two"]);
  });

  it("creates a missing WAT_HOME with mode 0700", () => {
    const s = session(shell, ["true"]);
    expect(statSync(s.watHome).mode & 0o777).toBe(0o700);
    expect(s.entries).toHaveLength(1);
  });

  it("stays silent when WAT_HOME cannot be created", () => {
    const s = session(shell, ["echo fine >&2"], { watHome: "/dev/null/nope" });
    expect(s.stderr).toMatch(/fine/);
    expect(s.stderr).not.toMatch(/nope|Not a directory|history\.jsonl|__wat/i);
  });

  it("installing twice records each command once", () => {
    const s = session(shell, [`eval "$(node '${CLI}' init ${shell})"`, "echo once"]);
    expect(s.entries.filter((e) => e.cmd === "echo once")).toHaveLength(1);
  });

  it("exports WAT_PENDING_CMD only for lines that mention wat", () => {
    const s = session(shell, [
      `echo hi | sh -c 'cat >/dev/null; echo "[$WAT_PENDING_CMD]" > p1' # | wat`,
      `sh -c 'echo "[\${WAT_PENDING_CMD-unset}]" > p2'`,
      `sh -c 'echo "[$WAT_SHELL_HOOK]" > p3'`,
    ]);
    expect(readFileSync(join(s.home, "p1"), "utf8")).toBe(`[${s.entries[0]!.cmd as string}]\n`);
    expect(readFileSync(join(s.home, "p2"), "utf8")).toBe("[unset]\n");
    expect(readFileSync(join(s.home, "p3"), "utf8")).toBe(`[${shell}]\n`);
  });

  it("trims history.jsonl to the last 200 lines once it is over 400", () => {
    const home = tmpDir();
    const old = Array.from({ length: 450 }, (_, i) => JSON.stringify({ id: `h_old_${i}`, cmd: `old ${i}` }));
    writeFileSync(join(home, "history.jsonl"), old.join("\n") + "\n");
    const s = session(shell, ["echo newest"], { watHome: home });
    expect(s.entries).toHaveLength(200);
    expect(s.entries.at(-1)!.cmd).toBe("echo newest");
    expect(s.entries[0]!.cmd).toBe("old 251");

    const small = tmpDir();
    writeFileSync(join(small, "history.jsonl"), old.slice(0, 399).join("\n") + "\n");
    expect(session(shell, ["echo newest"], { watHome: small }).entries).toHaveLength(400); // under the limit: untouched
  });

  it(`adds under ${RECORD_LIMIT_US[shell] / 1000} ms per prompt`, TIMED, () => {
    // Full record cycles (preexec bookkeeping + JSON line + append) inside one shell.
    const begin = shell === "bash" ? '__wat_begin "$c"' : '__wat_preexec "$c"';
    const end = shell === "bash" ? "__wat_write 1" : "one; __wat_precmd"; // no subshell: `(exit 1)` would time a fork
    const setup = `. "$HOOK"; ${shell === "zsh" ? "one() { return 1 };" : ""} __wat_writes=0
c='npm run dev -- --port "3000" && echo \\done'`;
    const home = tmpDir();
    const env = cleanEnv({ HOOK: join(HOOK_DIR, `wat.${shell}`), WAT_HOME: home });
    const n = 200;
    const micros = Math.round((bestMicros(shell, `${setup}\n${loopOf(shell, n, `${begin}; ${end}`)}`, env) - bestMicros(shell, setup, env)) / n);
    // eslint-disable-next-line no-console
    console.log(`[cost] ${shell}: one command recorded in ${micros} µs`);
    expect(readFileSync(join(home, "history.jsonl"), "utf8").trim().split("\n").length).toBeGreaterThanOrEqual(200);
    expect(micros).toBeGreaterThan(0);
    expect(micros).toBeLessThan(RECORD_LIMIT_US[shell]);
  });
}

describe("bash hook (executed in a real interactive bash)", () => {
  sharedHookTests("bash");

  it("keeps an existing PROMPT_COMMAND working and lets it see the real $?", () => {
    const s = session("bash", ["(exit 4)", "true", 'echo "${PROMPT_COMMAND}" > pc'], {
      prelude: [`PROMPT_COMMAND='__rc=$?; echo "rc=$__rc" >> seen;'`],
    });
    const seen = readFileSync(join(s.home, "seen"), "utf8").trim().split("\n");
    expect(seen.slice(-3, -1)).toEqual(["rc=4", "rc=0"]);
    const pc = readFileSync(join(s.home, "pc"), "utf8");
    expect(pc.match(/__wat_precmd/g)).toHaveLength(1);
    expect(pc).toContain(`__rc=$?; echo "rc=$__rc" >> seen;`);
    expect(s.entries.map((e) => e.exit).slice(0, 2)).toEqual([4, 0]);
  });

  it("chains an existing DEBUG trap instead of replacing it", () => {
    const s = session("bash", ["echo traced", "trap -p DEBUG > trap"], { prelude: [`trap 'echo dbg >> dbg' DEBUG`] });
    expect(readFileSync(join(s.home, "dbg"), "utf8")).toMatch(/dbg/);
    expect(readFileSync(join(s.home, "trap"), "utf8")).toMatch(/__wat_preexec[\s\S]*echo dbg >> dbg/);
    expect(s.entries.map((e) => e.cmd)).toContain("echo traced");
  });

  it("preserves $_ and $? for the user", () => {
    const s = session("bash", ["echo a b lastarg", 'echo "$_" > underscore', "(exit 9)", 'echo "$?" > status']);
    expect(readFileSync(join(s.home, "underscore"), "utf8")).toBe("lastarg\n");
    expect(readFileSync(join(s.home, "status"), "utf8")).toBe("9\n");
  });

  it("records an ignored duplicate (ignoredups) again", () => {
    const s = session("bash", ["false", "false", "false"]);
    expect(s.entries.map((e) => e.cmd)).toEqual(["false", "false", "false"]);
  });

  it("records a bare ( subshell ), which never reaches the DEBUG trap", () => {
    const s = session("bash", ["(exit 42)", "", "(cd / && false)"]);
    expect(s.entries.map((e) => [e.cmd, e.exit])).toEqual([["(exit 42)", 42], ["(cd / && false)", 1]]);
  });

  it("a space-prefixed command is not mistaken for a repeat of the previous one", () => {
    const s = session("bash", ["echo one", " echo SECRET-TOKEN", " curl -H secret", "echo two"]);
    expect(s.entries.map((e) => e.cmd)).toEqual(["echo one", "echo two"]);
  });

  it("works under set -u, with an array PROMPT_COMMAND, and with the seconds clock of old bash", () => {
    const s = session("bash", ["__wat_clock=date", "sleep 1.1; false", 'declare -p PROMPT_COMMAND > pc'], {
      prelude: ["set -u", "PROMPT_COMMAND=('true')"],
    });
    expect(s.stderr).not.toMatch(/unbound/);
    const e = s.entries.find((x) => x.cmd === "sleep 1.1; false")!;
    expect(e.exit).toBe(1);
    expect(e.duration).toBeGreaterThanOrEqual(1000);
    expect(e.duration).toBeLessThan(4000);
    expect(Math.abs((e.started as number) - Date.now())).toBeLessThan(60_000);
    const pc = readFileSync(join(s.home, "pc"), "utf8");
    // From 5.1 bash runs every element; before, only [0], so the hook goes around what is there.
    if (bashAtLeast(5, 1)) expect(pc).toMatch(/\[0\]="__wat_precmd" \[1\]="true" \[2\]="__wat_arm"/);
    else expect(pc).toMatch(/\[0\]=[^[]*__wat_precmd[^[]*true[^[]*__wat_arm[^[]*$/);
  });

  it("does nothing in a non-interactive shell", () => {
    const home = tmpDir();
    const r = spawnSync("bash", ["-c", `eval "$(node '${CLI}' init bash)"; echo ok; trap -p DEBUG; echo "[\${PROMPT_COMMAND-}]"`], {
      encoding: "utf8",
      env: cleanEnv({ WAT_HOME: join(home, "w") }),
    });
    expect(r.stdout).toBe("ok\n[]\n");
    expect(existsSync(join(home, "w"))).toBe(false);
  });
});

describe.skipIf(!has("zsh"))("zsh hook (executed in a real interactive zsh)", () => {
  sharedHookTests("zsh");

  it("works with hostile options set (ksh arrays, no clobber, sh word split, warn create global)", () => {
    const s = session("zsh", ['echo "it\'s $HOME"', "false"], {
      prelude: ["setopt KSH_ARRAYS NO_CLOBBER SH_WORD_SPLIT WARN_CREATE_GLOBAL NO_UNSET"],
    });
    expect(s.entries.map((e) => [e.cmd, e.exit])).toEqual([['echo "it\'s $HOME"', 0], ["false", 1]]);
    expect(s.stderr).not.toMatch(/__wat|parameter|created globally/);
  });

  it("keeps other precmd hooks and shows them the real $?", () => {
    const s = session("zsh", ["(exit 6)", "true"], { prelude: ["precmd() { echo rc=$? >> seen }"] });
    expect(readFileSync(join(s.home, "seen"), "utf8").trim().split("\n").slice(-2)).toEqual(["rc=6", "rc=0"]);
    expect(s.entries.map((e) => e.exit)).toEqual([6, 0]);
  });

  it("aliases wat to noglob wat so `wat why?` is not globbed", () => {
    const s = session("zsh", ["alias wat > a", "whence -w __wat_precmd > w"]);
    expect(readFileSync(join(s.home, "a"), "utf8")).toMatch(/wat='?noglob wat'?/);
    expect(readFileSync(join(s.home, "w"), "utf8")).toMatch(/function/);
  });
});

describe.skipIf(!has("tmux"))("end to end in tmux: hook → wat → app", () => {
  it.each((["bash", "zsh"] as const).filter((s) => has(s)))("%s", async (shell) => {
    const app = await fakeApp();
    const home = tmpDir();
    const watHome = join(home, ".wat");
    const sock = `wat-e2e-${shell}-${process.pid}`;
    const tmux = (...args: string[]) => spawnSync("tmux", ["-L", sock, ...args], { encoding: "utf8" });
    const type = (line: string): void => {
      tmux("send-keys", "-t", "e2e", "-l", line);
      tmux("send-keys", "-t", "e2e", "Enter");
    };
    const until = async (what: string, ok: () => boolean): Promise<void> => {
      for (let i = 0; i < 100; i++) {
        if (ok()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`timed out waiting for ${what}\n--- pane ---\n${tmux("capture-pane", "-p", "-t", "e2e").stdout}`);
    };
    try {
      const env = cleanEnv({ HOME: home, WAT_HOME: watHome, HISTFILE: join(home, "hist"), LC_ALL: UTF8, PS1: "demo$ " });
      const envArgs = Object.entries({ HOME: env.HOME!, WAT_HOME: watHome, HISTFILE: env.HISTFILE!, LC_ALL: UTF8, PS1: "demo$ " })
        .map(([k, v]) => `${k}='${v}'`).join(" ");
      const start = tmux("new-session", "-d", "-s", "e2e", "-x", "140", "-y", "40", "-c", home,
        `env -u PROMPT_COMMAND -u WAT_APP_CMD ${envArgs} ${shell} ${interactiveArgs[shell].join(" ")}`);
      expect(start.stderr).toBe("");
      type(`wat() { node '${CLI}' "$@"; }`);
      type(`eval "$(wat init ${shell})"`);
      type("ls /no/such/dir-for-wat");
      await until("the hook to record ls", () => existsSync(join(watHome, "history.jsonl")) && /dir-for-wat/.test(readFileSync(join(watHome, "history.jsonl"), "utf8")));
      app.writeRuntime(watHome);
      type("wat why did that fail");
      await until("POST /ask", () => app.seen.some((s) => s.url === "/ask"));

      const body = app.seen.find((s) => s.url === "/ask")!.body as { question: string; context: Record<string, unknown> };
      expect(body.question).toBe("why did that fail");
      const ctx = body.context;
      expect(ctx).toMatchObject({ cmd: "ls /no/such/dir-for-wat", exit: LS_MISSING, outputSource: "tmux" });
      expect(ctx.historyId).toMatch(/^h_\d+_\d+$/);
      expect(ctx.tmuxPane).toMatch(/^%\d+$/);
      expect(ctx.tty).toMatch(/^\/dev\//);
      const output = ctx.output as string;
      expect(output).toMatch(/^demo\$ ls \/no\/such\/dir-for-wat\n/);
      expect(output).toMatch(/No such file or directory$/);
      expect(output).not.toMatch(/wat why/);

      await until("the confirmation line", () => /wat → panel/.test(tmux("capture-pane", "-p", "-t", "e2e").stdout));
      // The hook recorded the same tty/pane the CLI reported.
      const first = JSON.parse(readFileSync(join(watHome, "history.jsonl"), "utf8").split("\n").find((l) => l.includes("dir-for-wat"))!) as Record<string, unknown>;
      expect(first).toMatchObject({ id: ctx.historyId, tty: ctx.tty, tmuxPane: ctx.tmuxPane });
    } finally {
      tmux("kill-server");
      await app.close();
    }
  });
});

// ── Real interactive shells in tmux: fish (which needs a terminal), and the failure nudge in all three ──

type AnyShell = Shell | "fish";
const shells = (["bash", "zsh", "fish"] as const).filter((s) => has(s));
let socketSeq = 0;

interface TmuxSession extends Session {
  pane: string;
  /** Everything the terminal showed, for checking that the hook stayed silent. */
  screen: string;
}

/** Starts `shell` in a fresh tmux server, loads the hook with `wat init`, types `lines`, waits for them all. */
async function tmuxSession(
  shell: AnyShell,
  lines: string[],
  opts: { env?: Record<string, string>; watHome?: string; prelude?: string[]; settle?: () => boolean } = {},
): Promise<TmuxSession> {
  const home = tmpDir();
  const watHome = opts.watHome ?? join(home, "dot wat");
  const sock = `wat-hk-${shell}-${process.pid}-${socketSeq++}`;
  const env = cleanEnv({
    HOME: home, WAT_HOME: watHome, HISTFILE: join(home, "hist"), LC_ALL: UTF8, PS1: "$ ",
    XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"), XDG_CACHE_HOME: join(home, ".cache"),
    ...opts.env,
  });
  const tmux = (...args: string[]) => spawnSync("tmux", ["-L", sock, "-f", "/dev/null", ...args], { encoding: "utf8", env });
  const start = { bash: "bash --norc --noprofile -i", zsh: "zsh -f -i", fish: "fish --no-config" }[shell];
  const init = shell === "fish" ? `node '${CLI}' init fish | source` : `eval "$(node '${CLI}' init ${shell})"`;
  try {
    expect(tmux("new-session", "-d", "-s", "t", "-x", "200", "-y", "50", "-c", home, start).status).toBe(0);
    const pane = tmux("display-message", "-p", "-t", "t", "#{pane_id}").stdout.trim();
    const done = join(home, ".typed");
    for (const line of [...(opts.prelude ?? []), init, ...lines, ` touch '${done}'`]) {
      tmux("send-keys", "-t", "t", "-l", "--", line);
      tmux("send-keys", "-t", "t", "Enter");
    }
    for (let i = 0; i < 150 && !(existsSync(done) && (opts.settle?.() ?? true)); i++) await new Promise((r) => setTimeout(r, 100));
    const screen = tmux("capture-pane", "-p", "-J", "-S", "-200", "-t", "t").stdout;
    if (!existsSync(done)) throw new Error(`${shell} never finished typing\n--- pane ---\n${screen}`);
    const file = join(watHome, "history.jsonl");
    const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
    const entries = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    return { home, watHome, entries, raw, stderr: "", pane, screen };
  } finally {
    tmux("kill-server");
  }
}

const FISH_NASTY = [
  `echo "double \\"quoted\\"" 'single'`,
  `echo back\\\\slash C:\\\\dir`,
  `echo $HOME (echo sub) "$PATH[1]"`,
  `echo ✓ 日本語 émoji 🙂`,
  `printf '%s\\n' '{"json": [1, 2]}'`,
  `echo "a;b|c&d" > /dev/null 2>&1 < /dev/null; false`,
];

describe.skipIf(!has("fish") || !has("tmux"))("fish hook (executed in a real interactive fish, in tmux)", () => {
  it("is the same text the CLI prints", () => {
    const printed = spawnSync(process.execPath, [CLI, "init", "fish"], { encoding: "utf8" }).stdout;
    expect(printed).toBe(fishHook);
    expect(printed).toBe(readFileSync(join(HOOK_DIR, "wat.fish"), "utf8"));
  });

  it("passes a syntax check", () => {
    const r = spawnSync("fish", ["-n", join(HOOK_DIR, "wat.fish")], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("JSON-escapes every control character, quotes, backslashes and unicode", () => {
    let nasty = "";
    for (let i = 1; i < 128; i++) nasty += String.fromCharCode(i);
    nasty += ' "q" \\ \\\\ \\n $x `y` ✓ 日本語 🙂 \u00e9 </script> & %s %d \\u0041';
    const r = spawnSync("fish", ["--no-config", "-c", `source "$HOOK"; __wat_json_escape "$NASTY"; printf '"%s"' "$__wat_reply"`], {
      encoding: "utf8",
      env: cleanEnv({ HOOK: join(HOOK_DIR, "wat.fish"), NASTY: nasty, LC_ALL: UTF8 }),
    });
    expect(r.stderr).toBe("");
    // eslint-disable-next-line no-control-regex
    expect(r.stdout).not.toMatch(/[\x00-\x1f\x7f]/);
    expect(JSON.parse(r.stdout)).toBe(nasty);
  });

  it("records one valid JSON line per command, with exit codes, durations, tty, pane and the directory it ran in", async () => {
    const s = await tmuxSession("fish", [...FISH_NASTY, "sh -c 'exit 42'", "sleep 0.3", "mkdir sub; and cd sub", "false", "sh -c 'kill -9 $$'"]);
    expect(s.entries.map((e) => e.cmd)).toEqual([...FISH_NASTY, "sh -c 'exit 42'", "sleep 0.3", "mkdir sub; and cd sub", "false", "sh -c 'kill -9 $$'"]);
    for (const e of s.entries) {
      expect(Object.keys(e)).toEqual(["id", "cmd", "cwd", "exit", "started", "duration", "tty", "tmuxPane"]);
      expect(e.id).toMatch(/^h_\d{13}_\d+$/);
      expect(Math.abs((e.started as number) - Date.now())).toBeLessThan(60_000);
      expect(e.tty).toMatch(/^\/dev\//);
      expect(e.tmuxPane).toBe(s.pane);
    }
    const tail = s.entries.slice(FISH_NASTY.length);
    expect(tail.map((e) => e.exit)).toEqual([42, 0, 0, 1, 137]);
    expect(tail[1]!.duration).toBeGreaterThanOrEqual(250);
    expect(tail[1]!.duration).toBeLessThan(5000);
    expect(tail[2]!.cwd).not.toMatch(/sub$/);
    expect(tail[3]!.cwd).toMatch(/\/sub$/);
    expect(s.entries[FISH_NASTY.length - 1]!.exit).toBe(1);
    expect(s.entries[0]!.exit).toBe(0);
  });

  it("does not record commands that start with a space, or empty lines; stays silent; installs once", async () => {
    const s = await tmuxSession("fish", ["echo one", " echo SECRET-TOKEN", "", "   ", `node '${CLI}' init fish | source`, "echo one", "echo two"]);
    expect(s.raw).not.toMatch(/SECRET/);
    // The second `init fish | source` is not recorded (like the eval line in zsh and bash), and nothing twice.
    expect(s.entries.map((e) => e.cmd)).toEqual(["echo one", "echo one", "echo two"]);
    expect(statSync(s.watHome).mode & 0o777).toBe(0o700);
    expect(s.screen).not.toMatch(/__wat|fish: |Unknown command/);
  });

  it("stays silent when WAT_HOME cannot be created", async () => {
    const s = await tmuxSession("fish", ["echo fine"], { watHome: "/dev/null/nope" });
    expect(s.screen).toMatch(/fine/);
    expect(s.screen).not.toMatch(/nope|Not a directory|history\.jsonl|__wat/i);
  });

  it("exports WAT_PENDING_CMD only for lines that mention wat, and WAT_SHELL_HOOK", async () => {
    const s = await tmuxSession("fish", [
      `echo hi | sh -c 'cat >/dev/null; echo "[$WAT_PENDING_CMD]" > p1' # | wat`,
      `sh -c 'echo "[\${WAT_PENDING_CMD-unset}]" > p2'`,
      `sh -c 'echo "[$WAT_SHELL_HOOK]" > p3'`,
    ]);
    expect(readFileSync(join(s.home, "p1"), "utf8")).toBe(`[${s.entries[0]!.cmd as string}]\n`);
    expect(readFileSync(join(s.home, "p2"), "utf8")).toBe("[unset]\n");
    expect(readFileSync(join(s.home, "p3"), "utf8")).toBe("[fish]\n");
  });

  it("trims history.jsonl to the last 200 lines once it is over 400", async () => {
    const home = tmpDir();
    const old = Array.from({ length: 450 }, (_, i) => JSON.stringify({ id: `h_old_${i}`, cmd: `old ${i}` }));
    writeFileSync(join(home, "history.jsonl"), old.join("\n") + "\n");
    const s = await tmuxSession("fish", ["echo newest"], { watHome: home });
    expect(s.entries).toHaveLength(200);
    expect(s.entries.at(-1)!.cmd).toBe("echo newest");
  });

  it("does nothing in a non-interactive shell", () => {
    const home = tmpDir();
    const r = spawnSync("fish", ["--no-config", "-c", `node '${CLI}' init fish | source; echo ok; set -q WAT_SHELL_HOOK; and echo hooked; functions -q __wat_postexec; and echo handler`], {
      encoding: "utf8",
      env: cleanEnv({ WAT_HOME: join(home, "w") }),
    });
    expect(r.stdout).toBe("ok\n");
    expect(existsSync(join(home, "w"))).toBe(false);
  });

  it(`adds under ${RECORD_LIMIT_US.fish / 1000} ms per prompt`, TIMED, () => {
    const home = tmpDir();
    const setup = `source "$HOOK"; set -g __wat_writes; set -g __wat_tty /dev/pts/0; set -g __wat_clock 1
set -g CMD_DURATION 12
set -l c 'npm run dev -- --port "3000"; and echo \\\\done'`;
    const env = cleanEnv({ HOOK: join(HOOK_DIR, "wat.fish"), WAT_HOME: home });
    const n = 200;
    const micros = Math.round((bestMicros("fish", `${setup}\n${loopOf("fish", n, "__wat_begin $c; __wat_end 1 $c")}`, env) - bestMicros("fish", setup, env)) / n);
    // eslint-disable-next-line no-console
    console.log(`[cost] fish: one command recorded in ${micros} µs`);
    expect(readFileSync(join(home, "history.jsonl"), "utf8").trim().split("\n").length).toBeGreaterThanOrEqual(200);
    expect(micros).toBeGreaterThan(0);
    expect(micros).toBeLessThan(RECORD_LIMIT_US.fish);
  });
});

describe.skipIf(!has("tmux"))("failure nudge (real shells in tmux → fake app)", () => {
  const optOut: Record<AnyShell, string> = { bash: "export WAT_NUDGE=0", zsh: "export WAT_NUDGE=0", fish: "set -gx WAT_NUDGE 0" };

  it.each(shells)("%s: a failed command nudges the app once; answers, Ctrl-C and opt-out do not", async (shell) => {
    const app = await fakeApp();
    const watHome = join(tmpDir(), "w");
    try {
      mkdirSync(watHome, { recursive: true, mode: 0o700 });
      app.writeRuntime(watHome);
      const nudges = () => app.seen.filter((x) => x.url === "/nudge");
      const s = await tmuxSession(shell, [
        "ls /no/such/dir-for-nudge",
        "grep zzz-not-there /etc/hosts",
        "true",
        "sh -c 'exit 130'",
        "sh -c 'exit 3'",
        optOut[shell],
        "sh -c 'exit 4'",
      ], { watHome, settle: () => nudges().length >= 2 });
      await new Promise((r) => setTimeout(r, 300)); // anything late would show up here
      const failed = s.entries.filter((e) => e.exit !== 0);
      expect(failed.map((e) => e.exit)).toEqual([LS_MISSING, 1, 130, 3, 4]);
      expect(nudges().map((n) => n.body)).toEqual([
        { id: failed[0]!.id, exit: LS_MISSING },
        { id: failed[3]!.id, exit: 3 },
      ]);
      for (const n of nudges()) {
        expect(n.method).toBe("POST");
        expect(n.auth).toBe(`Bearer ${app.token}`);
      }
      expect(app.seen.filter((x) => x.url !== "/nudge")).toEqual([]);
      expect(s.screen).not.toMatch(/__wat|refused|ztcp|dev\/tcp|curl:|Job \d/);
    } finally {
      await app.close();
    }
  });

  it.each(shells)("%s: decides like this (direct calls)", async (shell) => {
    const app = await fakeApp();
    const home = tmpDir();
    app.writeRuntime(home);
    const calls = [
      ["2", "npm test"], // yes
      ["1", "grep x y"], // an answer
      ["2", "grep x y"], // grep's real error
      ["7", "npm test 2>&1 | wat"], // that is wat itself
      ["7", "npm test |& wat why"],
      ["2", "wat why"],
      ["148", "vim notes"], // Ctrl-Z
      ["141", "yes | head"], // SIGPIPE
      ["1", "[ -f x ]"],
      ["1", "make"],
    ];
    const prog = calls.map(([code, line], i) => `__wat_nudge "$WAT_HOME" ${code} h_1_${i} '${line}'`).join("; ");
    const pre = shell === "fish" ? "source $HOOK; set -g __wat_curl 1; " : '. "$HOOK"; ';
    const r = spawnSync(shell, shell === "fish" ? ["--no-config", "-c", pre + prog] : ["-c", pre + prog], { encoding: "utf8", env: cleanEnv({ HOOK: join(HOOK_DIR, `wat.${shell}`), WAT_HOME: home }) });
    expect(r.stderr).toBe("");
    for (let i = 0; i < 30 && app.seen.length < 3; i++) await new Promise((res) => setTimeout(res, 100));
    await new Promise((res) => setTimeout(res, 200));
    await app.close();
    expect(app.seen.map((x) => (x.body as { id: string }).id).sort()).toEqual(["h_1_0", "h_1_2", "h_1_9"]);
  });

  it.each(shells)("%s: stays silent and quick with no app, or a stale runtime.json", async (shell) => {
    const watHome = join(tmpDir(), "w");
    mkdirSync(watHome, { recursive: true, mode: 0o700 });
    // A port nothing listens on: grab one, then close it.
    const net = await import("node:net");
    const port = await new Promise<number>((r) => {
      const srv = net.createServer().listen(0, "127.0.0.1", () => {
        const p = (srv.address() as { port: number }).port;
        srv.close(() => r(p));
      });
    });
    const s1 = await tmuxSession(shell, ["ls /no/such/one"], { watHome });
    writeFileSync(join(watHome, "runtime.json"), JSON.stringify({ port, token: "tok", pid: 1 }), { mode: 0o600 });
    const s2 = await tmuxSession(shell, ["ls /no/such/two"], { watHome });
    for (const s of [s1, s2]) expect(s.screen).not.toMatch(/__wat|refused|ztcp|dev\/tcp|curl:|Job \d/);
    expect(s2.entries.map((e) => e.exit)).toEqual([LS_MISSING, LS_MISSING]);
  });
});

describe("failure nudge cost", () => {
  /** Microseconds per failed-command record (history line + nudge), with or without the app listening; how many nudges it got. */
  async function measure(shell: AnyShell, runtime: boolean): Promise<{ micros: number; nudges: number }> {
    const app = await fakeApp();
    const home = tmpDir();
    if (runtime) app.writeRuntime(home);
    const env = cleanEnv({ HOOK: join(HOOK_DIR, `wat.${shell}`), WAT_HOME: home });
    const n = 100;
    const setup =
      shell === "fish"
        ? `source "$HOOK"; set -g __wat_writes; set -g __wat_tty /dev/pts/0; set -g __wat_clock 1; set -g __wat_curl 1; set -g CMD_DURATION 5`
        : shell === "bash"
          ? `. "$HOOK"; __wat_writes=0; c='ls /nope'`
          : `. "$HOOK"; __wat_writes=0; c='ls /nope'; two() { return 2 }`;
    const body = shell === "fish" ? "__wat_begin 'ls /nope'; __wat_end 2 'ls /nope'" : shell === "bash" ? '__wat_begin "$c"; __wat_write 2' : '__wat_preexec "$c"; two; __wat_precmd';
    // The start-up alone first (nothing fails, so nothing is sent); then the run, not blocking this
    // process, which is also the app the nudges go to.
    const base = bestMicros(shell, setup, env, 3);
    const t0 = process.hrtime.bigint();
    let t1 = t0;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(shell, shellArgs(shell, `${setup}\n${loopOf(shell, n, body)}`), { env, stdio: ["ignore", "ignore", "pipe"] });
      let e = "";
      child.stderr.on("data", (c: Buffer) => (e += c));
      child.on("error", reject);
      // The shell's own time ends when it exits; a nudge sent in the background may hold stderr open a little longer.
      child.on("exit", () => (t1 = process.hrtime.bigint()));
      child.on("close", () => (e ? reject(new Error(e)) : resolve()));
    });
    const micros = Math.round((Number(t1 - t0) / 1000 - base) / n);
    if (runtime) for (let i = 0; i < 50 && app.seen.length < n; i++) await new Promise((r) => setTimeout(r, 100));
    await app.close();
    return { micros, nudges: app.seen.filter((x) => x.url === "/nudge").length };
  }

  for (const shell of shells) it(`${shell}: under ${nudgeLimit(shell) / 1000} ms per failed command, every nudge delivered`, TIMED, async () => {
    // Twice each, the better of the two: one run can be slowed by whatever else the machine is doing.
    const lives = [await measure(shell, true), await measure(shell, true)];
    const nones = [await measure(shell, false), await measure(shell, false)];
    const live = Math.min(...lives.map((m) => m.micros));
    const none = Math.min(...nones.map((m) => m.micros));
    // eslint-disable-next-line no-console
    console.log(`[cost] ${shell}: failed command with app ${live} µs, without app ${none} µs`);
    expect(lives.map((m) => m.nudges)).toEqual([100, 100]);
    expect(nones.map((m) => m.nudges)).toEqual([0, 0]);
    expect(live).toBeGreaterThan(0);
    expect(live).toBeLessThan(nudgeLimit(shell));
    expect(none).toBeLessThan(nudgeLimit(shell));
  });
});

describe.skipIf(!has("tmux") || !has("fish"))("end to end in tmux: fish hook → wat → app", () => {
  it("fish", async () => {
    const app = await fakeApp();
    const home = tmpDir();
    const watHome = join(home, ".wat");
    const sock = `wat-e2e-fish-${process.pid}`;
    const env = cleanEnv({ HOME: home, WAT_HOME: watHome, LC_ALL: UTF8, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share") });
    const tmux = (...args: string[]) => spawnSync("tmux", ["-L", sock, "-f", "/dev/null", ...args], { encoding: "utf8", env });
    const type = (line: string): void => {
      tmux("send-keys", "-t", "e2e", "-l", "--", line);
      tmux("send-keys", "-t", "e2e", "Enter");
    };
    const until = async (what: string, ok: () => boolean): Promise<void> => {
      for (let i = 0; i < 100; i++) {
        if (ok()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`timed out waiting for ${what}\n--- pane ---\n${tmux("capture-pane", "-p", "-t", "e2e").stdout}`);
    };
    try {
      expect(tmux("new-session", "-d", "-s", "e2e", "-x", "140", "-y", "40", "-c", home, "fish --no-config").status).toBe(0);
      type(`function wat; node '${CLI}' $argv; end`);
      type("wat init fish | source");
      type("function fish_prompt; echo -n 'demo> '; end");
      type("ls /no/such/dir-for-wat");
      await until("the hook to record ls", () => existsSync(join(watHome, "history.jsonl")) && /dir-for-wat/.test(readFileSync(join(watHome, "history.jsonl"), "utf8")));
      app.writeRuntime(watHome);
      type("wat why did that fail");
      await until("POST /ask", () => app.seen.some((s) => s.url === "/ask"));
      const ctx = (app.seen.find((s) => s.url === "/ask")!.body as { question: string; context: Record<string, unknown> }).context;
      expect(ctx).toMatchObject({ cmd: "ls /no/such/dir-for-wat", exit: LS_MISSING, outputSource: "tmux" });
      expect(ctx.output).toMatch(/^demo> ls \/no\/such\/dir-for-wat\n/);
      expect(ctx.output).toMatch(/No such file or directory$/);
      expect(ctx.output).not.toMatch(/wat why/);
    } finally {
      tmux("kill-server");
      await app.close();
    }
  });
});
