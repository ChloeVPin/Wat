/**
 * Telling the person a long command has finished, when they are not looking at it.
 *
 * A command in wat's terminal that ran at least as long as the setting says (10 s unless changed),
 * and ended while wat's window was not in front or its tab was not the one showing, gets one
 * system notification: that it finished and how long it took, or that it failed and with what.
 * Never for a full-screen program or a session (an editor, a pager, ssh): leaving one of those is
 * not a job finishing. Those are known by their having drawn on the alternate screen, and, for the
 * ones that don't, by name.
 *
 * (Rules only: no Electron here. index.ts shows the notification.)
 */
import { redactCommand } from "@wat/tools/redact";
import { isWatLine } from "./log";

export type Finished = { command: string; startedAt: number; endedAt: number | null; exitCode: number | null; altScreen?: boolean };

/** `8s`, `1m 12s`, `2h 5m`: how long something took, the way a person would say it. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/** Programs that take over the whole terminal, or are a session somewhere else. */
const FULL_SCREEN = new Set([
  "vi", "vim", "nvim", "view", "vimdiff", "nano", "pico", "emacs", "hx", "helix", "micro", "kak", "less", "more", "most", "man", "top", "htop", "btop", "atop", "glances", "nvtop", "watch",
  "tmux", "screen", "zellij", "ssh", "mosh", "telnet", "sftp", "ftp", "mc", "ranger", "nnn", "lf", "yazi", "lazygit", "lazydocker", "tig", "k9s", "fzf", "gdb", "lldb", "ncdu", "nmtui", "alsamixer",
]);
/** Prompts of their own when started bare; with a script or a command to run they are a job. */
const REPLS = new Set(["python", "python3", "node", "deno", "bun", "irb", "pry", "iex", "ghci", "lua", "php", "psql", "mysql", "sqlite3", "redis-cli", "mongosh", "bash", "zsh", "fish", "sh", "dash", "ipython", "bc"]);
const PREFIXES = new Set(["sudo", "doas", "command", "exec", "time", "noglob", "nohup", "nice", "env"]);

/** Whether a command line is, by its name, an interactive full-screen program or a session. */
export function fullScreenCommand(command: string): boolean {
  // (the last program of a pipeline is the one on the screen: `git log | less`)
  const last = command.split(/\|\|?|&&|;/).pop() ?? "";
  const words = last.trim().split(/\s+/).filter((w) => w && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  while (words.length && PREFIXES.has(words[0]!)) words.shift();
  const first = words[0] ?? "";
  const name = first.slice(first.lastIndexOf("/") + 1);
  if (FULL_SCREEN.has(name)) return true;
  if (name === "git") return ["add", "commit", "rebase"].includes(words[1] ?? "") && words.some((w) => w === "-p" || w === "-i" || w === "--patch" || w === "--interactive");
  // an interpreter with nothing to run (options only) is a prompt
  if (REPLS.has(name)) return words.slice(1).every((w) => /^-[A-Za-z]$/.test(w) && w !== "-c" && w !== "-e") && !/[<|]/.test(command);
  return false;
}

export type AlertWhen = {
  /** the setting: on or off, and after how many seconds */
  notify: boolean;
  notifyAfterSec: number;
  /** wat's terminal window has the keyboard */
  focused: boolean;
  /** the command's tab is the one in front (and the window is on screen) */
  visible: boolean;
};

/** Whether a command that just ended is worth a notification. */
export function shouldNotify(e: Finished, when: AlertWhen): boolean {
  if (!when.notify) return false;
  // looking right at it
  if (when.focused && when.visible) return false;
  if (e.endedAt === null || e.exitCode === null) return false;
  // stopped by hand (Ctrl+C): the person was there
  if (e.exitCode === 130) return false;
  const after = Number.isFinite(when.notifyAfterSec) ? Math.max(1, when.notifyAfterSec) : 10;
  if (e.endedAt - e.startedAt < after * 1000) return false;
  if (!e.command.trim() || isWatLine(e.command)) return false;
  if (e.altScreen || fullScreenCommand(e.command)) return false;
  return true;
}

/** The command as a notification names it: one line, secrets out, not too long. */
export function shortCommand(command: string, max = 60): string {
  const line = redactCommand(command).text.replace(/\s+/g, " ").trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + "…" : line;
}

/** What the notification says: `✓ npm test finished in 1m 12s`, or `✗ npm test failed (exit 1)`, and where. */
export function alertText(e: Finished & { cwd?: string }, home = ""): { title: string; body: string } {
  const took = formatDuration((e.endedAt ?? e.startedAt) - e.startedAt);
  const cmd = shortCommand(e.command);
  const cwd = e.cwd ?? "";
  const where = home && (cwd === home || cwd.startsWith(home + "/")) ? "~" + cwd.slice(home.length) : cwd;
  return e.exitCode === 0
    ? { title: `✓ ${cmd} finished in ${took}`, body: where ? `in ${where}` : "" }
    : { title: `✗ ${cmd} failed (exit ${e.exitCode})`, body: [`after ${took}`, where ? `in ${where}` : ""].filter(Boolean).join(" ") };
}
