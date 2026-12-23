# Safety

The rules wat keeps, and where each is enforced. To report a problem with one: [SECURITY.md](../SECURITY.md).

- **Only a click runs a mutation.** A program that runs a mutation anywhere but a button's action is
  rejected before it reaches the screen. Destructive actions take two steps, and the confirm names
  exactly what is touched, stopping a process included ("Stop old-landing?", node · pid 4127).
- **Nothing is lost quietly.** wat never empties the Trash and never deletes anything permanently. Folders go to the Trash, dropping a commit leaves a backup ref, branches
  are deleted only once merged (`git branch -d`), a stop is SIGTERM first. Tools only touch your code
  roots (`~/code`, `~/dev`, `~/src`, ... or `roots` in `~/.wat/config.json`) and known caches.
- **Undo asks too.** `Ctrl+Z` (or Undo in the footer) names what it would put back, and a second press
  puts it back: from the Trash, from the backup ref, the line wat added. If anything changed since, it
  changes nothing and says how to do it by hand.
- **A change that leaves the machine asks on its own.** A push, or deleting merged branches on
  origin, is a separate button whose question says how many commits go to which remote and branch, or
  which branches go from origin. It never rides along with a local fix. A push that GitHub refused
  because a commit holds a secret is never answered with GitHub's link that lets the secret through.
- **No shell from the model.** Every tool is typed and validated (zod) at one choke point. A rerun
  button types back exactly the command that failed, which it must show, and can't add environment
  variables that load code.
- **The model sees little, and you can see all of it.** The command, its exit code, the last lines of
  output (or only the lines you selected) and a few facts, with secrets redacted first. File contents
  are never sent. "What wat sent" in the footer shows exactly what the model saw.
- **Besides the model, one request a day, with nothing of yours in it.** While Settings' "Tell me
  when a new version is out" is on (it is at first), wat asks
  `https://api.github.com/repos/ChloeVPin/Wat/releases/latest` at most once a day: one GET with no
  key, cookie or id, and no machine name. The one header that says anything is
  `User-Agent: wat/<version>`. GitHub sees the address the request comes from, as it would for any
  web page. From the answer wat keeps a version number and one line of its notes, shown as plain
  text, and the page the note opens is built from that version number alone. Redirects aren't
  followed, it gives up after 8 seconds, and any failure is silent. `~/.wat/update.json` (mode 600)
  keeps when it last asked and the version you hid. A copy run from a checkout asks only where
  `WAT_UPDATE_URL` points (the e2e's fake release on 127.0.0.1), and `WAT_UPDATE_CHECK=0` turns it
  off anywhere. Nothing is downloaded or installed: the note stops at the link.
- **File questions stay read-only and scoped.** Trash contents, folder discovery and folder sizing return
  names, sizes and dates only, never contents. They stay inside your home folder (plus Trash folders on
  mounted volumes), refuse private key, mail, browser-profile and cloud-credential locations, skip files
  whose names look secret, and stop inside a time/count budget. Putting an item back is still a mutation:
  only a click runs it, the confirm names the item and destination, and wat refuses if the destination
  is occupied or outside the places it may touch.
- **Keys stay out of reach.** API keys live in the main process, encrypted with Electron `safeStorage`
  (the OS keychain; on Linux without a keyring, only file permissions protect them). The panel can set
  a key but never read one.
- **No silent reruns.** wat never re-runs a failed command to get its output: it reads the terminal's
  scrollback (tmux, Zellij, WezTerm, kitty, iTerm2, Terminal.app), a pipe (`cmd 2>&1 | wat`) or
  `wat run -- cmd`.
- **The field guide keeps shapes, not your work.** `~/.wat/field-guide.json` (mode 600) records
  which of wat's commands a button ran: the note's id (`git.pull-rebase`), how often, the first and
  last date, the folder's name only (`api`, never its path), and the tool's one-line result with
  secrets redacted and your home shown as `~`. No command output beyond
  that line, nothing you typed. Only the main process writes it, after a mutation you clicked worked;
  the model can only read it through the `field_guide` read tool and never writes it. A file it can't
  read is renamed aside (`field-guide.bad-*.json`), never deleted. `wat forget` empties it. The web
  demo keeps its own in the browser (`wat.field-guide.v1` in localStorage).
- **Your turn reads, it never runs.** Under a fix that worked, "Next time, type it yourself?" (`t`)
  stores a pledge. The next time that fix comes up, the panel waits while you type its command in
  your own terminal and reads only what the shell hook already records there: the command line
  (redacted), its exit code, when, the tty / tmux pane, and the first error line of its output only
  if something captured it (`wat run`, wat's own capture). It looks only at the terminal `wat` was
  called from, only at lines after the card appeared, and wat itself runs nothing. A line counts as
  typed only if the main process finds it again in the history, from that terminal, exit 0, and it
  is the note's command. Typed by hand, wat's guards don't apply (no backup ref before
  `git pull --rebase`, no secrets check before `git push`); the card says so. Never offered where a
  typo can lose work or wat couldn't undo it (`git reset`, `git rm --cached`, `git push --delete`,
  `>> .gitignore`, `docker image rm`, the Trash) nor for ffmpeg. The field guide keeps `pledges`,
  `passed` (offers left alone, at most 3) and per command `typed` / `typedAt`; `wat forget` clears them
  with the rest.
- **wat's own terminal: the panel can't reach the shell.** The terminal is a window of its own
  page, the only one with a way to the pty (keys in, output out, the clipboard). The panel that
  opens beside it is a separate page in a separate view, with the same bridge as the floating panel
  and nothing else: no pty, no shell. A rerun is typed into the terminal by the main process, only
  from a button you clicked, only the logged command the screen shows (the same guard as anywhere),
  and only while the shell sits at a prompt: if something is running there, the button says so and
  types nothing. A half-typed line is cleared first, never run.
- **A share card is checked twice and uploaded nowhere.** What a card says is built from the fix's
  screen by one function that redacts every string, writes home folders as `~` and cuts long
  lines, before the panel's page draws it. The main process then accepts only a PNG whose header
  says 1200×630, names the file itself (from the time), and writes it to Downloads or where the
  save dialog says. You see the picture before the click that saves and copies it.
- **`wat run this` reads manifest files, on this machine.** The plan comes from a fixed list of files
  in the folder (version files, `package.json`, compose files, `Makefile`, `justfile`, Python's
  manifests); lockfiles are only checked for being there, and env files are cut down to their
  variable names before the planner sees them. No model is asked, so none of it is sent anywhere.
  Every command in a plan is a fixed shape with one checked word in it; the panel's page names a
  plan and a step, and the main process types that step's own command into the terminal, after the
  click, at a prompt.
- **`wat if <command>` only reads.** The command goes into a fixed program as a quoted string, never
  as code, and the screen's only button copies wat's version of the line. Nothing on it runs
  the command, and nothing is fetched: a force push is read against what the clone last saw of the
  remote, and the screen says so. A line the shell cut at `|`, `&&` or `;` is read whole from the
  shell hook's copy of it; wat writes nothing into the pipe and exits 1 before an `&&`.
- **How wat knows only reads.** Turning it on lays a sheet over the screen that catches the
  pointer: a click there pins a receipt and presses nothing, and Enter, Space and the number keys
  press nothing on the screen either. Read again runs a read the screen already has (a Query, by its
  statement), never a Mutation. What came back is redacted like everything else, then cut to one
  line. Where it says the model wrote some words, those exact words are in the program as written;
  otherwise it says only that the program reads nothing for that part.
- **A screen reads again by itself only for quick reads.** A Query may repeat every 2 seconds or
  more, and only for `port_owner`, `ports_list`, `process_top`, `process_info`, `git_status` or
  `agents_list`; the guard sends any other back for repair. When the port a fix is about comes free without a click,
  the card says it is free and that wat didn't stop it, and offers only the rest of the fix.
- **Your agents: read on this machine, and each change asks.** `wat show me my agents` is a fixed
  program drawn with no model. `agents_list` reads the process list, each agent's folder (its cwd),
  `git` in that folder and the ports its programs listen on; `agent_keys` reads only the agents'
  settings files listed in [agents](coding-agents.md#your-agents), in your repos (nested ones only if git doesn't ignore them)
  and your home folder, and returns each key as its kind (`[GitHub token]`) and an id, never the
  value. Its buttons are bound to the card they are on: the guard refuses a program whose Stop, Save
  or key button takes its pid, folder, file or site from anywhere but that card's own fields. Stop is
  SIGTERM to that pid after a confirm naming the agent, its folder and the pid. Save its work writes
  a new branch through a temporary index of wat's own (`GIT_INDEX_FILE`), never touching the agent's
  index, files or branch, and never moves an existing branch; it stages exactly the paths `git
  status` lists, so a file hidden with skip-worktree or assume-unchanged never goes into the copy.
  Taking a key out cuts one entry of a JSON settings file out of its text, found again by its id,
  and checks that what is left parses to the same settings less that entry; every other byte stays.
  Only an entry of an allow list comes out (never a deny or ask rule, which would let the agent do
  more, and never an `env` value the agent needs). It writes a copy of the file to `~/.wat/backups`
  (mode 600) first, writes atomically with the file's own mode, changes nothing if the file changed
  while it worked, and undo puts the copy back only while the file is byte for byte what wat wrote.
  A key's setting is shown as one line with the key as its kind; a value whose name says it is
  secret is shown as `[secret]` whole. Replace it at opens one of a fixed list of key pages, by site name; no URL comes from
  the screen.
- **What runs here: read on this machine, and it never says safe.** `wat what runs here` is a fixed
  program drawn with no model. `folder_autoruns` reads a fixed list of files in the folder (or the
  top of its git work tree, when that is inside your home folder): agents', editors' and dev
  containers' settings, `package.json` (and each workspace package's, 200 at most, never in
  `node_modules`), git hooks, `.envrc` and agent instruction files. It reads the scripts their
  commands run, up to 8 MB each, as text. It never runs one, and a link that leads out of the
  folder is passed over. git is only read (`GIT_OPTIONAL_LOCKS=0`, never fetching), with
  fsmonitor off and `--no-textconv`, so a folder that came with its own `.git/config` can't make
  the read run a program it names. The page says what runs, when, what asks first and who committed
  it; its words never call a folder or a command safe, and the checks fail on "safe" in its fixture.
  Turn this off (`autorun_off`) asks first, naming the file, and finds the entry again by its id
  before changing anything. A JSON entry comes out by itself, every other byte kept, through the
  same copy-first rewrite as a saved key (`file-text`); a Cursor rule, a git hook or an `.envrc`
  moves whole into `~/.wat/backups` (mode 600, `file-aside`). Only files inside the folder are
  changed. Undo puts the file back only while it is still what wat left (or nothing is there again).
  Instruction lines, hidden text and TOML are never rewritten: the card says which line to take out.
- **What an agent changed: read here, and one button that asks.** `wat what changed` is a fixed program
  drawn with no model. When an agent starts in wat's terminal, wat keeps the text of the files that
  already differed from the last commit, in memory only. Put this file back asks first, changes that
  one file, keeps a copy of what it had, and refuses if the file changed since the read.
- **git reads run nothing of a repo's own.** A folder that comes with its own `.git` can name programs
  in its config that git starts when it looks at the files. Every git call wat makes turns
  `core.fsmonitor` off and blanks the filters that config names, except git-lfs's own. Filters in your
  global git config are left alone.
- **After a clone, the duck only reads.** When `git clone` or `gh repo clone` ends with exit 0 in
  wat's terminal, the main process works out the new folder from the command line and the tab's
  folder (`clone.ts`). A line it can't read for certain (a `$`, a glob, a pipe, `--bare`,
  `--no-checkout`) is left alone. It runs the same read, in the main process, and sends the tab
  only a count, one sentence and whether to squeak. The page opens only on a click or the fix key.
  The switch "Look inside what you clone" in Settings turns it off.
- **The services strip names chips, not commands.** The strip along the bottom of wat's terminal is
  drawn by the terminal's page, which can send the main process a chip's id and one of five buttons.
  Restart types the command that tab's own log holds, after the click, only at a prompt and only for
  a service that ended. A server's peek asks for that chip's last lines by its id, and the main
  process reads them from the tab's log, redacted as the log keeps them. Its Ask wat sends those
  lines as a selection would, through the same redaction. Its Restart, for a server still running,
  sends Ctrl+C to that tab, waits for the shell's prompt mark, then types the command the log holds;
  if no prompt comes within 5 seconds it types nothing. Each runs only on its own click. Stop opens the panel's own screen for that port or pid, whose button asks
  first and names the pid; the strip itself stops nothing (a detached container is the exception:
  the chip asks, naming the container, then `docker stop <name>` is typed in its tab). The command
  shown in a chip's tooltip is redacted first. wat's Stop refuses wat's own processes and the tabs'
  shells, not what you run in a tab.
- **The terminal's log stays in memory.** For each command wat's terminal keeps the line, the folder,
  the times, the exit code and the last lines of output (400 lines / 32 KB at most, colours stripped,
  secrets redacted as it is stored; what a full-screen program drew is dropped). At most 200
  commands, per window, gone when the window closes. The log is never written to disk; the window's
  place and the last folder are (`~/.wat/terminal.json`), and so is what each tab last showed (next).
  The model sees one entry, cut down the same way as any failure, when you type `wat`.
- **What a tab last showed is kept for a week.** So that tabs come back as they were, each pane's last
  lines go to `~/.wat/screens` (the folder 700, each file 600) with keys hidden first: 1,000 lines and
  200 KB a pane at most, 5 MB in all, deleted after 7 days or with the tab. A full-screen program's
  screen is never kept. Turning off "Bring back what was on screen", turning on "Fresh start", or
  `wat forget` deletes them. Each tab's folder and title are kept too, in the app's own data
  folder (`terminal-tabs.json`, mode 600).
- **While you were away stays in memory.** What happened in the terminal during a break (a tab, a
  command line with keys hidden) is never written down and is forgotten after 12 hours. A row's button
  only brings a tab forward or opens a screen that reads.
- **A closed tab is kept in memory only.** The window keeps the last 10 tabs you closed (each one's
  folder, title and last 200 lines, as they were on screen) so one can be opened again. Nothing of
  them is written to disk, and they go when the window closes. Reopening starts a new shell in that
  folder and shows the old lines; it runs nothing, not even what was running when the tab closed.
- **A pasted picture is kept for a week.** With no text on the clipboard, `Cmd+V` / `Ctrl+Shift+V`
  saves the clipboard's picture as a new PNG in `~/.wat/pastes` (mode 600, the folder 700) and types
  its path; no file there is ever written over. Pictures older than a week are deleted the next time
  one is saved, and only files named the way wat names them. A dropped file is not read or copied:
  its path is typed, and nothing runs until you press Enter.
- **A hand-off to an agent is typed, never sent.** Hand to Claude Code (or another agent) types a
  failure's few lines into the input of the agent running in that tab, after the click, as one
  bracketed paste when the agent asked for those, else as one line with spaces for the newlines.
  There is no Enter, carriage return, escape or other control character in it, so the agent gets
  nothing until you press Enter there. The panel asks with the text, and the main process redacts it
  again and checks that one of wat's own two panels sent it before typing. With no agent running, the
  same words are copied instead.
- **Another terminal's settings are only read, and only on your click.** Settings and the first
  run's welcome look for Ghostty, iTerm2, kitty, Alacritty and WezTerm configs by their file names,
  without opening them. "Use my … settings" reads that one config and the files it includes (12 at
  most), writes nothing to them, and runs nothing they name: WezTerm's Lua is read as text, kitty's
  `geninclude` is never followed. On a Mac, iTerm2's preferences are turned into text by the
  system's own `/usr/bin/plutil` to be read. What comes over is saved in wat's own config, and "Put
  back how it was" undoes it.
- **The shell's marks can't be forged by a program's output.** The shell reports prompts and exit
  codes with escape sequences (OSC 133, OSC 7) that carry a random number made for that window. The
  integration script takes it out of the environment before the first prompt (your own rc files run
  before that and could read it; no command you run afterwards can), so text a program prints, or
  a file you `cat`, is never taken for a command or an exit code.
- **Nothing is added to your rc files for it.** zsh gets a `ZDOTDIR` that sources your own files
  and then wat's; bash an `--rcfile` that does the same; fish an `--init-command`. `wat` typed there
  reaches the app over the same local bridge (127.0.0.1, bearer token) with the window's id; a `wat`
  claiming a window whose tty isn't its own is answered as an ordinary one.
- **Keys typed for the terminal never press a button** (below).

## Where each rule lives

| Rule | Code |
| --- | --- |
| Mutations only in a button's action, a rerun types back only the failed command, no pipe-to-shell anywhere | `packages/library/src/guard.ts` (the app, the hosted demo and the evals share it) |
| Unsafe statements held back while they stream, one repair round, a safe fallback | `apps/panel/src/main/ai/harness.ts` |
| Typed tools, which ones change things and which destroy | `packages/tools/src/specs.ts` (zod) |
| Code roots and caches only, Trash not delete, backup refs, SIGTERM first | `packages/tools/src/node/` (`allowlist.ts`, `disk.ts`, `git.ts`, `ports.ts`) |
| File reads: home/Trash scope, private locations refused, names/sizes/dates only, bounded scans | `packages/tools/src/node/readscope.ts`, `packages/tools/src/node/files.ts` |
| Secrets redacted before anything reaches a model | `packages/tools/src/redact.ts` |
| What the model is sent (no file contents) | `packages/library/src/context.ts` |
| Keys never reach the panel | `apps/panel/src/main/ai/secrets.ts` |
| ACP agents: no files, no terminal, every permission refused | `apps/panel/src/main/ai/acp.ts` |
| The field guide: what is kept, written only after a clicked fix worked, set aside not deleted | `packages/tools/src/guide.ts`, `packages/tools/src/node/guide.ts` |
| Your turn: what the hook's record means, which commands are offered, counted only on a re-checked exit 0 | `packages/tools/src/practice.ts`, `packages/tools/src/node/history.ts` (`seenSince`), `apps/panel/src/main/index.ts` (`wat:practice:*`) |
| wat's terminal: marks and their nonce, the log (bounded, redacted, in memory), what the shell is started with | `apps/panel/src/main/terminal/` (`marks.ts`, `log.ts`, `shells.ts`, `session.ts`), `apps/panel/src/shell/` |
| The panel beside the terminal is its own page without the pty; a rerun is typed only at a prompt | `apps/panel/src/main/terminal/window.ts`, `apps/panel/src/preload/term.ts`, `packages/tools/src/node/misc.ts` (`commandRerun`) |
| Keys meant for the terminal never press a button | `packages/library/src/host/keys.ts` |
| The agent guard: which commands are risky, wat's version of each | `packages/tools/src/risk.ts` |
| The agent guard: facts are read-only (no fetch, no file contents), "allow" only from a click, everything else is "ask" | `packages/tools/src/node/risk-facts.ts`, `packages/tools/src/risk-view.ts`, `apps/panel/src/main/guard.ts`, `packages/cli/src/guard.ts` |
| The guard's hook in each agent's own config file: shown first, merged beside what is there, removed exactly; files wat can't read back are never rewritten | `packages/tools/src/agent-hooks.ts`, `packages/tools/src/node/agent-settings.ts` (Claude Code's: `claude-hook.ts`, `node/claude-settings.ts`) |
| What each agent's hook prints: "allow" only for Allow once, and where wat has no answer, whatever leaves the agent's own permission flow in charge | `packages/tools/src/agent-hooks.ts` (each agent's `output`), `packages/cli/src/guard.ts` |
| Your agents: what counts as an agent, which settings files are read, keys found and shown by kind only | `packages/tools/src/agents.ts` (`agentOf`, `PROJECT_FILES`, `HOME_FILES`, `keysInFile`) |
| Your agents: the reads, Save its work through wat's own index, a key taken out of one JSON entry with a copy kept, the key pages | `packages/tools/src/node/agents.ts` (`agentsList`, `agentKeys`, `workSave`, `agentKeyRemove`, `keyPageOpen`), `packages/tools/src/node/undo.ts` (`file-text`) |
| The agents screen's buttons bound to their own card | `packages/library/src/guard.ts` (`OWN_ACTIONS.AgentsMap`) |
| What the guard asked today: one redacted line per question, two days at most, matched to a card by agent and repo | `apps/panel/src/main/guard.ts` (`record`), `packages/tools/src/node/guardlog.ts`, `packages/tools/src/agents.ts` (`guardToday`) |
| What runs here: the files read, the script read as text, what is never said | `packages/tools/src/autoruns.ts` (`RUN_FILES`, `runsInFile`, `scriptSigns`, `hiddenText`) |
| What runs here: the read inside the folder, git with fsmonitor and textconv off, Turn this off with a copy first, its undo | `packages/tools/src/node/autoruns.ts` (`folderAutoruns`, `autorunOff`, `putAsideBack`), `packages/tools/src/node/undo.ts` (`file-text`, `file-aside`) |
| What changed: what stands out, the read, one file put back with a copy first | `packages/tools/src/changes.ts`, `packages/tools/src/node/changed.ts` |
| git reads: fsmonitor off, a repo's own filters blanked | `packages/tools/src/node/git-quiet.ts` |
| What a tab last showed: keys hidden, cut to size, 7 days | `apps/panel/src/main/terminal/screens.ts` |
| While you were away: the events, in memory only | `packages/tools/src/away.ts`, `apps/panel/src/main/terminal/away-watch.ts` |
| The check after a clone: which command lines count, the switch, only a count and a sentence sent to the tab | `apps/panel/src/main/terminal/clone.ts`, `apps/panel/src/main/index.ts` (`checkClone`), `apps/panel/src/main/terminal/prefs.ts` (`checkClones`) |
| The update check: where it asks (GitHub, or nowhere from a checkout), once a day, the page built from the version, a hidden version stays hidden | `apps/panel/src/main/update.ts` |
| The update check's one request: its headers, no redirects, its timeout; the file and the switch | `apps/panel/src/main/update-fetch.ts`, `apps/panel/src/main/update-run.ts`, `apps/panel/src/main/terminal/prefs.ts` (`updateCheck`) |
| The hosted demo: body cap, one context shape, rate limits | `apps/web-demo/server/` |

## The agent guard

`wat guard hook <agent>` is what a coding agent's hook runs before a shell command, for `claude`
(Claude Code), `codex`, `copilot` (GitHub Copilot CLI), `gemini` (Gemini CLI) and `cursor`. It reads
that agent's JSON on stdin and answers in that agent's own format. It always exits 0 and writes
nothing to stderr: Copilot takes a non-zero exit as a denial, and Gemini CLI reads stderr when stdout
is empty.

- A command `risk.ts` doesn't call risky, another tool, input it can't read: no output, exit 0, the
  app is not contacted. The agent carries on as without wat.
- A risky one: the CLI asks the running app over the local bridge (it never starts the app). The
  app reads what the command would do, shows it on a panel that does not take the keys, and waits.
- **Allow once** answers allow for that one command. **Deny** answers deny with what the command
  would have done. **wat's version** answers deny with the exact command to run instead; the
  agent runs it, and it comes back through the guard like any other.
- wat never runs the command itself.
- wat not running, no click within the timeout (60 s by default, 5 to 300 in Settings), the panel
  closed, a second question while one waits, a malformed reply, any error: wat has no answer, and
  says what leaves the agent's own permission flow in charge (below). There is no path that answers
  allow without the click.
- Allow is never the yellow button and never Enter, and a click in the first 400 ms of a question
  answers nothing. Only the panel's page can answer; the terminal's page has no such call.
- What the screen shows has secrets redacted. The command the agent is told to run instead is built
  from its own command, as it typed it.
- When a question is over, the app's main process writes one line to `~/.wat/guard-log.jsonl` (mode
  600, written atomically) for the agents screen's "today the guard asked you about...": the agent,
  its folder, the command as the panel showed it (redacted again before it is written, at most 200
  characters) and how it ended. Nothing else. Lines older than two days and all but the last 400 go
  on the next write; `wat forget` deletes the file. Only a question from an agent wat can name is
  written, and a line that can't be written changes nothing about the answer.
- The facts are names, counts and sizes: commit subjects, file and folder names, volume names. No
  file's contents are read, nothing is fetched, and none of it goes to a model.

What each agent is told. "Nothing" is no output and exit 0, which Codex, Copilot and Gemini CLI
treat as no decision: their own approval settings decide, exactly as without wat.

| Agent | Allow once | Deny, or wat's version | No answer |
| --- | --- | --- | --- |
| Claude Code | `permissionDecision: "allow"` | `permissionDecision: "deny"` and the reason | `permissionDecision: "ask"`: Claude Code's own prompt |
| Codex | nothing | `permissionDecision: "deny"` and the reason | nothing |
| Copilot | `permissionDecision: "allow"` and the reason | `permissionDecision: "deny"` and the reason | nothing |
| Gemini CLI | `decision: "allow"` | `decision: "deny"` and the reason | nothing |
| Cursor | `permission: "allow"` | `permission: "deny"`, a `user_message` and the reason as `agent_message` | `permission: "ask"`: Cursor's own prompt |

- **Codex** doesn't support `allow` (without changed input) or `ask` yet: it marks such a hook as
  failed and goes on. Its allow wouldn't skip Codex's own approval anyway, so Allow once prints
  nothing and Codex's own rules decide. Codex runs a new or changed hook only once it is trusted in
  `/hooks`.
- **Copilot**'s own `ask` turns into a denial in autopilot mode and in the cloud, so wat doesn't use
  it. Copilot denies on a crash or a non-zero exit, so the hook exits 0 whatever happens.
- **Gemini CLI**'s `ask` isn't in its reference, so wat doesn't use it.
- **Copilot** and **Gemini CLI** don't say whether their `allow` skips their own confirmation, and
  Codex's doesn't. So after Allow once the panel says only that wat let it through and that the
  agent's own approval settings still apply. "Runs it now" is said for Claude Code and Cursor.
- **Cursor** takes `ask` for `beforeShellExecution` (its `preToolUse` ignores it; wat doesn't use
  that). Its docs don't say what no output means, so a question wat couldn't answer gets an explicit
  `ask`. Malformed output would block the command, so the hook prints one line of JSON, or nothing
  for a command that isn't risky.

Each agent's part, with the documentation it follows, is in `packages/tools/src/agent-hooks.ts`.

What Settings (or `wat guard install <agent>`) adds, with this app's own `wat` in it. Each agent's
own folder setting is followed (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `GEMINI_CLI_HOME`).
Codex also reads hooks from `config.toml`; wat only writes `hooks.json`.

Claude Code, `~/.claude/settings.json` or the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "/path/to/wat guard hook claude", "timeout": 330 }] }
    ]
  }
}
```

Codex, `~/.codex/hooks.json` or the project's `.codex/hooks.json` (timeout in seconds):

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "/path/to/wat guard hook codex", "timeout": 330 }] }
    ]
  }
}
```

Copilot, a file of wat's own, `~/.copilot/hooks/wat-guard.json` or the project's
`.github/hooks/wat-guard.json` (removing the hook removes the file, if nothing else was added to it):

```json
{
  "version": 1,
  "hooks": {
    "preToolUse": [
      { "type": "command", "bash": "/path/to/wat guard hook copilot", "matcher": "bash", "timeoutSec": 330 }
    ]
  }
}
```

Gemini CLI, `~/.gemini/settings.json` or the project's `.gemini/settings.json` (timeout in
milliseconds; a file with comments is left alone, with this JSON shown to add by hand):

```json
{
  "hooks": {
    "BeforeTool": [
      {
        "matcher": "run_shell_command",
        "hooks": [{ "name": "wat-guard", "type": "command", "command": "/path/to/wat guard hook gemini", "timeout": 330000, "description": "Ask wat before a risky shell command" }]
      }
    ]
  }
}
```

Cursor, `~/.cursor/hooks.json` or the project's `.cursor/hooks.json` (timeout in seconds):

```json
{
  "version": 1,
  "hooks": {
    "beforeShellExecution": [{ "command": "/path/to/wat guard hook cursor", "timeout": 330 }]
  }
}
```

## The `wat` command in the app

The packaged app carries its own `wat` command, so a terminal needs no Node. That command runs on the
app's own runtime (`ELECTRON_RUN_AS_NODE`), so the app keeps Electron's `RunAsNode` fuse on, as VS Code
does for `code`. It means any program already running as you can start the wat binary as plain Node.
Such a program can already read your files; it gains only the app's identity (on macOS, its Keychain
item, which holds the key that encrypts saved API keys). `NODE_OPTIONS` and `--inspect` stay off for
the app itself. Settings shows the link and the shell lines it would add, with a backup, and writes
nothing until you click.

## Keys

`1`–`9` press a button, `↑ ↓` or `j k` move, `Space` ticks, `Enter` is the yellow button, `Esc`
cancels then closes, `/` asks a new question in place, `?` shows every key, `Ctrl/Cmd+[` goes back a
screen, `Ctrl/Cmd+Z` undoes the last action, `Alt+Space` shows wat from anywhere (and gives it the keys).

Keys wait until you've stopped typing, and anything but a copy takes two presses. `wat` from a
terminal shows the panel without taking the keys from it; a click or `Alt+Space` hands them over.
Even then, `Enter`, `Space`, `1`–`9` and `/` do nothing for a moment after the panel or a screen
appears (600 ms, 400 ms), never as part of a run of keys that started before that, and not for a
second after a letter typed where it types nothing. Moving, `?` and `Esc` always work.

