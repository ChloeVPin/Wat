/**
 * What keeps a repo's own programs from running while wat reads it.
 *
 * git starts a program that a repo's config names when it looks at the work tree: `core.fsmonitor`,
 * and the clean or smudge filter that a `.gitattributes` line asks for (`git status` runs both). A
 * fresh clone carries neither, since `.git/config` isn't cloned, but a folder someone hands you can.
 * So every git call wat makes turns fsmonitor off, and blanks each filter named in the repo's own
 * config (`.git/config` and the files it includes). git-lfs's own filters stay, written the way
 * `git lfs install --local` writes them: they run the user's own git-lfs, and blanking them would
 * make every LFS file look changed. Filters set in the user's own global config are left alone.
 */
import { run } from "./exec.ts";

/** git-lfs's filter commands, with no shell metacharacters (git runs a filter through the shell). */
const LFS = /^git-lfs (clean|smudge|filter-process)(?: [-\w%]+)*$/;
const FILTER_KEY = /^filter\.(.+)\.(clean|smudge|process)$/i;
const KEEP_MS = 10_000;
const seen = new Map<string, { at: number; args: Promise<string[]> }>();

/** The `-c` settings for a git call in `dir`: fsmonitor off, and the repo's own filters blanked. Read once per repo every 10 s. */
export function quietGit(dir: string): Promise<string[]> {
  const hit = seen.get(dir);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.args;
  // Reading config runs nothing: it only reads files (and the files they include)
  const args = run("git", ["-C", dir, "config", "--local", "--includes", "-z", "--get-regexp", "^filter\\."], {
    timeout: 3_000,
    env: { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
  }).then((r) => ["-c", "core.fsmonitor=false", ...(r.ok ? blankFilters(r.stdout) : [])]);
  seen.set(dir, { at: Date.now(), args });
  if (seen.size > 200) seen.delete(seen.keys().next().value!);
  return args;
}

/** From `git config -z --get-regexp ^filter\.` output: `-c` settings that blank each filter command, except git-lfs's own. */
export function blankFilters(z: string): string[] {
  const out: string[] = [];
  const drivers = new Set<string>();
  for (const entry of z.split("\0")) {
    const nl = entry.indexOf("\n");
    const key = nl < 0 ? entry : entry.slice(0, nl);
    const value = nl < 0 ? "" : entry.slice(nl + 1);
    const m = FILTER_KEY.exec(key);
    if (!m || LFS.test(value.trim())) continue;
    out.push("-c", `filter.${m[1]}.${m[2]!.toLowerCase()}=`);
    drivers.add(m[1]!);
  }
  // A required filter with no command would stop git, so none of the blanked ones is required
  for (const d of drivers) out.push("-c", `filter.${d}.required=false`);
  return out;
}

/** Forget what was read about each repo (tests). */
export function forgetQuietGit(): void {
  seen.clear();
}
