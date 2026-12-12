/** Small tools: clipboard, opening localhost URLs, re-running a recorded command. */
import { isCompound, rerunEnvProblem, splitRerun, type ToolOutput } from "../specs.ts";
import { run, which } from "./exec.ts";
import { findHistory } from "./history.ts";
import { withInverse } from "./inverse.ts";
import { copyToClipboard, sendToTerminal, type Copy, type SendResult } from "./terminal.ts";

export async function clipboardCopy(args: { text: string }, copy: Copy = copyToClipboard): Promise<ToolOutput<"clipboard_copy">> {
  return { ok: await copy(args.text) };
}

/** Parsed URL when it is http(s) on this machine, else a reason. */
export function localUrl(raw: string): { url: URL } | { error: string } {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { error: "Not a valid URL." }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http and https URLs can be opened." };
  if (url.username || url.password) return { error: "URLs with credentials are refused." };
  const host = url.hostname.toLowerCase();
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  if (!local) return { error: "Only localhost URLs can be opened." };
  return { url };
}

export async function openUrl(args: { url: string }): Promise<ToolOutput<"open_url">> {
  const parsed = localUrl(args.url);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  const href = parsed.url.href; // normalized by the URL parser; always starts with http
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "" : "xdg-open";
  if (!opener || !which(opener)) return { ok: false, message: "No way to open a browser on this machine." };
  const r = await run(opener, [href], { timeout: 8_000 });
  return r.ok ? { ok: true, message: `Opened ${href}` } : { ok: false, message: "Could not open the browser." };
}

const ENV_KEY_RE = /^[A-Z_][A-Z0-9_]*$/;

/** POSIX single-quote quoting; plain words are left alone. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_\/.:@%+,=-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** `KEY=val KEY2='v 2' cmd`. Throws on an invalid variable name or value. */
export function buildCommand(cmd: string, env?: Record<string, string>): string {
  if (!env || !Object.keys(env).length) return cmd.trim();
  const parts: string[] = [];
  for (const [k, v] of Object.entries(env ?? {})) {
    if (!ENV_KEY_RE.test(k)) throw new Error(`invalid environment variable name: ${k}`);
    if (typeof v !== "string" || /[\0\r\n]/.test(v)) throw new Error(`invalid value for ${k}`);
    const risk = rerunEnvProblem(k, v);
    if (risk) throw new Error(`refusing to rerun with ${risk}`);
    parts.push(`${k}=${shellQuote(v)}`);
  }
  // In front of the command's own work, after a `clear;` or `cd dir &&` that only set the scene.
  const { prelude, main } = splitRerun(cmd);
  if (isCompound(main)) throw new Error("variables in front of a command with several steps reach only the first: copy the command instead");
  parts.push(main);
  return prelude + parts.join(" ");
}

export async function commandRerun(
  args: { historyId: string; env?: Record<string, string> }, home?: string, copy?: Copy,
  own?: { find: (historyId: string) => { cmd: string } | null; send: (historyId: string, command: string) => Promise<SendResult> },
): Promise<ToolOutput<"command_rerun">> {
  // A command from the host's own terminal goes back into that terminal, never anywhere else.
  const mine = own?.find(args.historyId) ?? null;
  const entry = mine ? { cmd: mine.cmd, tty: "" } : await findHistory(args.historyId, home);
  if (!entry) return { ok: false, method: "clipboard", command: "", message: "That command is no longer in the history." };
  let command: string;
  try { command = buildCommand(entry.cmd, args.env); } catch (e) {
    return { ok: false, method: "clipboard", command: "", message: (e as Error).message };
  }
  if (mine && (!command.trim() || /[\0\r\n]/.test(command))) return { ok: false, method: "clipboard", command: "", message: "Refusing to send an empty or multi-line command." };
  const sent = mine ? await own!.send(args.historyId, command) : await sendToTerminal(command, { tty: entry.tty || undefined, copy });
  const result = { ok: sent.ok, method: sent.method, command, message: sent.message };
  // Undo passes over a rerun to the change before it (the package added, the script made
  // runnable, the process stopped): that is what Ctrl+Z after "fix it and rerun" means.
  return sent.ok ? withInverse(result, { kind: "guidance", message: "A command that already ran can't be undone.", skip: true }) : result;
}
