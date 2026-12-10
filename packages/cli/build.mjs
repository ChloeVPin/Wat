// Bundles src/main.ts into a single dependency-free dist/wat.mjs.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

await build({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  outfile: "dist/wat.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  loader: { ".zsh": "text", ".bash": "text", ".fish": "text" },
  define: { __WAT_VERSION__: JSON.stringify(pkg.version) },
  logLevel: "warning",
});
