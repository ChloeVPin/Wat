// A picture pasted into wat's terminal when the clipboard holds no text is saved as a PNG under
// ~/.wat/pastes/ (mode 600) and its path typed at the cursor (drop.ts), so an agent that reads image
// paths can see it. Pictures over a week old are deleted the next time one is saved. wat writes
// nothing else there and deletes only its own picture files.
import fs from "node:fs";
import path from "node:path";

export const KEEP_MS = 7 * 24 * 3600_000;
const OURS = /^paste-\d{8}-\d{6}(-\d+)?\.png$/;
const MAX_BYTES = 50 * 1024 * 1024;
const pad = (n: number) => String(n).padStart(2, "0");

/** paste-20261218-093015.png, and -1, -2, … when that second already has one. */
export function pasteName(d: Date, n = 0): string {
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `paste-${stamp}${n ? `-${n}` : ""}.png`;
}

/** Deletes wat's own pasted pictures older than `keep`; any other file in the folder stays. How many went. */
export function prunePastes(dir: string, now = Date.now(), keep = KEEP_MS): number {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let gone = 0;
  for (const name of names) {
    if (!OURS.test(name)) continue;
    const p = path.join(dir, name);
    try {
      const st = fs.lstatSync(p);
      if (st.isFile() && now - st.mtimeMs > keep) fs.unlinkSync(p), gone++;
    } catch {
      /* gone already */
    }
  }
  return gone;
}

type Item = { types: string[]; getType(type: string): Promise<unknown> };

/** The bytes of the clipboard's picture, as a PNG when it has one; none when it holds no picture. */
export async function pictureBytes(items: Item[]): Promise<Buffer> {
  for (const item of items) {
    const type = item.types.find((t) => t === "image/png") ?? item.types.find((t) => t.startsWith("image/"));
    if (type) return Buffer.from(await ((await item.getType(type)) as Blob).arrayBuffer());
  }
  return Buffer.alloc(0);
}

type Picture = { isEmpty(): boolean; toPNG(): Buffer };

/** Saves a picture from the clipboard in `dir` as a new file (an existing one is never written over). Its path, or null when there is no picture. */
export function savePaste(dir: string, picture: Picture, now = new Date()): string | null {
  if (picture.isEmpty()) return null;
  const png = picture.toPNG();
  if (!png.length || png.length > MAX_BYTES) return null;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  prunePastes(dir, now.getTime());
  for (let n = 0; n < 100; n++) {
    const p = path.join(dir, pasteName(now, n));
    try {
      fs.writeFileSync(p, png, { mode: 0o600, flag: "wx" });
      return p;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  return null;
}
