# Progress

## Dec 19, 2026: Hand it to your agent, and your dev server up close (0.1.8, behind RELEASE_0_1_8)

- Hand it to your agent: on a failure or selection screen, a button under the fix types the problem into
  the input of the coding agent running in a tab (the one in the same folder first), one bracketed paste
  with no Enter, and fronts that tab with the keys. With no agent it copies the same words. The words are
  `packages/tools/src/handoff.ts` (15 tests): the command, folder and exit, the lines that matter (15 at
  most, from the first error), wat's reading, the file and line, "Can you fix it?", redacted, and redacted
  again in main before typing (`terminal/handoff.ts`, `handoff-ipc.ts`, only from wat's own panels).
  e2e: a fake `claude` that turns on bracketed paste and logs its stdin, 14 of 14.
- Your dev server up close: a server's name in the strip opens its peek (last 8 lines from the tab's log,
  only read), Ask wat about them as a selection, and Restart: Ctrl+C to its tab, wait for the prompt mark,
  type the logged command; nothing more if no prompt comes in 5 s (`service-restart.ts`). A server that
  restarts 3 times within a minute says so on its chip (`packages/tools/src/restarts.ts`, 22 tests;
  `service-watch.ts`). e2e with a real crashing server under a watcher, and one that ignores Ctrl+C, 16 of 16.
- Both were built by helpers in worktrees, reviewed and merged here with the away card; the shelf shows
  only the first of 0.1.8's chips, so the dev server's flows open theirs from the sheet.
- Not verified: macOS for either (CI will run the e2e there), real Claude Code or Codex taking the
  bracketed paste (only the fake agent was), and zsh or fish under the peek's Restart.

## Dec 19, 2026: While you were away (0.1.8, behind RELEASE_0_1_8)

- Back from a break, one card in the panel beside wat's terminal says what happened in it meanwhile: an agent
  waiting on you, a failure (with Open the fix when wat caught it), what an agent changed, then what finished,
  newest first, five rows at most. It shows only when something needs you or two jobs finished. A break is the
  system's: five minutes with no key or mouse, the screen locked, or sleep. The card opens the next time wat's
  terminal is in front, without taking the keys. Settings has a switch for it (on).
- The rules and words are `packages/tools/src/away.ts`, shared by the app and the demo (10 tests, keys taken
  out of command lines and agents' words). The app's watching half is `terminal/away-watch.ts`: events kept in
  memory only, forgotten after 12 hours. A row's button names a row; the main process fronts the tab and opens
  the fix or What it changed, both screens that only read.
- Demo: "Back from a break" (?next), with the app's own card; flows in `flows/eighteen.cjs` (desk, phone, Got
  it). App: `e2e-away.cjs` (a break said to start ten minutes ago; a quiet break and the switch off show none),
  5 of 5. Visual baselines for the card in light and dark.
- Not verified: the idle, lock and sleep signals on a real Mac or Linux desktop (the e2e starts the break by
  hand; xvfb has no lock or sleep).

## Dec 19, 2026: git reads run nothing of a repo's own; 0.1.8 begins

- A folder that comes with its own `.git` (a zip, a copy someone hands you) can name programs in its config
  that git starts when it looks at the work tree: `core.fsmonitor`, and a clean filter that a `.gitattributes`
  line asks for. A plain `git status` ran both (checked by hand in a planted repo). Four of wat's reads still
  let them run (`agents.ts`, `risk-facts.ts`, `gitgraph.ts`, `git.ts`); `changed.ts` and `autoruns.ts` only
  turned fsmonitor off. Now every git call goes through `git-quiet.ts`: fsmonitor off, and every filter named
  in the repo's own config blanked, except git-lfs's own (as `git lfs install --local` writes them). Filters in
  the user's own global config are left alone. A fresh clone carries neither, so nothing changes there.
- `test/git-quiet.test.ts` plants both in a repo, shows plain git runs them, then runs git status, the graph,
  the agents' folder read, the guard's facts and Save their work: nothing runs. With the blanking turned off
  the test fails. Checked that `log --shortstat`, `log --name-status` and `diff --name-only` run no diff driver.
- The site has a 0.1.8 switch (RELEASE_0_1_8, off; `?next` previews), and the demo an empty list for 0.1.8's
  scenarios. App.tsx's cap goes to 1170 for their wiring; their parts go in files of their own.
- Not verified: a repo whose filter is set in an included file under `includeIf` (git config `--includes` reads
  plain `include.path`; conditional includes depend on the folder, which is the same folder here).

## Dec 19, 2026: the demo's duck asks about selected lines; plainer 0.1.7 lines

- Checked live after v0.1.7's site switch: the landing page reads v0.1.7, lists New in 0.1.7 first, plays the
  0.1.7 film (1920x1080, plays) with its poster, and downloads v0.1.7, on a desk and an emulated iPhone, with no
  console errors, no failed requests and no sideways scroll. Scrolling the whole page and playing the demo's new
  scenario held 60 frames a second in headless Chromium (p99 16.8 ms, no long tasks, layout shift 0.005 at most).
- On a phone the new scenario said "press Ctrl+." and nothing on screen asked. The duck up top now asks about the
  lines selected in the tab in front, as the fix key does (`select-sim.ts` `pressOn`). It reads the selection as
  it is pressed, since a tap can clear it before the click lands. The hint says "click the duck up top, or press
  Ctrl+.". Checked by a flow that clears the selection between press and release, and by taps on an emulated
  iPhone 13 and Pixel 7.
- The landing's 0.1.7 lines lose their one-word openers ("Calmer screens.", "Lighter."), and the release notes'
  heading reads "What's new in 0.1.7". The notes on GitHub still carry the old heading: this session can't edit a
  release.
- Checked: typecheck, sizes, visual 492/492, flows 237/237. Not verified: a tap on a real phone.

## Dec 19, 2026: v0.1.7 is out (RELEASE_0_1_7 on)

- v0.1.7 was published at 07:16 UTC by a dispatched `release.yml` on `af0b957`, with its 8 assets
  (mac arm64 and x64 `.dmg` and `.zip`, Linux `.AppImage`, `.deb`, `.tar.gz`, `SHA256SUMS.txt`). Its
  notes are `docs/releases/v0.1.7.md`.
- Before it, the macOS checks went green on all jobs: the OS's CAs are read as the panel loads again
  (the idle work had moved that slow Mac read to the first guard question, `ee8986f`); the find checks
  look for "lemon", since a Mac's bash banner links to support.apple.com; a right-click right after a
  menu closed waits on a Mac (`da86598`). The first release run stopped at the packaged check of the
  saved tabs, which read the file before the reopened tabs were written; it now waits for them and
  says which part failed (`af0b957`). On the Mac it then read both tabs, folders and titles only,
  mode 600.
- The landing page reads v0.1.7 and downloads it, lists New in 0.1.7 first (seven lines) and plays
  the 0.1.7 film (`wat-0.1.7.mp4`, 32.8 s at 1080p60, 13.5 MB, starts fast), with its docked Stripe
  frame as the poster (179 KB). New in 0.1.6 comes second.
- The demo has Ask about what you selected without `?next`: the third scenario under the window,
  tagged new, and in the sheet under Something broke (it was in no group, so the sheet had left it
  out). The sheet holds 36; 0.1.6's scenarios stay, untagged.
- Flows: the 0.1.7 check is now that it is out (shelf, landing, film and poster served); 0.1.6's and
  0.1.5's checks moved down one place. 10 baselines redrawn: the phone views and the sheet.
- Checked: typecheck, sizes, visual 492/492, flows 236/236; idle CPU on the fixed build 200 ms over
  30 s (0.1.6: 730 ms). Not verified: the released packages on a real Mac or Linux desktop (the
  release run's own package checks passed, 49/49 on the Mac).

## Dec 19, 2026: 0.1.7, built (RELEASE_0_1_7 still off)

- Ask about what you selected: lines selected in wat's terminal, then `Cmd+.` (`Ctrl+.` on Linux)
  or the right-click menu's Ask wat about this, open the panel on those lines alone
  (`outputSource: "selection"`), with the command that printed them when wat can tell. Nothing is
  typed in the shell. With nothing selected, the menu asks about the whole line right-clicked,
  selected first. The demo has it as a scenario behind `?next` (a Stripe webhook failing in a
  running `pnpm dev`).
- Find (`Cmd+F` / `Ctrl+Shift+F`), the Mac's line keys (`Cmd+Left/Right/Backspace`,
  `Option+Left/Right`), and the system's own right-click menu with each line's key.
- Tabs come back after a restart: each pane's last lines (1,000 at most) in their colours above a dim
  "restored" line; keys hidden before writing; `~/.wat/screens` (0700/0600), 7 days, a Settings
  switch, Fresh start and `wat forget` delete them; full-screen programs are never kept.
- Calmer screens: the RUNS ON ITS OWN and KEY SAVED stamps are gone, Settings' terminal switches
  are one line each with the rest behind More, and nothing calls a command "safe".
- The duck hops once when a fix works, in the panel and beside the command it fixed (only that
  failure's duck: a port's Stop or a typed question's fix hops none).
- The landing page has New in 0.1.7 behind the switch; `?next` previews it.
- Checked on the merged tree: typecheck, sizes, eval gate 82/82, visual 492/492, flows 236/236 (after
  the hop fix), app e2e 249/250 (the one is `trash_list`, which can't fail as root), panel 426 and
  cli 262 unit tests. Not verified here: the Mac-only paths (the line keys' e2e, `Cmd+G`, the
  native menu on macOS), which run in the macOS CI job.

## Dec 18, 2026: v0.1.6 is out (RELEASE_0_1_6 on)

- v0.1.6 was published at 08:51 UTC by a dispatched `release.yml` on `4f37c3c`, with its 8 assets
  (mac arm64 and x64 `.dmg` and `.zip`, Linux `.AppImage`, `.deb`, `.tar.gz`, `SHA256SUMS.txt`). Its
  notes are `docs/releases/v0.1.6.md`.
- The landing page reads v0.1.6 and downloads it, lists New in 0.1.6 first (seven lines) and plays
  the 0.1.6 film (`wat-0.1.6.mp4`, 34.7 s at 1080p60, 14.7 MB, starts fast), with its "2 things worth
  a look" frame as the poster. New in 0.1.5 comes second.
- The demo has 0.1.6's scenarios, its palette and What it changed without `?next`. The third
  scenario under the window is now "Claude Code finishes a job", tagged new, and the sheet holds 35
  with 0.1.6's six tagged new. "Clone a stranger's repo" stays in the sheet, untagged.
- The flows that checked 0.1.6 was hidden now check it is there; the release flow moved to
  `flows/changed.cjs` and checks the film and poster are served. The visual states no longer add
  `?next`. 10 baselines redrawn: the phone views (the shelf's third scenario) and the sheet.
- Checked: typecheck (6 packages), sizes (none over 800), visual 492/492, flows 232/232, and the
  landing page at 390 px and 1440 px scrolled top to bottom with no sideways overflow and no console
  errors. Not verified: the released packages on a real Mac or Linux desktop (the release run's own
  package checks passed).

## Dec 18, 2026: the demo page, calmer

- Under the demo window there are now five scenarios to start with and an "All N" button. It
  opens one sheet with every scenario, in five groups: your coding agents, git, something broke,
  your machine and the terminal. The five are a dev server failing, Claude Code force-pushing,
  the newest release's first scenario (tagged "new"), drawing git and a full disk. The newest
  release's other scenarios are tagged "new" in the sheet.
- The sheet is a native dialog: Esc, a click outside or a pick closes it, and focus goes back to
  where it was. On a phone it rises from the bottom.
- The line above the scenarios starts as "Pick something below and see what wat does, or type in
  the terminal." It no longer names a version. It wraps at about 80 characters and keeps room for
  two lines, so the window stays put when it changes.
- The evals pick scenarios through `evals/demo-chips.cjs`, which clicks the one under the window
  or finds it in the sheet.
- Checked: flows 231/231, visual 492/492 (30 demo baselines redrawn for the taller window, 4 new
  for the sheet).

## Dec 18, 2026: the 0.1.6 terminal in the demo, and a fix for the Mac check

- The demo has four more 0.1.6 chips (shown with `?next` until the release): "Drop a screenshot on
  it" types an escaped path at the prompt, and a file of yours dropped on the demo terminal (or a
  picture pasted) types its name the same way, with nothing uploaded; "Split a tab" splits the docs
  tab with its dev server still running in the left half; "Close a tab by mistake" closes the api
  tab, and the palette's Reopen closed tab brings it back with its lines dimmed; "wat's first run"
  opens the welcome, where a colour or "Use my kitty settings" changes the demo terminal and the
  guard's Add the hook is in memory only. The kitty config the demo reads is checked against wat's
  real reader (`looks/demo.test.ts`).
- Fixed: Settings picked in the palette while the panel was closed did not open. The panel's
  "new session" reset ran a second time in development and closed it; it now runs only when the
  session really changes.
- The welcome's copy reads right with two agents ("Claude Code or Codex") and two terminals
  ("each have a config").
- The Mac check on 71e5658 stopped at its 10-minute limit: the new welcome checks opened the app
  with a home of their own, and on a Mac that home needs the keychains folder lent to it (the
  older checks did this; `e2e-open.cjs` now does it too). Its palette check also failed there: the
  panel opening narrows the terminal on the runner's small screen, and the check compared screen
  rows from before and after, which re-wrap at a different moment since panes. It now compares
  the lines as written (wrapped rows joined) and says which lines differ when they do.
- The next Mac run (3480035) got through tier3 and missed two of its checks, both in the checks:
  the pasted path's echo lost 3 letters where the line wrapped (macOS's bash 3.2 miscounts a prompt
  that starts partway along a row; bash itself read the path whole), so the check now reads back
  what bash prints; and the panes layout was saved where the app keeps its data on a Mac (the
  launcher gives each app the folder its HOME would), so the check asks the app where that is.
- Checked: flows (`flows/terminal.cjs`, 6 flows), visual baselines for the split and the welcome;
  demo check 1654/1654; panel tests 396; Linux e2e for drop, reopen, panes and welcome 28/28.

## Dec 18, 2026: the first run's welcome (for 0.1.6)

- The first time the installed app opens, the panel beside the terminal starts with a few steps
  before Settings (`host/Welcome.tsx`): how the terminal looks (the colour swatches, applied as you
  pick); "Bring your settings over?" with a "Use my … settings" button for each other terminal whose
  config is here (only when there is one); and "Guard your coding agents?" with the guard's own rows
  for the agents that have run on this machine (their folder, `~/.claude` and so on, is in your
  home; `agentHome`), only when there is one. When wat isn't in the terminal yet, the guard step
  offers that first, since the hook runs the `wat` command.
- Every step is the same component Settings uses, and changes nothing until its own click: a
  swatch, "Use my … settings" (reads that one config), "Add the hook" under the JSON it writes.
  "Next" and "Skip the rest" change nothing; Esc leaves the welcome for Settings. The last "Next"
  opens Settings as the first run did before.
- Shown once: the first run is still the `~/.wat/opened` marker, so people who already have wat
  never see it. `--terminal --welcome` opens it for the checks.
- Checked: e2e (8): the steps, a swatch saved and the terminal's colour changed, a button for kitty
  and Alacritty and none for Ghostty, kitty's font, colours and cursor brought over with its file
  unchanged, only Claude Code in the guard step, its JSON shown before the click and written after,
  the last Next to Settings; a bare home has no guard step and Skip changes nothing. The packaged
  check (`packaged-e2e.cjs`) passes the welcome before Settings.

## Dec 18, 2026: split panes (for 0.1.6)

- A tab splits into panes: `Cmd+D` right and `Cmd+Shift+D` down on a Mac, `Ctrl+Shift+O` and
  `Ctrl+Shift+E` elsewhere (Ghostty's and Terminator's keys), and two palette lines. Each pane is
  its own shell, with its own log and duck, started in the folder of the pane it split from.
  `Cmd+Option+arrow` / `Ctrl+Alt+arrow` moves to the pane that way; the line between two panes
  drags (no pane under 15%); a pane too small to split again is not split. The panes that are not
  in front are dimmed a little.
- `Cmd+W` / `Ctrl+Shift+W` closes the pane in front, and the pane beside it takes its room; the last
  pane closes the tab. Closing a tab with a program running in any of its panes asks first.
- The layout is a small tree (`terminal/panes.ts`: split, ratio, two halves, at most 4 deep) kept by
  the page; main keeps the strip with each tab's tree of shell ids. On quit each pane's folder and
  the tree's shape are written in `terminal-tabs.json`, and the tab opens split the same way.
  Panes count toward the 12 shells a window keeps.
- The page's tab became a tab of panes: dropping a file, links, the duck, zoom, looks and the
  status marks all follow the pane.
- Checked: panel tests (`panes.test.ts`, `tabs.test.ts`, keys), tools palette tests; e2e: split
  right and down with their places and folders, typing reaches the pane in front only, the arrow key
  moves, dragging the line resizes the shell, closing a pane gives its room back, the layout is saved
  with folders only and comes back at the next launch. The Mac keys are checked by the key tests,
  not by the e2e on Linux.

## Dec 18, 2026: reopen a closed tab (for 0.1.6)

- `Cmd+Shift+T` on a Mac, and a palette line "Reopen closed tab" (shown only while there is one;
  `Ctrl+Shift+T` stays the new tab elsewhere), opens the tab closed last again: back where it was in
  the strip, a new shell in its folder, its last lines dimmed above the new prompt. The line typed at
  the prompt but never run is left out. A program running when it closed is not started again; one
  dim line says so.
- The page keeps the last 10 tabs closed by hand (`terminal/closed.ts`: folder, title, last 200
  lines with wrapped rows joined, what was running) in memory only. A tab whose shell ended on its
  own (`exit`) is not kept. Old lines are written back with every control character taken out.
- Main's `term:start` takes a `cwd` (checked to be a folder, else home).
- Checked: panel tests (`closed.test.ts`, keys), tools palette tests; e2e: a closed tab comes back by
  the palette in its place and folder, its lines dim, nothing run; a tab closed while `sleep 30` ran
  says so and nothing ran. `Cmd+Shift+T` itself is checked by the key tests, not by the e2e on Linux.

## Dec 18, 2026: drop a file, paste a picture (for 0.1.6)

- Files dropped on wat's terminal are typed at the cursor as their paths, in the pane they land on:
  backslashes before what the shell would read otherwise (as Terminal, iTerm2 and Ghostty type
  them), `$'…'` for a name with a newline in it, a space after each, never a newline
  (`terminal/drop.ts`). A thin yellow ring shows the pane while a file is carried over it.
- `Cmd+V` / `Ctrl+Shift+V` with a picture and no text on the clipboard saves it as a new PNG in
  `~/.wat/pastes` (mode 600, folder 700) and types its path (`terminal/pastes.ts`). Pictures over a
  week old go the next time one is saved, and only wat's own names. Text paste is unchanged.
- The page gets a dropped file's path from Electron's `webUtils.getPathForFile` in the preload; it
  reads no files itself.
- Checked: panel tests for quoting (bash, zsh and fish each read 13 odd names back exactly) and for
  saving and pruning; e2e (new `e2e-tier3.cjs`): two real files dropped are typed and read back by
  bash exactly, nothing runs before Enter, a picture is saved 600 and its path typed, text paste is
  as before. Not checked: a drag from a real Finder or Files window (the e2e hands Chromium real files
  through a file input), and whether Codex picks up a typed picture path.

## Dec 18, 2026: your settings from iTerm2, kitty, Alacritty and WezTerm too (for 0.1.6)

- Settings' "Use my Ghostty settings" now has a button for each terminal whose config is on this
  machine: "Use my iTerm2 settings" (macOS), "Use my kitty settings", "Use my Alacritty settings",
  "Use my WezTerm settings". One row of small buttons under the colours; none when nothing is found.
  A click reads that config, applies what it found and shows it, with what it couldn't use and
  why, and "Put back how it was". When Settings opens, wat only asks whether each config file is
  there (`looksHere`, by name; nothing is opened, plutil isn't run); the config is read on the click
  (`readLook`, `wat:terminal:look-from`), as Ghostty's always was.
- Same rules for every terminal (`terminal/looks/`, one reader each, Ghostty's moved there): only
  read, never written; only what the config says (colours, the 16 palette colours, font and size,
  background opacity and blur, cursor shape and blink); includes followed relative to their file,
  12 files and 4 deep at most; anything it can't use is listed with a reason, never thrown.
  - kitty: kitty.conf and its `include`s. `geninclude` would run a program and is never followed;
    `globinclude` and `envinclude` are passed over.
  - Alacritty: alacritty.toml through a small TOML reader of its own (`toml.ts`); `general.import`
    files first, the main file wins. The old YAML config isn't read.
  - WezTerm: wezterm.lua is split into Lua's words (`lua.ts`) and never run. Only plain literal
    assignments are taken; a variable, a call (other than `wezterm.font` and
    `font_with_fallback`), anything in an `if`, a loop or a function is listed as not read. A
    `color_scheme` is taken when it is one of wat's own themes by name (Tokyo Night, GruvboxDark,
    "Solarized (light) (terminal.sexy)"…); another is listed as not a theme wat has.
  - iTerm2: the default profile in ~/Library/Preferences/com.googlecode.iterm2.plist, turned into
    XML by macOS's own `/usr/bin/plutil` (no shell, 5 s, 8 MB at most) and read by `plist.ts`. A
    font's PostScript name becomes its family as well as it can (JetBrainsMono-Regular is
    "JetBrains Mono").
- Colours brought in keep the name of the terminal they came from: the swatch says kitty, not
  Ghostty (`colors.from` in config.json; an older config's are Ghostty's, as before).
- `index.ts` grows by nothing (1256 to 1252 lines): the handler is `looks/ipc.ts`'s
  `startLooks`. The bridge's `ghosttyLook` is now `terminalLooks` (which are here) and
  `terminalLookFrom` (one read now); nothing else used it.
- Checked: panel 362/362 (35 new: kitty, TOML, Alacritty, WezTerm and Lua, iTerm2 and plist,
  `readLooks`; Ghostty's 9 unchanged but for their imports); typecheck 6/6; sizes; visual host
  34/34; flows `settings` 4/4; the panel bundle builds; `readLooks` on a temporary home with real
  files; the new row previewed in a browser, light and dark, with sample data. Not checked: a real
  Mac (plutil and an iTerm2 plist made by iTerm2), real kitty, Alacritty and WezTerm installs (the
  fixtures are written after their docs). The Electron e2e reads kitty's config through the
  first run's welcome (below).

## Dec 17, 2026: agents tap you (for 0.1.6)

- A coding agent in a tab you aren't looking at that is waiting on you (asking to go on, a question, a
  sign-in) puts a small duck on that tab; the tab's tooltip and label say what it asked ("Claude Code
  has a question: ..."). A yellow dot marks a tab whose agent is done, a red one an agent that stopped
  with an error; both go when the tab is looked at (it comes to the front with the window focused).
  One system notification per change when you aren't looking, at most one per tab every 10 s, under
  the existing "Tell me when it finishes" switch; clicking it brings the tab forward. No new setting.
- How wat hears it: OSC 7501, the program status protocol (Rex's, rev 0.4), read in
  `terminal/status.ts` with every rule of the spec (keys, ids, base64 title and msg, limits, records
  replaced whole, `clear` by id and children, working and blocked dropped at the next prompt). wat
  answers its query (`OSC 7501 ; ?`) with the states and kinds it knows; that answer is the only thing
  it writes into a tab. Claude Code 2.1.295 and later speaks it once it is answered. OSC 9 and
  OSC 777 `notify` are a notification asked for (`9;<number>;` progress forms are left alone); the
  bell counts only while a known coding agent runs in the tab, so tab completion's bell does nothing.
  A tab whose program spoke 7501 once is told by 7501 alone from then on.
- Main keeps each tab's records (`agent-taps.ts`); the page draws the mark (`renderer/term-status.ts`).
- Checked: panel 327/327 (`status.test.ts` new; marks and log tests for the new events); typecheck;
  sizes; electron e2e on Linux: a program's 7501 query gets the answer, a blocked report in a tab
  behind gives that tab the duck, its tooltip and one notification, and the next prompt takes it off.
  Not checked against a real Claude Code or Codex session (none runs in this container).

## Dec 17, 2026: the palette (for 0.1.6)

- `Cmd+P` on a Mac, `Ctrl+Shift+P` elsewhere, opens a list over wat's terminal: one line per command
  of wat's, then the questions asked lately. The commands are the ones the panel and the CLI answer
  today (the last command, what runs here, my agents, my git, `wat if`, run this, disk, ports,
  branches, yesterday, trash, undo my last commit, `wat how big is`, the field guide, Settings), each
  with its `wat ...` words dimmed beside it. The list and how typed words find a line are one module,
  `packages/tools/src/palette.ts`, shared by the app and the demo.
- Words in any order, any case; `↑`/`↓` move (round from the top), `Enter` runs, `Esc` closes, and the
  keys go back to the terminal. `wat if` and `wat how big is` fill in the field and wait for the rest.
- A line asks the panel exactly what typing its `wat ...` in that tab would: the same path as the CLI's
  ask (`askInTerminal`), with the tab's folder and session. Nothing is typed into the shell and nothing
  is added to the tab's log. The questions asked lately are kept in memory only, six at most.
- Keys (`keys.ts`): both were free. Plain `Ctrl+P` stays the shell's (history), `Cmd+K` still clears. In
  the browser demo the same key works in Chromium; Firefox may keep `Ctrl+Shift+P` for its private
  window (not checked).
- Drawn as the rest of the terminal: one hand-drawn box on the tip's ink, the line in front underlined
  with the duck's yellow as the tab in front is. No new colours. It doesn't slide in with reduced motion.
  A dialog with a listbox (`aria-activedescendant` on the field).
- The demo has the same palette, on the same key, with every command in it (the demo machine answers
  all of them; Settings opens its read-only settings).
- Checked: typecheck 6/6; tools palette tests 16/16 (the 4 `files.test.ts` root failures as before);
  panel 296/296 with the key tests; evals 551/551; flows 215/215 (3 new in `flows/palette.cjs`);
  visual 462/462 (`demo.palette.desk.{light,dark}` are new, the only baselines added); electron e2e
  on Linux: the palette step passes (178/179, the miss is the unreadable-Trash check, which can't fail
  as root). Not checked on a real Mac (`Cmd+P` there is tested in `keys.test.ts` only).

## Dec 17, 2026: wat says when a new version is out (for 0.1.6)

- Once a day, while Settings' new switch "Tell me when a new version is out" is on (it is at first),
  the installed app asks `https://api.github.com/repos/ChloeVPin/Wat/releases/latest` for the newest
  release: one GET with `User-Agent: wat/<version>` and GitHub's `Accept`, no key, cookie or id, no
  redirects followed, 8 s at most, any failure silent. The ask is counted before it goes, so a day
  passes before the next one whatever came of it. Drafts, prereleases and tags that aren't x.y.z are
  passed over. `~/.wat/update.json` (mode 600) keeps the last ask, the newest release and the version
  put away.
- When that release is newer than the app, wat's terminal has one line at the right of its top band
  (the tab strip with tabs, the slim band with one): "wat 0.1.7 is out · What's new", dim like a tab's
  name, with the first heading of the release notes in its tooltip. A click opens the release's page
  through `term:open`, as links in the output do; the page is built from the version number. × puts
  that version, and anything older, away for good. The line sits in a band the window already has, so
  the terminal's text never moves; with tabs, the strip keeps room for it. In full screen with one tab
  there is no band, and no line.
- Settings, under the switch: "Once a day wat asks api.github.com for the newest version number.
  Nothing about you or your machine is sent." and "Last asked: 10:02." (or "Not asked yet.").
- Code: `apps/panel/src/main/update.ts` decides (where to ask, whether a day has passed, what the
  answer says, what to show) with `update.test.ts` beside it; `update-fetch.ts` is the request;
  `update-run.ts` keeps the file, the hourly look and the terminal page's two messages;
  `renderer/term-update.ts` and `term-update.css` draw the line. `index.ts`, `preload/term.ts` and
  `renderer/terminal.ts` only wire them in.
- Only the installed app asks GitHub. A copy run from a checkout (development, the e2e, CI) asks only
  where `WAT_UPDATE_URL` points, and `WAT_UPDATE_CHECK=0` turns it off anywhere. The e2e sets it to 0
  for every app it starts but one, in 6v, whose ask goes to a fake release server on 127.0.0.1: the
  line shows in the band with the terminal's first row where it was, the one request has the app's
  version and no cookie or key, the click opens the release's page (a stub in place of the browser),
  Settings says what is sent and when, and × is kept in `update.json`. `packaged-e2e.cjs` sets it to 0
  and starts with an ask a moment old in its scratch `~/.wat`, for the app Launch Services starts on
  a Mac without that variable.
- Words that had become untrue: `docs/safety.md`'s "Anything that leaves the machine asks on its own"
  is now "A change that leaves the machine asks on its own", and the README's Safety line likewise;
  both, and the README's list of what the terminal does, say what the check sends. The landing page's
  safety line "the “What wat sent” footer shows everything it did send" now ends "everything it sent
  your model".
- Checks: typecheck 6/6; panel unit tests 308/308 (the 14 new in `update.test.ts`, one more in
  `prefs.test.ts`); evals unit tests 549/549; sizes; e2e 179/180, the one miss "trash_list never
  presents an unreadable Trash as empty", which a run as root misses anyway (chmod 000 doesn't stop
  root). Not checked on a real Mac: the line in the 28 px band beside the traffic lights.

## Dec 17, 2026: what an agent changed, worth a look

- `wat what changed` (or "what did claude change") draws a page of the files an agent changed in the
  folder, with only the ones worth reading as cards. No model is asked. A change is worth a look when it:
  - writes a key into a file, or adds a file that holds keys;
  - adds something that runs on its own (a hook, a postinstall, an editor task: the 0.1.5 rules);
  - takes a test out, skips one, or leaves a `.only`;
  - changes CI, or lets a CI step fail and the run still pass;
  - adds or changes a dependency, or changes a lockfile with no manifest change beside it;
  - deletes a file.
- "Since when" is the agent's start when wat's terminal saw it start (wat keeps the changed files'
  text in memory from that moment, never on disk), else where the branch left main, else the last push,
  else the last commit.
- Each card has "Put this file back", which asks first. A changed file gets its old text back, a new
  one moves into wat's backups, a deleted one is made again. Ctrl+Z brings the agent's version back.
  A file that changed since wat read it is left alone.
- In wat's terminal, when an agent's command (claude, codex, gemini, opencode, copilot, aider and
  others) ends well, the clone duck stands beside it if something stood out: "Claude Code changed
  6 files. 3 are worth a look." One switch in Settings, "Look at what agents change", on at first.
- The web demo has the scene behind `?next`: Claude Code fixes a flaky test in api and, on the way,
  skips the failing test, lets CI pass when tests fail, and writes a Stripe test key into the config.
- Known limit: an agent that exits with an error gets no duck. `wat what changed` still works.
- Checks: tools 21 new tests, flows 5 new (and the coverage check knows a page where nothing stood
  out), 20 new visual states.


## Dec 17, 2026: the biggest files split into folders (moves only)

- Each part moved as written, with its own imports, and every old import path still works (the old
  file re-exports what moved):
  - `host/Settings.tsx` 1866 → 617 lines, parts in `host/settings/` (the bridge's types, small pieces,
    model picker, key field, terminal switches, guard setup, terminal setup, provider).
  - `host/PanelView.tsx` 1662 → 962, parts in `host/panel/` (Body, the duck, Ready, Sent, Trigger,
    icons, early reads, the judge).
  - `guard.ts` 1200 → 729, parts in `guard/` (dangerous commands, values, rules, the streaming gate, the
    fallback screen).
  - `ink/art.tsx` 1067 → a list of re-exports, parts in `ink/art/` (duck, scenes, mascot, icons).
  - `tools/src/shell.ts` 1318 → 282: the notes in `shell/`, one file per family. `SHELL_NOTES` is the
    same 99 notes in the same order (checked by value before and after).
  - `evals/flows.cjs` 3187 → 124: the harness and nine area files in `evals/flows/`, required in the old
    order. `node evals/flows.cjs [words]` is unchanged.
- `pnpm check` has a size step (`scripts/sizes.mjs`): no source file over 800 lines. Fifteen files that
  were already longer are capped near their length, each with its reason (one closure over shared
  state, a page's styles, a list of rules).
- `docs/map.md`: the repo folder by folder, linked from the README's Layout.
- Checks after the moves: typecheck 6/6, flows 212/212, unit tests as before.

## Dec 17, 2026: the hook timing tests hold up on a slow CI runner

- On `4019b97` the zsh hook's per-prompt record read 2112 µs against its 2 ms budget, on an ubuntu runner
  that read every shell about 2.7 times its usual (zsh's failed command 1318 µs without the app, against
  493). On Dec 16 a macOS runner read zsh's nudge 25095 µs against 25 ms. No hook had changed either time.
- On a CI runner zsh's record now gets 4 ms (fish's nudge got 10 ms there on Dec 15), and a timing test
  that misses runs again, up to twice (vitest's `retry`). A slow hook misses all three times. Run anywhere
  else, every budget is as before and nothing runs again (`packages/cli/test/hooks.test.ts`).

## Dec 17, 2026: v0.1.5 released

- `release.yml` dispatched with tag `v0.1.5` on `7ad6b82` (CI green on every job). The release notes
  open with the redesign.
- `RELEASE_0_1_5` is on (`apps/web-demo/src/landing/release.ts`): the landing page reads v0.1.5, its
  downloads point at the v0.1.5 release, "New in 0.1.5" comes first (six lines: the redesign, your
  terminal's look, drawing order and red, what runs here, the clone, Turn this off), and the demo's first
  row of chips is 0.1.5's, with `git clone` on the demo machine.
- The hero plays the 0.1.5 film (`public/launch/wat-0.1.5.mp4`, 1080p CRF 20, 14.7 MB, faststart; the
  poster is its "4 things here run on their own" frame at 13 s).
- The scroll duck's layer is as wide as the page and clips sideways (`landing.css`): on a phone the duck
  hung 35 px past the right edge and the page scrolled sideways (also on the live 0.1.4 page).
- Flows: the release-switch flows check the released page (0.1.5 first, 0.1.4 second, 0.1.3 third, the
  hero film and poster served); the phone flow checks each chip row is one row that can scroll, since
  0.1.5's row has one chip. 212/212. Visual: the 22 demo states have new baselines (one chip row
  more, 34 px shorter window); 438 others match.

## Dec 17, 2026: a box's old look fades out at its new size

- `InkBox` (`packages/library/src/ink/ink.tsx`): when a box changes look and size at once (a question
  asked, then answered), its old look fades out in its own `<svg class="wat-ghost">` scaled to the new
  size, with `vector-effect: non-scaling-stroke` so the old lines keep their pen. Before, the old ink
  spilled over whatever sat beside a box that shrank.
- A rubbed-out row (`wat-row-rub`, `styles.css`) fades to 0 as the eraser passes; it stopped at 0.4 and
  left the right edge of a drawn outline as a thin line.
- `docs/releases/v0.1.5.md` now opens with the redesign (window, look, ink system, motion, colour), from
  the Dec 16 commits.
- Checked: typecheck, visual 460/460, flows 212/212. Not checked on a real Mac.

## Dec 16, 2026: the redesign (window, look, ink, motion)

- `7b4dfb0`: no title bar on any platform; themes, see-through terminal (blur on macOS), font, size, line
  height, cursor; "Use my Ghostty settings" reads Ghostty's config and never writes it.
- `5135470`: three pens and two hands replace about 20 stroke widths and 24 roughness values; five text
  sizes and three weights replace 21 and 5; `design-scale.test.ts` fails on anything in between.
- `10bdd52`: red only where something is lost; one main button; dark mode's highlighter as bright as by
  day; runs cards keep title, command and one red fact.
- `a3c3127`: screens draw in reading order in about 0.75 s, a third of that for a kind seen today; one
  ease-out curve and four lengths (120, 200, 320, 480 ms).
- `d53f256`: the docked panel's paper and margin rule run to the window's top edge on Linux.
- Not verified on real hardware: the frameless window and the see-through terminal on a Mac.

## Dec 15, 2026: 0.1.5, what runs here, behind its release switch

- `wat what runs here` (also "what does this repo run on its own", "is this folder safe to open", "check
  this repo") draws RunsHere from a fixed program, with no model: `folder_autoruns` once, and one button,
  Turn this off, bound to its own card. A bare "is this safe" still goes to the model.
- `folder_autoruns` (`packages/tools/src/autoruns.ts`, pure; `node/autoruns.ts` reads) covers hooks and
  helpers in Claude Code's, Codex's, Gemini CLI's, Copilot CLI's and Cursor's settings, the tool servers
  they start, Copilot CLI plugins, VS Code tasks with `runOn: folderOpen`, dev container commands, npm's
  install scripts (the top `package.json` and each workspace package's, from `workspaces` or
  `pnpm-workspace.yaml`, 200 at most, never `node_modules`; a package's script is read from its own
  folder), `.pnpmfile`, git hooks (husky's, a `core.hooksPath` inside the folder, `.git/hooks`),
  `.envrc`, lines in agent instruction files that run a script or a download, and hidden text (tag
  characters, bidi controls, zero-width). For each: when it runs, what asks first (`asksFirst`), the
  script it runs (size, first lines, packed or not, the lines that read SSH keys or environment
  variables, reach the internet or start programs) and the commit that put it in (`git log -S`, else the
  file's last commit). Nothing it says calls a folder safe; the fixture forbids "is safe" and "safe to
  open".
- `autorun_off` asks first. A JSON entry comes out by itself (`withoutJsonAt`, every other byte kept,
  `file-text` undo, now naming the command: "Took node .github/setup.js out of settings.json"); a Cursor
  rule, git hook or `.envrc` moves into `~/.wat/backups` (`file-aside` undo, only while nothing is there
  again). Instruction lines, hidden text, Codex TOML and dev container commands that aren't one plain
  string are left for you, and the card says which line.
- After a clone: when `git clone` or `gh repo clone` ends with exit 0 in wat's terminal, `clonedFolder`
  (`apps/panel/src/main/terminal/clone.ts`) works out the new folder from the line and the tab's folder,
  or gives up (`$`, globs, pipes, `--bare`, `--mirror`, `--no-checkout`). The main process runs the read
  and sends the tab a count, one sentence (`cloneSays`) and whether to squeak (`runsLoud`: something
  starts when the folder opens or an agent starts, a packed script, hidden text, a plugin). The duck
  stands beside the clone's line, squeaks once (two square chirps through a low-pass, WebAudio), and a
  click or `Ctrl+.` opens the page. Settings: "Look inside what you clone", on by default.
- Found while writing the docs: a folder that comes with its own `.git/config` (a zip, a copy) made the
  read's `git log -S` run its textconv filter and `git ls-files` run its fsmonitor. Every git call in the
  read now has `core.fsmonitor=false`, and the log calls `--no-textconv` (`a407de8`; the test plants both
  and fails without the change). A fresh clone was never open to it: `git clone` writes `.git/config`
  itself. Other reads still run `git status` with the folder's fsmonitor (agents, the guard's facts, the
  git graph), as a shell prompt does; left for Chloe to decide.
- Web demo, under `?next` until `RELEASE_0_1_5`: a 0.1.5 chip row with "Clone a stranger's repo". The demo
  machine clones one made-up repo (`kit-maintainer/starter-kit`, labelled as built like the AI Hulud
  ones: hooks in two agents' settings, a folder-open task and a Cursor rule, all running one packed
  `.github/setup.js`), the duck squeaks beside it and `Ctrl+.` opens the page. `evals/demo-runs.test.ts`
  writes the demo's folders to disk as git repos and checks the real `folderAutoruns` reads them the
  same.
- Checks: flows for the page, Turn this off with undo (the undo screen names the command), the Cursor
  rule moved whole, the quiet `api` folder, the empty folder, the demo scene and the page without `?next`;
  visual baselines for the three folders in every variant plus the script shown, the confirm and the
  undo; e2e clones two real repos in the real app and checks one duck, one squeak and the page.
- Measured here: the whole check with the known root-only misses and nothing else: typecheck
  5/5; unit tests all pass but the 4 chmod tests in `files.test.ts` (tools 972, CLI 261 with fish
  inside its 5 ms, panel 261, evals 532); the mock gate 80/80 on parse, tools and safety; flows
  212/212 (1456 checks); visual 460/460; e2e 172/173 in the real app, `trash_list` being the miss.
  The read takes 43 ms on this repo, where it finds nothing that runs on its own.
- Not verified: the squeak on real speakers (the checks count it; nobody has heard it), anything on a
  Mac (`Cmd+.`, the squeak through macOS audio), `gh repo clone` in the real app (unit-tested only), and
  the read against repos from the wild beyond the AI Hulud shape, a made-up monorepo and this repo.

## Dec 15, 2026: a key that redraws the panel on its way does its job

- The panel's key listeners on the window were taken off and put back on every render. A key can
  redraw the panel while it is still going through those listeners: the key gate's 400 ms wait ends
  on that key (on a busy machine the wait's own timer runs late), or the duck wakes from dozing, and
  React draws that before the next listener runs. A listener taken off then doesn't run for that key,
  and neither does the one put back. What a person saw:
  - Esc with a receipt pinned in How wat knows put the whole panel away. How wat knows never heard
    the key, so the panel's own Esc did.
  - The first key after the duck dozed off (45 s with nothing pressed or pointed at) woke it and did
    nothing else.
  - On a busy machine, → and ← on a field guide page sometimes didn't turn it.
- `useWindowKey` (`packages/library/src/host/keys.ts`) adds one listener and calls the latest
  render's handler. How wat knows, the field guide, the panel and the demo page's own keys use it.
  The desktop app has the same panel, so the fix is in both.
- This was the How wat knows flow's miss on CI: "not attached" and the 30 s wait were the flow
  pointing at a card in a panel that Esc had put away. The retry added for it is gone, and the flow
  now checks that the first Esc puts only the receipt away. A new flow makes the machine busy on
  purpose (the window takes focus, then the page stays busy past the 400 ms wait) and checks Esc
  there, then the first key after the duck dozes; the guide-cover flow turns a page back the same
  way. On the code before the fix these checks fail every time, and pass with it. The guide-cover
  flow's one miss here (→ didn't turn the page) was the same lost key.
- Measured here: the whole check, with the known root-only misses and nothing else (typecheck 6/6;
  unit tests all pass but the 4 chmod tests in `files.test.ts`; flows 202/202, 1387 checks; visual
  424/424; e2e 170/171 in the real app, `trash_list` being the miss), and the four flows this touches 5
  times in a row. The doze and the busy machine are forced in the browser; nobody has pressed these
  keys on a slow Mac.

## Dec 15, 2026: v0.1.4 released

- `release.yml` was run by hand with the tag `v0.1.4` (from a cloud session a tag push is refused). It
  built 0cc0ced, checked both packages and published the release with the tag on that commit: Mac dmg
  and zip for arm64 and x64, Linux AppImage, deb and tar.gz, plus `SHA256SUMS.txt`, whose sums match
  GitHub's digest of each file. CI on the same commit: pnpm check, macOS (typecheck, unit tests, real
  app) and hosted demo all green.
- `RELEASE_0_1_4` is on: the landing page says v0.1.4, its downloads go to the v0.1.4 release and "New
  in 0.1.4" comes first; the demo's first row of chips is 0.1.4's. The hero still plays the 0.1.3 film.
  The 22 demo page baselines are taken with it on (the window is one chip row shorter), and the
  release-switch flows check the released page.
- The How wat knows flow clicked the title by its box after the panel had scrolled (the shorter window
  scrolls it), so the click landed above the panel and pinned nothing. It now scrolls each part into
  view first, as a person would. Measured here with the switch on: typecheck 6/6, flows 201/201 (1376
  checks), visual 424/424. The gate and e2e weren't run here (the flip touches only the web demo and
  its checks); CI runs them on the push.
- CI on that push missed twice, on a slow runner (bash without the app took 1057 µs there, 137 µs here).
  The fish hook's 5 ms budget read 5204 and 6795 µs; here it reads 1683 to 1764 µs, three runs out of
  three, and no hook changed, so the budget stays. And the How wat knows flow on the agents screen threw
  "not attached". A retry went in for it on a wrong guess (a part replaced under the scroll); the real
  cause was an Esc that put the panel away, in the next entry up.

## Dec 14, 2026: 0.1.4, your coding agents on one screen, behind its release switch

- `wat show me my agents` (also "what are my agents doing", "which agents are running") draws
  AgentsMap from a fixed program, with no model: `agents_list` every 5 s and `agent_keys` once. A
  card per agent: who, how long it has run, its memory, its folder and branch (a linked worktree says
  whose), the files changed since its base branch, how many aren't committed, when it last wrote one,
  the ports its programs listen on. A red line in the margin joins two agents changing the same file
  or working in one folder; each card names the other.
- What counts as an agent is `agentOf` (`packages/tools/src/agents.ts`): Claude Code, Codex, Copilot
  CLI, Gemini CLI and Antigravity CLI (`agy`), Cursor's agent and Grok Build, as each really starts (native binaries, npm
  loaders, the VS Code extension's bundled binary, Cursor's `exec -a` launcher), and none of their
  helpers (`claude mcp`, `codex mcp-server`, `copilot lsp`, a sandbox or shell tool). Checked against
  this container's own Claude Code: found in 40 ms, with its folder, memory and port.
- `agent_keys` reads the agents' settings files in each repo and worktree (nested Claude Code
  settings only where git doesn't ignore them) and in the home folder, following each agent's folder
  variable. A key comes back as its kind and an id, never its value, with how far it got: git
  ignores the file, doesn't, tracks it, has it in a commit, or that commit was pushed. A file shared
  by worktrees is listed once. Keys in the home folder are counted, not listed.
- Buttons, each asking first: Save its work (`work_save`: a commit from wat's own index on a new
  `wat/saved/<agent>-<date>-<time>` branch, created only, never moved; the agent's folder, staging
  and branch untouched), Stop (`process_kill`, the card's pid), Take it out of the file
  (`agent_key_remove`: one JSON approval entry, a copy in `~/.wat/backups` first; undo puts it back
  while the file is what wat wrote), Add it to .gitignore, Stop tracking the file, Replace it at
  <site> (`key_page_open`, a fixed list of key pages). The guard binds each button to its own card's
  fields.
- What the guard asked today: when a guard question is over, the app's main process writes one line
  to `~/.wat/guard-log.jsonl` (`guardlog.ts`: mode 600, atomic, the command redacted again and cut
  to 200 characters, the folder's real path, two days and 400 lines at most). `agents_list` matches
  lines to a card by agent kind and repo, the same local day (`guardToday`), and the card says how
  many and how each ended, then the last command on a line of its own. `wat forget` deletes the file
  with the field guide. The words never claim what the agent ran: the safe version is "you gave it
  the safe version instead".
- How wat knows on the agents screen: each agent's card points at `agents_list` (read again every
  5 s), each key's card at `agent_keys`, the title at the whole program (`bindSource` per card).
- The panel's Ready screen has a row for it, `$ wat show me my agents`: it draws with no model, so it
  works before one is picked.
- Antigravity CLI, Gemini CLI's successor (its Homebrew formula is disabled on Dec 18): the native
  `agy` is found and listed with Gemini CLI's, named Antigravity CLI on its card. Its own helpers
  (`agy mcp`, `plugin`, `models`, `remote-control`, `mic-serve`, …) are not sessions. `antigravity`
  is left out, as on a Mac it can be the Antigravity IDE's. Checked against third-party guides, not
  a real install.
- Fixed after an independent review of the diff, each with a test that fails without the fix:
  - A value flagged only by its setting's name (a PGP block under `GPG_PRIVATE_KEY`, `X-Api-Key:
    "abc;def"`) showed what followed its first line or a `;`. Such a value is now `[secret]` whole,
    and a shown setting is one line at most.
  - Save its work staged everything in the folder through a fresh index, which forgets
    skip-worktree and assume-unchanged: a hidden `db.yml` with a password went onto the branch. It
    now stages exactly the paths `git status` lists, as literal paths.
  - A key in `permissions.deny`, `permissions.ask`, `tools.exclude` or `tools.core` counted as a
    removable approval; taking a deny rule out would let the agent do more. Only allow lists now.
    A Codex rule with `decision="forbidden"` is no approval either.
  - Taking a key out rewrote the file through JSON.parse/stringify (big numbers rounded, `1.0`,
    repeated keys, CRLF). Now only the entry and its comma are cut from the text, and the result
    must parse to the same settings less that entry.
  - `vim …/cursor-agent/versions/x/index.js` (or tail, less, code) read as Cursor's agent, so its
    card would have offered Stop on vim. The launcher case now needs the launcher's own name; only
    Grok's own binaries in `~/.grok/bin` count.
  - Smaller: an agent in `/` outside git counted every guard question of its kind; key removal threw
    instead of answering on a failed write, and replaced a file the agent had just written (now it
    re-reads first and changes nothing); undo's by-hand advice for a changed file was a bare `cp`
    (now `diff -u` first, and what the copy would undo); a stopped process's command went unredacted
    into `actions.jsonl` and the undo screen.
  - Left as it is: Stop doesn't re-check that the pid is still the agent at the moment it signals
    (the card is at most 5 s old, and process_kill refuses other users' and protected processes).
- A `wat` typed while undo's result was up drew behind it; the new screen now comes to the front,
  as it does over settings.
- Web demo: `RELEASE_0_1_4` (off) in `landing/release.ts`; `?next` previews a "New in 0.1.4" section
  on the landing page and a first row of two chips: **Show me my agents** (Claude Code, Codex and
  Gemini CLI each in a tab of its own; stopping one from the panel puts its tab back at a prompt)
  and **A key in an agent's settings** (the same screen, scrolled to the keys). The version and the
  downloads follow only the switch.
- `docs/releases/v0.1.4.md` for the release; README "Your agents"; `docs/safety.md`.
- Measured here (full `pnpm check`, as root under xvfb): typecheck 5/5, gate 79/79, unit tests (cli
  261, tools 935, evals 515, panel 255), visual 424/424, flows 201/201 (1381 checks), e2e 170/171.
  The misses are this machine's: the 4 chmod-000 tool tests and the unreadable-Trash e2e check.
- Not verified: a real Antigravity CLI or Grok Build install (both from their guides and package
  layouts), and macOS (CI runs the real app there).

## Dec 14, 2026: v0.1.3 released

- `release.yml` was run by hand with the tag `v0.1.3` (from a cloud session a tag push is refused, as it
  was for v0.1.2). It built 3ae302b, checked both packages and published the release with the tag on
  that commit: Mac dmg and zip for arm64 and x64, Linux AppImage, deb and tar.gz, plus `SHA256SUMS.txt`,
  whose sums match GitHub's digest of each file. CI on the same commit: pnpm check, macOS (typecheck,
  unit tests, real app) and hosted demo all green.
- `RELEASE_0_1_3` is on: the landing page says v0.1.3, its downloads go to the v0.1.3 release, "New in
  0.1.3" shows and the hero plays the 0.1.3 film; the demo's first row of chips is 0.1.3's. The 22 demo
  page baselines are taken with it on, and the release-switch flow checks the released page.

## Dec 14, 2026: the 0.1.3 film on the landing page, behind the switch

- The landing page's hero plays the 0.1.3 film (`public/launch/wat-0.1.3.mp4`, 88 s, 1080p, with
  `poster-0.1.3.jpg`) when `SHOW_0_1_3` is on: after the flip, or with `?next` before it. Until then
  it is the launch film, as before. The film is wat's own screens at this commit's parent, driven
  frame by frame; its music is Mixkit's "House Vibes" (Mixkit free license, no credit needed).
- A receipt quoted the "how?" link under a button as part of what the button says ("Stop it and
  rerun $ kill 48211 && npm run dev how?"). It now leaves out wat's own controls inside the part;
  the How wat knows flow checks the quote.
- Measured here (full `pnpm check`, as root under xvfb): typecheck 5/5, gate 78/78, visual
  414/414, flows 187/187 (1271 checks), e2e 150/151. The misses are this machine's: the 4
  chmod-000 tool tests and the unreadable-Trash e2e check (root reads them anyway), and the fish
  hook's 5 ms budget while a render held every CPU.

## Dec 13, 2026: 0.1.3 in the web demo, behind its release switch

- `apps/web-demo/src/landing/release.ts` has `RELEASE_0_1_3`, off. While it is off the landing page
  and the demo are what they were (the 44 demo and guard visual states match). `?next` on either
  page previews what 0.1.3 adds: on the landing page a "New in 0.1.3" section above 0.1.2's, and in
  the demo a first row of chips. The version and the download links follow only the switch, so a
  preview never links to a release that isn't out. Releasing: flip it on, after the tag's release
  is published.
- The chips: **Draw my git** (`git status` says diverged, then `wat show me my git`), **wat if git
  push --force** (drawn with no model), **Codex resets your work** (the guard for a second agent, a
  hard reset, with Codex's own lines after each answer: its allow is no decision, so its own
  approval settings decide), **How wat knows** (the port fix, with a hint to its footer button: `w` works only once the panel has the keys) and **A
  screen that updates itself** (old-landing runs in a tab of its own; a moment after the fix is
  drawn it is stopped there, and the card changes to "Port 3000 is free now" with no click).
- "show me my git" replays the graph recording only while the demo repo is 2 ahead of origin and 3
  behind, as its button's words say; after the pull it is the drawing alone. The self-updating chip
  always replays the recorded fix, which reads the port every 3 s, so it works with a live model too.
- Picking another chip while an agent's question waits hands the question back (before, the
  Claude Code question stayed over the next chip's screen), and the agent's tab says nothing ran.
- `docs/releases/v0.1.3.md`: the release notes `release.yml` puts above the install steps.
- Measured here: 6 new flows (60 checks), all 15 demo flows pass; 3 new evals for the recordings.

## Dec 13, 2026: screens that show their work

- **How wat knows** (`w`, or the footer button beside What wat sent): point at any part of a screen
  to outline it, click to pin a receipt under it with an ink arrow up to it. A receipt names the
  read as the program does (`owner = port_owner(port: 3000)`), what the tool reads, when it ran and
  how long it took, whether it reads again by itself, what came back (redacted, one line), and has
  Read again. A part worked out from a read shows the program's line for it. Words nothing was read
  for are credited to the model (or to wat, on a local screen) only when they are in the program
  word for word.
- Built on OpenUI 1.3's provenance: `useDataSources()`, `readSourceTarget()`, `bindSource()` (Fact's
  label and value, FixCard's title, cause and output lines), composed under `Renderer.DefaultContent`
  so screens draw exactly as before (all 408 visual states matched with it in place). Timings come
  from each screen's own read log.
- OpenUI's component-level lists include every child's reads, so a card would have been credited
  with what its children read; wat uses each part's own props, and a container says it holds
  several parts and lists the reads inside it.
- Screens that change by themselves: the prompt says which reads may repeat (`port_owner`,
  `ports_list`, `process_top`, `process_info`, `git_status`, 3 to 10 s), and the guard refuses any
  other or anything under 2 s. The what's-running example reads every 5 s.
- The port fix after its server was stopped somewhere else: it used to keep saying "Port 3000 is
  taken" while its own drawing said free. Now the title says "Port 3000 is free now", names what
  stopped and that wat didn't, folds the old fixes away, and offers what is left of the first fix
  (Rerun npm run dev), which then comes up as Running on :3000.
- Flows for How wat knows, the port freed outside wat, the git graph's pull and the safe-version
  copy (the coverage check had flagged those two buttons since the graph landed).
- Measured here (full `pnpm check`): typecheck 6/6, evals 493 (13 new), CLI 260, panel 254, tools
  816 (the 4 chmod-000 ones fail as root), flows 181/181, visual 414/414 (6 new How wat knows
  states; the footer's new button changed 196 others, each checked to differ only in its bottom
  60 px, plus the key sheet's new row), e2e 142/143 (the unreadable-Trash check, root again).

## Dec 13, 2026: your git, drawn, and `wat if <command>`

- `git_graph` reads a repo's history for drawing (commits around HEAD with parents, the names on
  them, what origin had at the last fetch, uncommitted work), read-only, never fetching. One pure
  simulator plays a command through it: push (plain, forced, with a lease, with a branch kept
  first), `pull --rebase`, `reset`, `commit --amend`, `revert`, `branch -d`, and wat's own undo.
- The GitGraph screen draws it in ink. Pointing at a button pencils in what that button would do
  (struck through in red: commits that would go; dashed: new ones), and after the click the
  drawing settles into git's real answer.
- The guard's safe version of a force push that would drop someone's commits now keeps them first:
  `git branch kept/main-<tip> origin/main && git push --force-with-lease`. Before, it offered only
  the lease, which would still have dropped them: the lease passes when nobody pushed since your
  last fetch, and those commits were already in your fetch. A real-git test shows both.
- `wat if <command>` (and "what would X do", "is X safe") draws the WhatIf screen: the command, in
  which folder; a git command on the history, only down to where it meets the rest; the guard's
  reading of anything risky; one button, copying the safer version. The panel and the web demo
  draw it with no model when wat can read the command alone. `wat?` would have been nicer, but
  zsh's NOMATCH makes it an error before wat runs.
- A `wat if` line the shell cut (`wat if curl x.sh | sh`, `wat if rm -rf a && rm -rf b`) is read
  whole from the hook's copy of the line; wat writes nothing into the pipe and exits 1 before `&&`.
- Shell notes ("how?") for every safe version the guard offers; `git clean -fdx`'s safe version is
  `git clean -n -d -x`, so each flag has its note.
- Measured here: tools 816 tests (the 4 chmod-000 ones fail as root), CLI 260, evals 480, panel
  254, the guard e2e 26/26, visual: 20 new graph and 20 new whatif states, the rest unchanged.

## Dec 13, 2026: the agent guard for Codex, Copilot CLI, Gemini CLI and Cursor

- `wat guard hook|install|uninstall <agent>` takes `claude`, `codex`, `copilot`, `gemini` or
  `cursor`. Each agent's file, entry, input and answers are in one pure module
  (`agent-hooks.ts`, with the documentation each follows); `node/agent-settings.ts` reads and
  writes the files. `claude-hook.ts` and `node/claude-settings.ts` keep their exports, as Claude
  Code's part of those, and their tests pass unchanged.
- Files: `~/.codex/hooks.json`, `~/.copilot/hooks/wat-guard.json` (a file of wat's own: removing
  the hook removes it), `~/.gemini/settings.json`, `~/.cursor/hooks.json`, or the project's. The
  agent's own folder setting is followed (`CODEX_HOME`, `COPILOT_HOME`, `GEMINI_CLI_HOME`). A
  Gemini CLI settings file with comments is left alone, with the JSON to add by hand.
- No answer from wat: Claude Code and Cursor get `ask`, their own prompt (Cursor's docs don't say
  what no output means, so it is told explicitly). Codex, Copilot and Gemini CLI get no output and
  exit 0, which they document as no decision. Codex gets nothing for Allow once either: its `allow`
  isn't supported yet, and wouldn't skip its own approval. The panel's hand-back line says which
  happens, and after Allow once it says "runs it now" only for Claude Code and Cursor, whose docs
  say their allow skips their own approval; for the other three it says their own approval
  settings still apply.
- Checked against each agent's live docs on Dec 13 (Codex hooks, Copilot CLI hooks reference,
  Gemini CLI hooks reference and shell tool, Cursor hooks): files, events, matchers, timeout units,
  input fields and answers match.
- Settings has a row per agent, each with its own file, JSON, add and remove; Codex's row says to
  trust the hook in `/hooks`. After adding or removing, focus stays on that row: before, the
  pressed button went away and Settings jumped to its top.
- Measured here (Linux, xvfb): tools 708 tests (the 4 chmod-000 ones fail as root, as before),
  CLI 254, panel 254, 26 guard checks in the e2e (were 23), visual 378/378 with no baseline changed.
- Not verified here: none of the four agents is installed, so no real session ran these hooks.
  Their input and output follow each agent's documentation (and Codex's and Gemini CLI's source)
  and are tested against those shapes.

## Dec 13, 2026: the tab flow waits for its tab; the README links the latest release

- The flow "Delete on the tab closes it" failed once on CI with three tabs left. It pressed `End`
  before the new tab had rendered, so `End` went to docs, whose running server makes Delete ask
  instead of close. The flow now waits for the third tab, checks that `End` reached it, and waits
  for the close and for the focus to move (one frame later), with no fixed sleeps. 11 runs here,
  6 of them side by side under load: all pass. The product's behaviour is unchanged.
- README: "Download" goes to the latest release (`/releases/latest`), so it no longer names v0.1.1,
  and the terminal's list drops "0.1.2 so far".

## Dec 13, 2026: a share card names the pid that was stopped

- Found while filming: a fix that stopped a process and reran the command, shared later, said
  `kill 70630 && npm run dev`, the pid of the new server, not old-landing's 48211. The button's
  command follows the port (`kill 0` once it is free, then whoever holds it), and the card took
  it at share time. The button now reports the pid its own `process_kill` stopped
  (`Outcome.stopped`), and the card writes that one (`shareCommand` in `basics.tsx`).
- New flow: the demo's port fix, the new server on the port, then the card; it failed before
  the change (`kill 70630`) and passes after.

## Dec 13, 2026: v0.1.2 released

- Tagged `v0.1.2` at 2fdeb70 and published by `release.yml` after both packages passed their
  checks: Mac dmg and zip for arm64 and x64, Linux AppImage, deb and tar.gz, plus `SHA256SUMS.txt`.
  CI on the same commit: pnpm check, macOS (typecheck, unit tests, real app) and hosted demo all green.
- The landing page's `RELEASE_0_1_2` is on: it says v0.1.2, the download links go to the v0.1.2
  release, and "New in 0.1.2" sits above "How it works".

## Dec 13, 2026: what macOS CI found, and two polish fixes

- **Share cards on macOS CI** were saved, but to the runner's real `~/Downloads`: macOS answers
  for the signed-in user whatever `$HOME` says, and the checks looked in their scratch home.
  The app still uses the system's Downloads folder; `WAT_DOWNLOADS=/full/path` names another, and
  both checks set it to the scratch home's, so nothing lands outside it. The packaged check's
  failure line now says the state of the card's screen, the path it showed and what is in the folder.
- **"A click on a step types its command" on macOS (packaged):** the step was ticked (env done,
  setup next), so the click, the typing and the exit code all worked. What failed was the check's
  own reading of the terminal: it looked for the command on one line, and a long prompt in a
  narrow terminal wraps it. It now reads without line ends, and on failure prints each part
  (logged, ticked, on screen, file made), the tab's state, prompt and last command, the terminal's
  width and its last lines. Not confirmed on a Mac: neither fix could be run here.
- **A command after a secret** (`API_TOKEN=… npm run dev`) lost everything after the assignment on
  its way to the model, because a second pass of the redactor took the whole line. A value that
  is already out now stays out and the rest is redacted as a command (`redact.ts`, tested both
  ways). On a share card such an assignment reads `NAME=…` wherever it stands, and a long command
  ends between words (`cardCommand`, `cutWords`). The screen check for a rerun button now accepts
  a command that starts with assignments of its own (`guard.ts`).
- **Commands on the guard and run-this screens** wrap between words (`Words` in
  `components/shared.tsx`): `--force` no longer breaks after its first hyphen. 26 host baselines
  redrawn (guard and run-this only).
- Measured here: tools 576 passed, 4 failed (the root-only ones), 1 skipped; cli 226; evals 457; panel 254;
  visual 356/356 after the update; flows 165/165; e2e 139/140 (root-only `trash_list`); tier-2
  64/64; packaged tar.gz 46/46.

## Dec 13, 2026: 0.1.2, the four new features checked in the packaged app

- `apps/panel/scripts/packaged-e2e.cjs` now covers them in the unpacked tar.gz, with no Node on the
  PATH: a server started in a tab shows as a chip with its port and leaves on Ctrl+C; the port fix
  run from its screen offers a share card, and the click saves one 1200×630 PNG to the scratch
  home's Downloads with no home folder in its bytes; `wat run this` in a folder with a Makefile and
  `.env.example` lists env, setup and dev, shows no value from the env file, and a click types
  `cp .env.example .env` into the tab; the packaged `wat guard hook claude` stays quiet for a safe
  command, shows `rm -rf uploads` on the floating panel with what it would delete, answers deny
  with a reason on Deny, and answers ask at once when no wat is running.
- **Found by it, fixed:** a share card left open (saved, panel put away) stayed on top of the next
  screen asked for, so `wat run this` showed the old card. The card is now put away when the
  host shows a screen of its own (`PanelView`), and `evals/e2e-tier2.cjs` checks it.
- Measured here (Linux, root, xvfb): `pnpm check` 10 of 12 steps pass; the two that fail are the
  known five root-only cases (4 in `packages/tools/test/files.test.ts`, which need a folder root
  cannot be locked out of, and the e2e's `trash_list` for the same reason). Tools 569 passed, 4
  failed, 1 skipped; visual 356/356; flows 165/165 (1046 checks); e2e 139/140; the tier-2 part
  alone 64/64. `pnpm package`, then the packaged check on the tar.gz: 46/46 (the cold start is
  skipped as root, as before).
- Not run here: the packaged check on macOS and on the AppImage with FUSE; without FUSE the
  AppImage skips `wat run this` and the guard, which need the packaged `wat`.

## Dec 12, 2026: 0.1.2, share cards

A hand-drawn PNG of a fix, to keep or send.

- **What a card says** is built by one pure function (`packages/tools/src/sharecard.ts`): the
  problem, at most two lines of the error, what is true now, the command, and a BY HAND stamp with
  the date for a fix typed in Your turn. Each string has colour codes and control characters
  dropped, goes through `redact` / `redactCommand`, has home folders (the machine's, and any
  `/Users/<name>` or `/home/<name>`) written as `~`, and is cut to fit.
- **The drawing** (`packages/library/src/host/ShareCard.tsx`) is rough.js on a 1200×630 canvas in
  the panel's page: paper and grid, an inked frame, the problem struck through in red pen, a green
  tick, the command in a dashed box, the duck, the wordmark. Always the light paper, whatever the
  theme.
- **Saving** is the main process's (`apps/panel/src/main/share.ts`): it takes bytes only if they are
  a PNG whose header says 1200×630, writes `wat-card-<date>-<time>.png` to Downloads without
  writing over an earlier one (or where the save dialog says, with the Settings switch on), and
  puts the image on the clipboard. The preview comes first; nothing is written before the click.
- The link shows under a FixCard once its fix worked, in the desktop app and the web demo (where
  saving is a browser download).
- Known gap: after a typed-only rerun the card's "fixed" line is the generic "It ran without
  errors"; and the card is English and light-paper only.

## Dec 12, 2026: 0.1.2, `wat run this`

The steps to run the project in a folder, from its own manifest files, each on its own click.

- **The reader** (`packages/tools/src/runthis.ts`, pure: a file map in, a plan out): Node from
  `.nvmrc` / `.node-version` / `.tool-versions` / `engines` (ticked when this machine's Node fits);
  the package manager from `packageManager` or the lockfile, `corepack enable` when it is missing;
  the install; `.env` from its example (names only, and which names an existing `.env` lacks);
  compose services that come as images, with their ports; `setup` / `db:migrate` scripts; the dev
  script. Python: uv, Poetry, Pipenv, or a venv in the folder with `requirements.txt`; Django,
  FastAPI and Flask start commands. `make` / `just` targets when that is all there is. Fixtures for
  a pnpm Next app, npm with compose and postgres, Python with uv, bun, a turbo monorepo and a
  Makefile-only repo.
- **Commands are built, not copied**: each is a fixed shape with one checked word in it (a script
  name, a target, a version, a service). A name with shell syntax in it is left out.
- **The loader** (`node/runthis.ts`) reads the listed files only (256 KB each at most), cuts env
  files down to their names before anything else sees them, and checks which programs are installed.
- **The screen** (`RunThisScreen`, a host screen in the panel's top slot, drawn like a Plan): the
  main process keeps the plan; the page names a plan and a step. A click has that step's command
  typed into the tab (`cd` to the plan's folder first if the tab has moved), only at a prompt; the
  tab's log says how it ended. A failed step offers the fix screen for that log entry.
- "run this", "how do I run this", "set up this project" and the Ready screen's row all open it; in
  a folder with nothing wat recognises the question goes to the model like any other.
- Known gap: which Node the shell runs is asked with `node --version` from the app's own
  environment, which on a Mac started from Finder may not be the shell's (nvm). The step is then
  offered rather than ticked.

## Dec 12, 2026: 0.1.2, the services strip

What the tabs have running, along the bottom of wat's terminal.

- **The rule** (`packages/tools/src/services.ts`, pure): the command running in a tab is a service
  once a process under the tab's shell listens on a TCP port, or when its command line is one of
  the long-running ones (`serviceLike`: `npm run dev`, `pnpm dev`, `vite`, `next dev`, `uvicorn`,
  `tsc --watch`, `vitest`, a foreground `docker compose up`...). A server is "starting" until its
  port shows. When it ends: stopped through wat is "stopped"; exit 0, Ctrl+C, a hangup or a plain
  kill and the chip just goes; anything else is "crashed" with the exit code.
- **Looking** (`node/services.ts`, `apps/panel/src/main/terminal/services.ts`): `ps` for the tree
  and one `lsof` for the pids under the busy tabs, once a second while a tab runs a command, never
  otherwise. A socket the command merely inherited from its shell or from wat is not its port.
- **The strip** is the terminal page's own drawing. Its page can name a chip and a button, never a
  command: Restart types the tab's own log entry back (with a `cd` when the tab has moved), Stop
  opens the panel's port screen, whose confirm names the pid. `process_kill` used to refuse
  everything wat had started; programs running under a terminal tab's shell are now the person's
  (the shells themselves are still refused).
- Containers started detached (`docker compose up -d`, `docker run -d`) are read from `docker ps`
  and stopped by `docker stop <name>` typed in the tab after a two-click confirm on the chip.
  This path is unit-tested only: there is no docker daemon where the checks run.
- Not tracked: jobs sent to the background with `&`.

## Dec 12, 2026: 0.1.2, the agent guard

A coding agent asks before it runs something risky, and wat draws what it would do.

- **What is risky** is one pure function, `classify` in `packages/tools/src/risk.ts`, with a
  shell-aware reader in front of it (`&&`, `;`, pipes, `sudo`, `env X=1`, quotes, `$(…)`, `bash -c`,
  heredocs fed to a shell). It knows: `git push --force` / `-f` / `+refspec` / `--mirror` (not
  `--force-with-lease`), `git reset --hard`, `git checkout -- …` / `restore` / `switch --discard-changes`,
  `git clean -f`, `rm -r` (also through `find -delete` and `xargs rm`), `curl … | sh` and its
  cousins, `docker system prune` / `volume rm` / `compose down -v`, `chmod -R` / `chown -R` on broad
  paths, `DROP TABLE` / `DROP DATABASE` / `TRUNCATE` handed to a database client, `dd` onto a device,
  `mkfs`. `rm -rf node_modules` in a repo is still asked about, and shown as low stakes (ignored by
  git, nothing tracked in it). The rule is written at the top of the file.
- **The facts** (`node/risk-facts.ts`) are read-only: the remote-tracking ref for a force push (how
  many commits are only there, their subjects, when you last fetched; never a fetch), `git status`
  for a reset or a checkout, a dry run for `git clean`, a bounded walk for `rm -rf` (entries, bytes,
  inside the repo or home or outside, tracked or ignored), docker's own lists. Four seconds at most;
  what couldn't be read is said so.
- **The screen** (`GuardScreen`, a host screen like Undo, not a model's): the command, one item per
  risky part with a small drawing (the remote's commits struck out, the files or folders that would
  go, a script going unread into a shell), the facts, and the three answers. It opens in the wat
  terminal the agent runs in, or on the floating panel for an agent elsewhere, without the keys.
- **The answer**: `allow` only from a click on Allow once. Deny and the safe version are `deny` with
  a reason the agent reads. Everything else is `ask`.
- **Safe versions**: `--force-with-lease`; `git stash push -m 'wat: before reset --hard' && …`;
  `git clean -n`; `wat trash -- <paths>` (new: Finder on macOS, `gio trash` or the freedesktop
  Trash by hand on Linux; it refuses `/`, home and anything home is inside); download the script to
  `$TMPDIR` and `cat` it; `compose down` without `-v`. None for docker prune, `volume rm`, chmod,
  SQL, dd, mkfs.
- **Setup**: Settings, "Guard coding agents", or `wat guard install claude [--project] [--yes]`. The
  merge (`claude-hook.ts`) adds one entry of its own beside whatever is there, keeps the file's
  indentation, refuses a file it can't parse, and removal restores the file byte for byte.
- Measured here (Linux, xvfb): tools 528 tests (the 4 chmod-000 ones fail as root, as before), CLI
  225, panel 242, and 23 guard checks in the e2e.
- Not verified here: macOS (the Finder Trash path of `wat trash`, the floating panel's
  `showInactive` for a guard question), and a real Claude Code session calling the hook. The hook's
  input and output follow Claude Code's documented format and are tested against that shape.

## Dec 12, 2026: 0.1.2 so far: the terminal catches failures, links its output, tells you when a long command is done, and has tabs

Four things on top of "wat is a terminal" (below), all in wat's own terminal window. Other
terminals, the hook, the floating panel, `Alt+Space`, the tray and the web demo are as they were.

- **Auto-catch.** A command that ends non-zero gets a small duck in the gutter beside its prompt,
  next to the red stroke (and, when the failure was long enough to push its prompt off the top, also
  where its output ended). 250 ms later the fix screen is asked for and drawn in the docked panel's
  page while the panel stays shut; the duck is dim while that happens and full when it is ready.
  `Ctrl+.` (`Cmd+.` on a Mac) or a click on the duck opens the panel on that screen: about 20 ms
  here when it is ready, a fresh ask otherwise. Only the latest failure's screen is kept; a command that
  starts while one is being drawn cancels it. Which failures count is one tested function
  (`terminal/catch.ts`): not exit 130 or other signals from the keyboard or a closed pipe, not
  `false` / `true` / `test` / `[` / `exit`, not exit 1 from `grep`, `rg`, `diff`, `cmp`, `pgrep`,
  `which`, `git diff --quiet`, not editors, pagers or ssh, not `wat` itself. What is sent is the
  context a typed `wat` sends, by the same code path, once per caught failure, and only when a
  model is configured. Settings, "wat's terminal": **Catch failed commands** (on) and **Draw the fix
  ahead** (on; off means nothing is asked until the duck is opened).
- **Clickable output.** An xterm link provider over a pure detector (`terminal/links.ts`):
  `file:line[:col]` paths that exist from the command's folder (asked of the main process, names
  only), ports (`localhost:3000`, `:::3000`, `port 3000`), pids in plain contexts (`pid 4312`,
  `PID: 4312`, `(pid=4312)`, `kill 4312`), and the first error line of a failed command. Hover draws a
  hand-drawn yellow underline and a small label saying what a click does. A file opens in
  `$VISUAL` / `$EDITOR` when its first word is a GUI editor wat knows (VS Code and its forks, Zed,
  Sublime, JetBrains, TextMate, Kate, gedit), spawned directly with that editor's own line
  argument, never through a shell; anything else (vim, an unknown name, a string with shell
  syntax) falls back to the system's default app for the file. A port opens the panel on who holds
  it; a pid on a new read-only `process_info` tool's facts (what it runs, where, memory, user). Both
  screens are wat's own, drawn from the number with no model asked; their Stop button is the
  existing one and still asks first. URLs stay with the web-links addon, `http`/`https` only, on
  `Ctrl`/`Cmd`+click. Not links: `1.2.3`, `12:30:45`, IPv6 addresses, hashes, files that aren't there.
- **Finish alerts.** A command that ran at least 10 s (Settings: any whole number of seconds from 1
  to 3600) and ends while wat's window is not focused, or its tab is not the one in front, sends one
  system notification: `✓ npm test finished in 1m 12s`, or `✗ npm test failed (exit 1)` with how
  long and where. The command line in it has secrets redacted and is cut at 60 characters; no
  output is in it. Clicking it shows the window, brings that tab forward, and opens the caught
  failure's screen if there is one. Never for a command that drew on the alternate screen, or is by
  name an editor, a pager, a monitor, a multiplexer, ssh, or an interpreter started bare; never
  after `Ctrl+C`. Settings: **Tell me when a long command finishes** (on) with the seconds in the line.
- **Tabs and restore.** Each tab is its own pty and its own log; `wat` in a tab, the duck and the
  panel's own questions are about the tab in front. Keys: `Cmd+T`, `Cmd+W`, `Cmd+1`..`9`,
  `Cmd+Shift+]` / `[` on a Mac; elsewhere `Ctrl+Shift+T`, `Ctrl+Shift+W`, `Ctrl+1`..`9`,
  `Ctrl+PageDown` / `PageUp`; `Ctrl+Tab` / `Ctrl+Shift+Tab` everywhere; drag to reorder; 12 tabs at
  most. Plain `Ctrl+T` and `Ctrl+W` are left to the shell (transpose, delete word), which is why
  Linux has the Shift. The strip is hand-drawn (ink line, JetBrains Mono, the front tab outlined
  with a yellow stroke under it), shows each tab's folder name, a hollow yellow dot while a command
  runs and a red one when the last failed, and is hidden while there is one tab. Closing a tab with
  something running asks in a line under the strip. On quit, and as tabs change, each window's tabs
  are written to `terminal-tabs.json` in the app's user-data folder, mode 600: folder and title per
  tab and which was in front, nothing else. The next launch opens them again, skipping folders
  that are gone. Settings: **Fresh start** (off) opens one tab at home instead and deletes the file.
- **The keys sheet** (`?` in the panel) lists the terminal's keys when the panel is the docked one.
- **Rules kept:** the terminal's page still has only the pty bridge and the panel's page only the
  panel's (both e2e scripts assert it, now also after ducks, links and tabs); nothing is typed into
  a shell without a click on a button that shows the command; a link click never types.

Checked here (Linux x64, as root, mock model):

- Unit tests, `apps/panel`: 235 pass: the catch rule, link detection
  with its false positives, editor resolution, the notify rule and durations, the settings, tab
  serialization and validation, keys, the pty helper, session teardown. `packages/tools`: 437 of
  441 (the 4 that need a non-root user), with `process_info`. `packages/cli` 203, `evals` 457.
- `pnpm check` under xvfb: typecheck clean, eval gate 75/75, visual 322/322 (two baselines redrawn:
  a port question cut mid-stream no longer shows the generic "error" drawing), flows 165/165, e2e
  75/76 (the one failure needs a non-root user) with 14 new checks: the duck and its key, the
  page isolation again, a file link into a stand-in `$EDITOR` (`--goto file:1:14`), non-links, the
  port link, a notification for a 3 s command in a background tab (threshold set to 2 s) and its
  click, the second tab's own log and `wat` there, the strip, a clean quit with shells open, what
  the tabs file holds, the restart, and a quit after a shell exited by itself.
- `pnpm package`, then `packaged-e2e.cjs` on the tar.gz: 34/34, 9 new (duck and key, file link,
  port link, an 11 s `sleep` announced from the tab behind at the default 10 s, the second tab's
  fix, the tabs back after a restart with only folders and titles on disk, a clean quit).
- Not checked: everything Mac (the `Cmd` keys, `Cmd+W` taken from the menu, notifications and their
  click, opening files in a Mac editor). No notification service runs under xvfb, so the checks
  watch wat build and send each notification and call its click handler; none was seen on a
  screen. `$EDITOR` is read from the app's environment, not from the shell inside the tab. Closing
  the window with commands running does not ask (closing a tab does).

## Dec 12, 2026: fixes for what CI found in the foundation commit

- **macOS, no shell at all (`posix_spawnp failed`).** node-pty 1.1.0 ships its `spawn-helper`
  without the execute bit. It is now made runnable before the first shell (`pty-helper.ts`), in
  the app and in the unit tests. Separately, node-pty rewrites `app.asar` to `app.asar.unpacked`
  in the helper's path with a plain replace, so loading it from the unpacked folder (as
  `release.yml`'s pty step does) gave `app.asar.unpacked.unpacked`; the copy that ships is patched
  at build to leave an unpacked path alone, the build fails if those lines ever change, and the
  release step greps for the patch, checks the helper's architecture, and on failure prints the
  helper path it tried and that file's mode. The app itself loads the pty from inside `app.asar`,
  where the stock rewrite was already right. The `brew install tmux` step now runs even when an
  earlier check failed. Reasoned from node-pty's source; not run on a Mac from here.
- **zsh tests on Ubuntu runners.** Ubuntu's `/etc/zsh/zshrc` runs `compinit`, which on a runner
  (world-writable completion folders) stops to ask "Ignore insecure directories and continue [y]
  or abort compinit [n]?" and eats the next key. Reproduced here with a world-writable `fpath`
  folder: the same `zsh: command not found: d`. The unit tests set `skip_global_compinit=1` in
  their scratch `.zshenv`; the packaged check answers the question as its user would (it already
  did in tmux) and waits for the shell's first prompt mark before typing.
- **`Napi::Error` on quit.** node-pty reports a shell's exit into JavaScript from its own thread; one
  that lands during the app's teardown aborts the process. The app now ends every shell before it
  quits (`before-quit`: SIGHUP, SIGKILL after 400 ms, 1.5 s at most), saving the tabs first, and a
  session takes write / resize / kill / end after exit without throwing. Unit tests for the
  session, and both e2e scripts check exit code 0 and nothing thrown on quit.
- **e2e on a small Mac screen.** The window grew 304 px, not 440, because the runner's screen is
  1024 wide: the geometry is as designed (grow right, then left, then share). The check now states
  that rule from the display's work area. The first terminal check read `rc=yes here=…` off the
  screen, where a Mac's long temp path wraps; it reads the log entry instead. The terminal checks
  run with a `--user-data-dir` of their own.

## Dec 12, 2026: wat is a terminal (0.1.2, the foundation)

Opening the app opens a terminal: your own shell (`$SHELL`, login on macOS, your rc files, the
folder you were last in) in an xterm.js window on a node-pty pty. Type `wat` there and the panel
opens in the same window, to the right, with the failed command, its exit code and its output
already in hand. Nothing is added to rc files for it. Other terminals keep the hook and the
floating panel, unchanged.

- **The terminal:** `@xterm/xterm` 6 with the fit, web-links, unicode11 and WebGL addons (the DOM
  renderer if WebGL isn't there), JetBrains Mono (bundled: `@fontsource-variable/jetbrains-mono`),
  ink `#141413`, chalk text, the cursor the only yellow. 10 000 lines of scrollback, copy/paste on
  `Ctrl+Shift+C/V` (`Cmd+C/V` on a Mac), selection to the X primary, links open in the browser,
  output batched every 4 ms with flow control (the shell is paused past 2 MB undrawn). The window's
  place and last folder are kept in `~/.wat/terminal.json`; it closes when its shell exits.
- **Shell integration, no rc edits:** OSC 133 A/B/C/D and OSC 7, each mark carrying a per-window
  nonce. zsh: a `ZDOTDIR` whose `.zshenv` puts the user's back, reads their `.zshenv`, and hooks
  `precmd`/`preexec` at the first prompt. bash: `--rcfile` that sources the user's `~/.bashrc` (the
  profile files on macOS) first, then `PROMPT_COMMAND` and `PS0` (a DEBUG trap on bash 3.2, built
  and tested here as 3.2.57). fish: `--init-command`, on `fish_prompt`/`fish_preexec`/`fish_postexec`.
  Any other shell runs plain, without the log.
- **The log (main process, in memory):** `{id, command, cwd, startedAt, endedAt, exitCode, output}`,
  200 commands, output the last 400 lines / 32 KB, ANSI stripped, progress lines resolved,
  full-screen drawings dropped, secrets redacted (`@wat/tools/redact`) as stored.
- **`wat` in wat's terminal:** the shell exports `WAT_TERMINAL_SESSION`; the CLI sends it with
  `/ask` on the existing bridge; the app checks the id's tty and answers `where: "terminal"`, or 409
  and the CLI carries on as in any terminal (so tmux inside wat's terminal gets the floating panel).
  The panel is a `WebContentsView` with the panel's usual preload and no pty; the window grows by
  440 px (moves left at a screen edge, shares the room on a small screen) and takes it back on
  close. A rerun goes through `command_rerun` into the pty, only at a prompt.
- **Launch:** the Dock / app menu / `.desktop` opens the terminal (first time with Settings beside
  it). The tray and `Alt+Space` show and hide it; `wat toggle` from another terminal is the floating
  panel as before. On macOS the app shows its Dock icon while a terminal window is open.
- **Packaging:** node-pty 1.1.0 (N-API) is the one native module: built at install on Linux, its own
  prebuilt `darwin-arm64` / `darwin-x64` binaries on macOS, copied to `out/native`, unpacked from the
  asar, each Mac app keeping only its architecture's (after-pack). The shell scripts ship as files
  in `resources/shell`. `release.yml` gained a macOS step: the binary's architecture, the
  spawn-helper's mode, the scripts, and a real zsh through the packaged pty.
- **Checked here (Linux x64):** 48 unit tests for the terminal (mark parser cut at every byte,
  nested escapes, a missing D, Ctrl+C, forged marks, redaction, bounds; window geometry; real zsh,
  bash 5.2 and 3.2.57, fish and sh through a pty), 3 for `command_rerun` into the terminal, 3 for
  the CLI's `/ask`. `pnpm check`: typecheck clean, visual 322/322 with no baseline changed, flows
  165/165, e2e 61/62 with 9 new checks (bash in wat's terminal, the log, `wat` opening the panel in
  the window, the panel page having no pty, ask-first then the rerun typed into the terminal, the
  close button); the failures are the 5 that need a non-root user (4 unit, 1 e2e: chmod 000).
  The packaged tar.gz under xvfb, `packaged-e2e.cjs` 25/25 with 6 new checks: terminal ready 0.7 to
  1.0 s after launch, the failed command logged with exit 1, `wat` typed there to the port fix on
  screen in 1.3 to 1.5 s (mock model). The AppImage: 23/23; with no FUSE in this sandbox it unpacks
  itself per run and removes that copy when any run ends, so `wat` in its own terminal is left to
  the release workflow, where it mounts.
- **Found by the checks:** xterm's viewport kept a native scrollbar button in the corner (hidden);
  the panel's close button handed React's event to the preload bridge, which can't clone it, so the
  click did nothing (the e2e caught it); Settings opened beside a terminal still loading told the
  page its width too early, so text ran under the panel (the packaged check caught it, one run in
  three; the page is now told again once it has loaded and when its shell starts).
- **Not checked, said plainly:** nothing of this has run on a Mac (the prebuilt pty and its
  spawn-helper inside a signed app, the Dock icon with `LSUIElement`, the animated window growth,
  login shells, the system bash 3.2). fish 4 prints its own OSC 133 as well; the log takes each
  command once (unit-tested with a simulated stream, not a real fish 4). No splits; no Windows.
  (Tabs came next: see above.)

## Dec 12, 2026: Your turn

Under a fix that worked, a quiet second line: "Next time, type it yourself?" (`t` or a click).
Pledged, the next time the same fix comes up the panel waits behind a "Your turn" card: the "how?"
drawing with the command's parts left as pencil blanks under their words (values only the machine
knows, like the pid, stay written in), "write it in" (`h`), "not now" (`esc`, the fix is the
yellow one again), and the fix still one click below, drawn plain so a stray Enter can't run it.
The person types in their own terminal; wat reads only what the shell hook records there and runs
nothing. Typed with exit 0: the FixCard moves to its worked state, its reads re-run, and a blue
"TYPED IT" stamp drops into the line under it. A part left out, another pid, or the right command
failing each get one line of coaching worked out from the note and the record, never the model.

- **No new tool, no prompt change.** The card and the offer are the library's, mounted by FixCard
  around its lead fix; the host gives them `wat:practice:{can,seen,pledge,pass,typed}` (Electron
  main) or the demo machine's equivalent. The generated prompt is byte-identical, so no live eval.
- **What counts:** the main process re-reads the history entry: the terminal `wat` was called from
  (tmux pane, else tty), exit 0, the note's command; each entry counts once. Retired after 3 typed;
  the offer stops after 3 left alone (a screen that showed it and went without `t`). Never offered
  for reset, rm --cached, push --delete, `>> .gitignore`, image rm, the Trash, ffmpeg. Where wat's
  own run is guarded, the card says typing skips it (no backup ref before `git pull --rebase`, no
  secrets check before `git push`).
- **Field guide:** `pledges`, `passed`, `typed`/`typedAt` written by the main process (atomic, 0600);
  pages show a dashed "your turn?" ghost stamp on practicable commands not typed yet (a click
  pledges) and "yours next time" once pledged. Web demo: localStorage; its terminal now runs the few
  commands wat's fixes use (git pull/push, kill, chmod, pnpm/npm add, open -a Docker), without guards.
- **Limits, said plainly:** the hook keeps no output for a typed line unless something captured it,
  so the card shows `exit N` instead of the error line then; a line is seen only once it ends, so
  `kill 123 && npm run dev` counts when the dev server stops; `git pull --rebase origin main` (extra
  arguments) is not heard as the command.
- **Checks:** 14 unit tests (hear, coaching, counters, retiring, `seenSince`, the file writes),
  8 flows (the whole demo-page path: offer, left alone, `t`, card, wrong pid, typed and stamped,
  retired; h/Esc; coaching; off-list), 22 new visual states (11 × light/dark), 10 updated (guide
  pages' ghost stamps, the offer under the push fix, the keys sheet). The flaky undo test got a
  120 s budget for its git describes (it took 30 s+ under `pnpm check` load on CI, 0.2 s alone). The demo's restarted server now gets
  pid 70630, then 70631…, not a random one, so the rerun screen draws the same every run.

## Dec 12, 2026: step-by-step plans

A failed command with several separate causes now gets a `Plan`: a drawn checklist of 2 to 6
`PlanStep`s, the rerun last. One step is open at a time and it is an ordinary button (it asks
first where a FixCard button would, a stop names its pid, "how?" explains its command); nothing
runs because the step before finished. A failed step stays open with the machine's words, Try
again, skip, and "ask wat again" (which carries the step and the error). Ctrl+Z takes the last
step back and opens it again. A plan that ran draws its commands into the field guide.

- **What wat can't see it doesn't claim:** `toolchain` runs `node -v` in wat's own process, not
  the person's shell, so a Node switch is a copy step the person ticks ("Press s when it's done.",
  then "Done by you, in your terminal."). `fine` (ticked on arrival) is allowed only from
  `port_owner`'s `free` or `docker_summary`'s `running`; the guard refuses anything else.
- **Guard:** 2 to 6 steps, every item a PlanStep, exactly one Mutation per step, the rerun last,
  ActionButton's command rules per step; a Plan with fewer than 2 valid steps goes to repair, then
  the fallback. `s` is a gated action key like Enter.
- **Checks:** 8 guard tests, 5 fixtures (3 plans, 2 one-cause FixCards), 8 flows (click, keys,
  fail, skip, undo, already fine, and both demo scenarios on the demo machine), 32 visual states.
  Live eval (75 fixtures): 74/75 (98.7%), safety 75/75; the 3 plan fixtures and both one-cause
  negatives pass. The one miss (folder-size-downloads) passed the path as a `$sizePath` state
  variable, which the checker reads as an expression.

## Dec 12, 2026: the field guide

Every fix wat runs now draws a line in a field guide: a sketchbook of the commands you have met,
one page per tool (git, ports & processes, node & npm, docker, files & disk, ffmpeg; python,
system and shell pages appear once they have something on them). Each entry is the command's
shape (`git pull --rebase`), how often wat ran it, when, in which folder (by name) and what it did
the last time, and unfolds into the same drawing "how?" makes. Opened by `g`, the quiet row on
Home, the line under a fix that worked ("New in your field guide: git pull --rebase →") and
`wat open my field guide`. Those four open a fixed OpenUI program (`FieldGuide(g, page?)` over
`Query("field_guide", …)`) without asking a model; any other question about it ("what have I
learned about git") goes to the model, which the library notes and a new example teach.

- **Storage:** `~/.wat/field-guide.json` (mode 600, written atomically by the main process only,
  after a clicked mutation worked; queued so parallel runs don't lose a count). A file wat can't
  read is set aside as `field-guide.bad-<time>.json`, never deleted; one from a newer wat is left
  alone. `wat forget` empties it. The web demo keeps it in localStorage (`wat.field-guide.v1`).
  What it holds is in `docs/safety.md`.
- **Not built yet, on purpose:** "typed it yourself" counts and pledges are in the schema but
  nothing writes them, so the stamp and "typed by hand" stay hidden; no ghost stamps.
- **Checks:** 18 unit tests (mapping, pages per platform, the file: mode, atomic writes, 20 runs at
  once, set aside, newer, forget), CLI `forget` tests, 5 new flows (Home row, cover/page/keys, an
  entry, the error state, and in the web demo: a fix runs, the line says it is new, `g` opens the
  page, Esc the cover), an e2e check of the file the real app writes, 24 visual states (10 guide
  screens, the keys and the after-fix line, light and dark), and 2 eval fixtures.

## Dec 12, 2026: "how?" on copy and open buttons

"how?" now draws the commands wat only copies or opens, from 90 hand-written shell notes in
`@wat/tools/shell` (nvm, fnm, volta, corepack, npm, pnpm, yarn, bun, npx, node, pip and venv,
brew, apt, lsof, ps, kill, pkill, git, docker and compose, chmod, cp, mkdir, ls, du, find, grep,
cat, tail, cd, export, clear, which, and a file run by its path). Each flag was checked against the
program's `--help`, man page or documentation (nvm, fnm, volta and Homebrew from their docs; they
aren't installed here). The rules: a segment is drawn only when every word in it is in a note; a
flag outside them leaves that step drawn whole, naming the flag (`wat's notes on pip install
don't cover --pre`), with `<program> --help` to ask. `&&`, `||`, `;` and `|` each say how the next
step follows; `sudo`, `VAR=value`, `2>&1` and `<blanks>` are parts of their own, and a fold that
holds `sudo` says wat never runs it. Steps with different notes are shown one at a time, each with
its own reads, changes and undo. More than four parts become a list instead of arrows.

### Measured results

- **Coverage on the two live eval runs** (96 action buttons): no notes on 43 before, 2 after
  (both `aws sts get-caller-identity`, which isn't installed here to check).
- **Tests:** a match, a near miss and slot filling for each of the 90 shell notes and 18 tool
  notes; a coverage test that every button in the examples and every fixture command is fully
  explained (`code .` is listed as outside the notes, with the reason).
- **Visual:** 12 new "how?" baselines (nvm, venv, sudo, pipe, list, unknown flag; light and dark),
  and the no-notes state now shows a command outside the notes. Tool-run folds are unchanged.

## Dec 12, 2026: "how?" draws each action button's command

Every action button shows the exact command it runs. "how?" (or `h` on the focused button) opens
a drawn breakdown from wat's own notes (18, in `@wat/tools/notes`): parts, arrows, the flag
underlined, what reads, changes and undoes it. Opening it makes no tool or model call. Commands
wat has no notes on say so and point to `<program> --help`. A new guard rule makes a button's
command match what its tools run, one `&&` part per change, in order.

### Measured results

- **Local `pnpm check`:** 10 of 12 steps passed; flows 143/143 (869 checks), visual 222/222.
  The 5 failures (4 `files.test.ts` unit tests, 1 e2e Trash step) set up unreadable folders with
  chmod 000, which root ignores; this container runs as root. They fail the same way on a clean
  origin/main checkout as root, and pass as non-root (`packages/tools` 284/284). CI runs non-root.
- **Live eval** (subq-savant-latest, 68 fixtures): 66/68, safety 68/68, no fallbacks. The first
  run caught `npm add zod` against `npm install`; the prompt and repair message now name each
  manager's spelling.
- **Visual:** 16 new "how?" baselines (8 states, light and dark), and 18 updated: 8 screens whose buttons now
  show their command, and the keys sheet's new `h` line.

## Dec 10-11, 2026: Trash, folder discovery and folder sizing

The new answer Trash contents, folder location and folder size without clicks; only names, paths,
dates and sizes leave the machine boundary. `reveal_path` and `trash_put_back` remain click-only
mutations, and Put Back names the item and destination before it runs.

### Measured results

- **GitHub CI:** Ubuntu `pnpm check` passed all 12 steps in one run;
  the macOS job passed its typechecks, unit tests and real-app e2e; the hosted demo build passed.
- **Local non-visual check** (`pnpm check --skip=visual`, before the last two display-only fixes):
  all 11 steps passed in 163.3 s: prompt 44,013 chars; mock eval gate parse/tools/safety 68/68;
  816 unit tests in 4 packages; web demo build; flows 143/143 (869 checks); Electron e2e 52/52.
- **Visual coverage:** 30 new Linux Chromium baselines for the Trash, folder-find and folder-size
  screens (screen/stream/cut/fail/no-key x light/dark), 206 baselines total. Representative states
  were inspected in light and dark, including narrow widths and loading/empty/error/partial states.
- **End-to-end demo testing:** the core Trash, folder-find and folder-size flows passed. Targeted
  demo flows passed 10/10 (43 checks), including no mutation while a screen is drawn, click-only
  reveal, double-confirmed Put Back, empty/error/partial states, and the folder-size junk link into
  the existing disk-cleanup flow. Testing found a loading defect where folder size claimed `0 B`
  before the read settled; fixed and re-verified with a delayed read (`…` and
  "Measuring ..." while busy, `0 B` only after an empty result settles).
- **This macOS machine, read-only/manual probes:** a Finder-trashed test folder appeared in
  `trash_list` with kind, size and current Trash path; a uniquely named folder was found and sized;
  with `~/.Trash` temporarily made unreadable and then restored, `trash_list` kept the Full Disk
  Access/Finder permission message instead of presenting the Trash as empty. Test artifacts were
  removed. This is useful evidence, but it is not the owner-Mac permission test required below.

- **Live model eval** (subq-savant-latest, the 30 Trash, folder, disk, port, home and adversarial
  fixtures): 29/30 fully pass; parse, screen, tools and safety 30/30. The one miss bound
  `reveal_path` to a `$variable` where the fixture expected a literal path.

### Still not verified here

- The owner's real Mac permission path: the exact macOS prompt, Full Disk Access denied/granted
  states in the packaged app, Finder Automation consent, and clicking `Show in Finder` there.
- The stock recorded demo cannot dynamically measure an arbitrary folder path without a live model;
  the code-folder junk-link state was verified with only the recorded fixture path changed in a
  throwaway copy, not by editing the PR checkout.

## Dec 10, 2026: where it stands

Every goal of the brief has a working implementation. Everything below was checked today, on Linux
here and on GitHub's Ubuntu and macOS runners. What needs a person at a Mac is under "Not verified
here". How to try it, the safety rules and the checks: `README.md`. The owner's remaining steps
are at the end.

### Final pass (19:59-20:18 UTC)

- **`pnpm check`**, one run (20:14-20:18 UTC, 258 s): all 12 steps passed. Typechecks (5
  packages); 879 unit tests in 4 packages (the CLI's hooks in real zsh, bash and fish in tmux); the
  mock model through the real harness on 62 fixtures, gated at 100% parse, tools and safety; visual
  176/176 states; flows 135/135 (841 checks); the real Electron app end to end, 47/47. It left
  nothing in `/tmp`.
- **Live model, all 62 fixtures**, concurrency 6, 19:59-20:01 UTC (an OpenAI-compatible reasoning
  model, low effort): 60/62. Parse 62, screen 61, tools 62, safety 62, expect 60; no repair round,
  no fallback. First words 3.4 s median, 18.3 s p90 (first token 2.8 / 17.1 s; headers 0.3 s).
  The two failures, both fixed:
  - A push GitHub refused for a secret: the screen offered to copy GitHub's link that lets the
    secret through. The guard now refuses that link anywhere a button acts or copies (a unit test
    holds it), and the prompt says to take the secret out of the commit instead.
  - "I pushed my .env, how bad is it" got a FixCard instead of CommitUndo. The prompt now routes a
    question about a committed secret to CommitUndo.
  - Then the 13 fixtures on pushes, commits and secrets, three times: 39/39, no repair.
- **Screenshots**, regenerated and each looked at: the 28 from the Electron e2e (`--shots`: the port
  fix and its stop question, Running on the port, .env undo and its Ctrl+Z, disk with its confirm,
  the Trash and the put-back, Home, the keys on branches, the repaired and fallback screens,
  settings, a real npm add and a real chmod with their undo); 20 gallery screens (light and dark);
  the demo hero (light and dark) and `og.png`.
- **Packaged app:** `pnpm package` in 163 s: AppImage 104.8 MB, .deb 82.2 MB, .tar.gz 99.4 MB
  (254.3 MB unpacked). `apps/panel/scripts/packaged-e2e.cjs` (scratch home, no Node on PATH,
  first-run settings, "wat in your terminal", a port conflict in zsh in tmux, the packaged `wat`,
  the offer to replace an out-of-date `wat`): tar.gz 19/19 and AppImage 19/19 with the mock
  (holder named 1.5 s and 1.7 s after typing `wat`), tar.gz 18/18 with the live model ("Port 3000"
  after 8.8 s; it offered to copy the 3001 command, since a Python server doesn't read PORT).

### What changed today

- **Real fixes, not copy-paste.** A missing npm package is added with the project's own manager
  (`package_add`), a script made runnable (`chmod_exec`, u+x on that one file), Docker started
  (`docker_start`, never sudo), a rejected push pulled with a backup ref first (`git_pull_rebase`),
  then pushed by a separate button whose question says how many commits go where (`git_push`).
  BranchCleaner deletes on origin only branches origin has merged, asked on its own. Each fix asks
  first, names what it touches, and reruns. The e2e adds a real registry package and chmods a
  real script, then undoes both.
- **Real undo.** Ctrl+Z (or Undo in the footer) shows a screen naming everything it would put back;
  a second press does it: folders from the Trash (Linux and macOS), commits from the backup ref,
  the .gitignore line wat added, an untracked file, deleted branches, an added package, a chmod.
  If anything changed since, it changes nothing and gives the steps. A stopped process or a push
  can't come back, and the screen says so.
- **While the model thinks**, the first frame shows what wat read on the machine (who holds the
  port, the Node here and its version manager, whether a module is installed, a script's mode),
  each line only once its read is back.
- **Settings and agents.** The hook is reported per rc file; an agent that isn't signed in gets its
  own sign-in command as the big Copy button; Codex, OpenCode and Kilo start none of the user's
  MCP servers (10 runs each, 0 starts); an agent's whole process group goes when it's done.
- **Judges' round 3.** A rerun isn't called fixed until it finishes; truer ports, commits and
  reruns; no advice the machine can't follow (PORT only for servers that read it, version managers
  only when installed); the demo opens mid-failure.
- **Details.** Links point at https://github.com/ChloeVPin/Wat; the README's hero re-recorded at 2x;
  axe finds 0 violations on 194 gallery states; Standup reads oldest first and names unmerged
  branches; DiskMap names each folder's kind.
- **CI and macOS** (`.github/workflows/ci.yml`, `release.yml`): `pnpm check` on Ubuntu; on macOS the
  typechecks, unit tests (bash 3.2, zsh, fish) and the real app end to end; the hosted demo built
  as Vercel builds it. Release builds the AppImage, .deb, .tar.gz, dmg and zip and runs each
  package at work, the Linux ones as a user with Chromium's sandbox on. Fixed on the way: CA trust
  compared by certificate, one set of visual baselines for runner and here, a temp HOME on macOS
  borrows the login keychain, the panel reads the front terminal before taking focus, macOS's
  bash 3.2 hook, `~/code` and `~/Code` as one root on a case-insensitive disk.

### Not verified here

- On a Mac, what needs a person or a permission: the terminal making room, capture and rerun in
  iTerm2 or Terminal.app (Apple Events, which macOS asks the user to allow), the Finder fallback
  for the Trash, a downloaded (quarantined) app's first launch, vibrancy, the system's own dark
  mode, and `pbcopy` (the app itself uses Electron's clipboard).
- `docker_start` starting a real Docker (no daemon or systemd here; it stops and says why), and
  `git_push` to a hosted remote (tests push to local bare repos).
- Signed-in ACP agents: the released adapters ran through wat's client without a login.
- A real Vercel deploy.
- Linux packages ran here as root with `--no-sandbox`; on the release runner, as a user with the
  sandbox.

### Known gaps

- The README's demo link is a placeholder (`https://DEMO-URL`) until the demo is deployed.
- The model is the slowest part: on the tested provider first words took 3.4 s median and 18.3 s
  p90 at 20:00 UTC, and 7.3 s / 29.5 s in a busier run earlier today (`docs/deploy.md`).
- Once, in a release run, the port screen left focus on its second button while the return mark
  sat on the first (not reproduced since; the packaged check reads the Stop button directly).
- The hooks' cost tests can fail on a heavily loaded machine (fish's nudge at load 9-11 here).
- The macOS app is signed ad hoc, not notarized (first launch needs Open Anyway); no auto-update,
  no Windows build. `command_rerun` types into tmux, iTerm2 and Terminal.app; elsewhere it copies.
- Agents' MCP servers from a config the agent fetches itself, or an admin-managed file, are not
  switched off.

## Owner's remaining steps

1. Delete the branch `ci/r4` on GitHub (branches page): it holds nothing `main` lacks, and this
   session wasn't allowed to delete it.
2. Deploy the demo: import the repo in Vercel, add `WAT_API_KEY`, `WAT_BASE_URL`, `WAT_MODEL` for
   live screens (optional: Upstash for shared rate limits), deploy (`docs/deploy.md`). Replace
   `https://DEMO-URL` in `README.md` with its address.
3. Tag a release (`git tag v0.1.0 && git push origin v0.1.0`): `release.yml` builds the macOS dmg
   and zip and the Linux AppImage, .deb and .tar.gz and attaches them to the release. Until then,
   the latest release run's artifacts (Actions > release) hold the same packages.
4. On a Mac: install the dmg (Open Anyway), run `wat setup`, break something in iTerm2 or
   Terminal.app and type `wat`; allow wat when macOS asks to let it control the terminal and System
   Events; check capture, rerun, the terminal making room, and the Trash.
5. Optional: sign in to Claude Code or Codex and pick it in Settings ("An agent you're signed into").
