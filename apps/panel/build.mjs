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

// The terminal's pty (node-pty) is the one native module. It is not bundled: its JavaScript and the
// binary for this platform are copied to out/native/node-pty below, and the main bundle loads it
// from there, when the first terminal opens.
const nativePty = {
  name: "wat-native-pty",
  setup(b) {
    b.onResolve({ filter: /^node-pty$/ }, () => ({ path: "./native/node-pty", external: true }));
  },
};
function copyPty() {
  const from = path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
  const to = path.join(root, "out/native/node-pty");
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(path.join(to, "lib"), { recursive: true });
  for (const f of ["package.json", "LICENSE"]) fs.copyFileSync(path.join(from, f), path.join(to, f));
  for (const f of fs.readdirSync(path.join(from, "lib"))) {
    if (f.endsWith(".js") && !f.endsWith(".test.js")) fs.copyFileSync(path.join(from, "lib", f), path.join(to, "lib", f));
  }
  // node-pty works out where its macOS helper is from its own folder, and, for a packaged app,
  // rewrites "app.asar" in that path to "app.asar.unpacked" with a plain replace: loaded from the
  // unpacked folder itself, the path comes out as "app.asar.unpacked.unpacked" and no shell starts
  // ("posix_spawnp failed"). The copy that ships rewrites only a path that is still inside the archive.
  const unix = path.join(to, "lib/unixTerminal.js");
  const before = fs.readFileSync(unix, "utf8");
  const patched = before
    .replace("helperPath.replace('app.asar', 'app.asar.unpacked')", "helperPath.replace(/app\\.asar(?!\\.unpacked)/, 'app.asar.unpacked')")
    .replace("helperPath.replace('node_modules.asar', 'node_modules.asar.unpacked')", "helperPath.replace(/node_modules\\.asar(?!\\.unpacked)/, 'node_modules.asar.unpacked')");
  if (!patched.includes("/app\\.asar(?!\\.unpacked)/") || !patched.includes("/node_modules\\.asar(?!\\.unpacked)/")) throw new Error("node-pty's unixTerminal.js no longer has the helper path lines build.mjs rewrites: look at copyPty");
  fs.writeFileSync(unix, patched);
  // What node-pty itself looks for, in its order: a build on this machine (Linux builds it at
  // install), else the binaries it ships. On a Mac both of its shipped ones go in, so one build
  // makes the arm64 and the x64 app.
  const bins = [];
  const built = path.join(from, "build/Release");
  if (fs.existsSync(path.join(built, "pty.node"))) {
    fs.mkdirSync(path.join(to, "build/Release"), { recursive: true });
    for (const f of ["pty.node", "spawn-helper"]) {
      if (!fs.existsSync(path.join(built, f))) continue;
      fs.copyFileSync(path.join(built, f), path.join(to, "build/Release", f));
      bins.push(path.join(to, "build/Release", f));
    }
  }
  const shipped = path.join(from, "prebuilds");
  for (const dir of fs.existsSync(shipped) ? fs.readdirSync(shipped) : []) {
    if (!dir.startsWith(`${process.platform}-`)) continue;
    fs.mkdirSync(path.join(to, "prebuilds", dir), { recursive: true });
    for (const f of ["pty.node", "spawn-helper"]) {
      if (!fs.existsSync(path.join(shipped, dir, f))) continue;
      fs.copyFileSync(path.join(shipped, dir, f), path.join(to, "prebuilds", dir, f));
      bins.push(path.join(to, "prebuilds", dir, f));
    }
  }
  if (!bins.some((b) => b.endsWith("pty.node"))) throw new Error(`node-pty has no binary for ${process.platform}: run pnpm install (it builds one), or pnpm rebuild node-pty`);
  // (macOS starts each shell through this helper: it must stay executable wherever it is copied)
  for (const b of bins) if (b.endsWith("spawn-helper")) fs.chmodSync(b, 0o755);
}

await esbuild({ ...node, entryPoints: [path.join(root, "src/main/index.ts")], outfile: path.join(root, "out/main.cjs"), plugins: [prebuilt, noLocales, nativePty] });
// The terminal page's own bridge (src/main/terminal/window.ts).
await esbuild({ ...node, entryPoints: [path.join(root, "src/preload/term.ts")], outfile: path.join(root, "out/term-preload.cjs") });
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
      // two pages: the panel, and wat's terminal
      input: { index: path.join(root, "src/renderer/index.html"), terminal: path.join(root, "src/renderer/terminal.html") },
      output: {
        // React in a chunk of its own, loaded in parallel with the app's code.
        manualChunks: (id) => (/node_modules\/\.pnpm\/(react|react-dom|scheduler)@/.test(id) ? "react" : undefined),
      },
    },
  },
});
fs.cpSync(path.join(root, "assets"), path.join(root, "out/assets"), { recursive: true });
fs.cpSync(path.join(root, "src/helper"), path.join(root, "out/fda-helper"), { recursive: true });
// The terminal's shell scripts: files a shell reads, so they sit beside the bundle here and in
// resources/shell in a package (electron-builder.yml), never inside app.asar.
fs.rmSync(path.join(root, "out/shell"), { recursive: true, force: true });
fs.cpSync(path.join(root, "src/shell"), path.join(root, "out/shell"), { recursive: true });
copyPty();
console.log("panel built");
