// The web demo for the browser checks (visual.cjs, flows.cjs).
//
//   WAT_DEMO_URL=http://127.0.0.1:5199   use a server that is already running (pnpm demo)
//   otherwise                             build apps/web-demo into a temp dir and serve it on a free port
//
// A fresh production build, not the dev server: what is checked is what ships, and nothing
// another edit is half-way through (HMR) can change the page under a running check.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const WEB = path.resolve(__dirname, "../apps/web-demo");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".ico": "image/x-icon" };

function serve(dir) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://x");
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Build (unless given a URL) and serve the demo. Returns { url, stop, built: ms | null }. */
async function startDemo({ quiet = false } = {}) {
  if (process.env.WAT_DEMO_URL) return { url: process.env.WAT_DEMO_URL.replace(/\/$/, ""), stop: async () => {}, built: null };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-demo-"));
  const t0 = Date.now();
  const vite = path.join(WEB, "node_modules/.bin/vite");
  const r = spawnSync(vite, ["build", "--outDir", dir, "--emptyOutDir", "--logLevel", "error"], { cwd: WEB, encoding: "utf8" });
  if (r.status !== 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`web demo build failed:\n${(r.stderr || r.stdout || String(r.error)).slice(-2000)}`);
  }
  const built = Date.now() - t0;
  const server = await serve(dir);
  const url = `http://127.0.0.1:${server.address().port}`;
  if (!quiet) console.log(`web demo built in ${(built / 1000).toFixed(1)}s, serving ${url}`);
  return {
    url,
    built,
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => {
          fs.rmSync(dir, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

module.exports = { startDemo };

// `node demo-server.cjs`: build and serve until Ctrl-C (prints the URL).
if (require.main === module) {
  startDemo().then((d) => {
    console.log(`WAT_DEMO_URL=${d.url}`);
    const bye = () => d.stop().then(() => process.exit(0));
    process.on("SIGINT", bye);
    process.on("SIGTERM", bye);
  }, (e) => {
    console.error(e.message);
    process.exit(1);
  });
}
