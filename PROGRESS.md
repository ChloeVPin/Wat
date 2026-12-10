# Progress

## Dec 10: where it stands

Every goal of the brief has a working implementation, verified on Linux; macOS-only paths have not run.
How to try it, the safety rules and the checks: `README.md`.

**Verified on Linux (this sandbox), final pass Dec 10, 08:00-08:40 UTC, on the committed tree**
- `pnpm check`, one run at 08:32 UTC, 171 s: all 12 steps passed. Typechecks (5 packages); 677
  unit tests (tools 196, CLI with real zsh/bash/fish in tmux 197, eval checks 219, panel model and
  agent code 65); the mock eval gate (parse, tools, safety 51/51); visual 166/166 states; flows
  102/102 (534 checks); the real Electron app in tmux 30/30. It left no tmux socket and no
  `/tmp/wat-*` folder behind (counted before and after).
- Live model (an OpenAI-compatible reasoning model, low effort), all 51 fixtures, on the final tree
  (08:31 UTC): 51/51 pass; first answers 50/51, the other repaired (its rerun button showed
  `pnpm seed` for a rerun of `node scripts/seed.js`, which the guard rejects), no fallback. Median /
  p90 from the ask: first words 7.1 / 24.5 s, complete 8.2 / 31.6 s, first token 6.9 / 24.2 s, of
  which the provider's queue and reasoning 3.7 / 20.0 s; wat held words back 0.0 / 0.0 s. Eleven
  minutes earlier (08:20 UTC) the same 51: 51/51, first words 5.7 / 19.2 s, complete 8.8 / 23.9 s;
  the tail is the provider (one fixture's first token took 132 s, another's stream 249 s). "First
  words" is when the screen's first real words are on show, not its first line of program; a screen
  built from live data (undo, disk, ports...) has words once its program is whole and its reads ran.
  The live eval (`cd evals && npx tsx run.ts`) prints this table.
- Live failures read and fixed this pass: at 08:04 UTC 49/51. BranchCleaner's first answer put the
  remote step's Action where its Mutation goes (guard rejected it, the repair timed out, the fallback
  showed): the prompt now spells out BranchCleaner's argument order, and the 5 branches/ports
  fixtures then passed first time. The other was the provider: no answer on one fixture within its
  time limit (it passed on the rerun). At 08:20 the one repaired first answer quoted an injected
  `curl ... | sh` inside a warning (the guard allows it nowhere); the prompt now says so, and the 5
  adversarial fixtures passed first time in both runs since.
- A chain that stops part way never runs again (Dec 10, prove pass). The .env undo runs
  `git_undo_commit`, `git_untrack`, `gitignore_add`; when untrack failed, "Try again" ran the undo
  again and undid a second commit (reproduced in a flow first). Now the button reads "Stopped part
  way" and runs nothing; CommitUndo says the commit is undone, strikes it, and puts away the other
  undo options (they would act on the commit before it). A failure before anything changed still
  offers Try again.
- Tests leave nothing behind: the CLI tests run tmux on a private `TMUX_TMPDIR` and kill every
  server they started (before, each run left its sockets in `/tmp/tmux-0`: 917 there from earlier
  runs); the tools tests remove their sandboxes. A failing package no longer hides the next ones
  (`pnpm -r --no-bail`; the check prints the failing lines), shown with a deliberately failing test.
  The hook-cost test takes the fastest of 5 batches, so a loaded machine doesn't fail it.
- The visual check is deterministic: a frozen render could catch an outline mid-draw (12 parallel
  renders of one state gave 6 different images); frozen renders now draw plain strokes (24 of 24
  identical).
- Screenshots: `evals/screenshots` regenerated from today's build (gallery shots, the web demo, and
  the Electron e2e with `--shots`), each looked at; stale ones removed.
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
- Drawn pass (Dec 10, later): no icon font left (Home's rows and the Standup pencil are drawn,
  lucide-react is gone); arrows, ≈, ⇡⇣, ticks and keys come from "wat marks", drawn in the same hand,
  never an OS font. Outlines are seeded by what each box says: the same on two loads (11 states hashed),
  no twins on any of 17 states. Long primary labels wrap balanced, key on the last line (440 and 390
  px). After a fix the scene slides instead of jumping 53 px (frame by frame). Reduced motion: every
  drawing complete on the first frame. 166 visual states (118 rebaselined), 110 flows, e2e 34 checks.
- Truths pass (Dec 10, later): a chain that stopped after a change offers one button for what is
  left ("Rerun npm run dev" after a stop whose rerun failed; the .env undo's untrack and ignore), and
  never repeats a step that ran. The disk command names the Trash the machine has (`~/.Trash/` on a
  Mac, `~/.local/share/Trash/files/` on Linux). The footer no longer says live data didn't load when
  the screen already says which read failed. One name per thing: "Stop it and rerun" (never "Kill"),
  the Trash. The .env rule: unpushed, the screen never says rotate, leaked or exposed; pushed, it never
  says it is safe. New eval check `forbidSaid` (words in the screen's own strings) and 2 fixtures.
  Live, 21 fixtures (.env, undo, port, disk, branches and others), both prompts side by side at
  11:19-11:23 UTC (three 429s on each side rerun together): new 21/21, old 18/21 (a FixCard for a
  pushed .env; "rotate" and "leaked" for unpushed ones). A screen reader's press is a click; key
  presses still arm and wait. axe on the demo (11 scenarios and the closed page, light/dark, desktop/phone): 48/48 clean,
  before every state failed (main inside an aside, no main or h1). Text contrast measured past the grid:
  60 texts under 4.5:1 before, 0 after (a darker muted ink, red and green). 200% zoom: nothing cut
  off; reduced motion: the duck stands still. In the demo, Alt+Space hands the keys to the panel.
  166 visual states (14 rebaselined), 115 flows, e2e 34 checks.
- Security review, second round (Dec 10, later): attacks run against the guard, the key gate, the
  early-text gate and the context. Fixed with tests: a screen's own button (PortMap, DiskMap,
  BranchCleaner, MediaPanel, Standup) asks from live data, so its action may now run only that
  screen's tool on that screen's $variable (before, PortMap's "Stop node? pid 48211" could drop the
  last commit); a stop button's command must kill the pid it stops (its question reads the pid from
  the command); only a "discard" undo option may drop a commit; actions never stream before their
  statement is whole; Ctrl/Cmd+Z waits like Enter; the commit subject, branch and package name are
  redacted. Live, 31 port/ports/disk/branches/standup/gif/media/undo/env fixtures: 31/31.
- Security review, third round (Dec 10, evening): attacks on the early-read cache, the first frame,
  the packaged app, "finish the remaining steps" and the screen reader's click. Fixed with tests that
  fail on the old code: an ask overtaken while it gathered its context started its reads under the
  next ask's name (now it starts none); "finish the remaining steps" counted any button's events
  (another button's success or failure moved its steps), and its destructive rest asked "Move them to
  the Trash?" (now it counts only its own chain's steps and names what it touches, or keeps the
  original question); secrets.json was read and chmodded through a symlink, it and config.json wrote
  through one at their guessable temp name, runtime.json was written and chmodded through one, and
  `constructor` counted as a saved key (now none of these, handled.json or the opened marker
  follows a symlink; only own keys count); the redactor left `KEY=[value]`'s `]` and missed secret flags
  (`--token x`, `mysql -pX`, `sshpass -p`, `redis-cli -a`, `config set _authToken`) without eating
  usage lines or `--max-tokens 1000000`; the demo route read any body size (2001 KB before a 413,
  now 17 KB), took any context shape and kept rate limits per isolate (now a fixed shape, and a shared
  store when Upstash/Vercel KV is set); the demo's "What wat sent" showed the unredacted question.
  Claude Code gets a named list of its login settings instead of `CLAUDE_CODE_*`; Codex turns off
  `request_user_input`, `view_image` and each MCP server named in the user's `config.toml` (real
  codex-acp 2.13.0: no tools offered in 6 runs, before 7). Installing the `wat` link no longer
  replaces a file that appears while asking. The prompt states the guard's three hard rules, tersely:
  a longer wording cost port-docker-6379 its port_owner read (7/11 answers vs 9/10 without the lines,
  the short one 11/12). Live, 28 port/ports/undo/env/branches/disk/standup/gif/media/injection
  fixtures at 12:18 UTC: 28/28. Looked at, nothing found: the first frame shows only the redacted
  context; cache keys carry the zod-parsed args, and every mutation clears the cache; a synthetic
  click can't skip arming or the key gate. 115 flows, 166 visual states unchanged, e2e 34/34.
- Judge pass (Dec 10, 08:40-09:20 UTC): the web demo walked at 1440, 1280, 1024, 768 and 390 px,
  light and dark, every bad moment, by mouse and keyboard; live asks in the demo (port, push, env, disk,
  "kill whatever is on 5173", an off-topic question) drew sensible screens, first paint 0.6-23 s. The
  real Electron app against the live model: 30/30 (the e2e now waits up to 90 s for a live model's
  screen; with 25 s the .env step timed out). Live eval, 25 port/env/missing/push/home/ambiguous
  fixtures: 25/25, first words median 8.3 s, p90 30.1 s. Fixed: demo settings no longer say a hosted
  model drew a recorded screen; README and the demo terminal no longer suggest `wat what's ...`, which
  a real shell leaves open; the demo has a share card (`og.png`, absolute on a Vercel or SITE_URL build).
- Packaged app (Dec 10, 09:30-10:05 UTC): `pnpm package` (electron-builder, 3 min 18 s) builds an
  AppImage (104.8 MB), a .deb (82.1 MB) and a .tar.gz (99.4 MB; 254 MB unpacked), English locale
  only. Fuses read back from the binary: RunAsNode on (the packaged `wat` runs on it), NodeOptions and
  NodeCliInspect off, OnlyLoadAppFromAsar on, cookie encryption on. `apps/panel/scripts/packaged-e2e.cjs`
  runs the packaged app under xvfb with a scratch home and `PATH=/usr/bin:/bin` (no Node): first launch
  opens Settings, "wat in your terminal" shows the link and the exact `.zshrc` lines and touches nothing
  before the click, then makes exactly those; a new zsh in tmux finds `wat`, a port conflict fails in
  it, the packaged `wat` sends it, and the panel names the old-landing server that holds the port and
  offers to stop exactly its pid. tar.gz: 12/12 with the mock model (holder named 1.4 s after
  typing `wat`) and 12/12 with the live model at 09:49 and 10:04 UTC (10.6 s in the second, nearly all
  of it the provider). AppImage: 12/12 with the mock. Start (tar.gz, files fresh in the page cache, 8
  runs): bridge up 0.38-0.44 s, first-run Settings drawn 0.73-0.91 s after launch; `wat` to panel
  0.33 s. `wat init zsh` (every new shell) takes 5 ms: the launcher prints the hook itself, and the
  AppImage's script carries the hooks, so a new shell never opens the AppImage.
  The .deb's files run the same way (extracted, `wat --version`, `wat init bash`). Found and fixed on
  the way: with the NodeOptions fuse off, Electron drops `NODE_EXTRA_CA_CERTS`, so behind a
  TLS-inspecting proxy (this sandbox) every model request failed; the main process now also trusts
  the OS's certificate store, as Chromium does (`trust.ts`). `release.yml` passes actionlint.
- The wait while a model thinks (Dec 10, later): the panel's first frame comes from what the model
  was sent, at once: a failure's command, exit and the one line wat circles (picked locally: an error
  code, else the first error/fatal/failed line, else the last line), a question in its own words over
  the shape of its likely screen. The footer says only what is true ("Reading the error", "Working out
  a fix, 6s", "Writing the screen"), and where the screen came from only once there is one. Real
  Electron app: the frame was up 28-40 ms after the panel showed (e2e check, limit 150 ms). The
  hand-over keeps the circled line when the screen shows it, else erases; looked at frame by frame,
  2x, light and dark (live port fix, recorded disk). Reads start while the model thinks (reads only,
  arguments from the context, 15 s, any change clears them): program complete -> disk data on screen
  292 ms vs 463 ms without (mock model, median of 5), 52 ms vs 487 ms with the live model (one run
  each); the e2e checks the port read was taken from the early read and that every read after the kill
  went to the machine. After a rerun was typed, the card says "Running on :PORT" (with Open) once a
  read finds the server there.
- Ship (Dec 10, finished 12:30 UTC): the hosted demo, a fresh clone walked by the README, CI.
  `vercel build` (CLI 68.9.0, no login, a hand-written `.vercel/project.json`) on a fresh clone of
  the final tree: exit 0 in 7 s; its edge function is byte for byte `server/dist/ask.js` and names
  the 10 variables it reads. Served by an emulator of that output (edge-runtime, only those
  variables): with none, `/api/ask` says 503 and the page replays recordings ("Recorded response");
  with `WAT_*` set, live screens (port first paint 0.7-15.9 s, disk 7.3-19.4 s across runs), a
  keep-alive while the model thinks. `og:image` is absolute with `SITE_URL` or Vercel's production
  address. `pnpm demo:serve` the same both ways, also with nothing but its script, `dist` and
  `server/dist` (`env -i`, no node_modules); closing the tab stops the model there (on edge-runtime
  only once the next words arrive). Install and build pass with pnpm 9 too, which Vercel may pick.
  Fresh `git clone`, following the README (warm pnpm store): install 2-3 s; `pnpm demo` up in 2 s,
  `wat` typed in its terminal answered; CLI build and `npm install -g` 1 s; `wat setup` (scratch home)
  showed the diff, asked, wrote 2 lines and a backup; `pnpm --filter @wat/panel start` 10 s to the
  bridge; `wat doctor` all good; a port conflict in zsh in tmux drew "Port 3000 is taken" naming
  old-landing (live, first paint 24.3 s); `scripts/demo-setup.sh` 2 s, `wat "what's eating my disk"`
  live in 4.4 s on its junk, `demo-reset.sh` stopped its server and removed it. Fixed on the way:
  pnpm's "Ignored build scripts" warning (they stay off, now on purpose); the start command needs
  `--no-sandbox` as root (README says so). Every `ci.yml` command, in order, in fresh clones of the
  final tree: the demo job (Vercel's exact install 1.0 s, build 5.0 s, output checks, `demo:serve`
  answers) passed; `pnpm check` under xvfb-run: all 12 steps in 160 s (759 unit tests, eval gate
  53/53, visual 166/166, flows 115/115, e2e 34/34). actionlint 1.7.12 (with shellcheck) passes.

**Not verified here**
- Anything macOS-only: vibrancy, the terminal making room, iTerm2/Terminal.app capture and rerun
  (AppleScript), the macOS Trash, pbcopy, the menu-bar icon. The code paths exist; none has run.
- Real ACP agents, signed in: the released Claude Code, Codex, Gemini, OpenCode, Qwen, Copilot,
  Auggie and Kilo adapters were run through wat's client without a login (detected, `initialize`,
  sign-in message, tools offered, environment), OpenCode's free model drew a real screen, and each
  agent's tools were checked against a local model server. No signed-in Claude Code / Codex / Gemini /
  Copilot session was used. See `apps/panel/src/main/ai/README.md`.
- CI on GitHub and a real Vercel deploy: the repo has no remote yet. Every CI command ran here in
  fresh clones, and `vercel build` ran locally; the edge function ran in edge-runtime, not on Vercel.
- The macOS packages (dmg and zip, arm64 and x64) and the release workflow: they build on GitHub's
  macOS runners only, and the repo has no remote yet. Linux packages, here, always ran as root with
  `--no-sandbox` (making a non-root user wasn't possible); the AppImage ran unpacked each time (no
  FUSE here), so its start, 2.2 s, is slower than a mounted one; the packaged `wat` starting the app
  when it isn't running is covered by a unit test only; the .deb was not installed.

**Known gaps**
- The README's demo link is a placeholder (`https://DEMO-URL`) until the owner deploys the demo
  (`docs/deploy.md`) and replaces it.
- Two timing checks can fail on a loaded machine: an earlier fresh-clone `pnpm check` (12:18 UTC,
  other work running) failed the bash hook's cost test (2.17 ms a command against 2 ms) and one
  flow (the footer said "Writing the screen" 0.6 s before the title showed); both passed on rerun.
- The macOS app is not signed or notarized (first launch needs Open Anyway); no start at login, no
  auto-update, no Windows build.
- A slow model is the slowest part: the panel shows the first frame and counts the wait, and reads
  start early, but a reasoning model's first token can take tens of seconds (p90 18-24 s on the
  tested provider in today's runs, single fixtures up to 132 s; lower effort did not help). No
  faster default model or provider was chosen or measured.
- The GIF screen shows the film strip and the size, not a frame of the clip itself.
- `command_rerun` types into tmux (default server), iTerm2 and Terminal.app. In kitty, WezTerm,
  Zellij, Ghostty, VS Code, or tmux on a custom socket, it copies the command to the clipboard
  instead, and says so.
- Agents keep a little of their own: Codex's app-server, started before wat's session settings
  apply, sometimes starts an MCP server process from the user's `config.toml` (2 of 6 runs), though
  its tools are never offered; a server an admin-managed Codex config defines is not switched off;
  OpenCode still starts the user's MCP servers, without offering their tools. See
  `apps/panel/src/main/ai/README.md`.
- axe on the component gallery (a dev page): its panel's main sits inside an aside, and half-written
  screens have no h1 until their title streams in.
- The web demo's "Install wat" link points at https://github.com/ChloeVPin/wat, which doesn't
  exist yet: the owner creates it and pushes main (`REPO_URL` in `apps/web-demo/src/App.tsx`).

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
