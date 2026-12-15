/**
 * The folder a `git clone` typed in wat's terminal made, read from the command line alone.
 *
 * After a clone ends well, wat reads the new folder for what it runs on its own (folder_autoruns)
 * and, when it finds something, the duck stands beside the clone. This says which folder that is,
 * the way git and gh name it: the last part of the address without `.git`, or the folder given.
 * A line it can't be sure of (a variable, a glob, a `cd` it can't follow, a clone with no files
 * checked out) gives null, and nothing is read.
 *
 * (Rules only: no Electron and no disk here. index.ts does the read.)
 */
import path from "node:path";

/** git clone's options that take the next word as their value. */
const TAKES = new Set([
  "-o", "--origin", "-b", "--branch", "-u", "--upload-pack", "--reference", "--reference-if-able", "--separate-git-dir", "--depth",
  "--shallow-since", "--shallow-exclude", "-j", "--jobs", "--template", "-c", "--config", "--filter", "--server-option", "--bundle-uri", "--ref-format",
]);
/** Clones that leave no files to read: nothing in them can run from the folder. */
const NO_FILES = new Set(["--bare", "--mirror", "-n", "--no-checkout"]);
/** Words in front of a command that don't change what it is. */
const PREFIXES = new Set(["command", "noglob", "time", "nice", "nohup", "env"]);

/** A command line in words, with simple quotes taken off. null: something in it the shell would expand. */
export function words(line: string): string[] | null {
  const out: string[] = [];
  let cur = "";
  let started = false;
  let q: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === q) q = null;
      else if (q === '"' && (c === "$" || c === "`" || c === "\\")) return null;
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      started = true;
    } else if (/\s/.test(c)) {
      if (started) out.push(cur);
      cur = "";
      started = false;
    } else if ("$`\\*?[]{}()<>|&;!".includes(c)) return null;
    else {
      cur += c;
      started = true;
    }
  }
  if (q) return null;
  if (started) out.push(cur);
  return out;
}

/** The folder name git gives a clone of `url`: its last part, without `.git` (git's "humanish" name). */
export function cloneName(url: string): string | null {
  let s = url.replace(/[/\\]+$/, "");
  s = s.replace(/[/\\]\.git$/, "").replace(/\.(?:git|bundle)$/, "");
  const name = s.slice(Math.max(s.lastIndexOf("/"), s.lastIndexOf(":"), s.lastIndexOf("\\")) + 1);
  return name && name !== "." && name !== ".." ? name : null;
}

const home = (p: string, homeDir: string) => (p === "~" ? homeDir : p.startsWith("~/") ? path.join(homeDir, p.slice(2)) : p);

/** One command's words → the folder it clones into, relative to where it ran. undefined: not a clone. null: a clone, but which folder (or whether it has files) can't be told. */
function cloneOf(ws: string[], cwd: string, homeDir: string): string | null | undefined {
  let i = 0;
  while (i < ws.length && (PREFIXES.has(ws[i]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i]!))) i++;
  const prog = ws[i] ?? "";
  const name = prog.slice(prog.lastIndexOf("/") + 1);
  if (name === "gh") {
    if (ws[i + 1] !== "repo" || ws[i + 2] !== "clone") return undefined;
    const rest = ws.slice(i + 3);
    const dash = rest.indexOf("--");
    const own = dash >= 0 ? rest.slice(0, dash) : rest;
    const extra = dash >= 0 ? rest.slice(dash + 1) : [];
    if (extra.some((w) => NO_FILES.has(w))) return null;
    const plain = own.filter((w) => !w.startsWith("-"));
    if (plain.length !== own.length) return null;
    const [repo, dir] = plain;
    if (!repo) return null;
    const folder = dir ?? cloneName(repo);
    return folder ? path.resolve(cwd, home(folder, homeDir)) : null;
  }
  if (name !== "git") return undefined;
  // git's own options before the verb: -C moves where it runs, -c sets a value
  let base = cwd;
  i++;
  while (i < ws.length && ws[i]!.startsWith("-")) {
    const w = ws[i]!;
    if (w === "-C") {
      const to = ws[i + 1];
      if (!to) return null;
      base = path.resolve(base, home(to, homeDir));
      i += 2;
    } else if (w === "-c") i += 2;
    else i++;
  }
  if (ws[i] !== "clone") return undefined;
  const plain: string[] = [];
  for (let j = i + 1; j < ws.length; j++) {
    const w = ws[j]!;
    if (w === "--") {
      plain.push(...ws.slice(j + 1));
      break;
    }
    if (NO_FILES.has(w)) return null;
    if (TAKES.has(w)) j++;
    else if (!w.startsWith("-")) plain.push(w);
  }
  const [url, dir] = plain;
  if (!url || plain.length > 2) return null;
  const folder = dir ?? cloneName(url);
  return folder ? path.resolve(base, home(folder, homeDir)) : null;
}

/**
 * The folder a command line cloned into, as an absolute path; null when it isn't a clone or the
 * folder can't be told for sure. `cwd`: the folder the line ran in. A `cd` before the clone in the
 * same line (`cd ~/code && git clone …`) is followed when it names a plain folder.
 */
export function clonedFolder(line: string, cwd: string, homeDir: string): string | null {
  if (!line || line.length > 4096 || !path.isAbsolute(cwd)) return null;
  let at = cwd;
  for (const part of line.split(/\s*(?:&&|;)\s*/)) {
    const ws = words(part.trim());
    if (!ws || !ws.length) return null;
    if (ws[0] === "cd") {
      if (ws.length !== 2 || ws[1] === "-") return null;
      at = path.resolve(at, home(ws[1]!, homeDir));
      continue;
    }
    const got = cloneOf(ws, at, homeDir);
    if (got !== undefined) return got;
  }
  return null;
}
