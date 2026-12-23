# wat (CLI)

Type `wat` after a terminal error and the wat panel shows a screen that fixes it.
This package is the bridge from the terminal to the wat desktop app. It has no
runtime dependencies (Node 22 built-ins only). It isn't on npm: the app carries it, and a checkout
can install it ([install](../../docs/install.md#build-it-yourself)). wat's own terminal needs none of
the setup below ([terminal](../../docs/terminal.md)).

## Install the shell hook

One line, once. `wat setup` adds it for you: it shows the exact change as a diff,
asks first, keeps a backup of your rc file, and does nothing if the line is already there.

```sh
wat setup            # the shell you are in;  wat setup zsh|bash|fish  to choose
wat init             # or just print the line to add yourself, and where
```

The line itself:

| Shell | Add to | Line |
| --- | --- | --- |
| zsh | `~/.zshrc` | `eval "$(wat init zsh)"` |
| bash | `~/.bashrc` (macOS: `~/.bash_profile`), last line | `eval "$(wat init bash)"` |
| fish | `~/.config/fish/config.fish` | `wat init fish \| source` |

The hook records each command you run (command line, exit code, directory, duration,
terminal) in `~/.wat/history.jsonl`, so `wat` knows what just failed. Commands that start
with a space are never recorded. The file keeps the last 200 commands. It never runs node
and never re-runs anything; it costs about 0.1 ms per prompt in zsh, under 1 ms in bash and
fish (see "Speed" below).

**Failure nudge.** When a command fails, the hook tells the running wat app over the
127.0.0.1 bridge (the history id and exit code, nothing else), and the duck in the menu bar
gets a red dot until you open the panel. zsh and bash use their own built-in sockets (no
process is started); fish starts `curl` in the background. Exit 1 from `grep`, `test`, `diff`
and friends, Ctrl-C and Ctrl-Z do not count. `WAT_NUDGE=0` turns it off.

## Use

```sh
wat                        # ask about the last command in this terminal
wat why is port 3000 taken # same, with a question
npm test 2>&1 | wat        # send the full output (still printed as usual)
wat run -- npm test        # run a command and keep its full output for the next wat
wat toggle                 # show / hide the panel
wat status                 # app, hook, last recorded command
wat doctor                 # check the whole setup, including output capture here
```

Quote questions that contain an apostrophe or other shell characters:
`wat "what's eating my disk"`.

## Where the output comes from

`wat` never re-runs your command. In order:

1. the pipe (`cmd 2>&1 | wat`), or a `wat run` capture of that exact command;
2. the scrollback of the terminal `wat` was typed in, cut down to the last command's output
   (from the line where it was typed to the next prompt):

| Terminal | How | Needs |
| --- | --- | --- |
| tmux | `tmux capture-pane` | nothing |
| Zellij | `zellij action dump-screen` (to stdout from 0.44, through a private temp file before) | nothing |
| WezTerm | `wezterm cli get-text` | nothing |
| kitty | `kitty @ get-text` | `allow_remote_control yes` in kitty.conf |
| iTerm2, Terminal.app | AppleScript | macOS asks once for Automation permission |

Anywhere else (Ghostty, VS Code, Alacritty, Warp, …) `wat` says plainly that it can't read the
output, tells the panel only what it knows (the command and its exit code), and shows the two
ways to send the rest: `cmd 2>&1 | wat` or `wat run -- cmd`. `wat doctor` tries the capture
path for the terminal you are in and says exactly what to change if it doesn't work.

A command that ran in another terminal is never matched against this terminal's screen.

## Speed

Measured here (Linux, 1000 prompts in a real interactive shell, hook minus no hook):
zsh 0.13 ms, bash 0.9 ms (most of it the one `history 1` subshell bash needs to see the
whole command line). A failed command adds the nudge: about 0.15 ms in zsh and bash, about
1.5 ms in fish (the background `curl` start). `pnpm --filter @wat/cli test` measures all of
this again and fails if any of it reaches 5 ms. On a CI runner fish's nudge is allowed 10 ms,
because shared runners there have read 5 to 7 ms for it on a busy day.

## Environment

| Variable | Meaning |
| --- | --- |
| `WAT_HOME` | State directory (default `~/.wat`) |
| `WAT_APP_CMD` | Command used to start the app when it is not running (run via `sh -c`) |
| `WAT_LAUNCH_TIMEOUT_MS` | How long to wait for a launched app (default 8000) |
| `WAT_NUDGE` | `0` stops the hook from nudging the app when a command fails |

Exit codes: `0` sent, `1` error, `2` the wat app could not be reached.
`wat run` exits with the command's own exit code.

## Develop

```sh
pnpm --filter @wat/cli build   # bundles src/main.ts → dist/wat.mjs
pnpm --filter @wat/cli test    # vitest; runs the hooks in real bash, zsh and fish, in tmux, when installed
```

The hooks live in `src/hooks/wat.zsh`, `src/hooks/wat.bash` and `src/hooks/wat.fish`.
