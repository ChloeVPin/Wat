# wat and your coding agents

## Guard coding agents

A coding agent in your terminal wants to run `git push --force`, `git reset --hard`, `rm -rf`, a
script piped into a shell. wat shows what that command would do on this machine before it runs:
the commits on the remote it would drop (from your clone's own refs; wat never fetches), the
uncommitted files it would discard, what is in each folder and whether git ignores it. Then three
buttons: **wat's version** where there is one (the commits a force push would drop kept on a
branch, then `--force-with-lease`; a stash first; the Trash instead of `rm -rf`; download the
script and print it), **Deny**, **Allow once**.

Settings, "Guard coding agents" has a row for each agent below. It names the file and shows the
exact JSON, then adds one hook on a click; Remove takes out exactly that and nothing else. From a
terminal: `wat guard install <agent>` and `wat guard uninstall <agent>`, with `--project` for the
file in the folder you're in.

| Agent | `<agent>` | Your file | A project's file |
| --- | --- | --- | --- |
| Claude Code | `claude` | `~/.claude/settings.json` | `.claude/settings.json` |
| Codex | `codex` | `~/.codex/hooks.json` | `.codex/hooks.json` |
| GitHub Copilot CLI | `copilot` | `~/.copilot/hooks/wat-guard.json` | `.github/hooks/wat-guard.json` |
| Gemini CLI | `gemini` | `~/.gemini/settings.json` | `.gemini/settings.json` |
| Cursor | `cursor` | `~/.cursor/hooks.json` | `.cursor/hooks.json` |

- **Codex** runs a new or changed hook only once you trust it: open `/hooks` in Codex and trust wat's.
- **Copilot** reads every file in its hooks folder, so wat's hook is a file of its own. Removing the
  hook removes that file.
- **Gemini CLI** allows comments in its settings. wat doesn't rewrite a file with comments in it; it
  shows the JSON to add by hand instead.
- **Anything else**: `wat guard -- <command>` exits 0 to go ahead, 2 for no (the reason on stderr),
  3 when wat couldn't ask.
- A command that isn't risky is answered at once, with no screen. What counts is one tested function,
  [`risk.ts`](../packages/tools/src/risk.ts).
- wat never allows by itself. Not running, no answer in 60 seconds (Settings), the panel closed, any
  error: the agent's own permission settings decide, as if wat weren't there.

## Your agents

`wat show me my agents` (or "what are my agents doing") draws every coding agent running on this
machine, a card each: who it is, how long it has run and its memory; its folder and branch, and
"worktree of api" when it works in a linked worktree; the files it changed since its base branch, how
many of them aren't in a commit yet and when it last wrote one; the ports its programs listen on.

- A red line joins two agents changing the same file, and the line under the title names it. Two
  agents in one folder are joined too: their changes mix.
- When [the guard](#guard-coding-agents) asked you about one of an agent's commands today, its card
  says so: how many, how each ended (you denied it, gave it wat's version, allowed it once, or
  didn't answer and the agent's own settings decided) and the last command. The app writes one line
  per question to `~/.wat/guard-log.jsonl` (mode 600): the agent, its folder, the command as the panel
  showed it (secrets redacted) and how it ended. Lines go after two days; `wat forget` deletes the
  file. The guard knows which agent asked and from which folder, not which process, so two Claude
  Code sessions in one repo share their day.
- It finds Claude Code, Codex, Copilot CLI, Gemini CLI and its successor Antigravity CLI, Cursor's
  agent and Grok Build: the agent itself, not its helpers (`claude mcp`, `codex mcp-server`, an
  agent's shell tool). What counts is one tested function, `agentOf` in
  [`agents.ts`](../packages/tools/src/agents.ts).
- No model is asked and nothing leaves the machine. The screen reads the process list, each agent's
  folder and what git says about it, and the ports; it reads the agents again every 5 seconds while
  it is open, so one that ends leaves by itself.

**Keys your agents saved.** "Yes, don't ask again" on a `curl -H "Authorization: Bearer …"` and some
agents save the command as typed, key and all, in a settings file that git may commit. wat reads
these files for keys:

| Agent | In each repo and worktree | In your home folder |
| --- | --- | --- |
| Claude Code | `.claude/settings.local.json` and `.claude/settings.json` (in subfolders too, unless git ignores them), `.mcp.json` | `~/.claude/settings.json`, `~/.claude/settings.local.json`, `~/.claude.json` |
| Codex | `.codex/config.toml`, `.codex/rules/*.rules` | `~/.codex/config.toml`, `~/.codex/rules/default.rules` |
| Copilot CLI | `.github/copilot/settings.json`, `.github/copilot/settings.local.json`, `.github/mcp.json` | `~/.copilot/` `config.json`, `settings.json`, `mcp-config.json`, `permissions-config.json` |
| Gemini CLI, Antigravity CLI | `.gemini/settings.json` | `~/.gemini/settings.json`, `~/.gemini/policies/auto-saved.toml`, `~/.gemini/antigravity-cli/settings.json` |
| Cursor's agent | `.cursor/cli.json`, `.cursor/mcp.json`, `.cursor/permissions.json` | `~/.cursor/cli-config.json`, `~/.cursor/mcp.json`, `~/.cursor/permissions.json` |
| Grok Build | `.grok/config.toml` | `~/.grok/config.toml`, `~/.grok/sessions/*/permission.toml` |

Each agent's own folder setting is followed (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`,
`GEMINI_CLI_HOME`, `CURSOR_CONFIG_DIR`, `GROK_HOME`). A key in a repo gets a line on that agent's
card and a card of its own: which kind of key, which file, and how far it got (git ignores
the file; `git add .` would commit it; it is in a commit; that commit was pushed). The key is never
shown, only its kind: `[GitHub token]`. Keys in your home folder are counted, not listed: they never
were in a repo.

Every button asks first, naming what it touches:

- **Save its work** copies the agent's uncommitted files to a new branch,
  `wat/saved/codex-20261218-101500`, on top of its HEAD: exactly the files `git status` lists
  (changed, staged and new), so never an ignored file or one git status hides on purpose
  (`--skip-worktree`, `--assume-unchanged`). git writes the copy from an index of wat's own, so the
  agent's files, staging and branch stay exactly as they were, and it keeps working. Undo says how
  to delete the branch.
- **Stop** stops that one agent (SIGTERM), naming it, its folder and its pid. What it changed stays in
  the folder. Stopping can't be undone; Undo says how to start it again.
- **Take it out of the file** removes the one saved approval with the key in it (an entry in Claude
  Code's `permissions.allow`, Gemini CLI's `tools.allowed`, a Copilot or Cursor approval): only that
  entry and its comma are cut out of the text, and every other byte of the file stays as it was,
  with its mode. A copy of the file goes to `~/.wat/backups` (mode 600) first, and Undo puts it back,
  as long as nothing has changed the file since. If the agent writes the file while wat is at it, wat
  changes nothing. Only approvals come out, because taking one out only makes the agent ask again: a
  key in a deny or ask rule (`permissions.deny`, `permissions.ask`, `tools.exclude`) stays, since
  taking that rule out would let the agent do more. wat edits JSON settings only: an approval in a
  TOML or rules file (Codex, Gemini CLI, Grok Build) is left for you. A key in an agent's `env` or an
  MCP server's settings is part of what the agent needs, so it isn't taken out either: replace it,
  and stop git from tracking the file.
- **Add it to .gitignore** and **Stop tracking the file** are the buttons the committed `.env` fix has.
- **Replace it at GitHub** (or Anthropic, OpenAI, AWS, Google Cloud, Stripe, Slack) opens that site's
  page for keys. A key that has left the machine works until you replace it there.

## Hand it to your agent

Some failures are bigger than a button. On a failure's screen, or lines you selected, the button
under wat's fix hands the problem to the coding agent running in one of wat's tabs: **Hand to Claude
Code** (or Codex, Gemini CLI, and so on). A click types it into the agent's input and brings that tab
to the front, and nothing is sent: it waits there for your Enter. What is typed is a few lines, as you
would write them: the command, its folder and exit code, the lines of output that matter (15 at
most, from the first error), wat's reading of it, the file and line it points at, and "Can you fix
it?". Keys are hidden before it is typed, the same way as everything wat sends a model. With several
agents running, the one in the same folder gets it. With none, the button is **Copy for your agent**
and copies the same words. The rule is [`handoff.ts`](../packages/tools/src/handoff.ts), tested on its own.
