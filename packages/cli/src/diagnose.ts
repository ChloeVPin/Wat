import { statSync } from "node:fs";
import { probeApp } from "./client.ts";
import { detectReader, makeExec, READERS, terminalName, type Exec, type Reader } from "./capture.ts";
import { lastHookEntry, pickEntry, readHistory, type HistoryEntry } from "./history.ts";
import { historyFile, runtimeFile, watHome } from "./paths.ts";
import { detectShell, hookLine, isShell, onPath, rcFile, tilde, type Shell } from "./setup.ts";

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

/** The line to add, and where: `eval "$(wat init zsh)"  in ~/.zshrc`. */
export function installHint(shell: Shell, env: Env = process.env): string {
  return `${hookLine(shell)}  in ${tilde(rcFile(shell, env))}`;
}

function describeEntry(e: HistoryEntry): string {
  const exit = e.exit === null ? "exit ?" : `exit ${e.exit}`;
  return `${oneLine(e.cmd)}  (${exit}, ${ago(e.started + e.duration)})`;
}

const hookShell = (env: Env): Shell | null => (isShell(env.WAT_SHELL_HOOK) ? env.WAT_SHELL_HOOK : null);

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
  const loaded = hookShell(env);
  if (loaded) {
    out.push(`hook:  installed (${loaded}, active in this shell)`);
  } else if (hook) {
    out.push(`hook:  installed (last activity ${ago(hook.started + hook.duration)}), but not loaded in this shell`);
  } else {
    out.push(`hook:  not installed — run  wat setup  (or add  ${installHint(detectShell(env), env)})`);
  }

  const last = pickEntry(entries);
  out.push(last ? `last:  ${describeEntry(last)}` : "last:  nothing recorded yet");
  process.stdout.write(out.join("\n") + "\n");
  return probe.reachable ? 0 : 1;
}

export interface CaptureCheck {
  level: "ok" | "info" | "fail";
  text: string;
  fix?: string;
}

/** Exactly which capture path works in this terminal, by trying it. */
export function checkCapture(env: Env, platform: NodeJS.Platform = process.platform, exec: Exec = makeExec(env)): CaptureCheck {
  const reader = detectReader(env, platform);
  if (!reader) {
    const name = terminalName(env) ?? "this terminal";
    return {
      level: "info",
      text: `output capture here: ${name} doesn't let other programs read its output`,
      fix: "send it yourself — cmd 2>&1 | wat, or wat run -- cmd — or work inside tmux or Zellij",
    };
  }
  const r = reader.read(env, exec);
  if (!r.ok) return { level: "fail", text: `output capture here: ${reader.name} — ${r.why}`, fix: r.fix ?? `cmd 2>&1 | wat  works meanwhile` };
  const lines = r.text.replace(/\s+$/, "").split("\n").length;
  return { level: "ok", text: `output capture here: ${reader.name} via ${reader.via} (read ${lines} line${lines === 1 ? "" : "s"} just now)` };
}

/** One line per terminal wat knows how to read, and what it takes. */
export function captureTable(here: Reader | null): string[] {
  const rows: Array<[string, string]> = [
    ["tmux, Zellij, WezTerm", "built in"],
    ["kitty", `needs  ${READERS.find((r) => r.source === "kitty")!.needs!}`],
    ["iTerm2, Terminal (macOS)", `needs ${READERS.find((r) => r.source === "iterm")!.needs!}`],
    ["anything else", "cmd 2>&1 | wat   or   wat run -- cmd"],
  ];
  const width = Math.max(...rows.map(([a]) => a.length));
  return rows.map(([a, b]) => `        ${a.padEnd(width)}   ${b}${here && a.includes(here.name) ? "   ← this terminal" : ""}`);
}

/** `wat doctor` — a checklist; exit 0 when nothing is broken. */
export async function doctor(env: Env = process.env, platform: NodeJS.Platform = process.platform): Promise<number> {
  let failures = 0;
  const out: string[] = [];
  const ok = (m: string): number => out.push(`  ok    ${m}`);
  const info = (m: string, fix?: string): void => {
    out.push(`  --    ${m}`);
    if (fix) out.push(`        → ${fix}`);
  };
  const bad = (m: string, fix: string): void => {
    failures++;
    out.push(`  FAIL  ${m}`, `        → ${fix}`);
  };

  out.push(`wat doctor  (WAT_HOME=${tilde(watHome(env))})`, "");

  // Shell hook
  const entries = readHistory(env);
  const hook = lastHookEntry(entries);
  const loaded = hookShell(env);
  const sh = loaded ?? detectShell(env);
  const setupFix = `run  wat setup  (or add  ${installHint(sh, env)}), then open a new terminal`;
  if (loaded && hook) {
    ok(`shell hook loaded (${loaded}); last command recorded ${ago(hook.started + hook.duration)}`);
  } else if (loaded) {
    ok(`shell hook loaded (${loaded}); nothing recorded yet — run any command`);
  } else if (hook) {
    bad(`shell hook has written ${tilde(historyFile(env))} before (${ago(hook.started + hook.duration)}) but is not loaded in this shell`, setupFix);
  } else {
    bad("shell hook not installed — wat can't see which command failed", setupFix);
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

  // Output capture: try the path this terminal would use, right now.
  const cap = checkCapture(env, platform);
  if (cap.level === "ok") ok(cap.text);
  else if (cap.level === "info") info(cap.text, cap.fix);
  else bad(cap.text, cap.fix!);

  // Failure nudge
  if (env.WAT_NUDGE === "0") {
    info("failure nudge off (WAT_NUDGE=0)");
  } else if (!loaded) {
    info("failure nudge: comes with the shell hook");
  } else if (sh === "fish" && !onPath("curl", env)) {
    info("failure nudge needs curl in fish", "install curl, or set WAT_NUDGE=0 to silence this");
  } else {
    const where = platform === "darwin" ? "menu-bar" : "tray";
    ok(`failure nudge on: a failed command makes the ${where} duck look up (WAT_NUDGE=0 turns it off)`);
  }

  out.push("", "  output capture in other terminals", ...captureTable(detectReader(env, platform)));
  out.push("", failures === 0 ? "all good." : `${failures} problem${failures === 1 ? "" : "s"} found.`);
  process.stdout.write(out.join("\n") + "\n");
  return failures === 0 ? 0 : 1;
}
