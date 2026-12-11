/** Read-only file/folder scope: names, sizes and dates inside home, with secret locations denied. */
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { looksSecretFile } from "../redact.ts";
import { getRoots, homeDir, isInside } from "./allowlist.ts";

/** Home-relative places wat never reads, exactly as path segments below the real home. */
const DENIED = [
  ".ssh", ".gnupg", ".aws", ".config/gcloud", ".kube", ".docker/config.json",
  "Library/Keychains", "Library/Mail", "Library/Messages",
  "Library/Application Support/Google/Chrome", "Library/Application Support/Chromium",
  "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Firefox", "Library/Application Support/Arc", "Library/Application Support/Vivaldi",
  "Library/Application Support/Opera", "Library/Application Support/Orion", "Library/Application Support/Mozilla",
  "Library/Application Support/TorBrowser-Data", "Library/Application Support/zen", "Library/Application Support/LibreWolf",
  "Library/Safari", "Library/Cookies",
  ".mozilla", ".librewolf", ".waterfox", ".floorp",
  ".config/google-chrome", ".config/google-chrome-beta", ".config/google-chrome-unstable", ".config/chromium",
  ".config/BraveSoftware", ".config/microsoft-edge", ".config/microsoft-edge-dev", ".config/vivaldi", ".config/opera",
  ".config/zen", ".config/librewolf", ".tor browser",
  ".var/app/org.mozilla.firefox/.mozilla", ".var/app/org.chromium.Chromium/config/chromium", ".var/app/com.brave.Browser/config/BraveSoftware",
  "snap/chromium/common/chromium", "snap/firefox/common/.mozilla",
];

const clean = (p: string) => path.normalize(p);

const realHomeCache = new Map<string, string>();
export function homeReal(home?: string): string {
  const raw = homeDir(home);
  const cached = realHomeCache.get(raw);
  if (cached) return cached;
  let real = raw;
  try { real = realpathSync(raw); } catch { /* the home folder may not exist in a test yet */ }
  realHomeCache.set(raw, real);
  return real;
}

/** True when `p` (already normalized) is one denied place or below one. */
export function readDenied(p: string, home?: string): boolean {
  const h = clean(homeReal(home));
  if (p !== h && !p.startsWith(h + path.sep)) return false;
  const rel = p === h ? "" : p.slice(h.length + 1);
  const fold = process.platform === "darwin" ? (x: string) => x.toLowerCase() : (x: string) => x;
  const cmp = fold(rel);
  return DENIED.some((d) => cmp === fold(d) || cmp.startsWith(fold(d) + path.sep));
}

/** True when a scoped folder has one of the fixed denied locations somewhere below it. */
export function containsDeniedDescendant(p: string, home?: string): boolean {
  const h = clean(homeReal(home));
  const fold = process.platform === "darwin" ? (x: string) => x.toLowerCase() : (x: string) => x;
  const root = fold(clean(p));
  return DENIED.some((d) => {
    const denied = fold(path.join(h, d));
    return root === denied || isInside(denied, root);
  });
}

/** True when a file or folder name itself looks secret (.env, keys, credentials). */
export function secretName(name: string): boolean {
  return looksSecretFile(name);
}

/**
 * Resolve an absolute path for a read-only tool. The target must be the home folder or below it,
 * after symlinks resolve, and outside the denylist. The home folder itself is allowed.
 */
export async function assertReadPath(p: string, home?: string): Promise<string> {
  if (typeof p !== "string" || !p || p.includes("\0")) throw new Error("not a path");
  if (!path.isAbsolute(p)) throw new Error("path must be absolute");
  if (p.split(path.sep).includes("..")) throw new Error("path must not contain ..");
  const lexical = clean(p);
  const h = clean(await fs.realpath(homeReal(home)).catch(() => homeReal(home)));
  const rp = await fs.realpath(lexical).catch(() => lexical);
  if (rp !== h && !isInside(rp, h)) throw new Error("outside your home folder");
  if (readDenied(rp, h)) throw new Error("inside a private folder wat never reads");
  return rp;
}

/** Whether a real path is in a configured code root (for a folder_find badge). */
export function inCodeRoot(p: string, home?: string): boolean {
  return getRoots(home).some((r) => p === r || isInside(p, r));
}

/** Should this directory entry be skipped during a scoped read? */
export function skipReadEntry(name: string): boolean {
  const base = process.platform === "darwin" ? name.toLowerCase() : name;
  return base === ".git" || base === "node_modules" || secretName(name);
}

export { isInside };
