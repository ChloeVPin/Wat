# Progress

## Dec 10: where it stands

Every goal of the brief has a working implementation, verified on Linux; macOS-only paths have not run.
How to try it, the safety rules and the checks: `README.md`.

**Verified on Linux (this sandbox)**
- `pnpm check`: typechecks (5 packages), 636 unit tests, the mock eval with its 100% parse/tools/safety
  gate, 156 visual states, every flow on the demo machine (keyboard-only included), and the real
  Electron app end to end in tmux (25 checks).
- Live model (an OpenAI-compatible reasoning model, low effort), all 49 fixtures: 49/49 pass, every
  first answer passed (no repair or fallback needed). "First paint" (the panel's footer, the eval)
  now means the screen's first real words were on show, not its first line of program: median 5.0 s,
  p90 21.3 s (first token 4.0 / 17.3 s, whole answer 6.3 / 22.5 s, one run at 07:18 UTC). Nearly all
  of it is the provider's reasoning (3.2 / 16.7 s); wat held words back 0.0 s on every fixture. A
  screen built from live data (undo, disk, ports...) has words only once its program is whole and its
  reads run, so the wait line keeps counting while it is written. The live eval (`cd evals && npx tsx
  run.ts`) prints where the time goes, median / p90 per stage.
- Early text: the words of a statement still streaming (title, cause, evidence, a question) show
  before the statement is complete, cut just before its first button, Query or Mutation, so nothing
  that acts reaches the renderer before the guard has passed its whole statement (unit tests in
  `harness.test.ts`, including an unsafe inline button whose words show but which never does).
- Reasoning effort, same time, same 49 fixtures: low 49/49 first answers right; minimal no faster
  (median first token 4.9 vs 4.8 s, p90 18.7 vs 19.1 s) and two first answers needed a repair. The
  provider ignores reasoning budgets and refuses "none". Low stays the default.
- Keys meant for the terminal never act, and stopping a process always asks, naming it: unit tests for
  the key gate; flows (a burst typed as the panel appears presses nothing, a key arms anything but a
  copy, the port fix asks "Stop old-landing?" with node · pid); the Electron e2e (all pass: `wat` shows
  the panel without focus, Enter and 1 typed on as it appears press and stop nothing, the fix takes
  two clicks). Live model on the 13 port and process_kill fixtures: 13/13, every kill button asks
  with project and pid.
- Screens say nothing about the machine until their reads are back, and own up when one fails: flows
  for all 8 reading screens, on the dev build and the production build. With every read slowed by
  1.5 s, no screen claims "Nothing running", "Disk is clean" or similar before its answer. With the
  main read failing, each screen shows the machine's words and Try again, which reads again. A cut-off
  program's half-written Query argument counts as not given. Copy says "Copied" without playing
  "fixed", and a failed Stop doesn't blame the live data.
- Terminal: the zsh, bash and fish hooks in real shells; `wat doctor` in each; capture from tmux
  scrollback without re-running; the failure nudge reaching the menu-bar duck.
- Speed (`node evals/perf.cjs`, mock model): Ready screen 0.76 s after launch, first screen 0.1 s
  after `wat`, no long tasks while streaming; a cold start's first ask is drawn (5 of 5).
- Words and small UX (Dec 10, later): 51 fixtures (new: "kill whatever is on 5173", "write me a
  haiku"); live, the 15 port/ambiguous/out-of-scope/node/docker fixtures pass 15/15. 166 visual states,
  102 flows, Electron e2e 30 checks (new: the fallback footer says so; a refused request never says "Live").
- Drawing details (Dec 10, later): a drawn outline never disappears when its box remounts or changes
  look (frame probe of the branch, port and disk flows: none drops below fully drawn; before, the next
  repo's button had no border for ~300 ms). Loading lines are one drawing everywhere; the return key
  is drawn, not a font glyph. 166 visual states, 102 flows, e2e 30 checks.
- Security review, second round (Dec 10, later): attacks run against the guard, the key gate, the
  early-text gate and the context. Fixed with tests: a screen's own button (PortMap, DiskMap,
  BranchCleaner, MediaPanel, Standup) asks from live data, so its action may now run only that
  screen's tool on that screen's $variable (before, PortMap's "Stop node? pid 48211" could drop the
  last commit); a stop button's command must kill the pid it stops (its question reads the pid from
  the command); only a "discard" undo option may drop a commit; actions never stream before their
  statement is whole; Ctrl/Cmd+Z waits like Enter; the commit subject, branch and package name are
  redacted. Live, 31 port/ports/disk/branches/standup/gif/media/undo/env fixtures: 31/31.

**Not verified here**
- Anything macOS-only: vibrancy, the terminal making room, iTerm2/Terminal.app capture and rerun
  (AppleScript), the macOS Trash, pbcopy, the menu-bar icon. The code paths exist; none has run.
- Real ACP agents, signed in: the released Claude Code, Codex, Gemini, OpenCode, Qwen, Copilot,
  Auggie and Kilo adapters were run through wat's client without a login (detected, `initialize`,
  sign-in message, tools offered, environment), OpenCode's free model drew a real screen, and each
  agent's tools were checked against a local model server. No signed-in Claude Code / Codex / Gemini /
  Copilot session was used. See `apps/panel/src/main/ai/README.md`.
- CI on GitHub: the workflow mirrors `pnpm check`, but the repo has no remote yet.

**Known gaps**
- No packaged app (.dmg, signing, start at login): the desktop app runs from a clone.
- A slow model is the slowest part: the panel counts the wait, but a reasoning model's first token
  can take tens of seconds (p90 17 s on the tested provider, from long reasoning on a few fixtures;
  lower effort did not help). No faster default model or provider was chosen or measured here.
- The GIF screen shows the film strip and the size, not a frame of the clip itself.
- `command_rerun` types into tmux (default server), iTerm2 and Terminal.app. In kitty, WezTerm,
  Zellij, Ghostty, VS Code, or tmux on a custom socket, it copies the command to the clipboard
  instead, and says so.

## Dec 9 (day 1): M0 groundwork

_Kept as written that day. Since then: live model calls and evals, the Electron e2e with real tools,
the eval runner (49 fixtures) and a README are done; the MediaPanel has no preview frame of the clip,
and Cmd/Ctrl+Z in the web demo only says that undo works in the app. The native-macOS design below was
replaced by the hand-drawn one, and the apostrophe question is answered: the Ready screen now suggests
`wat why is my disk full`._

**Works**
- Tool contract (`packages/tools/src/specs.ts`): 25 typed tools, zod-validated at one choke point (`guard`).
- Real-machine tools (`packages/tools/src/node`): 192 tests passing on Linux. Redactor, path allowlist, undo log.
- CLI (`packages/cli`): `wat`, `wat <question>`, pipe mode, `wat run --`, `wat init zsh|bash`, status/doctor. 118 tests passing; zsh and bash hooks executed in real shells, tmux capture tested for real.
- OpenUI library (`packages/library`): all nine screens from the brief, prompt generated from the library with ToolSpecs, 10 example programs that parse with zero errors.
- Web demo (`apps/web-demo`): simulated machine behind the same tool contract; every hero flow clicked through in a browser (kill and rerun, undo + ignore .env, free 41.2 GB, delete branches, make GIF, stop a port). Live model route with rate limiting; falls back to labelled recordings.
- Electron panel (`apps/panel`): builds and runs; token-protected 127.0.0.1 bridge verified (401 without token, runtime.json mode 0600); CLI → panel ask verified.
- `scripts/demo-setup.sh` / `demo-reset.sh`: run for real against a temp dir.

**Not done / not verified**
- No live model call has been made yet (no API key). Model choice and the eval pass-rate are open.
- Electron end-to-end with real tools: the CLI reaches the panel, but the model fetch from the main process failed in this Linux sandbox when pointed at a local mock; not yet diagnosed.
- Nothing macOS-specific has been executed: vibrancy, window placement, global hotkey, iTerm2/Terminal.app AppleScript, Trash, pbcopy.
- Eval runner and 30 fixtures (M1), README, MediaPanel preview frame, real ⌘Z wiring in the web demo.

**Design**
- First pass (paper/ink/yellow, Bricolage Grotesque) was rejected as sloppy. Rebuilt as a native macOS utility: system fonts (SF Pro / SF Mono, Inter and JetBrains Mono only as non-Mac fallbacks), AppKit semantic grays, grouped inset lists, system-blue push buttons. Screenshots: `evals/screenshots/`.

**Open questions**
- `wat what's eating my disk` has an unclosed apostrophe in a real shell. The zsh hook can't fix quoting; the video must type `wat "what's eating my disk"` or `wat whats eating my disk`.
- Counter roll is 250 ms per the motion budget; may be too quick to read on video.
