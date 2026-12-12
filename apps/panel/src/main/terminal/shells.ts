/**
 * How wat's terminal starts the user's shell: their own $SHELL, interactive, with their own
 * startup files, plus wat's marks (src/shell) loaded without touching any of those files.
 *
 *   zsh    ZDOTDIR points at wat's folder for the first file zsh reads; that file hands ZDOTDIR
 *          back, reads the user's .zshenv and loads the marks. zsh reads the rest itself.
 *   bash   --rcfile wat.bash, which reads the user's ~/.bashrc (or, as a login shell, their
 *          profile) first.
 *   fish   --init-command, which runs after the user's config.fish.
 *   other  started plain: it works as a terminal, without the command log.
 *
 * A login shell on macOS, where an app opened from the Dock has almost no environment and every
 * terminal starts one; an interactive one elsewhere, as terminals there do.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ShellKind = "zsh" | "bash" | "fish" | "other";
export type ShellStart = { file: string; args: string[]; env: Record<string, string>; kind: ShellKind };
type Env = Record<string, string | undefined>;

export const shellKind = (shell: string): ShellKind => {
  const name = path.basename(shell).replace(/^-/, "");
  return name === "zsh" || name === "bash" || name === "fish" ? name : "other";
};

/** The user's shell: $SHELL, else the one their account names, else the platform's usual one. */
export function userShell(env: Env = process.env, platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = isProgram, account: string | undefined = accountShell()): string {
  const candidates = [env.SHELL, account, platform === "darwin" ? "/bin/zsh" : "/bin/bash", "/bin/sh"];
  for (const c of candidates) if (c && path.isAbsolute(c) && exists(c)) return c;
  return "/bin/sh";
}
function accountShell(): string | undefined {
  try {
    return os.userInfo().shell ?? undefined;
  } catch {
    return undefined;
  }
}
export function isProgram(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The environment a shell in wat's terminal starts with: the app's own, without what is only
 * about the app (Electron's switches, an AppImage's mount on the search paths), plus what a
 * terminal sets.
 */
export function terminalEnv(env: Env, extra: Record<string, string>, opts: { locale?: string } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  for (const k of ["ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE", "ELECTRON_ENABLE_LOGGING", "CHROME_DESKTOP", "ORIGINAL_XDG_CURRENT_DESKTOP", "WAT_APPIMAGE_CLI", "WAT_TERMINAL_ZDOTDIR", "WAT_TERMINAL_LOGIN", "WAT_TERMINAL_NONCE", "WAT_TERMINAL_SHELL_DIR", "WAT_TERMINAL_CLI", "WAT_TERMINAL_SESSION"]) delete out[k];
  // Through an AppImage, its launcher put the AppImage's own mount first on these paths.
  const mount = out.APPDIR;
  if (mount && out.APPIMAGE) {
    for (const k of ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR", "QT_PLUGIN_PATH", "PERLLIB", "GST_PLUGIN_SYSTEM_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0"]) {
      const v = out[k];
      if (v === undefined) continue;
      const kept = v.split(":").filter((p) => p !== "" && p !== mount && !p.startsWith(mount + "/"));
      if (kept.length) out[k] = kept.join(":");
      else delete out[k];
    }
    for (const k of ["APPDIR", "APPIMAGE", "ARGV0", "OWD"]) delete out[k];
  }
  out.TERM = "xterm-256color";
  out.COLORTERM = "truecolor";
  out.TERM_PROGRAM = "wat";
  // An app opened from the Dock has no locale; a terminal gives its shell a UTF-8 one.
  if (!out.LANG && !out.LC_ALL && !out.LC_CTYPE) out.LANG = `${(opts.locale || "en_US").replace("-", "_")}.UTF-8`;
  return { ...out, ...extra };
}

const fishQuote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export function shellStart(o: {
  shell: string;
  /** the folder holding wat.zsh, wat.bash, wat.fish and zsh/.zshenv; null: start the shell plain */
  scripts: string | null;
  env: Env;
  platform?: NodeJS.Platform;
  session: string;
  nonce: string;
  /** the `wat` command this terminal's `wat` runs */
  cli: string | null;
  version?: string;
  locale?: string;
}): ShellStart {
  const kind = o.scripts ? shellKind(o.shell) : "other";
  const login = (o.platform ?? process.platform) === "darwin";
  const extra: Record<string, string> = { WAT_TERMINAL_SESSION: o.session, ...(o.version ? { TERM_PROGRAM_VERSION: o.version } : {}) };
  if (kind !== "other") {
    extra.WAT_TERMINAL_NONCE = o.nonce;
    extra.WAT_TERMINAL_SHELL_DIR = o.scripts!;
    if (o.cli) extra.WAT_TERMINAL_CLI = o.cli;
  }
  let args: string[];
  switch (kind) {
    case "zsh":
      if (o.env.ZDOTDIR !== undefined) extra.WAT_TERMINAL_ZDOTDIR = o.env.ZDOTDIR;
      extra.ZDOTDIR = path.join(o.scripts!, "zsh");
      args = login ? ["-l", "-i"] : ["-i"];
      break;
    case "bash":
      if (login) extra.WAT_TERMINAL_LOGIN = "1";
      args = ["--rcfile", path.join(o.scripts!, "wat.bash"), "-i"];
      break;
    case "fish":
      args = [...(login ? ["-l"] : []), "-i", "--init-command", `source ${fishQuote(path.join(o.scripts!, "wat.fish"))}`];
      break;
    default:
      args = login ? ["-l"] : [];
  }
  return { file: o.shell, args, env: terminalEnv(o.env, extra, { locale: o.locale }), kind };
}

/** Where a new terminal starts: the folder the last one was in, if it is still there, else home. */
export function startDir(last: string | null | undefined, home: string = os.homedir()): string {
  for (const d of [last, home, "/"]) {
    try {
      if (d && path.isAbsolute(d) && fs.statSync(d).isDirectory()) return d;
    } catch {
      /* gone: the next one */
    }
  }
  return "/";
}
