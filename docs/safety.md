# Safety

The rules wat keeps, and where each is enforced. The short version is in the [README](../README.md#safety).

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
- **Keys typed for the terminal never press a button** (below).

## Where each rule lives

| Rule | Code |
| --- | --- |
| Mutations only in a button's action, a rerun types back only the failed command, no pipe-to-shell anywhere | `packages/library/src/guard.ts` (the app, the hosted demo and the evals share it) |
| Unsafe statements held back while they stream, one repair round, a safe fallback | `apps/panel/src/main/ai/harness.ts` |
| Typed tools, which ones change things and which destroy | `packages/tools/src/specs.ts` (zod) |
| Code roots and caches only, Trash not delete, backup refs, SIGTERM first | `packages/tools/src/node/` (`allowlist.ts`, `disk.ts`, `git.ts`, `ports.ts`) |
| Secrets redacted before anything reaches a model | `packages/tools/src/redact.ts` |
| What the model is sent (no file contents) | `packages/library/src/context.ts` |
| Keys never reach the panel | `apps/panel/src/main/ai/secrets.ts` |
| ACP agents: no files, no terminal, every permission refused | `apps/panel/src/main/ai/acp.ts` |
| Keys meant for the terminal never press a button | `packages/library/src/host/keys.ts` |
| The hosted demo: body cap, one context shape, rate limits | `apps/web-demo/server/` |

## Keys

`1`–`9` press a button, `↑ ↓` or `j k` move, `Space` ticks, `Enter` is the yellow button, `Esc`
cancels then closes, `/` asks a new question in place, `?` shows every key, `Ctrl/Cmd+[` goes back a
screen, `Ctrl/Cmd+Z` undoes the last action, `Alt+Space` shows wat from anywhere (and gives it the keys).

Keys wait until you've stopped typing, and anything but a copy takes two presses. `wat` from a
terminal shows the panel without taking the keys from it; a click or `Alt+Space` hands them over.
Even then, `Enter`, `Space`, `1`–`9` and `/` do nothing for a moment after the panel or a screen
appears (600 ms, 400 ms), never as part of a run of keys that started before that, and not for a
second after a letter typed where it types nothing. Moving, `?` and `Esc` always work.

