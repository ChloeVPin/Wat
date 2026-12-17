/**
 * wat's shell notes for the system: its package managers, ports and processes.
 */
import type { ShellNote } from "./types.ts";
import { PKG, NOT_RUN, NOTHING, BY_WAT } from "./common.ts";

export const SYSTEM_NOTES: ShellNote[] = [
  /* ── system packages ── */
  {
    id: "shell.brew-install", page: "system", canon: "brew install <formula>",
    head: [["brew", "install"]], says: "install a package with Homebrew",
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "Homebrew's servers, over the network",
    changes: "Homebrew's folder; it may also upgrade packages that depend on it",
    undo: `${BY_WAT}; \`brew uninstall\` removes it`,
  },
  {
    id: "shell.brew-upgrade", page: "system", canon: "brew upgrade",
    head: [["brew", "upgrade"]], says: "update outdated Homebrew packages",
    args: [{ says: "only these", re: PKG, many: true, opt: true, none: "No names given: every outdated package." }],
    reads: "Homebrew's servers, over the network",
    changes: "installed packages get their newest versions",
    undo: BY_WAT,
  },
  {
    id: "shell.brew-services", page: "system", canon: "brew services start <formula>",
    head: [["brew", "services", "start"], ["brew", "services", "restart"]], says: "start a background service, and again at every login",
    args: [{ says: "the service, by its Homebrew name", re: PKG }],
    reads: NOTHING,
    changes: "the service runs, now and after you log in",
    undo: "stop it with `brew services stop`",
  },
  {
    id: "shell.brew-services-stop", page: "system", canon: "brew services stop <formula>",
    head: [["brew", "services", "stop"]], says: "stop a background service, and stop it starting at login",
    args: [{ says: "the service, by its Homebrew name", re: PKG }],
    reads: NOTHING,
    changes: "the service stops",
    undo: "start it with `brew services start`",
  },
  {
    id: "shell.apt-install", page: "system", canon: "apt install <package>",
    head: [["apt", "install"], ["apt-get", "install"]], says: "install a system package (Debian, Ubuntu)",
    flags: [{ f: ["-y", "--yes"], says: "answer yes to its questions", without: "apt asks before installing" }],
    args: [{ says: "the package", re: PKG, many: true }],
    reads: "your package sources, over the network",
    changes: "system packages, for every user of this machine",
    undo: `${BY_WAT}; \`apt remove\` it`,
  },
  {
    id: "shell.apt-update", page: "system", canon: "apt update",
    head: [["apt", "update"], ["apt-get", "update"]], says: "refresh the list of packages apt can install",
    reads: "your package sources, over the network",
    changes: "apt's package list; nothing is installed",
    undo: NOT_RUN,
  },
  /* ── ports & processes ── */
  {
    id: "shell.lsof", page: "ports", canon: "lsof -i :<port>",
    head: [["lsof"]], says: "list open files, network connections included",
    flags: [
      { f: [/^-i(?:4|6)?(?:TCP|UDP)?(?::[\w,-]+)?$/], v: /^:[\w,-]+$/, vOpt: true, says: "network connections (on this port)" },
      { f: [/^-sTCP:LISTEN$/], says: "only ones listening" },
      { f: ["-n"], says: "show addresses as numbers, not names" },
      { f: ["-P"], says: "show ports as numbers, not names" },
      { f: ["-nP", "-Pn"], says: "addresses and ports as numbers" },
      { f: ["-t"], says: "print only the process ids" },
    ],
    reads: "which process holds what",
    changes: NOTHING,
    undo: NOT_RUN,
  },
  {
    id: "shell.ps", page: "ports", canon: "ps aux",
    head: [["ps", "aux"], ["ps", "-ef"], ["ps", "-e"], ["ps"]], says: "list processes",
    flags: [{ f: ["-p"], v: /^(?:\d+|<\w+>)$/, says: "just this process id" }],
    reads: "the process list",
    changes: NOTHING,
    undo: NOT_RUN,
    also: "`aux`: every process with who runs it; `-ef`: every process, full command.",
  },
  {
    id: "shell.kill", page: "ports", canon: "kill <pid>",
    head: [["kill"]], says: "ask a process to quit",
    flags: [
      { f: ["-9", "-KILL", "-SIGKILL"], says: "force it: no time to tidy up", without: "the polite ask, it may tidy up first" },
      { f: ["-15", "-TERM", "-SIGTERM"], says: "the polite ask (the default)" },
    ],
    args: [{ says: "which one: its process id", re: /^(?:\d+|<\w+>)$/, many: true }],
    reads: NOTHING,
    changes: "the process stops; what it hadn't saved is gone",
    undo: "can't be undone; start it again",
  },
  {
    id: "shell.pkill", page: "ports", canon: "pkill <name>",
    head: [["pkill"]], says: "ask every process whose name matches to quit",
    flags: [
      { f: ["-f", "--full"], says: "match the whole command line, not just the name" },
      { f: ["-x", "--exact"], says: "the name must match exactly" },
      { f: ["-9", "-KILL"], says: "force it: no time to tidy up" },
    ],
    args: [{ says: "the pattern to match", re: /^(?!-).+$/ }],
    reads: "the process list",
    changes: "every matching process stops, perhaps more than one",
    undo: "can't be undone; start them again",
  },
];
