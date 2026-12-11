import { build as esbuild } from "esbuild";
import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const library = path.resolve(root, "../../packages/library/src");
const node = { bundle: true, platform: "node", target: "node22", format: "cjs", external: ["electron"], logLevel: "warning", jsx: "automatic", loader: { ".css": "empty" } };

// The main process needs the system prompt and the library's JSON schema, not the component
// library itself (React, react-dom, rough.js, every screen). Both are fixed text that only change
// when the library does, so they are computed here at build time and the main bundle gets them as
// data: it starts faster, uses less memory, and the first ask doesn't spend time building a prompt.
// `@wat/library` in the main process resolves to its plain-data part (context.ts); importing a
// component from there is a build error, on purpose.
async function screenContract() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-contract-"));
  const out = path.join(dir, "contract.cjs");
  try {
    await esbuild({
      ...node,
      stdin: {
        contents: `export { systemPrompt } from "@wat/library/prompt"; export { watLibrary } from "@wat/library";`,
        resolveDir: path.join(root, "src/main"),
        loader: "ts",
      },
      outfile: out,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const { systemPrompt, watLibrary } = createRequire(import.meta.url)(out);
    return { system: systemPrompt(), schema: watLibrary.toJSONSchema() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const contract = await screenContract();
const prebuilt = {
  name: "wat-prebuilt-contract",
  setup(b) {
    b.onResolve({ filter: /^@wat\/library$/ }, () => ({ path: path.join(library, "context.ts") }));
    b.onResolve({ filter: /^@wat\/library\/prompt$/ }, () => ({ path: "prompt", namespace: "wat-prebuilt" }));
    b.onLoad({ filter: /.*/, namespace: "wat-prebuilt" }, () => ({
      resolveDir: path.join(root, "src/main"),
      loader: "ts",
      contents: [
        `import { createGuard, type Guard } from "@wat/library/guard";`,
        `const system = ${JSON.stringify(contract.system)};`,
        `const schema = ${JSON.stringify(contract.schema)};`,
        `export const systemPrompt = (): string => system;`,
        `let guard: Guard | null = null;`,
        `export const watGuard = (): Guard => (guard ??= createGuard(schema as never));`,
      ].join("\n"),
    }));
  },
};

// zod re-exports every translation of its error messages as `z.locales`, which nothing here reads
// (the English one it uses is imported on its own). In a CommonJS bundle that is ~400 kB the main
// process would parse at every start.
const noLocales = {
  name: "zod-no-locales",
  setup(b) {
    b.onResolve({ filter: /^\.\.\/locales\/index\.js$/ }, (a) => (/[\\/]zod[\\/]v4[\\/]/.test(a.importer) ? { path: "zod-locales", namespace: "wat-empty" } : undefined));
    b.onLoad({ filter: /.*/, namespace: "wat-empty" }, () => ({ contents: "export {};", loader: "js" }));
  },
};

await esbuild({ ...node, entryPoints: [path.join(root, "src/main/index.ts")], outfile: path.join(root, "out/main.cjs"), plugins: [prebuilt, noLocales] });
await esbuild({ ...node, entryPoints: [path.join(root, "src/preload/index.ts")], outfile: path.join(root, "out/preload.cjs") });
// The Full Disk Access note (src/main/fda-helper.ts): its own preload and a page with no framework.
await esbuild({ ...node, entryPoints: [path.join(root, "src/preload/fda.ts")], outfile: path.join(root, "out/fda-preload.cjs") });
await vite({
  root: path.join(root, "src/renderer"),
  base: "./",
  plugins: [react(), tailwindcss()],
  logLevel: "warn",
  build: {
    outDir: path.join(root, "out/renderer"),
    emptyOutDir: true,
    // Electron 39 is Chromium 142: no syntax lowering, no modulepreload polyfill.
    target: "chrome140",
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // React in a chunk of its own, loaded in parallel with the app's code.
        manualChunks: (id) => (/node_modules\/\.pnpm\/(react|react-dom|scheduler)@/.test(id) ? "react" : undefined),
      },
    },
  },
});
fs.cpSync(path.join(root, "assets"), path.join(root, "out/assets"), { recursive: true });
fs.cpSync(path.join(root, "src/helper"), path.join(root, "out/fda-helper"), { recursive: true });
console.log("panel built");
