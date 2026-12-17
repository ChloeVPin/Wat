import type { WatContext } from "./context";
import { agentsProgram, runsProgram, whatChangedProgram } from "./host/local";

export type Example = { id: string; label: string; screen: string; context: WatContext; lang: string };

const base = {
  mediaFiles: [] as string[],
  os: "macOS 15.2",
  home: "/Users/sam",
  today: "2026-12-09",
  lastWorkday: "2026-12-08",
};

/* The failures whose fix used to be a command to paste, now a button that does it (and asks first). */
const api = { name: "api", scripts: { dev: "tsx watch src/server.ts", seed: "node scripts/seed.js" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" };
const apiPushed = { repo: "/Users/sam/code/api", branch: "main", upstream: "origin/main", ahead: 0, behind: 0, lastCommit: { subject: "Seed script for demo data", pushed: true, secretFiles: [] } };
const failed = (historyId: string, cmd: string, output: string) => ({ historyId, cmd, exit: 1, cwd: "/Users/sam/code/api", output, outputSource: "tmux" as const, secondsAgo: 4 });
export const SEED_OUT = "node:internal/modules/cjs/loader:1252\n  throw err;\n  ^\n\nError: Cannot find module 'dotenv'\nRequire stack:\n- /Users/sam/code/api/scripts/seed.js\n    at Function._resolveFilename (node:internal/modules/cjs/loader:1249:15) {\n  code: 'MODULE_NOT_FOUND',\n  requireStack: [ '/Users/sam/code/api/scripts/seed.js' ]\n}\n\nNode.js v22.11.0";
export const DEPLOY_OUT = "zsh: permission denied: ./scripts/deploy.sh";
export const PUSH_OUT = "To github.com:sam/api.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'github.com:sam/api.git'\nhint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.";
export const DOCKER_OUT = "Cannot connect to the Docker daemon at unix:///Users/sam/.docker/run/docker.sock. Is the docker daemon running?";

/* Several causes at once: `pnpm dev` runs the server and the worker side by side, on an old Node. */
export const PLAN_OUT = ` WARN  Unsupported engine: wanted: {"node":">=22"} (current: {"node":"v18.19.0","pnpm":"9.15.0"})

> api@1.4.0 dev /Users/sam/code/api
> concurrently -n server,worker "pnpm:dev:server" "pnpm:dev:worker"

[server] Error: Cannot find module 'dotenv'
[server] Require stack:
[server] - /Users/sam/code/api/src/env.ts
[server] pnpm run dev:server exited with code 1
[worker] Error: listen EADDRINUSE: address already in use 127.0.0.1:8787
[worker] pnpm run dev:worker exited with code 1`;
export const apiOld = { name: "api", scripts: { dev: "concurrently -n server,worker \"pnpm:dev:server\" \"pnpm:dev:worker\"", "dev:server": "tsx watch src/server.ts", "dev:worker": "tsx watch src/worker.ts" }, enginesNode: ">=22", nodeVersion: "v18.19.0", packageManager: "pnpm", versionManagers: ["nvm"], portFromEnv: false };

const newApp = { name: "new-app", scripts: { dev: "next dev", build: "next build" }, enginesNode: ">=20", nodeVersion: "v22.11.0", packageManager: "npm", portFromEnv: true };
const apiGit = { repo: "/Users/sam/code/api", branch: "main", upstream: "origin/main", ahead: 1, behind: 0 };

export const EXAMPLES: Example[] = [
  {
    id: "port",
    label: "npm run dev → EADDRINUSE",
    screen: "FixCard",
    context: {
      ...base,
      question: null,
      last: {
        historyId: "h_1765300000000_a1", cmd: "npm run dev", exit: 1, cwd: "/Users/sam/code/new-app",
        output: "> new-app@0.1.0 dev\n> next dev\n\nError: listen EADDRINUSE: address already in use :::3000\n    at Server.setupListenHandle [as _listen2] (node:net:1908:16)\n    at listenInCluster (node:net:1965:12) {\n  code: 'EADDRINUSE',\n  errno: -48,\n  syscall: 'listen',\n  address: '::',\n  port: 3000\n}",
        outputSource: "tmux", secondsAgo: 4,
      },
      project: newApp, git: null,
    },
    lang: `root = Screen([card])
owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})
rerunOther = Mutation("command_rerun", {historyId: "h_1765300000000_a1", env: {PORT: "3001"}})
open = Mutation("open_url", {url: "http://localhost:3000"})
card = FixCard("Port 3000 is taken", "Another process is already listening on port 3000, so next dev could not start.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [who], [fix, other, look])
who = PortOwner(3000, owner)
fix = ActionButton("Stop it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(owner), @Run(rerun)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped and rerunning")
other = ActionButton("Use 3001 instead", "PORT=3001 npm run dev", @Run(rerunOther), "secondary", rerunOther, null, "Rerunning on 3001")
look = ActionButton("Open what's on 3000", "open http://localhost:3000", @Run(open), "secondary", open, null, "Opened")`,
  },
  {
    id: "env",
    label: "wat undo my last commit (.env inside)",
    screen: "CommitUndo",
    context: {
      ...base,
      question: "undo my last commit",
      last: { historyId: "h_1765300200000_b2", cmd: 'git commit -am "ship it"', exit: 0, cwd: "/Users/sam/code/api", output: "[main 9f2c1ab] ship it\n 3 files changed, 48 insertions(+), 2 deletions(-)\n create mode 100644 .env", outputSource: "tmux", secondsAgo: 12 },
      project: { name: "api", scripts: { dev: "tsx watch src/server.ts" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" },
      git: { ...apiGit, lastCommit: { subject: "ship it", pushed: false, secretFiles: [".env"] } },
    },
    lang: `root = Screen([undo])
log = Query("git_log", {repo: "/Users/sam/code/api", n: 5}, {commits: []})
soft = Mutation("git_undo_commit", {repo: "/Users/sam/code/api", mode: "soft"})
untrack = Mutation("git_untrack", {repo: "/Users/sam/code/api", path: ".env"})
ignore = Mutation("gitignore_add", {repo: "/Users/sam/code/api", pattern: ".env"})
mixed = Mutation("git_undo_commit", {repo: "/Users/sam/code/api", mode: "mixed"})
undo = CommitUndo(log, [safe, plain])
safe = UndoOption("Undo commit, keep changes, ignore .env", "keep-staged", "git reset --soft HEAD~1 && git rm --cached .env && echo .env >> .gitignore", Action([@Run(soft), @Run(untrack), @Run(ignore), @Run(log)]), ignore, true, null, "Undone, .env ignored")
plain = UndoOption("Undo and unstage everything", "keep-unstaged", "git reset HEAD~1", Action([@Run(mixed), @Run(log)]), mixed)`,
  },
  {
    id: "disk",
    label: "wat what's eating my disk",
    screen: "DiskMap",
    context: {
      ...base,
      question: "what's eating my disk",
      last: { historyId: "h_1765300400000_c3", cmd: "ls", exit: 0, cwd: "/Users/sam/code", output: null, outputSource: "none", secondsAgo: 300 },
      project: null, git: null,
    },
    lang: `root = Screen([disk])
$picked = []
junk = Query("disk_junk", {}, {totalBytes: 0, items: []})
trash = Mutation("trash_paths", {paths: $picked})
disk = DiskMap(junk, $picked, Action([@Run(trash), @Run(junk)]), trash)`,
  },
  {
    id: "trash",
    label: "wat what's in my trash",
    screen: "TrashPanel",
    context: {
      ...base,
      question: "what's in my trash",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([panel])
$trashPath = ""
$trashOriginal = ""
trashQuery = Query("trash_list", {sort: "size", limit: 50}, {items: [], totalBytes: 0, count: 0})
reveal = Mutation("reveal_path", {path: $trashPath})
putBack = Mutation("trash_put_back", {path: $trashPath, originalPath: $trashOriginal})
panel = TrashPanel(trashQuery, $trashPath, $trashOriginal, Action([@Run(reveal)]), reveal, Action([@Run(putBack), @Run(trashQuery)]), putBack)`,
  },
  {
    id: "folder-find",
    label: "wat where is my invoices folder",
    screen: "FolderFindPanel",
    context: {
      ...base,
      question: "where is my invoices folder",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([panel])
$folderPath = ""
found = Query("folder_find", {name: "invoices", withSize: true, limit: 10}, {matches: []})
reveal = Mutation("reveal_path", {path: $folderPath})
panel = FolderFindPanel(found, $folderPath, Action([@Run(reveal)]), reveal)`,
  },
  {
    id: "folder-size",
    label: "wat how big is ~/Downloads",
    screen: "FolderSizePanel",
    context: {
      ...base,
      question: "how big is ~/Downloads",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([panel])
$sizePath = "/Users/sam/Downloads"
size = Query("folder_size", {path: "/Users/sam/Downloads", top: 8}, {path: "/Users/sam/Downloads", bytes: 0, files: 0, children: []})
reveal = Mutation("reveal_path", {path: $sizePath})
panel = FolderSizePanel(size, $sizePath, Action([@Run(reveal)]), reveal)`,
  },
  {
    id: "home",
    label: "wat (nothing failed)",
    screen: "Home",
    context: {
      ...base,
      question: null,
      last: { historyId: "h_1765300500000_d4", cmd: "git status", exit: 0, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: 900 },
      project: null, git: { ...apiGit, ahead: 0, lastCommit: { subject: "Add rate limiter", pushed: true, secretFiles: [] } },
    },
    lang: `root = Screen([home])
ports = Query("ports_list", {}, {ports: []})
junk = Query("disk_junk", {}, {totalBytes: 0, items: []})
merged = Query("git_branches", {mergedOnly: true}, {branches: []})
work = Query("commits_since", {since: "2026-12-08"}, {total: 0, repos: []})
guide = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})
home = Home(ports, junk, merged, work, guide)`,
  },
  {
    id: "guide-git",
    label: "wat what have I learned about git",
    screen: "FieldGuide",
    context: {
      ...base,
      question: "what have I learned about git",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([fg])
guide = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}})
fg = FieldGuide(guide, "git")`,
  },
  {
    id: "standup",
    label: "wat what did I do yesterday",
    screen: "Standup",
    context: {
      ...base,
      question: "what did I do yesterday",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([standup])
$summary = ""
work = Query("commits_since", {since: "2026-12-08"}, {total: 0, repos: []})
copy = Mutation("clipboard_copy", {text: $summary})
standup = Standup(work, $summary, @Run(copy), copy)`,
  },
  {
    id: "branches",
    label: "wat which branches can I delete",
    screen: "BranchCleaner",
    context: {
      ...base,
      question: "which branches can I delete",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 0, lastCommit: null },
    },
    lang: `root = Screen([cleaner])
$repo = ""
$names = []
branches = Query("git_branches", {}, {branches: []})
del = Mutation("git_delete_branches", {repo: $repo, branches: $names})
delRemote = Mutation("git_delete_branches", {repo: $repo, branches: $names, remote: true})
cleaner = BranchCleaner(branches, $repo, $names, Action([@Run(del), @Run(branches)]), del, @Run(delRemote))`,
  },
  {
    id: "graph",
    label: "wat show me my git",
    screen: "GitGraph",
    context: {
      ...base,
      question: "show me my git",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 2, behind: 3, lastCommit: { subject: "Add webhook retries", pushed: false, secretFiles: [] } },
    },
    lang: `root = Screen([g])
graph = Query("git_graph", {repo: "/Users/sam/code/api", n: 14}, {commits: []})
pull = Mutation("git_pull_rebase", {repo: "/Users/sam/code/api"})
g = GitGraph(graph, [fix])
fix = ActionButton("Pull, then put your 2 on top", "git pull --rebase", Action([@Run(pull), @Run(graph)]), "primary", pull, "Pull the 3 new commits from origin/main and put your 2 on top? wat keeps a backup first.", "Caught up with origin")`,
  },
  {
    id: "agents",
    label: "wat show me my agents",
    screen: "AgentsMap",
    context: {
      ...base,
      question: "show me my agents",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 0, lastCommit: { subject: "Add webhook retries", pushed: true, secretFiles: [] } },
    },
    // the same program wat draws by itself for the question, with no model
    lang: agentsProgram(),
  },
  {
    id: "runs",
    label: "wat what runs here",
    screen: "RunsHere",
    context: {
      ...base,
      question: "what runs here",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/starter-kit", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    // the same program wat draws by itself for the question, with no model
    lang: runsProgram("/Users/sam/code/starter-kit"),
  },
  {
    id: "changed",
    label: "wat what changed",
    screen: "WhatChanged",
    context: {
      ...base,
      question: "what changed",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 1, lastCommit: { subject: "Fix flaky webhook test", pushed: false, secretFiles: [] } },
    },
    // the same program wat draws by itself for the question, with no model
    lang: whatChangedProgram("/Users/sam/code/api"),
  },
  {
    id: "whatif-force",
    label: "wat if git push --force",
    screen: "WhatIf",
    context: {
      ...base,
      question: "if git push --force",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 2, behind: 3, lastCommit: { subject: "Add webhook retries", pushed: false, secretFiles: [] } },
    },
    lang: `root = Screen([w])
facts = Query("what_if", {command: "git push --force", cwd: "/Users/sam/code/api"}, {items: []})
graph = Query("git_graph", {repo: "/Users/sam/code/api", n: 14}, {commits: []})
copy = Mutation("clipboard_copy", {text: facts.safe.run})
w = WhatIf("git push --force", facts, graph, [c])
c = ActionButton("Copy the safe version", facts.safe.command, Action([@Run(copy)]), "primary", copy, null, "Copied")`,
  },
  {
    id: "whatif-pull",
    label: "wat what would git pull --rebase do",
    screen: "WhatIf",
    context: {
      ...base,
      question: "what would git pull --rebase do",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 2, behind: 3, lastCommit: { subject: "Add webhook retries", pushed: false, secretFiles: [] } },
    },
    lang: `root = Screen([w])
facts = Query("what_if", {command: "git pull --rebase", cwd: "/Users/sam/code/api"}, {items: []})
graph = Query("git_graph", {repo: "/Users/sam/code/api", n: 14}, {commits: []})
copy = Mutation("clipboard_copy", {text: facts.safe.run})
w = WhatIf("git pull --rebase", facts, graph, [c])
c = ActionButton("Copy the safe version", facts.safe.command, Action([@Run(copy)]), "primary", copy, null, "Copied")`,
  },
  {
    id: "gif",
    label: "wat make demo.mov a gif under 10mb",
    screen: "MediaPanel",
    context: {
      ...base,
      question: "make demo.mov a gif under 10mb",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/Desktop", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null, mediaFiles: ["demo.mov"],
    },
    lang: `root = Screen([media])
$w = 0
$fps = 0
$from = 0
$to = 0
probe = Query("media_probe", {path: "/Users/sam/Desktop/demo.mov"}, {exists: false})
convert = Mutation("media_convert", {input: "/Users/sam/Desktop/demo.mov", width: $w, fps: $fps, start: $from, end: $to, format: "gif"})
media = MediaPanel(probe, $w, $fps, $from, $to, @Run(convert), convert, 10000000, "gif")`,
  },
  {
    id: "ports",
    label: "wat what's running",
    screen: "PortMap",
    context: {
      ...base,
      question: "what's running",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([map])
$pid = 0
ports = Query("ports_list", {}, {ports: []}, 5)
stop = Mutation("process_kill", {pid: $pid})
map = PortMap(ports, $pid, Action([@Run(stop), @Run(ports)]), stop)`,
  },
  {
    id: "stop-port",
    label: "wat kill whatever is on 5173",
    screen: "FixCard",
    context: {
      ...base,
      question: "kill whatever is on 5173",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: null,
    },
    lang: `root = Screen([card])
owner = Query("port_owner", {port: 5173}, {port: 5173, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
card = FixCard("What's on port 5173", "Stopping it asks first, then lets it shut down cleanly.", [], null, [who], [stop])
who = PortOwner(5173, owner)
stop = ActionButton("Stop it", "kill " + owner.pid, Action([@Run(kill), @Run(owner)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped")`,
  },
  {
    id: "ambiguous",
    label: "wat clean up",
    screen: "Chooser",
    context: {
      ...base,
      question: "clean up",
      last: { historyId: null, cmd: null, exit: null, cwd: "/Users/sam/code/api", output: null, outputSource: "none", secondsAgo: null },
      project: null, git: { ...apiGit, ahead: 0, lastCommit: null },
    },
    lang: `root = Screen([pick])
pick = Chooser("Clean up what?", [a, b, c])
a = Choice("Disk space", "Find stale node_modules, build output and caches to move to the Trash.", "what's eating my disk")
b = Choice("Old branches", "List branches already merged into main that are safe to delete.", "which branches can I delete")
c = Choice("Running servers", "See every port in use and stop the ones you forgot.", "what's running")`,
  },
  {
    id: "node-version",
    label: "npm install → engine mismatch",
    screen: "FixCard",
    context: {
      ...base,
      question: null,
      last: {
        historyId: "h_1765300900000_e5", cmd: "npm install", exit: 1, cwd: "/Users/sam/code/dashboard",
        output: "npm error code EBADENGINE\nnpm error engine Unsupported engine\nnpm error notsup Required: {\"node\":\">=22\"}\nnpm error notsup Actual:   {\"npm\":\"10.2.4\",\"node\":\"v18.19.0\"}",
        outputSource: "pipe", secondsAgo: 3,
      },
      project: { name: "dashboard", scripts: { dev: "vite" }, enginesNode: ">=22", nodeVersion: "v18.19.0", packageManager: "npm", versionManagers: ["nvm"], portFromEnv: false },
      git: null,
    },
    lang: `root = Screen([card])
tc = Query("toolchain", {cwd: "/Users/sam/code/dashboard"}, {node: {required: ">=22", installed: "v18.19.0", satisfies: false}, versionManagers: []})
copy = Mutation("clipboard_copy", {text: "nvm install 22 && nvm use 22 && npm install"})
card = FixCard("This project needs a newer Node", "dashboard requires Node 22 or later, but this shell is running 18.19.0.", ["npm error notsup Required: {\\"node\\":\\">=22\\"}", "npm error notsup Actual:   {\\"npm\\":\\"10.2.4\\",\\"node\\":\\"v18.19.0\\"}"], "v18.19.0", [need, have], [fix], "node-version")
need = Fact("Project needs", tc.node.required, true)
have = Fact("This shell has", tc.node.installed, true, "bad")
fix = ActionButton("Copy the nvm commands", "nvm install 22 && nvm use 22 && npm install", @Run(copy), "primary", copy, null, "Copied, paste it in your terminal")`,
  },
  {
    id: "missing-module",
    label: "node scripts/seed.js → Cannot find module",
    screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301100000_f6", "node scripts/seed.js", SEED_OUT), project: api, git: apiPushed },
    lang: `root = Screen([card])
add = Mutation("package_add", {cwd: "/Users/sam/code/api", names: ["dotenv"]})
rerun = Mutation("command_rerun", {historyId: "h_1765301100000_f6"})
card = FixCard("dotenv isn't installed", "scripts/seed.js loads dotenv, but api doesn't list it in package.json.", ["Error: Cannot find module 'dotenv'"], "Cannot find module", null, [fix], "missing-module")
fix = ActionButton("Add dotenv and rerun", "pnpm add dotenv && node scripts/seed.js", Action([@Run(add), @Run(rerun)]), "primary", add, "Add dotenv to api with pnpm?", "Added dotenv")`,
  },
  {
    id: "permission",
    label: "./scripts/deploy.sh → permission denied",
    screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301200000_g7", "./scripts/deploy.sh", DEPLOY_OUT), project: api, git: apiPushed },
    lang: `root = Screen([card])
exec = Mutation("chmod_exec", {path: "/Users/sam/code/api/scripts/deploy.sh"})
rerun = Mutation("command_rerun", {historyId: "h_1765301200000_g7"})
card = FixCard("deploy.sh isn't executable", "The script has no execute permission, so zsh wouldn't run it.", ["zsh: permission denied: ./scripts/deploy.sh"], "permission denied", null, [fix], "permission")
fix = ActionButton("Make it executable and rerun", "chmod u+x scripts/deploy.sh && ./scripts/deploy.sh", Action([@Run(exec), @Run(rerun)]), "primary", exec, "Make deploy.sh executable for you (u+x) and run it again?", "deploy.sh can run")`,
  },
  {
    id: "push-rejected",
    label: "git push → rejected (non-fast-forward)",
    screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301300000_h8", "git push", PUSH_OUT), project: api, git: { ...apiPushed, ahead: 2, behind: 3, lastCommit: { subject: "Add webhook retries", pushed: false, secretFiles: [] } } },
    lang: `root = Screen([card])
pull = Mutation("git_pull_rebase", {repo: "/Users/sam/code/api"})
push = Mutation("git_push", {repo: "/Users/sam/code/api", commits: 2})
card = FixCard("Someone pushed first", "origin/main has 3 new commits you don't have. Bring them in first, then push your 2.", [" ! [rejected]        main -> main (non-fast-forward)"], "non-fast-forward", [behind, ahead], [fix, send], "push-rejected")
behind = Fact("New on origin", 3)
ahead = Fact("Yours, not pushed", 2)
fix = ActionButton("Pull and replay your 2 commits", "git pull --rebase", @Run(pull), "primary", pull, "Pull the new commits from origin/main and replay your 2 on top? wat keeps a backup first.", "Caught up with origin")
send = ActionButton("Push your 2 commits", "git push", @Run(push), "secondary", push, "Push 2 commits to origin/main? They leave this machine.", "Pushed")`,
  },
  {
    id: "docker",
    label: "docker compose up → daemon not running",
    screen: "FixCard",
    context: { ...base, question: null, last: failed("h_1765301400000_i9", "docker compose up -d", DOCKER_OUT), project: api, git: apiPushed },
    lang: `root = Screen([card])
start = Mutation("docker_start", {})
rerun = Mutation("command_rerun", {historyId: "h_1765301400000_i9"})
card = FixCard("Docker isn't running", "docker compose needs the Docker daemon, and it isn't up.", ["Cannot connect to the Docker daemon at unix:///Users/sam/.docker/run/docker.sock. Is the docker daemon running?"], "Is the docker daemon running?", null, [wake], "docker")
wake = ActionButton("Start Docker and rerun", "open -a Docker && docker compose up -d", Action([@Run(start), @Run(rerun)]), "primary", start, "Start Docker Desktop, then run docker compose up -d again?", "Docker is running")`,
  },
  {
    id: "plan",
    label: "pnpm dev → old Node, missing package, port taken",
    screen: "Plan",
    context: { ...base, question: null, last: { ...failed("h_1765302000000_p1", "pnpm dev", PLAN_OUT), secondsAgo: 6 }, project: apiOld, git: apiPushed },
    lang: `root = Screen([plan])
plan = Plan("Three things stop pnpm dev", "This shell runs Node 18, dotenv isn't installed, and port 8787 is taken. One at a time; wat asks before each change.", [node, dep, port, again], "Nothing left in the way")
node = PlanStep("Copy: switch to Node 22", "api needs Node 22 or later, and this shell is on 18.19.0. Only you can switch your own shell.", "nvm use 22", @Run(copyNvm), copyNvm, null, "Copied")
dep = PlanStep("Add dotenv", "src/env.ts loads dotenv, and api's package.json doesn't list it.", "pnpm add dotenv", @Run(add), add, "Add dotenv to api with pnpm?", "dotenv is in package.json")
port = PlanStep("Stop what holds 8787", "Another process already listens on 8787, where the worker wants to be.", "kill " + owner.pid, Action([@Run(kill), @Run(owner)]), kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Port 8787 is free", owner.free)
again = PlanStep("Run pnpm dev again", "With those out of the way, the same command, typed back into your terminal.", "pnpm dev", @Run(rerun), rerun, null, "Typed into your terminal")
owner = Query("port_owner", {port: 8787}, {port: 8787, free: false, pid: 0}, 3)
copyNvm = Mutation("clipboard_copy", {text: "nvm use 22"})
add = Mutation("package_add", {cwd: "/Users/sam/code/api", names: ["dotenv"]})
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765302000000_p1"})`,
  },
];

export const exampleById = (id: string) => EXAMPLES.find((e) => e.id === id);
