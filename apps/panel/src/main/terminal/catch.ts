/**
 * Which failed commands wat catches by itself (a duck beside the prompt, the fix drawn ahead).
 *
 * A non-zero exit is not always a failure worth a screen: Ctrl+C is the person's own doing, a
 * pipe closed early is plumbing, and for some commands 1 is an answer ("no match", "they differ",
 * "no"). Those keep the red stroke in the gutter and get no duck. `wat` typed by hand still
 * explains any of them.
 *
 * (No Node here: only the command line and how it ended.)
 */
export type Ended = { command: string; exitCode: number | null; altScreen?: boolean };

/** Ended by a signal the person (or the pipe) sent: 128 + SIGHUP, INT, QUIT, PIPE, TERM, and the stops. */
const SIGNALS = new Set([129, 130, 131, 141, 143, 145, 146, 147, 148, 149, 150]);
/** Commands whose only job is their exit status. */
const STATUS_ONLY = new Set(["false", "true", "test", "[", "[[", ":", "exit", "return", "logout"]);
/** Exit 1 from these means "no", not "broken": nothing matched, they differ, nobody by that name. */
const ONE_IS_AN_ANSWER = new Set(["grep", "egrep", "fgrep", "zgrep", "rg", "ag", "ack", "diff", "colordiff", "cmp", "pgrep", "pkill", "pidof", "killall", "which", "type", "hash", "command", "expr", "lsof", "fc"]);
/** Full-screen and remote sessions: how they end says nothing about a command of the person's. */
const SESSIONS = new Set(["ssh", "mosh", "telnet", "tmux", "screen", "vim", "nvim", "vi", "nano", "emacs", "less", "more", "man", "top", "htop", "btop", "watch"]);
/** Words that come before the command itself. */
const PREFIXES = new Set(["sudo", "doas", "command", "builtin", "exec", "time", "noglob", "nocorrect", "nohup", "nice", "env", "!"]);

/** `a | b && c; d` → its simple commands, in order (quotes are respected; this is no shell parser). */
export function simpleCommands(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"' && i + 1 < line.length) cur += line[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "\\" && i + 1 < line.length) {
      cur += c + line[++i];
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "|" || c === ";" || c === "&" || c === "\n") {
      // (`2>&1` and `&>` are redirections, not the end of a command)
      if (c === "&" && (cur.endsWith(">") || line[i + 1] === ">")) {
        cur += c;
        continue;
      }
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      if ((c === "|" || c === "&") && (line[i + 1] === c || (c === "|" && line[i + 1] === "&"))) i++;
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The program a simple command runs: past `VAR=x`, `sudo`, `time` and the like, without its folder. */
export function programOf(simple: string): { name: string; args: string[] } {
  const words = simple.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length) {
    const w = words[i]!;
    // (`command -v name` asks where a program is: that is `command`'s own job)
    if (w === "command" && /^-[vV]$/.test(words[i + 1] ?? "")) break;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIXES.has(w)) i++;
    // (sudo -u name, env -i, nice -n 5: an option of the prefix, and its value when it takes one)
    else if (i > 0 && w.startsWith("-") && PREFIXES.has(words[0]!)) i += /^-[ugn]$/.test(w) ? 2 : 1;
    else break;
  }
  const first = words[i] ?? "";
  return { name: first.slice(first.lastIndexOf("/") + 1), args: words.slice(i + 1) };
}

/** Whether a command that just ended is a failure wat should catch on its own. */
export function worthCatching(e: Ended): boolean {
  const code = e.exitCode;
  if (code === null || code === 0 || !Number.isInteger(code)) return false;
  if (SIGNALS.has(code)) return false;
  // a full-screen program (an editor, a pager, a remote session) drew on its own screen
  if (e.altScreen) return false;
  const commands = simpleCommands(e.command);
  // (a pipeline's status is its last command's; so, most often, is a list's)
  const last = commands[commands.length - 1];
  if (!last) return false;
  const { name, args } = programOf(last);
  if (!name || name === "wat") return false;
  if (STATUS_ONLY.has(name) || SESSIONS.has(name)) return false;
  if (code === 1) {
    if (ONE_IS_AN_ANSWER.has(name)) return false;
    // `git diff --quiet`, `git grep`: the same answers, from git
    if (name === "git" && (args[0] === "grep" || (args[0] === "diff" && args.some((a) => a === "--quiet" || a === "--exit-code")))) return false;
    if (name === "kill" && args.includes("-0")) return false;
  }
  return true;
}
