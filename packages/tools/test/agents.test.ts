/**
 * The agents on the machine and the keys their settings hold. The pure half (which processes are
 * agents, what overlaps, which settings hold a key) is tested on hand-made rows and files; the
 * node half on real processes, real repos and worktrees, and real settings files in a sandbox.
 */
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agentLabel, agentOf, agentsLede, agentsTitle, elapsed, findAgents, HOME_FILES, homeFilePath, keysInFile, keysInJson, keysInLines, overlapsOf, pageFor, pageOfSite, parseProcs, shownKey, withoutApproval, type ProcRow,
} from "../src/agents.ts";
import { agentKeyRemove, agentKeys, agentsList, folderWork, keyId, projectOfUrl, restoreText, savedBranchName, statusFiles, workSave } from "../src/node/agents.ts";
import { recordGuard } from "../src/node/guardlog.ts";
import { createGuardedNodeTools } from "../src/node/index.ts";
import { TOOLS } from "../src/specs.ts";
import { commit, makeRepo, sandbox, sh, write, type Sandbox } from "./helpers.ts";

// Keys are built at runtime: GitHub's push protection rejects literal ones, and none of these is real.
const ANT = ["sk", "ant", "api03", "x7Qm2LpR9vT4nW8yZ1aB3cD5eF6gH"].join("-");
const GH = ["ghp", "Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1HgFeDcBa"].join("_");
const BEARER = ["tok", "9f8e7d6c5b4a39281706f5e4d3c2b1a0"].join("_");

/* ---- the process list ---- */

describe("parseProcs", () => {
  it("reads ps lines with each kind of elapsed time", () => {
    const rows = parseProcs([
      "  371     1   501 196516      10:04 /opt/claude-code/bin/claude --preload x",
      "   88    12   501   2048  01:02:03 node /opt/homebrew/bin/codex",
      "   90    12   501   2048 3-01:02:03 /usr/bin/vim notes.md",
      "garbage line",
      "   91    12   501   2048 12 gemini",
    ].join("\n"));
    expect(rows.map((r) => [r.pid, r.ppid, r.uid, r.rssKb, r.ageSec])).toEqual([
      [371, 1, 501, 196516, 604], [88, 12, 501, 2048, 3723], [90, 12, 501, 2048, 3 * 86400 + 3723], [91, 12, 501, 2048, 12],
    ]);
    expect(rows[0]!.command).toBe("/opt/claude-code/bin/claude --preload x");
    expect(elapsed("bogus")).toBeNull();
  });
});

describe("agentOf", () => {
  const cases: Array<[string, ReturnType<typeof agentOf>]> = [
    ["claude", "claude"],
    ["node /opt/homebrew/bin/claude --resume", "claude"],
    ["/Users/sam/.local/share/claude/versions/2.1.3", "claude"],
    ["/opt/claude-code/bin/claude --preload /home/claude/.claude/remote/spare.sock", "claude"],
    ["/Users/sam/.vscode/extensions/anthropic.claude-code-2.0.1/resources/native-binary/claude", "claude"],
    ["node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js", "claude"],
    ["claude -p fix the failing test", "claude"],
    ["claude mcp serve", null],
    ["claude --version", null],
    ["/Applications/Claude.app/Contents/MacOS/Claude", null],
    ["node /opt/homebrew/bin/codex", "codex"],
    ["/opt/homebrew/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex exec fix it", "codex"],
    ["codex mcp-server", null],
    ["/opt/homebrew/lib/node_modules/@openai/codex/vendor/x86_64-unknown-linux-musl/codex/codex-linux-sandbox", null],
    ["node --no-warnings=DEP0040 /opt/homebrew/bin/gemini", "gemini"],
    ["node --max-old-space-size=8192 /Users/sam/.npm/_npx/1/node_modules/@google/gemini-cli/dist/index.js", "gemini"],
    ["gemini --version", null],
    ["node /opt/homebrew/bin/copilot", "copilot"],
    ["node /x/node_modules/@github/copilot-language-server/dist/language-server.js --stdio", null],
    ["/Users/sam/.local/share/cursor-agent/versions/2025.11.06-8fe8a63/cursor-agent", "cursor"],
    ["cursor-agent login", null],
    ["/Applications/Cursor.app/Contents/MacOS/Cursor", null],
    // what each agent's own install shows in ps (checked against their packages, 2026-12)
    ["/Users/sam/.npm-global/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe", "claude"],
    ["/Users/sam/.vscode/extensions/anthropic.claude-code-2.1.340-darwin-arm64/resources/native-binary/claude --output-format stream-json --input-format stream-json --verbose", "claude"],
    ["claude bg-pty-host", null],
    ["claude bg-spare", null],
    ["claude daemon run", null],
    ["claude agents", null],
    ["claude auth login", null],
    ["claude remote-control", "claude"],
    ["/Users/sam/.npm-global/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex", "codex"],
    ["node /Users/sam/.npm-global/lib/node_modules/@openai/codex/bin/codex.js exec fix it", "codex"],
    ["/opt/homebrew/bin/codex --codex-run-as-apply-patch", null],
    ["/Users/sam/.codex/tmp/arg0-darwin/codex-arg0a1b2/apply_patch", null],
    ["codex app-server --listen stdio://", "codex"],
    ["codex features list", null],
    ["codex sandbox macos -- ls", null],
    ["node /opt/homebrew/lib/node_modules/@google/gemini-cli/bundle/gemini.js", "gemini"],
    ["gemini extensions list", null],
    ["/Users/sam/.npm-global/lib/node_modules/@github/copilot/node_modules/@github/copilot-darwin-arm64/copilot", "copilot"],
    ["node /Users/sam/.npm-global/lib/node_modules/@github/copilot/npm-loader.js", "copilot"],
    ["copilot plugin list", null],
    ["copilot lsp", null],
    // the legacy Cursor launcher: its bundled node, renamed to the link it was run as (exec -a "$0")
    ["/Users/sam/.local/bin/agent --disable-sigusr1 --use-system-ca /Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/index.js", "cursor"],
    ["/Users/sam/.local/bin/cursor-agent --disable-sigusr1 --use-system-ca /Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/index.js login", null],
    ["/opt/homebrew/Caskroom/cursor-cli/2026.12.14/dist-package/cursor-agent", "cursor"],
    ["/Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/cursorsandbox", null],
    ["cursor-shell", null],
    // Grok Build, Cursor's CLI since 2026-11-30
    ["grok", "cursor"],
    ["/Users/sam/.grok/downloads/agent-host-2.1.4-darwin-arm64 agent stdio", "cursor"],
    ["/Users/sam/.grok/bin/agent", "cursor"],
    ["grok mcp list", null],
    // Antigravity CLI, Gemini CLI's successor: the native agy; its helpers aren't sessions
    ["/Users/sam/.local/bin/agy", "gemini"],
    ["agy run fix the failing test", "gemini"],
    ["agy acp", "gemini"],
    ["agy --version", null],
    ["agy mcp list", null],
    ["agy plugin import gemini", null],
    ["agy remote-control start", null],
    ["agy mic-serve", null],
    ["agy models", null],
    // the Antigravity IDE, and the name it may own: left out
    ["/Applications/Antigravity.app/Contents/MacOS/Antigravity", null],
    ["antigravity .", null],
    // Gemini CLI's own rules are unchanged: a one-word prompt is still a session
    ["gemini models", "gemini"],
    // a program that only has an agent's file open is that program, not the agent
    ["vim /Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/index.js", null],
    ["tail -f /Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/index.js", null],
    ["less /opt/homebrew/Caskroom/cursor-cli/2026.12.14/dist-package/cursor-agent", null],
    ["code /Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/cursor-agent", null],
    ["/Users/sam/.grok/bin/uninstall", null],
    // a bare `agent` could be anything's: left out
    ["agent", null],
    ["vim claude.md", null],
    ["grep claude", null],
    ["bash -c claude", null],
    ["python claude.py", null],
    ["node server.js", null],
    ["", null],
  ];
  it.each(cases)("%s → %s", (command, kind) => expect(agentOf(command)).toBe(kind));

  it("names Grok Build and Antigravity CLI as themselves, and every other agent by its own name", () => {
    expect(agentLabel("cursor", "grok")).toBe("Grok Build");
    expect(agentLabel("cursor", "/Users/sam/.grok/downloads/agent-host-2.1.4-darwin-arm64 agent stdio")).toBe("Grok Build");
    expect(agentLabel("cursor", "/Users/sam/.local/share/cursor-agent/versions/2026.12.14-b001b4d/cursor-agent")).toBe("Cursor");
    expect(agentLabel("claude", "claude")).toBe("Claude Code");
    expect(agentLabel("gemini", "/Users/sam/.local/bin/agy")).toBe("Antigravity CLI");
    expect(agentLabel("gemini", "node /opt/homebrew/bin/gemini")).toBe("Gemini CLI");
  });
});

describe("home settings files, wherever each agent's variable puts them", () => {
  const at = (rel: string, env: Record<string, string> = {}) => homeFilePath(HOME_FILES.find((f) => f.rel === rel)!, "/Users/sam", env);
  it("finds them in the home folder by default", () => {
    expect(at(".gemini/policies/auto-saved.toml")).toBe("/Users/sam/.gemini/policies/auto-saved.toml");
    expect(at(".copilot/permissions-config.json")).toBe("/Users/sam/.copilot/permissions-config.json");
  });
  it("follows each variable the way its agent does", () => {
    expect(at(".codex/rules/default.rules", { CODEX_HOME: "/data/codex" })).toBe("/data/codex/rules/default.rules");
    // GEMINI_CLI_HOME stands in for the home folder: .gemini is still added
    expect(at(".gemini/settings.json", { GEMINI_CLI_HOME: "/data/g" })).toBe("/data/g/.gemini/settings.json");
    expect(at(".claude.json", { CLAUDE_CONFIG_DIR: "/data/c" })).toBe("/data/c/.claude.json");
    expect(at(".claude/settings.json", { CLAUDE_CONFIG_DIR: "/data/c" })).toBe("/data/c/settings.json");
    expect(at(".cursor/cli-config.json", { XDG_CONFIG_HOME: "/x" })).toBe("/x/cursor/cli-config.json");
    expect(at(".cursor/cli-config.json", { CURSOR_CONFIG_DIR: "/cc", XDG_CONFIG_HOME: "/x" })).toBe("/cc/cli-config.json");
    expect(at(".copilot/permissions-config", { COPILOT_HOME: "/cp" })).toBe("/cp/permissions-config");
  });
  it("ignores a variable that isn't an absolute folder", () => {
    expect(at(".codex/config.toml", { CODEX_HOME: "relative/codex" })).toBe("/Users/sam/.codex/config.toml");
  });
});

describe("findAgents", () => {
  const row = (pid: number, ppid: number, command: string, more: Partial<ProcRow> = {}): ProcRow => ({ pid, ppid, uid: 501, rssKb: 1000, ageSec: 100, command, ...more });
  it("finds one agent per session, with what it started", () => {
    const rows = [
      row(1, 0, "/sbin/launchd"),
      row(10, 1, "/Applications/wat.app/Contents/MacOS/wat"),
      // wat's own model agent (ACP): never listed
      row(11, 10, "node /opt/homebrew/bin/claude --acp"),
      // a terminal shell of wat's: what runs in it is the person's
      row(20, 10, "-zsh"),
      row(21, 20, "node /opt/homebrew/bin/claude", { ageSec: 1500, rssKb: 300_000 }),
      row(22, 21, "npm run dev", { rssKb: 50_000 }),
      row(23, 22, "node vite", { rssKb: 120_000 }),
      // Claude Code started Codex: Codex is listed on its own, started by Claude Code
      row(24, 21, "node /opt/homebrew/bin/codex exec review", { ageSec: 60 }),
      row(25, 24, "/opt/homebrew/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex exec review", { ageSec: 59, rssKb: 40_000 }),
      // Gemini CLI relaunches itself with more memory: one agent
      row(30, 1, "node /opt/homebrew/bin/gemini", { ageSec: 400 }),
      row(31, 30, "node --max-old-space-size=8192 /opt/homebrew/bin/gemini", { ageSec: 399 }),
      // someone else's
      row(40, 1, "claude", { uid: 502 }),
    ];
    const skip = new Set([10, 11, 20]);
    const found = findAgents(rows, skip, 501);
    expect(found.map((a) => [a.kind, a.pid])).toEqual([["claude", 21], ["gemini", 30], ["codex", 24]]);
    const claude = found[0]!;
    expect(claude.tree).toEqual([21, 22, 23]);
    expect(claude.rssKb).toBe(470_000);
    expect(claude.startedBy).toBeNull();
    expect(found[2]!.tree).toEqual([24, 25]);
    expect(found[2]!.startedBy).toEqual({ kind: "claude", pid: 21 });
    expect(found[1]!.tree).toEqual([30, 31]);
    // with no uid filter the other user's shows up too
    expect(findAgents(rows, skip).some((a) => a.pid === 40)).toBe(true);
  });
});

/* ---- overlaps ---- */

describe("overlapsOf", () => {
  it("names agents in one folder, and folders of one project that changed the same files", () => {
    const o = overlapsOf([
      { id: "1", folder: "/c/api", project: "github.com/sam/api", changed: ["src/a.ts", "src/b.ts"] },
      { id: "2", folder: "/c/api", project: "github.com/sam/api", changed: ["src/a.ts", "src/b.ts"] },
      { id: "3", folder: "/c/api-auth", project: "github.com/sam/api", changed: ["src/b.ts", "src/c.ts"] },
      { id: "4", folder: "/c/web", project: "github.com/sam/web", changed: ["src/b.ts"] },
      { id: "5", folder: "", project: "", changed: [] },
    ]);
    expect(o).toEqual([
      { kind: "same-folder", folder: "/c/api", agents: ["1", "2"], files: ["src/a.ts", "src/b.ts"] },
      { kind: "same-files", project: "github.com/sam/api", agents: ["1", "2", "3"], files: ["src/b.ts"] },
    ]);
  });
  it("says nothing when the folders' changes don't meet", () => {
    expect(overlapsOf([
      { id: "1", folder: "/c/api", project: "p", changed: ["a"] },
      { id: "2", folder: "/c/api-2", project: "p", changed: ["b"] },
    ])).toEqual([]);
  });
});

describe("words", () => {
  const agents = [{ id: "1", name: "Claude Code" }, { id: "2", name: "Codex" }, { id: "3", name: "Claude Code" }];
  it("titles and ledes", () => {
    expect(agentsTitle(0)).toBe("No agents running");
    expect(agentsTitle(1)).toBe("1 agent at work");
    expect(agentsTitle(3)).toBe("3 agents at work");
    expect(agentsLede(agents.slice(0, 2), [{ kind: "same-files", agents: ["1", "2"], files: ["src/auth/session.ts"] }], 0)).toBe("Claude Code and Codex both changed src/auth/session.ts.");
    expect(agentsLede(agents, [{ kind: "same-folder", agents: ["1", "3"], files: [] }], 2)).toBe("Two Claude Code sessions work in the same folder, so their changes mix. 2 keys saved in agent settings.");
    expect(agentsLede(agents.slice(0, 2), [], 0)).toBe("Each works on its own files. None of them changed the same file.");
    expect(agentsLede(agents.slice(0, 1), [], 1)).toBe("Nothing else is working on its files. 1 key saved in agent settings.");
  });
});

/* ---- keys in settings ---- */

describe("keys in settings files", () => {
  const settings = JSON.stringify({
    permissions: {
      allow: [
        "Bash(npm run test:*)",
        `Bash(curl -H "x-api-key: ${ANT}" https://api.anthropic.com/v1/messages)`,
        "Bash(PORT=3001 npm run dev)",
        `Bash(git push https://sam:${GH}@github.com/sam/api.git)`,
      ],
    },
    env: { GITHUB_TOKEN: GH, NODE_ENV: "production", API_BASE: "https://api.example.com/v1" },
    cachedFeatureFlags: { nudge: { impressionKey: "a8f3e2d1c0b9" } },
    impressionKey: "a8f3e2d1c0b9",
  }, null, 2) + "\n";

  it("finds saved approvals and env values that hold a key, never anything else", () => {
    const keys = keysInJson(settings)!;
    expect(keys.map((k) => [k.at, k.where, k.kinds[0]])).toEqual([
      ["permissions.allow[1]", "approval", "anthropic-key"],
      ["permissions.allow[3]", "approval", "github-token"],
      ["env.GITHUB_TOKEN", "env", "github-token"],
    ]);
    // what is shown has the kind where the key was
    expect(keys[0]!.shown).toBe('Bash(curl -H "x-api-key: [Anthropic key]" https://api.anthropic.com/v1/messages)');
    for (const k of keys) expect(k.shown).not.toContain(ANT.slice(8, 20)), expect(k.shown).not.toContain(GH.slice(4, 16));
    expect(keys[0]!.raw).toContain(ANT);
    expect(keysInJson("{not json")).toBeNull();
  });

  it("reads TOML and rules files line by line", () => {
    const toml = ['model = "gpt-5"', "[mcp_servers.github.env]", 'SERVICE_KEY = "abc123def456ghi789"', "PORT=3001", "[mcp_servers.other]", 'sort_key = "x"', 'service_key = "abc123def456ghi789"', `bearer = "Bearer ${BEARER}"`, `api_key = "${GH}"`].join("\n");
    // in an env table any secret-looking name; elsewhere only a value that is a key, or a name that says so
    expect(keysInLines(toml).map((k) => [k.at, k.kinds[0]])).toEqual([["line 3", "env"], ["line 8", "bearer"], ["line 9", "github-token"]]);
    const rules = `prefix_rule(pattern = ["curl", "-H", "Authorization: Bearer ${BEARER}"], decision = "allow")\n`;
    const r = keysInFile(".codex/rules/default.rules", rules);
    expect(r.map((k) => [k.at, k.where, k.kinds[0]])).toEqual([["line 1", "approval", "bearer"]]);
  });

  it("takes one saved approval out, keeping the file's own layout", () => {
    const keys = keysInJson(settings)!;
    const next = withoutApproval(settings, keys[0]!.at, keys[0]!.raw)!;
    expect(next.endsWith("}\n")).toBe(true);
    expect(next).toContain('\n  "permissions": {');
    expect(JSON.parse(next).permissions.allow).toEqual(["Bash(npm run test:*)", "Bash(PORT=3001 npm run dev)", `Bash(git push https://sam:${GH}@github.com/sam/api.git)`]);
    // not there any more (the file changed), or not an approval: nothing
    expect(withoutApproval(next, keys[0]!.at, keys[0]!.raw)).toBeNull();
    expect(withoutApproval(settings, "env.GITHUB_TOKEN", GH)).toBeNull();
    // ~/.claude.json keys its projects by path, dots and all
    const claudeJson = JSON.stringify({ projects: { "/Users/sam/code/api.v2": { allowedTools: [`Bash(curl -H "Authorization: Bearer ${BEARER}" x)`] } } });
    const k = keysInJson(claudeJson)!;
    expect(k[0]!.where).toBe("approval");
    expect(JSON.parse(withoutApproval(claudeJson, k[0]!.at, k[0]!.raw)!).projects["/Users/sam/code/api.v2"].allowedTools).toEqual([]);
  });

  it("reads Copilot's per-folder approvals, even in the older file without .json, and takes one out by its exact path", () => {
    const rule = `curl -H "Authorization: Bearer ${GH}" https://api.github.com/user`;
    const text = JSON.stringify({ locations: { "/Users/sam/code/api.v2": { tool_approvals: [{ kind: "commands", commandIdentifiers: ["git status", rule] }], allowed_directories: [] } } }, null, 2) + "\n";
    for (const rel of [".copilot/permissions-config.json", ".copilot/permissions-config"]) {
      const found = keysInFile(rel, text);
      expect(found.map((k) => [k.at, k.where, k.kinds[0]])).toEqual([["locations./Users/sam/code/api.v2.tool_approvals[0].commandIdentifiers[1]", "approval", "github-token"]]);
      const out = withoutApproval(text, found[0]!.at, found[0]!.raw, found[0]!.path)!;
      expect(JSON.parse(out)).toEqual({ locations: { "/Users/sam/code/api.v2": { tool_approvals: [{ kind: "commands", commandIdentifiers: ["git status"] }], allowed_directories: [] } } });
      expect(out.endsWith("\n")).toBe(true);
    }
  });

  it("reads Gemini's auto-saved rules and Codex's network rules as approvals", () => {
    const toml = ['[[rule]]', 'toolName = "run_shell_command"', `commandPrefix = ["curl -H 'Authorization: Bearer ${GH}'"]`, 'decision = "allow"', "", "[[rule]]", 'toolName = "run_shell_command"', 'commandPrefix = ["git"]'].join("\n");
    expect(keysInFile(".gemini/policies/auto-saved.toml", toml).map((k) => [k.at, k.where])).toEqual([["line 3", "approval"]]);
    const rules = `prefix_rule(pattern=["git", "status"], decision="allow")\nnetwork_rule(host="api.example.com", protocol="https", decision="allow", justification="git push https://sam:${GH}@github.com/sam/api.git")\n`;
    expect(keysInLines(rules).map((k) => [k.at, k.where])).toEqual([["line 2", "approval"]]);
  });

  it("never shows any part of a value its setting's name says is secret, and never a second line", () => {
    const pgp = ["-----BEGIN PGP PRIVATE KEY BLOCK-----", "", "lQOYBFxxxxSECRETBODYxxxxAAAAAAAAAAAAAAAAAAAAAAAAAAA", "AbCdEfSECRETBODYgHiJkLmNoPqRsTuVwXyZ0123456789", "-----END PGP PRIVATE KEY BLOCK-----"].join("\n");
    const text = JSON.stringify({
      env: { GPG_PRIVATE_KEY: pgp },
      mcpServers: { api: { headers: { "X-Api-Key": "abc123;restOfSecretValue" } } },
      permissions: { allow: [`Bash(cat <<EOF\nfirst line\nAuthorization: Bearer ${BEARER}\nEOF)`] },
    }, null, 2);
    const keys = keysInJson(text)!;
    expect(keys.map((k) => k.at)).toEqual(["env.GPG_PRIVATE_KEY", "mcpServers.api.headers.X-Api-Key", "permissions.allow[0]"]);
    expect(keys[0]!.shown).toBe("[secret]");
    expect(keys[1]!.shown).toBe("[secret]");
    // a key on a later line of a command: the card shows its first line, and that it goes on
    expect(keys[2]!.shown).toBe("Bash(cat <<EOF …");
    for (const k of keys) expect(k.shown).not.toMatch(/SECRETBODY|restOfSecretValue|first line|lQOYB/);
  });

  it("leaves a key in a deny or ask rule where it is: taking that out would let the agent do more", () => {
    const rule = `Bash(curl -H "Authorization: Bearer ${BEARER}" https://api.example.com)`;
    const text = JSON.stringify({ permissions: { allow: ["Bash(curl:*)"], deny: [rule], ask: [rule] }, tools: { exclude: [rule], core: [rule], allowed: [rule] } }, null, 2);
    const keys = keysInJson(text)!;
    expect(keys.map((k) => [k.at, k.where])).toEqual([
      ["permissions.deny[0]", "setting"],
      ["permissions.ask[0]", "setting"],
      ["tools.exclude[0]", "setting"],
      ["tools.core[0]", "setting"],
      ["tools.allowed[0]", "approval"],
    ]);
    for (const k of keys.slice(0, 4)) expect(withoutApproval(text, k.at, k.raw, k.path)).toBeNull();
    // Codex's rules say on the line whether they allow
    const rules = `prefix_rule(pattern=["curl", "-H", "Authorization: Bearer ${BEARER}"], decision="forbidden")\nprefix_rule(pattern=["curl", "-H", "Authorization: Bearer ${BEARER}"], decision="allow")\n`;
    expect(keysInLines(rules).map((k) => k.where)).toEqual(["setting", "approval"]);
  });

  it("takes out only that entry: every other byte of the file stays as it was", () => {
    const rule = `Bash(curl -H "Authorization: Bearer ${BEARER}" x)`;
    // a number JSON.parse would round, a 1.0, a repeated key, CRLF line ends, tabs, a key order of its own
    const text = `{\r\n\t"zz": 12345678901234567890,\r\n\t"ratio": 1.0,\r\n\t"dup": 1,\r\n\t"dup": 2,\r\n\t"permissions": {\r\n\t\t"allow": [\r\n\t\t\t"Bash(ls)",\r\n\t\t\t${JSON.stringify(rule)},\r\n\t\t\t"Bash(pwd)"\r\n\t\t]\r\n\t}\r\n}\r\n`;
    const [k] = keysInJson(text)!;
    expect(withoutApproval(text, k!.at, k!.raw, k!.path)).toBe(text.replace(`\t\t\t${JSON.stringify(rule)},\r\n`, ""));
    // the last entry takes the comma before it; the only entry leaves []
    const last = `{"permissions": {"allow": ["Bash(ls)", ${JSON.stringify(rule)}]}}`;
    expect(withoutApproval(last, "permissions.allow[1]", rule)).toBe(`{"permissions": {"allow": ["Bash(ls)"]}}`);
    const only = `{\n  "permissions": {\n    "allow": [\n      ${JSON.stringify(rule)}\n    ]\n  }\n}\n`;
    expect(withoutApproval(only, "permissions.allow[0]", rule)).toBe(`{\n  "permissions": {\n    "allow": []\n  }\n}\n`);
    // a string with brackets, commas and escaped quotes in it doesn't throw the reading off
    const tricky = `{"permissions": {"allow": ["Bash(echo \\"[a, b]\\" })", ${JSON.stringify(rule)}, "Bash(ls)"]}}`;
    expect(JSON.parse(withoutApproval(tricky, "permissions.allow[1]", rule)!).permissions.allow).toEqual(['Bash(echo "[a, b]" })', "Bash(ls)"]);
  });

  it("knows where each kind is replaced, and only those", () => {
    expect(pageFor("anthropic-key")?.site).toBe("Anthropic");
    expect(pageFor("api-key", "sk-proj-abc")?.site).toBe("OpenAI");
    expect(pageFor("api-key", "sk-abc")).toBeNull();
    expect(pageFor("bearer")).toBeNull();
    expect(shownKey("a [redacted:github-token] b")).toBe("a [GitHub token] b");
  });
});

/* ---- the machine ---- */

let sb: Sandbox;
const pids: number[] = [];
beforeAll(() => { sb = sandbox(); });
afterAll(() => { for (const p of pids) try { process.kill(p, "SIGKILL"); } catch { /* gone */ } });

/** A stand-in agent: a script named like the agent's program, run by node in `cwd`. Waits until ps shows it. */
async function fakeAgent(name: string, cwd: string): Promise<{ pid: number; kill: () => void }> {
  const bin = path.join(sb.base, "bin", `${name}-${pids.length}`, name);
  write(bin, "setInterval(() => {}, 1000);\n");
  // started by a shell that exits at once, so nothing above it is an agent (this test may itself
  // run under one, and an agent inside an agent of its own kind is that agent)
  const pid = Number(sh(cwd, "sh", "-c", `"$0" "$1" >/dev/null 2>&1 </dev/null & echo $!`, process.execPath, bin));
  pids.push(pid);
  for (let i = 0; i < 50; i++) {
    const out = (() => { try { return sh(sb.base, "ps", "-o", "command=", "-p", String(pid)); } catch { return ""; } })();
    if (out.includes(bin)) return { pid, kill: () => { try { process.kill(pid); } catch { /* gone */ } } };
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("the stand-in agent didn't start");
}

describe("pageOfSite", () => {
  it("opens only the pages wat knows, by the name agent_keys gives", () => {
    expect(pageOfSite("Anthropic")?.url).toBe("https://console.anthropic.com/settings/keys");
    expect(pageOfSite("OpenAI")?.url).toBe("https://platform.openai.com/api-keys");
    expect(pageOfSite("GitHub")?.url).toBe("https://github.com/settings/tokens");
    expect(pageOfSite("evil.example")).toBeNull();
  });
});

describe("folderWork", () => {
  it("counts changes from where the branch left main, in a worktree too", async () => {
    const repo = makeRepo(sb.root, "api");
    commit(repo, "src/a.ts", "a\n", "a");
    const wt = path.join(sb.root, "api-auth");
    sh(repo, "git", "worktree", "add", "-q", "-b", "fix/session", wt);
    commit(wt, "src/session.ts", "1\n", "session");
    write(path.join(wt, "src/a.ts"), "a changed\n");
    write(path.join(wt, "notes.md"), "new\n");
    const w = (await folderWork(path.join(wt, "src")))!;
    expect(w.folder).toBe(wt);
    expect(w.linked).toBe(true);
    expect(w.branch).toBe("fix/session");
    expect(w.base).toBe("main");
    expect(w.ahead).toBe(1);
    expect(w.changed).toEqual(["notes.md", "src/a.ts", "src/session.ts"]);
    expect(w.uncommitted).toBe(2);
    expect(w.uncommittedFiles.sort()).toEqual(["notes.md", "src/a.ts"]);
    expect(Date.parse(w.lastWriteAt)).toBeGreaterThan(Date.now() - 60_000);
    const main = (await folderWork(repo))!;
    expect(main.linked).toBe(false);
    // the main folder on main with no upstream: only what isn't committed counts
    expect(main.base).toBe("");
    expect(main.changed).toEqual([]);
    // one project: the worktree and the main folder share git's folder
    expect(main.project).toBe(w.project);
    expect(await folderWork(sb.home)).toBeNull();
  });

  it("names a project by its remote, without who or how", () => {
    expect(projectOfUrl("git@github.com:Sam/api.git")).toBe("github.com/sam/api");
    expect(projectOfUrl(`https://sam:${GH}@github.com/sam/api`)).toBe("github.com/sam/api");
    expect(projectOfUrl("file:///tmp/x")).toBe("");
    expect(statusFiles(" M a\0R  new\0old\0?? b\0")).toEqual(["a", "new", "b"]);
  });
});

describe("agentsList", () => {
  it("finds the agents, where they work and the file two of them both changed", async () => {
    const repo = makeRepo(sb.root, "shop");
    commit(repo, "src/cart.ts", "1\n", "cart");
    const wt = path.join(sb.root, "shop-checkout");
    sh(repo, "git", "worktree", "add", "-q", "-b", "checkout", wt);
    write(path.join(repo, "src/cart.ts"), "main edit\n");
    write(path.join(wt, "src/cart.ts"), "worktree edit\n");
    const a = await fakeAgent("claude", repo);
    const b = await fakeAgent("codex", wt);
    // the guard asked about a Claude Code command in the repo, and a Codex one in the repo too
    // (not in the worktree, whose folder only starts with the repo's name)
    await recordGuard({ agent: "claude", cwd: path.join(repo, "src"), command: "git push --force origin main", end: "safe" }, sb.home);
    await recordGuard({ agent: "codex", cwd: repo, command: "rm -rf src", end: "denied" }, sb.home);
    const out = await agentsList(sb.home);
    const mine = out.agents.filter((x) => x.pid === a.pid || x.pid === b.pid);
    expect(mine.map((x) => x.kind).sort()).toEqual(["claude", "codex"]);
    const claude = mine.find((x) => x.kind === "claude")!;
    expect(claude).toMatchObject({ name: "Claude Code", cwd: repo, folder: "~/code/shop", repo, repoName: "shop", branch: "main", linked: false, uncommitted: 1, uncommittedFiles: ["src/cart.ts"] });
    expect(claude.guard).toMatchObject({ asked: 1, stopped: 1, allowed: 0, handedBack: 0, last: { command: "git push --force origin main", end: "safe" } });
    const codex = mine.find((x) => x.kind === "codex")!;
    expect(codex).toMatchObject({ name: "Codex", repo: wt, repoName: "shop-checkout", branch: "checkout", base: "main", linked: true, changed: ["src/cart.ts"] });
    expect(codex.guard).toBeNull();
    expect(codex.rssBytes).toBeGreaterThan(1_000_000);
    const overlap = out.overlaps.find((o) => o.agents.includes(String(a.pid)) && o.agents.includes(String(b.pid)))!;
    expect(overlap).toMatchObject({ kind: "same-files", files: ["src/cart.ts"], count: 1, where: "shop" });
    // the contract's shape, as a screen gets it
    expect(TOOLS.agents_list.output.safeParse(out).success).toBe(true);
    // a second agent in the same folder: their changes mix
    const c = await fakeAgent("gemini", repo);
    const again = await agentsList(sb.home);
    const same = again.overlaps.find((o) => o.kind === "same-folder" && o.agents.includes(String(c.pid)))!;
    expect(same.agents).toContain(String(a.pid));
    expect(same.where).toBe("~/code/shop");
    for (const k of [a, b, c]) k.kill();
  });
});

describe("agentKeys", () => {
  it("finds keys in agent settings and says where git has them", async () => {
    const remote = path.join(sb.base, "remote.git");
    sh(sb.base, "git", "init", "-q", "--bare", "-b", "main", remote);
    const repo = makeRepo(sb.root, "keys");
    sh(repo, "git", "remote", "add", "origin", remote);
    sh(repo, "git", "push", "-q", "-u", "origin", "main");
    const file = path.join(repo, ".claude/settings.local.json");
    const pushedRule = `Bash(curl -H "x-api-key: ${ANT}" https://api.anthropic.com/v1/messages)`;
    write(file, JSON.stringify({ permissions: { allow: ["Bash(ls)", pushedRule] } }, null, 2) + "\n");
    let k = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo);
    expect(k.map((x) => [x.git, x.kind, x.at])).toEqual([["unignored", "anthropic-key", "permissions.allow[1]"]]);
    expect(k[0]!.gitWords).toBe("git doesn't ignore this file: a git add . would commit it.");
    expect(k[0]).toMatchObject({ agent: "claude", name: "Claude Code", shown: "~/code/keys/.claude/settings.local.json", rel: ".claude/settings.local.json", removable: true, site: "Anthropic", what: "an Anthropic API key" });
    expect(JSON.stringify(k)).not.toContain(ANT);

    // committed, then pushed
    sh(repo, "git", "add", "-A");
    sh(repo, "git", "commit", "-q", "-m", "settings");
    k = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo);
    expect(k[0]!.git).toBe("committed");
    sh(repo, "git", "push", "-q");
    k = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo);
    expect(k[0]!.git).toBe("pushed");
    expect(k[0]!.remote).toBe("origin/main");
    expect(k[0]!.gitWords).toMatch(/^It is in a commit on origin\/main \([0-9a-f]{7}\): it has left this machine\. Replace it\.$/);

    // a new rule, the file still tracked: the next commit takes it
    const rules = JSON.parse(readFileSync(file, "utf8"));
    rules.permissions.allow.push(`Bash(gh api -H "Authorization: Bearer ${BEARER}" /user)`);
    writeFileSync(file, JSON.stringify(rules, null, 2) + "\n");
    k = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo);
    expect(k.map((x) => x.git)).toEqual(["pushed", "tracked"]);
    expect(k[1]!.site).toBe("");

    // ignored, untracked: stays here
    const other = makeRepo(sb.root, "ignored");
    write(path.join(other, ".gitignore"), ".claude/settings.local.json\n");
    write(path.join(other, ".claude/settings.local.json"), JSON.stringify({ permissions: { allow: [pushedRule] } }));
    write(path.join(other, ".mcp.json"), JSON.stringify({ mcpServers: { github: { command: "x", env: { GITHUB_PERSONAL_ACCESS_TOKEN: GH } } } }));
    const ko = (await agentKeys(sb.home)).keys.filter((x) => x.repo === other);
    expect(ko.map((x) => [x.rel, x.git, x.where])).toEqual([[".mcp.json", "unignored", "env"], [".claude/settings.local.json", "ignored", "approval"]]);
    expect(ko[0]!.removable).toBe(false);

    // your own settings: counted, not listed
    write(path.join(sb.home, ".claude/settings.json"), JSON.stringify({ env: { ANTHROPIC_API_KEY: ANT } }));
    const all = await agentKeys(sb.home);
    expect(all.elsewhere).toBe(1);
    expect(all.keys.some((x) => x.file.startsWith(path.join(sb.home, ".claude")))).toBe(false);
    expect(TOOLS.agent_keys.output.safeParse(all).success).toBe(true);
  });

  it("finds approvals saved deeper in a repo, and lists a tracked key once however many worktrees have it", async () => {
    const repo = makeRepo(sb.root, "deep");
    // Claude Code before 2.1.211 saved approvals in the folder it was started in
    write(path.join(repo, "packages/web/.claude/settings.local.json"), JSON.stringify({ permissions: { allow: [`Bash(curl -H "x-api-key: ${ANT}" https://api.anthropic.com/v1/models)`] } }));
    // and git ignores what it ignores, however deep
    write(path.join(repo, "vendor/.gitignore"), "*\n");
    write(path.join(repo, "vendor/lib/.claude/settings.local.json"), JSON.stringify({ permissions: { allow: [`Bash(curl -H "x-api-key: ${ANT}" https://x)`] } }));
    write(path.join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { gh: { command: "x", env: { GITHUB_TOKEN: GH } } } }));
    sh(repo, "git", "add", ".mcp.json");
    sh(repo, "git", "commit", "-q", "-m", "mcp");
    sh(repo, "git", "worktree", "add", "-q", "-b", "side", path.join(sb.root, "deep-side"));
    const k = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo || x.repo === path.join(sb.root, "deep-side"));
    expect(k.map((x) => [path.basename(x.repo), x.rel, x.git]).sort()).toEqual([
      ["deep", ".mcp.json", "committed"],
      ["deep", "packages/web/.claude/settings.local.json", "unignored"],
    ]);
    // and it can be taken out where it is
    const deep = k.find((x) => x.rel.startsWith("packages/"))!;
    expect(deep.removable).toBe(true);
    expect(await agentKeyRemove({ file: deep.file, id: deep.id }, sb.home)).toMatchObject({ ok: true });
  });

  it("reads Copilot's, Gemini's and Grok Build's saved approvals in the home folder", async () => {
    write(path.join(sb.home, ".copilot/permissions-config.json"), JSON.stringify({ locations: { [path.join(sb.root, "x")]: { tool_approvals: [{ kind: "commands", commandIdentifiers: [`curl -H "Authorization: Bearer ${GH}" https://api.github.com`] }] } } }));
    write(path.join(sb.home, ".gemini/policies/auto-saved.toml"), `[[rule]]\ntoolName = "run_shell_command"\ncommandPrefix = ["git push https://sam:${GH}@github.com/sam/api.git"]\ndecision = "allow"\n`);
    write(path.join(sb.home, ".grok/sessions/%2FUsers%2Fsam%2Fcode%2Fapi/permission.toml"), `allow = ["Bash(git push https://sam:${GH}@github.com/sam/api.git)"]\n`);
    write(path.join(sb.home, ".grok/sessions/%2FUsers%2Fsam%2Fcode%2Fapi/notes.toml"), `token = "${GH}"\n`);
    const before = (await agentKeys(sb.home)).elsewhere;
    // none of these is in a repo: counted as your own, never listed
    expect(before).toBeGreaterThanOrEqual(3);
    const { rmSync } = await import("node:fs");
    rmSync(path.join(sb.home, ".grok"), { recursive: true });
    expect((await agentKeys(sb.home)).elsewhere).toBe(before - 1);
    rmSync(path.join(sb.home, ".copilot"), { recursive: true });
    rmSync(path.join(sb.home, ".gemini"), { recursive: true });
  });

  it("changes nothing when the agent saves an approval while wat is taking the key out", async () => {
    const repo = makeRepo(sb.root, "remove-race");
    const file = path.join(repo, ".claude/settings.local.json");
    const rule = `Bash(curl -H "x-api-key: ${ANT}" https://api.anthropic.com)`;
    const before = JSON.stringify({ permissions: { allow: ["Bash(ls)", rule] } }, null, 2) + "\n";
    write(file, before);
    const approval = (await agentKeys(sb.home)).keys.find((x) => x.repo === repo && x.where === "approval")!;
    // the agent writes its file just as wat writes the new one beside it
    const meanwhile = before.replace('"Bash(ls)"', '"Bash(ls)",\n      "Bash(npm test)"');
    const fsp = (await import("node:fs/promises")).default;
    const real = fsp.writeFile.bind(fsp);
    const spy = vi.spyOn(fsp, "writeFile").mockImplementation(async (...a: Parameters<typeof fsp.writeFile>) => {
      await real(...a);
      if (String(a[0]).includes(".wat-")) await real(file, meanwhile);
    });
    try {
      expect(await agentKeyRemove({ file, id: approval.id }, sb.home)).toMatchObject({ ok: false, message: expect.stringContaining("changed while wat was taking the key out") });
    } finally {
      spy.mockRestore();
    }
    // the agent's new approval is there, and the key with it: wat replaced nothing, left no temp file
    expect(readFileSync(file, "utf8")).toBe(meanwhile);
    expect(readdirSync(path.dirname(file))).toEqual(["settings.local.json"]);
  });

  it("takes a saved approval out, keeps a copy, and puts it back", async () => {
    const repo = makeRepo(sb.root, "remove");
    const file = path.join(repo, ".claude/settings.local.json");
    const rule = `Bash(curl -H "x-api-key: ${ANT}" https://api.anthropic.com)`;
    const before = JSON.stringify({ permissions: { allow: ["Bash(ls)", rule] }, env: { GITHUB_TOKEN: GH } }, null, 2) + "\n";
    write(file, before);
    chmodSync(file, 0o640);
    const keys = (await agentKeys(sb.home)).keys.filter((x) => x.repo === repo);
    const approval = keys.find((x) => x.where === "approval")!;
    const env = keys.find((x) => x.where === "env")!;
    expect(approval.id).toBe(keyId(file, "permissions.allow[1]", rule));

    const tools = createGuardedNodeTools();
    // an env value is part of what the agent needs: not taken out
    expect(await tools.agent_key_remove!({ file, id: env.id })).toMatchObject({ ok: false });
    // not an agent settings file wat reads
    write(path.join(repo, "other.json"), "{}");
    expect(await agentKeyRemove({ file: path.join(repo, "other.json"), id: approval.id }, sb.home)).toMatchObject({ ok: false });
    await expect(tools.agent_key_remove!({ file, id: "nothex" })).rejects.toThrow(/invalid arguments/);

    const r = await agentKeyRemove({ file, id: approval.id }, sb.home);
    expect(r.ok).toBe(true);
    const after = readFileSync(file, "utf8");
    expect(JSON.parse(after).permissions.allow).toEqual(["Bash(ls)"]);
    expect(after).not.toContain(ANT);
    expect((await import("node:fs")).statSync(file).mode & 0o777).toBe(0o640);
    // the same id again: it isn't there any more
    expect(await agentKeyRemove({ file, id: approval.id }, sb.home)).toMatchObject({ ok: false, message: expect.stringContaining("any more") });

    const { inverseOf } = await import("../src/node/inverse.ts");
    const inv = inverseOf(r) as { kind: string; path: string; backup: string; after: string };
    expect(inv.kind).toBe("file-text");
    expect(readFileSync(inv.backup, "utf8")).toBe(before);
    expect((await import("node:fs")).statSync(inv.backup).mode & 0o777).toBe(0o600);
    expect(await restoreText(inv, sb.home, true)).toEqual({ ok: true, message: "" });
    expect(await restoreText(inv, sb.home)).toMatchObject({ ok: true });
    expect(readFileSync(file, "utf8")).toBe(before);
    // now the file isn't what wat wrote: undo leaves it
    expect(await restoreText(inv, sb.home)).toMatchObject({ ok: false, message: expect.stringContaining("changed since") });
    // a copy from anywhere else isn't wat's
    expect(await restoreText({ ...inv, backup: file }, sb.home)).toMatchObject({ ok: false });
  });
});

describe("workSave", () => {
  it("copies uncommitted work to a new branch and changes nothing the agent sees", async () => {
    const repo = makeRepo(sb.root, "save");
    commit(repo, "src/a.ts", "a\n", "a");
    write(path.join(repo, "src/a.ts"), "a, unstaged\n");
    write(path.join(repo, "src/b.ts"), "b, staged\n");
    sh(repo, "git", "add", "src/b.ts");
    write(path.join(repo, "src/c.ts"), "c, new\n");
    write(path.join(repo, ".gitignore"), "dist/\n");
    write(path.join(repo, "dist/out.js"), "ignored\n");
    const look = () => [sh(repo, "git", "status", "--porcelain=v1", "--untracked-files=all"), sh(repo, "git", "rev-parse", "HEAD"), sh(repo, "git", "write-tree"), sh(repo, "git", "branch", "--show-current")];
    const was = look();
    const r = await createGuardedNodeTools().work_save!({ path: repo, agent: "Claude Code" }) as Awaited<ReturnType<typeof workSave>>;
    expect(r.ok).toBe(true);
    expect(r.branch).toMatch(/^wat\/saved\/claude-code-\d{8}-\d{6}$/);
    expect(r.files).toBe(4);
    expect(look()).toEqual(was);
    // the branch has every change and new file, nothing ignored, on top of HEAD
    expect(sh(repo, "git", "show", `${r.branch}:src/a.ts`)).toBe("a, unstaged");
    expect(sh(repo, "git", "show", `${r.branch}:src/b.ts`)).toBe("b, staged");
    expect(sh(repo, "git", "show", `${r.branch}:src/c.ts`)).toBe("c, new");
    expect(sh(repo, "git", "ls-tree", "-r", "--name-only", r.branch)).not.toContain("dist/out.js");
    expect(sh(repo, "git", "rev-parse", `${r.branch}^`)).toBe(was[1]);
    // twice in the same second: a new name, never the old branch moved
    const again = await workSave({ path: repo, agent: "Claude Code" }, sb.home);
    expect(again.ok).toBe(true);
    expect(again.branch).not.toBe(r.branch);
    expect(sh(repo, "git", "rev-parse", r.branch).startsWith(r.sha)).toBe(true);
    // nothing to save, and a repo outside the code roots
    const clean = makeRepo(sb.root, "clean");
    expect(await workSave({ path: clean }, sb.home)).toMatchObject({ ok: false });
    const outside = makeRepo(sb.base, "outside");
    write(path.join(outside, "x"), "1");
    await expect(workSave({ path: outside }, sb.home)).rejects.toThrow(/outside the configured code roots/);
    expect(savedBranchName("Gemini CLI", new Date(2026, 11, 15, 9, 5, 7))).toBe("wat/saved/gemini-cli-20261215-090507");
    expect(existsSync(path.join(repo, ".git", "index.lock"))).toBe(false);
  });

  it("copies exactly the files git status lists: never one it hides on purpose, a rename and a deletion as they are", async () => {
    const repo = makeRepo(sb.root, "save-hidden");
    commit(repo, "db.yml", "db: example\n", "db");
    commit(repo, "local.env", "TOKEN=example\n", "env");
    commit(repo, "old-name.ts", "renamed\n", "old");
    commit(repo, "gone.ts", "deleted\n", "gone");
    commit(repo, "a.txt", "a\n", "a");
    // local config someone hides from git on purpose, often with a password in it
    sh(repo, "git", "update-index", "--skip-worktree", "db.yml");
    sh(repo, "git", "update-index", "--assume-unchanged", "local.env");
    write(path.join(repo, "db.yml"), "db: local-password\n");
    write(path.join(repo, "local.env"), "TOKEN=local-secret\n");
    // the agent's own work: a change, a rename, a deletion, a new file whose name is a glob
    write(path.join(repo, "a.txt"), "a, changed\n");
    sh(repo, "git", "mv", "old-name.ts", "new-name.ts");
    sh(repo, "git", "rm", "-q", "gone.ts");
    write(path.join(repo, "[x].ts"), "brackets\n");
    write(path.join(repo, "x.ts"), "not asked for\n");
    sh(repo, "git", "update-index", "--add", "x.ts");
    sh(repo, "git", "rm", "-q", "--cached", "x.ts");
    const status = sh(repo, "git", "status", "--porcelain=v1", "--untracked-files=all");
    expect(status).not.toMatch(/db\.yml|local\.env/);
    const r = await workSave({ path: repo, agent: "Codex" }, sb.home);
    expect(r.ok).toBe(true);
    const tree = sh(repo, "git", "ls-tree", "-r", "--name-only", r.branch).split("\n");
    // what was asked about is what was copied
    expect(sh(repo, "git", "show", `${r.branch}:a.txt`)).toBe("a, changed");
    expect(tree).toContain("new-name.ts");
    expect(tree).not.toContain("old-name.ts");
    expect(tree).not.toContain("gone.ts");
    expect(sh(repo, "git", "show", `${r.branch}:[x].ts`)).toBe("brackets");
    expect(r.files).toBe(status.split("\n").length);
    // and the hidden files are on the branch as HEAD has them, not as the folder does
    expect(sh(repo, "git", "show", `${r.branch}:db.yml`)).toBe("db: example");
    expect(sh(repo, "git", "show", `${r.branch}:local.env`)).toBe("TOKEN=example");
    // the agent's own staging still hides them
    expect(sh(repo, "git", "ls-files", "-v", "db.yml", "local.env")).toBe("S db.yml\nh local.env");
  });
});
