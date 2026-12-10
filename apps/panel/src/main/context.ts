/** Builds the redacted context the model sees from what the CLI sent plus cheap project facts. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact, redactDeep } from "@wat/tools/redact";
import { lastWorkday, localDate, type WatContext } from "@wat/library";
import type { ToolImpls } from "@wat/tools/specs";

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

export async function buildContext(question: string | null, cli: CliContext, tools: ToolImpls): Promise<WatContext> {
  const cwd = cli.cwd || os.homedir();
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
