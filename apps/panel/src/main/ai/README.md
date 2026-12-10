# Models and agents: the settings contract

wat answers with either an **API model** (OpenAI-compatible chat, OpenAI Responses or Anthropic
Messages, see `packages/library/src/model.ts`) or an **ACP agent** the user is already signed into
(`acp.ts`). Both feed the same text stream into the panel.

Either way the stream goes through the screen harness (`harness.ts`, with the checks in
`packages/library/src/guard.ts`): unsafe statements are held back as they stream, the finished
program is checked, a failing one gets one repair round, and a fallback screen comes last. API
models are asked for low reasoning effort for screens (`WAT_REASONING_EFFORT` overrides it:
minimal, low, medium, high, or `default` to send nothing).

## Renderer API (`window.wat`, from `src/preload/index.ts`)

All calls return promises. Keys go in; nothing ever returns a key, only whether one is set.

| call | returns |
| --- | --- |
| `getProviderState()` | `ProviderState` (below) |
| `listPresets()` | `PresetInfo[]`: `{ id, label, baseUrl, api, needsKey, editableUrl, keyUrl, keyEnv, keySet, keySource }` |
| `listModels(target?)` | `{ ok: true, models: {id, label?}[], current?, login? }` or `{ ok: false, message, login? }`. `target` is `{ preset, baseUrl?, api? }`, `{ agent }`, or nothing for the current provider. For an agent this starts it briefly (no prompt). |
| `setProvider(p \| null)` | `{ ok: true, state }` or `{ ok: false, message }` |
| `setKey({ preset, baseUrl? }, key \| null)` | `{ ok: true, keySet, keyStorage }` or `{ ok: false, message }`. `null` forgets the key. |
| `testProvider()` | `{ ok, ms, message }`: one tiny real request; `ms` is time to the first word |
| `detectAgents()` | `{ id, name, installed, path, login, signIn, install }[]`, a PATH lookup only |

`p` is what goes in `~/.wat/config.json` under `provider`:

```jsonc
{ "kind": "api", "preset": "anthropic", "model": "…" }
{ "kind": "api", "preset": "custom", "baseUrl": "https://host/v1", "api": "chat" | "responses" | "anthropic", "model": "…" }
{ "kind": "api", "preset": "ollama", "baseUrl": "http://127.0.0.1:11434/v1", "model": "llama3.3" }   // baseUrl optional
{ "kind": "acp", "agent": "claude", "model": "…" }                                                   // model optional
```

Presets: `openai anthropic gemini openrouter groq together mistral deepseek xai ollama lmstudio thesys subq custom`.
Fixed presets ignore `baseUrl`. `custom`, `ollama` and `lmstudio` take one (http only for this machine
or the local network). Agents: `claude codex gemini opencode goose qwen copilot cursor kimi kiro amp vibe auggie grok kilo`.

```ts
type ProviderState = {
  provider: ProviderConfig | null;   // what config.json says
  active: { kind: "api"; preset; label; baseUrl; api; model } | { kind: "acp"; agent; name; model } | null;
  source: "config" | "env" | "none"; // "env": WAT_PROVIDER / WAT_BASE_URL are set and win over the file
  ready: boolean; problem: string | null;   // problem is ready to show as is
  keySet: boolean; keySource: "stored" | "env" | "config-file" | null;
  keyStorage: "keychain" | "file" | "unavailable";
};
```

Errors (`problem`, `message`, stream errors) are written to be shown as they are, with any key removed.
API timing: no response within 30 s is an error; once a provider has answered, a reasoning model may
think silently for up to 120 s before its first word. 429/5xx are retried only before the first word.

`keyStorage: "file"` means Linux without a keyring: the key is only obfuscated, and the 0600
file mode is what protects it. Say so next to the key field.

## Where things live

- `~/.wat/config.json`: `provider` (no keys). Older top-level `apiKey`/`baseUrl`/`model` still work when no `provider` is set.
- `~/.wat/secrets.json` (0600): keys encrypted with Electron `safeStorage`, filed per preset, and per server origin for URL-editable presets, so a key never follows a changed URL.
- Environment: `WAT_PROVIDER`, `WAT_BASE_URL`, `WAT_API_KEY`, `WAT_MODEL`, `WAT_API`, and each preset's own key variable (`ANTHROPIC_API_KEY`, …). `WAT_API_KEY` goes only to `WAT_BASE_URL`'s server: a preset (or Custom URL) on that same server uses it, and its card says `From $WAT_API_KEY`; any other provider chosen in settings never gets it.

## ACP safety

No `fs` or `terminal` client capabilities (those requests get "method not found"); every
`session/request_permission` is refused; the session's cwd is an empty private dir with no MCP
servers; the agent's own tools are switched off where it allows that, and any tool call it reports
ends the turn; startup, first token, silence and total time are bounded, and on timeout or cancel wat
sends `session/cancel` and kills the process group. The group is watched, not the agent: whatever it
started (a CLI, an app server) gets SIGTERM, and SIGKILL after 1.5 s if any of it is still there, even
after the agent itself has quit; the same after a model-list probe. wat never calls `authenticate`; if the agent is
not signed in, the error names the agent's own sign-in command. The agent still runs with the user's
own login and settings, so its provider sees the same redacted context an API model would.

**Environment.** An agent gets an allowlist, not wat's environment (`agentEnv` in `agents.ts`):
`HOME`, user and locale, `XDG_*` dirs, proxy and CA variables, version-manager dirs, Windows system
variables, plus its own login variables (Claude Code: `ANTHROPIC_*`, `CLAUDE_CONFIG_DIR` and, by
name, its documented login settings `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK` / `_VERTEX` /
`_FOUNDRY`, `CLAUDE_CODE_SKIP_*_AUTH`, `CLAUDE_CODE_API_KEY_HELPER_TTL_MS`, `CLAUDE_CODE_CLIENT_CERT` /
`_KEY` / `_KEY_PASSPHRASE`, never the rest of its prefix; AWS or Google credentials only when Bedrock
or Vertex is switched on; Codex: `CODEX_*`, `OPENAI_*`; Gemini:
`GEMINI_*`, `GOOGLE_*` auth; Copilot: `COPILOT_*`, `GH_TOKEN`/`GITHUB_TOKEN`; and so on). Never
`WAT_*`, never another vendor's key, never `NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE`, database URLs or
npm tokens, and never a variable that turns approvals off (`*ALLOW_ALL*`, `*YOLO*`,
`*SKIP_PERMISSION*`, `*DANGEROUS*`, `*BYPASS*`, `*AUTO_APPROV*`). When wat was started from inside a
Claude Code session, that session's own variables (`CLAUDE_CODE_SESSION_*`, `_ENTRYPOINT`, `_REMOTE*`,
`_MESSAGING_*`, …) stay behind too (the agent is a new session, not its child), as do Claude Code's
other switches, such as `CLAUDE_CODE_SHELL_PREFIX`.

**Private dir.** On Linux the session dir sits in `$XDG_RUNTIME_DIR` when that is ours and 0700, else
in the temp dir. Agents read project files (`AGENTS.md`, `CLAUDE.md`, `opencode.json`) from their cwd
*and its parents*, and `/tmp` is shared with every other user of the machine.

**Tools off, per agent** (checked against a local model server that logs the tools each agent offers):

| agent | how | tools offered to the model |
| --- | --- | --- |
| Claude Code (`claude-agent-acp`) | `_meta.claudeCode.options`: `tools: []`, `strictMcpConfig`, `persistSession: false` | none; the user's MCP servers are not started; no transcript is saved |
| Codex (`codex-acp`) | `CODEX_CONFIG`: shell, `view_image`, web search, sub-agents, apps, plugins off, `tools.experimental_request_user_input.enabled = false`; read-only sandbox; each MCP server named in `$CODEX_HOME/config.toml` set `enabled = false` | none (see below) |
| Gemini CLI (`gemini --acp`) | nothing more (the session folder is untrusted, so the user's MCP servers stay off) | built-ins; shell and edits ask, and wat refuses; reads are bound to the empty cwd |
| OpenCode (`opencode acp`) | `OPENCODE_CONFIG_CONTENT`: `permission: {"*": "deny"}`, `tools: {"*": false}`, and each MCP server named in the user's config files `enabled: false`; project config off; `OPENCODE_PURE` (no plugins of the user's) | none; the user's MCP servers are not started |
| Kilo (`kilo acp`) | the same, as `KILO_*` | none; the user's MCP servers are not started |
| Copilot (`copilot --acp --stdio`) | `--available-tools=` `--disable-builtin-mcps` `--no-custom-instructions` `--no-auto-update` | none |
| Qwen Code (`qwen --acp`) | `--safe-mode` `--no-chat-recording` | built-ins; the user's MCP servers are not started; shell asks, and wat refuses |

Where tools remain, wat's own rules still hold: a tool call ends the turn and every permission
request is refused.

**Codex and the user's MCP servers.** Codex has no "all MCP servers off" switch: an empty
`mcp_servers` table in `CODEX_CONFIG` is merged away, and switching off a name the user's file
doesn't define makes Codex refuse to start ("invalid transport"). So wat reads only the server *names*
from `$CODEX_HOME/config.toml` (or `~/.codex/config.toml`: `[mcp_servers.NAME]` headers, keys of a
bare `[mcp_servers]` table, dotted keys, inline tables; `codexMcpServers` in `agents.ts`) and sets
each one `enabled = false` for wat's session. With that alone, a configured server's process still
started in 3 of 6 runs: on the first prompt codex-acp writes the session a title, through a second,
ephemeral thread that gets none of the session's settings (the app server's log shows the
`thread/start {cwd, ephemeral: true}`), so the user's plain `config.toml` applied there, MCP servers
and all, and wat's prompt went to that thread a second time. A session with a title of its own gets
none, so wat sets one (`session/set_title`, "wat") right after `session/new` and, if that fails, asks
nothing. Checked against codex-acp 2.13.0 (Codex 0.172.0) with a local model server and two stdio MCP
servers in a scratch `config.toml` that log when they start: 10 runs through wat's client, 0 starts
(and 5 model-list probes, 0 starts); the model was offered no tools. A server defined anywhere but
that file (an admin-managed config, say) is not switched off.

**OpenCode, Kilo and the user's MCP servers.** Their tools being off kept MCP tools from the model, but
the servers' processes still started (3 of 3 runs). OpenCode reads `mcp: {NAME: {enabled: false}}` from
`OPENCODE_CONFIG_CONTENT`, which comes after the user's own files, and an unknown name is harmless to
it; so wat names, from the files the user keeps (the global config dir, `$OPENCODE_CONFIG`,
`~/.opencode`, `$OPENCODE_CONFIG_DIR`, the admin-managed dir; JSON with comments; `opencodeMcpServers`
in `agents.ts`), each server off. Checked with OpenCode 1.19.6 and Kilo 7.8.40 and two logging MCP
servers in a scratch config (one with `enabled: true`): 10 runs each, 0 starts. Not covered: servers
from a config OpenCode fetches itself (an organisation's, or a `.well-known` one), and an admin-managed
file that sets `enabled: true` again (it is read after wat's). Kilo's own config files were checked
only as `~/.config/kilo/kilo.json`.

Checked by hand against these releases, not signed in (each in an isolated npm prefix with a scratch
HOME): `@agentclientprotocol/claude-agent-acp` 0.116.0, `@agentclientprotocol/codex-acp` 2.13.0,
`@google/gemini-cli` 0.73.0, `opencode-ai` 1.19.6, `@qwen-code/qwen-code` 0.29.8,
`@github/copilot` 1.0.124, `@augmentcode/auggie` 1.2.3, `@kilocode/cli` 7.8.40. Each was detected
and answered `initialize`. Codex, Gemini, Qwen, Copilot, Auggie and Kilo, not signed in, give a
message naming their own sign-in command (Auggie and Kilo only when a prompt fails; wat reads the
error's details for that). OpenCode opens a session and answers with no login: its free default model
drew a real screen through wat (before the tool settings above; a later try hit the free usage limit,
which OpenCode logs but never reports over ACP, so wat could only wait out its first-word limit).
Claude Code's signed-out state was not seen: the machine it was checked on had a login of its own,
so it was run only against the local model server.

Tests: `pnpm --filter @wat/panel test` (fake agent: `test/fake-acp-agent.mjs`). The real-app e2e
drives the fake agent too; with `WAT_E2E_ACP_AGENT=<id>` (and optionally `WAT_E2E_ACP_HOME`) it also
starts a real agent you are signed into, through the app, and checks it draws a screen.
