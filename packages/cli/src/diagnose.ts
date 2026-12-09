import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { basename } from "node:path";
import { probeApp } from "./client.ts";
import { macTerminal } from "./capture.ts";
import { lastHookEntry, pickEntry, readHistory, type HistoryEntry } from "./history.ts";
import { historyFile, runtimeFile, watHome } from "./paths.ts";

type Env = Record<string, string | undefined>;

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function oneLine(cmd: string, max = 60): string {
  const flat = cmd.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function shellName(env: Env): "zsh" | "bash" {
  return basename(env.SHELL ?? "") === "bash" ? "bash" : "zsh";
}

export function installLine(shell: "zsh" | "bash"): string {
  return `eval "$(wat init ${shell})"`;
}

function describeEntry(e: HistoryEntry): string {
  const exit = e.exit === null ? "exit ?" : `exit ${e.exit}`;
  return `${oneLine(e.cmd)}  (${exit}, ${ago(e.started + e.duration)})`;
}

/** `wat status` — three lines; exit 0 when the app is reachable, 1 otherwise. */
export async function status(env: Env = process.env): Promise<number> {
  const out: string[] = [];
  const probe = await probeApp(env);
  if (probe.reachable && probe.runtime) {
    out.push(`app:   reachable (pid ${probe.runtime.pid}, port ${probe.runtime.port})`);
  } else if (probe.runtime) {
    out.push("app:   not reachable (stale runtime.json — the app is not answering)");
  } else {
    out.push(`app:   not running${probe.warning ? ` (${probe.warning})` : ""}`);
  }

  const entries = readHistory(env);
  const hook = lastHookEntry(entries);
  const sh = shellName(env);
  if (env.WAT_SHELL_HOOK) {
    out.push(`hook:  installed (${env.WAT_SHELL_HOOK}, active in this shell)`);
  } else if (hook) {
    out.push(`hook:  installed (last activity ${ago(hook.started + hook.duration)}), but not loaded in this shell`);
  } else {
    out.push(`hook:  not installed — add to your ~/.${sh}rc:  ${installLine(sh)}`);
  }

  const last = pickEntry(entries);
  out.push(last ? `last:  ${describeEntry(last)}` : "last:  nothing recorded yet");
  process.stdout.write(out.join("\n") + "\n");
  return probe.reachable ? 0 : 1;
}

/** `wat doctor` — a checklist; exit 0 when nothing is broken. */
export async function doctor(env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<number> {
  let failures = 0;
  const out: string[] = [];
  const ok = (m: string): number => out.push(`  ok    ${m}`);
  const info = (m: string): number => out.push(`  --    ${m}`);
  const bad = (m: string, fix: string): void => {
    failures++;
    out.push(`  FAIL  ${m}`, `        → ${fix}`);
  };

  out.push(`wat doctor  (WAT_HOME=${watHome(env)})`, "");

  // Shell hook
  const entries = readHistory(env);
  const hook = lastHookEntry(entries);
  const sh = shellName(env);
  if (env.WAT_SHELL_HOOK && hook) {
    ok(`shell hook loaded (${env.WAT_SHELL_HOOK}); last command recorded ${ago(hook.started + hook.duration)}`);
  } else if (env.WAT_SHELL_HOOK) {
    ok(`shell hook loaded (${env.WAT_SHELL_HOOK}); nothing recorded yet — run any command`);
  } else if (hook) {
    bad(
      `shell hook has written ${historyFile(env)} before (${ago(hook.started + hook.duration)}) but is not loaded in this shell`,
      `add to ~/.${sh}rc and open a new terminal:  ${installLine(sh)}`,
    );
  } else {
    bad("shell hook not installed — wat can't see which command failed", `add to ~/.${sh}rc and open a new terminal:  ${installLine(sh)}`);
  }

  // App
  const probe = await probeApp(env);
  if (probe.reachable && probe.runtime) {
    ok(`wat app reachable on 127.0.0.1:${probe.runtime.port} (pid ${probe.runtime.pid})`);
    if (probe.warning) bad(probe.warning, `chmod 600 ${runtimeFile(env)}`);
  } else if (probe.runtime) {
    bad("wat app not answering (runtime.json is stale)", "start the wat app");
  } else {
    let exists = true;
    try {
      statSync(runtimeFile(env));
    } catch {
      exists = false;
    }
    bad(
      exists ? `can't use ${runtimeFile(env)}${probe.warning ? ` — ${probe.warning}` : ""}` : `wat app not running (no ${runtimeFile(env)})`,
      env.WAT_APP_CMD ? "start the wat app (or just run `wat` — WAT_APP_CMD is set)" : "start the wat app",
    );
  }

  // Output capture
  const mac = platform === "darwin" ? macTerminal(env) : null;
  if (env.TMUX) {
    const r = spawnSync("tmux", ["display-message", "-p", "#{pane_id}"], { encoding: "utf8", timeout: 2000 });
    if (r.status === 0) ok(`output capture: tmux scrollback (pane ${env.TMUX_PANE ?? r.stdout.trim()})`);
    else bad("inside tmux, but the tmux command failed", "make sure `tmux` is on PATH");
  } else if (mac === "iTerm.app") {
    ok("output capture: iTerm2 scrollback (asks for Automation permission the first time)");
  } else if (mac === "Apple_Terminal") {
    ok("output capture: Terminal.app scrollback (asks for Automation permission the first time)");
  } else {
    info("output capture: this terminal's scrollback can't be read (works in tmux, iTerm2 and Terminal.app)");
  }
  info("tip: for full output anywhere, pipe it — cmd 2>&1 | wat — or run it under wat: wat run -- cmd");

  out.push("", failures === 0 ? "all good." : `${failures} problem${failures === 1 ? "" : "s"} found.`);
  process.stdout.write(out.join("\n") + "\n");
  return failures === 0 ? 0 : 1;
}
