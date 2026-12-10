import { EXAMPLES, type Example } from "@wat/library";
import type { Sim, TermLine } from "./sim";

export type Scenario = {
  id: string;
  chip: string;
  /** what "happened" in the terminal before wat was typed */
  setup: (sim: Sim) => { cwd: string; lines: TermLine[] };
  question: string | null;
};

const EADDR = `> new-app@0.1.0 dev
> next dev

Error: listen EADDRINUSE: address already in use :::3000
    at Server.setupListenHandle [as _listen2] (node:net:1908:16)
    at listenInCluster (node:net:1965:12) {
  code: 'EADDRINUSE',
  errno: -48,
  syscall: 'listen',
  address: '::',
  port: 3000
}`;

const out = (text: string, kind: TermLine["kind"] = "out"): TermLine[] => text.split("\n").map((t) => ({ kind, text: t }));

/* ---- One recorded screen per failure scene, for the demo and the gallery ---------------
 * Shaped like what the live model writes for these fixtures, trimmed to the essentials. */
const base = { mediaFiles: [] as string[], os: "macOS 15.2", home: "/Users/sam", today: "2026-12-09", lastWorkday: "2026-12-08" };
const api = { name: "api", scripts: { dev: "tsx watch src/server.ts", seed: "node scripts/seed.js" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" };
const apiGit = { repo: "/Users/sam/code/api", branch: "main", upstream: "origin/main", ahead: 0, behind: 0, lastCommit: { subject: "Seed script for demo data", pushed: true, secretFiles: [] } };
const failed = (historyId: string, cmd: string, cwd: string, output: string) => ({ historyId, cmd, exit: 1, cwd, output, outputSource: "tmux" as const, secondsAgo: 4 });

const SEED_OUT = "node:internal/modules/cjs/loader:1252\n  throw err;\n  ^\n\nError: Cannot find module 'dotenv'\nRequire stack:\n- /Users/sam/code/api/scripts/seed.js\n    at Function._resolveFilename (node:internal/modules/cjs/loader:1249:15) {\n  code: 'MODULE_NOT_FOUND',\n  requireStack: [ '/Users/sam/code/api/scripts/seed.js' ]\n}\n\nNode.js v22.11.0";
const DEPLOY_OUT = "zsh: permission denied: ./scripts/deploy.sh";
const PUSH_OUT = "To github.com:sam/api.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'github.com:sam/api.git'\nhint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.";
const DOCKER_OUT = "Cannot connect to the Docker daemon at unix:///Users/sam/.docker/run/docker.sock. Is the docker daemon running?";
const ENV_OUT = "> api@1.4.0 dev\n> tsx watch src/server.ts\n\nError: ENOENT: no such file or directory, open '/Users/sam/code/api/.env.local'\n    at Object.openSync (node:fs:573:18)\n    at loadEnv (/Users/sam/code/api/src/env.ts:4:22) {\n  errno: -2,\n  code: 'ENOENT',\n  syscall: 'open',\n  path: '/Users/sam/code/api/.env.local'\n}";

export const SCENE_EXAMPLES: Example[] = [
  {
    id: "missing-module", label: "node scripts/seed.js → Cannot find module", screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301100000_f6", "node scripts/seed.js", "/Users/sam/code/api", SEED_OUT), project: api, git: apiGit },
    lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "pnpm add dotenv && node scripts/seed.js"})
rerun = Mutation("command_rerun", {historyId: "h_1765301100000_f6"})
card = FixCard("dotenv isn't installed", "scripts/seed.js loads dotenv, but it isn't in this project's dependencies.", ["Error: Cannot find module 'dotenv'"], "Cannot find module", null, [fix, again], "missing-module")
fix = ActionButton("Copy the install", "pnpm add dotenv && node scripts/seed.js", @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")
again = ActionButton("Run it again", "node scripts/seed.js", @Run(rerun), "secondary", rerun, null, "Sent to your terminal")`,
  },
  {
    id: "permission", label: "./scripts/deploy.sh → permission denied", screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301200000_g7", "./scripts/deploy.sh", "/Users/sam/code/api", DEPLOY_OUT), project: api, git: apiGit },
    lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "chmod +x scripts/deploy.sh && ./scripts/deploy.sh"})
card = FixCard("deploy.sh isn't executable", "The script has no execute permission, so zsh wouldn't run it.", ["zsh: permission denied: ./scripts/deploy.sh"], "permission denied", null, [fix], "permission")
fix = ActionButton("Copy the chmod fix", "chmod +x scripts/deploy.sh && ./scripts/deploy.sh", @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")`,
  },
  {
    id: "push-rejected", label: "git push → rejected (non-fast-forward)", screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301300000_h8", "git push", "/Users/sam/code/api", PUSH_OUT), project: api, git: { ...apiGit, ahead: 2, behind: 3, lastCommit: { subject: "Add webhook retries", pushed: false, secretFiles: [] } } },
    lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "git pull --rebase && git push"})
card = FixCard("Someone pushed first", "origin/main has 3 new commits you don't have. Pull them first, then push your 2.", [" ! [rejected]        main -> main (non-fast-forward)"], "non-fast-forward", [behind, ahead], [fix], "push-rejected")
behind = Fact("New on origin", 3)
ahead = Fact("Yours, not pushed", 2)
fix = ActionButton("Copy rebase and push", "git pull --rebase && git push", @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")`,
  },
  {
    id: "docker", label: "docker compose up → daemon not running", screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301400000_i9", "docker compose up -d", "/Users/sam/code/api", DOCKER_OUT), project: api, git: apiGit },
    lang: `root = Screen([card])
start = Mutation("clipboard_copy", {text: "open -a Docker"})
rerun = Mutation("command_rerun", {historyId: "h_1765301400000_i9"})
card = FixCard("Docker isn't running", "docker compose needs the Docker daemon, and it isn't up.", ["Cannot connect to the Docker daemon at unix:///Users/sam/.docker/run/docker.sock. Is the docker daemon running?"], "Is the docker daemon running?", null, [wake, again], "docker")
wake = ActionButton("Copy the start command", "open -a Docker", @Run(start), "primary", start, null, "Copied, paste it in your terminal")
again = ActionButton("Run it again", "docker compose up -d", @Run(rerun), "secondary", rerun, null, "Sent to your terminal")`,
  },
  {
    id: "other", label: "pnpm dev → ENOENT .env.local", screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301500000_j0", "pnpm dev", "/Users/sam/code/api", ENV_OUT), project: api, git: apiGit },
    lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "cp .env.example .env.local"})
card = FixCard(".env.local is missing", "The dev server reads .env.local, and there's no such file in api yet.", ["Error: ENOENT: no such file or directory, open '/Users/sam/code/api/.env.local'"], "ENOENT", null, [fix], "other")
fix = ActionButton("Copy: start from the example", "cp .env.example .env.local", @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")`,
  },
];
const sceneExample = (id: string) => SCENE_EXAMPLES.find((e) => e.id === id)!;
/** A scenario that replays one of the failures above in the demo terminal. */
const failure = (id: string, chip: string, shown: string, output: string): Scenario => ({
  id, chip, question: null,
  setup: (sim) => {
    const e = sceneExample(id);
    sim.record(e.context.last.historyId!, e.context.last.cmd!, e.context.last.cwd, 1, output);
    return { cwd: e.context.last.cwd, lines: [{ kind: "cmd", text: shown }, ...out(output, "err")] };
  },
});

export const SCENARIOS: Scenario[] = [
  {
    id: "port", chip: "Port 3000 is taken", question: null,
    setup: (sim) => {
      const cwd = `${sim.CODE}/new-app`;
      sim.record("h_1765300000000_a1", "npm run dev", cwd, 1, EADDR);
      return { cwd, lines: [{ kind: "cmd", text: "npm run dev" }, ...out(EADDR, "err")] };
    },
  },
  {
    id: "env", chip: "I committed my .env", question: "undo my last commit",
    setup: (sim) => {
      const cwd = `${sim.CODE}/api`;
      const o = "[main 9f2c1ab] ship it\n 3 files changed, 48 insertions(+), 2 deletions(-)\n create mode 100644 .env\n create mode 100644 src/routes/checkout.ts";
      sim.record("h_1765300200000_b2", 'git commit -am "ship it"', cwd, 0, o);
      return { cwd, lines: [{ kind: "cmd", text: 'git add -A && git commit -m "ship it"' }, ...out(o)] };
    },
  },
  { id: "disk", chip: "Disk is full", question: "what's eating my disk", setup: (sim) => ({ cwd: sim.CODE, lines: [{ kind: "cmd", text: "pnpm install" }, { kind: "err", text: "ERR_PNPM_ENOSPC  ENOSPC: no space left on device, write" }] }) },
  {
    id: "home", chip: "Nothing's wrong", question: null,
    setup: (sim) => {
      const cwd = `${sim.CODE}/docs`;
      sim.record("h_1765300500000_d4", "git status", cwd, 0, "On branch main\nnothing to commit, working tree clean");
      return { cwd, lines: [{ kind: "cmd", text: "git status" }, ...out("On branch main\nnothing to commit, working tree clean")] };
    },
  },
  { id: "standup", chip: "What did I do yesterday", question: "what did I do yesterday", setup: (sim) => ({ cwd: sim.CODE, lines: [] }) },
  { id: "branches", chip: "Which branches can I delete", question: "which branches can I delete", setup: (sim) => ({ cwd: `${sim.CODE}/api`, lines: [] }) },
  {
    id: "node-version", chip: "Node is too old", question: null,
    setup: (sim) => {
      const e = EXAMPLES.find((x) => x.id === "node-version")!;
      sim.record(e.context.last.historyId!, e.context.last.cmd!, e.context.last.cwd, 1, e.context.last.output!);
      return { cwd: e.context.last.cwd, lines: [{ kind: "cmd", text: e.context.last.cmd! }, ...out(e.context.last.output!, "err")] };
    },
  },
  failure("push-rejected", "git push was rejected", "git push", PUSH_OUT),
  failure("docker", "Docker isn't running", "docker compose up -d", DOCKER_OUT),
  failure("missing-module", "Cannot find module", "node scripts/seed.js", SEED_OUT),
  { id: "gif", chip: "Make demo.mov a GIF under 10 MB", question: "make demo.mov a gif under 10mb", setup: (sim) => ({ cwd: `${sim.HOME}/Desktop`, lines: [{ kind: "cmd", text: "ls" }, { kind: "out", text: "demo.mov   Screenshot 2026-12-08.png" }] }) },
];

/** A question no recording answers: say so (this is the replay, no model is reading it), and offer
 *  the closest recorded screens. "Fix the last error" only when there is one. */
const FALLBACK_CHOOSER = (q: string, failed: boolean) => {
  const choices = [
    failed && `Choice("Fix the last error", "Look at the last command that failed and build the screen that fixes it.", "what just went wrong")`,
    `Choice("Free up disk space", "Find stale node_modules, build output and caches.", "what's eating my disk")`,
    `Choice("See what's running", "Every port in use, grouped by project.", "what's running")`,
    !failed && `Choice("What did I do yesterday", "Commits and branches since the last workday.", "what did I do yesterday")`,
  ].filter(Boolean) as string[];
  const names = choices.map((_, i) => "abc"[i]);
  return `root = Screen([pick])
pick = Chooser("This demo only replays recorded screens. Closest to \\"${q.replace(/["\\]/g, "").slice(0, 40)}\\":", [${names.join(", ")}])
${choices.map((c, i) => `${names[i]} = ${c}`).join("\n")}`;
};

/** Pick the recording to replay when the live model is unavailable. */
export function recordingFor(question: string | null, sim: Sim): { example: Example | null; lang: string } {
  const pick = (id: string) => {
    const example = EXAMPLES.find((e) => e.id === id) ?? sceneExample(id);
    return { example, lang: example.lang };
  };
  // The last failure, when there is one, decides which recorded fix to replay.
  const failure = (): string | null => {
    const h = sim.state.history[sim.state.history.length - 1];
    if (!h || h.exit === 0) return null;
    if (/EADDRINUSE/.test(h.output)) return "port";
    if (/EBADENGINE|UNSUPPORTED_ENGINE/.test(h.output)) return "node-version";
    if (/\[rejected\]/.test(h.output)) return "push-rejected";
    if (/Docker daemon/.test(h.output)) return "docker";
    if (/Cannot find module/.test(h.output)) return "missing-module";
    if (/permission denied/i.test(h.output)) return "permission";
    if (/ENOENT/.test(h.output)) return "other";
    return null;
  };
  if (!question) return pick(failure() ?? "home");
  const q = question.toLowerCase();
  if (/undo|commit|amend|revert|\.env/.test(q)) return pick("env");
  if (/disk|space|storage|node_modules|eating|free up/.test(q)) return pick("disk");
  if (/branch/.test(q)) return pick("branches");
  if (/yesterday|standup|did i do|worked on/.test(q)) return pick("standup");
  if (/gif|\.mov|\.mp4|video|convert/.test(q)) return pick("gif");
  if (/running|port|listening|server|\bkill\b|\bstop\b|localhost|\b\d{4,5}\b/.test(q)) return pick("ports");
  if (/went wrong|error|fix|why/.test(q)) {
    const f = failure();
    if (f) return pick(f);
  }
  if (/clean/.test(q)) return pick("ambiguous");
  if (/slow|build/.test(q)) return pick("home");
  return { example: null, lang: FALLBACK_CHOOSER(question, !!failure()) };
}
