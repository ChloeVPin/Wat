import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

/** Serve /api/ask in dev with the same handler the edge function uses. */
function devApi(env: Record<string, string>): Plugin {
  return {
    name: "wat-dev-api",
    configureServer(server) {
      server.middlewares.use("/api/ask", async (req, res) => {
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const { handleAsk } = await server.ssrLoadModule("/server/ask.ts");
          const request = new Request("http://localhost/api/ask", { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
          const response: Response = await handleAsk(request, { ...process.env, ...env });
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
          res.end();
        } catch (e) {
          res.statusCode = 500;
          res.end(String(e));
        }
      });
    },
  };
}

/**
 * Start the two fonts every screen is written in (Latin subsets of Shantell Sans and Geist Mono)
 * with the HTML, instead of after the CSS is parsed and the app has rendered text. The landing
 * page's titles are in Shantell Sans too, the wordmark at the top among them. The other subsets
 * stay on demand: a browser only fetches them for text that needs them.
 */
function preloadFonts(): Plugin {
  let base = "/";
  return {
    name: "wat-preload-fonts",
    apply: "build",
    configResolved(c) {
      base = c.base;
    },
    transformIndexHtml(_html, ctx) {
      const wanted = ctx.filename.endsWith("landing.html")
        ? /\/shantell-sans-latin-wght-normal-[\w-]+\.woff2$/
        : ctx.filename.endsWith("index.html")
          ? /\/(shantell-sans-latin-infm|geist-mono-latin-wght)-normal-[\w-]+\.woff2$/
          : null;
      if (!wanted) return;
      return Object.keys(ctx.bundle ?? {})
        .filter((f) => wanted.test(f))
        .map((f) => ({ tag: "link", injectTo: "head" as const, attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: base + f } }));
    },
  };
}

/**
 * Link previews (X, LinkedIn, Slack...) need the card image as an absolute URL. A build that knows
 * where it will be served (SITE_URL, or Vercel's production address) writes it out; otherwise the
 * relative path stays, which some previewers resolve and others ignore.
 */
function absoluteShareImage(env: Record<string, string>): Plugin {
  const raw = env.SITE_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  const site = raw.replace(/\/+$/, "");
  return {
    name: "wat-share-image",
    apply: "build",
    transformIndexHtml: (html) => (/^https:\/\/[^\s"'<>]+$/.test(site) ? html.replace(/content="\/(og[\w-]*\.(?:png|jpg))"/g, `content="${site}/$1"`) : html),
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), devApi(loadEnv(mode, process.cwd(), "")), preloadFonts(), absoluteShareImage({ ...process.env, ...loadEnv(mode, process.cwd(), "") } as Record<string, string>)],
  server: { port: 5199, host: "127.0.0.1" },
  build: {
    rollupOptions: {
      // Two pages: the demo at / in dev, and the landing page at /landing.html.
      // The Vercel build swaps them (scripts/vercel-output.mjs) so the site is
      // the landing page and the demo lives at /demo.
      input: {
        main: `${ROOT}index.html`,
        landing: `${ROOT}landing.html`,
      },
      output: {
        // Libraries in chunks of their own: fetched in parallel with the app, and still cached
        // after a deploy that only changes wat's own code.
        manualChunks: (id) =>
          /node_modules\/\.pnpm\/(react|react-dom|scheduler)@/.test(id) ? "react" : /node_modules\/\.pnpm\/(@openuidev|zod)/.test(id) ? "openui" : undefined,
      },
    },
  },
}));
