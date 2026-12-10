/**
 * ACP agents wat knows how to start. Detection is a PATH lookup plus a few common install
 * folders (a Finder-launched app gets a bare PATH): nothing is downloaded and nothing runs.
 * Login state here is only a hint from files existing; the agent's own auth/status (see
 * acp.ts probe) is the real answer when it offers one.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Login = "signed-in" | "signed-out" | "unknown";

export type AgentSpec = {
  id: string;
  name: string;
  /** executables to look for, first found wins, with the arguments that start ACP on stdio */
  bins: { bin: string; args: string[] }[];
  /** a second spelling of the ACP flag, tried once when the first makes the agent quit (older releases) */
  altArgs?: string[];
  /** what to do when it is not signed in */
  signIn: string;
  /** files whose presence means a login or key exists; contents are never read */
  loginFiles?: (home: string, env: NodeJS.ProcessEnv) => string[];
  loginEnv?: string[];
  /** session/new _meta the agent understands: used only to switch its own tools off */
  meta?: Record<string, unknown>;
  install: string;
};

export const AGENTS: readonly AgentSpec[] = [
  {
    id: "claude", name: "Claude Code",
    bins: [{ bin: "claude-agent-acp", args: [] }, { bin: "claude-code-acp", args: [] }],
    signIn: "Run `claude` in a terminal and sign in, then try again.",
    loginFiles: (h, env) => [path.join(env.CLAUDE_CONFIG_DIR || path.join(h, ".claude"), ".credentials.json")],
    loginEnv: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
    // Claude Code's built-in tools (Read, Bash, …) off: here it only writes the screen.
    meta: { disableBuiltInTools: true, claudeCode: { options: { tools: [] } } },
    install: "npm i -g @agentclientprotocol/claude-agent-acp",
  },
  {
    id: "codex", name: "Codex",
    bins: [{ bin: "codex-acp", args: [] }],
    signIn: "Run `codex login` in a terminal, then try again.",
    loginFiles: (h, env) => [path.join(env.CODEX_HOME || path.join(h, ".codex"), "auth.json")],
    loginEnv: ["CODEX_API_KEY", "OPENAI_API_KEY"],
    install: "npm i -g @agentclientprotocol/codex-acp",
  },
  {
    id: "gemini", name: "Gemini CLI",
    bins: [{ bin: "gemini", args: ["--acp"] }], altArgs: ["--experimental-acp"],
    signIn: "Run `gemini` in a terminal and sign in, then try again.",
    loginFiles: (h) => [path.join(h, ".gemini", "oauth_creds.json")],
    loginEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    install: "npm i -g @google/gemini-cli",
  },
  {
    id: "opencode", name: "OpenCode",
    bins: [{ bin: "opencode", args: ["acp"] }],
    signIn: "Run `opencode auth login` in a terminal, then try again.",
    loginFiles: (h, env) => [path.join(env.XDG_DATA_HOME || path.join(h, ".local", "share"), "opencode", "auth.json")],
    install: "npm i -g opencode-ai",
  },
  {
    id: "goose", name: "goose",
    bins: [{ bin: "goose", args: ["acp"] }],
    signIn: "Run `goose configure` in a terminal, then try again.",
    loginFiles: (h, env) => [path.join(env.XDG_CONFIG_HOME || path.join(h, ".config"), "goose", "config.yaml")],
    install: "brew install block-goose-cli",
  },
  {
    id: "qwen", name: "Qwen Code",
    bins: [{ bin: "qwen", args: ["--acp"] }], altArgs: ["--experimental-acp"],
    signIn: "Run `qwen` in a terminal and sign in, then try again.",
    loginFiles: (h) => [path.join(h, ".qwen", "oauth_creds.json")],
    install: "npm i -g @qwen-code/qwen-code",
  },
  { id: "copilot", name: "GitHub Copilot", bins: [{ bin: "copilot", args: ["--acp"] }], signIn: "Run `copilot` in a terminal and sign in with /login, then try again.", install: "npm i -g @github/copilot" },
  { id: "cursor", name: "Cursor", bins: [{ bin: "cursor-agent", args: ["acp"] }], signIn: "Run `cursor-agent login` in a terminal, then try again.", install: "curl https://cursor.com/install -fsS | bash" },
  { id: "kimi", name: "Kimi", bins: [{ bin: "kimi", args: ["acp"] }], signIn: "Run `kimi` in a terminal and sign in, then try again.", install: "uv tool install kimi-cli" },
  { id: "kiro", name: "Kiro", bins: [{ bin: "kiro-cli", args: ["acp"] }], signIn: "Run `kiro-cli login` in a terminal, then try again.", install: "see kiro.dev" },
  { id: "amp", name: "Amp", bins: [{ bin: "amp-acp", args: [] }], signIn: "Run `amp login` in a terminal, then try again.", install: "see github.com/tao12345666333/amp-acp" },
  { id: "vibe", name: "Mistral Vibe", bins: [{ bin: "vibe-acp", args: [] }], signIn: "Run `vibe` in a terminal and set it up, then try again.", install: "uv tool install mistral-vibe" },
  { id: "auggie", name: "Auggie", bins: [{ bin: "auggie", args: ["--acp"] }], signIn: "Run `auggie login` in a terminal, then try again.", install: "npm i -g @augmentcode/auggie" },
  { id: "grok", name: "Grok", bins: [{ bin: "grok", args: ["agent", "stdio"] }], signIn: "Run `grok` in a terminal and sign in, then try again.", install: "npm i -g @xai-official/grok" },
  { id: "kilo", name: "Kilo", bins: [{ bin: "kilo", args: ["acp"] }], signIn: "Run `kilo` in a terminal and sign in, then try again.", install: "npm i -g @kilocode/cli" },
];

export const agentById = (id: string): AgentSpec | undefined => AGENTS.find((a) => a.id === id);

/** Where CLIs usually live, beyond PATH. A GUI app on macOS starts with /usr/bin:/bin:/usr/sbin:/sbin only. */
export function searchDirs(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const dirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  if (process.platform !== "win32") {
    dirs.push(
      "/opt/homebrew/bin", "/usr/local/bin",
      path.join(home, ".local", "bin"), path.join(home, "bin"), path.join(home, ".npm-global", "bin"),
      path.join(home, ".bun", "bin"), path.join(home, ".volta", "bin"), path.join(home, ".cargo", "bin"),
      path.join(home, ".opencode", "bin"), path.join(home, ".deno", "bin"), path.join(home, "Library", "pnpm"),
      path.join(home, ".local", "share", "pnpm"), path.join(home, ".yarn", "bin"),
      path.join(home, ".local", "share", "mise", "shims"), path.join(home, ".asdf", "shims"),
    );
    // nvm: the newest installed node's global bin
    try {
      const nvm = path.join(env.NVM_DIR || path.join(home, ".nvm"), "versions", "node");
      const newest = fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
      if (newest) dirs.push(path.join(nvm, newest, "bin"));
    } catch {
      /* no nvm */
    }
  }
  return [...new Set(dirs)];
}

function executable(file: string): boolean {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function which(bin: string, dirs: string[]): string | null {
  const names = process.platform === "win32" ? [`${bin}.exe`, bin] : [bin];
  for (const d of dirs) for (const n of names) if (executable(path.join(d, n))) return path.join(d, n);
  return null;
}

export type DetectedAgent = { id: string; name: string; installed: boolean; path: string | null; login: Login; signIn: string; install: string };

export function detectAgents(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): DetectedAgent[] {
  const dirs = searchDirs(env, home);
  return AGENTS.map((a) => {
    const found = a.bins.map((b) => which(b.bin, dirs)).find(Boolean) ?? null;
    return { id: a.id, name: a.name, installed: !!found, path: found, login: guessLogin(a, env, home), signIn: a.signIn, install: a.install };
  });
}

function guessLogin(a: AgentSpec, env: NodeJS.ProcessEnv, home: string): Login {
  if (a.loginEnv?.some((k) => env[k])) return "signed-in";
  if (a.loginFiles?.(home, env).some((f) => fs.existsSync(f))) return "signed-in";
  return "unknown";
}

export type Launch = { id: string; name: string; command: string; args: string[]; altArgs?: string[]; env: NodeJS.ProcessEnv; meta?: Record<string, unknown>; signIn: string };

/** How to start an installed agent, or why it can't be. Only catalog agents: the renderer can never name a command. */
export function launchFor(id: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): Launch | { error: string } {
  const a = agentById(id);
  if (!a) return { error: `wat doesn't know an agent called "${id}".` };
  const dirs = searchDirs(env, home);
  for (const b of a.bins) {
    const command = which(b.bin, dirs);
    if (!command) continue;
    // The agent's own login is what it uses; wat's keys are never handed over.
    const childEnv: NodeJS.ProcessEnv = { ...env, PATH: [path.dirname(command), ...dirs].join(path.delimiter) };
    for (const k of Object.keys(childEnv)) if (/^WAT_/.test(k)) delete childEnv[k];
    return { id: a.id, name: a.name, command, args: b.args, altArgs: a.altArgs, env: childEnv, meta: a.meta, signIn: a.signIn };
  }
  return { error: `${a.name} isn't installed. Install it with \`${a.install}\`, sign in, then try again.` };
}
