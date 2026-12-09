import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bashHook } from "../src/hooks/bash.ts";
import { zshHook } from "../src/hooks/zsh.ts";
import { CLI, HOOK_DIR, cleanEnv, cleanupTmp, fakeApp, has, tmpDir } from "./helpers.ts";

afterAll(cleanupTmp);

type Shell = "bash" | "zsh";
const UTF8 = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";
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
    const s = session(shell, ["(exit 42)", "sleep 0.3", "mkdir sub && cd sub", "false", "sh -c 'kill -9 $$'"]);
    expect(s.entries.map((e) => e.exit)).toEqual([42, 0, 0, 1, 137]);
    expect(s.entries[1]!.duration).toBeGreaterThanOrEqual(250);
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

  it("adds well under 5 ms per prompt", () => {
    // 300 full record cycles (preexec bookkeeping + JSON line + append) inside one shell.
    const begin = shell === "bash" ? '__wat_begin "$c"' : '__wat_preexec "$c"';
    const end = shell === "bash" ? "__wat_write 1" : "(exit 1); __wat_precmd";
    const now = shell === "bash" ? '${EPOCHREALTIME/[.,]/}' : '${${EPOCHREALTIME/[.,]/}[1,16]}';
    const prog = `. "$HOOK"; ${shell === "zsh" ? "zmodload zsh/datetime;" : ""} __wat_writes=0
c='npm run dev -- --port "3000" && echo \\done'
t0=${now}
i=0; while (( i++ < 300 )); do ${begin}; ${end}; done
t1=${now}
echo $(( (t1 - t0) / 300 ))`;
    const home = tmpDir();
    const r = spawnSync(shell, ["-c", prog], { encoding: "utf8", env: cleanEnv({ HOOK: join(HOOK_DIR, `wat.${shell}`), WAT_HOME: home }) });
    expect(r.stderr).toBe("");
    const micros = Number(r.stdout.trim());
    expect(readFileSync(join(home, "history.jsonl"), "utf8").trim().split("\n").length).toBeGreaterThanOrEqual(200);
    expect(micros).toBeGreaterThan(0);
    expect(micros).toBeLessThan(2000);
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

  it("works under set -u, with an array PROMPT_COMMAND, and with the date(1) clock of old bash", () => {
    const s = session("bash", ["__wat_clock=date", "sleep 1.1; false", 'declare -p PROMPT_COMMAND > pc'], {
      prelude: ["set -u", "PROMPT_COMMAND=('true')"],
    });
    expect(s.stderr).not.toMatch(/unbound/);
    const e = s.entries.find((x) => x.cmd === "sleep 1.1; false")!;
    expect(e.exit).toBe(1);
    expect(e.duration).toBeGreaterThanOrEqual(1000);
    expect(e.duration).toBeLessThan(4000);
    expect(Math.abs((e.started as number) - Date.now())).toBeLessThan(60_000);
    expect(readFileSync(join(s.home, "pc"), "utf8")).toMatch(/\[0\]="__wat_precmd" \[1\]="true" \[2\]="__wat_arm"/);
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
      expect(ctx).toMatchObject({ cmd: "ls /no/such/dir-for-wat", exit: 2, outputSource: "tmux" });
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
