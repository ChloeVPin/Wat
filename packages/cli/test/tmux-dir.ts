/**
 * Runs before every test file. Each tmux server a test starts gets its socket under a private
 * TMUX_TMPDIR (tmux puts sockets in $TMUX_TMPDIR/tmux-<uid>/), never in /tmp/tmux-<uid> next to the
 * developer's own servers. When the file is done, any server a failed test left running is
 * stopped and the directory is removed, sockets included.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// (short: a socket path must fit in 104 bytes on macOS, whose tmpdir is already ~50)
const dir = mkdtempSync(join(tmpdir(), "wat-tmux-"));
process.env.TMUX_TMPDIR = dir;

afterAll(() => {
  const sockets = join(dir, `tmux-${process.getuid?.() ?? 0}`);
  for (const s of existsSync(sockets) ? readdirSync(sockets) : [])
    spawnSync("tmux", ["-S", join(sockets, s), "kill-server"], { stdio: "ignore", timeout: 5000 });
  rmSync(dir, { recursive: true, force: true });
  delete process.env.TMUX_TMPDIR;
});
