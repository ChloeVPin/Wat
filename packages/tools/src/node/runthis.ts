/**
 * The loader for `wat run this`: reads a folder's manifest files (the list in ../runthis.ts and no
 * others), asks which programs are installed, and hands both to the pure planner. Env files are
 * cut down to their names before anything else sees them; nothing read here leaves the machine.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENV_FILES, MANIFESTS, namesOnly, planRun, PRESENCE, type RunPlan } from "../runthis.ts";
import { run, which } from "./exec.ts";

const MAX_BYTES = 256 * 1024;
const PROGRAMS = ["fnm", "mise", "asdf", "pnpm", "yarn", "bun", "corepack", "docker", "uv", "poetry", "pipenv", "make", "just"];

/** The manifest files of `dir`: text for the ones that are read, names only for env files, and which of the rest are there. */
export async function readManifests(dir: string): Promise<{ files: Record<string, string>; present: string[] }> {
  const files: Record<string, string> = {};
  let names: Set<string>;
  try {
    names = new Set(await fs.readdir(dir));
  } catch {
    return { files, present: [] };
  }
  const text = async (name: string): Promise<string | null> => {
    try {
      const st = await fs.stat(path.join(dir, name));
      if (!st.isFile() || st.size > MAX_BYTES) return null;
      return await fs.readFile(path.join(dir, name), "utf8");
    } catch {
      return null;
    }
  };
  for (const name of MANIFESTS) {
    if (!names.has(name)) continue;
    const t = await text(name);
    if (t !== null) files[name] = t;
  }
  for (const name of ENV_FILES) {
    if (!names.has(name)) continue;
    const t = await text(name);
    // the values stop here
    if (t !== null) files[name] = namesOnly(t);
  }
  return { files, present: PRESENCE.filter((p) => names.has(p)) };
}

/** Which of the programs a plan might use are installed. nvm is a shell function: its script in the home folder says it is there. */
export async function installedPrograms(home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const out = PROGRAMS.filter((p) => which(p) !== null);
  const nvmDir = env.NVM_DIR || path.join(home, ".nvm");
  if (await fs.stat(path.join(nvmDir, "nvm.sh")).then((s) => s.isFile(), () => false)) out.push("nvm");
  return out;
}

/** The plan for `dir`. `node`: the Node the asking shell runs, when the caller knows better than `node --version` from here. */
export async function runThisPlan(dir: string, opts: { home?: string; node?: string | null; programs?: string[] } = {}): Promise<RunPlan> {
  const [{ files, present }, programs, node] = await Promise.all([
    readManifests(dir),
    opts.programs ? Promise.resolve(opts.programs) : installedPrograms(opts.home),
    opts.node !== undefined ? Promise.resolve(opts.node) : run("node", ["--version"], { cwd: dir, timeout: 3_000 }).then((r) => (r.ok && /^v\d+\.\d+\.\d+/.test(r.stdout.trim()) ? r.stdout.trim().slice(1) : null), () => null),
  ]);
  return planRun(files, { dir, node, programs, present });
}
