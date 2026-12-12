import assert from "node:assert/strict";
import { test } from "node:test";
import { alertText, formatDuration, fullScreenCommand, shortCommand, shouldNotify, type AlertWhen, type Finished } from "./alerts";

const ran = (command: string, seconds: number, exitCode: number | null = 0, altScreen = false): Finished => ({ command, startedAt: 1_000_000, endedAt: 1_000_000 + seconds * 1000, exitCode, altScreen });
const away: AlertWhen = { notify: true, notifyAfterSec: 10, focused: false, visible: true };

test("durations read the way a person says them", () => {
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(400), "0s");
  assert.equal(formatDuration(8_400), "8s");
  assert.equal(formatDuration(59_400), "59s");
  assert.equal(formatDuration(59_600), "1m");
  assert.equal(formatDuration(60_000), "1m");
  assert.equal(formatDuration(72_000), "1m 12s");
  assert.equal(formatDuration(3_599_000), "59m 59s");
  assert.equal(formatDuration(3_600_000), "1h");
  assert.equal(formatDuration(7_500_000), "2h 5m");
  assert.equal(formatDuration(90_000_000), "25h");
  assert.equal(formatDuration(-5), "0s");
  assert.equal(formatDuration(NaN), "0s");
});

test("a long command that ends while wat is not in front is announced", () => {
  assert.equal(shouldNotify(ran("npm test", 72), away), true);
  assert.equal(shouldNotify(ran("npm test", 72, 1), away), true);
  assert.equal(shouldNotify(ran("cargo build --release", 10), away), true);
});

test("so is one in a tab that isn't showing, though the window has the keyboard", () => {
  assert.equal(shouldNotify(ran("npm test", 72), { ...away, focused: true, visible: false }), true);
});

test("not while the person is looking at it, not when it was quick, not when turned off", () => {
  assert.equal(shouldNotify(ran("npm test", 72), { ...away, focused: true, visible: true }), false);
  assert.equal(shouldNotify(ran("npm test", 9.9), away), false);
  assert.equal(shouldNotify(ran("npm test", 72), { ...away, notify: false }), false);
});

test("the threshold is the setting's, and never less than a second", () => {
  assert.equal(shouldNotify(ran("make", 3), { ...away, notifyAfterSec: 2 }), true);
  assert.equal(shouldNotify(ran("make", 3), { ...away, notifyAfterSec: 60 }), false);
  assert.equal(shouldNotify(ran("make", 0.5), { ...away, notifyAfterSec: 0 }), false);
  assert.equal(shouldNotify(ran("make", 12), { ...away, notifyAfterSec: NaN }), true);
});

test("a full-screen program is not a job finishing: by its screen", () => {
  assert.equal(shouldNotify(ran("my-tui --dashboard", 300, 0, true), away), false);
  assert.equal(shouldNotify(ran("npm run dev", 300, 0, false), away), true);
});

test("a full-screen program is not a job finishing: by its name", () => {
  for (const cmd of ["vim notes.md", "nvim", "less build.log", "man ls", "htop", "top", "ssh prod", "ssh -p 2222 sam@host", "tmux attach", "watch -n1 date", "sudo vim /etc/hosts", "EDITOR=vim nano x", "git log | less", "/usr/bin/vim x", "python", "python3", "node", "psql", "bash", "git rebase -i HEAD~3", "git add -p", "k9s", "lazygit"]) {
    assert.equal(fullScreenCommand(cmd), true, cmd);
    assert.equal(shouldNotify(ran(cmd, 300), away), false, cmd);
  }
});

test("a job is a job, whatever it has in common with one", () => {
  for (const cmd of ["npm test", "python train.py", "python3 -m pytest", "node build.js", "node -e 'x()'", "bash deploy.sh", "sh -c 'sleep 30'", "psql -f migrate.sql", "psql < dump.sql", "git rebase main", "git commit -m vim", "make less", "sleep 30", "docker build .", "rsync -a a b", "vimgolf put x", "echo ssh", "cat x | python", "lessc a.less"])
    assert.equal(fullScreenCommand(cmd), false, cmd);
});

test("Ctrl+C, a command that never said how it ended, and wat's own line are not announced", () => {
  assert.equal(shouldNotify(ran("npm run dev", 300, 130), away), false);
  assert.equal(shouldNotify(ran("npm run dev", 300, null), away), false);
  assert.equal(shouldNotify({ ...ran("npm run dev", 300), endedAt: null }, away), false);
  assert.equal(shouldNotify(ran("wat why is my disk full", 30), away), false);
  assert.equal(shouldNotify(ran("  ", 30), away), false);
});

test("what it says: finished and how long, or failed and with what", () => {
  assert.deepEqual(alertText({ ...ran("npm test", 72), cwd: "/home/sam/code/site" }, "/home/sam"), { title: "✓ npm test finished in 1m 12s", body: "in ~/code/site" });
  assert.deepEqual(alertText({ ...ran("npm test", 72, 1), cwd: "/home/sam/code/site" }, "/home/sam"), { title: "✗ npm test failed (exit 1)", body: "after 1m 12s in ~/code/site" });
  assert.deepEqual(alertText(ran("make", 11, 2)), { title: "✗ make failed (exit 2)", body: "after 11s" });
  assert.deepEqual(alertText({ ...ran("make", 11), cwd: "/srv/app" }, "/home/sam"), { title: "✓ make finished in 11s", body: "in /srv/app" });
});

test("the command in a notification is one line, bounded, and without secrets", () => {
  assert.equal(shortCommand("npm   run\n build"), "npm run build");
  const long = shortCommand("x".repeat(200));
  assert.equal(long.length, 60);
  assert.ok(long.endsWith("…"));
  const secret = shortCommand("curl -H 'Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' https://api.example.com");
  assert.ok(!secret.includes("abcdefghijklmnopqrstuvwxyz"), secret);
  assert.ok(!alertText(ran("export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 && npm publish", 20)).title.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));
});
