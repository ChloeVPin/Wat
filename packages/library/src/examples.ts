import type { WatContext } from "./context";

export type Example = { id: string; label: string; screen: string; context: WatContext; lang: string };

const base = {
  mediaFiles: [] as string[],
  os: "macOS 15.2",
  home: "/Users/sam",
  today: "2026-12-09",
  lastWorkday: "2026-12-08",
};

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
home = Home(ports, junk, merged, work)`,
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
ports = Query("ports_list", {}, {ports: []})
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
];

export const exampleById = (id: string) => EXAMPLES.find((e) => e.id === id);
