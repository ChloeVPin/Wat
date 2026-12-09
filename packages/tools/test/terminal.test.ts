import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { which } from "../src/node/exec.ts";
import { createNodeTools } from "../src/node/index.ts";
import { captureTerminal, sendToTerminal, tmuxPaneFor } from "../src/node/terminal.ts";
import { sandbox, sh, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tty = "";
const hasTmux = !!which("tmux");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(needle: string): Promise<string> {
  let text = "";
  for (let i = 0; i < 60; i++) {
    text = (await captureTerminal({ tty }))?.text ?? "";
    if (text.includes(needle)) return text;
    await sleep(100);
  }
  return text;
}

describe.skipIf(!hasTmux)("tmux", () => {
  beforeAll(() => {
    sb = sandbox();
    // a private tmux server: its socket lives in the sandbox, not in /tmp/tmux-<uid>
    process.env.TMUX_TMPDIR = path.join(sb.base, "tmux");
    mkdirSync(process.env.TMUX_TMPDIR);
    sh(sb.base, "tmux", "-f", "/dev/null", "new-session", "-d", "-x", "200", "-y", "50", "-s", "wat-test", "env", "PS1=$ ", "sh");
    tty = sh(sb.base, "tmux", "list-panes", "-a", "-F", "#{pane_tty}");
  });
  afterAll(() => {
    try { sh(sb.base, "tmux", "kill-server"); } catch { /* already gone */ }
    delete process.env.TMUX_TMPDIR;
  });

  it("finds the pane for a tty, and nothing for an unknown tty", async () => {
    expect(tty).toMatch(/^\/dev\//);
    expect(await tmuxPaneFor(tty)).toMatch(/^%\d+$/);
    expect(await tmuxPaneFor(tty.replace("/dev/", ""))).toMatch(/^%\d+$/);
    expect(await tmuxPaneFor("/dev/pts/99999")).toBeNull();
    expect(await tmuxPaneFor()).toBeNull(); // not inside tmux, no tty given
    expect(await tmuxPaneFor("$(touch /tmp/x)")).toBeNull();
  });

  it("types a command literally and captures the screen", async () => {
    const res = await sendToTerminal("echo wat-$((40+2)) 'a;b' \"$HOME\" # Enter C-c", { tty });
    expect(res).toMatchObject({ ok: true, method: "tmux" });
    const text = await waitFor(`wat-42 a;b ${sb.home}`);
    expect(text).toContain(`wat-42 a;b ${sb.home}`);
    const cap = await captureTerminal({ tty });
    expect(cap?.method).toBe("tmux");
  });

  it("a command starting with a dash is not read as tmux options", async () => {
    expect(await sendToTerminal("-t nonsense", { tty })).toMatchObject({ ok: true, method: "tmux" });
    expect(await waitFor("-t nonsense")).toContain("-t nonsense");
  });

  it("refuses empty and multi-line commands", async () => {
    expect(await sendToTerminal("", { tty })).toMatchObject({ ok: false });
    expect(await sendToTerminal("echo a\necho b", { tty })).toMatchObject({ ok: false });
  });

  it("command_rerun sends the recorded command with env to the recorded tty", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"), JSON.stringify({ id: "h_t", cmd: "sh -c 'echo port=$PORT msg=$MSG'", cwd: "/", exit: 1, started: 1, duration: 0, tty }) + "\n");
    const res = await createNodeTools().command_rerun({ historyId: "h_t", env: { PORT: "3001", MSG: "it's ok" } });
    expect(res).toMatchObject({ ok: true, method: "tmux", command: `PORT=3001 MSG='it'\\''s ok' sh -c 'echo port=$PORT msg=$MSG'` });
    expect(await waitFor("port=3001 msg=it's ok")).toContain("port=3001 msg=it's ok");
  });
});

describe("captureTerminal", () => {
  it("returns null when no terminal can be read", async () => {
    if (process.platform !== "linux") return;
    const saved = process.env.TMUX_TMPDIR;
    process.env.TMUX_TMPDIR = "/nonexistent-wat-test";
    try {
      expect(await captureTerminal({})).toBeNull();
      expect(await captureTerminal({ tty: "/dev/pts/99999" })).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.TMUX_TMPDIR; else process.env.TMUX_TMPDIR = saved;
    }
  });
});
