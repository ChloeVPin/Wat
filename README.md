# wat

**A command fails. You type `wat`. One hand-drawn screen fixes it, with real buttons. Not a chat.**

**Site: [ohwat.vercel.app](https://ohwat.vercel.app)** · the demo runs at [/demo](https://ohwat.vercel.app/demo).

<picture><source srcset="https://raw.githubusercontent.com/ChloeVPin/Wat/main/docs/demo.webp" type="image/webp"><img src="docs/demo.gif" alt="The web demo. npm run dev failed because port 3000 is taken; wat's panel draws who holds it, old-landing, asleep on the port. Stop it and rerun asks &quot;Stop old-landing?&quot;, and one more click has the app running on :3000. Then wat why is my disk full, typed in the terminal: 41.2 GB of old build output, one more question, and it is in the Trash."></picture>

_The web demo, recorded screens and real clicks: a taken port freed and the command run again, then a
question typed in the terminal and 41.2 GB of stale build output moved to the Trash. Each change asks
first, naming what it touches. ([MP4](docs/demo.mp4))_

## Try it

**In your browser: [the wat demo](https://ohwat.vercel.app/demo)**, a simulated machine. Nothing touches your computer.

Or run the same demo locally (Node 22, pnpm 10: `corepack enable`):

```sh
git clone https://github.com/ChloeVPin/Wat && cd Wat
pnpm install
pnpm demo            # http://127.0.0.1:5199
```

Type `wat` in the fake terminal, or pick a bad moment under it. With no model set the demo replays
recorded screens and its footer says "Recorded response". Set `WAT_API_KEY`, `WAT_BASE_URL` and
`WAT_MODEL` (any OpenAI-compatible, Responses or Anthropic endpoint) and a live model draws them.

## Install

**Download: [the latest release](https://github.com/ChloeVPin/Wat/releases/latest)** (v0.1.7), built and checked by `.github/workflows/release.yml`:

- **macOS** (`arm64` for Apple silicon, `x64` for Intel): open the `.dmg` and drag wat to
  Applications. It is signed ad hoc, not with an Apple Developer ID, and not notarized, so the first
  launch says macOS can't verify it: click Done, then in System Settings → Privacy & Security click
  **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/wat.app` once).
- **Linux** (x64): the `.deb` (`sudo apt install ./wat-*.deb`), the `.AppImage` (`chmod +x`, then run it;
  Ubuntu 24.04 needs `sudo apt install libfuse2t64` for any AppImage), or the `.tar.gz` (run `wat-app`
  inside). Ubuntu 24.04 and later keep apps without an AppArmor rule from Chromium's sandbox: the `.deb`
  installs one and the AppImage's launcher copes, but for the `.tar.gz` make its sandbox helper setuid
  once: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

Or build it from a checkout (Node 22, pnpm 10, git):

```sh
git clone https://github.com/ChloeVPin/Wat && cd Wat
pnpm install
pnpm package                      # Linux: AppImage, .deb, .tar.gz in apps/panel/dist/
pnpm --filter @wat/panel package:mac   # on a Mac: .dmg and .zip
```

Or run it straight from the checkout, no packaging:

```sh
pnpm install
pnpm --filter @wat/cli build && npm install -g ./packages/cli   # puts `wat` on your PATH
wat setup                         # adds the shell hook (zsh, bash or fish): shows the diff, asks first
pnpm --filter @wat/panel start    # wat's terminal opens; the duck is in the menu bar / tray; Alt+Space shows or hides it
```

**wat is a terminal.** Opening the app (the Dock, the app menu, a `.desktop` launcher) opens a
terminal window running your own shell (`$SHELL`, with your rc files, in the folder you were last
in). Use it like any other; when something fails, type `wat` and the panel opens in the same
window, beside the terminal, already knowing the command, its exit code and its output. It needs no
setup: nothing is added to your rc files for it, and the shell is told where it is by a script wat
passes at start (zsh, bash and fish; any other shell runs, without the log). `Esc` or the cross puts
the panel away. `Ctrl+Shift+C` / `Ctrl+Shift+V` copy and paste (`Cmd+C` / `Cmd+V` on a Mac). The
window comes back where you left it. In any other terminal, wat works as before: the hook below and
the floating panel.

What wat's terminal does on top of that:

- **It catches failures.** A command that fails gets a small duck beside its prompt, and its fix is
  drawn behind the terminal while you read the error. Click the duck or press `Ctrl+.` (`Cmd+.` on a
  Mac) and the panel opens on that screen, usually already finished. Not for `Ctrl+C`, `grep`
  finding nothing, `test`, `diff`, a bare `false`, or leaving an editor or ssh. Only the latest
  failure's screen is kept, and a new command cancels one still being drawn. What is sent to your
  model is exactly what typing `wat` would send, once per caught failure; Settings has a switch for
  the duck and one for drawing ahead (off: nothing is asked until you open the duck).
- **Its output is clickable.** `file:line[:col]` paths that exist (from the folder the command ran
  in) open in your editor at that line: `$VISUAL` / `$EDITOR` when it names a GUI editor wat knows
  (VS Code, Cursor, Zed, Sublime, JetBrains, and a few more), started directly and never through a
  shell; otherwise the file opens with your system's default app. A port opens the panel on who
  holds it, a pid in an obvious place (`pid 4312`, `PID: 4312`) on what that process is, both read
  from your machine with no model asked; stopping either still asks first. The error line of a
  failed command opens its fix. `http` and `https` links open in the browser with `Ctrl`/`Cmd`+click.
  Version numbers, times of day, hashes and IPv6 addresses are left alone.
- **It tells you when a long command is done.** A command that ran 10 seconds or more and ends
  while wat's window isn't focused, or in a tab that isn't in front, sends one notification:
  `✓ npm test finished in 1m 12s` or `✗ npm test failed (exit 1)`. Clicking it brings that tab
  forward, and opens the fix if the command failed. Never for full-screen programs (vim, less, htop,
  ssh and the like). The switch and the seconds are in Settings.
- **An agent waiting on you taps its tab.** When Claude Code asks to go on, or has a question, in a
  tab you aren't looking at, a small duck stands on that tab and its tooltip says what it asked. One
  notification goes out too, with the switch above. A yellow dot marks a tab whose agent is done and a
  red one an agent that stopped with an error; both go when you look at the tab. Claude Code 2.1.295
  and later says all this through OSC 7501, the program status protocol from
  [Rex](https://www.superlogical.com/rex/docs/build/program-status), with nothing to set up. Codex
  taps through OSC 9 or the bell, and any program can ask for a notification with OSC 9 or OSC 777.
  The only thing wat writes into the tab is the protocol's answer when a program asks what it
  understands.
- **Drop a file on the terminal to type its path.** Each file you drop from Finder or your file
  manager is typed at the cursor as its path, quoted for the shell, with a space after it. Paste a
  screenshot (`Cmd+V` on a Mac, `Ctrl+Shift+V` elsewhere) and wat saves it in `~/.wat/pastes` and
  types that path, ready for an agent that reads pictures, like Claude Code. Nothing runs until you
  press Enter.
- **Everything wat can do, in one list.** `Cmd+P` on a Mac, `Ctrl+Shift+P` elsewhere (plain `Ctrl+P`
  stays your shell's), opens it over the terminal: one line per command, in a few groups under small
  headings, then the questions you asked lately. Type a few words in any order to find a line (one list
  then, best first), `↑`/`↓` to move, `Enter` to run it, `Esc` to close. A line asks the panel what
  typing its `wat ...` in that tab would ask, and nothing is typed into your shell. `wat if` and
  `wat how big is` fill in the field, and you type the command or folder after them.
- **Tabs.** `Cmd+T` / `Cmd+W` / `Cmd+1`..`9` on a Mac; `Ctrl+Shift+T` / `Ctrl+Shift+W` / `Ctrl+1`..`9`
  elsewhere (plain `Ctrl+T` and `Ctrl+W` stay your shell's), `Ctrl+Tab` to cycle, drag to reorder.
  Each tab is its own shell with its own log, and `wat` typed in a tab is about that tab. The strip
  shows each tab's folder and a dot when its last command failed or one is running; closing a tab
  with something running asks first. On quit wat writes down each tab's folder and title, and how
  its panes are split (no commands, no output), and opens them again next time; "Fresh start" in
  Settings turns that off.
- **Split a tab.** `Cmd+D` splits right and `Cmd+Shift+D` splits down on a Mac; `Ctrl+Shift+O` and
  `Ctrl+Shift+E` elsewhere, or "Split right" / "Split down" in the palette. The new pane is its own
  shell in the folder you were in. `Cmd+Option+arrow` (`Ctrl+Alt+arrow` elsewhere) moves between
  panes, the line between two panes drags, and `Cmd+W` / `Ctrl+Shift+W` closes the pane in front.
- **Closed a tab by mistake?** `Cmd+Shift+T` on a Mac, or "Reopen closed tab" in the palette
  elsewhere, opens it again: a new shell in the same folder, with its last lines shown dimmed above
  the prompt. A program that was running there is not started again, and the tab says so. wat keeps
  the last 10 closed tabs in the window's memory and writes none of them to disk.
- **It says when a new version is out.** Once a day wat asks api.github.com for the newest version
  number. The request carries `User-Agent: wat/<version>` and nothing about you or your machine.
  When there is a newer one, a quiet line at the right of the window's top band says
  `wat 0.1.7 is out · What's new`. A click opens that release's page in your browser, where the
  downloads are, and × hides that version for good. Downloading and installing it stay yours.
  The switch, "Tell me when a new version is out", is in Settings, which also says when wat last asked.

Then break something and type `wat` (in wat's terminal, or in your own once `wat setup` has run), or ask: `wat why is my disk full`. `wat doctor` checks the whole
setup and says what to fix. Each fix wat runs draws a line in your field guide (`g` in the panel,
or `wat open my field guide`). Under a fix that worked, `t` says you'll type that one yourself next
time: then the panel waits, shows the command as a drawing with its parts left blank, and reads
what you type from the shell hook's record (it runs nothing); typed with exit 0, it's stamped in
your guide. `wat forget` empties it. `scripts/demo-setup.sh` builds a throwaway playground (a port squatter, a
committed `.env`, stale build folders, merged branches); `scripts/demo-reset.sh` removes it.
If Electron exits at start because its sandbox can't run (as root, or some Linux setups), start it
with `pnpm --filter @wat/panel start --no-sandbox`.

The first time you open the app, a short welcome comes first, beside the terminal: pick how the
terminal looks, bring your settings over from Ghostty, iTerm2, kitty, Alacritty or WezTerm (a button
for each one whose config is on this machine; a click reads that file and never writes to it), and
set up the agent guard for the coding agents that have run here. Every step can be skipped, and all
of it is in Settings too. Then Settings offers **wat in your terminal**. It shows exactly what it
would do (`~/.local/bin/wat`, a link to the app's own `wat` command, and the lines it adds to
`~/.zshrc`, `~/.bashrc` (`~/.bash_profile` on macOS) or fish's config, with a backup), and changes
nothing until you click. No Node needed: the command runs on the app's own runtime, which is what
that costs: [`docs/safety.md`](docs/safety.md#the-wat-command-in-the-app).

To check a build the way a user would meet it (scratch home, no Node on PATH, the Settings step, a
port conflict in zsh in tmux, the packaged `wat`, the same failure in wat's own terminal and `wat`
typed there, `wat` starting the app, the offer to replace an
out-of-date `wat`, screenshots in light and dark): `node apps/panel/scripts/packaged-e2e.cjs --from
<package>`, where the package is the `.tar.gz`, `.AppImage`, an installed directory (`/opt/wat`), the
Mac `.zip` or a `wat.app` (on Linux, under `xvfb-run -a -s "-screen 0 2560x1800x24"`; needs tmux, zsh
and python3; add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for a live model). `release.yml` runs it on
each Linux package and on macOS.

## How it works

1. `wat` sends the model what failed: the command, its exit code, the last lines of output and a few
   facts, secrets redacted. Never file contents.
2. The model writes one screen in [OpenUI Lang](https://www.npmjs.com/package/@openuidev/react-lang),
   from wat's library of hand-drawn components, and it renders while it streams.
3. `Query(...)` reads the machine; `Mutation(...)` names a typed tool, and only a button's action can
   run one. The model never gets a shell.
4. A guard checks every statement as it streams and the whole program at the end
   ([`guard.ts`](packages/library/src/guard.ts), shared by the app, the hosted demo and the evals).
   A failing screen gets one repair round, then a plain fallback screen.
5. Anything that changes your machine takes a second click that names what it touches ("Stop
   old-landing? node · pid 48211"). **What wat sent**, in the footer, shows exactly what the model saw,
   and **How wat knows**, beside it, shows where each part of the screen came from.

<details>
<summary>The port fix, as the model writes it</summary>

```
root = Screen([card])
owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})
card = FixCard("Port 3000 is taken", "Another process is already listening on port 3000, so next dev could not start.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [who], [fix])
who = PortOwner(3000, owner)
fix = ActionButton("Stop it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(owner), @Run(rerun)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped and rerunning")
```

</details>

## Safety

- Only your click runs a mutation, and anything destructive asks first, naming exactly what it touches.
- Reversible first: folders go to the Trash, dropping a commit leaves a backup ref, branches go only
  once merged (`git branch -d`), a stop is SIGTERM first. Only your code roots and known caches.
- A change that leaves the machine (a push, deleting merged branches on origin) is its own button,
  and its question says what goes where.
- No shell from the model: typed, validated tools, and a rerun types back exactly the command that failed.
- Secrets are redacted before anything reaches a model, and file contents are never sent. File and folder questions return names, sizes and dates only, inside your home folder (Trash excepted); private key, mail, browser-profile and cloud-credential folders are never read.
- Besides your model, wat asks one thing of the internet on its own: once a day, api.github.com for
  the newest version number, with nothing about you or your machine in the request. Settings turns it off.
- API keys stay in the app's main process, encrypted with the OS keychain where there is one; the panel
  can set a key, never read one.
- wat never re-runs a failed command to get its output: it reads your terminal's scrollback or a pipe.
- In wat's own terminal the panel is a separate page with no way to the shell: a rerun is typed
  there only by your click, and only at an empty prompt. The log of what ran stays in memory, redacted.
- Keys typed for the terminal never press a button.
- The agent guard only ever answers "allow" after a click on Allow, for that one command. It reads
  (git's refs and status, sizes, docker's lists), never fetches, never runs the command itself.
- wat never empties the Trash or deletes anything permanently.
- A key in an agent's settings is shown by its kind (`[GitHub token]`), never its value. Taking it out
  of the file keeps a copy of the file first (`~/.wat/backups`, mode 600).
- `wat what runs here`, and the duck after a clone, only read. Nothing from the folder runs, not even
  a program its own git config names. The page never calls a folder safe, and turning one thing off
  keeps a copy of its file first.
- `Ctrl+Z` (or Undo in the footer) names what it would put back, and a second press puts it back:
  from the Trash, from the backup ref, the line wat added. If anything changed since, it changes
  nothing and says how to do it by hand.

Every rule, and the file that enforces it: [`docs/safety.md`](docs/safety.md).

## Guard coding agents

A coding agent in your terminal wants to run `git push --force`, `git reset --hard`, `rm -rf`, a
script piped into a shell. wat shows what that command would do on this machine before it runs:
the commits on the remote it would drop (from your clone's own refs; wat never fetches), the
uncommitted files it would discard, what is in each folder and whether git ignores it. Then three
buttons: **wat's version** where there is one (the commits a force push would drop kept on a
branch, then `--force-with-lease`; a stash first; the Trash instead of `rm -rf`; download the
script and print it), **Deny**, **Allow once**.

Settings, "Guard coding agents" has a row for each agent below. It names the file and shows the
exact JSON, then adds one hook on a click; Remove takes out exactly that and nothing else. From a
terminal: `wat guard install <agent>` and `wat guard uninstall <agent>`, with `--project` for the
file in the folder you're in.

| Agent | `<agent>` | Your file | A project's file |
| --- | --- | --- | --- |
| Claude Code | `claude` | `~/.claude/settings.json` | `.claude/settings.json` |
| Codex | `codex` | `~/.codex/hooks.json` | `.codex/hooks.json` |
| GitHub Copilot CLI | `copilot` | `~/.copilot/hooks/wat-guard.json` | `.github/hooks/wat-guard.json` |
| Gemini CLI | `gemini` | `~/.gemini/settings.json` | `.gemini/settings.json` |
| Cursor | `cursor` | `~/.cursor/hooks.json` | `.cursor/hooks.json` |

- **Codex** runs a new or changed hook only once you trust it: open `/hooks` in Codex and trust wat's.
- **Copilot** reads every file in its hooks folder, so wat's hook is a file of its own. Removing the
  hook removes that file.
- **Gemini CLI** allows comments in its settings. wat doesn't rewrite a file with comments in it; it
  shows the JSON to add by hand instead.
- **Anything else**: `wat guard -- <command>` exits 0 to go ahead, 2 for no (the reason on stderr),
  3 when wat couldn't ask.
- A command that isn't risky is answered at once, with no screen. What counts is one tested function,
  [`risk.ts`](packages/tools/src/risk.ts).
- wat never allows by itself. Not running, no answer in 60 seconds (Settings), the panel closed, any
  error: the agent's own permission settings decide, as if wat weren't there.

## Your agents

`wat show me my agents` (or "what are my agents doing") draws every coding agent running on this
machine, a card each: who it is, how long it has run and its memory; its folder and branch, and
"worktree of api" when it works in a linked worktree; the files it changed since its base branch, how
many of them aren't in a commit yet and when it last wrote one; the ports its programs listen on.

- A red line joins two agents changing the same file, and the line under the title names it. Two
  agents in one folder are joined too: their changes mix.
- When [the guard](#guard-coding-agents) asked you about one of an agent's commands today, its card
  says so: how many, how each ended (you denied it, gave it wat's version, allowed it once, or
  didn't answer and the agent's own settings decided) and the last command. The app writes one line
  per question to `~/.wat/guard-log.jsonl` (mode 600): the agent, its folder, the command as the panel
  showed it (secrets redacted) and how it ended. Lines go after two days; `wat forget` deletes the
  file. The guard knows which agent asked and from which folder, not which process, so two Claude
  Code sessions in one repo share their day.
- It finds Claude Code, Codex, Copilot CLI, Gemini CLI and its successor Antigravity CLI, Cursor's
  agent and Grok Build: the agent itself, not its helpers (`claude mcp`, `codex mcp-server`, an
  agent's shell tool). What counts is one tested function, `agentOf` in
  [`agents.ts`](packages/tools/src/agents.ts).
- No model is asked and nothing leaves the machine. The screen reads the process list, each agent's
  folder and what git says about it, and the ports; it reads the agents again every 5 seconds while
  it is open, so one that ends leaves by itself.

**Keys your agents saved.** "Yes, don't ask again" on a `curl -H "Authorization: Bearer …"` and some
agents save the command as typed, key and all, in a settings file that git may commit. wat reads
these files for keys:

| Agent | In each repo and worktree | In your home folder |
| --- | --- | --- |
| Claude Code | `.claude/settings.local.json` and `.claude/settings.json` (in subfolders too, unless git ignores them), `.mcp.json` | `~/.claude/settings.json`, `~/.claude/settings.local.json`, `~/.claude.json` |
| Codex | `.codex/config.toml`, `.codex/rules/*.rules` | `~/.codex/config.toml`, `~/.codex/rules/default.rules` |
| Copilot CLI | `.github/copilot/settings.json`, `.github/copilot/settings.local.json`, `.github/mcp.json` | `~/.copilot/` `config.json`, `settings.json`, `mcp-config.json`, `permissions-config.json` |
| Gemini CLI, Antigravity CLI | `.gemini/settings.json` | `~/.gemini/settings.json`, `~/.gemini/policies/auto-saved.toml`, `~/.gemini/antigravity-cli/settings.json` |
| Cursor's agent | `.cursor/cli.json`, `.cursor/mcp.json`, `.cursor/permissions.json` | `~/.cursor/cli-config.json`, `~/.cursor/mcp.json`, `~/.cursor/permissions.json` |
| Grok Build | `.grok/config.toml` | `~/.grok/config.toml`, `~/.grok/sessions/*/permission.toml` |

Each agent's own folder setting is followed (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`,
`GEMINI_CLI_HOME`, `CURSOR_CONFIG_DIR`, `GROK_HOME`). A key in a repo gets a line on that agent's
card and a card of its own: which kind of key, which file, and how far it got (git ignores
the file; `git add .` would commit it; it is in a commit; that commit was pushed). The key is never
shown, only its kind: `[GitHub token]`. Keys in your home folder are counted, not listed: they never
were in a repo.

Every button asks first, naming what it touches:

- **Save its work** copies the agent's uncommitted files to a new branch,
  `wat/saved/codex-20261218-101500`, on top of its HEAD: exactly the files `git status` lists
  (changed, staged and new), so never an ignored file or one git status hides on purpose
  (`--skip-worktree`, `--assume-unchanged`). git writes the copy from an index of wat's own, so the
  agent's files, staging and branch stay exactly as they were, and it keeps working. Undo says how
  to delete the branch.
- **Stop** stops that one agent (SIGTERM), naming it, its folder and its pid. What it changed stays in
  the folder. Stopping can't be undone; Undo says how to start it again.
- **Take it out of the file** removes the one saved approval with the key in it (an entry in Claude
  Code's `permissions.allow`, Gemini CLI's `tools.allowed`, a Copilot or Cursor approval): only that
  entry and its comma are cut out of the text, and every other byte of the file stays as it was,
  with its mode. A copy of the file goes to `~/.wat/backups` (mode 600) first, and Undo puts it back,
  as long as nothing has changed the file since. If the agent writes the file while wat is at it, wat
  changes nothing. Only approvals come out, because taking one out only makes the agent ask again: a
  key in a deny or ask rule (`permissions.deny`, `permissions.ask`, `tools.exclude`) stays, since
  taking that rule out would let the agent do more. wat edits JSON settings only: an approval in a
  TOML or rules file (Codex, Gemini CLI, Grok Build) is left for you. A key in an agent's `env` or an
  MCP server's settings is part of what the agent needs, so it isn't taken out either: replace it,
  and stop git from tracking the file.
- **Add it to .gitignore** and **Stop tracking the file** are the buttons the committed `.env` fix has.
- **Replace it at GitHub** (or Anthropic, OpenAI, AWS, Google Cloud, Stripe, Slack) opens that site's
  page for keys. A key that has left the machine works until you replace it there.

### Hand it to your agent

Some failures are bigger than a button. On a failure's screen, or lines you selected, the button
under wat's fix hands the problem to the coding agent running in one of wat's tabs: **Hand to Claude
Code** (or Codex, Gemini CLI, and so on). A click types it into the agent's input and brings that tab
to the front, and nothing is sent: it waits there for your Enter. What is typed is a few lines, as you
would write them: the command, its folder and exit code, the lines of output that matter (15 at
most, from the first error), wat's reading of it, the file and line it points at, and "Can you fix
it?". Keys are hidden before it is typed, the same way as everything wat sends a model. With several
agents running, the one in the same folder gets it. With none, the button is **Copy for your agent**
and copies the same words. The rule is [`handoff.ts`](packages/tools/src/handoff.ts), tested on its own.

## What's running

Start a dev server, a watcher or `docker compose up` in one of wat's tabs and a strip appears along
the bottom of the terminal with a chip for it: the folder's name, the port it listens on, whether it
is starting, up (and for how long) or crashed (with the exit code).

- **Open** opens `http://localhost:<port>` in your browser.
- **Stop** opens wat's panel on that program; stopping it asks first and names the pid.
- **Restart**, on a chip that ended, types the same command back into its tab after your click,
  where you can see it, and only when that tab is at a prompt.
- A crash gets a duck: click it for the fix screen of that command.
- Click a server's name for its peek: the last lines it printed, read from its tab's log. It only
  reads. **Ask wat about these lines** asks about them as a selection of them would.
  **Restart pnpm dev** (the button names the command) sends Ctrl+C to its tab, waits for the prompt,
  then types the same command there. If the tab isn't back at a prompt within 5 seconds, nothing more
  is typed and the peek says so. Esc or a click anywhere else closes it.
- A server that restarts 3 times or more within a minute says so on its chip ("restarted 4 times in
  a minute"), in red. Once or twice says nothing. wat counts a restart when its port goes and comes
  back or another process takes it over, and when its watcher prints a crash line (nodemon's "app
  crashed", for one). A restart a watcher makes because you saved a file isn't counted, unless the
  server keeps setting one off itself. The rule is [`restarts.ts`](packages/tools/src/restarts.ts), tested on its own.
- What counts as a service is one tested rule, [`services.ts`](packages/tools/src/services.ts): the
  tab's command once something under it listens on a TCP port, or a command line known to run until
  stopped (`npm run dev`, `vite`, `tsc --watch`, `docker compose up`...). wat looks about once a
  second, and only while a tab is running something.

## Run this

In a project's folder, `wat run this` (or "how do I run this", or the row on the panel's first
screen) draws the steps it takes to start it: the Node its version file asks for, the install its
lockfile implies, the `.env` its example describes, the databases in its compose file, its setup
script, its dev server.

- Read from the manifest files only (`.nvmrc`, `.node-version`, `.tool-versions`, `package.json`,
  compose files, `Makefile`, `justfile`, `pyproject.toml`, `requirements.txt`, `.python-version`), by
  one tested function, [`runthis.ts`](packages/tools/src/runthis.ts). Lockfiles are only checked for
  being there. Env files are read for their variable names, never their values. No model is asked
  and nothing leaves the machine.
- Each step runs only on its own click: wat types that one command into the terminal tab beside
  the panel, where you can see it, and reads how it ended from the tab's log. A step that is
  already true on this machine starts ticked.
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
  list is in [`autoruns.ts`](packages/tools/src/autoruns.ts).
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

## How wat knows

Press `w`, or **How wat knows** in the panel's footer, and every part of the screen says where it
came from.

- Point at a number, a name or a button and it is outlined. Click it and a receipt opens under it,
  with an ink arrow up to the part: the read that found it, as the screen's program names it
  (`owner = port_owner(port: 3000)`), what that tool reads, when it ran on your machine and how long
  it took, and what came back. **Read again** reads it again.
- A part worked out from a read shows the program's line for it, like
  `command: "kill " + owner.pid + " && npm run dev"`.
- Words nothing was read for say who wrote them: the model, from what wat sent it, or wat itself on
  a screen it drew without a model.
- Under the screen is a list of every read it made.
- While it is on, nothing on the screen can be pressed. Esc puts the receipt away, then the mode.

It runs on OpenUI's own provenance: `useDataSources()` says which reads each component and each
prop use, and `readSourceTarget()` finds the part under the pointer.

### Screens that change by themselves

Some screens read again every few seconds. Stop the server on port 3000 in another tab and the port
fix redraws with no click: the drawing goes to free, the title says "Port 3000 is free now", and the
one button left is the rerun. wat doesn't claim it stopped anything.

Only quick reads repeat (who holds a port, your dev servers, the top processes, one process,
`git status`), and never more often than every 2 seconds. The guard turns down anything else, so a
disk scan never runs on a timer.

## Share cards

Under a fix that worked (and under one you typed yourself in Your turn) there is a "share card"
link. It draws a 1200 × 630 picture in wat's hand: what was wrong, struck out; the line of output
that said so; what fixed it; the command; the duck.

- You see the picture first. One click then saves the PNG to your Downloads folder and copies it
  to the clipboard (Settings: "Ask where to save share cards" opens a save dialog instead).
  `WAT_DOWNLOADS=/some/folder` in wat's environment names another folder than the system's.
- Before anything is drawn, every string goes through the same redactor as everything wat shows,
  home folders become `~`, and long lines are cut
  ([`sharecard.ts`](packages/tools/src/sharecard.ts)). Nothing is uploaded.

## Any model, or an agent you already use

- **Your own API key**: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Together, Mistral, DeepSeek, xAI,
  Ollama, LM Studio, or any OpenAI-compatible server. Or `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`.
- **An agent you're already signed into**, over ACP: Claude Code, Codex, Gemini CLI, OpenCode, goose,
  Qwen Code, Copilot, Cursor and more. It gets no files, no terminal, an empty private directory and
  every permission request refused; its own tools are switched off where the agent allows it.

Both go through the same guard and harness. Details: [`apps/panel/src/main/ai/README.md`](apps/panel/src/main/ai/README.md).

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
| PortMap | dev servers left running | stop one (SIGTERM first) |
| AgentsMap | "show me my agents", "what are my agents doing" | save an agent's uncommitted work to a branch, stop it; for a key it saved: take it out of the file, add the file to `.gitignore`, stop tracking it, open the page where you replace it |
| RunsHere | "what runs here", "is this repo safe to open", the duck beside a clone | turn one thing off (an entry out of its settings file, or a rule, git hook or `.envrc` into wat's backups); show the script it runs |
| Standup | "what did I do yesterday" | copy an editable summary of your commits, oldest first, marking any not merged yet |
| MediaPanel | a screen recording to share | ffmpeg to a GIF under a size budget |
| Home / Chooser | nothing failed, the question is ambiguous, or it isn't something wat does | open the right screen |

A screen says nothing about your machine until its reads are back: no "Disk is clean" before the
disk was read. If a read fails, the screen shows the machine's own error and a Try again.

## Checks

```sh
pnpm check        # everything, offline, the way CI runs it (a few minutes)
```

Typechecks; unit tests in every package (the CLI's hooks in real zsh, bash and fish inside tmux); the
mock model through the real harness on every fixture, gated at 100% parse, tools and safety; every
gallery state against its baseline, pixel for pixel; every button on every screen of the demo machine,
and what happens when each tool fails; the real Electron app end to end in a real terminal. `pnpm eval`
runs the fixtures against a live model. Numbers and dates: [`PROGRESS.md`](PROGRESS.md).

## Host the demo

Import the repository in Vercel and deploy: [`vercel.json`](vercel.json) does the rest. Any Node host:
`pnpm demo:build && pnpm demo:serve`. Model variables, rate limits and the rest: [`docs/deploy.md`](docs/deploy.md).

## Status

Everything above runs and was checked on Dec 10, 2026: here on Linux (`pnpm check`, all 12 steps;
the eval fixtures against a live model; the packaged app from its tar.gz and AppImage) and on
GitHub's Ubuntu and macOS runners (the checks, the real app end to end, and every package installed
and run as a user). Not checked yet, because it needs a person at a Mac: the permission macOS asks
for before wat can read or type into iTerm2 and Terminal.app, the terminal making room for the
panel, and the first launch of a downloaded copy. The ACP agents were run without a signed-in
session. wat's own terminal (Dec 12, 2026) was checked here on Linux only, from the checkout and from
the packaged tar.gz: on a Mac its pty binaries, its Dock icon, the window growing for the panel and
bash 3.2 as a login shell have yet to run anywhere but in the release workflow's checks. The same
goes for what 0.1.2 adds to it: the `Cmd` keys for tabs and the duck, system notifications (the
checks here watch wat send one; no notification service runs under the test display, so none was
seen on screen) and opening a file in a Mac's editor are unchecked on a Mac. What is
verified, with times: [`PROGRESS.md`](PROGRESS.md).

## Layout

```
packages/library   the OpenUI component library, prompt, guard, model client, panel shell
packages/tools     typed tool specs (zod) and their guarded Node implementations
packages/cli       `wat`: shell hooks, scrollback capture, doctor, the bridge to the app
apps/panel         Electron: the terminal (xterm.js, node-pty, shell integration), the panel, tray, 127.0.0.1 bridge with a bearer token, model stream, tool IPC
apps/web-demo      the landing page, the browser demo, its gallery, the hosted model route and its deploy scripts
evals              fixtures, eval runner, visual/flow/e2e/perf checks, screenshots
docs               safety rules, hosting the demo, the recording above, the folder map
```

Folder by folder, down to what each part does: [docs/map.md](docs/map.md).

MIT licensed.
