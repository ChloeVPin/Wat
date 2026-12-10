/**
 * The fixes that used to be copy-paste: package_add, chmod_exec, docker_start. Package managers,
 * docker and systemctl are stand-ins on PATH that log how they were called, so nothing here needs
 * the network, root or a daemon, and every refusal can be checked to have run nothing at all.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { dockerStart } from "../src/node/fixes.ts";
import { createGuardedNodeTools, createNodeTools, listActions, undoLast } from "../src/node/index.ts";
import { packageName, packageSpecProblem, TOOLS } from "../src/specs.ts";
import { sandbox, write, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
let tools: ReturnType<typeof createNodeTools>;
let bin: string;
let log: string;
const PATH0 = process.env.PATH ?? "";

/** What the stand-ins were asked to do, one call per line. */
const calls = (): Array<{ bin: string; cwd?: string; args: string[] }> =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const reset = () => writeFileSync(log, "");

/** A package manager that edits package.json the way the real one would, or fails like a 404. */
const FAKE_PM = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: path.basename(process.argv[1]), cwd: process.cwd(), args }) + "\\n");
if (process.env.FAKE_FAIL) { console.error(" ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/nope: Not Found - 404"); process.exit(1); }
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const [verb, ...rest] = args;
const dev = rest.some((a) => a === "-D" || a === "--save-dev" || a === "--dev");
const names = rest.filter((a) => !a.startsWith("-"));
if (verb === "add" || verb === "install") {
  const f = dev ? "devDependencies" : "dependencies";
  pkg[f] = pkg[f] || {};
  for (const n of names) { const at = n.indexOf("@", 1); pkg[f][at > 0 ? n.slice(0, at) : n] = "^16.4.7"; }
} else if (verb === "remove" || verb === "uninstall") {
  for (const f of ["dependencies", "devDependencies"]) if (pkg[f]) for (const n of names) delete pkg[f][n];
}
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2));
`;

/** docker that answers once the daemon "file" exists; systemctl that plays the part FAKE_SYSTEMCTL names. Shell builtins only. */
const FAKE_DOCKER = `#!/bin/sh
printf '{"bin":"docker","args":["%s"]}\\n' "$1" >> "$FAKE_LOG"
if [ -e "$FAKE_UP" ]; then echo 27.3.1; exit 0; fi
echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2
exit 1
`;
const FAKE_SYSTEMCTL = `#!/bin/sh
printf '{"bin":"systemctl","args":["%s","%s","%s"]}\\n' "$1" "$2" "$3" >> "$FAKE_LOG"
case "$FAKE_SYSTEMCTL:$1:$2:$3" in
  desktop:--user:cat:docker-desktop.service) exit 0 ;;
  desktop:--user:start:docker-desktop.service) : > "$FAKE_UP"; exit 0 ;;
  system-ok:--no-ask-password:start:docker.service) : > "$FAKE_UP"; exit 0 ;;
  system-slow:--no-ask-password:start:docker.service) exit 0 ;;
  system-auth:--no-ask-password:start:docker.service) echo "Failed to start docker.service: Interactive authentication required." >&2; exit 1 ;;
esac
echo "No files found for $3." >&2
exit 1
`;

function fake(name: string, body: string) {
  const p = path.join(bin, name);
  writeFileSync(p, body);
  chmodSync(p, 0o755);
}

beforeAll(() => {
  sb = sandbox();
  tools = createNodeTools();
  bin = path.join(sb.base, "bin");
  mkdirSync(bin);
  log = path.join(sb.base, "calls.jsonl");
  process.env.FAKE_LOG = log;
  for (const pm of ["npm", "pnpm", "yarn"]) fake(pm, FAKE_PM);
  process.env.PATH = `${bin}${path.delimiter}${PATH0}`;
});
afterEach(() => {
  delete process.env.FAKE_FAIL;
  process.env.PATH = `${bin}${path.delimiter}${PATH0}`;
});

/** A project under the code root with this package.json and lockfile. */
function project(name: string, pkg: Record<string, unknown>, lockfile: string | null = "pnpm-lock.yaml"): string {
  const dir = path.join(sb.root, name);
  write(path.join(dir, "package.json"), JSON.stringify({ name, ...pkg }, null, 2));
  if (lockfile) write(path.join(dir, lockfile), "");
  return dir;
}
const deps = (dir: string) => JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

describe("package names", () => {
  it("takes plain registry names, scopes and version ranges", () => {
    for (const ok of ["dotenv", "@types/node", "zod@^4", "react@19.1.0", "vite@latest", "lodash.merge", "left-pad@~1.3", "JSONStream", "@scope/pkg@1.x", "typescript@>=5.4"])
      expect(packageSpecProblem(ok), ok).toBeNull();
    expect(packageName("@types/node@^22")).toBe("@types/node");
    expect(packageName("zod@^4")).toBe("zod");
  });

  it("refuses flags, URLs, git:, file:, link:, aliases, paths and tarballs", () => {
    for (const bad of [
      "", "--global", "-g", "git+https://github.com/x/y.git", "github:x/y", "x/y", "file:../lib", "link:../lib", "./lib", "../lib", "/abs/lib",
      "https://evil.example/p.tgz", "evil.tgz", "pkg.tar.gz", "npm:react@18", "react@npm:preact", "dotenv@file:x", "react@>=1 <2", "a@1 || 2",
      "@scope/../x", "@/x", ".hidden", "_under", "node_modules", "dot env", "dotenv;rm", "$(id)", "`id`", "a\nb", "x".repeat(215),
    ])
      expect(packageSpecProblem(bad), JSON.stringify(bad)).not.toBeNull();
  });

  it("the guard turns a bad name away before anything runs", async () => {
    const dir = project("guarded", {});
    reset();
    const g = createGuardedNodeTools();
    await expect(g.package_add!({ cwd: dir, names: ["git+https://evil.example/x.git"] })).rejects.toThrow(/invalid arguments/);
    await expect(g.package_add!({ cwd: dir, names: [] })).rejects.toThrow(/invalid arguments/);
    await expect(g.package_add!({ cwd: dir, names: ["--registry=https://evil.example"] })).rejects.toThrow(/invalid arguments/);
    expect(calls()).toEqual([]);
    expect(TOOLS.package_add.input.safeParse({ cwd: dir, names: ["dotenv", "@types/node@^22"], dev: true }).success).toBe(true);
  });
});

describe("package_add", () => {
  it("adds with the manager the lockfile names, in the project folder, and undo removes exactly that", async () => {
    const dir = project("api", { dependencies: { express: "^4.21.0" } });
    reset();
    const res = await tools.package_add({ cwd: dir, names: ["dotenv"] });
    expect(res).toEqual({ ok: true, manager: "pnpm", project: "api", added: ["dotenv"], command: "pnpm add dotenv", message: "Added dotenv 16.4.7 to api with pnpm." });
    expect(calls()).toEqual([{ bin: "pnpm", cwd: dir, args: ["add", "dotenv"] }]);
    expect(deps(dir).dependencies).toEqual({ express: "^4.21.0", dotenv: "^16.4.7" });
    const last = (await listActions()).at(-1)!;
    expect(last).toMatchObject({ tool: "package_add", inverse: { kind: "package-remove", dir, manager: "pnpm", names: ["dotenv"] } });

    reset();
    expect(await undoLast()).toEqual({ ok: true, message: "Removed dotenv from api." });
    expect(calls()).toEqual([{ bin: "pnpm", cwd: dir, args: ["remove", "dotenv"] }]);
    expect(deps(dir).dependencies).toEqual({ express: "^4.21.0" });
  });

  it("npm with --save-dev; the nearest package.json from a subfolder; packageManager when there is no lockfile", async () => {
    const npm = project("web", {}, "package-lock.json");
    mkdirSync(path.join(npm, "scripts"), { recursive: true });
    reset();
    const res = await tools.package_add({ cwd: path.join(npm, "scripts"), names: ["vitest", "@types/node@^22"], dev: true });
    expect(res).toMatchObject({ ok: true, manager: "npm", project: "web", command: "npm install --save-dev vitest @types/node@^22", added: ["vitest", "@types/node"] });
    expect(calls()).toEqual([{ bin: "npm", cwd: npm, args: ["install", "--save-dev", "vitest", "@types/node@^22"] }]);
    expect(Object.keys(deps(npm).devDependencies ?? {})).toEqual(["vitest", "@types/node"]);

    const yarn = project("site", { packageManager: "yarn@4.5.0" }, null);
    reset();
    expect(await tools.package_add({ cwd: yarn, names: ["zod"] })).toMatchObject({ ok: true, manager: "yarn", command: "yarn add zod" });
    expect(calls()[0]).toEqual({ bin: "yarn", cwd: yarn, args: ["add", "zod"] });
  });

  it("a workspace package uses the lockfile at the workspace root", async () => {
    const mono = path.join(sb.root, "mono");
    write(path.join(mono, "pnpm-lock.yaml"), "");
    write(path.join(mono, "package.json"), JSON.stringify({ name: "mono", private: true }));
    const app = path.join(mono, "packages/app");
    write(path.join(app, "package.json"), JSON.stringify({ name: "@mono/app" }));
    reset();
    expect(await tools.package_add({ cwd: app, names: ["dotenv"] })).toMatchObject({ ok: true, manager: "pnpm", project: "@mono/app" });
    expect(calls()[0]!.cwd).toBe(app);
  });

  it("refuses, running nothing, when it can't be sure", async () => {
    const outside = path.join(sb.base, "elsewhere");
    write(path.join(outside, "package.json"), JSON.stringify({ name: "elsewhere" }));
    write(path.join(outside, "pnpm-lock.yaml"), "");
    const noPkg = path.join(sb.root, "no-pkg");
    mkdirSync(noPkg, { recursive: true });
    const noLock = project("no-lock", {}, null);
    const both = project("both", { packageManager: "yarn@4.5.0" }, "pnpm-lock.yaml");
    const has = project("has-it", { dependencies: { dotenv: "^15.0.0" } });
    const nm = path.join(has, "node_modules/dotenv");
    write(path.join(nm, "package.json"), JSON.stringify({ name: "dotenv" }));
    reset();
    const cases: Array<[Parameters<typeof tools.package_add>[0], RegExp]> = [
      [{ cwd: outside, names: ["dotenv"] }, /outside your code folders/],
      [{ cwd: "relative/dir", names: ["dotenv"] }, /absolute path/],
      [{ cwd: path.join(sb.root, "nope"), names: ["dotenv"] }, /doesn't exist/],
      [{ cwd: noPkg, names: ["dotenv"] }, /no package\.json/],
      [{ cwd: noLock, names: ["dotenv"] }, /no lockfile and no packageManager field/],
      [{ cwd: both, names: ["dotenv"] }, /pnpm-lock\.yaml says pnpm, but package\.json's packageManager says yarn/],
      [{ cwd: has, names: ["dotenv"] }, /already in has-it's package\.json.*pnpm install/],
      [{ cwd: nm, names: ["left-pad"] }, /inside node_modules/],
      [{ cwd: has, names: ["file:../x"] }, /not a package name/],
    ];
    for (const [args, re] of cases) {
      const res = await tools.package_add(args);
      expect(res.ok, JSON.stringify(args)).toBe(false);
      expect(res.message).toMatch(re);
    }
    expect(calls()).toEqual([]);
    expect(deps(has).dependencies).toEqual({ dotenv: "^15.0.0" });
  });

  it("says why the manager failed, and logs nothing to undo", async () => {
    const dir = project("fails", {});
    process.env.FAKE_FAIL = "1";
    const before = (await listActions()).length;
    const res = await tools.package_add({ cwd: dir, names: ["nope"] });
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/^pnpm couldn't add nope: .*404/);
    expect((await listActions()).length).toBe(before);
  });

  it("a manager wat can't find is named, with the command to run", async () => {
    const dir = project("bunny", {}, "bun.lock");
    process.env.PATH = bin; // the stand-ins only, and there is no bun among them
    const res = await tools.package_add({ cwd: dir, names: ["dotenv"] });
    if (res.ok === false && /isn't installed/.test(res.message)) expect(res.message).toBe("bun isn't installed where wat can find it. Run bun add dotenv in your terminal.");
    else expect(res.manager).toBe("bun"); // a machine with bun in a usual place
  });
});

describe("chmod_exec", () => {
  it("adds only the owner's execute bit, and undo takes it away again", async () => {
    const f = path.join(sb.root, "api/scripts/deploy.sh");
    write(f, "#!/bin/sh\necho deploy\n");
    chmodSync(f, 0o644);
    const res = await tools.chmod_exec({ path: f });
    expect(res).toEqual({ ok: true, path: f, mode: "744", message: "~/code/api/scripts/deploy.sh can run now (mode 644 → 744)." });
    expect(statSync(f).mode & 0o777).toBe(0o744);
    expect((await listActions()).at(-1)).toMatchObject({ tool: "chmod_exec", inverse: { kind: "file-mode", path: f, from: 0o644, to: 0o744 } });
    expect(await undoLast()).toEqual({ ok: true, message: "~/code/api/scripts/deploy.sh is back to mode 644." });
    expect(statSync(f).mode & 0o777).toBe(0o644);
  });

  it("after make-it-runnable-and-rerun, undo passes over the typed rerun and takes the bit off", async () => {
    const f = path.join(sb.root, "api/scripts/deploy.sh");
    write(f, "#!/bin/sh\necho deploy\n");
    chmodSync(f, 0o644);
    writeFileSync(path.join(sb.watHome, "history.jsonl"), JSON.stringify({ id: "h_7", cmd: "./scripts/deploy.sh", cwd: path.join(sb.root, "api"), exit: 126, started: 5, duration: 0, tty: "" }) + "\n");
    const t = createNodeTools({ clipboard: () => true });
    expect((await t.chmod_exec({ path: f })).ok).toBe(true);
    expect(await t.command_rerun({ historyId: "h_7" })).toMatchObject({ ok: true, command: "./scripts/deploy.sh" });
    expect((await listActions()).map((a) => a.tool).slice(-2)).toEqual(["chmod_exec", "command_rerun"]);
    expect(await undoLast()).toEqual({ ok: true, message: "~/code/api/scripts/deploy.sh is back to mode 644." });
    expect(statSync(f).mode & 0o777).toBe(0o644);
  });

  it("a file that could already run is left alone, with nothing to undo", async () => {
    const f = path.join(sb.root, "api/scripts/ok.sh");
    write(f, "#!/bin/sh\n");
    chmodSync(f, 0o755);
    const before = (await listActions()).length;
    expect(await tools.chmod_exec({ path: f })).toMatchObject({ ok: true, mode: "755", message: expect.stringMatching(/could already run/) });
    expect((await listActions()).length).toBe(before);
  });

  it("undo leaves a mode that changed since", async () => {
    const f = path.join(sb.root, "api/scripts/changed.sh");
    write(f, "#!/bin/sh\n");
    chmodSync(f, 0o600);
    await tools.chmod_exec({ path: f });
    chmodSync(f, 0o750);
    expect(await undoLast()).toMatchObject({ ok: false, message: expect.stringMatching(/mode changed since \(now 750\)/) });
    expect(statSync(f).mode & 0o777).toBe(0o750);
  });

  it("refuses symlinks, folders, .git, paths outside the roots and relative paths", async () => {
    const target = path.join(sb.root, "api/scripts/real.sh");
    write(target, "#!/bin/sh\n");
    chmodSync(target, 0o644);
    const link = path.join(sb.root, "api/scripts/link.sh");
    symlinkSync(target, link);
    const outsideDir = path.join(sb.base, "outside");
    write(path.join(outsideDir, "x.sh"), "#!/bin/sh\n");
    chmodSync(path.join(outsideDir, "x.sh"), 0o644);
    symlinkSync(outsideDir, path.join(sb.root, "api/linked-dir"));
    const hook = path.join(sb.root, "api/.git/hooks/pre-commit");
    write(hook, "#!/bin/sh\n");
    chmodSync(hook, 0o644);
    const cases: Array<[string, RegExp]> = [
      [link, /is a symlink/],
      [path.join(sb.root, "api/scripts"), /isn't a regular file/],
      [hook, /inside \.git/],
      [path.join(outsideDir, "x.sh"), /outside your code folders/],
      [path.join(sb.root, "api/linked-dir/x.sh"), /outside your code folders/],
      ["scripts/real.sh", /absolute path/],
      [path.join(sb.root, "api/scripts/missing.sh"), /doesn't exist/],
    ];
    for (const [p, re] of cases) {
      const res = await tools.chmod_exec({ path: p });
      expect(res.ok, p).toBe(false);
      expect(res.message, p).toMatch(re);
    }
    expect(statSync(target).mode & 0o777).toBe(0o644);
    expect(statSync(path.join(outsideDir, "x.sh")).mode & 0o777).toBe(0o644);
    expect(statSync(hook).mode & 0o777).toBe(0o644);
  });
});

describe("docker_start", () => {
  const up = () => path.join(sb.base, "docker-up");
  const linux = { platform: "linux" as const, waitMs: 1500, pollMs: 40 };
  beforeAll(() => {
    fake("docker", FAKE_DOCKER);
    fake("systemctl", FAKE_SYSTEMCTL);
    process.env.FAKE_UP = up();
  });
  afterEach(() => {
    delete process.env.FAKE_SYSTEMCTL;
    rmSync(up(), { force: true });
  });
  const onlyFakes = () => { process.env.PATH = bin; };
  const neverSudo = () => expect(readFileSync(log, "utf8")).not.toMatch(/sudo/);

  it("says so when Docker is already running, and starts nothing", async () => {
    onlyFakes();
    writeFileSync(up(), "");
    reset();
    expect(await dockerStart(linux)).toEqual({ ok: true, running: true, message: "Docker was already running." });
    expect(calls().map((c) => c.bin)).toEqual(["docker"]);
  });

  it("starts Docker Desktop's own unit, then waits for the daemon to answer", async () => {
    onlyFakes();
    process.env.FAKE_SYSTEMCTL = "desktop";
    reset();
    const res = await dockerStart(linux);
    expect(res).toMatchObject({ ok: true, running: true, message: expect.stringMatching(/^Docker is running\. Docker Desktop took \d+ s to start\.$/) });
    expect(calls().filter((c) => c.bin === "systemctl").map((c) => c.args.join(" "))).toEqual(["--user cat docker-desktop.service", "--user start docker-desktop.service"]);
    neverSudo();
  });

  it("the system service only without a password: --no-ask-password, never sudo", async () => {
    onlyFakes();
    process.env.FAKE_SYSTEMCTL = "system-ok";
    reset();
    expect(await dockerStart(linux)).toMatchObject({ ok: true, running: true });
    expect(calls().some((c) => c.bin === "systemctl" && c.args.join(" ") === "--no-ask-password start docker.service")).toBe(true);

    process.env.FAKE_SYSTEMCTL = "system-auth";
    rmSync(up(), { force: true });
    reset();
    expect(await dockerStart(linux)).toEqual({ ok: false, running: false, message: "Starting Docker needs your password, and wat never asks for it. Run: sudo systemctl start docker" });
    neverSudo();
  });

  it("tells the truth when the daemon never answers", async () => {
    onlyFakes();
    process.env.FAKE_SYSTEMCTL = "system-slow";
    reset();
    const res = await dockerStart({ ...linux, waitMs: 300 });
    expect(res).toEqual({ ok: false, running: false, message: "Docker didn't start in 1 s: Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" });
  });

  it("without systemctl, or on a Mac without Docker Desktop, says what to do instead", async () => {
    process.env.PATH = path.join(sb.base, "empty-bin");
    expect(await dockerStart(linux)).toMatchObject({ ok: false, message: expect.stringMatching(/no systemctl/) });
    if (!existsSync("/Applications/Docker.app")) expect(await dockerStart({ ...linux, platform: "darwin" })).toMatchObject({ ok: false, message: expect.stringMatching(/Docker Desktop isn't installed/) });
  });
});
