<!-- Package name: `@wat/cli` is a placeholder scope. It will be published as `@<handle>/wat`. -->

# wat (CLI)

Type `wat` after a terminal error and the wat panel shows a screen that fixes it.
This package is the bridge from the terminal to the wat desktop app. It has no
runtime dependencies (Node 22 built-ins only).

## Install the shell hook

The hook records each command you run (command, exit code, directory, duration)
in `~/.wat/history.jsonl`, so `wat` knows what just failed.

```sh
# zsh — add to ~/.zshrc
eval "$(wat init zsh)"

# bash — add to ~/.bashrc (as the last line, after anything that sets PROMPT_COMMAND)
eval "$(wat init bash)"
```

Commands that start with a space are never recorded. The file keeps the last
200 commands.

## Use

```sh
wat                        # ask about the last command in this terminal
wat why is port 3000 taken # same, with a question
npm test 2>&1 | wat        # send the full output (still printed as usual)
wat run -- npm test        # run a command and keep its full output for the next wat
wat toggle                 # show / hide the panel
wat status                 # app, hook, last recorded command
wat doctor                 # check the whole setup
```

Quote questions that contain an apostrophe or other shell characters:
`wat "what's eating my disk"`.

Where the output comes from, in order: the pipe, a `wat run` capture, tmux
scrollback, iTerm2 / Terminal.app scrollback (macOS asks for Automation
permission once). `wat` never re-runs your command.

## Environment

| Variable | Meaning |
| --- | --- |
| `WAT_HOME` | State directory (default `~/.wat`) |
| `WAT_APP_CMD` | Command used to start the app when it is not running (run via `sh -c`) |
| `WAT_LAUNCH_TIMEOUT_MS` | How long to wait for a launched app (default 8000) |

Exit codes: `0` sent, `1` error, `2` the wat app could not be reached.
`wat run` exits with the command's own exit code.

## Develop

```sh
pnpm --filter @wat/cli build   # bundles src/main.ts → dist/wat.mjs
pnpm --filter @wat/cli test    # vitest; runs the hooks in real bash/zsh and tmux when installed
```

The hooks live in `src/hooks/wat.zsh` and `src/hooks/wat.bash`.
