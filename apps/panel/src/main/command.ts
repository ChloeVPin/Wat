/**
 * "wat in your terminal" (Settings): puts the installed app's `wat` command on your PATH and the
 * shell hook in your rc file. Only on a click, after Settings has shown exactly what changes, and
 * only if that is still what would change (`token`). Nothing here runs at start.
 *
 * - The command: a link ~/.local/bin/wat → <app>/resources/cli/wat (from an AppImage, a short
 *   script that runs the AppImage, because its mount moves). Never over a `wat` that isn't ours.
 * - The hook: the same lines and the same backup as `wat setup` (packages/cli/src/setup.ts), plus a
 *   PATH line when ~/.local/bin isn't on PATH yet.
 */
import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applySetup, COMMENT, hookLine, isShell, planSetup, rcFile, tilde, type Plan, type Shell } from "../../../../packages/cli/src/setup";
import { readConfigFile, writeSetting } from "./ai/config";

export type LinkState = "missing" | "ours" | "stale" | "theirs";
export type CommandPlan = {
  /** Only the installed app carries its own `wat` command. */
  available: boolean;
  shell: Shell;
  link: { path: string; shown: string; to: string; state: LinkState; was: string | null; script: boolean };
  hook: { file: string; shown: string; exists: boolean; already: number | null; lines: string[] };
  /** Every rc file that has the hook now, $SHELL's first: what Settings reports, file by file. */
  hooks: { shell: Shell; shown: string; line: number }[];
  /** The shells to offer, $SHELL's first. */
  shells: Shell[];
  /** Another `wat` earlier on PATH than ours, which a new terminal would run instead. */
  shadowed: string | null;
  done: boolean;
  token: string;
};
export type CommandResult =
  | { ok: true; plan: CommandPlan; backup: string | null; did: string[] }
  | { ok: false; message: string; plan: CommandPlan; did: string[] };

type Where = { packaged: boolean; resources: string; appImage: string | null; appDir: string | null; home: string; env: NodeJS.ProcessEnv; platform: NodeJS.Platform; config?: string };

/** The script that stands in for the link when the app is an AppImage (its files move each run). */
const MARK = "# The wat command, written by the wat app.";
const HOOK_END = "WAT_HOOK_END";
export function appImageScript(appImage: string, hooks: Partial<Record<Shell, string>> = {}): string {
  const q = `'${appImage.replace(/'/g, `'\\''`)}'`;
  // Each new shell runs `wat init <shell>`: its answer (the hook file) is kept here, so a shell start
  // doesn't open the AppImage.
  const kept = (Object.entries(hooks) as [Shell, string][]).filter(([, h]) => !h.split("\n").includes(HOOK_END));
  return [
    "#!/bin/sh",
    `${MARK} It runs the wat CLI from ${appImage.replace(/\n/g, " ")}.`,
    "# Delete this file to undo.",
    ...(kept.length
      ? [
          'if [ $# -eq 2 ] && [ "$1" = init ]; then',
          "  case $2 in",
          ...kept.flatMap(([shell, h]) => [`    ${shell}) cat <<'${HOOK_END}'`, h.replace(/\n$/, ""), HOOK_END, "      exit ;;"]),
          "  esac",
          "fi",
        ]
      : []),
    `ELECTRON_RUN_AS_NODE=1 WAT_APPIMAGE_CLI=1 WAT_APP=${q} exec ${q} -e 'import(process.env.APPDIR + "/resources/cli/run.mjs")' -- --no-sandbox "$@"`,
    "",
  ].join("\n");
}
/** The hook files shipped with this app, for the AppImage script. */
function hooksIn(resources: string): Partial<Record<Shell, string>> {
  const out: Partial<Record<Shell, string>> = {};
  for (const shell of ["zsh", "bash", "fish"] as const) {
    const h = safe(() => fs.readFileSync(path.join(resources, "cli", "hooks", `wat.${shell}`), "utf8"));
    if (h) out[shell] = h;
  }
  return out;
}

/** The shell to set up: $SHELL (the one the session runs, after a chsh too), then the account's. */
export function defaultShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, account: () => string | null = () => os.userInfo().shell): Shell {
  for (const s of [env.SHELL, safe(account)]) {
    const name = path.basename(s ?? "");
    if (isShell(name)) return name;
  }
  return platform === "darwin" ? "zsh" : "bash";
}
function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

function linkOf(w: Where): CommandPlan["link"] {
  const bin = path.join(w.home, ".local", "bin");
  const p = path.join(bin, "wat");
  const launcher = path.join(w.resources, "cli", "wat");
  const script = !!w.appImage;
  const to = w.appImage ?? launcher;
  const base = { path: p, shown: tilde(p, w.home), to, script };
  const st = safe(() => fs.lstatSync(p));
  if (!st) return { ...base, state: "missing", was: null };
  if (st.isSymbolicLink()) {
    const target = safe(() => fs.readlinkSync(p)) ?? "";
    const abs = path.resolve(bin, target);
    if (!script && abs === launcher) return { ...base, state: "ours", was: abs };
    // A link to some wat app's command that moved or went (an older copy, another download).
    const gone = !fs.existsSync(abs);
    return { ...base, state: gone || /[\\/]resources[\\/]cli[\\/]wat$/.test(abs) ? "stale" : "theirs", was: abs };
  }
  if (st.isFile()) {
    const text = st.size < 256 * 1024 ? (safe(() => fs.readFileSync(p, "utf8")) ?? "") : "";
    if (!text.includes(MARK)) return { ...base, state: "theirs", was: null };
    if (script && text === appImageScript(w.appImage!, hooksIn(w.resources))) return { ...base, state: "ours", was: null };
    return { ...base, state: "stale", was: /runs the wat CLI from (.*)\.$/m.exec(text)?.[1] ?? null };
  }
  return { ...base, state: "theirs", was: null };
}

/** The rc lines: `wat setup`'s, with a PATH line first when new shells wouldn't find ~/.local/bin. */
function hookOf(w: Where, shell: Shell, bin: string): { plan: Plan; lines: string[] } {
  const file = rcFile(shell, w.env, w.platform, w.home);
  const plan = planSetup(shell, file);
  if (plan.already) return { plan, lines: [] };
  const onPath = (w.env.PATH ?? "").split(":").some((d) => d && path.resolve(d) === bin);
  const named = /\.local\/bin/.test(plan.before);
  const pathLine = onPath || named ? null : shell === "fish" ? "set -gx PATH $HOME/.local/bin $PATH" : 'export PATH="$HOME/.local/bin:$PATH"';
  const lines = [COMMENT, ...(pathLine ? [pathLine] : []), hookLine(shell)];
  const lead = plan.addition.slice(0, plan.addition.indexOf(COMMENT));
  return { plan: { ...plan, addition: lead + lines.join("\n") + "\n" }, lines };
}

/** The first `wat` on PATH, when it isn't the one we put in ~/.local/bin. */
function shadow(w: Where, mine: string): string | null {
  for (const d of (w.env.PATH ?? "").split(":")) {
    if (!d) continue;
    const p = path.join(d, "wat");
    if (path.resolve(p) === mine) return null;
    const st = safe(() => fs.statSync(p));
    if (st?.isFile() && st.mode & 0o111) return p;
  }
  return null;
}

function where(): Where {
  const appImage = process.env.APPIMAGE && process.env.APPDIR && process.resourcesPath.startsWith(process.env.APPDIR + "/") ? process.env.APPIMAGE : null;
  const config = path.join(process.env.WAT_HOME || path.join(os.homedir(), ".wat"), "config.json");
  return { packaged: app.isPackaged, resources: process.resourcesPath, appImage, appDir: process.env.APPDIR ?? null, home: os.homedir(), env: process.env, platform: process.platform, config };
}

const SHELLS: readonly Shell[] = ["zsh", "bash", "fish"];

/** The shell set up last time, from config.json (`shell`), if it is one wat knows. */
const savedShell = (w: Where): Shell | null => {
  const s = w.config ? readConfigFile(w.config).shell : null;
  return typeof s === "string" && isShell(s) ? s : null;
};

/** The rc files that have the hook, $SHELL's (then the default's) first. */
function hooksNow(w: Where, first: Shell): CommandPlan["hooks"] {
  const out: CommandPlan["hooks"] = [];
  for (const shell of [first, ...SHELLS.filter((s) => s !== first)]) {
    const p = safe(() => planSetup(shell, rcFile(shell, w.env, w.platform, w.home)));
    if (p?.already) out.push({ shell, shown: tilde(p.file, w.home), line: p.already });
  }
  return out;
}

/**
 * Which shell's rc file Settings talks about: the one asked for; else the one set up last time; else
 * $SHELL's when its file has the hook; else whichever file has it (set up by `wat setup`, say); else $SHELL.
 * So it never says the hook is missing from a file wat didn't use.
 */
export function plan(w: Where, wanted?: unknown): CommandPlan & { rc: Plan } {
  const first = defaultShell(w.env, w.platform);
  const hooks = hooksNow(w, first);
  const shell = isShell(wanted as string) ? (wanted as Shell) : (savedShell(w) ?? hooks[0]?.shell ?? first);
  const shells = [first, ...SHELLS.filter((s) => s !== first)];
  const link = linkOf(w);
  const bin = path.dirname(link.path);
  const { plan: rc, lines } = hookOf(w, shell, bin);
  const hook = { file: rc.file, shown: tilde(rc.file, w.home), exists: rc.exists, already: rc.already, lines };
  const shadowed = link.state === "theirs" ? null : shadow(w, link.path);
  const done = (link.state === "ours" || link.state === "theirs") && !!rc.already;
  const token = crypto.createHash("sha256").update(JSON.stringify([shell, link, hook, rc.before, rc.addition])).digest("hex").slice(0, 24);
  return { available: w.packaged, shell, link, hook, hooks, shells, shadowed, done, token, rc };
}

/** Does what `plan` showed, if it is still exactly that. `parts` says which of the two to do. */
export function install(w: Where, shell: unknown, token: unknown, parts: { link?: unknown; hook?: unknown }): CommandResult {
  const now = plan(w, shell);
  const { rc: _rc, ...shown } = now;
  const did: string[] = [];
  if (!now.available) return { ok: false, message: "Only the installed app has its own wat command.", plan: shown, did };
  if (token !== now.token) return { ok: false, message: "Something changed since this was shown. Look again.", plan: shown, did };
  const l = now.link;
  try {
    if (parts.link === true && (l.state === "missing" || l.state === "stale")) {
      fs.mkdirSync(path.dirname(l.path), { recursive: true, mode: 0o755 });
      const make = (at: string) => (l.script ? fs.writeFileSync(at, appImageScript(w.appImage!, hooksIn(w.resources)), { mode: 0o755, flag: "wx" }) : fs.symlinkSync(l.to, at));
      if (l.state === "missing") {
        // Made at the name itself, which fails on anything there (a dangling link included), so
        // nothing that appeared while wat was asking is ever replaced.
        try {
          make(l.path);
        } catch (e) {
          throw (e as NodeJS.ErrnoException).code === "EEXIST" ? new Error(`${l.shown} appeared while wat was asking`) : e;
        }
      } else {
        // Over a stale one of ours in one step.
        const tmp = `${l.path}.wat-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
        make(tmp);
        try {
          fs.renameSync(tmp, l.path);
        } catch (e) {
          fs.rmSync(tmp, { force: true });
          throw e;
        }
      }
      did.push(l.script ? `wrote ${l.shown}` : `linked ${l.shown}`);
    }
  } catch (e) {
    return { ok: false, message: `Couldn't make ${l.shown}: ${(e as Error).message}`, plan: strip(plan(w, shell)), did };
  }
  let backup: string | null = null;
  try {
    if (parts.hook === true && !now.rc.already) {
      backup = applySetup(now.rc).backup;
      did.push(`added ${now.hook.lines.length} lines to ${now.hook.shown}`);
    }
  } catch (e) {
    return { ok: false, message: `Couldn't add to ${now.hook.shown}: ${(e as Error).message}`, plan: strip(plan(w, shell)), did };
  }
  // The shell set up is remembered (config.json `shell`), so Settings opens on it next time.
  if (w.config) safe(() => writeSetting(w.config!, "shell", now.shell));
  return { ok: true, plan: strip(plan(w, shell)), backup: backup ? tilde(backup, w.home) : null, did };
}
const strip = ({ rc: _rc, ...p }: CommandPlan & { rc: Plan }): CommandPlan => p;

export const commandPlan = (shell?: unknown): CommandPlan => strip(plan(where(), shell));
export const installCommand = (shell: unknown, token: unknown, parts: unknown): CommandResult =>
  install(where(), shell, token, (parts && typeof parts === "object" ? parts : {}) as { link?: unknown; hook?: unknown });
