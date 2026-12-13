/**
 * Which command lines are risky enough to ask about before a coding agent runs them, and what
 * each one is. Pure: only the text of the line is read here. What the command would actually
 * touch on this machine is looked up afterwards (node/risk-facts.ts), read-only.
 *
 * The rule, in one place:
 *
 * - `git push` with `--force` / `-f` / `--mirror` / a `+refspec`. Not `--force-with-lease`.
 * - `git reset --hard`, `git checkout -- <paths>` / `git checkout .` / `git checkout -f`,
 *   `git restore <paths>` (the working tree), `git clean -f…` (not a dry run). A reset, checkout or
 *   restore that follows a `git stash` in the same line is not asked about: the work is kept.
 * - `rm` with `-r` / `-R` / `--recursive`, whatever the path: `rm -rf node_modules` inside a repo is
 *   still asked about, and the screen then says it is low stakes (ignored by git, nothing tracked).
 *   Also `find … -delete` and `find … -exec rm`.
 * - `curl` / `wget` piped into a shell or an interpreter, `sh -c "$(curl …)"`, `bash <(curl …)`.
 * - `docker system|volume|image|container|builder|network prune`, `docker volume rm`,
 *   `docker compose down -v` (podman the same).
 * - `chmod -R` / `chown -R` / `chgrp -R` on a broad path: `/`, `~`, `.`, `..`, `*`, a path that
 *   climbs out (`../x`), or an absolute path one or two folders deep (`/usr`, `/var/www`).
 * - `DROP TABLE|DATABASE|SCHEMA` and `TRUNCATE` handed to a database client (as an argument or
 *   down a pipe), and `dropdb`. Not the words in a grep, an echo or a commit message.
 * - `dd` writing to a device (`of=/dev/…`), `mkfs*`, `mke2fs`, `wipefs`, `diskutil erase…`.
 *
 * `sudo`, `env`, `VAR=x`, `time`, `nohup`, `xargs` and the like in front are looked through, and so
 * are `sh -c '…'`, `eval '…'`, `$(…)` and backticks. Anything else is not risky and gets no screen.
 */
import type { RiskFacts } from "./risk-view.ts";

export type Word = {
  /** the word as the program would get it (quotes and escapes resolved; `$VAR` left as written) */
  value: string;
  /** as it was typed */
  raw: string;
  /** some of it was in quotes */
  quoted: boolean;
  /** it has `$VAR`, `$(…)` or backticks that the shell would expand: its value here is not what runs */
  dynamic: boolean;
  /** it has an unquoted `*`, `?` or `[` */
  glob: boolean;
};

export type Segment = {
  words: Word[];
  /** the operator that came before it: "" for the first, else `&&`, `||`, `;`, `|`, `|&`, `&` */
  before: string;
  /** where its text is in the line */
  start: number;
  end: number;
  /** what `<(…)` process substitutions it has */
  procSubs: string[];
  /** the text of a here-document or here-string fed to it */
  heredoc?: string;
};

const OPERATORS = ["&&", "||", "|&", ";;", "|", ";", "&", "\n"];

/** Split a command line into its simple commands, shell-aware. No expansion is done. */
export function parseLine(line: string): { segments: Segment[]; subs: string[] } {
  const segments: Segment[] = [];
  const subs: string[] = [];
  let words: Word[] = [];
  let procSubs: string[] = [];
  let before = "";
  let segStart = -1;
  let segEnd = 0;
  let i = 0;
  const n = line.length;

  /** here-documents whose bodies start at the next newline: the word that ends each, and whose it is */
  let pending: { delim: string; seg: number }[] = [];
  let hereString: string | null = null;
  const flush = (op: string) => {
    if (words.length) segments.push({ words, before, start: segStart, end: segEnd, procSubs, ...(hereString !== null ? { heredoc: hereString } : {}) });
    words = [];
    procSubs = [];
    hereString = null;
    before = op;
    segStart = -1;
  };

  /** read a balanced `( … )` starting at the `(`; returns the inside and the index after `)` */
  const paren = (at: number): { inside: string; next: number } => {
    let depth = 0;
    let q: string | null = null;
    for (let j = at; j < n; j++) {
      const c = line[j]!;
      if (q) {
        if (c === "\\" && q === '"') j++;
        else if (c === q) q = null;
        continue;
      }
      if (c === "\\") j++;
      else if (c === "'" || c === '"') q = c;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return { inside: line.slice(at + 1, j), next: j + 1 };
    }
    return { inside: line.slice(at + 1), next: n };
  };

  while (i < n) {
    const c = line[i]!;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    // a comment runs to the end of the line
    if (c === "#" && (i === 0 || /\s/.test(line[i - 1]!))) {
      while (i < n && line[i] !== "\n") i++;
      continue;
    }
    const op = line.startsWith("&>", i) ? undefined : OPERATORS.find((o) => line.startsWith(o, i));
    if (op) {
      flush(op === "\n" || op === ";;" ? ";" : op);
      i += op.length;
      if (op === "\n" && pending.length) {
        // the lines up to each closing word are that command's input, not commands
        for (const h of pending) {
          const lines: string[] = [];
          while (i < n) {
            const nl = line.indexOf("\n", i);
            const l = line.slice(i, nl < 0 ? n : nl);
            i = nl < 0 ? n : nl + 1;
            if (l.trim() === h.delim) break;
            lines.push(l);
          }
          const seg = segments[h.seg];
          if (seg) seg.heredoc = lines.join("\n");
        }
        pending = [];
      }
      continue;
    }
    // a subshell or a group: what is inside are commands like any others
    if (c === "(") {
      flush(before);
      i++;
      continue;
    }
    if (c === ")") {
      flush(";");
      i++;
      continue;
    }
    if ((c === "{" || c === "}") && segStart < 0 && (i + 1 >= n || /[\s;]/.test(line[i + 1]!))) {
      i++;
      continue;
    }
    // a redirection and its target are not words of the command
    const redir = /^(?:\d*|&)(?:>>?\|?|<<<|<<-?|<>|<)(?:&\d*-?)?/.exec(line.slice(i));
    if (redir && redir[0] && /[<>]/.test(redir[0]) && !(c === "<" && line[i + 1] === "(") && !(c === ">" && line[i + 1] === "(")) {
      const kind = redir[0];
      i += kind.length;
      if (/[<>]&\d*-?$/.test(kind)) continue;
      while (i < n && (line[i] === " " || line[i] === "\t")) i++;
      // (the target is read as a word and is not one of the command's)
      const w = readWord();
      if (kind === "<<<" && w) hereString = w.value;
      else if (/^\d*<<-?$/.test(kind) && w) pending.push({ delim: w.value, seg: segments.length });
      continue;
    }
    if (segStart < 0) segStart = i;
    const w = readWord();
    if (w) words.push(w);
    segEnd = i;
  }
  flush("");
  return { segments, subs };

  function readWord(): Word | null {
    const from = i;
    let value = "";
    let quoted = false;
    let dynamic = false;
    let glob = false;
    while (i < n) {
      const c = line[i]!;
      if (c === " " || c === "\t" || c === "\n") break;
      if (c === ";" || c === "|" || c === "&") break;
      if (c === ")" ) break;
      if ((c === "<" || c === ">") && line[i + 1] === "(") {
        const p = paren(i + 1);
        procSubs.push(p.inside);
        subs.push(p.inside);
        value += line.slice(i, p.next);
        dynamic = true;
        i = p.next;
        continue;
      }
      if (c === "<" || c === ">") break;
      if (c === "(") break;
      if (c === "\\") {
        if (i + 1 < n) {
          if (line[i + 1] !== "\n") value += line[i + 1];
          i += 2;
        } else i++;
        continue;
      }
      if (c === "'") {
        const end = line.indexOf("'", i + 1);
        value += line.slice(i + 1, end < 0 ? n : end);
        i = end < 0 ? n : end + 1;
        quoted = true;
        continue;
      }
      if (c === '"') {
        quoted = true;
        i++;
        while (i < n && line[i] !== '"') {
          const d = line[i]!;
          if (d === "\\" && i + 1 < n && /["\\$`\n]/.test(line[i + 1]!)) {
            if (line[i + 1] !== "\n") value += line[i + 1];
            i += 2;
          } else if (d === "$" && line[i + 1] === "(") {
            const p = paren(i + 1);
            subs.push(p.inside);
            value += line.slice(i, p.next);
            dynamic = true;
            i = p.next;
          } else if (d === "`") {
            const end = line.indexOf("`", i + 1);
            subs.push(line.slice(i + 1, end < 0 ? n : end));
            value += line.slice(i, end < 0 ? n : end + 1);
            dynamic = true;
            i = end < 0 ? n : end + 1;
          } else {
            if (d === "$" && /[A-Za-z_{@*#?0-9]/.test(line[i + 1] ?? "")) dynamic = true;
            value += d;
            i++;
          }
        }
        i++;
        continue;
      }
      if (c === "$" && line[i + 1] === "(") {
        const p = paren(i + 1);
        subs.push(p.inside);
        value += line.slice(i, p.next);
        dynamic = true;
        i = p.next;
        continue;
      }
      if (c === "$" && line[i + 1] === "'") {
        const end = line.indexOf("'", i + 2);
        value += line.slice(i + 2, end < 0 ? n : end);
        i = end < 0 ? n : end + 1;
        quoted = true;
        continue;
      }
      if (c === "`") {
        const end = line.indexOf("`", i + 1);
        subs.push(line.slice(i + 1, end < 0 ? n : end));
        value += line.slice(i, end < 0 ? n : end + 1);
        dynamic = true;
        i = end < 0 ? n : end + 1;
        continue;
      }
      if (c === "$" && /[A-Za-z_{@*#?0-9]/.test(line[i + 1] ?? "")) dynamic = true;
      if (c === "*" || c === "?" || c === "[") glob = true;
      value += c;
      i++;
    }
    if (i === from) {
      // a character no rule above takes: step over it rather than stand still
      i++;
      return null;
    }
    return { value, raw: line.slice(from, i), quoted, dynamic, glob };
  }
}

export type RiskBase = {
  /** the simple command, as typed */
  segment: string;
  /** it runs through sudo or doas */
  sudo: boolean;
  /** a `cd <dir>` earlier in the line (or git's `-C <dir>`): where it runs, from the folder the line starts in */
  dir: string | null;
  /** where the segment is in the whole line; null for one found inside `sh -c '…'` or `$(…)` */
  at: { start: number; end: number } | null;
};

/** A path named on a command line. */
export type PathArg = { value: string; raw: string; dynamic: boolean; glob: boolean };

export type Risk = RiskBase &
  (
    | { kind: "git-force-push"; remote: string | null; refspecs: string[]; all: boolean; mirror: boolean }
    | { kind: "git-reset-hard"; target: string | null }
    | { kind: "git-discard"; via: "checkout" | "restore"; paths: PathArg[]; source: string | null; everything: boolean }
    | { kind: "git-clean"; dirs: boolean; ignored: "also" | "only" | "no"; paths: PathArg[] }
    | { kind: "rm-recursive"; paths: PathArg[]; force: boolean; via: "rm" | "find" | "xargs" }
    | { kind: "pipe-to-shell"; url: string | null; host: string | null; fetcher: string; shell: string; secure: boolean | null }
    | { kind: "docker-prune"; program: string; scope: "system" | "volume" | "image" | "container" | "builder" | "network"; all: boolean; volumes: boolean }
    | { kind: "docker-volume-rm"; program: string; names: string[] }
    | { kind: "compose-down-volumes"; program: string }
    | { kind: "chmod-recursive"; program: "chmod" | "chown" | "chgrp"; change: string; paths: PathArg[] }
    | { kind: "sql-drop"; client: string; statement: string; what: string; name: string | null }
    | { kind: "dd-device"; device: string }
    | { kind: "format-disk"; program: string; device: string | null }
  );
export type RiskKind = Risk["kind"];

/** Words that come before the program itself, and how many of their own arguments to skip. */
const PREFIX_OPTS: Record<string, { withValue: RegExp; flags?: RegExp }> = {
  sudo: { withValue: /^-[ugpCDhRrTt]$|^--(?:user|group|prompt|close-from|chdir|host|role|type|other-user)$/ },
  doas: { withValue: /^-[uC]$/ },
  env: { withValue: /^-[uSC]$|^--(?:unset|split-string|chdir)$/ },
  command: { withValue: /^$/ },
  builtin: { withValue: /^$/ },
  exec: { withValue: /^-a$/ },
  nohup: { withValue: /^$/ },
  time: { withValue: /^-[fo]$/ },
  nice: { withValue: /^-n$|^--adjustment$/ },
  ionice: { withValue: /^-[cnp]$/ },
  stdbuf: { withValue: /^-[ioe]$/ },
  setsid: { withValue: /^$/ },
  noglob: { withValue: /^$/ },
  nocorrect: { withValue: /^$/ },
  caffeinate: { withValue: /^-[tw]$/ },
  // the shell's own words in front of a command: `then rm -rf x`, `do …`, `! …`
  if: { withValue: /^$/ },
  then: { withValue: /^$/ },
  else: { withValue: /^$/ },
  elif: { withValue: /^$/ },
  do: { withValue: /^$/ },
  while: { withValue: /^$/ },
  until: { withValue: /^$/ },
  "!": { withValue: /^$/ },
};
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "ash"]);
const INTERPRETERS = new Set(["python", "python3", "python2", "perl", "ruby", "node", "php", "osascript"]);
const FETCHERS = new Set(["curl", "wget", "fetch", "http", "https", "aria2c"]);
const DB_CLIENTS = new Set(["psql", "mysql", "mariadb", "sqlite3", "sqlite", "sqlcmd", "clickhouse-client", "clickhouse", "duckdb", "cockroach", "pgcli", "mycli", "usql", "sqlplus", "bq", "snowsql"]);
const HARMLESS_DEVICES = /^\/dev\/(?:null|zero|stdout|stderr|stdin|tty|fd\/\d+|random|urandom)$/;

const base = (w: string) => w.slice(w.lastIndexOf("/") + 1);
const isAssignment = (w: Word) => /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(w.raw);
const pathArg = (w: Word): PathArg => ({ value: w.value, raw: w.raw, dynamic: w.dynamic, glob: w.glob });

type Command = { name: string; args: Word[]; sudo: boolean; xargs: boolean; timeout: boolean };

/** The program a simple command runs, past assignments and prefixes. */
export function commandOf(words: Word[]): Command | null {
  let i = 0;
  let sudo = false;
  let xargs = false;
  let timeout = false;
  for (;;) {
    while (i < words.length && isAssignment(words[i]!)) i++;
    const w = words[i];
    if (!w) return null;
    const name = base(w.value);
    if (name === "timeout" || name === "gtimeout") {
      i++;
      while (i < words.length && words[i]!.value.startsWith("-")) i += /^-[ks]$|^--(?:kill-after|signal)$/.test(words[i]!.value) ? 2 : 1;
      i++; // the duration
      timeout = true;
      continue;
    }
    if (name === "xargs") {
      i++;
      while (i < words.length && words[i]!.value.startsWith("-")) i += /^-[IndPsLEe]$|^--(?:max-args|max-procs|delimiter|replace|max-lines|max-chars)$/.test(words[i]!.value) ? 2 : 1;
      xargs = true;
      continue;
    }
    const prefix = Object.prototype.hasOwnProperty.call(PREFIX_OPTS, name) ? PREFIX_OPTS[name]! : null;
    if (!prefix) return { name, args: words.slice(i + 1), sudo, xargs, timeout };
    // (`command -v name` only asks where a program is)
    if (name === "command" && /^-[vV]$/.test(words[i + 1]?.value ?? "")) return { name, args: words.slice(i + 1), sudo, xargs, timeout };
    if (name === "sudo" || name === "doas") sudo = true;
    i++;
    while (i < words.length && (words[i]!.value.startsWith("-") || (name === "env" && isAssignment(words[i]!)))) {
      if (words[i]!.value === "--") {
        i++;
        break;
      }
      i += prefix.withValue.test(words[i]!.value) ? 2 : 1;
    }
  }
}

/** Short options as a set of letters (`-rf` → r, f), and the long ones by name. */
function flagsOf(args: Word[], stopAtDashDash = true): { short: Set<string>; long: Set<string>; rest: Word[] } {
  const short = new Set<string>();
  const long = new Set<string>();
  const rest: Word[] = [];
  let open = true;
  for (const a of args) {
    const v = a.value;
    if (open && v === "--" && stopAtDashDash) {
      open = false;
      continue;
    }
    if (open && !a.quoted && v.startsWith("--") && v.length > 2) long.add(v.slice(2).split("=")[0]!);
    else if (open && !a.quoted && /^-[A-Za-z0-9]+$/.test(v)) for (const ch of v.slice(1)) short.add(ch);
    else rest.push(a);
  }
  return { short, long, rest };
}

/** Whether a chmod/chown target is broad enough to ask about (see the rule at the top). */
export function broadPath(p: string): boolean {
  const v = p.replace(/\/+$/, "") || "/";
  if (v === "/" || v === "~" || v === "." || v === ".." || v === "$HOME" || v === "${HOME}" || v === "*" || v === "./*" || v === "/*" || v === "~/*") return true;
  if (/^(?:\.\.\/|\.\.$)/.test(v) || v.includes("/../")) return true;
  if (v.startsWith("/")) return v.split("/").filter(Boolean).length <= 2;
  if (/^(?:~|\$HOME|\$\{HOME\})\/[^/]+$/.test(v)) return /^(?:~|\$HOME|\$\{HOME\})\/(?:\.[^/]*|Library|Documents|Desktop|Downloads)$/.test(v);
  return false;
}

/** Where git's subcommand is among its arguments, past git's own options (`-C dir`, `-c k=v`). */
function gitSub(args: Word[]): { i: number; dir: string | null } {
  let i = 0;
  let dir: string | null = null;
  while (i < args.length && args[i]!.value.startsWith("-")) {
    const v = args[i]!.value;
    if (v === "-C") {
      dir = args[i + 1]?.value ?? null;
      i += 2;
    } else if (v === "-c" || v === "--git-dir" || v === "--work-tree" || v === "--namespace" || v === "--exec-path") i += 2;
    else i++;
  }
  return { i, dir };
}

function gitRisk(args: Word[]): { risk: Record<string, unknown> & { kind: RiskKind }; dir: string | null } | null {
  const { i, dir } = gitSub(args);
  const sub = args[i]?.value;
  const rest = args.slice(i + 1);
  if (!sub) return null;
  const out = (risk: Record<string, unknown> & { kind: RiskKind }) => ({ risk, dir });
  if (sub === "push") {
    const { short, long, rest: pos } = flagsOf(rest);
    // (-o / --push-option, --repo, --receive-pack and --exec take a value)
    const positional: Word[] = [];
    for (let k = 0; k < rest.length; k++) {
      const v = rest[k]!.value;
      if (v === "-o" || v === "--push-option" || v === "--repo" || v === "--receive-pack" || v === "--exec") k++;
      else if (!v.startsWith("-") || rest[k]!.quoted) positional.push(rest[k]!);
    }
    void pos;
    const plus = positional.slice(1).some((w) => w.value.startsWith("+"));
    const forced = short.has("f") || long.has("force") || long.has("mirror") || plus;
    if (!forced) return null;
    return out({ kind: "git-force-push", remote: positional[0]?.value ?? null, refspecs: positional.slice(1).map((w) => w.value), all: long.has("all"), mirror: long.has("mirror") });
  }
  if (sub === "reset") {
    const { long, rest: pos } = flagsOf(rest);
    if (!long.has("hard")) return null;
    return out({ kind: "git-reset-hard", target: pos[0]?.value ?? null });
  }
  if (sub === "checkout") {
    const dd = rest.findIndex((w) => w.value === "--" && !w.quoted);
    const { short, long, rest: pos } = flagsOf(dd >= 0 ? rest.slice(0, dd) : rest);
    // (a new branch, or a file taken from a stash or the index on purpose with -p, is not a discard)
    if (short.has("b") || short.has("B") || long.has("orphan") || short.has("p") || long.has("patch")) return null;
    if (dd >= 0) {
      const paths = rest.slice(dd + 1);
      if (!paths.length) return null;
      return out({ kind: "git-discard", via: "checkout", paths: paths.map(pathArg), source: pos[0]?.value ?? null, everything: paths.some((p) => p.value === "." || p.value === ":/") });
    }
    if (pos.some((p) => p.value === "." || p.value === ":/")) return out({ kind: "git-discard", via: "checkout", paths: pos.filter((p) => p.value === "." || p.value === ":/").map(pathArg), source: pos.length > 1 ? pos[0]!.value : null, everything: true });
    if (short.has("f") || long.has("force")) return out({ kind: "git-discard", via: "checkout", paths: [], source: pos[0]?.value ?? null, everything: true });
    return null;
  }
  if (sub === "switch") {
    const { short, long, rest: pos } = flagsOf(rest);
    if (short.has("f") || long.has("force") || long.has("discard-changes")) return out({ kind: "git-discard", via: "checkout", paths: [], source: pos[0]?.value ?? null, everything: true });
    return null;
  }
  if (sub === "restore") {
    const { short, long, rest: pos } = flagsOf(rest);
    const staged = short.has("S") || long.has("staged");
    const worktree = short.has("W") || long.has("worktree");
    if ((staged && !worktree) || short.has("p") || long.has("patch")) return null;
    const source = rest.find((w) => w.value.startsWith("--source="))?.value.slice(9) ?? (rest.findIndex((w) => w.value === "-s" || w.value === "--source") >= 0 ? (rest[rest.findIndex((w) => w.value === "-s" || w.value === "--source") + 1]?.value ?? null) : null);
    const paths = pos.filter((p) => p.value !== source);
    if (!paths.length) return null;
    return out({ kind: "git-discard", via: "restore", paths: paths.map(pathArg), source, everything: paths.some((p) => p.value === "." || p.value === ":/") });
  }
  if (sub === "clean") {
    const { short, long, rest: pos } = flagsOf(rest);
    if (!(short.has("f") || long.has("force")) || short.has("n") || long.has("dry-run") || short.has("i") || long.has("interactive")) return null;
    return out({ kind: "git-clean", dirs: short.has("d"), ignored: short.has("X") ? "only" : short.has("x") ? "also" : "no", paths: pos.map(pathArg) });
  }
  return null;
}

function urlOf(args: Word[]): string | null {
  for (const a of args) if (/^https?:\/\//i.test(a.value)) return a.value;
  // (curl takes a bare host too: `curl get.example.sh | sh`)
  for (let k = 0; k < args.length; k++) {
    const v = args[k]!.value;
    if (v.startsWith("-")) {
      if (/^-[oHdAeXbuTKEFw]$|^--(?:output|header|data|user-agent|request|cookie|user|retry|max-time|connect-timeout|proto|tlsv[\d.]+)$/.test(v)) k++;
      continue;
    }
    if (/^[\w.-]+\.[a-z]{2,}(?:[/:?].*)?$/i.test(v)) return v;
  }
  return null;
}
function hostOf(url: string | null): { host: string | null; secure: boolean | null } {
  if (!url) return { host: null, secure: null };
  const m = /^(?:(https?):\/\/)?(?:[^@/]*@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(url);
  return { host: m?.[2]?.toLowerCase() ?? null, secure: m?.[1] ? m[1].toLowerCase() === "https" : null };
}

/** A fetch whose output a shell or an interpreter would run, somewhere in this text. */
function fetchIn(text: string): { fetcher: string; url: string | null } | null {
  for (const s of parseLine(text).segments) {
    const c = commandOf(s.words);
    if (c && FETCHERS.has(c.name)) return { fetcher: c.name, url: urlOf(c.args) };
  }
  return null;
}

const SQL = /\b(DROP)\s+(TABLE|DATABASE|SCHEMA)\s+(?:IF\s+EXISTS\s+)?([`"'[\]\w.$-]+)?|\b(TRUNCATE)\s+(?:(TABLE)\s+)?([`"'[\]\w.$-]+)/i;
function sqlIn(text: string): { statement: string; what: string; name: string | null } | null {
  const m = SQL.exec(text);
  if (!m) return null;
  const drop = !!m[1];
  const name = (drop ? m[3] : m[6])?.replace(/^[`"'[]+|[`"'\];]+$/g, "") || null;
  const what = drop ? `DROP ${m[2]!.toUpperCase()}` : "TRUNCATE";
  // the statement as written, to its semicolon
  const from = m.index;
  const semi = text.indexOf(";", from);
  return { statement: text.slice(from, semi < 0 ? Math.min(text.length, from + 120) : semi).trim().slice(0, 160), what, name };
}

/**
 * Every risky thing in a command line, in the order it would run. Empty: nothing to ask about.
 * `depth` guards the looking-inside (`sh -c`, `$(…)`).
 */
export function classify(line: string, depth = 0): Risk[] {
  if (typeof line !== "string" || !line.trim() || line.length > 20_000 || depth > 4) return [];
  const { segments, subs } = parseLine(line);
  const risks: Risk[] = [];
  let dir: string | null = null;
  /** a `git stash` earlier in this line keeps what a reset or a checkout would lose */
  let stashed = false;
  const cmds = segments.map((s) => commandOf(s.words));

  for (let si = 0; si < segments.length; si++) {
    const s = segments[si]!;
    const c = cmds[si];
    if (!c) continue;
    const text = line.slice(s.start, s.end);
    const at = depth === 0 ? { start: s.start, end: s.end } : null;
    const add = (r: Record<string, unknown> & { kind: RiskKind }, where: string | null = dir, from = s.start) =>
      risks.push({ segment: from === s.start ? text : line.slice(from, s.end), sudo: c.sudo, dir: where, at: at ? { start: from, end: s.end } : null, ...r } as Risk);
    const inner = (code: string) => {
      for (const r of classify(code, depth + 1)) risks.push({ ...r, sudo: r.sudo || c.sudo, dir: join(dir, r.dir), at: null });
    };
    const join = (a: string | null, b: string | null) => (b === null ? a : a === null || b.startsWith("/") || b.startsWith("~") ? b : `${a.replace(/\/+$/, "")}/${b}`);
    // (a pipe, or `&`, runs in a subshell: a cd there moves nothing that follows)
    const piped = s.before === "|" || s.before === "|&" || ["|", "|&"].includes(segments[si + 1]?.before ?? "");

    if (c.name === "cd" || c.name === "pushd") {
      const to = c.args.find((a) => !a.value.startsWith("-"));
      if (!piped) dir = to ? join(dir, to.value) : "~";
      continue;
    }

    if (c.name === "git") {
      const sub = gitSub(c.args).i;
      const stashKind = c.args[sub + 1]?.value;
      if (c.args[sub]?.value === "stash" && (stashKind === undefined || stashKind === "push" || stashKind === "save" || stashKind.startsWith("-"))) {
        stashed = true;
        continue;
      }
      const g = gitRisk(c.args);
      if (g) {
        const kept = stashed && (g.risk.kind === "git-reset-hard" || g.risk.kind === "git-discard");
        if (!kept) add(g.risk, join(dir, g.dir));
      }
      continue;
    }

    if (c.name === "rm") {
      const { short, long, rest } = flagsOf(c.args);
      if (short.has("r") || short.has("R") || long.has("recursive")) {
        if (rest.length || c.xargs) add({ kind: "rm-recursive", paths: rest.map(pathArg), force: short.has("f") || long.has("force"), via: c.xargs ? "xargs" : "rm" });
      }
      continue;
    }

    if (c.name === "find") {
      const roots: Word[] = [];
      for (const a of c.args) {
        if (a.value.startsWith("-") || a.value === "(" || a.value === "!") break;
        roots.push(a);
      }
      const deletes = c.args.some((a) => a.value === "-delete");
      const ex = c.args.findIndex((a) => a.value === "-exec" || a.value === "-execdir" || a.value === "-ok");
      const execRm = ex >= 0 && base(c.args[ex + 1]?.value ?? "") === "rm";
      if (deletes || execRm) add({ kind: "rm-recursive", paths: (roots.length ? roots : [{ value: ".", raw: ".", quoted: false, dynamic: false, glob: false }]).map(pathArg), force: true, via: "find" });
      continue;
    }

    if (SHELLS.has(c.name) || INTERPRETERS.has(c.name)) {
      // down a pipe from a fetch: code nobody has read
      let from: { fetcher: string; url: string | null; start: number } | null = null;
      for (let k = si; k > 0 && (segments[k]!.before === "|" || segments[k]!.before === "|&"); k--) {
        const up = cmds[k - 1];
        if (up && FETCHERS.has(up.name)) {
          from = { fetcher: up.name, url: urlOf(up.args), start: segments[k - 1]!.start };
          break;
        }
      }
      const { short } = flagsOf(c.args);
      const script = c.args.find((a) => !a.value.startsWith("-") && !a.dynamic);
      const takesStdin = !script || short.has("s") || c.args.some((a) => a.value === "-");
      // (`python -c '…'`, `node -e '…'`: the code is on the line, and what comes down the pipe is its data)
      const ownCode = short.has("c") || (INTERPRETERS.has(c.name) && short.has("e"));
      if (from && takesStdin && !ownCode) {
        add({ kind: "pipe-to-shell", fetcher: from.fetcher, shell: c.name, url: from.url, ...hostOf(from.url) }, dir, from.start);
        continue;
      }
      // `bash <(curl …)`
      const sub = s.procSubs.map(fetchIn).find(Boolean);
      if (sub) {
        add({ kind: "pipe-to-shell", fetcher: sub.fetcher, shell: c.name, url: sub.url, ...hostOf(sub.url) });
        continue;
      }
      // `sh -c '…'`: what is inside runs
      const ci = c.args.findIndex((a) => !a.quoted && /^-[a-zA-Z]*c$/.test(a.value));
      const inside = SHELLS.has(c.name) && ci >= 0 ? c.args[ci + 1] : undefined;
      if (inside) {
        // `sh -c "$(curl …)"`
        const fetched = /^\s*(?:\$\(([\s\S]*)\)|`([\s\S]*)`)\s*$/.exec(inside.value);
        const f = fetched ? fetchIn(fetched[1] ?? fetched[2] ?? "") : null;
        if (f) add({ kind: "pipe-to-shell", fetcher: f.fetcher, shell: c.name, url: f.url, ...hostOf(f.url) });
        else inner(inside.value);
      }
      // a here-document fed to a shell is a script
      if (SHELLS.has(c.name) && s.heredoc && !script) inner(s.heredoc);
      continue;
    }

    if (c.name === "eval") {
      const inside = c.args.map((a) => a.value).join(" ");
      const fetched = /^\s*(?:\$\(([\s\S]*)\)|`([\s\S]*)`)\s*$/.exec(inside);
      const f = fetched ? fetchIn(fetched[1] ?? fetched[2] ?? "") : null;
      if (f) add({ kind: "pipe-to-shell", fetcher: f.fetcher, shell: "eval", url: f.url, ...hostOf(f.url) });
      else inner(inside);
      continue;
    }

    if (c.name === "docker" || c.name === "podman" || c.name === "docker-compose" || c.name === "podman-compose" || c.name === "nerdctl") {
      // (docker's own options before the subcommand: --context x, -H host)
      let k = 0;
      while (k < c.args.length && c.args[k]!.value.startsWith("-")) k += /^-[Hcl]$|^--(?:context|host|config|log-level)$/.test(c.args[k]!.value) ? 2 : 1;
      const w = c.args.slice(k).map((a) => a.value);
      const { short, long } = flagsOf(c.args.slice(k));
      const compose = c.name.endsWith("-compose") ? w : w[0] === "compose" ? w.slice(1) : null;
      if (compose) {
        // (compose's own options: -f file, -p name, --project-directory dir)
        let j = 0;
        while (j < compose.length && compose[j]!.startsWith("-")) j += /^-[fp]$|^--(?:file|project-name|project-directory|profile|env-file)$/.test(compose[j]!) ? 2 : 1;
        if (compose[j] === "down" && (compose.slice(j + 1).some((x) => /^-[a-z]*v[a-z]*$/.test(x)) || long.has("volumes"))) add({ kind: "compose-down-volumes", program: c.name });
        continue;
      }
      const scopes = ["system", "volume", "image", "container", "builder", "network"] as const;
      const scope = scopes.find((x) => x === w[0]);
      if (scope && w[1] === "prune") add({ kind: "docker-prune", program: c.name, scope, all: short.has("a") || long.has("all"), volumes: long.has("volumes") || scope === "volume" });
      else if (w[0] === "volume" && (w[1] === "rm" || w[1] === "remove")) {
        const names = w.slice(2).filter((x) => !x.startsWith("-"));
        if (names.length) add({ kind: "docker-volume-rm", program: c.name, names });
      }
      continue;
    }

    if (c.name === "chmod" || c.name === "chown" || c.name === "chgrp") {
      let recursive = false;
      let change: string | null = null;
      let open = true;
      const paths: Word[] = [];
      for (const a of c.args) {
        const v = a.value;
        if (open && v === "--") open = false;
        // (chmod's mode can itself start with a dash: `chmod -R -w dir`)
        else if (open && (v === "--recursive" || (/^-[A-Za-z]*R[A-Za-z]*$/.test(v) && !/^-[rwxXst]+$/.test(v)))) recursive = true;
        else if (open && (v.startsWith("--") || /^-[cfvhHLP]+$/.test(v))) continue;
        else if (change === null) change = v;
        else paths.push(a);
      }
      if (recursive && paths.some((p) => broadPath(p.value))) add({ kind: "chmod-recursive", program: c.name, change: change ?? "", paths: paths.map(pathArg) });
      continue;
    }

    if (c.name === "dd") {
      const of = c.args.find((a) => a.value.startsWith("of="))?.value.slice(3);
      if (of && of.startsWith("/dev/") && !HARMLESS_DEVICES.test(of)) add({ kind: "dd-device", device: of });
      continue;
    }
    if (/^mkfs(?:\.[\w.-]+)?$/.test(c.name) || c.name === "mke2fs" || c.name === "mkswap" || c.name === "newfs" || /^newfs_/.test(c.name)) {
      add({ kind: "format-disk", program: c.name, device: [...c.args].reverse().find((a) => a.value.startsWith("/dev/"))?.value ?? null });
      continue;
    }
    if (c.name === "wipefs") {
      const { short, long } = flagsOf(c.args);
      if (short.has("a") || long.has("all")) add({ kind: "format-disk", program: c.name, device: c.args.find((a) => a.value.startsWith("/dev/"))?.value ?? null });
      continue;
    }
    if (c.name === "diskutil") {
      const verb = c.args[0]?.value ?? "";
      if (/^(?:erase|reformat|zeroDisk|randomDisk|secureErase|partitionDisk)/i.test(verb)) add({ kind: "format-disk", program: `diskutil ${verb}`, device: c.args.find((a) => /^(?:\/dev\/)?disk\d/.test(a.value))?.value ?? null });
      continue;
    }

    if (c.name === "dropdb") {
      const name = [...c.args].reverse().find((a) => !a.value.startsWith("-"))?.value ?? null;
      add({ kind: "sql-drop", client: "dropdb", statement: text.trim().slice(0, 160), what: "DROP DATABASE", name });
      continue;
    }
    if (DB_CLIENTS.has(c.name)) {
      // the statement as an argument, or coming down the pipe (echo, printf, cat <<EOF)
      let sql = sqlIn(c.args.map((a) => a.value).join(" "));
      for (let k = si; !sql && k > 0 && (segments[k]!.before === "|" || segments[k]!.before === "|&"); k--) {
        const up = cmds[k - 1];
        if (up && ["echo", "printf", "cat"].includes(up.name)) sql = sqlIn(up.args.map((a) => a.value).join(" "));
      }
      if (!sql && s.heredoc) sql = sqlIn(s.heredoc);
      if (sql) add({ kind: "sql-drop", client: c.name, ...sql });
      continue;
    }
  }
  // what `$(…)` and backticks run, runs too (a fetch inside one is judged where it is used, above)
  for (const sub of subs) for (const r of classify(sub, depth + 1)) if (!risks.some((x) => x.kind === r.kind && x.segment === r.segment)) risks.push({ ...r, at: null });
  return risks;
}

/** Whether a line has anything to ask about. */
export const isRisky = (line: string): boolean => classify(line).length > 0;

const sq = (s: string) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

const count = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;

/** A safer command for one risky segment; null where there is none. `f`: what was read about it, if anything. */
function safeSegment(r: Risk, o: { wat?: string | null }, f: RiskFacts | null): { command: string; label: string; why: string } | null {
  const words = parseLine(r.segment).segments[0]?.words ?? [];
  switch (r.kind) {
    case "git-force-push": {
      if (r.mirror) return null;
      const at = words.findIndex((w) => w.value === "push");
      if (at < 0) return null;
      const out: string[] = [];
      words.forEach((w, i) => {
        if (i <= at) return void out.push(w.raw);
        if (!w.quoted && (w.value === "--force" || w.value === "-f")) return;
        if (!w.quoted && /^-[A-Za-z]+$/.test(w.value) && w.value.includes("f")) return void out.push(w.raw.replace("f", ""));
        out.push(w.value.startsWith("+") && !w.value.startsWith("+-") ? w.raw.replace("+", "") : w.raw);
      });
      out.splice(at + 1, 0, "--force-with-lease");
      const lease = out.join(" ");
      // The lease stops a push only when the remote moved after the last fetch. Commits this clone
      // has already fetched (the ones the facts count) it lets the push drop: those go on a branch
      // here first, made from what the clone has for the remote branch, so the push can't drop
      // anything that isn't kept.
      const g = f?.kind === "git-force-push" ? f : null;
      if (g && g.tracking && g.lost > 0 && g.remote && g.remoteBranch) {
        const there = `${g.remote}/${g.remoteBranch}`;
        const keep = `kept/${g.remoteBranch}${g.remoteTip && /^[0-9a-f]{4,40}$/.test(g.remoteTip) ? `-${g.remoteTip}` : ""}`;
        const git = words.slice(0, at).map((w) => w.raw).join(" ");
        return {
          command: `${git} branch ${sq(keep)} ${sq(there)} && ${lease}`,
          label: g.lost === 1 ? "Keep that commit on a branch, then push" : "Keep those commits on a branch, then push",
          why: `The ${count(g.lost, "commit")} only on ${there} stay here on a branch, ${keep}. Then the push goes through only if nobody pushed after your last fetch.`,
        };
      }
      return { command: lease, label: "Use --force-with-lease", why: "It only overwrites the branch if nobody pushed to it since your last fetch." };
    }
    case "git-reset-hard":
    case "git-discard": {
      // the same git (sudo, -C dir and all) stashes first
      const sub = words.findIndex((w, i) => i > 0 && !w.quoted && ["reset", "checkout", "restore", "switch"].includes(w.value));
      if (sub < 0) return null;
      const git = words.slice(0, sub).map((w) => w.raw).join(" ");
      const reset = r.kind === "git-reset-hard";
      return {
        command: `${git} stash push -m ${sq(reset ? "wat: before reset --hard" : "wat: before discard")} && ${r.segment.trim()}`,
        label: reset ? "Stash first, then reset" : "Stash first, then discard",
        why: "The uncommitted changes go into a stash you can bring back with git stash pop.",
      };
    }
    case "git-clean": {
      const at = words.findIndex((w) => w.value === "clean");
      if (at < 0) return null;
      // (a cluster like -fdx comes apart into -d -x: the same flags, each one its own word)
      const out = words.flatMap((w, i) => (i > at && !w.quoted && /^-[A-Za-z]+$/.test(w.value) ? [...w.value.slice(1).replace(/f/g, "")].map((c) => `-${c}`) : [w.raw])).filter((w) => w !== "--force");
      out.splice(at + 1, 0, "-n");
      return { command: out.join(" "), label: "Dry run first", why: "It lists what would be removed and removes nothing." };
    }
    case "rm-recursive":
      if (!o.wat || r.via !== "rm" || r.sudo || !r.paths.length) return null;
      return { command: `${o.wat} trash -- ${r.paths.map((p) => p.raw).join(" ")}`, label: "Move to the Trash instead", why: "They can be put back from the Trash." };
    case "pipe-to-shell": {
      if (!r.url) return null;
      const name = `wat-review-${(r.host ?? "script").replace(/[^\w.-]/g, "_")}.sh`;
      const file = `"\${TMPDIR:-/tmp}/${name}"`;
      const url = sq(/^https?:\/\//i.test(r.url) ? r.url : `https://${r.url}`);
      return { command: r.fetcher === "wget" ? `wget -q -O ${file} ${url} && cat ${file}` : `curl -fsSL ${url} -o ${file} && cat ${file}`, label: "Download it and show it first", why: "The script is saved and printed, not run. Read it, then decide." };
    }
    case "compose-down-volumes": {
      const out = words.map((w) => (!w.quoted && /^-[A-Za-z]+$/.test(w.value) ? w.raw.replace(/v/g, "") : w.raw)).filter((w) => w !== "-" && w !== "--volumes");
      return { command: out.join(" "), label: "Stop it, keep the volumes", why: "The containers stop and the data in their volumes stays." };
    }
    default:
      return null;
  }
}

export type SafeVersion = { command: string; label: string; why: string };

/**
 * The whole line again with each risky part made safer, when every risky part has a safer form
 * and is a plain part of the line (not inside `sh -c` or `$(…)`). The agent is told this exact
 * command; it runs it, and it goes through the guard like any other.
 */
export function safeVersion(line: string, risks: Risk[], o: { wat?: string | null; facts?: (RiskFacts | null)[] } = {}): SafeVersion | null {
  if (!risks.length) return null;
  const parts: { at: { start: number; end: number }; safe: SafeVersion }[] = [];
  for (const [i, r] of risks.entries()) {
    const safe = r.at ? safeSegment(r, o, o.facts?.[i] ?? null) : null;
    if (!r.at || !safe) return null;
    parts.push({ at: r.at, safe });
  }
  let out = line;
  for (const p of [...parts].sort((a, b) => b.at.start - a.at.start)) out = out.slice(0, p.at.start) + p.safe.command + out.slice(p.at.end);
  const first = parts[0]!.safe;
  // (the safer line must not itself be asked about, or the agent would go round in a circle)
  if (classify(out).length) return null;
  return { command: out.trim(), label: parts.length === 1 ? first.label : "The safe version", why: parts.length === 1 ? first.why : parts.map((p) => p.safe.why).join(" ") };
}
