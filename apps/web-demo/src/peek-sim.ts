/**
 * A dev server up close (0.1.8), the demo machine's side: notes' dev server crashes as it starts,
 * and its dev script starts it again each time. pnpm dev read .env once, as it started; the line
 * notes wants went into .env after that, so each new start fails the same way until pnpm dev
 * itself starts again. All of it lines in a fake terminal: nothing here runs anywhere.
 */
import type { Example } from "@wat/library";
import type { TermLine } from "./sim";

const HOME = "/Users/sam";
const NOTES = `${HOME}/code/notes`;

export const PEEK_TAB = "notes";
export const PEEK_CMD = "pnpm dev";
export const PEEK_PORT = 4000;
/** How often its dev script starts it again, on the demo machine (a little quicker than life). */
export const PEEK_CYCLE_MS = 1500;
const ERROR = "Error: DATABASE_URL is not set";
const STACK = ["    at readConfig (src/config.js:9:11)", "    at file:///Users/sam/code/notes/src/server.js:4:16"];

/** pnpm dev as it starts, the scene's first time and Restart's. */
export const PEEK_START: TermLine[] = [
  { kind: "cmd", text: PEEK_CMD },
  { kind: "dim", text: "> notes@0.4.0 dev" },
  { kind: "dim", text: "> node --env-file=.env scripts/dev.js" },
  { kind: "out", text: "" },
  { kind: "dim", text: "[dev] starting node src/server.js" },
];
/** One crash and the start after it (a batch of its own: pnpm dev hasn't ended, so it isn't marked as failed). */
export const PEEK_CRASH: TermLine[] = [
  { kind: "err", text: ERROR },
  ...STACK.map((text) => ({ kind: "err" as const, text })),
  { kind: "dim", text: "[dev] app crashed - restarting" },
  { kind: "dim", text: "[dev] starting node src/server.js" },
];
/** Up at last, once pnpm dev has read .env again. */
export const PEEK_UP: TermLine[] = [{ kind: "ok", text: `notes listening on http://localhost:${PEEK_PORT}` }];

/** What a tab printed since `command` last started there, as the app's log keeps a command's output. */
export function printedSince(lines: readonly TermLine[], command: string): string {
  let at = -1;
  for (let i = lines.length - 1; i >= 0 && at < 0; i--) if (lines[i]!.kind === "cmd" && lines[i]!.text === command) at = i;
  return lines
    .slice(at + 1)
    .map((l) => l.text)
    .join("\n");
}

/** The recorded answer for notes' last lines (the demo's alone: not a gallery state, not a few-shot). */
export const PEEK_EXAMPLE: Example = {
  id: "peek", label: "A running pnpm dev's last lines → it keeps crashing on an env var .env has now", screen: "FixCard",
  context: {
    question: null, mediaFiles: [], os: "macOS 15.2", home: HOME, today: "2026-12-09", lastWorkday: "2026-12-08",
    last: { historyId: null, cmd: PEEK_CMD, exit: null, cwd: NOTES, output: [...STACK.slice(1), "[dev] app crashed - restarting", "[dev] starting node src/server.js", ERROR, ...STACK, "[dev] app crashed - restarting", "[dev] starting node src/server.js"].join("\n"), outputSource: "selection", secondsAgo: 1 },
    project: { name: "notes", scripts: { dev: "node --env-file=.env scripts/dev.js" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" },
    git: null,
  },
  lang: `root = Screen([card])
card = FixCard("pnpm dev started before .env had DATABASE_URL", "pnpm dev reads .env once, as it starts, and its dev script starts the server again with what it read. DATABASE_URL went into .env after that, so each new start fails the same way.", [${JSON.stringify(ERROR)}, "[dev] app crashed - restarting"], "DATABASE_URL is not set", [env, dev, again])
env = Fact(".env", "has DATABASE_URL since 10:42", false, "good")
dev = Fact("pnpm dev", "started at 10:31", false, "bad")
again = Notice("tip", "Stop it with Ctrl+C and run pnpm dev again: it reads .env as it starts.", "pnpm dev")`,
};
