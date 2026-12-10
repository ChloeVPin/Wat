/**
 * API keys at rest: ~/.wat/secrets.json, mode 0600, each value encrypted with Electron's
 * safeStorage (the macOS Keychain, Windows DPAPI, or the Linux secret service). Keys go in and
 * are used here in the main process; nothing here hands one back across IPC.
 *
 * On Linux without a keyring, safeStorage can only obfuscate (Chromium's fixed key), so the file
 * permission is the real protection there; `storage` reports "file" so the UI can say so.
 */
import fs from "node:fs";
import path from "node:path";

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
    try {
      const st = fs.statSync(this.file);
      // Someone loosened it: put it back before reading.
      if (process.platform !== "win32" && (st.mode & 0o077) !== 0) fs.chmodSync(this.file, 0o600);
      const j = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (j && j.v === 1 && j.keys && typeof j.keys === "object") {
        const keys: Record<string, string> = {};
        for (const [k, v] of Object.entries(j.keys)) if (typeof v === "string") keys[k] = v;
        return { v: 1, keys };
      }
    } catch {
      /* missing or unreadable: no keys */
    }
    return { v: 1, keys: {} };
  }

  private write(f: File) {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.file);
  }

  has(ref: string): boolean {
    return ref in this.read().keys;
  }

  /** The key, decrypted, for use in this process only. */
  get(ref: string): string | null {
    const enc = this.read().keys[ref];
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
      if (!(ref in f.keys)) return;
      delete f.keys[ref];
      return this.write(f);
    }
    const bad = checkKey(value);
    if (bad) throw new Error(bad);
    if (!this.cipher) throw new Error("This system can't store a key safely. Set it as an environment variable instead.");
    f.keys[ref] = this.cipher.encrypt(value.trim()).toString("base64");
    this.write(f);
  }

  refs(): string[] {
    return Object.keys(this.read().keys);
  }
}
