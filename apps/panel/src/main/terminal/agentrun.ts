/**
 * The coding agent a command line typed in wat's terminal starts, read from the line alone.
 *
 * When one starts, wat keeps how its folder is (tools' agentStarted), and when it stops, wat reads
 * what changed since (what_changed): the duck stands beside the agent's line when something there
 * deserves a look. This says which lines start an agent's session: `claude`, `codex`, `gemini` and
 * the others by their program's name, or through npx and its kin; never `claude --version`,
 * `codex login` or another line that only sets the agent up.
 *
 * (Rules only: no Electron and no disk here. index.ts does the read.)
 */
import { words } from "./clone";

/** Each agent's program, and the name wat says it by. */
const AGENTS: Record<string, string> = {
  claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", opencode: "OpenCode", "cursor-agent": "Cursor", copilot: "Copilot CLI",
  aider: "Aider", amp: "Amp", goose: "Goose", qwen: "Qwen Code", crush: "Crush", droid: "Droid",
};
/** The packages npx and its kin start them from. */
const PACKAGES: Record<string, string> = {
  "@anthropic-ai/claude-code": "claude", "@openai/codex": "codex", "@google/gemini-cli": "gemini", "opencode-ai": "opencode",
  "@github/copilot": "copilot", "@sourcegraph/amp": "amp", "@qwen-code/qwen-code": "qwen", "@charmland/crush": "crush",
};
/** Lines that only set an agent up, or ask it something and leave: no session, nothing changed. */
const NOT_A_SESSION = new Set([
  "mcp", "config", "login", "logout", "auth", "update", "upgrade", "doctor", "install", "migrate-installer", "setup-token", "completion", "completions", "version", "help",
  "extensions", "models", "plugin", "plugins", "apply", "sandbox",
]);
const ONLY_ASKS = /^(?:-v|-V|-h|--version|--help)$/;
/** Words in front of a command that don't change what it is. */
const PREFIXES = new Set(["command", "noglob", "time", "nice", "nohup", "env", "caffeinate"]);
/** npx and its kin, with how many words their own name takes. */
const RUNNERS: Array<[string[], number]> = [[["npx"], 1], [["bunx"], 1], [["pnpm", "dlx"], 2], [["yarn", "dlx"], 2], [["pnpx"], 1]];

/** The name of the agent a command line starts a session of, or null. */
export function agentOf(line: string): string | null {
  // (`claude; npm test`: only a line that is one command: the agent is the whole of it)
  const ws = words(line.trim());
  if (!ws?.length) return null;
  let i = 0;
  while (i < ws.length && (PREFIXES.has(ws[i]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i]!))) i++;
  let prog = ws[i] ?? "";
  for (const [runner, n] of RUNNERS) {
    if (runner.every((w, k) => ws[i + k] === w)) {
      i += n;
      while (i < ws.length && ws[i]!.startsWith("-")) i++;
      const pkg = (ws[i] ?? "").replace(/@[^@/]+$/, "");
      prog = PACKAGES[pkg] ?? pkg;
      break;
    }
  }
  const name = AGENTS[prog.slice(prog.lastIndexOf("/") + 1)];
  if (!name) return null;
  const rest = ws.slice(i + 1);
  if (rest.some((w) => ONLY_ASKS.test(w))) return null;
  const first = rest.find((w) => !w.startsWith("-"));
  if (first && NOT_A_SESSION.has(first)) return null;
  return name;
}
