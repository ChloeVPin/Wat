# Progress

## Dec 10, 2026: where it stands

Every goal of the brief has a working implementation, checked on Linux today. macOS-only paths are
written but have not run. How to try it, the safety rules and the checks: `README.md`. The owner's
remaining steps are at the end of this file.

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
- Hook status per rc file in Settings, the ACP sign-in state and Codex hint, and facts already read
  shown on the waiting screen.
- Focus after Alt+Space, the duck's pose gap, Settings' rough edges ("Nobody yet." after a save, a
  stale model search, scrollbars, a clipped focus ring), a ticking "asleep" label, Standup order,
  the client-dashboard kind label, the Claude probe's process, demo prefetch, moving the README's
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

- Anything macOS-only: vibrancy, the terminal making room, iTerm2/Terminal.app capture and rerun
  (AppleScript), the macOS Trash, pbcopy, the menu-bar icon, the dmg. The code paths exist; none has
  run.
- Signed-in ACP agents: the released Claude Code, Codex, Gemini, OpenCode, Qwen, Copilot, Auggie and
  Kilo adapters ran through wat's client without a login (detect, `initialize`, sign-in message,
  tools offered, environment); OpenCode's free model drew a real screen. See
  `apps/panel/src/main/ai/README.md`.
- CI on GitHub, the release workflow and a real Vercel deploy: there is no remote yet.
- Linux packages always ran as root with `--no-sandbox`; the AppImage ran unpacked (no FUSE); the
  .deb was not installed; the packaged `wat` starting the app when it isn't running has a unit
  test only.

### Known gaps

- The README's demo link is a placeholder (`https://DEMO-URL`), and the "Install wat" and Releases
  links point at https://github.com/ChloeVPin/wat, which doesn't exist yet.
- A slow model is the slowest part. The first frame and early reads cover the wait, but on the
  tested provider a reasoning model's first token took 4.8-16.6 s median and up to 39 s at p90 in
  today's runs, depending on the hour (single answers up to 132 s). No faster default model or
  provider was chosen.
- The bash hook's cost test (2 ms a command) can fail on a heavily loaded machine: once today
  (12:18, other work running), passing on rerun and in both runs of the final pass.
- Seen in today's live answers, not fixed: one EACCES answer's copied fix ran
  `export PATH='/Users/sam/.npm-global/bin:$PATH'`, whose single quotes keep `$PATH` from expanding
  (the guard doesn't check shell quoting). A rerun can't set `npm_config_*`: lower-case names are
  refused, and the variable rules now ignore case. In Settings, a key given as `WAT_API_KEY` works but the
  provider's card says "Add a key first".
- The macOS app is not signed or notarized (first launch needs Open Anyway); no start at login, no
  auto-update, no Windows build.
- The GIF screen shows the film strip and the size, not a frame of the clip.
- `command_rerun` types into tmux (default server), iTerm2 and Terminal.app; elsewhere (kitty,
  WezTerm, Zellij, Ghostty, VS Code, tmux on a custom socket) it copies the command and says so.
- Agents keep a little of their own: Codex's app-server sometimes starts an MCP server from the
  user's `config.toml` (its tools are never offered); OpenCode starts the user's MCP servers without
  offering their tools.

## Owner's remaining steps

1. Create https://github.com/ChloeVPin/wat (public) and push `main`. CI (`.github/workflows/ci.yml`)
   runs on the push; check it is green.
2. Deploy the demo: import the repo in Vercel, add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for
   live screens (optional: Upstash for shared rate limits), deploy (`docs/deploy.md`). Replace
   `https://DEMO-URL` in `README.md` with its address.
3. Tag a release (`git tag v0.1.0 && git push origin v0.1.0`): `release.yml` builds the macOS dmg/zip and
   the Linux AppImage, .deb and .tar.gz and attaches them to the release.
4. On a Mac: install the dmg (Open Anyway), run `wat setup`, break something in iTerm2 or
   Terminal.app and type `wat`; check the menu-bar duck, capture, rerun and the Trash.
5. Optional: sign in to Claude Code or Codex and pick it in Settings ("An agent you're signed into").
