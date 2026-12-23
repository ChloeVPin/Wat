// The Vercel deployment, written as Vercel's Build Output API (v3) at the repository root:
// .vercel/output/static is the built site (dist/), and /api/ask is an edge function whose code is
// server/dist/ask.js, byte for byte the bundle `pnpm demo:serve` runs. The root vercel.json runs
// this after the build (`pnpm --filter @wat/web-demo build:vercel`), so a Vercel project imported
// from the repo with no settings changed deploys the site as built and tested here.
//
// The site is the landing page at /, and the demo moves to /demo (in dev the demo stays at /).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const OUT = path.resolve(WEB, "../../.vercel/output");
const route = path.join(WEB, "server/dist/ask.js");
if (!fs.existsSync(path.join(WEB, "dist/index.html")) || !fs.existsSync(path.join(WEB, "dist/landing.html")) || !fs.existsSync(route)) {
  console.error("Build the demo and the landing page first: pnpm --filter @wat/web-demo build");
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
const STATIC = path.join(OUT, "static");
fs.cpSync(path.join(WEB, "dist"), STATIC, { recursive: true });

// Swap the two pages: the landing page becomes / and the demo becomes /demo.html.
fs.renameSync(path.join(STATIC, "index.html"), path.join(STATIC, "demo.html"));
fs.renameSync(path.join(STATIC, "landing.html"), path.join(STATIC, "index.html"));

const fn = path.join(OUT, "functions/api/ask.func");
fs.mkdirSync(fn, { recursive: true });
const code = fs.readFileSync(route, "utf8");
fs.writeFileSync(path.join(fn, "index.js"), code);
// An edge function sees only the environment variables it declares: the ones the route reads by name.
const envVarsInUse = [...new Set([...code.matchAll(/\bprocess\.env\.([A-Za-z_]\w*)/g)].map((m) => m[1]))].sort();
fs.writeFileSync(path.join(fn, ".vc-config.json"), JSON.stringify({ runtime: "edge", entrypoint: "index.js", envVarsInUse }, null, 2) + "\n");

const REPO = "https://github.com/ChloeVPin/Wat";
const config = {
  version: 3,
  routes: [
    // Vite names every built asset by its content: cache it for good.
    { src: "^/assets/(.*)$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
    // Fonts and the launch film rarely change; a week is plenty.
    { src: "^/(fonts|launch)/(.*)$", headers: { "cache-control": "public, max-age=604800, stale-while-revalidate=86400" }, continue: true },
    { src: "^/(.*)$", headers: { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" }, continue: true },
    // Films of older releases are kept with those releases.
    { src: "^/launch/wat-launch\\.mp4$", status: 302, headers: { location: `${REPO}/releases/tag/v0.1.0` } },
    { src: "^/launch/wat-(0\\.1\\.[3567])\\.mp4$", status: 302, headers: { location: `${REPO}/releases/tag/v$1` } },
    // The demo, moved off /: one page, any path under /demo.
    { src: "^/demo(/.*)?$", dest: "/demo.html" },
    { handle: "filesystem" },
    { src: "^/api(/.*)?$", status: 404 },
    // The landing page is one page too: any other path without a file extension gets it.
    { src: "^/[^.]*$", dest: "/index.html" },
  ],
};
fs.writeFileSync(path.join(OUT, "config.json"), JSON.stringify(config, null, 2) + "\n");

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`.vercel/output: static/ (landing at /, demo at /demo), functions/api/ask.func (edge, ${kb(code.length)}, reads ${envVarsInUse.join(", ")})`);
