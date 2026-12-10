/**
 * Fixes that used to end in copy-paste: add the package a script can't find, start Docker, let a
 * script run. Each acts only on what its button's question named, checks all of it again here (the
 * screen's word is never enough), runs programs with argument arrays (never a shell), and leaves a
 * way back where there is one.
 */
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { redact } from "../redact.ts";
import { packageName, packageSpecProblem, type ToolOutput } from "../specs.ts";
import { getRoots, isInside } from "./allowlist.ts";
import { run, sleep, which } from "./exec.ts";
import { withInverse } from "./inverse.ts";
import { LOCKFILES } from "./toolchain.ts";

export const MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;
export type Manager = (typeof MANAGERS)[number];
const isManager = (v: unknown): v is Manager => (MANAGERS as readonly unknown[]).includes(v);

/** `~/code/api` for a path under the home directory: how the user writes it. */
export function tilde(p: string, home: string = os.homedir()): string {
  return home && (p === home || p.startsWith(home + path.sep)) ? "~" + p.slice(home.length) : p;
}

/** A sentence ends once: "…running?" stays as it is, "…failed" gets its full stop. */
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The code root a realpath is in (or is), else null. */
function rootOf(p: string, home?: string): string | null {
  return getRoots(home).find((r) => r === p || isInside(p, r)) ?? null;
}

// ───────────────────────── package_add ─────────────────────────

export type Project = { dir: string; root: string; name: string; pkg: Record<string, unknown> };

async function readPkg(dir: string): Promise<Record<string, unknown> | null> {
  try {
    const v = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The project `cwd` is in: the nearest package.json at or above it, never above its code root, never in node_modules. */
export async function findProject(cwd: string, home?: string): Promise<Project | { error: string }> {
  const h = home ?? os.homedir();
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || cwd.includes("\0")) return { error: "The project folder must be an absolute path." };
  const real = await fs.realpath(cwd).catch(() => "");
  if (!real) return { error: `${tilde(cwd, h)} doesn't exist.` };
  const root = rootOf(real, home);
  if (!root) return { error: `${tilde(real, h)} is outside your code folders, so wat won't change it.` };
  if (path.relative(root, real).split(path.sep).some((s) => s === "node_modules" || s === ".git")) return { error: `${tilde(real, h)} is inside node_modules or .git, not a project of yours.` };
  for (let dir = real; ; dir = path.dirname(dir)) {
    const file = path.join(dir, "package.json");
    const st = await fs.lstat(file).catch(() => null);
    if (st?.isFile()) {
      const pkg = await readPkg(dir);
      if (!pkg) return { error: `${tilde(file, h)} isn't valid JSON, so wat won't touch it.` };
      return { dir, root, name: typeof pkg.name === "string" && pkg.name.trim() ? pkg.name.trim() : path.basename(dir), pkg };
    }
    if (dir === root || path.dirname(dir) === dir) break;
  }
  return { error: `There's no package.json in ${tilde(real, h)}, so there is no Node project to add to.` };
}

/**
 * Which package manager the project uses, from its lockfile or its packageManager field (the
 * nearest of each, up to the code root, where a workspace keeps them). Never guessed: with
 * neither, or the two disagreeing, there is no answer.
 */
export async function detectManager(dir: string, root: string): Promise<{ manager: Manager; from: string } | { error: string }> {
  let lock: { manager: Manager; file: string } | null = null;
  let declared: { manager: Manager; file: string } | null = null;
  for (let d = dir; ; d = path.dirname(d)) {
    if (!lock) for (const [file, pm] of LOCKFILES) if (isManager(pm) && existsSync(path.join(d, file))) { lock = { manager: pm, file }; break; }
    if (!declared) {
      const field = (await readPkg(d))?.packageManager;
      const m = typeof field === "string" ? /^(npm|pnpm|yarn|bun)@/.exec(field.trim()) : null;
      if (m) declared = { manager: m[1] as Manager, file: "package.json" };
    }
    if ((lock && declared) || d === root || path.dirname(d) === d) break;
  }
  if (lock && declared && lock.manager !== declared.manager)
    return { error: `${lock.file} says ${lock.manager}, but package.json's packageManager says ${declared.manager}, so wat won't pick one.` };
  const found = lock ?? declared;
  if (!found) return { error: `${path.basename(dir)} has no lockfile and no packageManager field, so wat can't tell which package manager it uses.` };
  return { manager: found.manager, from: found.file };
}

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const declares = (pkg: Record<string, unknown> | null, name: string) =>
  !!pkg && DEP_FIELDS.some((f) => { const deps = pkg[f]; return !!deps && typeof deps === "object" && Object.prototype.hasOwnProperty.call(deps, name); });
const declaredRange = (pkg: Record<string, unknown> | null, name: string): string => {
  for (const f of DEP_FIELDS) {
    const v = (pkg?.[f] as Record<string, unknown> | undefined)?.[name];
    if (typeof v === "string") return v;
  }
  return "";
};

/** Where a package manager or node lives when it isn't on this process's PATH (an app started from the Dock has a short one). */
function toolDirs(home: string): string[] {
  const dirs = [
    "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin",
    path.join(home, ".local/share/pnpm"), path.join(home, "Library/pnpm"), path.join(home, ".bun/bin"), path.join(home, ".volta/bin"),
    path.join(home, ".yarn/bin"), path.join(home, ".npm-global/bin"), path.join(home, ".local/bin"),
    path.join(home, ".asdf/shims"), path.join(home, ".local/share/mise/shims"), path.join(home, ".local/share/fnm/aliases/default/bin"),
  ];
  // nvm's newest installed Node
  const nvm = process.env.NVM_DIR || path.join(home, ".nvm");
  try {
    const versions = readdirSync(path.join(nvm, "versions/node")).filter((v) => /^v\d+/.test(v));
    const num = (v: string) => v.slice(1).split(".").map(Number);
    versions.sort((a, b) => { const [x, y] = [num(a), num(b)]; return (y[0]! - x[0]!) || (y[1]! - x[1]!) || (y[2]! - x[2]!); });
    dirs.push(...versions.map((v) => path.join(nvm, "versions/node", v, "bin")));
  } catch { /* no nvm */ }
  return dirs;
}

/** A program on PATH, or in the places version managers and installers put it. */
export function findBinary(name: string, home: string = os.homedir()): string | null {
  const onPath = which(name);
  if (onPath) return onPath;
  for (const d of toolDirs(home)) {
    const p = path.join(d, name);
    try { accessSync(p, constants.X_OK); return p; } catch { /* next */ }
  }
  return null;
}

/** The line of a failed run that says why, without colour codes or secrets. */
function why(r: { stdout: string; stderr: string; timedOut: boolean }, fallback: string): string {
  if (r.timedOut) return "it took too long and was stopped";
  const lines = `${r.stderr}\n${r.stdout}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /ERR|error|not found|404|E[A-Z]{4,}|denied|unable|could not|couldn't|failed/i.test(l)) ?? lines[lines.length - 1] ?? fallback;
  return redact(line.replace(/^(?:npm (?:ERR!|error)|error|ERROR|ERR_PNPM_\w+)\s*:?\s*/i, "").slice(0, 220)).text || fallback;
}

/** The environment a package manager runs in: its own folder and Node's first on PATH, no prompts, no nagging. */
function managerEnv(bin: string, home: string): NodeJS.ProcessEnv {
  const node = findBinary("node", home);
  const PATH = [path.dirname(bin), node ? path.dirname(node) : "", process.env.PATH ?? ""].filter(Boolean).join(path.delimiter);
  return { PATH, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", NO_UPDATE_NOTIFIER: "1", npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false" };
}

const ADD: Record<Manager, string[]> = { npm: ["install"], pnpm: ["add"], yarn: ["add"], bun: ["add"] };
const DEV: Record<Manager, string> = { npm: "--save-dev", pnpm: "-D", yarn: "--dev", bun: "--dev" };
const REMOVE: Record<Manager, string[]> = { npm: ["uninstall"], pnpm: ["remove"], yarn: ["remove"], bun: ["remove"] };

/** The command package_add runs for these names, as the user would type it: `pnpm add dotenv`. */
export const addCommand = (manager: Manager, names: string[], dev?: boolean) => [manager, ...ADD[manager], ...(dev ? [DEV[manager]] : []), ...names].join(" ");

export async function packageAdd(args: { cwd: string; names: string[]; dev?: boolean }, home: string = os.homedir()): Promise<ToolOutput<"package_add">> {
  const names = [...new Set(args.names)];
  const out = { ok: false, manager: "", project: "", added: [] as string[], command: "", message: "" };
  const no = (message: string) => ({ ...out, message });
  if (!names.length) return no("No package was named.");
  for (const n of names) {
    const p = packageSpecProblem(n);
    if (p) return no(`Nothing was added: ${p}.`);
  }
  const project = await findProject(args.cwd, home);
  if ("error" in project) return no(project.error);
  out.project = project.name;
  const pm = await detectManager(project.dir, project.root);
  if ("error" in pm) return no(pm.error);
  out.manager = pm.manager;
  out.command = addCommand(pm.manager, names, args.dev);
  // Already a dependency: it is the install that is missing, and `add` would rewrite the version the project asked for.
  const there = names.filter((n) => declares(project.pkg, packageName(n)));
  if (there.length) return no(`${list(there.map(packageName))} ${there.length === 1 ? "is" : "are"} already in ${project.name}'s package.json, so nothing was added: run ${pm.manager} install to fetch ${there.length === 1 ? "it" : "them"}.`);
  const bin = findBinary(pm.manager, home);
  if (!bin) return no(`${pm.manager} isn't installed where wat can find it. Run ${out.command} in your terminal.`);

  const r = await run(bin, [...ADD[pm.manager], ...(args.dev ? [DEV[pm.manager]] : []), ...names], { cwd: project.dir, timeout: 300_000, env: managerEnv(bin, home) });
  const after = await readPkg(project.dir);
  const landed = names.map(packageName).filter((n) => declares(after, n));
  const inverse = { kind: "package-remove" as const, dir: project.dir, manager: pm.manager, names: landed, dev: args.dev };
  if (!r.ok) {
    const message = end(`${pm.manager} couldn't add ${list(names)}: ${why(r, "it exited with an error")}`);
    // (a manager that wrote package.json before it failed: that much can still be taken back)
    return landed.length ? withInverse({ ...out, added: landed, message }, inverse) : no(message);
  }
  if (!landed.length) return no(`${pm.manager} finished, but ${list(names)} isn't in ${project.name}'s package.json.`);
  const shown = landed.map((n) => { const v = declaredRange(after, n).replace(/^[\^~]/, ""); return /^\d/.test(v) ? `${n} ${v}` : n; });
  return withInverse({ ...out, ok: true, added: landed, message: `Added ${list(shown)} to ${project.name} with ${pm.manager}.` }, inverse);
}

export type PackageBack = { ok: boolean; message: string; names?: string[]; project?: string; manager?: string; command?: string };

/**
 * Undo of package_add: remove exactly those names again, with the same manager, while they are
 * still there. `dry`: only check, and say what it would run.
 */
export async function packageRemove(inv: { dir: string; manager: string; names: string[] }, home: string = os.homedir(), dry = false): Promise<PackageBack> {
  if (!isManager(inv.manager) || !Array.isArray(inv.names) || !inv.names.length || inv.names.some((n) => typeof n !== "string" || packageSpecProblem(n) || packageName(n) !== n))
    return { ok: false, message: "The recorded packages aren't ones wat can remove." };
  const project = await findProject(inv.dir, home);
  if ("error" in project) return { ok: false, message: project.error };
  if (project.dir !== inv.dir) return { ok: false, message: "That project has moved since, so wat left it alone." };
  const pm = await detectManager(project.dir, project.root);
  if ("error" in pm || pm.manager !== inv.manager) return { ok: false, message: `${project.name} no longer uses ${inv.manager}, so wat left it alone.` };
  const names = inv.names.filter((n) => declares(project.pkg, n));
  if (!names.length) return { ok: false, message: `${list(inv.names)} ${inv.names.length === 1 ? "is" : "are"} no longer in ${project.name}'s package.json.` };
  const command = [pm.manager, ...REMOVE[pm.manager], ...names].join(" ");
  const bin = findBinary(pm.manager, home);
  if (!bin) return { ok: false, message: `${pm.manager} isn't installed where wat can find it. Run ${command} in your terminal.` };
  if (dry) return { ok: true, message: "", names, project: project.name, manager: pm.manager, command };
  const r = await run(bin, [...REMOVE[pm.manager], ...names], { cwd: project.dir, timeout: 300_000, env: managerEnv(bin, home) });
  if (!r.ok) return { ok: false, message: end(`${pm.manager} couldn't remove ${list(names)}: ${why(r, "it exited with an error")}`) };
  return { ok: true, message: `Removed ${list(names)} from ${project.name}.`, names, project: project.name, manager: pm.manager, command };
}

// ───────────────────────── chmod_exec ─────────────────────────

/** A regular file of the user's inside a code root, never through a symlink and never in .git: its realpath and mode. */
async function ownFile(p: string, home?: string): Promise<{ real: string; mode: number } | { error: string }> {
  const h = home ?? os.homedir();
  if (typeof p !== "string" || !p || p.includes("\0") || !path.isAbsolute(p)) return { error: "The file must be given as an absolute path." };
  const lexical = path.resolve(p);
  const st = await fs.lstat(lexical).catch(() => null);
  if (!st) return { error: `${tilde(lexical, h)} doesn't exist.` };
  if (st.isSymbolicLink()) return { error: `${tilde(lexical, h)} is a symlink, so wat won't change what it points to.` };
  if (!st.isFile()) return { error: `${tilde(lexical, h)} isn't a regular file.` };
  const parent = await fs.realpath(path.dirname(lexical)).catch(() => "");
  const real = path.join(parent, path.basename(lexical));
  const root = rootOf(real, home);
  if (!root || root === real) return { error: `${tilde(real, h)} is outside your code folders, so wat won't change it.` };
  if (path.relative(root, real).split(path.sep).includes(".git")) return { error: "wat doesn't change files inside .git." };
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) return { error: `${tilde(real, h)} belongs to another user.` };
  return { real, mode: st.mode & 0o7777 };
}

export const octal = (mode: number) => (mode & 0o777).toString(8).padStart(3, "0");

export async function chmodExec(args: { path: string }, home?: string): Promise<ToolOutput<"chmod_exec">> {
  const f = await ownFile(args.path, home);
  if ("error" in f) return { ok: false, path: args.path, mode: "", message: f.error };
  const name = tilde(f.real, home ?? os.homedir());
  if (f.mode & 0o100) return { ok: true, path: f.real, mode: octal(f.mode), message: `${name} could already run (mode ${octal(f.mode)}).` };
  const to = f.mode | 0o100;
  try {
    await fs.chmod(f.real, to);
  } catch (e) {
    return { ok: false, path: f.real, mode: octal(f.mode), message: `Couldn't change ${name}: ${(e as Error).message}` };
  }
  return withInverse(
    { ok: true, path: f.real, mode: octal(to), message: `${name} can run now (mode ${octal(f.mode)} → ${octal(to)}).` },
    { kind: "file-mode", path: f.real, from: f.mode, to },
  );
}

/** Undo of chmod_exec: the old mode back, only while the file still has the mode wat gave it. `dry`: check only. */
export async function restoreMode(inv: { path: string; from: number; to: number }, home?: string, dry = false): Promise<{ ok: boolean; message: string }> {
  if (!Number.isInteger(inv.from) || !Number.isInteger(inv.to) || (inv.from | 0o100) !== inv.to) return { ok: false, message: "The recorded mode isn't one wat set." };
  const f = await ownFile(inv.path, home);
  if ("error" in f) return { ok: false, message: f.error };
  const name = tilde(f.real, home ?? os.homedir());
  if (f.real !== inv.path) return { ok: false, message: `${name} has moved since, so wat left it alone.` };
  if (f.mode !== inv.to) return { ok: false, message: `${name}'s mode changed since (now ${octal(f.mode)}), so wat left it alone.` };
  if (dry) return { ok: true, message: "" };
  await fs.chmod(f.real, inv.from);
  return { ok: true, message: `${name} is back to mode ${octal(inv.from)}.` };
}

// ───────────────────────── docker_start ─────────────────────────

export type DockerStartOptions = { platform?: NodeJS.Platform; waitMs?: number; pollMs?: number; home?: string };

function dockerBin(): string | null {
  return which("docker") ?? ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"].find((p) => {
    try { accessSync(p, constants.X_OK); return true; } catch { return false; }
  }) ?? null;
}

/** Whether the daemon answers, and if not, what the docker CLI says. */
async function daemon(bin: string): Promise<{ up: boolean; said: string }> {
  const r = await run(bin, ["info", "--format", "{{.ServerVersion}}"], { timeout: 8_000 });
  if (r.ok && r.stdout.trim()) return { up: true, said: "" };
  return { up: false, said: why(r, "the daemon didn't answer") };
}

export async function dockerStart(opts: DockerStartOptions = {}): Promise<ToolOutput<"docker_start">> {
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? os.homedir();
  const waitMs = opts.waitMs ?? 60_000;
  const pollMs = opts.pollMs ?? 1_000;
  const no = (message: string) => ({ ok: false, running: false, message });
  const bin = dockerBin();
  if (bin && (await daemon(bin)).up) return { ok: true, running: true, message: "Docker was already running." };

  let how: string;
  if (platform === "darwin") {
    const app = ["/Applications/Docker.app", path.join(home, "Applications/Docker.app")].find((p) => existsSync(p));
    if (!app) return no(which("colima") ? "Docker Desktop isn't installed here. If you use Colima, run: colima start" : "Docker Desktop isn't installed here (no Docker.app in Applications).");
    const r = await run("open", ["-a", app], { timeout: 15_000 });
    if (!r.ok) return no(end(`Docker Desktop didn't open: ${why(r, "open failed")}`));
    how = "Docker Desktop";
  } else if (platform === "linux") {
    if (!which("systemctl")) return no("wat can't start Docker on this machine (there is no systemctl). Start it the way you usually do, e.g.: sudo service docker start");
    // A unit of the user's own starts without a password: Docker Desktop's, or rootless Docker's.
    const user = async (unit: string) => (await run("systemctl", ["--user", "cat", unit], { timeout: 5_000 })).ok;
    if (await user("docker-desktop.service")) {
      const r = await run("systemctl", ["--user", "start", "docker-desktop.service"], { timeout: 30_000 });
      if (!r.ok) return no(end(`Docker Desktop didn't start: ${why(r, "systemctl failed")}`));
      how = "Docker Desktop";
    } else if (await user("docker.service")) {
      const r = await run("systemctl", ["--user", "start", "docker.service"], { timeout: 30_000 });
      if (!r.ok) return no(end(`Docker didn't start: ${why(r, "systemctl failed")}`));
      how = "Docker";
    } else {
      // The system service: never sudo. --no-ask-password fails at once where a password would be needed.
      const r = await run("systemctl", ["--no-ask-password", "start", "docker.service"], { timeout: 30_000 });
      if (!r.ok) {
        const text = `${r.stderr}\n${r.stdout}`;
        if (/authenticat|access denied|permission|not permitted|polkit|interactive/i.test(text)) return no("Starting Docker needs your password, and wat never asks for it. Run: sudo systemctl start docker");
        if (/not (?:be )?found|no such|does not exist|not loaded/i.test(text)) return no(bin ? "There is no docker service to start here. Start Docker the way you usually do." : "Docker isn't installed here.");
        return no(end(`Docker didn't start: ${why(r, "systemctl failed")}`));
      }
      how = "Docker";
    }
  } else {
    return no("wat can start Docker on macOS and Linux only. Start Docker Desktop yourself.");
  }

  // Started: wait for the daemon to answer, and say exactly how that went.
  const started = Date.now();
  let said = bin ? "" : "the docker command isn't installed";
  while (Date.now() - started < waitMs) {
    await sleep(pollMs);
    const b = bin ?? dockerBin();
    if (!b) continue;
    const d = await daemon(b);
    if (d.up) {
      const s = Math.max(1, Math.round((Date.now() - started) / 1000));
      return withInverse({ ok: true, running: true, message: `Docker is running. ${how} took ${s} s to start.` }, { kind: "guidance", message: `Starting ${how} changed nothing on disk. Quit it to stop it.`, skip: true });
    }
    said = d.said;
  }
  return no(end(`Docker didn't start in ${Math.max(1, Math.round(waitMs / 1000))} s: ${said || "the daemon never answered"}`));
}
