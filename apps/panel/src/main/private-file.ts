/**
 * Files in ~/.wat that only this user may read (the bridge token, keys, config): written to a
 * fresh temp file that this call creates (mode 0600, O_EXCL, so never a file or symlink someone
 * put there first), then renamed over the name. rename replaces a symlink at the name rather than
 * writing through it, and nothing here ever chmods a path, which would follow one.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function writePrivate(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}
