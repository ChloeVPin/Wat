/**
 * API keys at rest: ~/.wat/secrets.json, mode 0600, each value encrypted with Electron's
 * safeStorage (the macOS Keychain, Windows DPAPI, or the Linux secret service). Keys go in and
 * are used here in the main process; nothing here hands one back across IPC.
 *
 * On Linux without a keyring, safeStorage can only obfuscate (Chromium's fixed key), so the file
 * permission is the real protection there; `storage` reports "file" so the UI can say so.
 */
import fs from "node:fs";
import { writePrivate } from "../private-file";

export type Storage = "keychain" | "file";

export type Cipher = { encrypt(plain: string): Buffer; decrypt(data: Buffer): string; storage: Storage };

type SafeStorage = {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
  getSelectedStorageBackend?: () => string;
  setUsePlainTextEncryption?: (v: boolean) => void;
};

/** Electron's safeStorage, after app ready. */
export function electronCipher(safe: SafeStorage): Cipher {
  let storage: Storage = "keychain";
  const linuxBackend = process.platform === "linux" ? safe.getSelectedStorageBackend?.() : undefined;
  if (!safe.isEncryptionAvailable() || linuxBackend === "basic_text") {
    // No OS secret store (a bare Linux desktop or a headless box): obfuscate, rely on 0600.
    safe.setUsePlainTextEncryption?.(true);
    storage = "file";
  }
  return { encrypt: (s) => safe.encryptString(s), decrypt: (b) => safe.decryptString(b), storage };
}

type File = { v: 1; keys: Record<string, string> };

/** A key is one line of printable text; anything else is a paste accident. */
export function checkKey(value: unknown): string | null {
  if (typeof value !== "string") return "A key is text.";
  const v = value.trim();
  if (!v) return "The key is empty.";
  if (v.length > 4096) return "That is too long to be a key.";
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return "A key has no spaces or line breaks.";
  return null;
}

export class Secrets {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher | null,
  ) {}

  get storage(): Storage | "unavailable" {
    return this.cipher?.storage ?? "unavailable";
  }

  private read(): File {
    const keys: Record<string, string> = Object.create(null);
    try {
      // Only the file itself: a symlink in its place is not followed, read or chmodded (it could
      // point anywhere, and tightening its target would change a file that isn't ours).
      const st = fs.lstatSync(this.file);
      if (!st.isFile()) return { v: 1, keys };
      const fd = fs.openSync(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        // Someone loosened it: put it back before reading (on the open file, never a path).
        if (process.platform !== "win32" && (fs.fstatSync(fd).mode & 0o077) !== 0) fs.fchmodSync(fd, 0o600);
        const j = JSON.parse(fs.readFileSync(fd, "utf8"));
        if (j && j.v === 1 && j.keys && typeof j.keys === "object") {
          for (const [k, v] of Object.entries(j.keys)) if (typeof v === "string") keys[k] = v;
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      /* missing or unreadable: no keys */
    }
    return { v: 1, keys };
  }

  private write(f: File) {
    // a fresh 0600 file renamed into place: never written through a symlink (private-file.ts)
    writePrivate(this.file, JSON.stringify(f, null, 2) + "\n");
  }

  has(ref: string): boolean {
    return Object.hasOwn(this.read().keys, ref);
  }

  /** The key, decrypted, for use in this process only. */
  get(ref: string): string | null {
    const keys = this.read().keys;
    const enc = Object.hasOwn(keys, ref) ? keys[ref] : undefined;
    if (!enc || !this.cipher) return null;
    try {
      return this.cipher.decrypt(Buffer.from(enc, "base64"));
    } catch {
      return null; // encrypted by another user or machine
    }
  }

  /** Store a key (or remove it with null). Throws with a message a person can act on. */
  set(ref: string, value: string | null) {
    const f = this.read();
    if (value === null) {
      if (!Object.hasOwn(f.keys, ref)) return;
      delete f.keys[ref];
      return this.write(f);
    }
    const bad = checkKey(value);
    if (bad) throw new Error(bad);
    if (!this.cipher) throw new Error("This system can't encrypt a key to store it. Set it as an environment variable instead.");
    f.keys[ref] = this.cipher.encrypt(value.trim()).toString("base64");
    this.write(f);
  }

  refs(): string[] {
    return Object.keys(this.read().keys);
  }
}
