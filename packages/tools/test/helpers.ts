import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type Sandbox = { base: string; home: string; watHome: string; root: string };

/** Every sandbox made in this test file; test/setup.ts removes them when the file is done. */
export const sandboxes: string[] = [];

/**
 * A throwaway machine: temp HOME, WAT_HOME and one code root. Nothing a test does can
 * reach the real home directory, Trash or git config.
 */
export function sandbox(): Sandbox {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "wat-test-")));
  sandboxes.push(base);
  const home = path.join(base, "home");
  const watHome = path.join(home, ".wat");
  const root = path.join(home, "code");
  for (const d of [home, watHome, root]) mkdirSync(d, { recursive: true });
  process.env.HOME = home;
  process.env.WAT_HOME = watHome;
  process.env.WAT_ROOTS = root;
  delete process.env.XDG_DATA_HOME;
  delete process.env.TMUX;
  delete process.env.TMUX_PANE;
  process.env.GIT_CONFIG_GLOBAL = path.join(base, "gitconfig");
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, "[user]\n\tname = Test User\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[advice]\n\tdetachedHead = false\n");
  return { base, home, watHome, root };
}

export function sh(cwd: string, cmd: string, ...args: string[]): string {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\s+$/, "");
}

export function write(file: string, content = ""): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

let counter = 0;
/** New repo under `parent` with one commit ("first") on main. */
export function makeRepo(parent: string, name = `repo${++counter}`): string {
  const repo = path.join(parent, name);
  mkdirSync(repo, { recursive: true });
  sh(repo, "git", "init", "-q", "-b", "main");
  write(path.join(repo, "README.md"), "# hi\n");
  sh(repo, "git", "add", "-A");
  sh(repo, "git", "commit", "-q", "-m", "first");
  return repo;
}

export function commit(repo: string, file: string, content: string, message: string): string {
  write(path.join(repo, file), content);
  sh(repo, "git", "add", "-A");
  sh(repo, "git", "commit", "-q", "-m", message);
  return sh(repo, "git", "rev-parse", "HEAD");
}
