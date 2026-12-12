/**
 * The field guide on disk: `$WAT_HOME/field-guide.json` (default ~/.wat). Read by the field_guide
 * tool; written only by the host after a change worked (recordToolRun), never by a screen.
 *
 * Written atomically: a fresh temp file (0600, O_EXCL) renamed over the name, so a reader never sees
 * half a file. Writes in this process go one at a time, so two fixes finishing together both count.
 * A file that isn't a field guide is renamed aside (field-guide.bad-<time>.json), never deleted.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { emptyGuide, GuideError, metBy, parseGuide, recordMet, type Guide, type Met, type Platform } from "../guide.ts";
import { passOffer, practicable, recordTyped, setPledge, typedIn } from "../practice.ts";
import { watHome } from "./allowlist.ts";

export const guideFile = (home?: string) => path.join(watHome(home), "field-guide.json");
export const platformNow = (): Platform => (process.platform === "darwin" ? "mac" : process.platform === "linux" ? "linux" : "other");

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/** Set a file that isn't a field guide aside, beside it. The new name, or "" when it couldn't be moved. */
async function setAside(file: string): Promise<string> {
  const aside = path.join(path.dirname(file), `field-guide.bad-${stamp()}-${randomBytes(2).toString("hex")}.json`);
  try {
    await fs.rename(file, aside);
    return path.basename(aside);
  } catch {
    return "";
  }
}

/** The guide as stored. No file yet: an empty one. Throws, saying what happened, when it can't be read. */
export async function readGuide(home?: string): Promise<Guide> {
  const file = guideFile(home);
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return emptyGuide();
    throw new Error(`can't read ${shown(file, home)}: ${code === "EACCES" || code === "EPERM" ? "permission denied" : code === "EISDIR" ? "it is a folder" : (e as Error).message}`);
  }
  try {
    return parseGuide(text);
  } catch (e) {
    if (!(e instanceof GuideError)) throw e;
    if (e.kind === "newer") throw new Error(`${shown(file, home)}: ${e.message}. This wat leaves it as it is.`);
    const aside = await setAside(file);
    if (!aside) throw new Error(`${shown(file, home)} couldn't be read: ${e.message}`);
    throw Object.assign(new Error(`${shown(file, home)}: ${e.message}. Set aside as ${aside}; the next fix starts a new one.`), { aside });
  }
}

const shown = (file: string, home?: string) => {
  const h = home ?? os.homedir();
  return file.startsWith(h + path.sep) ? "~" + file.slice(h.length) : file;
};

async function writeGuide(g: Guide, home?: string): Promise<void> {
  const file = guideFile(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(g, null, 1) + "\n", { mode: 0o600, flag: "wx" });
  try {
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

/** One write at a time in this process: read, change, write, then the next. */
let queue: Promise<unknown> = Promise.resolve();
export function updateGuide(change: (g: Guide) => Guide, home?: string): Promise<Guide> {
  const run = queue.then(async () => {
    let g: Guide;
    try {
      g = await readGuide(home);
    } catch (e) {
      // A newer wat's file, or one that can't be read at all: leave it be, record nothing.
      if (!(e as { aside?: string }).aside) throw e;
      g = emptyGuide();
    }
    const next = change(g);
    await writeGuide(next, home);
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

/** Add a successful run of a write tool to the guide; null when it met no note. Never throws: a guide that can't be written must not fail the fix. */
export async function recordToolRun(tool: string, args: unknown, out: unknown, where: { cwd?: string; home?: string; platform?: Platform } = {}): Promise<Met | null> {
  const met = metBy(tool, args, out, { platform: where.platform ?? platformNow(), home: where.home ?? os.homedir(), cwd: where.cwd });
  if (!met) return null;
  try {
    await updateGuide((g) => recordMet(g, met), where.home);
    return met;
  } catch {
    return null;
  }
}

/**
 * Your turn's writes, each one read-change-write like a fix's (and never by a screen's program):
 * the pledge made or taken back, an offer passed over, a command the shell hook saw typed and end
 * with exit 0. Each returns the guide as now stored. A note that isn't practised changes nothing.
 */
export async function pledgeInGuide(id: string, on: boolean, home?: string): Promise<Guide> {
  if (!practicable(id)) throw new Error("wat doesn't ask you to type that one");
  return updateGuide((g) => setPledge(g, id, on), home);
}
export async function passInGuide(id: string, home?: string): Promise<Guide> {
  if (!practicable(id)) throw new Error("wat doesn't ask you to type that one");
  return updateGuide((g) => passOffer(g, id), home);
}
export async function typedInGuide(id: string, cwd: string, home?: string, at = new Date().toISOString()): Promise<Guide> {
  if (!practicable(id)) throw new Error("wat doesn't ask you to type that one");
  return updateGuide((g) => recordTyped(g, { id, at, in: typedIn(cwd, home ?? os.homedir()) }), home);
}

/** `wat forget`: the guide is gone; the next fix starts a new one. */
export async function forgetGuide(home?: string): Promise<boolean> {
  try {
    await fs.rm(guideFile(home));
    return true;
  } catch {
    return false;
  }
}
