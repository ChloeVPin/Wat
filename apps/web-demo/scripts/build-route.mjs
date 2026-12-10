// Bundles the hosted model route (api/ask.ts, and everything it imports: the guard, the harness,
// the redactor, the model client, the prompt) into one ES module with no dependencies:
// server/dist/ask.js. The Node server (scripts/serve.mjs) imports it, and the Vercel build
// (scripts/vercel-output.mjs) ships the same file as its edge function. Web APIs only (fetch,
// Request, ReadableStream), no Node built-ins, so one file runs on both.
import { build } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

await build({
  configFile: false,
  root,
  publicDir: false,
  logLevel: "error",
  // Everything inlined, resolved the way a worker would (no Node-only package entries). The host's
  // environment stays a runtime read (`process.env.WAT_MODEL`), never a build-time value.
  ssr: { noExternal: true, target: "webworker" },
  environments: { ssr: { keepProcessEnv: true } },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    ssr: "api/ask.ts",
    outDir: "server/dist",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
    reportCompressedSize: false,
    rollupOptions: { output: { entryFileNames: "ask.js", inlineDynamicImports: true } },
  },
});
