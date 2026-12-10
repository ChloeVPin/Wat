#!/usr/bin/env node
// `pnpm demo:serve`: the built web demo on any host with Node 22, and no dependencies: the page
// (dist/) and its model route (server/dist/ask.js, the same bundle Vercel runs as /api/ask).
// Build it first with `pnpm demo:build`; after that this file and those two folders are all it needs.
//
//   PORT=4173  HOST=127.0.0.1             where to listen (HOST=0.0.0.0 when a host routes traffic in)
//   WAT_API_KEY, WAT_BASE_URL, WAT_MODEL  a live model; without them the page replays recorded screens
//   TRUST_PROXY=1                         behind one reverse proxy: the client is the address that
//                                         proxy appends to x-forwarded-for (rate limits are per client)
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Readable, pipeline } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const STATIC = path.join(WEB, "dist");
const ROUTE = path.join(WEB, "server/dist/ask.js");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY ?? "");
const MAX_BODY = 64 * 1024; // the route itself takes 16 KB; nothing bigger is even read

if (!fs.existsSync(path.join(STATIC, "index.html")) || !fs.existsSync(ROUTE)) {
  console.error("Nothing built yet. Run `pnpm demo:build` first (it makes apps/web-demo/dist and server/dist).");
  process.exit(1);
}
const routeModule = await import(pathToFileURL(ROUTE).href);
const route = routeModule.default;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8", ".map": "application/json",
};
const COMPRESS = new Set([".html", ".js", ".css", ".json", ".svg", ".txt", ".map"]);
const BASE_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
const packed = new Map(); // compressed files, by path, encoding and mtime: the build never changes under us

function sendFile(req, res, file, stat) {
  const ext = path.extname(file);
  const etag = `"${stat.size.toString(36)}-${stat.mtimeMs.toString(36)}"`;
  const immutable = /^\/assets\//.test(new URL(req.url, "http://x").pathname);
  const headers = { ...BASE_HEADERS, "content-type": TYPES[ext] ?? "application/octet-stream", etag, "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" };
  if (req.headers["if-none-match"] === etag) return res.writeHead(304, headers).end();
  const accept = String(req.headers["accept-encoding"] ?? "");
  const enc = !COMPRESS.has(ext) || stat.size < 1024 ? null : /\bbr\b/.test(accept) ? "br" : /\bgzip\b/.test(accept) ? "gzip" : null;
  let body;
  if (enc) {
    const key = `${file}|${enc}|${stat.mtimeMs}`;
    body = packed.get(key);
    if (!body) {
      const raw = fs.readFileSync(file);
      body = enc === "br" ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : zlib.gzipSync(raw, { level: 9 });
      packed.set(key, body);
    }
    Object.assign(headers, { "content-encoding": enc, vary: "accept-encoding" });
  } else body = fs.readFileSync(file);
  res.writeHead(200, { ...headers, "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}

function staticFile(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405, { allow: "GET, HEAD" }).end();
  let rel;
  try {
    rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    return res.writeHead(400).end();
  }
  const file = path.resolve(STATIC, `.${path.posix.normalize(rel)}`);
  if (file !== STATIC && !file.startsWith(STATIC + path.sep)) return res.writeHead(404).end();
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isFile()) return sendFile(req, res, file, stat);
  // The demo is one page: any path without a file extension gets it; a missing asset is a 404.
  if (path.extname(rel)) return res.writeHead(404, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" }).end("Not found\n");
  const index = path.join(STATIC, "index.html");
  sendFile(req, res, index, fs.statSync(index));
}

/** The address rate limits count against: the peer, or with TRUST_PROXY the one its proxy saw. */
function client(req) {
  const peer = req.socket.remoteAddress ?? "unknown";
  if (!TRUST_PROXY) return peer;
  const hops = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops.at(-1) ?? peer;
}

/** The request body, or null once it passes `max` bytes (the rest is not read). */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size <= max) return parts.push(c);
      req.removeAllListeners("data").pause();
      resolve(null);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "x-forwarded-for"]);

async function api(req, res) {
  const t0 = Date.now();
  const body = req.method === "POST" ? await readBody(req, MAX_BODY) : undefined;
  if (body === null) return res.writeHead(413, { "content-type": "application/json", connection: "close" }).end('{"error":"too-large"}', () => req.destroy());
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && v != null) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  headers.set("x-forwarded-for", client(req));
  // A closed tab stops the model's stream (the route listens to the request's signal).
  const gone = new AbortController();
  res.on("close", () => res.writableFinished || gone.abort());
  const response = await route(new Request(new URL(req.url, `http://${req.headers.host || "localhost"}`), { method: req.method, headers, body, signal: gone.signal }));
  const out = { ...BASE_HEADERS, ...Object.fromEntries(response.headers) };
  const streaming = out["content-type"]?.startsWith("text/event-stream");
  if (streaming) Object.assign(out, { "x-accel-buffering": "no" }); // nginx and friends: pass each message on at once
  res.writeHead(response.status, out);
  res.flushHeaders();
  req.socket.setNoDelay(true);
  const done = () => console.log(`${req.method} ${req.url} ${response.status} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!response.body) return res.end(), done();
  pipeline(Readable.fromWeb(response.body), res, () => done());
}

const server = http.createServer((req, res) => {
  const p = new URL(req.url ?? "/", "http://x").pathname;
  if (p === "/api/ask")
    api(req, res).catch((e) => {
      console.error("/api/ask failed:", e instanceof Error ? e.message : e);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" }).end('{"error":"server"}');
      else res.destroy();
    });
  else if (p.startsWith("/api/")) res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not-found"}');
  else staticFile(req, res);
});
server.requestTimeout = 0; // a reasoning model can take minutes; the route has its own limits
server.headersTimeout = 30_000;

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is taken. Try PORT=${PORT + 1} pnpm demo:serve` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const env = process.env;
  // (the route's own reading of the environment: WAT_* or the key name of WAT_PROVIDER's preset)
  const live = routeModule.configuredModel?.() ?? null;
  let where = "";
  try {
    where = env.WAT_BASE_URL ? ` at ${new URL(env.WAT_BASE_URL).host}` : env.WAT_PROVIDER ? ` (${env.WAT_PROVIDER})` : "";
  } catch {}
  console.log(`wat demo: http://${HOST.includes(":") ? `[${HOST}]` : HOST}:${PORT}`);
  console.log(live ? `model: ${live}${where}` : "no model set (WAT_MODEL and a key, docs/deploy.md): the page replays recorded screens, and says so");
});

const bye = () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
};
process.on("SIGINT", bye);
process.on("SIGTERM", bye);
