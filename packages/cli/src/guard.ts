/**
 * `wat guard`: wat asks the person before a coding agent runs something risky.
 *
 *   wat guard -- <command…>          exit 0: go ahead. 2: the person said no (why is on stderr).
 *                                    3: wat couldn't ask (not running, no answer): ask them yourself.
 *   wat guard hook <agent>           that agent's hook before a shell command: reads its JSON on
 *                                    stdin, prints its answer in that agent's own format
 *   wat guard install <agent>        put that hook in the agent's config file (shows the JSON, asks first)
 *   wat guard uninstall <agent>      take it out again
 *
 *   <agent>: claude (Claude Code), codex, copilot, gemini, cursor (packages/tools/src/agent-hooks.ts)
 *
 * A command that isn't risky (packages/tools/src/risk.ts says which are) is answered here, at once,
 * without the app: exit 0 and nothing printed. wat never allows on its own: only a click on Allow
 * in the panel is "allow". Anything else that goes wrong hands the question back.
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { classify } from "../../tools/src/risk.ts";
import { guardUnanswered, type GuardAnswer } from "../../tools/src/risk-view.ts";
import { AGENT_HOOKS, AGENT_IDS, isAgentId, type AgentId } from "../../tools/src/agent-hooks.ts";
import { guardPlan, hookFile, installGuard, shellQuote, uninstallGuard, type Scope } from "../../tools/src/node/agent-settings.ts";
import { probeApp, request } from "./client.ts";

type Env = Record<string, string | undefined>;

export type GuardArgs =
  | { kind: "check"; command: string }
  | { kind: "hook"; agent: AgentId }
  | { kind: "install" | "uninstall"; agent: AgentId; scope: Scope; yes: boolean };

export const GUARD_USAGE = `usage: wat guard -- <command…>  |  wat guard install <agent> [--project] [--yes]  |  wat guard uninstall <agent> [--project] [--yes]   (agent: ${AGENT_IDS.join(", ")})`;

export function parseGuardArgs(rest: string[]): GuardArgs | null {
  if (rest[0] === "--") {
    const words = rest.slice(1);
    if (!words.length) return null;
    // one argument is a whole command line; several are its words, as a shell would have passed them
    return { kind: "check", command: words.length === 1 ? words[0]! : words.map((w) => (/^[\w@%+=:,./~-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(" ") };
  }
  const agent = rest[1];
  if (rest[0] === "hook" && isAgentId(agent) && rest.length === 2) return { kind: "hook", agent };
  if ((rest[0] === "install" || rest[0] === "uninstall") && isAgentId(agent)) {
    const flags = rest.slice(2);
    if (flags.some((f) => f !== "--project" && f !== "--yes" && f !== "-y")) return null;
    return { kind: rest[0], agent, scope: flags.includes("--project") ? "project" : "user", yes: flags.includes("--yes") || flags.includes("-y") };
  }
  return null;
}

/** How long the CLI waits for the app's answer: the app answers "ask" itself well before this. */
const WAIT_MS = 320_000;

/** Ask the running app. Never starts it, and anything but a clear answer is "ask". */
export async function askApp(command: string, cwd: string, agent: string, env: Env): Promise<GuardAnswer> {
  try {
    const app = await probeApp(env);
    if (!app.reachable || !app.runtime) return guardUnanswered("error");
    const session = env.WAT_TERMINAL_SESSION && /^[0-9a-f]{6,32}$/.test(env.WAT_TERMINAL_SESSION) && !env.TMUX_PANE ? env.WAT_TERMINAL_SESSION : undefined;
    const wait = Number(env.WAT_GUARD_WAIT_MS) > 0 ? Number(env.WAT_GUARD_WAIT_MS) : WAIT_MS;
    const res = await request(app.runtime, "POST", "/guard", { command, cwd, agent, ...(session ? { session } : {}) }, wait);
    if (res.status !== 200) return guardUnanswered("error");
    const o = JSON.parse(res.body) as { ok?: unknown; decision?: unknown; reason?: unknown; safe?: unknown };
    if (o.ok !== true || (o.decision !== "allow" && o.decision !== "deny" && o.decision !== "ask") || typeof o.reason !== "string") return guardUnanswered("error");
    return { decision: o.decision, reason: o.reason.slice(0, 2000), ...(typeof o.safe === "string" ? { safe: o.safe } : {}) };
  } catch {
    return guardUnanswered("error");
  }
}

function readStdin(limit = 2 * 1024 * 1024): Promise<string> {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    const chunks: Buffer[] = [];
    let size = 0;
    process.stdin.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
    });
    const done = () => resolve(Buffer.concat(chunks).toString("utf8"));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

/** The command line that runs this very wat again, for the hook to call. Null when it can't be told. */
export function selfCommand(argv1: string | undefined, env: Env, home = homedir()): string | null {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return null;
    }
  };
  if (env.WAT_GUARD_SELF) return env.WAT_GUARD_SELF;
  const script = argv1 ? real(argv1) : null;
  // the installed app's launcher sits beside the file it starts
  if (script && basename(script) === "run.mjs" && existsSync(join(dirname(script), "wat"))) return shellQuote(join(dirname(script), "wat"));
  // a checkout, or an npm install: the script itself (it starts with `#!/usr/bin/env node`)
  if (script && /(?:^|\/)wat(?:\.mjs)?$/.test(script)) return shellQuote(script);
  // an AppImage has no path of its own that stays: the command Settings put on PATH runs it
  const linked = join(home, ".local", "bin", "wat");
  return existsSync(linked) ? shellQuote(linked) : null;
}

function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return Promise.resolve(false);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(`${question} [y/N] `, (a) => (rl.close(), resolve(/^y(es)?$/i.test(a.trim())))));
}

export async function runGuard(args: GuardArgs, env: Env = process.env): Promise<number> {
  if (args.kind === "check") {
    if (!classify(args.command).length) return 0;
    const a = await askApp(args.command, process.cwd(), "an agent", env);
    if (a.decision === "allow") return 0;
    process.stderr.write(`wat: ${a.reason}\n`);
    return a.decision === "deny" ? 2 : 3;
  }
  if (args.kind === "hook") {
    // Whatever happens here, the agent is never left less safe than without wat: no output means
    // "no opinion", and the agent's own permission flow carries on. Always exit 0: for Copilot a
    // non-zero exit is a denial, for Gemini CLI a message, so nothing goes to stderr either.
    const agent = AGENT_HOOKS[args.agent];
    try {
      const input = agent.input(await readStdin());
      if (!input || !classify(input.command).length) return 0;
      const out = agent.output(await askApp(input.command, input.cwd ?? process.cwd(), agent.name, env));
      if (out) process.stdout.write(out + "\n");
    } catch {
      // (nothing printed: the agent decides as without wat)
    }
    return 0;
  }
  const agent = AGENT_HOOKS[args.agent];
  const home = env.HOME || homedir();
  const file = hookFile(args.agent, args.scope, { home, env, project: process.cwd() })!;
  const wat = selfCommand(process.argv[1], env, home);
  const plan = guardPlan(args.agent, file, args.scope, wat, home);
  const undo = `wat guard uninstall ${args.agent}${args.scope === "project" ? " --project" : ""}`;
  if (plan.problem) {
    process.stderr.write(`wat: ${plan.problem}\n`);
    if (args.kind === "install" && plan.snippet && !plan.installed) process.stderr.write(`\nBy hand, this is what goes in it:\n\n${plan.snippet}\n`);
    return 1;
  }
  if (args.kind === "install") {
    if (!wat) {
      process.stderr.write("wat: can't tell where this wat command lives, so there is nothing to put in the hook. Run the installed app's `wat`, or put it on your PATH from Settings first.\n");
      return 1;
    }
    if (plan.installed && !plan.stale) {
      process.stdout.write(`The guard is already in ${plan.shown}.\n${agent.after ? `${agent.after}\n` : ""}`);
      return 0;
    }
    const where = plan.stale ? `This replaces the command in wat's hook in ${plan.shown}` : plan.own && !plan.exists ? `This adds ${plan.shown}, a file of wat's own` : `This adds wat's guard to ${plan.shown}${plan.exists ? "" : " (a new file)"}, beside whatever is there`;
    process.stdout.write(`${where}:\n\n${plan.snippet}\n\n${agent.name} then asks wat before it runs a risky shell command. Undo: ${undo}\n`);
    if (!args.yes && !(await confirm("Add it?"))) {
      process.stdout.write(process.stdin.isTTY ? "Nothing was changed.\n" : "Nothing was changed. (To add it without being asked: --yes)\n");
      return 1;
    }
    const r = installGuard(args.agent, file, args.scope, wat, plan.token, home);
    process[r.ok ? "stdout" : "stderr"].write(r.ok ? `${r.did} ${plan.shown}\n${agent.after ? `${agent.after}\n` : ""}` : `wat: ${r.message}\n`);
    return r.ok ? 0 : 1;
  }
  if (!plan.installed) {
    process.stdout.write(`The guard isn't in ${plan.shown}. Nothing to remove.\n`);
    return 0;
  }
  process.stdout.write(plan.own ? `This removes ${plan.shown}. Only wat's hook is in it.\n` : `This removes wat's guard from ${plan.shown}. Nothing else in the file changes.\n`);
  if (!args.yes && !(await confirm("Remove it?"))) {
    process.stdout.write(process.stdin.isTTY ? "Nothing was changed.\n" : "Nothing was changed. (To remove it without being asked: --yes)\n");
    return 1;
  }
  const r = uninstallGuard(args.agent, file, args.scope, wat, plan.token, home);
  process[r.ok ? "stdout" : "stderr"].write(r.ok ? `${r.did} ${plan.shown}\n` : `wat: ${r.message}\n`);
  return r.ok ? 0 : 1;
}
