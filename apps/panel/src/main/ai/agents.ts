/**
 * ACP agents wat knows how to start. Detection is a PATH lookup plus a few common install
 * folders (a Finder-launched app gets a bare PATH): nothing is downloaded and nothing runs.
 * Login state here is only a hint from files existing; the agent's own auth/status (see
 * acp.ts probe) is the real answer when it offers one.
 *
 * An agent never inherits wat's environment. It gets a short allowlist (where home is, locale,
 * proxy and certificates, how to find its runtime) plus the variables it reads for its own login
 * and settings: no WAT_* keys, no other provider's keys, no tokens it has no use for. Flags and
 * settings below were checked against the released packages (see README.md in this folder).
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
  /** what to do when it is not signed in; `has` says whether a command is installed */
  signIn: string | ((has: (bin: string) => boolean) => string);
  /** files whose presence means a login or key exists; contents are never read */
  loginFiles?: (home: string, env: NodeJS.ProcessEnv) => string[];
  loginEnv?: string[];
  /** the variables it reads for its own login and settings: exact names, or a prefix ending in * */
  env?: string[] | ((env: NodeJS.ProcessEnv) => string[]);
  /** set on every start: how wat switches the agent's own tools off where it takes that from the environment */
  setEnv?: Record<string, string> | ((env: NodeJS.ProcessEnv, home: string) => Record<string, string>);
  /** session/new _meta the agent understands: used only to switch its own tools off */
  meta?: Record<string, unknown>;
  /**
   * A title set right after session/new. Codex otherwise writes one itself, through a second session
   * that has none of wat's settings: the user's MCP servers start there and wat's prompt goes to it again.
   */
  title?: string;
  install: string;
};

/** Every agent gets these from wat's environment, and nothing else but its own (AgentSpec.env). */
export const BASE_ENV: readonly string[] = [
  // who and where: an agent finds its login and settings under HOME / XDG / APPDATA
  "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LANGUAGE", "LC_*", "TZ",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  // the OS keyring (Linux), where some agents keep their login
  "DBUS_SESSION_BUS_ADDRESS",
  // the network the user's terminal has
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE",
  // version managers, so a `#!/usr/bin/env node` agent finds its runtime
  "NVM_DIR", "VOLTA_HOME", "BUN_INSTALL", "PNPM_HOME", "ASDF_DATA_DIR", "MISE_DATA_DIR",
  // Windows
  "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "TEMP", "TMP", "USERNAME", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS",
];

/** OpenCode and its fork Kilo read an inline config from the environment: every tool off, every permission denied. */
const NO_TOOLS = { permission: { "*": "deny" }, tools: { "*": false } };

const CODEX_LOCKED = {
  features: { shell_tool: false, view_image: false, multi_agent: false, goals: false, apps: false, plugins: false, image_generation: false, browser_use: false, computer_use: false, in_app_browser: false },
  tools: { experimental_request_user_input: { enabled: false } },
  web_search: "disabled",
  sandbox_mode: "read-only",
};

/**
 * The MCP servers a Codex config file defines, by name: `[mcp_servers.NAME]` and `[mcp_servers.NAME.env]`
 * headers, keys under a bare `[mcp_servers]` table, dotted `mcp_servers.NAME.x =` keys, and the keys
 * of an inline `mcp_servers = { NAME = { … } }`.
 * Only names are read, here, to switch each server off for wat's session; nothing of the file is sent.
 * Only names the file really defines: Codex refuses to start when told to switch off one it doesn't have.
 */
export function codexMcpServers(toml: string): string[] {
  const names = new Set<string>();
  // one TOML key path: bare keys, "basic" and 'literal' strings, joined by dots
  const keyPath = (src: string): { keys: string[]; rest: string } | null => {
    const keys: string[] = [];
    let i = 0;
    const ws = () => { while (src[i] === " " || src[i] === "\t") i++; };
    for (;;) {
      ws();
      let m: RegExpExecArray | null;
      if (src[i] === '"') {
        m = /^"((?:[^"\\\n]|\\.)*)"/.exec(src.slice(i));
        if (!m) return null;
        try { keys.push(JSON.parse(`"${m[1]}"`)); } catch { return null; }
      } else if (src[i] === "'") {
        m = /^'([^'\n]*)'/.exec(src.slice(i));
        if (!m) return null;
        keys.push(m[1]!);
      } else {
        m = /^[A-Za-z0-9_-]+/.exec(src.slice(i));
        if (!m) return null;
        keys.push(m[0]);
      }
      i += m[0].length;
      ws();
      if (src[i] !== ".") return { keys, rest: src.slice(i) };
      i++;
    }
  };
  // `mcp_servers = { notes = { … }, other = { … } }`: the names are the inline table's own keys
  // (strings skipped, nested tables and arrays not looked into), over as many lines as it takes.
  // Returns where it ended: how deep, and whether a key comes next.
  type At = { depth: number; expectKey: boolean };
  const inlineKeys = (src: string, at: At): At => {
    let { depth, expectKey } = at;
    for (let i = 0; i < src.length; i++) {
      const c = src[i]!;
      if (expectKey && depth === 1 && c !== " " && c !== "\t") {
        expectKey = false;
        const k = keyPath(src.slice(i));
        if (k && k.rest.startsWith("=")) {
          names.add(k.keys[0]!);
          i = src.length - k.rest.length;
          continue;
        }
      }
      if (c === '"' || c === "'") {
        const str = (c === '"' ? /^"(?:[^"\\\n]|\\.)*"/ : /^'[^'\n]*'/).exec(src.slice(i));
        if (!str) return { depth, expectKey };
        i += str[0].length - 1;
      } else if (c === "#") return { depth, expectKey };
      else if (c === "{" || c === "[") {
        depth++;
        expectKey = c === "{" && depth === 1;
      }
      else if (c === "}" || c === "]") {
        if (--depth <= 0) return { depth: 0, expectKey: false };
      } else if (c === "," && depth === 1) expectKey = true;
    }
    return { depth, expectKey };
  };
  let table: string[] = [];
  let inMultiline: string | null = null;
  let inInline: At = { depth: 0, expectKey: false };
  for (const raw of toml.split(/\r?\n/)) {
    if (inMultiline) {
      if (raw.split(inMultiline).length % 2 === 0) inMultiline = null;
      continue;
    }
    if (inInline.depth) {
      inInline = inlineKeys(raw, inInline);
      continue;
    }
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[[")) {
      table = ["(array)"];
      continue;
    }
    if (line.startsWith("[")) {
      const k = keyPath(line.slice(1));
      table = k && /^\]\s*(?:#.*)?$/.test(k.rest) ? k.keys : ["(unknown)"];
      if (table[0] === "mcp_servers" && table.length >= 2) names.add(table[1]!);
      continue;
    }
    const k = keyPath(line);
    if (!k || !k.rest.startsWith("=")) continue;
    const full = [...table, ...k.keys];
    if (full[0] === "mcp_servers" && full.length >= 2) names.add(full[1]!);
    const value = k.rest.slice(1).trimStart();
    if (full.length === 1 && full[0] === "mcp_servers" && value.startsWith("{")) {
      inInline = inlineKeys(value, { depth: 0, expectKey: false });
      continue;
    }
    // a value that opens a multi-line string: its lines are not keys
    for (const q of ['"""', "'''"]) if (k.rest.split(q).length === 2) inMultiline = q;
  }
  return [...names];
}

/** Codex's settings for wat's session: CODEX_LOCKED, and every MCP server in the user's config switched off. */
function codexConfig(env: NodeJS.ProcessEnv, home: string): Record<string, string> {
  let servers: string[] = [];
  try {
    servers = codexMcpServers(fs.readFileSync(path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml"), "utf8"));
  } catch {
    /* no config file: no servers of the user's to switch off */
  }
  const mcp = Object.fromEntries(servers.map((n) => [n, { enabled: false }]));
  return { CODEX_CONFIG: JSON.stringify({ ...CODEX_LOCKED, ...(servers.length ? { mcp_servers: mcp } : {}) }) };
}

/**
 * The MCP server names of an OpenCode (or Kilo) config file: the keys of its `mcp` object. The file is
 * JSON with comments and trailing commas allowed; only names are read, nothing of it is sent anywhere.
 */
export function opencodeMcpServers(jsonc: string): string[] {
  let out = "";
  // comments out, strings kept as they are
  for (let i = 0; i < jsonc.length; i++) {
    const c = jsonc[i]!;
    if (c === '"') {
      const m = /^"(?:[^"\\]|\\.)*"/.exec(jsonc.slice(i));
      if (!m) return [];
      out += m[0];
      i += m[0].length - 1;
    } else if (c === "/" && jsonc[i + 1] === "/") {
      while (i < jsonc.length && jsonc[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && jsonc[i + 1] === "*") {
      const end = jsonc.indexOf("*/", i + 2);
      if (end < 0) return [];
      i = end + 1;
    } else out += c;
  }
  try {
    const cfg = JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
    const mcp = cfg && typeof cfg === "object" ? cfg.mcp : null;
    return mcp && typeof mcp === "object" && !Array.isArray(mcp) ? Object.keys(mcp) : [];
  } catch {
    return [];
  }
}

/**
 * Where OpenCode reads config files of the user's that can name MCP servers (in its own order): the global
 * dir, $OPENCODE_CONFIG, ~/.opencode, $OPENCODE_CONFIG_DIR, and the admin-managed dir. Kilo is the same
 * program under its own name. A remote or organisation config is fetched by the agent itself: wat can't read it.
 */
export function opencodeConfigFiles(env: NodeJS.ProcessEnv, home: string, name = "opencode", platform = process.platform): string[] {
  const NAME = name.toUpperCase();
  const files = (dir: string, names = [`${name}.json`, `${name}.jsonc`]) => names.map((n) => path.join(dir, n));
  const managed = platform === "darwin" ? path.join("/Library", "Application Support", name) : platform === "win32" ? path.join(env.PROGRAMDATA || "C:\\ProgramData", name) : path.join("/etc", name);
  return [
    ...files(path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), name), ["config.json", `${name}.json`, `${name}.jsonc`]),
    ...(env[`${NAME}_CONFIG`] ? [env[`${NAME}_CONFIG`]!] : []),
    ...files(path.join(home, `.${name}`)),
    ...(env[`${NAME}_CONFIG_DIR`] ? files(env[`${NAME}_CONFIG_DIR`]!) : []),
    ...files(managed),
  ];
}

/**
 * OpenCode's (or Kilo's) settings for wat's session: every tool off, every permission denied, and each MCP
 * server named in the user's config files switched off by name (it has no "all off"). An unknown name is
 * harmless to it, so a name read wrongly costs nothing.
 */
function opencodeEnv(name: "opencode" | "kilo") {
  const NAME = name.toUpperCase();
  return (env: NodeJS.ProcessEnv, home: string): Record<string, string> => {
    const servers = new Set<string>();
    for (const f of opencodeConfigFiles(env, home, name)) {
      try {
        for (const n of opencodeMcpServers(fs.readFileSync(f, "utf8"))) servers.add(n);
      } catch {
        /* no such file */
      }
    }
    const mcp = Object.fromEntries([...servers].map((n) => [n, { enabled: false }]));
    return {
      [`${NAME}_CONFIG_CONTENT`]: JSON.stringify({ ...NO_TOOLS, ...(servers.size ? { mcp } : {}) }),
      [`${NAME}_DISABLE_PROJECT_CONFIG`]: "1",
      [`${NAME}_DISABLE_AUTOUPDATE`]: "1",
      // no plugins of the user's: they run inside the agent and can start anything
      [`${NAME}_PURE`]: "1",
    };
  };
}

/** Never handed over, even when an agent's own prefix matches: switches that make it run tools without asking. */
const NEVER_ENV = /ALLOW_ALL|YOLO|SKIP_PERMISSION|DANGEROUS|BYPASS|AUTO_?APPROV/i;

export const AGENTS: readonly AgentSpec[] = [
  {
    id: "claude", name: "Claude Code",
    bins: [{ bin: "claude-agent-acp", args: [] }, { bin: "claude-code-acp", args: [] }],
    // The adapter bundles Claude Code; `--cli` runs it when `claude` itself isn't installed.
    signIn: (has) => (has("claude") ? "Run `claude auth login` in a terminal, then try again." : "Run `claude-agent-acp --cli auth login` in a terminal, then try again."),
    loginFiles: (h, env) => [path.join(env.CLAUDE_CONFIG_DIR || path.join(h, ".claude"), ".credentials.json")],
    loginEnv: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
    env: (e) => [
      "ANTHROPIC_*", "CLAUDE_CONFIG_DIR",
      // Claude Code's documented login settings, by name. Not its whole prefix: that holds a thousand
      // others, among them a running session's own ids and tokens (when wat was started from inside
      // one) and switches like a shell prefix for its commands. These are the login token, which
      // provider, that provider's auth skip, a key helper's lifetime, and a client certificate (mTLS).
      "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
      "CLAUDE_CODE_SKIP_BEDROCK_AUTH", "CLAUDE_CODE_SKIP_VERTEX_AUTH", "CLAUDE_CODE_SKIP_FOUNDRY_AUTH",
      "CLAUDE_CODE_API_KEY_HELPER_TTL_MS", "CLAUDE_CODE_CLIENT_CERT", "CLAUDE_CODE_CLIENT_KEY", "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
      // Bedrock / Vertex logins, only when Claude Code is set to use them
      ...(e.CLAUDE_CODE_USE_BEDROCK ? ["AWS_*"] : []),
      ...(e.CLAUDE_CODE_USE_VERTEX ? ["GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "CLOUD_ML_REGION", "VERTEX_REGION_*"] : []),
    ],
    // Built-in tools (Read, Bash, …) off, the user's own MCP servers (settings, plugins, .mcp.json) not
    // loaded, and no transcript left in ~/.claude/projects: here it only writes the screen.
    meta: { disableBuiltInTools: true, claudeCode: { options: { tools: [], strictMcpConfig: true, persistSession: false } } },
    install: "npm i -g @agentclientprotocol/claude-agent-acp",
  },
  {
    id: "codex", name: "Codex",
    bins: [{ bin: "codex-acp", args: [] }],
    signIn: (has) => (has("codex") ? "Run `codex login` in a terminal, then try again." : "Run `codex-acp login` in a terminal, then try again."),
    loginFiles: (h, env) => [path.join(env.CODEX_HOME || path.join(h, ".codex"), "auth.json")],
    loginEnv: ["CODEX_API_KEY", "OPENAI_API_KEY"],
    env: ["CODEX_*", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"],
    // codex-acp reads config overrides from CODEX_CONFIG: no shell tool (it runs read-only commands
    // without asking), no web search, image viewing, questions back, sub-agents, goals, apps, plugins
    // or browser; read-only sandbox; and each MCP server of the user's config.toml switched off by name
    // (an empty mcp_servers table is merged away, so Codex has no "all off").
    setEnv: codexConfig,
    // Its automatic title runs in a second session with the user's plain config.toml (MCP servers on, a
    // second copy of wat's prompt); a title of wat's own means it never starts.
    title: "wat",
    install: "npm i -g @agentclientprotocol/codex-acp",
  },
  {
    id: "gemini", name: "Gemini CLI",
    bins: [{ bin: "gemini", args: ["--acp"] }], altArgs: ["--experimental-acp"],
    signIn: "Run `gemini` in a terminal and sign in, then try again.",
    loginFiles: (h) => [path.join(h, ".gemini", "oauth_creds.json")],
    loginEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    env: ["GEMINI_*", "GOOGLE_API_KEY", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_GENAI_USE_GCA", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_GEMINI_BASE_URL", "GOOGLE_VERTEX_BASE_URL", "CLOUDSDK_CONFIG"],
    install: "npm i -g @google/gemini-cli",
  },
  {
    id: "opencode", name: "OpenCode",
    bins: [{ bin: "opencode", args: ["acp"] }],
    signIn: "Run `opencode auth login` in a terminal, then try again.",
    loginFiles: (h, env) => [path.join(env.XDG_DATA_HOME || path.join(h, ".local", "share"), "opencode", "auth.json")],
    env: ["OPENCODE_*"],
    // Its tools (bash, read, webfetch, the user's MCP servers) are allowed by default: all off here, and
    // the user's MCP servers and plugins not started. Config files above the session's folder are
    // ignored, and it doesn't update itself mid-answer.
    setEnv: opencodeEnv("opencode"),
    install: "npm i -g opencode-ai",
  },
  {
    id: "goose", name: "goose",
    bins: [{ bin: "goose", args: ["acp"] }],
    signIn: "Run `goose configure` in a terminal, then try again.",
    loginFiles: (h, env) => [path.join(env.XDG_CONFIG_HOME || path.join(h, ".config"), "goose", "config.yaml")],
    env: ["GOOSE_*"],
    install: "brew install block-goose-cli",
  },
  {
    id: "qwen", name: "Qwen Code",
    // --safe-mode: none of the user's MCP servers, hooks, extensions or skills; no transcript on disk.
    bins: [{ bin: "qwen", args: ["--acp", "--safe-mode", "--no-chat-recording"] }], altArgs: ["--experimental-acp"],
    signIn: "Run `qwen` in a terminal and sign in, then try again.",
    loginFiles: (h) => [path.join(h, ".qwen", "oauth_creds.json")],
    // Its API-key login is the OpenAI-compatible variables (what it reports in initialize).
    env: ["QWEN_*", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "DASHSCOPE_API_KEY"],
    install: "npm i -g @qwen-code/qwen-code",
  },
  {
    id: "copilot", name: "GitHub Copilot",
    // No tools for the model (an empty --available-tools), no built-in GitHub MCP server, no AGENTS.md
    // from the folders above, no self-update mid-answer. An older release that doesn't know these gets --acp alone.
    bins: [{ bin: "copilot", args: ["--acp", "--stdio", "--available-tools=", "--disable-builtin-mcps", "--no-auto-update", "--no-custom-instructions"] }], altArgs: ["--acp"],
    signIn: "Run `copilot login` in a terminal, then try again.",
    // Copilot's documented token variables, in its own order of precedence.
    env: ["COPILOT_*", "GH_TOKEN", "GITHUB_TOKEN", "GH_HOST"],
    install: "npm i -g @github/copilot",
  },
  { id: "cursor", name: "Cursor", bins: [{ bin: "cursor-agent", args: ["acp"] }], signIn: "Run `cursor-agent login` in a terminal, then try again.", env: ["CURSOR_*"], install: "curl https://cursor.com/install -fsS | bash" },
  { id: "kimi", name: "Kimi", bins: [{ bin: "kimi", args: ["acp"] }], signIn: "Run `kimi` in a terminal and sign in, then try again.", env: ["KIMI_*", "MOONSHOT_*"], install: "uv tool install kimi-cli" },
  { id: "kiro", name: "Kiro", bins: [{ bin: "kiro-cli", args: ["acp"] }], signIn: "Run `kiro-cli login` in a terminal, then try again.", env: ["KIRO_*"], install: "see kiro.dev" },
  { id: "amp", name: "Amp", bins: [{ bin: "amp-acp", args: [] }], signIn: "Run `amp login` in a terminal, then try again.", env: ["AMP_*"], install: "see github.com/tao12345666333/amp-acp" },
  { id: "vibe", name: "Mistral Vibe", bins: [{ bin: "vibe-acp", args: [] }], signIn: "Run `vibe` in a terminal and set it up, then try again.", env: ["MISTRAL_API_KEY", "VIBE_*"], install: "uv tool install mistral-vibe" },
  { id: "auggie", name: "Auggie", bins: [{ bin: "auggie", args: ["--acp"] }], signIn: "Run `auggie auth login` in a terminal, then try again.", env: ["AUGMENT_*"], install: "npm i -g @augmentcode/auggie" },
  { id: "grok", name: "Grok", bins: [{ bin: "grok", args: ["agent", "stdio"] }], signIn: "Run `grok` in a terminal and sign in, then try again.", env: ["XAI_API_KEY", "GROK_*"], install: "npm i -g @xai-official/grok" },
  {
    id: "kilo", name: "Kilo",
    bins: [{ bin: "kilo", args: ["acp"] }],
    signIn: "Run `kilo auth login` in a terminal, then try again.",
    env: ["KILO_*", "KILOCODE_*"],
    // An OpenCode fork: the same inline config, under its own name.
    setEnv: opencodeEnv("kilo"),
    install: "npm i -g @kilocode/cli",
  },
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
    return { id: a.id, name: a.name, installed: !!found, path: found, login: guessLogin(a, env, home), signIn: signInFor(a, dirs), install: a.install };
  });
}

const signInFor = (a: AgentSpec, dirs: string[]) => (typeof a.signIn === "function" ? a.signIn((bin) => !!which(bin, dirs)) : a.signIn);

const matches = (key: string, patterns: readonly string[]) => {
  const k = process.platform === "win32" ? key.toUpperCase() : key;
  return patterns.some((p) => {
    const q = process.platform === "win32" ? p.toUpperCase() : p;
    return q.endsWith("*") ? k.startsWith(q.slice(0, -1)) : k === q;
  });
};

/** The environment an agent starts with: the base allowlist, its own variables, PATH, and what wat sets. Never WAT_*. */
export function agentEnv(a: AgentSpec, env: NodeJS.ProcessEnv, PATH: string, home = env.HOME || os.homedir()): NodeJS.ProcessEnv {
  const allowed = [...BASE_ENV, ...(typeof a.env === "function" ? a.env(env) : (a.env ?? []))];
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === "string" && !/^WAT_/i.test(k) && !NEVER_ENV.test(k) && matches(k, allowed)) out[k] = v;
  out.PATH = PATH;
  return { ...out, ...(typeof a.setEnv === "function" ? a.setEnv(env, home) : a.setEnv) };
}

function guessLogin(a: AgentSpec, env: NodeJS.ProcessEnv, home: string): Login {
  if (a.loginEnv?.some((k) => env[k])) return "signed-in";
  if (a.loginFiles?.(home, env).some((f) => fs.existsSync(f))) return "signed-in";
  return "unknown";
}

export type Launch = { id: string; name: string; command: string; args: string[]; altArgs?: string[]; env: NodeJS.ProcessEnv; meta?: Record<string, unknown>; title?: string; signIn: string };

/** How to start an installed agent, or why it can't be. Only catalog agents: the renderer can never name a command. */
export function launchFor(id: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): Launch | { error: string } {
  const a = agentById(id);
  if (!a) return { error: `wat doesn't know an agent called "${id}".` };
  const dirs = searchDirs(env, home);
  for (const b of a.bins) {
    const command = which(b.bin, dirs);
    if (!command) continue;
    // The agent's own login is what it uses; wat's keys and anything else it has no use for stay here.
    const childEnv = agentEnv(a, env, [path.dirname(command), ...dirs].join(path.delimiter), home);
    return { id: a.id, name: a.name, command, args: b.args, altArgs: a.altArgs, env: childEnv, meta: a.meta, ...(a.title ? { title: a.title } : {}), signIn: signInFor(a, dirs) };
  }
  return { error: `${a.name} isn't installed. Install it with \`${a.install}\`, sign in, then try again.` };
}
