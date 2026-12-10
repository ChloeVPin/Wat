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
- Environment: `WAT_PROVIDER`, `WAT_BASE_URL`, `WAT_API_KEY`, `WAT_MODEL`, `WAT_API`, and each preset's own key variable (`ANTHROPIC_API_KEY`, …). `WAT_API_KEY` is never sent to a provider chosen in settings.

## ACP safety

No `fs` or `terminal` client capabilities (those requests get "method not found"); every
`session/request_permission` is refused; the session's cwd is an empty private temp dir with no MCP
servers; the agent's own tools are switched off where it allows that, and any tool call it reports
ends the turn; startup, first token, silence and total time are bounded, and on timeout or cancel wat
sends `session/cancel` and kills the process group. wat never calls `authenticate`; if the agent is
not signed in, the error says how to sign in. The agent still runs with the user's own login and
settings, so its provider sees the same redacted context an API model would.

Tests: `pnpm --filter @wat/panel test` (fake agent: `test/fake-acp-agent.mjs`).
