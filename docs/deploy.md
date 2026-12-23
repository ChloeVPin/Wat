# Host the web demo

The demo is one static page and one route, `POST /api/ask`, which streams a screen from a model
through the same guard and harness as the desktop app. With no model configured the route answers
`{"recorded": true}` (200, so the browser logs no error), and the page replays recorded screens and
says so in its footer ("Recorded response"). On Vercel the site is the landing page at `/` and the
demo at `/demo`; `pnpm demo` keeps the demo at `/` locally. Either way the machine in it is simulated:
nothing touches the visitor's computer.

## Vercel

1. **New Project**, import the repository. Leave the root directory at the repository root and the
   build settings as they are: [`vercel.json`](../vercel.json) sets the install and build commands.
2. For live screens, add three environment variables (Settings, Environment Variables):

   | Variable | Example |
   | --- | --- |
   | `WAT_API_KEY` | your provider's key |
   | `WAT_BASE_URL` | `https://api.openai.com/v1` (any OpenAI-compatible, Responses or Anthropic endpoint) |
   | `WAT_MODEL` | the model id |

   Optional: `WAT_PROVIDER` (a preset: `anthropic`, `openrouter`, `gemini`, ...), `WAT_API`
   (`chat`, `responses` or `anthropic`), `WAT_REASONING_EFFORT` (`minimal` to `high`).

   With a preset you can keep the provider's own key name instead of `WAT_API_KEY`:
   `WAT_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`, or `WAT_PROVIDER=openrouter` and
   `OPENROUTER_API_KEY`. The route reads only the key named by the preset you set: an
   `OPENAI_API_KEY` left in the project is not used unless `WAT_PROVIDER=openai`. `WAT_API_KEY`, when
   set, wins.
3. Deploy. Changing a variable later needs a redeploy.

The link preview image uses the production address Vercel gives the build. With a custom domain, set
`SITE_URL=https://your.domain` too.

**Rate limits.** The route reads at most 16 KB of body, keeps one fixed context shape, and allows 8
asks a minute per visitor and 1,500 a day in all. Those counts live in each edge instance's memory unless
you add a Redis REST store that every instance shares: Upstash from the Vercel Marketplace sets
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (Vercel KV's `KV_REST_API_URL` and
`KV_REST_API_TOKEN` work too). The store keeps visitors' addresses only as hashes.

**What the build does.** It installs only the demo and the workspace packages it uses (no Electron
download), then `pnpm --filter @wat/web-demo build:vercel`:

- `vite build` makes the two pages (the demo and the landing page) in `apps/web-demo/dist`;
- `scripts/build-route.mjs` bundles the route with everything it imports (guard, harness, redactor,
  model client, prompt) into one file with no dependencies, `apps/web-demo/server/dist/ask.js`;
- `scripts/vercel-output.mjs` writes `.vercel/output` ([Build Output API](https://vercel.com/docs/build-output-api/v3)):
  the landing page at `/` and the demo at `/demo` as static files, `/api/ask` as an edge function
  made from that same file, long caching for hashed assets, and any other path without a file
  extension answered with the landing page.

A reasoning model can think for a while before its first word; the stream sends a keep-alive comment
every 15 seconds so nothing in between cuts it.

## Which model for the hosted demo

Use `subq-savant-latest` (`WAT_BASE_URL=https://api.subq.ai/v1`) with the default reasoning effort
(`low`; leave `WAT_REASONING_EFFORT` unset) and the full prompt. `subq-savant-1.4` measured the same
and is the one to pin if you want the demo not to move under you. Measured on 10 December 2026 with
the live eval (`evals/run.ts`, 62 screens), runs started together so they saw the same load:

| Run (started together, 3 asks at a time each) | Passed | First words, median / p90 | Thinking, median / p90 | Reasoning tokens, median / p90 |
| --- | --- | --- | --- | --- |
| `subq-savant-latest`, full prompt (37,182 chars) | 61/62 | 2.6 s / 16.0 s | 1.6 s / 13.2 s | 151 / 1,567 |
| `subq-savant-1.4`, full prompt | 62/62 | 2.5 s / 25.1 s | 1.6 s / 17.7 s | 112 / 1,436 |
| `subq-savant-latest`, prompt without its examples (26,710 chars) | 57/62 | 8.3 s / 21.2 s | 5.9 s / 20.4 s | 570 / 1,435 |

Where the time to the first word goes: the response headers come back in 0.3 s (median; p90 0.5 s),
and the prompt is cached by the provider, so its length costs little to read. Nearly all of the wait
is the model reasoning before it writes (the "thinking" column) and, at busy times, queueing: the
same model and prompt measured 7.3 s / 29.5 s to the first word in a run 15 minutes earlier (62/62
passed, 4 asks at a time), and there even the response headers took 8.0 s at p90. Writing runs at
about 50 tokens a second once it starts.

What was tried and not kept:

- **A smaller prompt.** Without its worked examples the model reasons four times as long and gets 5
  more screens wrong (table above). The examples are what make it quick.
- **Lower effort.** `minimal` was no faster than `low` and got two screens wrong (an earlier run; see
  `apps/panel/src/main/ai/harness.ts`).
- **A second, hedged request** when the first is slow to start (6 s): 62/62 passed, but first words
  were 7.3 s / 33.3 s against 7.3 s / 29.5 s without it, in runs started together. It doubles the
  cost of slow asks for nothing, so it is not in the client.
- **The `subq-snap-*` models.** The endpoint lists them, but they answer "does not support
  completions requests" on `/v1/chat/completions`.

Whatever the model, the panel does not wait on it to show something true: the first frame and what
wat reads on the machine meanwhile (who holds the port, the Node version) are drawn before the model's
first word.

## Any Node host

```sh
pnpm install --frozen-lockfile
pnpm demo:build
WAT_API_KEY=... WAT_BASE_URL=... WAT_MODEL=... PORT=8080 HOST=0.0.0.0 pnpm demo:serve
```

[`scripts/serve.mjs`](../apps/web-demo/scripts/serve.mjs) has no dependencies: after the build a container needs
Node 22 and three things, that script, `apps/web-demo/dist` and `apps/web-demo/server/dist`, and
nothing else. It compresses text (brotli or gzip), caches hashed assets for good,
streams `/api/ask` unbuffered (`x-accel-buffering: no` for nginx), and stops the model when the tab
closes.

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `4173` | |
| `HOST` | `127.0.0.1` | `0.0.0.0` to take outside traffic |
| `TRUST_PROXY` | off | `1` behind one reverse proxy, so rate limits count the address it saw |
| `SITE_URL` | | read by `pnpm demo:build`, not by the server: the link preview image's absolute address |

## Locally, while changing it

Node 22 and pnpm 10 (`corepack enable`):

```sh
git clone --depth 1 https://github.com/ChloeVPin/Wat && cd Wat
pnpm install
pnpm demo            # http://127.0.0.1:5199
```

Type `wat` in the fake terminal, or pick a bad moment under it. `pnpm demo` runs Vite and serves `/api/ask` from source
(`apps/web-demo/server/ask.ts`). It reads `WAT_*` from your shell or from `apps/web-demo/.env.local`.
