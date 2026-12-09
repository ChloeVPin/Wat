import { build as esbuild } from "esbuild";
import { build as vite } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const node = { bundle: true, platform: "node", target: "node22", format: "cjs", external: ["electron"], logLevel: "warning", jsx: "automatic", loader: { ".css": "empty" } };

await esbuild({ ...node, entryPoints: [path.join(root, "src/main/index.ts")], outfile: path.join(root, "out/main.cjs") });
await esbuild({ ...node, entryPoints: [path.join(root, "src/preload/index.ts")], outfile: path.join(root, "out/preload.cjs") });
await vite({
  root: path.join(root, "src/renderer"),
  base: "./",
  plugins: [react(), tailwindcss()],
  logLevel: "warn",
  build: { outDir: path.join(root, "out/renderer"), emptyOutDir: true },
});
fs.cpSync(path.join(root, "assets"), path.join(root, "out/assets"), { recursive: true });
console.log("panel built");
