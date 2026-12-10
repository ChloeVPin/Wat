# Host the web demo

The demo is one static page and one route, `POST /api/ask`, which streams a screen from a model
through the same guard and harness as the desktop app. With no model configured the route answers
`{"recorded": true}` (200, so the browser logs no error), and the page replays recorded screens and
says so in its footer ("Recorded response").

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

- `vite build` makes the page in `apps/web-demo/dist`;
- `scripts/build-route.mjs` bundles the route with everything it imports (guard, harness, redactor,
  model client, prompt) into one file with no dependencies, `apps/web-demo/server/dist/ask.js`;
- `scripts/vercel-output.mjs` writes `.vercel/output` ([Build Output API](https://vercel.com/docs/build-output-api/v3)):
  the page as static files, `/api/ask` as an edge function made from that same file, long caching
  for hashed assets, and any other path without a file extension answered with the page.

A reasoning model can think for a while before its first word; the stream sends a keep-alive comment
every 15 seconds so nothing in between cuts it.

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

`pnpm demo` runs Vite on http://127.0.0.1:5199 and serves `/api/ask` from source
(`apps/web-demo/server/ask.ts`). It reads `WAT_*` from your shell or from `apps/web-demo/.env.local`.
