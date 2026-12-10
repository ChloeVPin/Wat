/** The context the model sees (../context.ts): every fact in it is redacted, the git and project ones included. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolImpls } from "@wat/tools/specs";
import { buildContext, portFromEnv, workDir, type CliContext } from "../context";

// Fake credentials in the shapes redact() knows, never real ones.
const GH = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789";
const OPENAI = "sk-proj-" + "abcdefghijklmnopqrstuvwxyz012345";

test("a token in a commit subject, a branch or a package name never reaches the model", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-context-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: `demo-${GH}`, scripts: { dev: "vite" } }));
  const tools = {
    toolchain: async () => ({ node: { required: "", installed: "v22.11.0", satisfies: true }, packageManager: { name: "npm", version: "10", lockfile: "" }, versionManagers: [], nvmrc: "" }),
    git_status: async () => ({ repo: dir, branch: `fix/token-${GH}`, upstream: "", ahead: 1, behind: 0, staged: [], unstaged: [], untracked: [], clean: true }),
    git_log: async () => ({
      repo: dir, repoName: "demo", branch: `fix/token-${GH}`, upstream: "",
      commits: [{ hash: "9f2c1ab", subject: `rotate key: OPENAI_API_KEY=${OPENAI}`, pushed: false, files: [{ path: ".env", secret: true }] }],
    }),
  } as unknown as ToolImpls;
  const cli: CliContext = {
    historyId: "h_1765300000000_a1", cmd: "npm run dev", exit: 1, cwd: dir, output: "boom", outputSource: "tmux",
    tty: null, tmuxPane: null, term: null, at: new Date().toISOString(),
  };
  const ctx = await buildContext(null, cli, tools);
  const sent = JSON.stringify(ctx);
  for (const secret of [GH, OPENAI, "abcdefghijklmnopqrstuvwxyz"]) assert.ok(!sent.includes(secret), `${secret.slice(0, 8)}… reached the model: ${sent}`);
  assert.match(ctx.git!.branch ?? "", /^fix\/token-\[redacted:/);
  assert.match(ctx.git!.lastCommit!.subject, /^rotate key: /);
  assert.match(ctx.project!.name ?? "", /^demo-\[redacted:/);
  // What is not a secret is kept as it was: the ids and paths wat acts on.
  assert.equal(ctx.last.historyId, cli.historyId);
  assert.equal(ctx.last.cwd, dir);
  assert.equal(ctx.git!.repo, dir);
  assert.deepEqual(ctx.git!.lastCommit!.secretFiles, [".env"]);
});

test("a `cd dir &&` in front of the command is where it worked: its project is the one read", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-workdir-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "code", "api"), { recursive: true });
  assert.equal(workDir("cd ~/code/api && npm start", "/", dir), path.join(dir, "code", "api"));
  assert.equal(workDir("cd code/api && npm start", dir, "/nowhere"), path.join(dir, "code", "api"));
  assert.equal(workDir("clear; npm run dev", dir), dir);
  assert.equal(workDir("cd ~/no-such-folder && npm start", dir, dir), dir, "a folder that isn't there leaves it as typed");
  assert.equal(workDir(null, dir), dir);
});

test("whether the dev server takes its port from PORT is worked out here; only the yes or no is sent", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wat-port-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(portFromEnv(dir, { dev: "next dev" }), true);
  assert.equal(portFromEnv(dir, { dev: "vite" }), false);
  assert.equal(portFromEnv(dir, { dev: "next dev -p 3000" }), false, "a port written into the script");
  assert.equal(portFromEnv(dir, { dev: "PORT=4000 node server.js" }), false, "the script sets PORT itself");
  assert.equal(portFromEnv(dir, null), null);
  fs.writeFileSync(path.join(dir, "server.js"), "const app = require('express')();\napp.listen(process.env.PORT || 3000);\n");
  assert.equal(portFromEnv(dir, { dev: "node server.js" }), true);
  fs.writeFileSync(path.join(dir, "server.js"), "const app = require('express')();\napp.listen(8080);\n");
  assert.equal(portFromEnv(dir, { dev: "nodemon --watch src server.js" }), false);
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "main.ts"), "serve(app)\n");
  assert.equal(portFromEnv(dir, { dev: "tsx watch src/main.ts" }), null, "can't tell");
  assert.equal(portFromEnv(dir, { dev: "node ../elsewhere/server.js" }), null, "only files inside the project are read");
});
