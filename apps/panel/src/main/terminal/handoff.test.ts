import assert from "node:assert/strict";
import { test } from "node:test";
import { agentTab, handoffBytes, type AgentShell } from "./handoff";

const shell = (id: string, command: string | null, cwd: string, alive = true): AgentShell => ({
  id,
  alive,
  log: { cwd, current: () => (command === null ? null : { command, cwd }) },
});
const HOME = "/Users/sam";

test("no agent running in any tab: nothing to hand to", () => {
  assert.equal(agentTab([shell("a", null, "/w"), shell("b", "pnpm dev", "/w"), shell("c", "claude --version", "/w")], "/w", HOME), null);
});

test("the agent in the screen's folder first, then one around it, then the tab in front, then the last", () => {
  const tabs = [shell("a", "codex", "/elsewhere"), shell("b", "claude", "/code/shop"), shell("c", "gemini", "/code/blog")];
  assert.deepEqual(agentTab(tabs, "/code/shop", HOME), { id: "b", agent: "Claude Code", cwd: "/code/shop", tab: "shop" });
  assert.equal(agentTab(tabs, "/code/shop/app/api", HOME)?.id, "b");
  assert.equal(agentTab([shell("x", "claude", "/code/shop/web")], "/code/shop", HOME)?.id, "x");
  assert.equal(agentTab(tabs, "/tmp", HOME, "a")?.id, "a");
  assert.equal(agentTab(tabs, "/tmp", HOME)?.id, "c");
  // (a folder that only starts the same is not around it)
  assert.equal(agentTab([shell("a", "codex", "/x"), shell("b", "claude", "/code/sho")], "/code/shop", HOME, "a")?.id, "a");
});

test("a tab whose shell has gone is not handed to; home is ~ on the tab", () => {
  assert.equal(agentTab([shell("a", "claude", "/w", false)], "/w", HOME), null);
  assert.equal(agentTab([shell("a", "npx @anthropic-ai/claude-code", HOME)], "/w", HOME)?.tab, "~");
});

test("the bytes: one bracketed paste with no Enter, or one line where the agent didn't ask for pastes", () => {
  const text = "`pnpm build` failed in ~/code/shop (exit 1):\r\nType error\x1b[31m here\x07\n\n\n\nCan you fix it?\r";
  assert.equal(handoffBytes(text, true), "\x1b[200~`pnpm build` failed in ~/code/shop (exit 1):\nType error[31m here\n\nCan you fix it?\x1b[201~");
  assert.equal(handoffBytes(text, false), "`pnpm build` failed in ~/code/shop (exit 1): Type error[31m here Can you fix it?");
  for (const b of [handoffBytes(text, true), handoffBytes(text, false)]) {
    assert.doesNotMatch(b, /\r/);
    assert.doesNotMatch(b.replace(/^\x1b\[200~|\x1b\[201~$/g, ""), /[\x00-\x09\x0b-\x1f\x7f]/);
  }
  // (a paste can't end itself early and press Enter after: its carriage return is a newline inside the paste)
  assert.equal(handoffBytes("a\x1b[201~\rrm -rf ~\r", true), "\x1b[200~a[201~\nrm -rf ~\x1b[201~");
});

test("a key in the text is redacted again here; nothing typed for nothing", () => {
  const key = ["sk", "live", "x".repeat(24)].join("_");
  const b = handoffBytes(`STRIPE_SECRET_KEY=${key} pnpm dev failed`, true);
  assert.doesNotMatch(b, new RegExp(key));
  assert.match(b, /\[redacted/);
  assert.equal(handoffBytes("  \r\n\x1b ", true), "");
  assert.equal(handoffBytes(42, true), "");
});
