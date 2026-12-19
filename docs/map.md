# Where things are

A folder-by-folder map of the repo. No source file is over 800 lines except the few capped in
`scripts/sizes.mjs`, so a new part of something goes in its own file, beside its siblings.

## packages/library: the screens

| Folder | What's in it |
| --- | --- |
| `src/components/` | One file per screen component the model can write (FixCard, DiskMap, PortMap, AgentsMap, RunsHere, ...), and `shared.tsx` for what they share |
| `src/ink/` | The drawn look. `ink.tsx` has the pens, boxes and motion; `art/` has the duck (`duck.tsx`), the failure scenes (`scenes.tsx`), the panel's small duck (`mascot.tsx`) and row icons (`icons.tsx`). `art.tsx` gathers them |
| `src/host/` | The panel around a screen. `PanelView.tsx` is the panel, with its parts in `panel/`: how one screen hands over to the next (`Body.tsx`), the duck, the ready screen, buttons. `Settings.tsx` is the settings page, with its parts in `settings/`: the bridge's types, the key field, the model picker, the guard and terminal setup. `TerminalLook.tsx` is how the terminal looks, and `Welcome.tsx` the first run's few steps before Settings |
| `src/guard.ts` | The program guard: every screen a model writes is checked here before any of it runs. Its parts are in `guard/`: dangerous commands, reading values, which props hold commands, the streaming gate, the fallback screen |
| `src/prompt.ts`, `model.ts` | What the model is told, and the model client |

## packages/tools: what wat can read and do

| Folder | What's in it |
| --- | --- |
| `src/specs.ts` | Every tool's name, input schema (zod) and whether it changes anything |
| `src/node/` | The tools' Node implementations, one file per area (git, disk, ports, docker, files, undo, agents, ...). Undo's checks for files are in `undo-files.ts` |
| `src/shell.ts` | The shell notes behind "how?": the parser here, the notes in `shell/`, one file per family (JavaScript, Python, the system, git, docker, files) |
| `src/notes.ts`, `guide.ts`, `practice.ts` | Each tool's own notes, the field guide, and "your turn" |
| `src/risk.ts`, `risk-view.ts` | How risky a command is, and how `wat if` shows it |
| `src/agents.ts`, `agent-hooks.ts`, `claude-hook.ts` | Coding agents: finding them, and the guard's hooks into them |
| `src/autoruns.ts`, `runthis.ts`, `services.ts`, `restarts.ts` | What runs on its own in a folder, Run this, the services strip's rules, and when a server keeps restarting |
| `src/changes.ts` | What an agent changed: which changes are worth a look (a key, a test taken out, CI, dependencies), the lines to show, and the words. `node/changed.ts` reads the folder and puts a file back |
| `src/palette.ts` | The palette's list of wat's commands, the groups they are shown in while nothing is typed, and how typed words find a line (the app and the demo share it) |
| `src/away.ts` | While you were away: which breaks get a card, its rows in order, and their words (the app and the demo share it) |
| `src/handoff.ts` | Hand it to your agent: the few lines a failure is handed to a coding agent as, and the bytes that may reach its input |

## packages/cli: `wat` in your shell

`src/main.ts` is the command; `hooks/` the zsh, bash and fish hooks; `guard.ts` the agent guard's
command; `capture.ts` the scrollback; `client.ts` the bridge to the app.

## apps/panel: the Electron app

| Folder | What's in it |
| --- | --- |
| `src/main/index.ts` | The main process: windows, tray, the 127.0.0.1 bridge, IPC. It shares state across all of that, so it stays one file (capped) |
| `src/main/agent-taps.ts` | An agent waiting on you in a tab: each tab's status records, the protocol's one answer, the notification |
| `src/main/terminal/away-watch.ts` | While you were away: noticing a break (idle, locked, asleep), the events kept meanwhile, and the card when you're back |
| `src/main/terminal/` | wat's terminal, one module per job, most with a test beside it: tabs, marks (OSC 133/7, and OSC 7501/9/777 and the bell), what a program says about itself (`status.ts`), how a tab's panes are split (`panes.ts`), a dropped file's path (`drop.ts`), a pasted picture (`pastes.ts`), tabs closed lately (`closed.ts`), the command log, alerts, links, keys, the Mac's line keys (`line-keys.ts`), find's colours and count (`find.ts`), the right-click menu (`menu.ts`, `menu-ipc.ts`), the screens kept for a restart (`screens.ts`), a failure handed to a coding agent (`handoff.ts`, its channel `handoff-ipc.ts`), the services strip (`services.ts`, its channel `service-ipc.ts`, a server's restarts `service-watch.ts`, the peek's Restart `service-restart.ts`), themes, fonts, other terminals' settings, only read (`looks/`), the window and its frame |
| `src/main/ai/` | Who draws the screens: providers, ACP agents, keys, the harness (see its README) |
| `src/renderer/` | The pages: `terminal.ts` (xterm.js, the tab strip and split panes), `palette.ts` (the list of commands over it), `term-status.ts` (a tab's duck when its agent waits on you), `term-drop.ts` (files dropped, pictures pasted), `term-links.ts` (links in the output), `term-ducks.ts` (the duck in the gutter), `term-find.ts` (find in the pane in front), `term-menu.ts` (the right-click menu), `term-ask.ts` (selected lines asked about), `term-services.ts` and `term-peek.ts` (the services strip, and a server's peek), `term-restore.ts` (a tab's old lines after a restart), `main.tsx` (the panel, with the away card as one of its own screens: `AwayScreen.tsx` in the library), `away.ts` (the panel's loops held still while it is out of sight) |
| `src/preload/` | What each page may ask the main process for, and nothing more |
| `src/shell/` | The scripts wat's terminal starts your shell with (its marks) |

## apps/web-demo: the website and the browser demo

`src/landing/` is the landing page; `src/App.tsx` the demo page; `src/sim.ts` the demo machine
(an in-memory world with the same tool contract), with some of its worlds in files of their own
(`agents-sim.ts`, `runs-sim.ts`, `changed-sim.ts`, `away-sim.tsx`); `server/` the hosted model route.
The demo's terminal and panel have a few helpers beside `App.tsx`: `demo-settings.ts` (the panel's
Settings and guard on the demo machine, kept in memory, and the terminal's colours), `demo-looks.ts`
(the demo machine's kitty config and what wat's real reader makes of it; `looks/demo.test.ts` in the
panel checks they agree), `term-more.ts` (a dropped or pasted path, a closed tab), `peek.tsx` and `peek-sim.ts` (a dev server that keeps crashing, its peek and Restart), `chips.tsx` (what
to try under the window: five scenarios, and "All N" with every one, grouped, in a sheet; the
evals pick them through `evals/demo-chips.cjs`) and `page.ts` (light or dark, reduced motion, scrolling).

## evals: the checks

| File | What it checks |
| --- | --- |
| `flows.cjs` | Every action on every screen, clicked through. The harness and the flows are in `flows/`, one file per area; `node evals/flows.cjs disk port` runs only the flows whose names have those words |
| `visual.cjs` | Every gallery state against its baseline in `visual-baseline/` |
| `a11y.cjs` | axe on every gallery state, the demo page and the landing page, light and dark, desk and phone; a serious or critical problem fails it, unless it is a known one listed there with its reason |
| `electron-e2e.cjs`, `e2e-tier2.cjs`, `e2e-tier3.cjs`, `e2e-tier4.cjs`, `e2e-ask.cjs`, `e2e-restore.cjs`, `e2e-away.cjs`, `e2e-peek.cjs`, `e2e-handoff.cjs` | The real app in a real terminal (`e2e-open.cjs` opens it for all but the first) |
| `run.ts`, `gate.ts` | The mock model through the real harness, and its gate |
| `perf.cjs`, `perf-terminal.cjs` | How fast and light the real app is, in numbers: the panel (bundle, cold start, first screen, memory), and wat's terminal (cold start to the first prompt, memory with 1 and 5 tabs, idle CPU, and with `--package` the Linux package) |

`pnpm check` runs all of it the way CI does (`scripts/check.mjs`).
