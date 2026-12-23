# wat's terminal

Opening the app (the Dock, the app menu, a `.desktop` launcher) opens a
terminal window running your own shell (`$SHELL`, with your rc files, in the folder you were last
in). Use it like any other; when something fails, type `wat` and the panel opens in the same
window, beside the terminal, already knowing the command, its exit code and its output. It needs no
setup: nothing is added to your rc files for it, and the shell is told where it is by a script wat
passes at start (zsh, bash and fish; any other shell runs, without the log). `Esc` or the cross puts
the panel away. The window comes back where you left it.

In any other terminal, `wat` works through a shell hook and a floating panel: see
[the CLI's README](../packages/cli/README.md). A rerun is typed for you there in tmux, iTerm2 and
Terminal.app, and copied to the clipboard anywhere else.

## Keys

| | Mac | Linux |
| --- | --- | --- |
| Open the fix, or ask about the selected lines | `Cmd+.` | `Ctrl+.` |
| Everything wat can do | `Cmd+P` | `Ctrl+Shift+P` |
| Copy, paste | `Cmd+C`, `Cmd+V` | `Ctrl+Shift+C`, `Ctrl+Shift+V` |
| Find | `Cmd+F` | `Ctrl+Shift+F` |
| New tab, close the pane or tab in front | `Cmd+T`, `Cmd+W` | `Ctrl+Shift+T`, `Ctrl+Shift+W` |
| Go to a tab, or the next one | `Cmd+1`..`9`, `Ctrl+Tab` | `Ctrl+1`..`9`, `Ctrl+Tab` |
| Reopen the tab closed last | `Cmd+Shift+T` | in the palette |
| Split right, split down | `Cmd+D`, `Cmd+Shift+D` | `Ctrl+Shift+O`, `Ctrl+Shift+E` |
| Move between panes | `Cmd+Option+arrow` | `Ctrl+Alt+arrow` |
| Start or end of the line, delete back to its start | `Cmd+Left`, `Cmd+Right`, `Cmd+Backspace` | your shell's own |
| Back or forward a word | `Option+Left`, `Option+Right` | your shell's own |

On Linux, plain `Ctrl+P`, `Ctrl+T` and `Ctrl+W` stay your shell's. The panel's own keys are in
[safety](safety.md#keys).

## When a command fails

- **It catches failures.** A command that fails gets a small duck beside its prompt, and its fix is
  drawn behind the terminal while you read the error. Click the duck or press `Ctrl+.` (`Cmd+.` on a
  Mac) and the panel opens on that screen, usually already finished. Not for `Ctrl+C`, `grep`
  finding nothing, `test`, `diff`, a bare `false`, or leaving an editor or ssh. Only the latest
  failure's screen is kept, and a new command cancels one still being drawn. What is sent to your
  model is exactly what typing `wat` would send, once per caught failure; Settings has a switch for
  the duck and one for drawing ahead (off: nothing is asked until you open the duck).
- **Ask about what you selected.** Select lines and press the same key, or right-click them and pick
  Ask wat about this. The panel opens on those lines alone, also while the command is still running.
  With nothing selected, the right-click asks about the whole line.
- **Its output is clickable.** `file:line[:col]` paths that exist (from the folder the command ran
  in) open in your editor at that line: `$VISUAL` / `$EDITOR` when it names a GUI editor wat knows
  (VS Code, Cursor, Zed, Sublime, JetBrains, and a few more), started directly and never through a
  shell; otherwise the file opens with your system's default app. wat reads the variable from the
  app's own environment, not from the shell in the tab. A port opens the panel on who
  holds it, a pid in an obvious place (`pid 4312`, `PID: 4312`) on what that process is, both read
  from your machine with no model asked; stopping either still asks first. The error line of a
  failed command opens its fix. `http` and `https` links open in the browser with `Ctrl`/`Cmd`+click.
  Version numbers, times of day, hashes and IPv6 addresses are left alone.

## When you look away

- **It tells you when a long command is done.** A command that ran 10 seconds or more and ends
  while wat's window isn't focused, or in a tab that isn't in front, sends one notification:
  `✓ npm test finished in 1m 12s` or `✗ npm test failed (exit 1)`. Clicking it brings that tab
  forward, and opens the fix if the command failed. Never for full-screen programs (vim, less, htop,
  ssh and the like). The switch and the seconds are in Settings. If macOS doesn't allow
  notifications for wat, its Dock icon bounces once instead.
- **An agent waiting on you taps its tab.** When Claude Code asks to go on, or has a question, in a
  tab you aren't looking at, a small duck stands on that tab and its tooltip says what it asked. One
  notification goes out too, with the switch above. A yellow dot marks a tab whose agent is done and a
  red one an agent that stopped with an error; both go when you look at the tab. Claude Code 2.1.295
  and later says all this through OSC 7501, the program status protocol from
  [Rex](https://www.superlogical.com/rex/docs/build/program-status), with nothing to set up. Codex
  taps through OSC 9 or the bell, and any program can ask for a notification with OSC 9 or OSC 777.
  The only thing wat writes into the tab is the protocol's answer when a program asks what it
  understands.
- **While you were away.** Back from a break (five minutes with no key or mouse, a locked screen or
  sleep), one card says what happened in the terminal: an agent waiting on you, a command that failed,
  what an agent changed, what finished. It shows only when something needs you or two jobs finished,
  and never takes the keys. Settings has a switch.

## Tabs, panes and the rest

- **Everything wat can do, in one list.** `Cmd+P` on a Mac, `Ctrl+Shift+P` elsewhere, opens it over
  the terminal: one line per command, in a few groups under small
  headings, then the questions you asked lately. Type a few words in any order to find a line (one list
  then, best first), `↑`/`↓` to move, `Enter` to run it, `Esc` to close. A line asks the panel what
  typing its `wat ...` in that tab would ask, and nothing is typed into your shell. `wat if` and
  `wat how big is` fill in the field, and you type the command or folder after them.
- **Tabs.** Drag to reorder.
  Each tab is its own shell with its own log, and `wat` typed in a tab is about that tab. The strip
  shows each tab's folder and a dot when its last command failed or one is running; closing a tab
  with something running asks first. Closing the whole window doesn't ask. A window holds 12 shells
  at most, in tabs and panes together.
- **Tabs come back.** Open wat again and each tab is there, in its folder and split as it was, with
  what it last showed above a dim "restored" line. wat keeps those screens in `~/.wat/screens` for 7
  days at most, with keys hidden; nothing in them runs again. "Bring back what was on screen" in
  Settings turns that off, "Fresh start" opens one new tab instead, and `wat forget` deletes them.
- **Split a tab.** The new pane is its own
  shell in the folder you were in. The line between two panes drags, and closing the last pane closes
  the tab.
- **Closed a tab by mistake?** `Cmd+Shift+T` on a Mac, or "Reopen closed tab" in the palette
  elsewhere, opens it again: a new shell in the same folder, with its last lines shown dimmed above
  the prompt. A program that was running there is not started again, and the tab says so. wat keeps
  the last 10 closed tabs in the window's memory and writes none of them to disk.
- **Drop a file on the terminal to type its path.** Each file you drop from Finder or your file
  manager is typed at the cursor as its path, quoted for the shell, with a space after it. Paste a
  screenshot (`Cmd+V` on a Mac, `Ctrl+Shift+V` elsewhere) and wat saves it in `~/.wat/pastes` and
  types that path, ready for an agent that reads pictures, like Claude Code. Nothing runs until you
  press Enter.
- **It says when a new version is out.** Once a day wat asks api.github.com for the newest version
  number. The request carries `User-Agent: wat/<version>` and nothing about you or your machine.
  When there is a newer one, a quiet line at the right of the window's top band says so, with
  `What's new`. A click opens that release's page in your browser, where the
  downloads are, and × hides that version for good. Downloading and installing it stay yours.
  The switch, "Tell me when a new version is out", is in Settings, which also says when wat last asked.

## What's running

Start a dev server, a watcher or `docker compose up` in one of wat's tabs and a strip appears along
the bottom of the terminal with a chip for it: the folder's name, the port it listens on, whether it
is starting, up (and for how long) or crashed (with the exit code).

- **Open** opens `http://localhost:<port>` in your browser.
- **Stop** opens wat's panel on that program; stopping it asks first and names the pid.
- **Restart**, on a chip that ended, types the same command back into its tab after your click,
  where you can see it, and only when that tab is at a prompt.
- A crash gets a duck: click it for the fix screen of that command.
- Click a server's name for its peek: the last lines it printed, read from its tab's log. It only
  reads. **Ask wat about these lines** asks about them as a selection of them would.
  **Restart pnpm dev** (the button names the command) sends Ctrl+C to its tab, waits for the prompt,
  then types the same command there. If the tab isn't back at a prompt within 5 seconds, nothing more
  is typed and the peek says so. Esc or a click anywhere else closes it.
- A server that restarts 3 times or more within a minute says so on its chip ("restarted 4 times in
  a minute"), in red. Once or twice says nothing. wat counts a restart when its port goes and comes
  back or another process takes it over, and when its watcher prints a crash line (nodemon's "app
  crashed", for one). A restart a watcher makes because you saved a file isn't counted, unless the
  server keeps setting one off itself. The rule is [`restarts.ts`](../packages/tools/src/restarts.ts), tested on its own.
- What counts as a service is one tested rule, [`services.ts`](../packages/tools/src/services.ts): the
  tab's command once something under it listens on a TCP port, or a command line known to run until
  stopped (`npm run dev`, `vite`, `tsc --watch`, `docker compose up`...). wat looks about once a
  second, and only while a tab is running something. Jobs sent to the background with `&` aren't
  followed.
