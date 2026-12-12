/**
 * `wat trash -- <paths…>`: move files and folders to the Trash instead of deleting them. It is what
 * the agent guard offers in place of `rm -rf`: the same paths, but they can be put back.
 *
 * macOS: Finder moves them (so "Put Back" works). Linux: the freedesktop Trash, through `gio trash`
 * where there is one, else by the same rules by hand (files/ + info/<name>.trashinfo).
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

type Env = Record<string, string | undefined>;

/** Why a path is never trashed, or null. */
export function refusal(abs: string, home: string): string | null {
  const p = abs.replace(/\/+$/, "") || "/";
  if (p === "/") return "that is the whole disk";
  if (p === home) return "that is your home folder";
  if (home.startsWith(p + "/")) return "your home folder is inside it";
  if (p.split("/").filter(Boolean).length < 2) return "that is a top-level system folder";
  return null;
}

/** A name in the Trash that isn't taken: `dist`, `dist.2`, `dist.3`… */
export function freeName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  for (let i = 2; ; i++) if (!taken(`${name}.${i}`)) return `${name}.${i}`;
}

export function trashInfo(abs: string, when: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`;
  return `[Trash Info]\nPath=${abs.split("/").map(encodeURIComponent).join("/")}\nDeletionDate=${date}\n`;
}

function byHand(abs: string, home: string, env: Env): void {
  const data = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(home, ".local", "share");
  const files = join(data, "Trash", "files");
  const info = join(data, "Trash", "info");
  mkdirSync(files, { recursive: true, mode: 0o700 });
  mkdirSync(info, { recursive: true, mode: 0o700 });
  const name = freeName(basename(abs), (n) => existsSync(join(files, n)) || existsSync(join(info, `${n}.trashinfo`)));
  const note = join(info, `${name}.trashinfo`);
  writeFileSync(note, trashInfo(abs, new Date()), { flag: "wx" });
  try {
    renameSync(abs, join(files, name));
  } catch (e) {
    unlinkSync(note);
    throw (e as NodeJS.ErrnoException).code === "EXDEV" ? new Error("it is on another disk than your Trash") : e;
  }
}

export function trashOne(abs: string, env: Env, platform: NodeJS.Platform = process.platform): void {
  const home = env.HOME || homedir();
  if (platform === "darwin") {
    const r = spawnSync("osascript", ["-e", "on run argv", "-e", 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', "-e", "end run", abs], { stdio: ["ignore", "ignore", "pipe"], timeout: 20_000, encoding: "utf8" });
    if (r.status !== 0) throw new Error((r.stderr || "Finder didn't move it").trim().split("\n").pop()!);
    return;
  }
  if (platform === "win32") throw new Error("the Trash isn't supported on Windows yet");
  if (env.WAT_TRASH_BY_HAND !== "1") {
    const r = spawnSync("gio", ["trash", "--", abs], { stdio: ["ignore", "ignore", "pipe"], timeout: 20_000, encoding: "utf8", env: env as NodeJS.ProcessEnv });
    if (r.status === 0) return;
    if (!r.error && existsSync(abs) === false) return;
  }
  byHand(abs, home, env);
}

export function runTrash(paths: string[], env: Env = process.env): number {
  if (!paths.length) {
    process.stderr.write("usage: wat trash -- <path…>\n");
    return 1;
  }
  const home = env.HOME || homedir();
  let failed = 0;
  let moved = 0;
  for (const p of paths) {
    const abs = resolve(p === "~" ? home : p.startsWith("~/") ? join(home, p.slice(2)) : p);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      // (like rm -f: what isn't there is already gone)
      process.stderr.write(`wat: ${p}: not there, nothing to move\n`);
      continue;
    }
    void st;
    const no = refusal(abs, home);
    if (no) {
      process.stderr.write(`wat: ${p}: ${no}; wat won't move it to the Trash\n`);
      failed++;
      continue;
    }
    try {
      trashOne(abs, env);
      moved++;
    } catch (e) {
      process.stderr.write(`wat: ${p}: couldn't move it to the Trash (${(e as Error).message})\n`);
      failed++;
    }
  }
  if (moved) process.stdout.write(`Moved ${moved} ${moved === 1 ? "item" : "items"} to the Trash. Put ${moved === 1 ? "it" : "them"} back from there if you need ${moved === 1 ? "it" : "them"}.\n`);
  void dirname;
  return failed ? 1 : 0;
}
