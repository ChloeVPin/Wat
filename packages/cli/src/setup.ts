import { spawnSync } from "node:child_process";
import { accessSync, appendFileSync, closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

type Env = Record<string, string | undefined>;

export type Shell = "zsh" | "bash" | "fish";
export const SHELLS: readonly Shell[] = ["zsh", "bash", "fish"];

export const isShell = (s: string | undefined): s is Shell => s === "zsh" || s === "bash" || s === "fish";

/** The line that goes in the rc file. */
export function hookLine(shell: Shell): string {
  return shell === "fish" ? "wat init fish | source" : `eval "$(wat init ${shell})"`;
}

/** Name of the shell that started us (Linux: /proc; elsewhere: ps), or null. */
function parentShell(ppid: number, platform: NodeJS.Platform): Shell | null {
  let name = "";
  try {
    name = platform === "linux" ? readFileSync(`/proc/${ppid}/comm`, "utf8") : spawnSync("ps", ["-o", "comm=", "-p", String(ppid)], { encoding: "utf8", timeout: 1000 }).stdout ?? "";
  } catch {
    return null;
  }
  const word = basename(name.trim()).replace(/^-/, "");
  return isShell(word) ? word : null;
}

/**
 * The shell to set up: the one whose hook is loaded, else the shell `wat` was typed
 * in, else the login shell. zsh when nothing says otherwise (the macOS default).
 */
export function detectShell(env: Env = process.env, ppid: number = process.ppid, platform: NodeJS.Platform = process.platform): Shell {
  if (isShell(env.WAT_SHELL_HOOK)) return env.WAT_SHELL_HOOK;
  const parent = parentShell(ppid, platform);
  if (parent) return parent;
  const login = basename(env.SHELL ?? "");
  return isShell(login) ? login : "zsh";
}

/** `~/…` for display. */
export function tilde(path: string, home: string = homedir()): string {
  return home && (path === home || path.startsWith(home + "/")) ? `~${path.slice(home.length)}` : path;
}

/**
 * The file an interactive shell of this kind reads. bash on macOS opens login shells,
 * which read ~/.bash_profile rather than ~/.bashrc (unless the profile sources it).
 */
export function rcFile(shell: Shell, env: Env = process.env, platform: NodeJS.Platform = process.platform, home: string = env.HOME || homedir()): string {
  if (shell === "zsh") return join(env.ZDOTDIR || home, ".zshrc");
  if (shell === "fish") return join(env.XDG_CONFIG_HOME || join(home, ".config"), "fish", "config.fish");
  if (platform === "darwin") {
    for (const name of [".bash_profile", ".bash_login"]) {
      const p = join(home, name);
      if (!existsSync(p)) continue;
      let text = "";
      try {
        text = readFileSync(p, "utf8");
      } catch {
        /* unreadable: still the file bash reads */
      }
      return /\.bashrc\b/.test(text) ? join(home, ".bashrc") : p;
    }
    return join(home, ".bash_profile");
  }
  return join(home, ".bashrc");
}

/** 1-based line of an active (not commented out) `wat init <shell>` line, or null. */
export function findHookLine(text: string, shell: Shell): number | null {
  const lines = text.split("\n");
  const re = new RegExp(`\\bwat(?:\\.mjs)?["']?\\s+init\\s+${shell}\\b`);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t.startsWith("#") && re.test(t)) return i + 1;
  }
  return null;
}

export interface Plan {
  shell: Shell;
  file: string;
  exists: boolean;
  /** the file's text now ("" when it does not exist) */
  before: string;
  /** what gets appended (empty when already set up) */
  addition: string;
  /** line number of an existing hook line */
  already: number | null;
}

export const COMMENT = "# wat: knows which command just failed";

export function planSetup(shell: Shell, file: string): Plan {
  let before = "";
  let exists = false;
  try {
    before = readFileSync(file, "utf8");
    exists = true;
  } catch {
    /* new file */
  }
  const already = findHookLine(before, shell);
  if (already) return { shell, file, exists, before, addition: "", already };
  let addition = "";
  if (before.length > 0 && !before.endsWith("\n")) addition += "\n";
  if (before.trim().length > 0 && !/\n\s*\n$/.test(before + (addition ? "\n" : ""))) addition += "\n";
  addition += `${COMMENT}\n${hookLine(shell)}\n`;
  return { shell, file, exists, before, addition, already: null };
}

/** A unified diff of the change, two lines of context. */
export function renderDiff(plan: Plan, color = false, home: string = homedir()): string {
  const paint = (code: string, s: string): string => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const name = tilde(plan.file, home);
  const old = plan.before.length === 0 ? [] : plan.before.replace(/\n$/, "").split("\n");
  const missingNewline = plan.before.length > 0 && !plan.before.endsWith("\n");
  const added = (missingNewline ? plan.addition.slice(1) : plan.addition).replace(/\n$/, "").split("\n");
  const ctx = old.slice(-2);
  const from = old.length - ctx.length + 1;
  const out = [
    paint("1", `--- ${plan.exists ? name : "/dev/null"}`),
    paint("1", `+++ ${name}`),
    paint("36", `@@ -${old.length === 0 ? 0 : from},${ctx.length} +${old.length === 0 ? 1 : from},${ctx.length + added.length} @@`),
  ];
  ctx.forEach((l, i) => {
    if (missingNewline && i === ctx.length - 1) out.push(paint("31", `-${l}`), "\\ No newline at end of file", paint("32", `+${l}`));
    else out.push(` ${l}`);
  });
  for (const l of added) out.push(paint("32", `+${l}`));
  return out.join("\n");
}

function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Writes the plan: backs the file up first, then appends (following a symlink, keeping its mode). */
export function applySetup(plan: Plan, now: Date = new Date()): { backup: string | null } {
  if (!plan.addition) return { backup: null };
  let backup: string | null = null;
  if (plan.exists) {
    backup = `${plan.file}.wat-backup-${stamp(now)}`;
    for (let n = 1; existsSync(backup); n++) backup = `${plan.file}.wat-backup-${stamp(now)}-${n}`;
    copyFileSync(plan.file, backup, constants.COPYFILE_EXCL);
    // The file must not have changed between showing the diff and writing it.
    if (readFileSync(plan.file, "utf8") !== plan.before) throw new Error(`${plan.file} changed while wat was asking; nothing written (run wat setup again)`);
  } else {
    mkdirSync(dirname(plan.file), { recursive: true });
  }
  appendFileSync(plan.file, plan.addition, { mode: 0o644 });
  return { backup };
}

/** Is `name` an executable on PATH? (`wat` must be, for the rc line to work in a new shell.) */
export function onPath(name: string, env: Env = process.env): boolean {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    try {
      const p = join(dir, name);
      if (statSync(p).isFile()) {
        accessSync(p, constants.X_OK);
        return true;
      }
    } catch {
      /* next */
    }
  }
  return false;
}

/** Reads one answer line from the terminal (not from stdin, which may be a script being piped in). */
function askTerminal(question: string): string | null {
  let fd: number;
  try {
    fd = openSync("/dev/tty", "r+");
  } catch {
    return null;
  }
  try {
    writeSync(fd, question);
    const buf = Buffer.alloc(256);
    let answer = "";
    for (;;) {
      let n = 0;
      try {
        n = readSync(fd, buf, 0, buf.length, null);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EAGAIN") continue;
        return null;
      }
      if (n === 0) return answer;
      answer += buf.subarray(0, n).toString("utf8");
      if (answer.includes("\n")) return answer.split("\n")[0]!;
    }
  } finally {
    closeSync(fd);
  }
}

function sourceHint(file: string, home: string): string {
  return `source ${tilde(file, home)}`;
}

function bold(s: string, on: boolean): string {
  return on ? `\x1b[1m${s}\x1b[0m` : s;
}

/** `wat init` with no shell: exactly what to add, and where. */
export function initInstructions(env: Env = process.env, color = false): string {
  const shell = detectShell(env);
  const home = env.HOME || homedir();
  const file = tilde(rcFile(shell, env, process.platform, home), home);
  const others = SHELLS.filter((s) => s !== shell).map((s) => `${s}: ${hookLine(s)}`).join("   ");
  return [
    `Add this line to ${file}:`,
    "",
    `  ${bold(hookLine(shell), color)}`,
    "",
    `Or run  ${bold("wat setup", color)}  to add it for you (shows the change, asks first, keeps a backup).`,
    `Other shells   ${others}`,
    "",
  ].join("\n");
}

export interface SetupArgs {
  shell: Shell | null;
  yes: boolean;
}

export function parseSetupArgs(rest: string[]): SetupArgs | null {
  let shell: Shell | null = null;
  let yes = false;
  for (const a of rest) {
    if (a === "--yes" || a === "-y") yes = true;
    else if (isShell(a) && !shell) shell = a;
    else return null;
  }
  return { shell, yes };
}

/** `wat setup [zsh|bash|fish] [--yes]`: append the hook line to the right rc file, after asking. */
export function runSetup(args: SetupArgs, env: Env = process.env): number {
  const home = env.HOME || homedir();
  const shell = args.shell ?? detectShell(env);
  const file = rcFile(shell, env, process.platform, home);
  const color = !!process.stdout.isTTY && env.NO_COLOR === undefined && env.TERM !== "dumb";
  const plan = planSetup(shell, file);
  let shown = tilde(file, home);
  try {
    if (lstatSync(file).isSymbolicLink()) shown += ` → ${tilde(realpathSync(file), home)}`;
  } catch {
    /* new file */
  }

  if (plan.already) {
    process.stdout.write(`wat is already set up for ${shell}: ${shown}, line ${plan.already}. Nothing to change.\n`);
    if (env.WAT_SHELL_HOOK !== shell) process.stdout.write(`Open a new terminal, or run:  ${sourceHint(file, home)}\n`);
    return 0;
  }

  process.stdout.write(`wat setup for ${shell} adds ${plan.addition.trim().split("\n").filter(Boolean).length} lines to the end of ${shown}${plan.exists ? "" : " (a new file)"}:\n\n`);
  process.stdout.write(renderDiff(plan, color, home) + "\n\n");
  if (!onPath("wat", env)) {
    process.stdout.write("Note: `wat` is not on your PATH, so a new shell could not run this line yet.\n      Install the wat CLI globally first.\n\n");
  }

  if (!args.yes) {
    const answer = askTerminal(`Add ${plan.addition.trim().split("\n").filter(Boolean).length} lines to ${tilde(file, home)}${plan.exists ? " (a backup is kept)" : ""}? [y/N] `);
    if (answer === null) {
      process.stderr.write("wat setup: no terminal to ask in, so nothing changed. Run it in a terminal, or add --yes.\n");
      return 1;
    }
    if (!/^\s*y(es)?\s*$/i.test(answer)) {
      process.stdout.write("Nothing changed.\n");
      return 1;
    }
  }

  const { backup } = applySetup(plan);
  if (findHookLine(readFileSync(file, "utf8"), shell) === null) throw new Error(`could not verify the line in ${file}`);
  process.stdout.write(`Added to ${tilde(file, home)}.${backup ? ` Backup: ${tilde(backup, home)}` : ""}\n`);
  process.stdout.write(`Open a new terminal, or run:  ${sourceHint(file, home)}\n`);
  return 0;
}
