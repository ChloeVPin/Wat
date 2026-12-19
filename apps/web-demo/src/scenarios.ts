import { apiOld, DOCKER_OUT, EXAMPLES, PLAN_OUT, PUSH_OUT, SEED_OUT, type Example, type WatContext } from "@wat/library";
import type { Sim, TermLine } from "./sim";
import { guideProgram, type Guide } from "@wat/tools/guide";
import { runsProgram, whatChangedProgram } from "@wat/library/host";
import { CRASH_EXAMPLE } from "./features";
import { SELECT_EXAMPLE } from "./select-sim";
import { PEEK_EXAMPLE } from "./peek-sim";
import { HANDOFF_EXAMPLE } from "./handoff-sim";

export type Scenario = {
  id: string;
  chip: string;
  /** what "happened" in the terminal before wat was typed */
  setup: (sim: Sim) => { cwd: string; lines: TermLine[] };
  question: string | null;
  /** gallery only: no chip in the demo */
  hidden?: boolean;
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

const ENV_OUT = "> api@1.4.0 dev\n> tsx watch src/server.ts\n\nError: ENOENT: no such file or directory, open '/Users/sam/code/api/.env.local'\n    at Object.openSync (node:fs:573:18)\n    at loadEnv (/Users/sam/code/api/src/env.ts:4:22) {\n  errno: -2,\n  code: 'ENOENT',\n  syscall: 'open',\n  path: '/Users/sam/code/api/.env.local'\n}";

/* The missing module, permission, push and Docker screens are the library's own recorded examples
 * (they are few-shots too, and their fixes run real tools); this one is the demo's alone. */
export const SCENE_EXAMPLES: Example[] = [
  // what runs here, in a folder of Sam's own: a git hook husky sets up, and an AGENTS.md line that runs nothing of the folder's
  {
    id: "runs-api", label: "wat what runs here (api)", screen: "RunsHere",
    context: { ...base, question: "what runs here", last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null }, project: api, git: apiGit },
    lang: runsProgram("/Users/sam/code/api"),
  },
  // and in one that runs nothing on its own
  {
    id: "runs-empty", label: "wat what runs here (new-app)", screen: "RunsHere",
    context: { ...base, question: "what runs here", last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/new-app", output: null, outputSource: "none", secondsAgo: null }, project: null, git: null },
    lang: runsProgram("/Users/sam/code/new-app"),
  },
  // what changed, in a folder no agent has touched since its last commit
  {
    id: "changed-none", label: "wat what changed (new-app)", screen: "WhatChanged",
    context: { ...base, question: "what changed", last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/new-app", output: null, outputSource: "none", secondsAgo: null }, project: null, git: null },
    lang: whatChangedProgram("/Users/sam/code/new-app"),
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
/* ---- "how?" on copy buttons, for the gallery only: one command each, from wat's shell notes ----
 * (not few-shots, not demo scenarios: ?gallery&id=how-venv and so on, opened by evals/visual.cjs) */
const copyCard = (id: string, label: string, last: ReturnType<typeof failed>, title: string, body: string, evidence: string, button: string, cmd: string, machine: Partial<typeof base> = {}): Example => ({
  id, label, screen: "FixCard",
  context: { ...base, ...machine, question: null, last, project: api, git: apiGit },
  lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: ${JSON.stringify(cmd)}})
card = FixCard(${JSON.stringify(title)}, ${JSON.stringify(body)}, [${JSON.stringify(evidence)}], null, null, [fix], "other")
fix = ActionButton(${JSON.stringify(button)}, ${JSON.stringify(cmd)}, @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")`,
});
const NO_FLASK = "Traceback (most recent call last):\n  File \"/Users/sam/code/api/app.py\", line 1, in <module>\n    from flask import Flask\nModuleNotFoundError: No module named 'flask'";
export const HOW_EXAMPLES: Example[] = [
  copyCard("how-venv", "python3 app.py → no flask", failed("h_1765301600000_k1", "python3 app.py", "/Users/sam/code/api", NO_FLASK),
    "flask isn't installed", "This project has no virtual environment yet, so there's no flask for app.py to import.", "ModuleNotFoundError: No module named 'flask'",
    "Copy the setup commands", "python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt"),
  copyCard("how-sudo", "ffmpeg → command not found", failed("h_1765301700000_k2", "ffmpeg -i demo.mov demo.gif", "/home/sam/code/api", "zsh: command not found: ffmpeg"),
    "ffmpeg isn't installed", "Your shell can't find ffmpeg. On Ubuntu, apt installs it, and that needs your password.", "zsh: command not found: ffmpeg",
    "Copy the install command", "sudo apt install -y ffmpeg", { os: "Ubuntu 24.04", home: "/home/sam" }),
  copyCard("how-pipe", "npm run dev → which node is running", failed("h_1765301800000_k3", "npm run dev", "/Users/sam/code/api", "Error: listen EADDRINUSE: address already in use :::3000"),
    "Something else holds 3000", "Another node process is listening. List them to see which one.", "Error: listen EADDRINUSE: address already in use :::3000",
    "Copy: list node processes", "ps aux | grep -i node"),
  copyCard("how-unknown", "python3 fetch.py → no httpx", failed("h_1765301900000_k4", "python3 fetch.py", "/Users/sam/code/api", "ModuleNotFoundError: No module named 'httpx'"),
    "httpx isn't installed", "fetch.py imports httpx, which this Python doesn't have.", "ModuleNotFoundError: No module named 'httpx'",
    "Copy the pip command", "pip install --pre httpx"),
  copyCard("how-list", "npm run dev → who listens on 3000", failed("h_1765302100000_k6", "npm run dev", "/Users/sam/code/api", "Error: listen EADDRINUSE: address already in use :::3000"),
    "Something else holds 3000", "One process is listening on 3000. This asks the system which.", "Error: listen EADDRINUSE: address already in use :::3000",
    "Copy: who listens on 3000", "lsof -iTCP:3000 -sTCP:LISTEN -n -P"),
  copyCard("how-none", "aws s3 ls → no credentials", failed("h_1765302000000_k5", "aws s3 ls", "/Users/sam/code/api", "Unable to locate credentials. You can configure credentials by running \"aws configure\"."),
    "aws can't find your credentials", "The AWS command line has no account to use. See which one it picks up.", "Unable to locate credentials.",
    "Copy: check who you are", "aws sts get-caller-identity"),
];
/* ---- Plans, for the gallery only: the long one and the one whose port came free ---------------
 * (?gallery&id=plan-long, plan-fine; the plan itself is the library's recorded example "plan") */
export const PLAN_LONG_OUT = `${PLAN_OUT}
[predev] sh: ./scripts/predev.sh: Permission denied
[db] Cannot connect to the Docker daemon at unix:///Users/sam/.docker/run/docker.sock. Is the docker daemon running?`;
const planEx = EXAMPLES.find((e) => e.id === "plan")!;
export const PLAN_EXAMPLES: Example[] = [
  {
    id: "plan-long", label: "pnpm dev → five things in the way", screen: "Plan",
    context: { ...planEx.context, last: { ...planEx.context.last, output: PLAN_LONG_OUT } },
    lang: planEx.lang
      .replace("[node, dep, port, again]", "[node, dep, perm, dock, port, again]")
      .replace('"Three things stop pnpm dev"', '"Five things stop pnpm dev"')
      .replace("This shell runs Node 18, dotenv isn't installed, and port 8787 is taken.", "Node, a package, a script, Docker and a port, in that order.")
      .concat(`
perm = PlanStep("Make predev.sh executable", "The dev script starts scripts/predev.sh, and it has no execute permission.", "chmod u+x scripts/predev.sh", @Run(exec), exec, "Make predev.sh executable for you (u+x)?", "predev.sh can run")
dock = PlanStep("Start Docker", "predev.sh brings up Postgres with docker compose, and the Docker daemon isn't running.", "open -a Docker", @Run(dstart), dstart, "Start Docker Desktop?", "Docker is running")
exec = Mutation("chmod_exec", {path: "/Users/sam/code/api/scripts/predev.sh"})
dstart = Mutation("docker_start", {})`),
  },
  { ...planEx, id: "plan-fine", label: "the same plan, its port already free" },
];

/* ---- The field guide, for the gallery only: ?gallery&id=guide-cover and the rest ----------------
 * Each id is the guide screen (or Home) over a guide seeded below. The sample is a few weeks of fixes
 * on the demo machine; two of its commands were typed by hand (Your turn writes that, later). */
const guideCtx = (question: string | null) => ({ ...base, question, last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none" as const, secondsAgo: null }, project: null, git: null });
const day = (d: string) => `${d}T09:30:00.000Z`;
export const GUIDE_SAMPLE: Guide = {
  v: 1,
  since: "2026-11-28",
  pledges: ["git.push"],
  passed: {},
  entries: [
    { id: "git.pull-rebase", runs: 3, typed: 1, firstAt: day("2026-12-01"), lastAt: day("2026-12-09"), typedAt: day("2026-12-09"), lastDid: "Brought in 3 commits from origin/main and replayed your 2 on top.", lastIn: "api" },
    { id: "git.push", runs: 2, typed: 0, firstAt: day("2026-12-01"), lastAt: day("2026-12-08"), lastDid: "Pushed 2 commits to origin/main.", lastIn: "api" },
    { id: "git.reset-soft", runs: 1, typed: 0, firstAt: day("2026-12-04"), lastAt: day("2026-12-04"), lastDid: "Undid “ship it” and kept its 3 files staged.", lastIn: "api" },
    { id: "git.rm-cached", runs: 1, typed: 0, firstAt: day("2026-12-04"), lastAt: day("2026-12-04"), lastDid: "Stopped tracking .env. The file stayed on disk.", lastIn: "api" },
    { id: "git.ignore", runs: 1, typed: 0, firstAt: day("2026-12-04"), lastAt: day("2026-12-04"), lastDid: "Added .env to .gitignore.", lastIn: "api" },
    { id: "git.branch-d", runs: 1, typed: 0, firstAt: day("2026-12-02"), lastAt: day("2026-12-02"), lastDid: "Deleted 3 merged branches.", lastIn: "api" },
    { id: "ports.kill", runs: 4, typed: 2, firstAt: day("2026-11-28"), lastAt: day("2026-12-09"), typedAt: day("2026-12-05"), lastDid: "Stopped old-landing (pid 48211). Port 3000 came free.", lastIn: "new-app" },
    { id: "node.add", runs: 1, typed: 0, firstAt: day("2026-12-08"), lastAt: day("2026-12-08"), lastDid: "Added dotenv to api with pnpm.", lastIn: "api" },
    { id: "docker.start-mac", runs: 2, typed: 0, firstAt: day("2026-12-03"), lastAt: day("2026-12-08"), lastDid: "Started Docker Desktop.", lastIn: "api" },
    { id: "files.chmod", runs: 1, typed: 0, firstAt: day("2026-12-06"), lastAt: day("2026-12-06"), lastDid: "Let you run scripts/deploy.sh.", lastIn: "api" },
  ],
};
const guideLang = (page?: string) => guideProgram(page ? `open my field guide at ${page}` : "open my field guide")!;
const guideEx = (id: string, label: string, lang: string, question: string | null = "open my field guide"): Example => ({ id, label, screen: lang.includes("Home(") ? "Home" : "FieldGuide", context: guideCtx(question), lang });
export const GUIDE_EXAMPLES: Example[] = [
  guideEx("guide-home", "Home with the field guide row", EXAMPLES.find((e) => e.id === "home")!.lang, null),
  guideEx("guide-cover", "the field guide's cover", guideLang()),
  guideEx("guide-page", "its git page", guideLang("git")),
  guideEx("guide-entry", "an entry opened", guideLang("git")),
  guideEx("guide-empty", "an empty guide", guideLang()),
  guideEx("guide-empty-page", "a page with nothing on it", guideLang("ffmpeg")),
  guideEx("guide-done", "a page all typed by hand", guideLang("ports")),
  guideEx("guide-error", "a guide that couldn't be read", guideLang()),
  guideEx("guide-loading", "still reading it", guideLang()),
  guideEx("guide-more", "a page beyond the six", guideLang()),
];
/* ---- Your turn, for the gallery only: ?gallery&id=turn-card and the rest -------------------------
 * Each is one of the failures above over a guide that has (or hasn't) the pledge, and, for the
 * states after the person typed something, the line they typed: the gallery types it into the demo
 * terminal the first time the card looks (Gallery.tsx), so what the card says comes from the hook's
 * record, as in the app. */
export type TurnState = {
  id: string;
  base: string;
  label: string;
  /** the note the guide holds a pledge for (the card waits) */
  pledge?: string;
  /** times wat ran a note already */
  runs?: Record<string, number>;
  /** what the person types in their terminal while the card waits */
  type?: string;
  /** uncommitted changes in api (git refuses to rebase) */
  dirty?: boolean;
};
export const TURN_STATES: TurnState[] = [
  { id: "turn-offer", base: "push-rejected", label: "a fix worked: the offer under it" },
  { id: "turn-pledged", base: "push-rejected", label: "the offer taken (t)" },
  { id: "turn-card", base: "push-rejected", label: "Your turn: the card waits", pledge: "git.pull-rebase" },
  { id: "turn-shown", base: "push-rejected", label: "the command written in (h)", pledge: "git.pull-rebase" },
  { id: "turn-missed", base: "push-rejected", label: "typed with a part missing", pledge: "git.pull-rebase", type: "git pull" },
  { id: "turn-wrong", base: "port", label: "typed with another pid", pledge: "ports.kill", type: "kill 48121" },
  { id: "turn-failed", base: "push-rejected", label: "typed right, failed for another reason", pledge: "git.pull-rebase", type: "git pull --rebase", dirty: true },
  { id: "turn-typed", base: "push-rejected", label: "typed: the stamp", pledge: "git.pull-rebase", type: "git pull --rebase" },
  { id: "turn-again", base: "port", label: "the third time wat ran it", runs: { "ports.kill": 2 } },
  { id: "turn-long", base: "permission", label: "a fix and a rerun: the card", pledge: "files.chmod" },
  { id: "turn-keys", base: "push-rejected", label: "the card, by keyboard", pledge: "git.pull-rebase" },
];
export const turnState = (id: string) => TURN_STATES.find((t) => t.id === id);
export const TURN_EXAMPLES: Example[] = TURN_STATES.map((t) => ({ ...sceneExample(t.base), id: t.id, label: t.label }));
const turnGuide = (t: TurnState): Guide => {
  const ids = [...(t.pledge ? [t.pledge] : []), ...Object.keys(t.runs ?? {})];
  const entries = ids.map((id) => ({ id, runs: t.runs?.[id] ?? 1, typed: 0, firstAt: day("2026-12-04"), lastAt: day("2026-12-09"), lastDid: "", lastIn: t.base === "port" ? "new-app" : "api" }));
  return { v: 1, since: "2026-12-04", pledges: t.pledge ? [t.pledge] : [], passed: {}, entries };
};

/** What each gallery state's guide holds (undefined: none yet). */
export function guideSeed(id: string): Guide | string | undefined {
  if (id === "guide-empty" || id === "guide-empty-page") return { ...GUIDE_SAMPLE, entries: [] };
  if (id === "guide-error") return "{ \"v\": 1, \"entries\": [ {";
  if (id === "guide-more") return { ...GUIDE_SAMPLE, entries: [...GUIDE_SAMPLE.entries, { id: "shell.venv", runs: 0, typed: 1, firstAt: day("2026-12-07"), lastAt: day("2026-12-07"), typedAt: day("2026-12-07"), lastDid: "Made .venv for api.", lastIn: "api" }] };
  if (id.startsWith("guide-")) return GUIDE_SAMPLE;
  const turn = turnState(id);
  if (turn) return turnGuide(turn);
  return undefined;
}

function sceneExample(id: string) {
  return (EXAMPLES.find((e) => e.id === id) ?? SCENE_EXAMPLES.find((e) => e.id === id))!;
}
/** A scenario that replays one of the failures above in the demo terminal. */
const failure = (id: string, chip: string, shown: string, output: string): Scenario => ({
  id, chip, question: null,
  setup: (sim) => {
    const e = sceneExample(id);
    // Each failure on the demo machine as it really is: the push story has origin ahead, Docker is down.
    sim.shapeApi(id === "push-rejected" ? "push" : "env");
    sim.state.docker = id !== "docker";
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
      sim.shapeApi("env");
      sim.record("h_1765300200000_b2", 'git commit -am "ship it"', cwd, 0, o);
      return { cwd, lines: [{ kind: "cmd", text: 'git add -A && git commit -m "ship it"' }, ...out(o)] };
    },
  },
  { id: "disk", chip: "Disk is full", question: "what's eating my disk", setup: (sim) => ({ cwd: sim.CODE, lines: [{ kind: "cmd", text: "pnpm install" }, { kind: "err", text: "ERR_PNPM_ENOSPC  ENOSPC: no space left on device, write" }] }) },
  { id: "trash", chip: "What's in the Trash", question: "what's in my trash", setup: (sim) => ({ cwd: sim.HOME, lines: [] }) },
  { id: "folder-find", chip: "Where is invoices", question: "where is my invoices folder", setup: (sim) => ({ cwd: sim.HOME, lines: [] }) },
  { id: "folder-size", chip: "How big is Downloads", question: "how big is ~/Downloads", setup: (sim) => ({ cwd: sim.HOME, lines: [] }) },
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
  {
    id: "plan", chip: "Three things stop pnpm dev", question: null,
    setup: (sim) => {
      const e = EXAMPLES.find((x) => x.id === "plan")!;
      sim.record(e.context.last.historyId!, e.context.last.cmd!, e.context.last.cwd, 1, e.context.last.output!);
      return { cwd: e.context.last.cwd, lines: [{ kind: "cmd", text: e.context.last.cmd! }, ...out(e.context.last.output!, "err")] };
    },
  },
  // (gallery only: not chips) the long plan's machine also has Docker down and predev.sh not executable; plan-fine's port is free
  ...(["plan-long", "plan-fine"] as const).map((id) => ({
    id, chip: "", question: null, hidden: true,
    setup: (sim: Sim) => {
      const e = PLAN_EXAMPLES.find((x) => x.id === id)!;
      if (id === "plan-long") {
        sim.state.docker = false;
        sim.state.modes[`${sim.CODE}/api/scripts/predev.sh`] = 0o644;
      } else sim.state.ports = sim.state.ports.filter((p) => p.port !== 8787);
      sim.record(e.context.last.historyId!, e.context.last.cmd!, e.context.last.cwd, 1, e.context.last.output!);
      return { cwd: e.context.last.cwd, lines: [] };
    },
  })),
  // (gallery only for now) the push story's repo, drawn: yours and origin's commits either side of the fork, and what a command would do to it
  ...(["graph", "whatif-force", "whatif-pull"] as const).map((id) => ({
    id, chip: "", question: null, hidden: true,
    setup: (sim: Sim) => {
      sim.shapeApi("push");
      return { cwd: `${sim.CODE}/api`, lines: [] };
    },
  })),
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
export function recordingFor(question: string | null, sim: Sim, context?: WatContext): { example: Example | null; lang: string } {
  const pick = (id: string) => {
    const example = id === CRASH_EXAMPLE.id ? CRASH_EXAMPLE : id === HANDOFF_EXAMPLE.id ? HANDOFF_EXAMPLE : (EXAMPLES.find((e) => e.id === id) ?? PLAN_EXAMPLES.find((e) => e.id === id) ?? sceneExample(id));
    return { example, lang: example.lang };
  };
  // The last failure, when there is one, decides which recorded fix to replay.
  const failure = (): string | null => {
    const h = sim.state.history[sim.state.history.length - 1];
    if (!h || h.exit === 0) return null;
    // several causes at once (an old Node, a missing package, a taken port): the plan
    if (/^\[\w+\] Error: Cannot find module/m.test(h.output) && /EADDRINUSE/.test(h.output)) return /Docker daemon/.test(h.output) ? "plan-long" : "plan";
    if (/EADDRINUSE/.test(h.output)) return "port";
    // (the demo's crashed service: a server that was up, not the seed script)
    if (/Cannot find module 'ioredis'/.test(h.output)) return CRASH_EXAMPLE.id;
    if (/EBADENGINE|UNSUPPORTED_ENGINE/.test(h.output)) return "node-version";
    // (the type error Claude Code's picker left: 0.1.8's hand-off, handoff-sim.ts)
    if (h.output === HANDOFF_EXAMPLE.context.last.output) return HANDOFF_EXAMPLE.id;
    if (/\[rejected\]/.test(h.output)) return "push-rejected";
    if (/Docker daemon/.test(h.output)) return "docker";
    if (/Cannot find module/.test(h.output)) return "missing-module";
    if (/permission denied/i.test(h.output)) return "permission";
    if (/ENOENT/.test(h.output)) return "other";
    return null;
  };
  // Lines selected in a tab (or a peek's, asked about): the Stripe error and notes' crashes have recordings; any others, the closest it has.
  if (!question && context?.last.outputSource === "selection") {
    const said = context.last.output ?? "";
    const example = /StripeSignatureVerificationError/.test(said) ? SELECT_EXAMPLE : /DATABASE_URL is not set/.test(said) ? PEEK_EXAMPLE : null;
    return example ? { example, lang: example.lang } : { example: null, lang: FALLBACK_CHOOSER("the lines you selected", !!failure()) };
  }
  if (!question) return pick(failure() ?? "home");
  const q = question.toLowerCase();
  // Your git, drawn: the recording's button says "your 2" and "the 3 new commits", so it is replayed
  // only while the api repo is that far either side of origin; otherwise the drawing alone, which
  // reads whatever the repo is now.
  if (/\b(?:show|draw)\b.*\bgit\b|\bgit (?:graph|log|tree|history)\b/.test(q)) {
    const g = sim.state.repos[`${sim.CODE}/api` as keyof typeof sim.state.repos];
    if (g && g.commits.filter((c) => !c.pushed).length === 2 && g.incoming.length === 3 && !g.staged.length && !g.unstaged.length) return pick("graph");
    return { example: null, lang: `root = Screen([g])\ngraph = Query("git_graph", {repo: "${sim.CODE}/api", n: 14}, {commits: []})\ng = GitGraph(graph, [])` };
  }
  if (/undo|commit|amend|revert|\.env/.test(q)) return pick("env");
  if (/\btrash\b/.test(q)) return pick("trash");
  if (/where.*folder|find.*folder|folder (called|named)/.test(q)) return pick("folder-find");
  if (/how big|size of|taking space|space in/.test(q)) return pick("folder-size");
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
