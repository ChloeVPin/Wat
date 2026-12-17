import assert from "node:assert/strict";
import { test } from "node:test";
import { agentOf } from "./agentrun";

test("an agent's session, by its program, as people type it", () => {
  assert.equal(agentOf("claude"), "Claude Code");
  assert.equal(agentOf("claude --model opus"), "Claude Code");
  assert.equal(agentOf('claude "fix the flaky webhook test"'), "Claude Code");
  assert.equal(agentOf("claude -p 'fix it'"), "Claude Code");
  assert.equal(agentOf("claude --resume"), "Claude Code");
  assert.equal(agentOf("codex"), "Codex");
  assert.equal(agentOf("codex exec 'add retries'"), "Codex");
  assert.equal(agentOf("gemini"), "Gemini CLI");
  assert.equal(agentOf("opencode"), "OpenCode");
  assert.equal(agentOf("cursor-agent"), "Cursor");
  assert.equal(agentOf("copilot"), "Copilot CLI");
  assert.equal(agentOf("aider --model sonnet"), "Aider");
  assert.equal(agentOf("amp"), "Amp");
  assert.equal(agentOf("~/.local/bin/claude"), "Claude Code");
  assert.equal(agentOf("/opt/homebrew/bin/claude"), "Claude Code");
  assert.equal(agentOf("ANTHROPIC_MODEL=x claude"), "Claude Code");
  assert.equal(agentOf("command claude"), "Claude Code");
  assert.equal(agentOf("caffeinate -i claude"), null); // (caffeinate's own flag: not followed)
  assert.equal(agentOf("npx @anthropic-ai/claude-code"), "Claude Code");
  assert.equal(agentOf("npx -y @openai/codex@latest"), "Codex");
  assert.equal(agentOf("pnpm dlx @google/gemini-cli"), "Gemini CLI");
  assert.equal(agentOf("bunx opencode-ai"), "OpenCode");
});

test("not a session: setting the agent up, asking its version, or something else", () => {
  for (const line of ["claude --version", "claude -v", "claude --help", "claude mcp add x", "claude config list", "claude doctor", "claude update", "codex login",
    "gemini extensions list", "npx @openai/codex --version", "claudette", "ls claude", "echo claude", "claude; npm test", "claude && npm test", "git status", "", "   "])
    assert.equal(agentOf(line), null, line);
});
