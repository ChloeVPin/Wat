# wat

A command fails. You type `wat`. A panel slides in from the right edge with **one screen** that
fixes it: what went wrong, the lines that prove it, and real buttons. Not a chat.

The model writes that screen in [OpenUI Lang](https://www.npmjs.com/package/@openuidev/react-lang),
from a small library of hand-drawn components (rough.js strokes, Shantell Sans, graph paper, a duck).
Every button is wired to a typed local tool. The model can't run anything: only your click does.

![The web demo: npm run dev fails with EADDRINUSE, wat draws who holds port 3000, with Kill it and rerun](evals/screenshots/shell-c-open-light.png)

## Try it

**Web demo** (no install, a simulated machine behind the same tool contract):

```sh
pnpm install
pnpm demo                     # http://127.0.0.1:5199, type `wat` in the fake terminal
```

`?gallery&id=<screen>` shows one screen on its own (`port`, `env`, `disk`, `home`, `standup`,
`branches`, `gif`, `ports`, `ambiguous`, `node-version`, `missing-module`, `permission`,
`push-rejected`, `docker`, `other`), with `&theme=dark`, `&cut=0.5` (mid-stream), `&error=nokey|fail|cut`.
`?gallery&art` is the sheet of every duck and failure drawing.

**Desktop app** (Electron, macOS first; runs on Linux):

```sh
pnpm install
pnpm --filter @wat/cli build && npm install -g ./packages/cli    # puts `wat` on your PATH
wat setup                             # adds the shell hook (zsh, bash or fish); shows the diff, asks first
pnpm --filter @wat/panel start        # the duck appears in the menu bar / tray; Alt+Space toggles the panel
```

Then break something and type `wat`. `wat doctor` checks the whole setup and says what to fix.
To rehearse the hero flows on a throwaway playground: `scripts/demo-setup.sh` (a port squatter,
a committed `.env`, stale build folders, merged branches), `scripts/demo-reset.sh` to remove it.

## Screens

| Screen | For | Buttons do |
| --- | --- | --- |
| FixCard | any failed command, with a drawing of the failure (port, Node version, missing module, permission, push rejected, Docker down, anything else) | kill the process holding a port and rerun, copy the fix, rerun |
| CommitUndo | "undo that commit", a committed `.env` | undo and keep the changes, untrack and ignore a secret, reword the message, revert a pushed commit; dropping a commit keeps a backup ref |
| DiskMap | "what's eating my disk" | move stale build output and caches to the Trash |
| BranchCleaner | merged branches across your repos | `git branch -d` (never `-D`), then the remote, each asked separately |
| PortMap | dev servers left running | stop one (SIGTERM first) |
| Standup | "what did I do yesterday" | copy an editable summary of your commits |
| MediaPanel | a screen recording to share | ffmpeg to a GIF under a size budget |
| Home / Chooser | nothing failed, or the question is ambiguous | open the right screen |

## Safety

- Only a click runs a mutation. A program that calls a mutation anywhere but a button is rejected
  before it reaches the screen. Destructive actions take two steps, and the confirm names exactly what
  is touched, stopping a process included: "Kill it and rerun" first asks "Stop old-landing?"
  (node · pid 4127).
- Nothing is lost quietly: folders go to the Trash, dropping a commit leaves a backup ref, branches are
  deleted only once merged (`git branch -d`), a kill is SIGTERM first. Tools only touch your code
  roots (`~/code`, `~/dev`, `~/src`, ... or `roots` in `~/.wat/config.json`) and known caches.
- No shell from the model. A rerun button types back exactly the command that failed, which it must
  show, and can't add environment variables that load code.
- The model sees the command, its exit code, the last lines of output and a few facts, with secrets
  redacted first. File contents are never sent. "What wat sent" in the footer shows all of it.
- API keys stay in the main process, encrypted with Electron `safeStorage` (the OS keychain; on Linux
  without a keyring, only file permissions protect them). The panel can set a key but never read one.
- wat never re-runs a failed command to get its output: it reads the terminal's scrollback (tmux,
  Zellij, WezTerm, kitty, iTerm2, Terminal.app), a pipe (`cmd 2>&1 | wat`) or `wat run -- cmd`.

## Any model

Settings (the gear, `Ctrl/Cmd+,`, or the tray) offers two kinds:

- **An agent you're already signed into**, over ACP: Claude Code, Codex, Gemini CLI, OpenCode, goose,
  Qwen Code, Copilot, Cursor and more. No filesystem or terminal access, every permission request
  refused, an empty temp directory as its cwd.
- **Your own API key**: OpenAI, Anthropic, Gemini, OpenRouter, Groq, Together, Mistral, DeepSeek, xAI,
  Ollama, LM Studio, or any OpenAI-compatible server. "Try it" times the first word without saving.

Either way the stream goes through one harness: unsafe statements are held back as they stream, the
finished program is checked, a failing one gets one repair round, and a safe fallback screen comes
last. Details: [`apps/panel/src/main/ai/README.md`](apps/panel/src/main/ai/README.md).
Environment variables work too: `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`.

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
pnpm check            # everything below, offline, as CI runs it
```

- typechecks for every package, unit tests (tools, CLI with real zsh/bash/fish in tmux, panel, evals)
- the mock model through the real harness, gated at 100% parse, tools and safety on 49 fixtures
- visual regression: 156 gallery states (every screen × light/dark × streaming/cut/failed/no key) against baselines
- flows: every button on every screen against the simulated machine, including what happens when each tool fails
- the real Electron app in a real tmux terminal: a port freed and the command typed back, a commit undone,
  folders trashed, keyboard-only use, settings, an ACP agent, an unsafe model repaired and a broken one replaced

`pnpm eval` runs the 49 fixtures against a live model (`WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL`).
`node evals/perf.cjs` measures bundle size, cold start and time to first screen in the real app.

## Layout

```
packages/library   the OpenUI component library, prompt, guard, model client, panel shell
packages/tools     typed tool specs (zod) and their guarded Node implementations
packages/cli       `wat`: shell hooks, scrollback capture, doctor, the bridge to the app
apps/panel         Electron: window, tray, 127.0.0.1 bridge with a bearer token, model stream, tool IPC
apps/web-demo      the browser demo and the gallery
evals              fixtures, eval runner, visual/flow/e2e/perf checks
```

MIT licensed.
