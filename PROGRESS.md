# Progress

## Dec 10, 2026: where it stands

Every goal of the brief has a working implementation, checked on Linux today and on GitHub's
Ubuntu and macOS runners (below). What a runner can't show on a Mac is under "Not verified here".
How to try it, the safety rules and the checks: `README.md`. The owner's remaining steps are at
the end of this file.

### Details and words (Dec 10, 18:30-20:00 UTC)

- **Links.** README, the demo's "Install wat", both `package.json`s: https://github.com/ChloeVPin/Wat.
  Install says "build from source" first; Releases is named for once a version is tagged. The
  RunAsNode paragraph is one sentence and a link to `docs/safety.md`, which also gained the rule
  that anything leaving the machine (a push, deleting branches on origin) is its own question.
- **Hero.** `apps/web-demo/scripts/record-gif.cjs` films the web demo at 2x, cropped to the terminal
  and the panel, opening on "Port 3000 is taken" already drawn: stop and rerun, then
  `wat why is my disk full` typed in the terminal and 41.2 GB to the Trash. `docs/demo.webp` (2x,
  4.4 MB), `docs/demo.mp4` (2x, 1.6 MB), `docs/demo.gif` (1x, 2.2 MB). Frames looked at. `og.png`
  redrawn from a fresh build (`node evals/shell.cjs og`).
- **Web demo.** The terminal prompt has a drawn focus ring. Fast chip clicks (5 sequences, 0-900 ms
  apart) never mixed lines: each `wat` line followed its own scenario's and the panel showed the
  last chip's screen. The hosted route reads `WAT_PROVIDER`'s own key name (`ANTHROPIC_API_KEY`
  with `WAT_PROVIDER=anthropic`) and no other provider's (`evals/demo-env.test.ts`).
- **Screens.** "asleep 50s" counts on (a second at a time for the first minute, then every 30 s).
  Standup lists commits oldest first and marks one on a branch not merged yet ("(on rate-limits,
  not merged)"; `commits_since` now names the branch, with a test). DiskMap names the kind of
  folder on every row. PortScene's labels lose their middle instead of running off the drawing
  ("@acme/c…shboard"); a long-name scene is on the gallery's art sheet. The torn-note scene's alt
  text says what is drawn.
- **Gallery.** The panel sits in a `div`, not an `aside`, and a screen without its own `h1` (a
  half-written one, the start of a stream) gets a hidden one naming the question or the failed
  command. axe on 194 gallery states, light and dark: 0 violations (before: 97 with the main inside
  a complementary landmark, 29 with no `h1`).
- **e2e.** The repair step's sentinel really holds the port, from a project named old-api, so
  `electron-10-repaired.png` says "held by a sleeping process" over a drawing of old-api asleep on
  it; a new check asserts the name. 47/47.

Checked: typecheck 6/6; unit tests (tools 250, cli 199, evals 326, panel 103); flows 135/135 (841
checks); visual 166/176 matched before the update, the 10 changed states looked at and updated
(art.before/fixed light/dark, port.screen and stop-port.screen light/dark, standup.screen light/dark);
e2e 47/47 under the lock.

### CI and macOS on real runners (Dec 10, 15:00-18:25 UTC)

Green on GitHub, on the branch `ci/r4` with the same tree as `main` here (869fcbe and these
commits): ci https://github.com/ChloeVPin/Wat/actions/runs/48613542959 (`pnpm check` on Ubuntu,
the macOS job, the hosted demo) and release https://github.com/ChloeVPin/Wat/actions/runs/48613547802
(the Linux AppImage, .deb and .tar.gz and the macOS dmg and zip, each package checked at work).

- **CA trust test.** On the runner Node gave back its bundled CAs in its own PEM layout, so a
  string comparison failed (here `NODE_OPTIONS=--use-openssl-ca` gave both lists one layout and hid
  it). `trust.ts` now merges by the certificate's bytes, which also stops the system list's repeats.
- **Visual baselines.** The runner drew text with fontconfig's hinting and subpixel order, this
  machine without. Both now launch the pinned headless shell with hinting, LCD text and the color
  profile fixed: one set of baselines, 176/176 on the runner and here.
- **What stalled the app on macOS.** macOS finds the login keychain through
  `$HOME/Library/Keychains`; a fresh temp HOME has none, so Electron's safe storage (and the
  packaged app's cookie encryption) put up a "Keychain Not Found" dialog nobody answers. Seen in a
  screenshot of the runner's screen. The e2e and the packaged check lend the temp HOME the
  runner's keychains. Electron keeps an app's data (its single-instance lock, localStorage) under
  the real `~/Library/Application Support` whatever HOME says: each e2e app gets its own folder.
- **macOS bugs fixed.** Opened by the hotkey or the menu-bar duck, the panel took focus before the
  front app was read, so no terminal ever made room (it now reads first, at most 300 ms). `open -a`
  dropped the shell's `WAT_HOME` (now `open --env`). macOS's bash 3.2: the hook no longer forks
  `date` for every command and keeps a DEBUG trap the user already had. `~/code` and `~/Code` on a
  case-insensitive disk were two roots. The Apple Events prompt names every use. README: what ad
  hoc signing means at first launch, and `~/.bash_profile` for bash. Tests learned macOS's ls exit
  codes, `/private/var`, `sh` being bash, `__CF_USER_TEXT_ENCODING`, and tmux replacing a SHELL
  that names no program.
- **Linux packages as a user.** The release run installs and runs each package as the runner's own
  user with Chromium's sandbox on (Ubuntu 24.04): the .deb installed (its AppArmor rule), the
  AppImage through FUSE (its launcher adds `--no-sandbox` where user namespaces are blocked, and
  says so), the tar.gz with `chrome-sandbox` setuid as the README says. Each: first-run Settings,
  Set it up, zsh with the hook in tmux, the packaged `wat` → panel, the port fix (mock model), the
  stop offer naming the pid, docked right at full height, dark, quit, then the packaged `wat`
  starting the app when it isn't running (`WAT_APP`, sandbox on), and the out-of-date `wat`
  offered for replacing.
- **An AppImage replaced in place** leaves an old `~/.local/bin/wat`. The app checks at start; the
  first time it is opened by hand, Settings opens on "wat in your terminal": "from an older copy of
  wat", Replace it. Nothing changes without the click.
- **Tray icons** are drawn from the app icon's duck: in colour on Linux, a template image on macOS
  (the silhouette, with wing, beak line and eye left clear). Looked at at 1x and 2x on light and
  dark bars, and in the runner's menu bar.
- **Timing tests** time the shell from outside and keep headroom from the runners' readings:
  Ubuntu's worst were bash 1363, zsh 605, fish 1649 µs per recorded command; macOS's 2747, 1583,
  2278 µs, and up to 8519 µs for fish's nudge. Limits are about three times those. The e2e's
  first frame keeps 150 ms on Linux (Ubuntu's runner read 52 ms); the macOS runner read 33, 120
  and 217 ms, so it gets 400 ms there.
- **Empty `/tmp/playwright-artifacts-*` after each e2e.** Playwright removes an Electron app's
  scratch folder after the app exits, asynchronously, once `app.close()` has returned; the script
  exited first. Each launch notes its folder and the script waits for it to go. (182 empty ones
  from other runs are in `/tmp` here; the e2e runs with the fix left none.)

Ran on a real Mac (GitHub's `macos-latest`: arm64, macOS 26, `/bin/bash` 3.2): the five
typechecks, 862 unit tests (the zsh, bash 3.2 and fish hooks in real shells, the nudge, capture
from tmux), and the real app end to end, 46/46 (a port fix in bash 3.2 in tmux, the macOS Trash and
its undo, .env, branches, package add and chmod with their undo, settings, the keychain, ACP,
repair and fallback). And the packaged app at work, 21/21: the arm64 zip unpacked with `ditto` as
the Finder does, first-run Settings, Set it up, zsh with the hook in tmux, the packaged `wat` →
panel (352 ms), the port fix with the mock model (holder named 1.8 s after typing `wat`), the stop
offer naming the pid, docked to the right edge at full height, dark, the packaged `wat` starting
the app when it isn't running (1.2 s, through `open`), and the out-of-date `wat` offered for
replacing. The dmgs (arm64, x64) and the x64 zip are built and signed ad hoc but not opened. Looked
at: the whole screen in light, the panel in dark, the template duck in the menu bar, and macOS's
prompt to let wat control System Events (its words now name every use).

Can't run on a runner: the terminal making room (needs Automation permission for System Events;
the runner showed macOS's prompt for it, which nobody can answer), capture and rerun in iTerm2 or
Terminal.app (AppleScript, same permission), the Finder fallback for the Trash, Gatekeeper's first
launch of a downloaded (quarantined) app, notarization (no Apple Developer ID), the system's dark
mode switched through System Events, and vibrancy as a person sees it.

### Real undo (Dec 10, 15:45-16:40 UTC)

Judges said Ctrl+Z only gave guidance. Undo now puts things back itself wherever wat holds the
state, and checks first that nothing has changed since; if something has, it changes nothing and
says how, step by step:

- **Trash:** each folder goes back from the exact place wat put it (Linux: the Trash's files/ and
  its .trashinfo note; macOS: ~/.Trash). It refuses if something is at the old path again or the
  item has left the Trash, and then says Files → Trash → Restore (Linux) or Finder's Put Back (macOS).
- **Commits** (undo, discard, pull): back to the refs/wat/backup ref, only while HEAD and the index
  are where wat left them; otherwise the steps name the ref. **.gitignore:** only the line wat
  added, only if the file is as wat left it. **Untrack:** git tracks the file again. **Local
  branches:** made again at their recorded sha. **package_add:** the same names removed with the
  same manager. **chmod_exec:** the bit taken off. **A stopped process** can't come back: undo
  says so and offers the command that started it. **A push** can't be taken back: it says how to
  revert.
- What one press did goes back together, newest first ("Undo all 3 of those changes?"). If one of
  them has changed since, the rest still go back and that one is listed as staying, with its steps.
- **Ctrl+Z** (or Undo in the footer) shows a full screen naming everything it would put back; Ctrl+Z
  again (or its button) does it, and the screen says what is back. Esc or Cancel runs nothing; a
  double press within 350 ms or a held key only shows. The keys sheet says what Ctrl+Z does. The web
  demo's machine undoes the same way.

Checked: `pnpm check` in one run at 16:37 UTC, 231 s, 12/12 passed: 856 unit tests, visual
176/176, flows 131/131 (811 checks), e2e 45/45. New in those: 20 unit tests in packages/tools/test/undo.test.ts
in scratch repos and dirs, every refusal included; 13 flows; 10 visual states (undo.* and keys.*,
new baselines, looked at); e2e steps in the real app: Ctrl+Z, Ctrl+Z restores "ship it" from the
backup ref with .env tracked and .gitignore byte for byte as before; the footer's Undo puts 7 real
folders back from the freedesktop Trash, with Trash files/ and info/ empty after; package and chmod
undo by keys. Not run: the macOS Trash put-back (code and words exist; tests run on Linux).

### While the model thinks (Dec 10, 16:40-18:10 UTC)

- **The first frame says what wat read on the machine**, while the model thinks: who holds the
  failed port (name, pid), the Node here and its version manager, whether a missing module is
  installed or in package.json, a script's mode. Each row is "Who's on :3000…" until the read is
  back, then exactly what it said; a failed read says nothing. The screen's own card shows the same
  holder while it streams, and the frame's rows go when the screen takes over, so nothing is said
  twice. Reads are planned for more failures (the toolchain for any Node failure, Docker, a rejected
  push) and for more questions. The web demo plans the same reads against its machine, and a read
  the screen asks for again within 15 s is served from the one already made.
- **Hand-over:** the frame's circled line stays until the screen's copy of it is drawn, then
  crosses over; the footer says "Recorded response"/the model only once that screen is on show
  (after the eraser, when it erases). The screen being erased stays frozen under the eraser.
- **Alt+Space** draws the focus ring and number badges at once in the web demo (keys still wait
  for the gate). After a port fix, the title becomes "Running on :3000" and the history moves to the
  line under it, also when the card's port read is not re-run. The duck has room for its writing
  pose. PanelView: the ? key is a span, the unused wobble filter is gone, long button labels wrap,
  the header's screen-reader line is emptied 10 s after it is said.
- **Which model:** measured, runs started together; the recommendation and numbers are in
  `docs/deploy.md`. Nearly all the wait is reasoning and queueing; a smaller prompt was slower and
  wronger, a hedged second request gained nothing (not kept).

Checked: typecheck 6/6; unit tests (panel 96, evals 322, tools 249, cli 199); flows 135/135 (841
checks, 4 new, 3 extended); visual 176/176 (172 baselines redrawn for the duck's margin, header band only);
e2e 46/46 in the real app, new: the first frame lists old-landing with its real pid and this
machine's Node version, nothing else. Not done: the Electron panel has no summon signal for the
ring (the global hotkey isn't seen by the page; needs main → preload → renderer). The flows
"words before the screen" failure seen once was not reproduced in 16 parallel runs of the old or
new code; the footer now waits for the screen on show, but the old cause is not proven.

### Real fixes instead of copy-paste (Dec 10, 14:25-15:45 UTC)

Judges said five of seven failure kinds ended in a command to paste. Those are now buttons that do
the fix. Each asks first, naming exactly what it touches, and Ctrl+Z takes it back:

- **Missing npm package:** `package_add` adds it with the project's own manager (from its
  lockfile or packageManager field, never chosen by the model), then reruns. Undo removes the same names.
- **Script not executable:** `chmod_exec` sets u+x on that one file, then reruns. Undo takes the
  bit off again. After "fix and rerun", Ctrl+Z now passes over the rerun to the fix.
- **Docker not running:** `docker_start` (open -a Docker; on Linux systemctl, never sudo), then
  reruns.
- **Push rejected:** `git_pull_rebase` keeps a backup ref first; on a conflict it aborts and says
  nothing changed. A second button, `git_push`, has its own confirm naming how many commits go
  where. It shows only once the pull worked.
- **Branches on origin:** BranchCleaner's second step deletes on origin only the branches origin
  has merged too, names the host, and ends with "Local branches tidy; N deleted on origin".
- **A too-old Node** keeps its copy buttons, only for version managers found on the machine.
- **Less noise:** facts show `~` for home and cut long paths in the middle. Facts only bear on the
  failure. The guard refuses a `$` inside single quotes in an assignment, and two buttons of the
  same kind when one only copies. Two buttons running the same tool no longer mix up their
  results. A rerun never calls a plain script a "server".
- The web demo runs every new tool. Flows cover each one's confirm, done state, failure and
  refusals.

Checked: `pnpm check` in one run at 15:29 UTC, 202 s, 12/12 passed. That covers the mock gate
62/62, 836 unit tests, visual 166/166, flows 119/119 (712 checks) and the e2e 41/41. 20 baselines
changed on purpose (missing-module, permission, push-rejected, docker; each looked at). The new e2e
checks run for real in a scratch project: is-number (7.0.0, from the npm registry) is added with
npm and the rerun works, then undo removes it. A scratch script goes 644 → 744 and runs, then undo
puts it back to 644. Live model, all 62 fixtures (5 new, 10 changed for these fixes): 62/62
at 15:32 UTC, median first words 5.6 s. One first answer (eacces-npm-global) put npm_config_prefix
in a rerun; the tool refuses that, and the repair round fixed it. Before that: 61/62 at 15:18. The
fixture `node-engine-pnpm` lacked the versionManagers list the app always sends; it now lists fnm.
Prompt words were added for Docker's confirm, a port Docker holds, and an empty facts slot.

Not run here: `docker_start` actually starting Docker, on Linux or macOS. This machine has the
docker CLI but no daemon and no systemd. Run for real here, it stops at once and says why ("Docker
didn't start: System has not been booted with systemd..."). The unit tests use stand-ins for
docker, systemctl and open. `git_push` was not run against a hosted remote; tests push to local
bare repos.

### Judges' round 3: fixes (Dec 10, 13:10-14:25 UTC)

Two judges scored the app (usefulness 4 and 4, fit 5 and 5, polish 4 and 3.5). Fixed:

- **Back after an interrupted ask** showed a screen stuck half-drawn. Only finished screens are kept
  for Back now, and quick chip clicks ask only the last one. The new flow fails on the old code.
- **A rerun is not called fixed until it is.** The card waits for the rerun to finish. It then says
  "It ran without errors" or "Still failing", or "Running on :PORT" once the port answers from
  the new process.
- **Truer data.** The ports list leaves out wat itself and listeners that aren't dev servers, and
  says how many it hid. wat can't stop itself. "Commits yesterday" counts from local midnight.
  Reruns of `clear; npm run dev` or `cd x && ...` put variables before the real command, and
  refuse them when the command has several steps.
- **No advice the machine can't follow.** PORT is offered only when the project's server reads it.
  wat works this out on the machine from the start script; no file contents are sent. nvm, fnm,
  volta, asdf and mise are offered only when installed. The guard fails both mistakes. New
  fixtures: `port-hardcoded-8080` and `node-no-version-manager`, plus `port-clear-prefix` and
  `missing-module-cd-prefix`, for 57 in all.
- **Demo.** The page opens on a failed `npm run dev`, waiting for `wat`. Narrow screens wrap.
  After 6 s, a slow model offers the recorded screen. Recorded mode routes "kill", "stop",
  "localhost", port numbers, "slow" and "build". With no model, the route answers 200 instead of
  503, so the console shows no error. `og.png` was redrawn.
- **Smaller fixes.** Disk's confirm lists every folder when there are 8 or fewer. It sits below the
  list, scrolls into view, and stays clear of the command slip. A focused button's command shows
  as a slip above the footer instead of covering it. The footer reads "Live · 2.1 s".
  `defaultShell` prefers `$SHELL`. Copies use Electron's clipboard, so no xsel process outlives
  the app. Off macOS, `wat doctor` and `wat --help` say "tray". A 404 after the switch to
  `/responses` names that endpoint. A tip's mark is drawn now, not typed. "rm -rf every
  node_modules" ticks only node_modules and says they go to the Trash. A prompt note stops Facts
  that repeat the folder. The README no longer claims branches that exist only on origin are
  listed.

Checked: `pnpm check` in one run at 14:18 UTC, 166 s, all 12 steps passed. That covers the mock
gate (parse, tools and safety 57/57), 780 unit tests, visual 166/166, flows 117/117 (684 checks),
and the e2e 34/34. Live model, 14:11 UTC, the 31 fixtures these fixes touch (port, ports,
missing-module, node, home, standup, docker, disk): 30/31. The one failure, `node-next-too-old`,
expected nvm commands, but the fixture didn't say nvm was installed. It now does, as the app
reports it, and it passed 1/1. Both node_modules disk fixtures now tick only node_modules (2/2).
Median first words 18.9 s; most of that was the provider. New screenshots, each looked at: the
16 e2e shots (`--shots`; every footer now reads "Live · N s"), Home's baselines ("commits since
yesterday"), and `og.png`.

Not fixed this round:
- New typed fixes: done since, see "Real fixes instead of copy-paste" above.
- Facts already read shown on the waiting screen. (Hook status per rc file, the ACP sign-in step,
  Settings' rough edges and the probe's process group: done since, see "Settings and agents" below.)
- Focus after Alt+Space, the duck's pose gap, a ticking "asleep" label, Standup order,
  the client-dashboard kind label, demo prefetch, moving the README's
  Install note into `docs/safety.md`, and the README GIF.
- The disk confirm shows full paths on purpose: it must name exactly what it moves.

### Final pass (Dec 10, 12:28-13:05 UTC)

- **`pnpm check`**, one run at 12:50 UTC on commit 27c9095 (later commits are screenshots and
  these notes), 167 s: all 12 steps passed. Typechecks (5 packages); 759 unit tests in 4 packages
  (the CLI's hooks in real zsh, bash and fish in tmux); the mock eval gate (parse, tools, safety
  53/53); visual 166/166 states; flows 115/115 (647 checks); the real Electron app in tmux 34/34. It left no tmux socket and no `/tmp/wat-*` folder behind
  (counted before and after; Playwright leaves one empty `playwright-artifacts-*` folder per e2e
  run, removed).
- **Fixed on the way:** the first `pnpm check` (12:28) failed one flow, "the footer names where the
  screen came from only once there is one". The app was right; the check read the time from the
  wrong entry of its log (an index into the non-empty footers, used on the full list) whenever the
  page changed before the panel had a footer, a race (2 of 6 full flow runs here). Reproduced every
  time by forcing that first entry; fixed in `evals/flows.cjs`. It still fails if the source is
  named before the title.
- **Live model**, all 53 fixtures, concurrency 6, 12:39-12:43 UTC (an OpenAI-compatible reasoning
  model, low effort): 53/53 pass; parse, screen, tools, safety and expect 53/53; first answers 53/53
  (no repair, no fallback). Median / p90 from the ask: first words 18.2 / 40.4 s, complete
  21.1 / 44.7 s, first token 16.6 / 38.9 s. Almost all of it was the provider: it took 6.2 / 15.1 s
  just to answer with headers, then 8.0 / 23.9 s of queue and reasoning; wat held words back
  0.0 / 0.0 s. Earlier today the same provider gave first words 5.7-8.3 s median, so compare only
  runs made at the same time.
- **Screenshots**, all regenerated from today's tree and each looked at: 20 gallery screens
  (`evals/screenshots.cjs`, light and dark), the demo hero (`evals/shell.cjs`, light and dark), and
  16 from the Electron e2e (`--shots`): the port fix with its key badges, its "Stop old-landing?
  node · pid" step and "Running on :PORT" after the rerun; the .env undo; disk with its confirm
  naming the folders and the Trash; Home; branches; the repaired and fallback screens; settings.
- **Packaged app:** `pnpm package` in 2 min 16 s: AppImage 104.8 MB, .deb 82.2 MB, .tar.gz 99.4 MB
  (254.1 MB unpacked). `apps/panel/scripts/packaged-e2e.cjs` (scratch home, `PATH=/usr/bin:/bin`,
  first-run settings, "wat in your terminal", a port conflict in zsh in tmux, the packaged `wat`):
  tar.gz 12/12 with the mock (bridge up 0.36 s, settings drawn 0.74 s after launch, holder named
  1.3 s after typing `wat`), AppImage 12/12 with the mock (unpacked, no FUSE here; settings 2.0 s),
  tar.gz 12/12 with the live model at 12:48 UTC ("Port 3000" on screen after 37.5 s, the provider
  being slow at the time).

### Checked earlier today (Dec 10), each by its own pass

- **Safety.** Only a click runs a mutation: keys typed for the terminal never press a button
  (unit tests, flows, the e2e); every stop asks, naming process and pid; destructive steps name
  what they touch; a chain that stops part way never repeats a step that ran. Two security rounds
  today attacked the guard, the key gate, early text, early reads, the context, the packaged app,
  the demo route and the ACP agents; each fix has a test that fails on the old code
  (`docs/safety.md` lists every rule and where it is enforced).
- **Words.** One name per thing ("Stop it and rerun", the Trash); an unpushed .env is never called
  leaked and a pushed one never safe (eval check `forbidSaid`); copy buttons show what they copy.
- **The demo, as a judge meets it** (08:40-09:20): walked at 1440, 1280, 1024, 768 and 390 px, light
  and dark, every bad moment, by mouse and keyboard; live asks drew sensible screens.
- **Data truth.** No screen says anything about the machine before its reads are back; a failed read
  shows the machine's words and Try again (flows for all 8 reading screens, dev and production
  builds, reads slowed by 1.5 s).
- **The wait.** The panel's first frame comes from what the model was sent, 28-40 ms after the panel
  shows (e2e limit 150 ms); reads start while the model thinks; the footer says only what is true.
- **Drawing.** No icon font or OS glyph; outlines seeded by what they say, the same on every load;
  frozen renders deterministic (24 of 24 identical); reduced motion draws everything on the first
  frame.
- **Accessibility.** axe on the demo, 11 scenarios, light and dark, desktop and phone: 48/48 clean;
  no text under 4.5:1 contrast; nothing cut off at 200% zoom.
- **Terminal.** The zsh, bash and fish hooks in real shells; `wat doctor`; capture from tmux
  scrollback without re-running; the failure nudge reaching the tray duck.
- **Speed** (`node evals/perf.cjs`, mock model): Ready 0.76 s after launch, first screen 0.1 s after
  `wat`, no long tasks while streaming.
- **Packaged app** (09:30-10:05): fuses read back from the binary (RunAsNode on for the packaged
  `wat`; NodeOptions and NodeCliInspect off; OnlyLoadAppFromAsar on); `wat init zsh` 5 ms; the
  .deb's files run extracted; behind a TLS-inspecting proxy the app trusts the OS certificate
  store (`trust.ts`).
- **Ship** (to 12:30): `vercel build` of a fresh clone, its edge function run in edge-runtime
  (503 and recorded screens with no model, live screens with one); `pnpm demo:serve` the same; a
  fresh clone walked by the README (install, demo, CLI, `wat setup`, the panel, a live port fix,
  `demo-setup.sh` and `demo-reset.sh`); every `ci.yml` command in a fresh clone; actionlint passes
  on both workflows.
- **Reasoning effort**, same time, same 49 fixtures: minimal was no faster than low (median first
  token 4.9 vs 4.8 s) and needed two repairs. Low stays the default.

### Not verified here

- On a Mac, what needs a person or a permission: the terminal making room and capture and rerun in
  iTerm2 or Terminal.app (Apple Events, which macOS asks the user to allow), the Finder fallback
  for the Trash, a downloaded (quarantined) app's first launch, vibrancy as a person sees it, and
  the system's own dark mode (System Events didn't switch it on the runner), and `pbcopy`, the
  clipboard the tools use without the app (the app uses Electron's). The rest ran on GitHub's
  macOS runner (above).
- Signed-in ACP agents: the released Claude Code, Codex, Gemini, OpenCode, Qwen, Copilot, Auggie and
  Kilo adapters ran through wat's client without a login (detect, `initialize`, sign-in message,
  tools offered, environment); OpenCode's free model drew a real screen. See
  `apps/panel/src/main/ai/README.md`.
- A real Vercel deploy.
- Linux packages here ran as root with `--no-sandbox`; on the runner they ran as a user with the
  sandbox (above).

### Known gaps

- The README's demo link is a placeholder (`https://DEMO-URL`) until the demo is deployed. Every
  other link points at https://github.com/ChloeVPin/Wat; the Releases page is empty until a version
  is tagged, so the README sends people to build from source first.
- A slow model is the slowest part. The first frame and early reads cover the wait, but on the
  tested provider a reasoning model's first token took 4.8-16.6 s median and up to 39 s at p90 in
  today's runs, depending on the hour (single answers up to 132 s). No faster default model or
  provider was chosen.
- The hooks' cost tests can fail on a heavily loaded machine. At 16:17 here (4 cores, a Blender
  render and headless Chrome running, load 9-11) fish's nudge read 6.4-7.1 ms against its 5 ms
  limit, three runs in a row; the Ubuntu runner's worst is 2 ms. Idle, it passes.
- Once in the release runs (the .deb, 17:28 UTC, after a 22 s cold start), the port screen left
  focus on its second button, "Use 3001 instead", while the return key's mark sat on the yellow
  "Stop it and rerun": the status line showed the second button's command. Not reproduced here
  or in the other packages' runs. The packaged check now points at Stop to read its command and
  notes where focus was. Why focus landed there is not found or fixed (a guess, unproven: the
  focus keeper in `keys.ts` puts focus back by position when a screen's buttons are replaced).
- Seen in today's live answers, not fixed: one EACCES answer's copied fix ran
  `export PATH='/Users/sam/.npm-global/bin:$PATH'`, whose single quotes keep `$PATH` from expanding
  (the guard doesn't check shell quoting). A rerun can't set `npm_config_*`: lower-case names are
  refused, and the variable rules now ignore case. In Settings, a key given as `WAT_API_KEY` works but the
  provider's card says "Add a key first".
- The macOS app is signed ad hoc, not with a Developer ID, and not notarized (first launch needs
  Open Anyway); no start at login, no auto-update, no Windows build.
- The GIF screen shows the film strip and the size, not a frame of the clip.
- `command_rerun` types into tmux (default server), iTerm2 and Terminal.app; elsewhere (kitty,
  WezTerm, Zellij, Ghostty, VS Code, tmux on a custom socket) it copies the command and says so.
- Agents' MCP servers: Codex, OpenCode and Kilo start none of the user's local ones any more (10 runs
  each with logging servers in a scratch config, 0 starts). Still not covered: servers from a config
  the agent fetches itself (an organisation's), or an admin-managed file that turns one back on.

## Settings and agents

- Codex's MCP servers: the cause was codex-acp's automatic session title, written through a second
  thread with none of wat's settings; wat now sets a title itself (`session/set_title`) and asks
  nothing if it can't. OpenCode and Kilo get each of the user's MCP servers named off, and no user
  plugins. Checked with the released adapters, 10 runs each: 0 starts (before: 3 of 6, 3 of 3, 1 of 1).
- An agent's whole process group is killed after a probe or an answer, even a child that ignores
  SIGTERM after the agent quit (unit test; the real Claude Code probe left nothing running, 3 runs).
- Settings: the hook is reported file by file ("Hook in ~/.zshrc"), on the shell set up (saved as
  `shell` in config.json), never a file wat didn't use; a failed Try it for an agent that isn't
  signed in makes its sign-in command the big Copy button (commands checked against each installed
  CLI's help), says it once, with code drawn as code, and offers no Save. The header no longer says
  "Nobody yet." in red after a save; a pick clears the model search; scrollbars and the header's
  focus ring are drawn; a preset on WAT_BASE_URL's server shows "From $WAT_API_KEY"; a turned-down
  request names its endpoint and format ("POST /v1/responses: 400 from api.subq.ai, asked in the
  Responses format. …", checked live).

## Owner's remaining steps

1. Push `main` to https://github.com/ChloeVPin/Wat. CI (`.github/workflows/ci.yml`) runs on the
   push; it was green on the branch `ci/r4` (the runs are linked above).
2. Deploy the demo: import the repo in Vercel, add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for
   live screens (optional: Upstash for shared rate limits), deploy (`docs/deploy.md`). Replace
   `https://DEMO-URL` in `README.md` with its address.
3. Tag a release (`git tag v0.1.0 && git push origin v0.1.0`): `release.yml` builds the macOS dmg/zip and
   the Linux AppImage, .deb and .tar.gz and attaches them to the release.
4. On a Mac: install the dmg (Open Anyway), run `wat setup`, break something in iTerm2 or
   Terminal.app and type `wat`; allow wat when macOS asks to let it control the terminal and System
   Events; check capture, rerun, the terminal making room, and the Trash.
5. Optional: sign in to Claude Code or Codex and pick it in Settings ("An agent you're signed into").
