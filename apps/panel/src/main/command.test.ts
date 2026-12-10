/**
 * "wat in your terminal" (./command.ts) and the packaged `wat` command (../../cli): it only ever
 * does what it showed, never touches a `wat` that isn't its own, and the command finds its app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appImageScript, defaultShell, install, plan } from "./command";

const CLI = path.join(__dirname, "../../cli");

function sandbox(t: { after: (f: () => void) => void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wat-command-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const resources = path.join(root, "app", "resources");
  fs.mkdirSync(path.join(resources, "cli"), { recursive: true });
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(resources, "cli", "wat"), "#!/bin/sh\n", { mode: 0o755 });
  const where = (over: Partial<Parameters<typeof plan>[0]> = {}) => ({
    packaged: true, resources, appImage: null, appDir: null, home, platform: "linux" as const,
    env: { HOME: home, PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" }, ...over,
  });
  return { root, home, resources, where, bin: path.join(home, ".local", "bin", "wat"), rc: path.join(home, ".zshrc") };
}

test("shows the link and the rc lines, then makes exactly those", (t) => {
  const s = sandbox(t);
  fs.writeFileSync(s.rc, "alias ll='ls -l'\n");
  const p = plan(s.where(), "zsh");
  assert.equal(p.link.state, "missing");
  assert.equal(p.link.shown, "~/.local/bin/wat");
  assert.deepEqual(p.hook.lines, ["# wat: knows which command just failed", 'export PATH="$HOME/.local/bin:$PATH"', 'eval "$(wat init zsh)"']);
  assert.equal(p.done, false);

  const r = install(s.where(), "zsh", p.token, { link: true, hook: true });
  assert.equal(r.ok, true);
  assert.equal(fs.readlinkSync(s.bin), path.join(s.resources, "cli", "wat"));
  assert.equal(fs.readFileSync(s.rc, "utf8"), "alias ll='ls -l'\n\n" + p.hook.lines.join("\n") + "\n");
  assert.ok(r.ok && r.backup?.startsWith("~/.zshrc.wat-backup-"));
  assert.equal(fs.readFileSync(path.join(s.home, r.ok ? r.backup!.slice(2) : ""), "utf8"), "alias ll='ls -l'\n");
  assert.equal(r.plan.done, true);
  assert.equal(r.plan.link.state, "ours");
  assert.equal(r.plan.hook.already, 5);
});

test("refuses when anything changed since it was shown, and writes nothing", (t) => {
  const s = sandbox(t);
  const p = plan(s.where(), "zsh");
  fs.writeFileSync(s.rc, "# written meanwhile\n");
  const r = install(s.where(), "zsh", p.token, { link: true, hook: true });
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.message : "", /changed since this was shown/);
  assert.equal(fs.existsSync(s.bin), false);
  assert.equal(fs.readFileSync(s.rc, "utf8"), "# written meanwhile\n");
});

test("never replaces a wat that isn't its own, but still adds the hook", (t) => {
  const s = sandbox(t);
  fs.mkdirSync(path.dirname(s.bin), { recursive: true });
  fs.writeFileSync(s.bin, "#!/bin/sh\necho mine\n", { mode: 0o755 });
  const p = plan(s.where({ env: { HOME: s.home, PATH: `${path.dirname(s.bin)}:/usr/bin`, SHELL: "/bin/zsh" } }), "zsh");
  assert.equal(p.link.state, "theirs");
  assert.deepEqual(p.hook.lines, ["# wat: knows which command just failed", 'eval "$(wat init zsh)"'], "~/.local/bin is on PATH: no PATH line");
  const r = install(s.where({ env: { HOME: s.home, PATH: `${path.dirname(s.bin)}:/usr/bin`, SHELL: "/bin/zsh" } }), "zsh", p.token, { link: true, hook: true });
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(s.bin, "utf8"), "#!/bin/sh\necho mine\n");
  assert.match(fs.readFileSync(s.rc, "utf8"), /eval "\$\(wat init zsh\)"/);
});

test("replaces its own link when the app moved; leaves the rc file alone when asked to", (t) => {
  const s = sandbox(t);
  fs.mkdirSync(path.dirname(s.bin), { recursive: true });
  fs.symlinkSync("/Applications/old/wat.app/Contents/Resources/cli/wat", s.bin);
  const p = plan(s.where(), "bash");
  assert.equal(p.link.state, "stale");
  assert.equal(p.link.was, "/Applications/old/wat.app/Contents/Resources/cli/wat");
  const r = install(s.where(), "bash", p.token, { link: true, hook: false });
  assert.equal(r.ok, true);
  assert.equal(fs.readlinkSync(s.bin), path.join(s.resources, "cli", "wat"));
  assert.equal(fs.existsSync(path.join(s.home, ".bashrc")), false);
});

test("fish gets its own PATH line; an AppImage gets a script that runs the AppImage", (t) => {
  const s = sandbox(t);
  const image = path.join(s.root, "Apps", "it's wat.AppImage");
  const w = s.where({ appImage: image });
  const p = plan(w, "fish");
  assert.equal(p.hook.lines[1], "set -gx PATH $HOME/.local/bin $PATH");
  assert.equal(p.link.script, true);
  const r = install(w, "fish", p.token, { link: true, hook: true });
  assert.equal(r.ok, true);
  const text = fs.readFileSync(s.bin, "utf8");
  assert.equal(text, appImageScript(image));
  assert.equal(fs.statSync(s.bin).mode & 0o777, 0o755);
  assert.match(text, /WAT_APP='.*it'\\''s wat\.AppImage' exec '.*it'\\''s wat\.AppImage' -e /);
  assert.equal(plan(w, "fish").link.state, "ours");
  // Another AppImage (a newer download) replaces it.
  assert.equal(plan(s.where({ appImage: path.join(s.root, "wat-2.AppImage") }), "fish").link.state, "stale");
});

test("the AppImage script answers `wat init <shell>` itself, byte for byte, without opening the AppImage", (t) => {
  const s = sandbox(t);
  const hooks = path.join(__dirname, "../../../../packages/cli/src/hooks");
  fs.mkdirSync(path.join(s.resources, "cli", "hooks"));
  for (const sh of ["zsh", "bash", "fish"]) fs.copyFileSync(path.join(hooks, `wat.${sh}`), path.join(s.resources, "cli", "hooks", `wat.${sh}`));
  // A stand-in AppImage that says it was started.
  const image = path.join(s.root, "wat.AppImage");
  fs.writeFileSync(image, '#!/bin/sh\necho "appimage $*"\n', { mode: 0o755 });
  const w = s.where({ appImage: image });
  const p = plan(w, "zsh");
  assert.equal(install(w, "zsh", p.token, { link: true, hook: false }).ok, true);
  assert.equal(plan(w, "zsh").link.state, "ours");
  const env = { PATH: "/usr/bin:/bin" };
  for (const sh of ["zsh", "bash", "fish"]) assert.equal(execFileSync(s.bin, ["init", sh], { encoding: "utf8", env }), fs.readFileSync(path.join(hooks, `wat.${sh}`), "utf8"));
  assert.match(execFileSync(s.bin, ["init", "tcsh"], { encoding: "utf8", env }), /^appimage -e .* -- --no-sandbox init tcsh$/m);
  assert.match(execFileSync(s.bin, ["doctor"], { encoding: "utf8", env }), /--no-sandbox doctor$/m);
  // New hooks in the app (an update in place): the script is stale and gets offered again.
  fs.appendFileSync(path.join(s.resources, "cli", "hooks", "wat.zsh"), "# new\n");
  assert.equal(plan(w, "zsh").link.state, "stale");
});

test("only the installed app offers it", (t) => {
  const s = sandbox(t);
  const p = plan(s.where({ packaged: false }), "zsh");
  assert.equal(p.available, false);
  const r = install(s.where({ packaged: false }), "zsh", p.token, { link: true, hook: true });
  assert.equal(r.ok, false);
  assert.equal(fs.existsSync(s.bin), false);
});

/** A fake app around the real launcher: an "executable" that prints how it was started. */
function fakeApp(root: string, layout: "linux" | "mac") {
  const contents = layout === "mac" ? path.join(root, "wat.app", "Contents") : path.join(root, "wat");
  const cli = path.join(contents, layout === "mac" ? "Resources" : "resources", "cli");
  const exe = layout === "mac" ? path.join(contents, "MacOS", "wat") : path.join(contents, "wat-app");
  fs.mkdirSync(cli, { recursive: true });
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.copyFileSync(path.join(CLI, "wat"), path.join(cli, "wat"));
  fs.chmodSync(path.join(cli, "wat"), 0o755);
  fs.writeFileSync(exe, '#!/bin/sh\nprintf "%s\\n" "node=$ELECTRON_RUN_AS_NODE" "app=$WAT_APP" "$@"\n', { mode: 0o755 });
  return { cli, exe };
}

test("the packaged command runs the CLI on its own app's runtime, through a link (Linux layout)", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wat-launcher-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { cli, exe } = fakeApp(root, "linux");
  fs.mkdirSync(path.join(root, "bin"));
  fs.symlinkSync(path.join(cli, "wat"), path.join(root, "bin", "wat"));
  const out = execFileSync(path.join(root, "bin", "wat"), ["why", "is it slow"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  assert.deepEqual(out.trim().split("\n"), ["node=1", `app=${fs.realpathSync(exe)}`, path.join(fs.realpathSync(cli), "run.mjs"), "why", "is it slow"]);
});

test("`wat init <shell>` prints the CLI's own hook without starting the runtime", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wat-launcher-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { cli } = fakeApp(root, "linux");
  fs.mkdirSync(path.join(cli, "hooks"));
  for (const sh of ["zsh", "bash", "fish"]) {
    fs.copyFileSync(path.join(__dirname, "../../../../packages/cli/src/hooks", `wat.${sh}`), path.join(cli, "hooks", `wat.${sh}`));
    const out = execFileSync(path.join(cli, "wat"), ["init", sh], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    assert.equal(out, fs.readFileSync(path.join(__dirname, "../../../../packages/cli/src/hooks", `wat.${sh}`), "utf8"));
    assert.doesNotMatch(out, /node=1/);
  }
  // Anything else goes to the CLI.
  assert.match(execFileSync(path.join(cli, "wat"), ["init"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } }), /node=1/);
  assert.match(execFileSync(path.join(cli, "wat"), ["init", "tcsh"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } }), /node=1/);
});

test("the packaged command finds the .app it is in (macOS layout)", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wat-launcher-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { cli } = fakeApp(root, "mac");
  const out = execFileSync(path.join(cli, "wat"), ["--version"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  assert.deepEqual(out.trim().split("\n"), ["node=1", `app=${fs.realpathSync(path.join(root, "wat.app"))}`, path.join(fs.realpathSync(cli), "run.mjs"), "--version"]);
});

test("through an AppImage, the CLI gets your PATH back and its own arguments", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wat-launcher-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.copyFileSync(path.join(CLI, "run.mjs"), path.join(root, "run.mjs"));
  fs.writeFileSync(path.join(root, "wat.mjs"), "export const main = async (argv) => (console.log(JSON.stringify({ argv, env: process.env })), 0);\n");
  const mount = "/tmp/.mount_watAbC";
  // What AppRun hands over: `-e <loader> -- --no-sandbox args`, its mount first on PATH.
  const out = execFileSync(process.execPath, ["-e", `import(${JSON.stringify(path.join(root, "run.mjs"))})`, "--", "--no-sandbox", "run", "--", "make"], {
    encoding: "utf8",
    env: { PATH: `${mount}:${mount}/usr/sbin:/usr/bin:/bin`, LD_LIBRARY_PATH: `${mount}/usr/lib`, APPDIR: mount, APPIMAGE: "/home/me/wat.AppImage", WAT_APPIMAGE_CLI: "1", ELECTRON_RUN_AS_NODE: "1", WAT_APP: "/home/me/wat.AppImage" },
  });
  const { argv, env } = JSON.parse(out) as { argv: string[]; env: Record<string, string> };
  assert.deepEqual(argv, ["run", "--", "make"]);
  assert.equal(env.PATH, "/usr/bin:/bin");
  for (const k of ["LD_LIBRARY_PATH", "APPDIR", "APPIMAGE", "WAT_APPIMAGE_CLI", "ELECTRON_RUN_AS_NODE"]) assert.equal(env[k], undefined, k);
  assert.equal(env.WAT_APP, "/home/me/wat.AppImage");
});

test("the shell to set up is $SHELL first (the one this session runs), then the account's", () => {
  assert.equal(defaultShell({ SHELL: "/usr/bin/fish" }, "linux", () => "/bin/bash"), "fish");
  assert.equal(defaultShell({}, "linux", () => "/bin/zsh"), "zsh");
  assert.equal(defaultShell({ SHELL: "/bin/tcsh" }, "linux", () => "/bin/bash"), "bash", "a shell wat has no hook for is passed over");
  assert.equal(defaultShell({}, "darwin", () => null), "zsh");
  assert.equal(defaultShell({}, "linux", () => { throw new Error("no passwd entry"); }), "bash");
});

test("Settings reports the hook file by file, opens on the shell set up, and never on a file wat didn't use", (t) => {
  const s = sandbox(t);
  const config = path.join(s.root, "wat", "config.json");
  const w = s.where({ config });
  // set up for bash by `wat setup` (not through Settings), while $SHELL is zsh
  fs.writeFileSync(path.join(s.home, ".bashrc"), 'alias ll="ls -l"\neval "$(wat init bash)"\n');
  let p = plan(w);
  assert.equal(p.shell, "bash", "the shell whose file has the hook, not a zsh file wat never touched");
  assert.deepEqual(p.hooks, [{ shell: "bash", shown: "~/.bashrc", line: 2 }]);
  assert.deepEqual(p.shells, ["zsh", "bash", "fish"], "$SHELL's first");

  // both have it: $SHELL's file first
  fs.writeFileSync(s.rc, 'eval "$(wat init zsh)"\n');
  p = plan(w);
  assert.equal(p.shell, "zsh");
  assert.deepEqual(p.hooks.map((h) => h.shown), ["~/.zshrc", "~/.bashrc"]);

  // the shell chosen in Settings is saved, other settings kept, and is where Settings opens next time
  fs.rmSync(s.rc);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ provider: { kind: "agent", agent: "codex" } }));
  const fishPlan = plan(w, "fish");
  const r = install(w, "fish", fishPlan.token, { hook: true });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(config, "utf8")), { provider: { kind: "agent", agent: "codex" }, shell: "fish" });
  p = plan(w);
  assert.equal(p.shell, "fish");
  assert.deepEqual(p.hooks.map((h) => h.shown), ["~/.bashrc", "~/.config/fish/config.fish"]);
  assert.equal(plan(w, "zsh").shell, "zsh", "asking for one still shows that one");
});
