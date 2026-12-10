/** The context the model sees (../context.ts): every fact in it is redacted, the git and project ones included. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolImpls } from "@wat/tools/specs";
import { buildContext, type CliContext } from "../context";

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
