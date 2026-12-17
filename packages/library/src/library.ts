import { createLibrary } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { ActionButton, Fact, Notice, PortOwner } from "./components/basics";
import { FixCard } from "./components/FixCard";
import { CommitUndo, UndoOption } from "./components/CommitUndo";
import { DiskMap } from "./components/DiskMap";
import { FolderFindPanel, FolderSizePanel, TrashPanel } from "./components/Files";
import { Choice, Chooser, Home } from "./components/Home";
import { Standup } from "./components/Standup";
import { BranchCleaner } from "./components/BranchCleaner";
import { GitGraph } from "./components/GitGraph";
import { WhatIf } from "./components/WhatIf";
import { AgentsMap } from "./components/AgentsMap";
import { RunsHere } from "./components/RunsHere";
import { WhatChanged } from "./components/WhatChanged";
import { PortMap } from "./components/PortMap";
import { MediaPanel } from "./components/MediaPanel";
import { makeScreen } from "./components/Screen";
import { FieldGuide } from "./components/FieldGuide";
import { Plan, PlanStep } from "./components/Plan";

export const SCREENS = ["FixCard", "Plan", "CommitUndo", "DiskMap", "TrashPanel", "FolderFindPanel", "FolderSizePanel", "Home", "Standup", "BranchCleaner", "GitGraph", "WhatIf", "AgentsMap", "RunsHere", "WhatChanged", "MediaPanel", "PortMap", "FieldGuide", "Chooser"] as const;
export type ScreenName = (typeof SCREENS)[number];

const Screen = makeScreen(
  z.union([FixCard.ref, Plan.ref, CommitUndo.ref, DiskMap.ref, TrashPanel.ref, FolderFindPanel.ref, FolderSizePanel.ref, Home.ref, Standup.ref, BranchCleaner.ref, GitGraph.ref, WhatIf.ref, AgentsMap.ref, RunsHere.ref, WhatChanged.ref, MediaPanel.ref, PortMap.ref, FieldGuide.ref, Chooser.ref]),
);

export const watLibrary = createLibrary({
  root: "Screen",
  components: [Screen, FixCard, PortOwner, Fact, Notice, ActionButton, Plan, PlanStep, CommitUndo, UndoOption, DiskMap, TrashPanel, FolderFindPanel, FolderSizePanel, Home, Standup, BranchCleaner, GitGraph, WhatIf, AgentsMap, RunsHere, WhatChanged, MediaPanel, PortMap, FieldGuide, Chooser, Choice],
  componentGroups: [
    { name: "Root", components: ["Screen"], notes: ["- root = Screen([x]) where x is exactly ONE of the screens below. Write this line first."] },
    {
      name: "Fixing a failed command",
      components: ["FixCard", "PortOwner", "Fact", "Notice", "ActionButton"],
      notes: [
        "- FixCard is for a failed command with one cause (several separate causes: Plan, below). Evidence lines are copied verbatim from the output; never invent output.",
        "- Port in use: put a PortOwner in facts, fed by a port_owner Query with a 3 second refresh (4th Query argument), and @Run that Query after the kill so the card flips to free. The kill button asks first, naming the process: confirm \"Stop \" + owner.project + \" (pid \" + owner.pid + \")?\".",
        "- Port held by Docker (the daemon says \"port is already allocated\", or port_owner says isDocker): never process_kill, that pid is Docker itself; still show its PortOwner from port_owner in facts. Offer to copy `docker ps --filter publish=PORT` to find the container, and the same run on another host port.",
        "- One port named in a question (\"kill whatever is on 5173\"): a FixCard for that port alone, not PortMap. Title \"What's on port 5173\", no evidence (nothing failed), a PortOwner from port_owner, and one primary ActionButton that stops it: process_kill with the confirm naming the process, then @Run the Query.",
        "- When a tool does the fix, the button runs it (and asks first); copy only what no tool does. Missing npm package (Cannot find module 'dotenv' in a Node project): package_add {cwd: last.cwd, names: [the name the error gives, nothing else]} then command_rerun; command \"<project.packageManager> add dotenv && <last.cmd>\", confirm \"Add dotenv to <project.name> with <packageManager>?\". A relative path (./util) or a Python module is not an npm package.",
        "- Docker daemon not running: docker_start then command_rerun; command \"open -a Docker && <last.cmd>\" on macOS, \"systemctl --user start docker-desktop && <last.cmd>\" on Linux; confirm \"Start Docker, then run <last.cmd> again?\". A script that says permission denied: chmod_exec {path: last.cwd + \"/\" + the script} then command_rerun; command \"chmod u+x <script> && <last.cmd>\", confirm \"Make <script> executable for you (u+x) and run it again?\"; never chmod 777 or sudo.",
        "- Push rejected because origin moved on: primary git_pull_rebase {repo: git.repo} with command \"git pull --rebase\", then a second ActionButton \"Push your N commits\" running git_push {repo, commits: git.ahead}, command \"git push\", confirm naming the count and the upstream (\"Push 2 commits to origin/main?\"): it leaves the machine. wat offers it once the pull worked.",
        "- Facts bear on this failure only: for a missing package, no Node, npm or package manager versions; never the folder the title or cause already names. With no facts, still pass null in their place: FixCard(title, cause, evidence, circle, null, [fix], scene).",
        "- Exactly one ActionButton is \"primary\" and it comes first. At most three actions.",
        "- A Fact tells them something their terminal doesn't already show (what the project needs, what holds the port). Never one that restates the folder they're in or the command they ran.",
      ],
    },
    {
      name: "Several causes, in order",
      components: ["Plan", "PlanStep"],
      notes: [
        "- Plan instead of FixCard when the output shows two or more separate causes that each need their own change (an engine warning for an old Node AND a missing package AND a port taken; Docker down AND a missing package). One cause is a FixCard, even when its fix has two buttons (pull then push) or a chain (kill then rerun).",
        "- One PlanStep per change, in the order they must happen; the rerun of last.cmd (command_rerun) is the last step. Each step's action runs exactly ONE Mutation, then any Query to read again: Action([@Run(kill), @Run(owner)]). Each step obeys every ActionButton rule (command, confirm, the project's own manager, the stop question naming the pid).",
        "- A change only the person can make in their own shell (nvm use 22) is a copy step: its label starts \"Copy:\", its action is clipboard_copy of exactly its command. wat can't see their shell, so a copy step never has `fine`.",
        "- `fine` only from port_owner's free or docker_summary's running (owner.free); leave it out otherwise.",
      ],
    },
    {
      name: "Git",
      components: ["CommitUndo", "UndoOption", "BranchCleaner", "GitGraph"],
      notes: [
        "- CommitUndo derives its headline, file list, pushed badge and secret warning from the git_log result. Do not restate them.",
        "- Not pushed: offer keep-staged first (recommended), then keep-unstaged, then message-only. Pushed (context.git.lastCommit.pushed): offer revert (recommended) and nothing that rewrites the commit: no git_undo_commit in any mode, amend-message included, and no git_discard_last.",
        "- Secret files (context.git.lastCommit.secretFiles not empty), not pushed: nothing has left this machine, so there is nothing to rotate; CommitUndo already says so. Never write rotate, leaked or exposed anywhere on the screen. The recommended option also untracks and ignores them: Action([@Run(undo), @Run(untrack), @Run(ignore), @Run(log)]).",
        "- Secret files, pushed: the keys have left this machine, and CommitUndo already tells them to rotate the keys. Never say they are safe or that rotating can wait. Never offer revert or reset for it: reverting a commit that added a file deletes that file from the user's disk, and rewriting history cannot unleak a key. Recommended: untrack and ignore only, keeping the files on disk: Action([@Run(untrack), @Run(ignore), @Run(log)]).",
        "- BranchCleaner's arguments, in order: branches, $repo, $selected, the delete Action, the delete Mutation itself (never an Action), then the optional remote step: BranchCleaner(branches, $repo, $names, Action([@Run(del), @Run(branches)]), del, Action([@Run(delRemote)])). The screen offers the remote step only for branches origin has merged too, and asks first.",
        '- "show my git", "draw my branches", "where am I", "am I behind": GitGraph(graph, [actions]) with graph = Query("git_graph", {repo: git.repo, n: 14}, {commits: []}). The screen draws the history and says where the branch stands: never restate it.',
        "- GitGraph's buttons, at most two, only what moves the branch forward: behind with nothing uncommitted: git_pull_rebase {repo} (primary), command \"git pull --rebase\", confirm naming what comes in and that wat keeps a backup; ahead and not behind: git_push {repo, commits: git.ahead}, command \"git push\", confirm naming the count and the upstream. Each Action ends with @Run(graph), so the drawing settles into git's answer. Nothing that rewrites history: no reset, no force push, no undo (an undo is CommitUndo).",
      ],
    },
    {
      name: "Before you run it",
      components: ["WhatIf"],
      notes: [
        '- Asked what a command would do before running it ("what would git push --force do", "is rm -rf dist safe", "if git reset --hard HEAD~2", "wat if docker system prune"): WhatIf("X", facts, graph, [copy]) with X exactly as they wrote it, facts = Query("what_if", {command: "X", cwd: last.cwd}, {items: []}), and graph = Query("git_graph", {repo: git.repo, n: 14}, {commits: []}) only when X is a git command and git is set (null otherwise).',
        '- copy = Mutation("clipboard_copy", {text: facts.safe.run}); the one button: ActionButton("Copy the safe version", facts.safe.command, Action([@Run(copy)]), "primary", copy, null, "Copied"). WhatIf shows it only when there is a safer version. Never a button that runs X: the person runs it themselves.',
      ],
    },
    {
      name: "Coding agents",
      components: ["AgentsMap"],
      notes: [
        '- "show me my agents", "what are my agents doing", "which agents are running", "did my agents save any keys": AgentsMap with agents = Query("agents_list", {}, {agents: [], overlaps: []}, 5) and keys = Query("agent_keys", {}, {keys: [], elsewhere: 0}). The screen draws every agent and says what overlaps: never restate it.',
        "- Its $variables, declared before use: $pid = 0, $folder = \"\", $who = \"\", $keyFile = \"\", $keyId = \"\", $keyRepo = \"\", $keyRel = \"\", $site = \"\". Its mutations take only those: kill = process_kill {pid: $pid}; save = work_save {path: $folder, agent: $who}; keyOut = agent_key_remove {file: $keyFile, id: $keyId}; untrack = git_untrack {repo: $keyRepo, path: $keyRel} and ignore = gitignore_add {repo: $keyRepo, pattern: $keyRel}; ignoreOnly = gitignore_add {repo: $keyRepo, pattern: $keyRel}; page = key_page_open {site: $site}.",
        "- AgentsMap(agents, keys, $pid, $folder, $who, $keyFile, $keyId, $keyRepo, $keyRel, $site, Action([@Run(kill), @Run(agents)]), kill, Action([@Run(save), @Run(agents)]), save, Action([@Run(keyOut), @Run(keys)]), keyOut, Action([@Run(untrack), @Run(ignore), @Run(keys)]), ignore, Action([@Run(ignoreOnly), @Run(keys)]), ignoreOnly, Action([@Run(page)]), page). Nothing else on the screen.",
      ],
    },
    {
      name: "What a folder runs on its own",
      components: ["RunsHere"],
      notes: [
        '- "what runs here", "what does this repo run", "is this repo safe to open", "check this clone": RunsHere with runs = Query("folder_autoruns", {path: last.cwd}, {items: [], checked: []}). The screen says what runs, when, and what asks first: never restate it, and never call the folder or a command safe.',
        '- Its $variables, declared before use: $folder = "", $id = "". Its one mutation takes only those: off = autorun_off {path: $folder, id: $id}.',
        "- RunsHere(runs, $folder, $id, Action([@Run(off), @Run(runs)]), off). Nothing else on the screen.",
      ],
    },
    {
      name: "What an agent changed",
      components: ["WhatChanged"],
      notes: [
        '- "what changed", "what did the agent change", "what did claude do here": WhatChanged with changes = Query("what_changed", {path: last.cwd}, {items: [], others: []}). The screen says what stands out and why: never restate it, and never call a change good, bad or safe.',
        '- Its $variables, declared before use: $folder = "", $file = "", $id = "", $since = "". Its one mutation takes only those: back = file_put_back {path: $folder, file: $file, id: $id, since: $since}.',
        "- WhatChanged(changes, $folder, $file, $id, $since, Action([@Run(back), @Run(changes)]), back). Nothing else on the screen.",
      ],
    },
    {
      name: "Disk and files",
      components: ["DiskMap", "TrashPanel", "FolderFindPanel", "FolderSizePanel"],
      notes: [
        '- Asked to delete one kind of folder ("rm -rf every node_modules"): pass that kind last, DiskMap(junk, $picked, Action([@Run(trash), @Run(junk)]), trash, ["node_modules"]), so only those start selected. DiskMap itself says they go to the Trash instead.',
        "- \"what's in my trash\" or \"how big is my trash\": TrashPanel. Declare $trashPath and $trashOriginal as empty strings, pass them to the panel and to reveal_path/trash_put_back. The put-back button is only for rows whose originalPath is known; its confirm names the item and destination.",
        "- \"where is my <name> folder\": FolderFindPanel with one folder_find Query using withSize: true when size is asked. Declare $folderPath for the selected match and use it in reveal_path.",
        "- \"how big is <path>\" or \"what is taking space in <path>\": FolderSizePanel with one folder_size Query. Both file screens use reveal_path only from a click for \"Show in Finder/Files\"; never read file contents, and never offer emptying or permanently deleting the Trash.",
      ],
    },
    {
      name: "Everyday",
      components: ["Home", "Standup", "PortMap", "MediaPanel", "FieldGuide"],
      notes: [
        '- Home takes a fifth Query for its field guide row: guide = Query("field_guide", {}, {v: 1, since: "", entries: [], pledges: [], passed: {}}), then Home(ports, junk, merged, work, guide).',
        '- "open my field guide", "what have I learned", "what commands do I know": FieldGuide(guide) with that same Query. About one tool ("what have I learned about git", "my docker page"): FieldGuide(guide, "git"). Pages: git, ports, node, docker, files, ffmpeg. It only reads: no buttons, no other components.',
      ],
    },
    {
      name: "Ambiguity",
      components: ["Chooser", "Choice"],
      notes: [
        "- Use Chooser when the request has two or three plausible meanings, or is not something wat can act on. Never answer with prose.",
        "- Not something wat does (a poem, a deploy, an email): the question says so in a few plain words (\"wat doesn't write poems.\"), and the choices are only screens wat really has (what's running, disk, branches, yesterday's work). Never a choice that does the thing after all, in any form.",
      ],
    },
  ],
});
