/**
 * What wat already knows the moment it is asked, before any model has said a word: the one error
 * line it would circle, and what kind of screen a question will most likely get. Local, pure and
 * cheap (no DOM, no Node): the panel draws its first frame from it, and the Electron main process
 * plans its read prefetch with it.
 *
 * Everything here reads only the context the model is also sent (the command, its exit code, the
 * redacted output tail, the question). Nothing in it claims anything about the answer: the line is
 * the output's own words, and an intent only picks the shape of the skeleton.
 */

/** ANSI escapes: CSI (colours, cursor moves), OSC (titles, links) and the two-byte ones. */
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
/** Read at most this much of the end of an output (the context sends a tail of ~6 kB anyway). */
const MAX_CHARS = 64_000;
const MAX_LINES = 400;
/** A line longer than this is shown as a window around what is circled. */
const SHOW_CHARS = 150;

/**
 * Output as lines a person reads: escapes gone, CRLF and a progress bar's carriage returns
 * resolved (what is left on screen is the last thing written over the line), tabs and runs of
 * alignment spaces collapsed, blank lines dropped.
 */
export function outputLines(output: string | null | undefined): string[] {
  if (!output) return [];
  const text = (output.length > MAX_CHARS ? output.slice(-MAX_CHARS) : output).replace(ANSI, "").replace(/\r\n/g, "\n");
  const lines: string[] = [];
  for (const raw of text.split("\n").slice(-MAX_LINES)) {
    const shown = raw.split("\r").filter((s) => s.trim()).pop() ?? "";
    const line = shown.replace(CONTROL, "").replace(/\t/g, " ").trim().replace(/ {2,}/g, " ");
    if (line) lines.push(line);
  }
  return lines;
}

/** Codes a wrapper prints after the real failure (npm/pnpm saying a script failed): the cause is elsewhere. */
const WRAPPER_CODE = /^(?:ELIFECYCLE|ERR_PNPM_RECURSIVE_\w+|ERR_PNPM_\w*FIRST_FAIL)$/;
/** Lines that only say that something failed, or where its log went. */
const NOISE =
  /\bELIFECYCLE\b|ERR_PNPM_RECURSIVE|Command failed with exit code|exited with (?:exit )?code \d|A complete log of this run|Log files were not written|For more info|^npm (?:ERR!|error)\s*$|^npm (?:ERR!|error) (?:errno|code ELIFECYCLE|path|command|syscall|A complete log)|\b0 errors?\b|\bno errors?\b|^Node\.js v\d/i;
/** All-caps words starting with E that are not error codes. */
const NOT_CODES = new Set([
  "ERROR", "ERRORS", "EXIT", "EXITED", "EXPECTED", "EXAMPLE", "EXAMPLES", "ENTER", "EVENT", "EVENTS", "EXPORT", "EXPORTS", "ELSE", "EACH",
  "EMPTY", "ENABLE", "ENABLED", "EDIT", "ENGINE", "ENGINES", "ENV", "EXEC", "EXTRA", "END", "ENDS", "EVERY", "EXACT", "EXTERNAL", "EXPERIMENTAL",
  "EST", "EDT", "EET", "EEST", "EUR", "ETA", "EOL", "EULA", "ESM", "ESLINT", "ESBUILD", "EXE", "ENOUGH", "ETC", "EMAIL", "ENTRY",
]);
const CODE = /\b(E[A-Z][A-Z0-9_]{2,24}|E\d{3}|ERR_[A-Z0-9_]{3,48})\b/g;

/** Words that say what went wrong, most specific first: the part of a line that gets circled. */
const PHRASES: RegExp[] = [
  /\b[A-Z][A-Za-z]*(?:Error|Exception)\b/,
  /\bTS\d{4,5}\b/,
  /cannot find (?:module|package)|command not found|permission denied|operation not permitted|no such file or directory|address already in use|is already in use|connection refused|cannot connect|could not resolve|can't resolve|failed to resolve|not found|segmentation fault|out of memory|timed out/i,
  /\b(?:fatal|panic|rejected|denied|refused)\b/i,
  /\b(?:error|failed|failure|exception|cannot|can't|aborted|abort)\b/i,
];
/** A line that reads as a failure: the first of these, when no code names one. */
const FAILURE_LINE = /error|fatal|fail(?:ed|ure)?|panic|exception|denied|not found|cannot|can't|refused|rejected|aborted|segmentation fault|timed out/i;

export type ErrorLine = {
  /** the line as shown: tidied, and cut to a window around the mark when it is long */
  line: string;
  /** the part of `line` to circle; "" when nothing in it says what went wrong */
  mark: string;
  /** how it was found */
  by: "code" | "words" | "last";
};

function codesIn(line: string): string[] {
  return [...line.matchAll(CODE)].map((m) => m[1]!).filter((c) => !NOT_CODES.has(c));
}

/** The line cut to SHOW_CHARS, keeping the mark in view. */
function windowed(line: string, mark: string): string {
  if (line.length <= SHOW_CHARS) return line;
  const at = mark ? line.indexOf(mark) : -1;
  if (at < 0) return line.slice(0, SHOW_CHARS - 1).trimEnd() + "…";
  const from = Math.max(0, Math.min(at - 40, line.length - SHOW_CHARS));
  const to = Math.min(line.length, from + SHOW_CHARS);
  return (from > 0 ? "…" : "") + line.slice(from, to).trim() + (to < line.length ? "…" : "");
}

function markIn(line: string): string {
  for (const re of PHRASES) {
    const m = re.exec(line);
    if (m) return m[0];
  }
  return "";
}

/**
 * The one line of a failed command's output that wat circles while it waits: the first line with
 * an error code (EADDRINUSE, ENOENT, E404, ERR_...; codes a wrapper adds after the fact, like
 * ELIFECYCLE, only when there is nothing else), else the first line that reads as a failure, else
 * the last line. Read from the redacted output the model is sent, never from anything else.
 */
export function errorLine(output: string | null | undefined): ErrorLine | null {
  const lines = outputLines(output);
  if (!lines.length) return null;
  const quiet = lines.filter((l) => !NOISE.test(l));
  // A code: errno-style before ERR_ ones, a wrapper's only as a last resort.
  for (const want of [(c: string) => c.startsWith("E") && !c.startsWith("ERR_") && !WRAPPER_CODE.test(c), (c: string) => !WRAPPER_CODE.test(c)]) {
    for (const line of quiet) {
      const code = codesIn(line).find(want);
      if (code) return { line: windowed(line, code), mark: code, by: "code" };
    }
  }
  const failing = quiet.find((l) => FAILURE_LINE.test(l));
  if (failing) {
    const mark = markIn(failing);
    return { line: windowed(failing, mark), mark, by: "words" };
  }
  for (const line of lines) {
    const code = codesIn(line)[0];
    if (code) return { line: windowed(line, code), mark: code, by: "code" };
  }
  const last = lines[lines.length - 1]!;
  return { line: windowed(last, ""), mark: last.length <= 48 ? last : "", by: "last" };
}

/* ---- What a question is most likely about ---------------------------------------------- */

export type Intent = "disk" | "trash" | "folder" | "folderSize" | "ports" | "port" | "branches" | "undo" | "standup" | "media" | "docker";

const INTENTS: [Intent, RegExp][] = [
  ["disk", /\b(?:disk|storage|space|node_modules|caches?|bloat(?:ed)?|gigs?|eating)\b/i],
  ["ports", /\b(?:ports?|running|servers?|listening|localhost|processes)\b/i],
  ["branches", /\bbranch(?:es)?\b/i],
  ["undo", /\b(?:undo|uncommit|revert|amend)\b|\bcommitted\b.*\b(?:\.env|secret|key|mistake|wrong)\b/i],
  ["standup", /\b(?:yesterday|standup|stand-up|last (?:week|friday|workday))\b|\bwhat did i (?:do|work|ship)\b/i],
  ["media", /\b(?:gif|mov|mp4|m4v|mkv|webm|video|recording|screencast)\b/i],
  ["docker", /\b(?:docker|containers?)\b/i],
];
/** One port, named: "kill whatever is on 5173", "why is port 4321 busy". */
const ONE_PORT = /\b(?:port|on|kill|stop|free)\b[^\d\n]{0,24}\b(\d{3,5})\b(?![-/.]\d)|(?:localhost|127\.0\.0\.1|0\.0\.0\.0)?:(\d{3,5})\b/i;

/** A port number a person could mean (not a year in a sentence, not 0). */
function portNumber(s: string | undefined): number | null {
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

/** The port a question names, if it names one. */
export function questionPort(question: string | null | undefined): number | null {
  const m = question ? ONE_PORT.exec(question) : null;
  return m ? portNumber(m[1] ?? m[2]) : null;
}

/**
 * What a question is about, when that is plain: exactly one kind of screen fits it. Two at once
 * ("free disk space and delete merged branches") or none ("clean up") is not plain: null.
 */
export function intentOf(question: string | null | undefined): Intent | null {
  const q = (question ?? "").trim();
  if (!q) return null;
  // File questions are more specific than the broad disk/storage words they may contain.
  if (/\btrash\b/i.test(q)) return "trash";
  if (/\b(?:where(?:'s| is)?|find|locate)\b.*\bfolder\b|\bfolder\s+(?:called|named)\b/i.test(q)) return "folder";
  if (/\b(?:how big|what(?:'s| is)\s+(?:the\s+)?size|taking space|space in)\b/i.test(q) || /\bhow big\s+(?:is\s+)?(?:~|\/|this folder)/i.test(q)) return "folderSize";
  const hits = INTENTS.filter(([, re]) => re.test(q)).map(([i]) => i);
  if (questionPort(q) !== null) {
    // One named port is its own screen; asking about it may say "running" or "server" too.
    const rest = hits.filter((h) => h !== "ports");
    return rest.length ? null : "port";
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** The port a failure is about: the line that says it is in use, then where it says which port. */
export function errorPort(output: string | null | undefined): number | null {
  const lines = outputLines(output);
  const inUse = lines.find((l) => /EADDRINUSE|address already in use|is already in use|port \d{2,5} is (?:busy|taken|in use)/i.test(l));
  if (!inUse) return null;
  const m = /\bport:? (\d{2,5})\b/i.exec(inUse) ?? /:(\d{2,5})\s*$/.exec(inUse) ?? /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|::):(\d{2,5})\b/.exec(inUse);
  if (m) return portNumber(m[1]);
  // node prints the port on its own line further down ("  port: 3000")
  for (const l of lines) {
    const p = /^port:? (\d{2,5}),?$/i.exec(l);
    if (p) return portNumber(p[1]);
  }
  return null;
}

/* ---- The first frame ------------------------------------------------------------------- */

type Last = { cmd: string | null; exit: number | null; output: string | null };

export type FirstFrame =
  /** a command failed: its line, if any output was captured */
  | { kind: "failure"; cmd: string; exit: number; error: ErrorLine | null; port: number | null; output?: string | null }
  /** `wat <question>`: the question, and the screen it most likely gets */
  | { kind: "question"; question: string; intent: Intent | null; port: number | null }
  /** a bare `wat` with nothing failing: the machine today */
  | { kind: "home" };

/**
 * What the panel can draw before the model has written anything. A failure is what the header
 * already calls one: no question, a command, a non-zero exit.
 */
export function firstFrameOf(question: string | null | undefined, last: Last | null | undefined): FirstFrame | null {
  const q = (question ?? "").trim();
  if (q) return { kind: "question", question: q, intent: intentOf(q), port: questionPort(q) };
  if (!last) return null;
  if (last.cmd && last.exit) return { kind: "failure", cmd: last.cmd, exit: last.exit, error: errorLine(last.output), port: errorPort(last.output), output: last.output };
  return { kind: "home" };
}

/* ---- What wat looks up while the model thinks ------------------------------------------ */

/** A bare npm package name (scoped or not): never a path, so it can only name a folder in node_modules. */
const PACKAGE_NAME = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*$/i;

/**
 * The package a failure says it can't find ("Cannot find module 'dotenv'", "Cannot find package
 * 'zod' imported from …", "Module not found: Can't resolve 'react-dom'"), as its package name
 * (`lodash/fp` is lodash). Relative and absolute imports and Node's own modules are not packages.
 */
export function missingModule(output: string | null | undefined): string | null {
  const m = /Cannot find (?:module|package) ['"]([^'"\s]+)['"]|Can't resolve ['"]([^'"\s]+)['"]|Failed to resolve import ['"]([^'"\s]+)['"]/.exec(outputLines(output).join("\n"));
  const spec = m?.[1] ?? m?.[2] ?? m?.[3];
  if (!spec || /^(?:\.|\/|[a-z]:\\|node:)/i.test(spec)) return null;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  return PACKAGE_NAME.test(name) && name.length <= 214 ? name : null;
}

/**
 * The script a shell wouldn't run ("zsh: permission denied: ./scripts/deploy.sh", bash's
 * "./deploy.sh: Permission denied"), as an absolute path under the folder it was run in. Anything
 * that leaves that folder is not looked at.
 */
export function deniedScript(output: string | null | undefined, cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  const text = outputLines(output).join("\n");
  const m = /(?:zsh|bash|sh|fish): (?:permission denied|Permission denied): (\S+)/.exec(text) ?? /^(?:(?:zsh|bash|sh): )?(?:line \d+: )?(\.{0,2}\/?[\w./-]+): Permission denied$/m.exec(text);
  const file = m?.[1];
  if (!file || file.includes("..") || !/[\w-]/.test(file)) return null;
  const base = cwd.replace(/\/+$/, "");
  const abs = file.startsWith("/") ? file : `${base}/${file.replace(/^\.\//, "")}`;
  return abs.startsWith(`${base}/`) ? abs : null;
}

/** What wat looked at on the disk itself, for the first frame: a package's folder, a script's mode. */
export type Look =
  /** `installed`: node_modules has it (walking up, as Node does); `listed`: package.json names it (null: no package.json) */
  | { kind: "module"; name: string; installed: boolean; listed: boolean | null }
  /** the script's permission bits (0o644) */
  | { kind: "mode"; path: string; mode: number };

/** One thing read on the machine while the model thinks: a read the screen will make, out or back. */
export type ReadNote = { tool: string; args: Record<string, unknown>; out?: unknown; error?: string };

/** A line the first frame writes: plain words and mono bits (a port, a pid, a version). */
export type Part = string | { code: string };
export type FoundLine = { key: string; parts: Part[]; tone?: "bad" | "ok" };
/** A read still out: the line it will become, in pencil ("Who's on :3000"). */
export type FoundRow = FoundLine & { pending?: boolean };

const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const exe = (command: string) => (command.trim().split(/\s+/)[0] ?? "").split("/").pop() ?? "";
const fileName = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
function size(bytes: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < u.length - 1) (v /= 1000), i++;
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const version = (v: string) => v.replace(/^v/, "");

/** The line a read becomes, in the frame's terms; null when it says nothing worth a line here. */
function lineOf(frame: FirstFrame, r: ReadNote, project: string): FoundLine | null {
  const out = o(r.out);
  const key = `${r.tool}:${JSON.stringify(r.args)}`;
  switch (r.tool) {
    case "port_owner": {
      const port = n(out.port) || n(r.args.port);
      if (out.free === true) return { key, parts: [{ code: `:${port}` }, " is free now"], tone: "ok" };
      const name = exe(s(out.command));
      const who = out.isDocker === true ? `${s(out.project) || "A container"} (Docker)` : s(out.project) || name || "Something";
      const what = [name && name !== who ? name : "", n(out.pid) ? `pid ${n(out.pid)}` : ""].filter(Boolean).join(" · ");
      return { key, parts: [who, ...(what && out.isDocker !== true ? [" (", { code: what }, ")"] : []), " is on ", { code: `:${port}` }], tone: frame.kind === "failure" ? "bad" : undefined };
    }
    case "toolchain": {
      const node = o(out.node);
      const pm = o(out.packageManager);
      const installed = version(s(node.installed));
      const required = s(node.required);
      const managers = Array.isArray(out.versionManagers) ? out.versionManagers.map(s).filter(Boolean) : [];
      const failure = frame.kind === "failure" ? frame : null;
      if (failure && missingModule(failure.output ?? null)) {
        const name = s(pm.name);
        return name ? { key, parts: [project ? `${project} uses ` : "Uses ", { code: name }, ...(s(pm.lockfile) ? [" (", { code: s(pm.lockfile) }, ")"] : [])] } : null;
      }
      const aboutNode = !!failure && NODE_WORDS.test(failure.output ?? "");
      if (!installed) return aboutNode || node.satisfies === false ? { key, parts: ["No ", { code: "node" }, " on the PATH here"], tone: "bad" } : null;
      if (node.satisfies === false && required) return { key, parts: ["Node ", { code: installed }, " here; ", project || "this", " needs ", { code: required }], tone: "bad" };
      if (!aboutNode) return null;
      const tail: Part[] = managers.length ? ["; ", { code: managers.join(", ") }, managers.length === 1 ? " is installed" : " are installed"] : ["; no version manager here"];
      return { key, parts: ["Node ", { code: installed }, " here", ...(required ? [", ", project || "this", " needs ", { code: required }] : []), ...tail] };
    }
    case "docker_summary":
      return out.running === false ? { key, parts: ["Docker isn't running here"], tone: "bad" } : out.running === true ? { key, parts: ["Docker is running here"], tone: "ok" } : null;
    case "git_status": {
      const branch = s(out.branch);
      const up = s(out.upstream);
      if (!branch || !up) return null;
      const ahead = n(out.ahead);
      const behind = n(out.behind);
      return { key, parts: [{ code: branch }, ` has ${plural(ahead, "commit")} not on `, { code: up }, behind ? `, which has ${behind} new` : ""] };
    }
    case "disk_junk": {
      const items = Array.isArray(out.items) ? out.items : [];
      return items.length ? { key, parts: [{ code: size(n(out.totalBytes)) }, ` in ${plural(items.length, "folder")} of build output and caches`] } : { key, parts: ["No build output or caches to clear"], tone: "ok" };
    }
    case "trash_list": {
      const count = n(out.count);
      return { key, parts: [count ? `${plural(count, "thing")} in the Trash, ${size(n(out.totalBytes))}` : "The Trash is empty"] };
    }
    case "folder_find": {
      const matches = Array.isArray(out.matches) ? out.matches : [];
      return { key, parts: [matches.length ? `${plural(matches.length, "folder")} found` : "No folder by that name"] };
    }
    case "folder_size":
      return { key, parts: [{ code: size(n(out.bytes)) }, ` in `, { code: fileName(s(out.path) || s(r.args.path)) }, out.partial === true ? " (partial)" : ""] };
    case "ports_list": {
      const ports = (Array.isArray(out.ports) ? out.ports : []).map((p) => n(o(p).port)).filter(Boolean).sort((a, b) => a - b);
      if (!ports.length) return { key, parts: ["No dev servers running"] };
      const shown = ports.slice(0, 4).map((p) => `:${p}`).join(" ");
      return { key, parts: [`${plural(ports.length, "server")} on `, { code: shown + (ports.length > 4 ? " …" : "") }] };
    }
    case "git_branches": {
      const list = (Array.isArray(out.branches) ? out.branches : []).map(o).filter((b) => b.isDefault !== true && b.current !== true);
      const merged = list.filter((b) => b.merged === true).length;
      const repos = new Set(list.map((b) => s(b.repo))).size;
      if (r.args.mergedOnly === true) return { key, parts: [merged ? `${plural(merged, "merged branch", "merged branches")} to tidy` : "No merged branches to tidy", merged && repos > 1 ? ` in ${repos} repos` : ""] };
      return { key, parts: [`${plural(list.length, "branch", "branches")}`, repos > 1 ? ` in ${repos} repos` : "", `, ${merged} merged`] };
    }
    case "git_log": {
      const c = o((Array.isArray(out.commits) ? out.commits : [])[0]);
      if (!s(c.subject)) return null;
      const secrets = (Array.isArray(c.files) ? c.files : []).map(o).filter((f) => f.secret === true).map((f) => fileName(s(f.path)));
      return { key, parts: ["Last commit “", s(c.subject), "”, ", c.pushed === true ? "pushed" : "not pushed", ...(secrets.length ? [", with ", { code: secrets.slice(0, 2).join(", ") }] : [])], tone: secrets.length ? "bad" : undefined };
    }
    case "commits_since": {
      const repos = Array.isArray(out.repos) ? out.repos.map(o).filter((x) => Array.isArray(x.commits) && x.commits.length) : [];
      const total = n(out.total);
      return { key, parts: [total ? `${plural(total, "commit")} since ${s(r.args.since)}` : `No commits since ${s(r.args.since)}`, repos.length > 1 ? ` in ${repos.length} repos` : ""] };
    }
    case "media_probe":
      if (out.exists !== true) return { key, parts: [{ code: fileName(s(r.args.path)) }, " isn't there"], tone: "bad" };
      return { key, parts: [{ code: fileName(s(out.path)) }, ": ", { code: `${mmss(n(out.durationSec))}, ${n(out.width)}×${n(out.height)}, ${size(n(out.bytes))}` }] };
  }
  return null;
}
const NODE_WORDS = /\b(?:engines?|unsupported engine|node(?:\.js)? (?:version|v?\d+)|requires node|EBADENGINE|ERR_REQUIRE_ESM|SyntaxError: Unexpected token)\b/i;

/** The line a read will become while it is still out: what it is looking at, in pencil. */
function pendingOf(frame: FirstFrame, r: ReadNote): FoundRow | null {
  const key = `${r.tool}:${JSON.stringify(r.args)}`;
  switch (r.tool) {
    case "port_owner": return { key, parts: ["Who's on ", { code: `:${n(r.args.port)}` }], pending: true };
    case "toolchain": {
      // only where its answer will be a line (lineOf): a failure about Node, or a missing package
      const out = frame.kind === "failure" ? frame.output ?? "" : "";
      return NODE_WORDS.test(out) || missingModule(out) ? { key, parts: [missingModule(out) ? "The package manager" : "The Node here"], pending: true } : null;
    }
    case "docker_summary": return { key, parts: ["Docker"], pending: true };
    case "disk_junk": return { key, parts: ["Build output and caches"], pending: true };
    case "trash_list": return { key, parts: ["The Trash"], pending: true };
    case "folder_find": return { key, parts: ["Matching folders"], pending: true };
    case "folder_size": return { key, parts: [{ code: fileName(s(r.args.path)) }, " size"], pending: true };
    case "ports_list": return { key, parts: ["What's listening"], pending: true };
    case "git_branches": return { key, parts: ["Branches"], pending: true };
    case "git_log": return { key, parts: ["Recent commits"], pending: true };
    case "git_status": return { key, parts: ["The branch and its upstream"], pending: true };
    case "commits_since": return { key, parts: [`Commits since ${s(r.args.since)}`], pending: true };
    case "media_probe": return { key, parts: [{ code: fileName(s(r.args.path)) }], pending: true };
  }
  return null;
}

function lookLine(l: Look): FoundLine | null {
  if (l.kind === "module") {
    if (l.installed) return null;
    return { key: `module:${l.name}`, parts: [{ code: l.name }, " isn't in node_modules", l.listed === true ? "; package.json lists it" : l.listed === false ? " or package.json" : ""], tone: "bad" };
  }
  const bits = (l.mode & 0o777).toString(8).padStart(3, "0");
  const runs = (l.mode & 0o100) !== 0;
  return { key: `mode:${l.path}`, parts: [{ code: fileName(l.path) }, runs ? ` can run (mode ${bits})` : ` has no run bit (mode ${bits})`], tone: runs ? undefined : "bad" };
}

/**
 * What the first frame says wat found on the machine, from the reads it started and what it looked
 * at itself: true lines only (a read that failed says nothing), at most `max`. Reads still out are
 * pencil rows, so the frame doesn't move when they land. Lines are in the order the reads were
 * planned (the fix's own first: who holds the port, then the toolchain).
 */
export function foundRows(frame: FirstFrame | null, reads: readonly ReadNote[], looks: readonly Look[], project = "", max = 3): FoundRow[] {
  if (!frame) return [];
  const rows: FoundRow[] = [];
  for (const l of looks) {
    const line = lookLine(l);
    if (line) rows.push(line);
  }
  for (const r of reads) {
    if (r.error) continue;
    const row = r.out === undefined ? pendingOf(frame, r) : lineOf(frame, r, project);
    if (row) rows.push(row);
  }
  return rows.slice(0, max);
}
