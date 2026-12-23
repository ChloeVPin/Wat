# What you can ask wat

Type `wat` after a failure, or `wat` and a question. `wat --help` lists the commands of the `wat`
command itself; the shell hook, `wat run`, `wat doctor` and the pipe are in
[its README](../packages/cli/README.md). `wat guard` and `wat show me my agents` are in
[agents](coding-agents.md).

## Run this

In a project's folder, `wat run this` (or "how do I run this", or the row on the panel's first
screen) draws the steps it takes to start it: the Node its version file asks for, the install its
lockfile implies, the `.env` its example describes, the databases in its compose file, its setup
script, its dev server.

- Read from the manifest files only (`.nvmrc`, `.node-version`, `.tool-versions`, `package.json`,
  compose files, `Makefile`, `justfile`, `pyproject.toml`, `requirements.txt`, `.python-version`), by
  one tested function, [`runthis.ts`](../packages/tools/src/runthis.ts). Lockfiles are only checked for
  being there. Env files are read for their variable names, never their values. No model is asked
  and nothing leaves the machine.
- Each step runs only on its own click: wat types that one command into the terminal tab beside
  the panel, where you can see it, and reads how it ended from the tab's log. A step that is
  already true on this machine starts ticked. wat reads the Node version from the app's own
  environment, so with nvm that step may be offered though your shell already has the right one.
- A step that fails stops the plan and offers the fix screen for that command.
- From another terminal (the floating panel) a click copies the step instead.

## What runs here

`wat what runs here` (or "what does this repo run on its own", "is this folder safe to open") reads
the folder for everything it has set up to run by itself, and draws a card for each: when it runs,
what asks you first, the command, the script that command runs and the commit that put it in. The
page never answers "safe". It says what runs and when, and leaves the call to you.

- **What it reads.** The files coding agents, editors, npm, git and direnv take commands from:
  hooks and helpers in Claude Code's, Codex's, Gemini CLI's, Copilot CLI's and Cursor's settings
  (`.claude/settings.json`, `.codex/hooks.json`, `.gemini/settings.json`, `.github/hooks/*.json`,
  `.cursor/hooks.json`...), the tool servers they start (`.mcp.json`, `.vscode/mcp.json`...),
  plugins Copilot CLI installs, VS Code tasks that run when the folder opens, dev container commands,
  the install scripts in `package.json` and in each workspace package's, git hooks (husky's, a
  `core.hooksPath` inside the folder, or ones put straight into `.git/hooks`), `.envrc`, and the
  lines in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, Copilot's instructions and Cursor rules that tell
  an agent to run a script or a download. Text in those files that a person can't see (Unicode tag
  characters, characters that reorder a line, zero-width ones) gets a card of its own. The full
  list is in [`autoruns.ts`](../packages/tools/src/autoruns.ts).
- **The script behind it.** When a command runs a file in the folder, wat reads that file too: its
  size, its first lines, and whether it is packed onto one line so no one can read it through.
  Show the script quotes the lines where it reads your SSH keys or environment variables, reaches
  the internet or starts other programs. Cards that run the same script point back to the first.
- **Who put it in.** `git log` names the commit that added each entry, with its author and date,
  and the page adds that a commit's date can be set to anything.
- **Turn this off** asks first, naming the file. An entry in a JSON settings file comes out on its
  own, and every other byte of the file stays as it was. A Cursor rule, a git hook or an `.envrc`
  moves into `~/.wat/backups` whole. Either way wat keeps a copy first, and `Ctrl+Z` puts it back,
  naming the command that comes back ("Took node .github/setup.js out of settings.json"). A line in
  `AGENTS.md` or a table in Codex's TOML is left for you: the card says which line to take out.
- No model is asked. The read runs nothing from the folder and sends nothing off the machine. Files
  over 1 MB (scripts over 8 MB) and links that lead out of the folder aren't read. git is only read,
  never fetched, and a program the folder's own `.git/config` names (an fsmonitor, a textconv
  filter) doesn't run.

**After a clone.** When `git clone` or `gh repo clone` finishes in wat's terminal, wat reads the new
folder the same way, before you open it. If anything in it runs on its own, the duck stands beside
the clone's line and says how many things, and how many of them start as soon as you open the
folder or start an agent in it. When one of them starts that soon, runs a packed script or hides
text, the duck squeaks once. Click it, or press `Ctrl+.` (`Cmd+.` on a Mac), for the page. git
brings no hooks along with a clone, so cloning runs nothing from the repo; opening it in an editor
or starting an agent in it can. Settings has a switch, "Look inside what you clone", that turns the
check off.

## What changed

`wat what changed` (or "what did claude change") draws the files that changed in this folder, with a
card for each one worth a look. No model is asked and nothing leaves the machine.

- **Since when.** Since the agent started, when wat's terminal saw it start. Otherwise since this
  branch left the main one; on the main branch, since the last push; with neither, since the last
  commit.
- **What gets a card.** Something new that runs on its own (a hook, an install script, an editor task),
  a key written into a file, a test deleted, taken out or skipped, an edit to CI, a package added or
  its version changed, a lockfile that changed with no change to its manifest, and a deleted file. The
  rest are only listed. The rules are in [`changes.ts`](../packages/tools/src/changes.ts).
- **Put this file back** asks first. A changed file gets its old text back, a new one moves into
  `~/.wat/backups`, a deleted one is made again. `Ctrl+Z` brings the agent's version back. A file that
  changed again since wat read it is left alone.
- **When an agent finishes** in wat's terminal, the duck stands beside its line if something stood out:
  "Claude Code changed 6 files. 3 are worth a look." An agent that exits with an error gets no such
  duck. The switch is "Look at what agents change" in Settings.

## wat if

`wat if <command>` shows what a command would do in this folder before you run it. It never runs
it.

```bash
wat if git push --force
```

- A git command wat can play through (`push`, `pull --rebase`, `reset`, `commit --amend`, `revert`,
  `branch -d`) is drawn on your history: commits it would drop are struck through in red, new ones
  are pencilled in.
- A risky line gets the same reading the agent guard gives: the commits a force push would drop from
  origin, the uncommitted files a hard reset throws away, what is in the folders an `rm -rf` names.
- Where wat has its own version of the line, one button copies it. For a force push that would drop
  someone's commits, wat's version keeps them on a branch first, then pushes with a lease.
- When wat can read the command by itself it asks no model. Anything else, like "if I delete
  node_modules will it break", goes to the model as a question.
- Quote a command with `|`, `&&`, `;`, `>` or `*` in it: `wat if 'curl -fsSL x.sh | sh'`. Unquoted,
  your shell cuts the line before wat sees it. With the shell hook set up, wat reads the whole line
  back from it, draws all of it, and exits with 1 before an `&&` so the rest doesn't run.

## Share cards

Under a fix that worked (and under one you typed yourself, [Your turn](install.md#try-it)) there is a "share card"
link. It draws a 1200 × 630 picture in wat's hand: what was wrong, struck out; the line of output
that said so; what fixed it; the command; the duck.

- You see the picture first. One click then saves the PNG to your Downloads folder and copies it
  to the clipboard (Settings: "Ask where to save share cards" opens a save dialog instead).
  `WAT_DOWNLOADS=/some/folder` in wat's environment names another folder than the system's.
- Before anything is drawn, every string goes through the same redactor as everything wat shows,
  home folders become `~`, and long lines are cut
  ([`sharecard.ts`](../packages/tools/src/sharecard.ts)). Nothing is uploaded.

## Screens

| Screen | For | Its buttons |
| --- | --- | --- |
| FixCard | any failed command, with a drawing of the failure (port taken, Node too old, missing module, permission, push rejected, Docker down, anything else) | fix it and rerun: stop what holds the port, add the missing package with the project's own package manager, make the script runnable, start Docker, pull with a backup ref (then the push, asked on its own); copy a fix wat can't make, showing exactly what is copied |
| Plan | a failed command with several separate causes (an old Node, a missing package, a taken port) | a checklist of 2 to 6 steps, one open at a time, each its own button that asks as it would on a FixCard; `s` skips a step or, after a copy, says you did it; the rerun last |
| CommitUndo | "undo that commit", a committed `.env` | undo and keep the changes, untrack and ignore a secret, reword, revert a pushed commit; dropping a commit keeps a backup ref |
| DiskMap | "what's eating my disk" | move stale build output and caches to the Trash |
| TrashPanel | "what's in my trash", "how big is my trash" | show an item in the file manager; put one back where it came from, asked first. wat never empties the Trash |
| FolderFindPanel | "where is my invoices folder" | show a found folder in the file manager |
| FolderSizePanel | "how big is ~/Downloads", "what's taking space in this folder" | show the measured folder in the file manager |
| BranchCleaner | merged local branches across your repos | `git branch -d` (never `-D`); then their copies on origin, if any, asked separately. Branches only on origin aren't listed |
| GitGraph | "show me my git" | your history drawn; pointing at a button pencils in what it would do, and each asks first |
| PortMap | dev servers left running | stop one (SIGTERM first) |
| AgentsMap | "show me my agents", "what are my agents doing" | save an agent's uncommitted work to a branch, stop it; for a key it saved: take it out of the file, add the file to `.gitignore`, stop tracking it, open the page where you replace it |
| RunsHere | "what runs here", "is this repo safe to open", the duck beside a clone | turn one thing off (an entry out of its settings file, or a rule, git hook or `.envrc` into wat's backups); show the script it runs |
| WhatChanged | "what changed", the duck beside an agent that finished | show a file's changed lines, put it back as it was |
| WhatIf | "if git push --force" | copy wat's version of the line |
| Standup | "what did I do yesterday" | copy an editable summary of your commits, oldest first, marking any not merged yet |
| MediaPanel | a screen recording to share | ffmpeg to a GIF under a size budget |
| FieldGuide | "open my field guide" | none: it only reads the commands you have met |
| Home / Chooser | nothing failed, the question is ambiguous, or it isn't something wat does | open the right screen |

A screen says nothing about your machine until its reads are back: no "Disk is clean" before the
disk was read. If a read fails, the screen shows the machine's own error and a Try again.
