/** Builds the redacted context the model sees from what the CLI sent plus cheap project facts. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact, redactDeep } from "@wat/tools/redact";
import { lastWorkday, localDate, type WatContext } from "@wat/library";
import { splitRerun, type ToolImpls } from "@wat/tools/specs";

export type CliContext = {
  historyId: string | null; cmd: string | null; exit: number | null; cwd: string; output: string | null;
  outputSource: WatContext["last"]["outputSource"]; tty: string | null; tmuxPane: string | null; term: string | null; at: string;
};

const MEDIA = /\.(mov|mp4|mkv|webm|gif|m4v)$/i;

function nearestPackage(cwd: string): { dir: string; json: Record<string, unknown> } | null {
  let dir = cwd;
  for (let i = 0; i < 6; i++) {
    try {
      return { dir, json: JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) };
    } catch {
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return null;
}

const tail = (s: string, lines = 80, bytes = 6000) => s.split("\n").slice(-lines).join("\n").slice(-bytes);
const quiet = async <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/**
 * Where the failed command did its work: the shell records the folder it was typed in, and a
 * `cd ~/code/api && npm start` worked in ~/code/api (its project and repo are the ones to read).
 */
export function workDir(cmd: string | null, typedIn: string, home = os.homedir()): string {
  const to = cmd ? splitRerun(cmd).cd : null;
  if (!to) return typedIn;
  const dir = to === "~" ? home : to.startsWith("~/") ? path.join(home, to.slice(2)) : path.resolve(typedIn, to);
  try {
    return fs.statSync(dir).isDirectory() ? dir : typedIn;
  } catch {
    return typedIn;
  }
}

/** Dev servers that take their port from PORT when the script names none, and ones that never do. */
const READS_PORT = /(?:^|[\s/])(?:next|react-scripts|nuxt|nuxi|rails|remix-serve)(?:\s|$)/;
const IGNORES_PORT = /(?:^|[\s/])(?:vite|astro|ng|parcel|webpack-dev-server|gatsby|django-admin|manage\.py)(?:\s|$)/;
/** A script that starts a file with Node (or Bun, tsx, nodemon): the file it starts. */
const RUNS_FILE = /(?:^|\s)(?:node|bun|tsx|ts-node|nodemon)\s+(?:\S+\s+)*?([\w./-]+\.(?:[cm]?js|[cm]?ts))(?:\s|$)/;

/**
 * Whether the project's dev server takes its port from PORT, so `PORT=3001 npm run dev` moves it.
 * Worked out here, from the dev (or start) script and, for a script that starts a file, that file:
 * only the yes or no is sent, never the file. null: can't tell.
 */
export function portFromEnv(dir: string, scripts: Record<string, string> | null): boolean | null {
  const run = scripts?.dev ?? scripts?.start;
  if (!run) return null;
  // a port written into the script, or PORT set by the script itself: PORT from outside is lost
  if (/(?:^|\s)(?:--port|-p)(?:\s+|=)\d+/.test(run) || /(?:^|\s)PORT=\S/.test(run)) return false;
  if (READS_PORT.test(run)) return true;
  if (IGNORES_PORT.test(run)) return false;
  const file = RUNS_FILE.exec(run)?.[1];
  if (!file) return null;
  try {
    const at = path.resolve(dir, file);
    if (!at.startsWith(dir + path.sep) || fs.statSync(at).size > 512_000) return null;
    const src = fs.readFileSync(at, "utf8");
    if (/\benv\.PORT\b|\benv\[["']PORT["']\]/.test(src)) return true;
    if (/\.listen\(\s*\d{2,5}\b/.test(src)) return false;
  } catch {
    /* unreadable: can't tell */
  }
  return null;
}

export async function buildContext(question: string | null, cli: CliContext, tools: ToolImpls): Promise<WatContext> {
  const cwd = workDir(cli.cmd, cli.cwd || os.homedir());
  const pkg = nearestPackage(cwd);
  const [tc, status] = await Promise.all([pkg ? quiet(tools.toolchain({ cwd })) : null, quiet(tools.git_status({ repo: cwd }))]);
  const log = status ? await quiet(tools.git_log({ repo: status.repo, n: 1 })) : null;
  const head = log?.commits[0];
  let mediaFiles: string[] = [];
  try {
    mediaFiles = fs.readdirSync(cwd).filter((f) => MEDIA.test(f)).slice(0, 12);
  } catch {
    /* unreadable cwd: no media hints */
  }
  const scripts = pkg?.json.scripts && typeof pkg.json.scripts === "object" ? (pkg.json.scripts as Record<string, string>) : null;
  // Every string is redacted once more on the way out, the git and project facts included: a commit
  // subject, a branch or a package name can carry a token as easily as the terminal output can.
  return redactDeep<WatContext>({
    question: question ? redact(question).text : null,
    last: {
      historyId: cli.historyId,
      cmd: cli.cmd ? redact(cli.cmd).text : null,
      exit: cli.exit,
      cwd,
      output: cli.output ? redact(tail(cli.output)).text : null,
      outputSource: cli.outputSource,
      secondsAgo: cli.at ? Math.max(0, Math.round((Date.now() - Date.parse(cli.at)) / 1000)) : null,
    },
    project: pkg
      ? {
          name: typeof pkg.json.name === "string" ? pkg.json.name : path.basename(pkg.dir),
          scripts: scripts ? Object.fromEntries(Object.entries(scripts).slice(0, 12).map(([k, v]) => [k, redact(String(v)).text])) : null,
          enginesNode: (pkg.json.engines as { node?: string } | undefined)?.node ?? null,
          nodeVersion: tc?.node.installed || null,
          packageManager: tc?.packageManager.name || null,
          // the version managers installed here (nvm, fnm, volta, asdf): only those can be offered
          versionManagers: tc ? tc.versionManagers.slice(0, 6) : null,
          portFromEnv: portFromEnv(pkg.dir, scripts),
        }
      : null,
    git: status
      ? {
          repo: status.repo, branch: status.branch, upstream: status.upstream || null, ahead: status.ahead, behind: status.behind,
          lastCommit: head ? { subject: head.subject, pushed: head.pushed, secretFiles: head.files.filter((f) => f.secret).map((f) => f.path) } : null,
        }
      : null,
    mediaFiles,
    os: `${os.type() === "Darwin" ? "macOS" : os.type()} ${os.release()}`,
    home: os.homedir(),
    today: localDate(new Date()),
    lastWorkday: lastWorkday(),
  });
}
