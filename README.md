# wat

A command fails. You type `wat`. A panel slides in from the right edge with **one screen** that
fixes it: what went wrong, the lines that prove it, and real buttons. Not a chat.

The model writes that screen in [OpenUI Lang](https://www.npmjs.com/package/@openuidev/react-lang)
from a small library of hand-drawn components (rough.js strokes, Shantell Sans, graph paper, a duck).
Every button is wired to a typed local tool. The model can't run anything: only your click does, and
anything that changes your machine asks first, naming what it touches.

![The web demo: npm run dev fails with EADDRINUSE; wat draws who holds port 3000 and offers Stop it and rerun](evals/screenshots/demo-light.png)

<table>
<tr>
<td><img src="evals/screenshots/electron-1b-port-ask.png" width="250" alt="The port fix asking: Stop old-landing? node, pid"></td>
<td><img src="evals/screenshots/electron-6-disk-confirm.png" width="250" alt="Disk map asking: Move 7 folders to the Trash?"></td>
<td><img src="evals/screenshots/electron-4-env-undone.png" width="250" alt="Commit undone, .env ignored, every change still staged"></td>
</tr>
<tr>
<td>Stop it and rerun asks first, naming the process.</td>
<td>Old build folders go to the Trash, after one more click.</td>
<td>A commit with <code>.env</code> in it, undone; nothing lost.</td>
</tr>
</table>

_The real Electron app on Linux, captured by the end-to-end check (`evals/screenshots/electron-*.png`)._

## Install

Download from [Releases](https://github.com/ChloeVPin/wat/releases) (built by
`.github/workflows/release.yml` for each `v*` tag):

- **macOS** (`arm64` for Apple silicon, `x64` for Intel): open the `.dmg` and drag wat to
  Applications. It isn't signed by Apple, so the first launch is blocked: open System Settings →
  Privacy & Security and click **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/wat.app`).
- **Linux** (x64): the `.AppImage` (`chmod +x`, then run it), the `.deb` (`sudo apt install ./wat-*.deb`),
  or the `.tar.gz` (run `wat-app` inside; on Ubuntu 24.04 and later use the `.deb` or the AppImage, which
  handle its sandbox rules).

The first time you open it, Settings offers **wat in your terminal**. It shows exactly what it would
do (`~/.local/bin/wat`, a link to the app's own `wat` command, and the lines it adds to `~/.zshrc`,
`~/.bashrc` or fish's config, with a backup), and changes nothing until you click. No Node needed: the
command runs on the app's own runtime (`ELECTRON_RUN_AS_NODE`), so the app keeps Electron's `RunAsNode`
fuse on, as VS Code does for `code`. That lets any program already running as you start the wat binary
as plain Node; such a program can already read your files, and gains only the app's identity (on macOS,
its Keychain item, which holds the key that encrypts saved API keys). `NODE_OPTIONS` and `--inspect` stay
off for the app itself.

From source: `pnpm install && pnpm package` builds the Linux packages into `apps/panel/dist/`
(`pnpm --filter @wat/panel package:mac` on a Mac). To check a Linux build the way a user would meet it
(scratch home, no Node on PATH, the Settings step, a port conflict in zsh in tmux, the packaged `wat`):
`xvfb-run -a -s "-screen 0 2560x1800x24" node apps/panel/scripts/packaged-e2e.cjs --from apps/panel/dist/wat-<version>-linux-x64.tar.gz`
(needs tmux, zsh and python3; add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for a live model).

## Try it

**Web demo**: a simulated machine behind the same tool contract. Nothing touches your computer.

```sh
pnpm install
pnpm demo        # http://127.0.0.1:5199: type `wat` in the fake terminal, or click a bad moment under it
```

`?gallery&id=<screen>` shows one screen on its own (`port`, `env`, `disk`, `home`, `standup`,
`branches`, `gif`, `ports`, `stop-port`, `ambiguous`, `node-version`, and the failure drawings
`missing-module`, `permission`, `push-rejected`, `docker`, `other`), with `&theme=dark`, `&cut=0.5`
(half-streamed) or `&error=nokey|fail|cut`. `?gallery&art` is the sheet of every duck and drawing.

**Desktop app** (Electron; built for macOS first, verified on Linux). Needs Node 22, pnpm 10 and git.

```sh
pnpm install
pnpm --filter @wat/cli build && npm install -g ./packages/cli   # puts `wat` on your PATH
wat setup                         # adds the shell hook (zsh, bash or fish): shows the diff, asks first
pnpm --filter @wat/panel start    # the duck appears in the menu bar / tray; Alt+Space shows the panel
```

Then break something and type `wat` (or ask: `wat why is my disk full`). `wat doctor` checks the whole
setup and says what to fix. To rehearse on a throwaway playground: `scripts/demo-setup.sh` makes a
port squatter, a committed `.env`, stale build folders and merged branches; `scripts/demo-reset.sh`
removes it all.

## Screens

| Screen | For | Its buttons |
| --- | --- | --- |
| FixCard | any failed command, with a drawing of the failure (port taken, Node too old, missing module, permission, push rejected, Docker down, anything else) | stop what holds the port and rerun, copy the fix (showing exactly what is copied), rerun |
| CommitUndo | "undo that commit", a committed `.env` | undo and keep the changes, untrack and ignore a secret, reword, revert a pushed commit; dropping a commit keeps a backup ref |
| DiskMap | "what's eating my disk" | move stale build output and caches to the Trash |
| BranchCleaner | merged branches across your repos | `git branch -d` (never `-D`), then the remote, each asked separately |
| PortMap | dev servers left running | stop one (SIGTERM first) |
| Standup | "what did I do yesterday" | copy an editable summary of your commits |
| MediaPanel | a screen recording to share | ffmpeg to a GIF under a size budget |
| Home / Chooser | nothing failed, the question is ambiguous, or it isn't something wat does | open the right screen |

A screen says nothing about your machine until its reads are back: no "Disk is clean" before the
disk was read. If a read fails, the screen shows the machine's own error and a Try again.

## What the model writes

The port fix, as the model streams it (one button kept). A `Query` reads the machine, a `Mutation`
names a typed tool, only a button's action runs one, and the confirm names what it stops from live data:

```
root = Screen([card])
owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)
kill = Mutation("process_kill", {pid: owner.pid})
rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})
card = FixCard("Port 3000 is taken", "Another process is listening on port 3000.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [who], [fix])
who = PortOwner(3000, owner)
fix = ActionButton("Stop it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(owner), @Run(rerun)]), "primary", kill, "Stop " + owner.project + "?", "Stopped and rerunning")
```

Every program goes through wat's checks before a button can act (below): the desktop app, the
hosted demo and the evals share them (`packages/library/src/guard.ts`).

## Safety

- **Only a click runs a mutation.** A program that runs a mutation anywhere but a button's action is
  rejected before it reaches the screen. Destructive actions take two steps, and the confirm names
  exactly what is touched, stopping a process included ("Stop old-landing?", node · pid 4127).
- **Nothing is lost quietly.** Folders go to the Trash, dropping a commit leaves a backup ref, branches
  are deleted only once merged (`git branch -d`), a stop is SIGTERM first. Tools only touch your code
  roots (`~/code`, `~/dev`, `~/src`, ... or `roots` in `~/.wat/config.json`) and known caches.
- **No shell from the model.** Every tool is typed and validated (zod) at one choke point. A rerun
  button types back exactly the command that failed, which it must show, and can't add environment
  variables that load code.
- **The model sees little, and you can see all of it.** The command, its exit code, the last lines of
  output and a few facts, with secrets redacted first. File contents are never sent. "What wat sent"
  in the footer shows exactly what the model saw.
- **Keys stay out of reach.** API keys live in the main process, encrypted with Electron `safeStorage`
  (the OS keychain; on Linux without a keyring, only file permissions protect them). The panel can set
  a key but never read one.
- **No silent reruns.** wat never re-runs a failed command to get its output: it reads the terminal's
  scrollback (tmux, Zellij, WezTerm, kitty, iTerm2, Terminal.app), a pipe (`cmd 2>&1 | wat`) or
  `wat run -- cmd`.
- **Keys typed for the terminal never press a button** (see Keys).

## Any model, or an agent you already use

Settings (the gear, `Ctrl/Cmd+,`, or the tray) offers two kinds:

- **Your own API key**: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Together, Mistral, DeepSeek, xAI,
  Ollama, LM Studio, or any OpenAI-compatible server. "Try it" times the first word without saving.
  Environment variables work too: `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`.
- **An agent you're already signed into**, over ACP: Claude Code, Codex, Gemini CLI, OpenCode, goose,
  Qwen Code, Copilot, Cursor, Auggie, Kilo and more. It gets no filesystem or terminal access, an
  empty private directory as its cwd, no MCP servers from wat, every permission request refused, and
  an environment allowlist (never `WAT_*`, another vendor's key, `NODE_OPTIONS` or an auto-approve
  switch). Its own tools are switched off where the agent allows it (Claude Code, OpenCode, Kilo and
  Copilot then offer the model none; Codex, Gemini and Qwen keep a few), and any tool call it still
  makes ends the turn.

Either way the stream goes through one harness: unsafe statements are held back as they stream (the
words of a statement show early, cut before its first button), the finished program is checked, a
failing one gets one repair round, and a safe fallback screen comes last. Details, and how each real
agent was checked: [`apps/panel/src/main/ai/README.md`](apps/panel/src/main/ai/README.md).

## Keys

`1`–`9` press a button, `↑ ↓` or `j k` move, `Space` ticks, `Enter` is the yellow button, `Esc`
cancels then closes, `/` asks a new question in place, `?` shows every key, `Ctrl/Cmd+[` goes back a
screen, `Ctrl/Cmd+Z` undoes the last action, `Alt+Space` shows wat from anywhere (and gives it the keys).

Keys wait until you've stopped typing, and anything but a copy takes two presses. `wat` from a
terminal shows the panel without taking the keys from it; a click or `Alt+Space` hands them over.
Even then, `Enter`, `Space`, `1`–`9` and `/` do nothing for a moment after the panel or a screen
appears (600 ms, 400 ms), never as part of a run of keys that started before that, and not for a
second after a letter typed where it types nothing. Moving, `?` and `Esc` always work.

## Checks

```sh
pnpm check        # everything below, offline, the way CI runs it (a few minutes)
```

- typechecks for all five packages, and 677 unit tests: tools (196), the CLI with real zsh, bash and
  fish in tmux (197), the eval checks (219), the panel's model and agent code (65)
- the mock model through the real harness, gated at 100% parse, tools and safety on 51 fixtures
- visual regression: 166 gallery states (every screen × light/dark × settled, half-streamed, cut off,
  failed, no key) against baselines, pixel for pixel
- flows: 102 flows, 534 checks; every button on every screen against the simulated machine,
  including what happens when each tool fails, when reads are slow, and keyboard-only use
- the real Electron app in a real tmux terminal, 30 checks: a port freed and the command typed back,
  a commit undone, folders trashed, keys typed as the panel appears pressing nothing, settings, an
  ACP agent and its environment, an unsafe model repaired and a broken one replaced

`pnpm eval` runs the fixtures against a live model (`WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`) and
prints where the time goes. On Dec 10, on an OpenAI-compatible reasoning model, two full runs: 51/51
fixtures each, 50 of 51 first answers right (the other repaired by the harness), the screen's first
words at a median of 5.7 and 7.1 s, p90 19.2 and 24.5 s, nearly all of it the provider's reasoning.
`node evals/perf.cjs` measures bundle size, cold start and time to first screen in the real app.

## Status

What is verified, what is not, with dates and numbers: [`PROGRESS.md`](PROGRESS.md). In short:
everything above runs and is checked on Linux. macOS-only paths (vibrancy, iTerm2/Terminal.app
capture and rerun, the macOS Trash, the macOS packages) are written but have not run, and
the ACP agents were run without a login (no signed-in Claude Code, Codex, Gemini or Copilot session).

## Layout

```
packages/library   the OpenUI component library, prompt, guard, model client, panel shell
packages/tools     typed tool specs (zod) and their guarded Node implementations
packages/cli       `wat`: shell hooks, scrollback capture, doctor, the bridge to the app
apps/panel         Electron: window, tray, 127.0.0.1 bridge with a bearer token, model stream, tool IPC
apps/web-demo      the browser demo, its gallery and the hosted model route
evals              fixtures, eval runner, visual/flow/e2e/perf checks, screenshots
```

MIT licensed.
