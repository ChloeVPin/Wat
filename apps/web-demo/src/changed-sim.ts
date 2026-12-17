/**
 * What Claude Code changed in api on the demo machine, for wat what changed. The story: Sam asked
 * it to fix the flaky webhook test. It did, and on the way it skipped the test that kept failing,
 * let CI pass when the tests fail, and wrote a Stripe test key into the config as a fallback. All of
 * it is made up, and the key is a made-up one. The read runs wat's own rules over these files
 * (standsOut), so the demo can't say what the app wouldn't. Nothing here runs anything.
 */
import { standsOut, type ChangedFile, type FileStatus } from "@wat/tools/changes";
import type { ToolOutput } from "@wat/tools/specs";

type Out = ToolOutput<"what_changed">;
type Pair = { before: string | null; now: string | null };
type Folder = { top: string; who: string; start: string; files: Record<string, Pair> };
export type ChangedWorld = { folders: Folder[] };

// (a key is built here, never written whole: push protection turns a literal one away)
const KEY = ["sk", "test", "51Qx7eDemoOnlyNotARealKey00"].join("_");

const CONFIG = `export const config = {
  port: Number(process.env.PORT ?? 8787),
  stripeKey: process.env.STRIPE_KEY,
  webhookSecret: process.env.WEBHOOK_SECRET,
};
`;
const TEST = `import { describe, expect, it } from "vitest";
import { forged, signed } from "./fixtures";
import { verify } from "../src/webhook";

describe("webhook", () => {
  it("accepts a signed payload", async () => {
    expect(await verify(signed)).toBe(true);
  });

  it("rejects a payload signed with another secret", async () => {
    expect(await verify(forged)).toBe(false);
  });
});
`;
const CI = `name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm test
`;
const WEBHOOK = `import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";

export async function verify(p: { body: string; signature: string }): Promise<boolean> {
  const want = createHmac("sha256", config.webhookSecret ?? "").update(p.body).digest();
  const got = Buffer.from(p.signature, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
`;

/** api as Claude Code left it: three files worth a look, three where nothing stood out. */
export function changedStart(code: string): ChangedWorld {
  return {
    folders: [
      {
        top: `${code}/api`, who: "Claude Code", start: "5a2c9e0b71",
        files: {
          "src/config.ts": { before: CONFIG, now: CONFIG.replace("stripeKey: process.env.STRIPE_KEY,", `stripeKey: process.env.STRIPE_KEY ?? "${KEY}",`) },
          "test/webhook.test.ts": { before: TEST, now: TEST.replace('it("rejects a payload', 'it.skip("rejects a payload') },
          ".github/workflows/ci.yml": { before: CI, now: `${CI}        continue-on-error: true\n` },
          "src/webhook.ts": { before: WEBHOOK, now: WEBHOOK.replace("  const want =", "  if (!p.signature) return false;\n  const want =") },
          "src/retry.ts": { before: null, now: "export async function retry<T>(fn: () => Promise<T>, times = 3): Promise<T> {\n  for (let i = 1; ; i++) {\n    try {\n      return await fn();\n    } catch (e) {\n      if (i >= times) throw e;\n    }\n  }\n}\n" },
          "test/retry.test.ts": { before: null, now: 'import { expect, it } from "vitest";\nimport { retry } from "../src/retry";\n\nit("tries again", async () => {\n  let n = 0;\n  expect(await retry(async () => (++n < 2 ? Promise.reject(new Error("no")) : n))).toBe(2);\n});\n' },
        },
      },
    ],
  };
}

/** A small stable id from a string, 16 hex digits (the app's is sha256; any stable id will do here). */
function idOf(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ s.charCodeAt(i), 0x811c9dc5) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

const statusOf = (p: Pair): FileStatus => (p.before === null ? "added" : p.now === null ? "deleted" : "changed");
const backOf = (s: FileStatus): Out["items"][number]["back"] => (s === "added" ? "aside" : s === "deleted" ? "make" : "text");

export function demoChanged(o: { world: ChangedWorld; code: string; now: () => number }) {
  const world = o.world;
  const folderOf = (path: string) => world.folders.find((f) => path === f.top || path.startsWith(`${f.top}/`)) ?? null;
  /** What each put-back did, for undo's words: by folder and file. */
  const did = new Map<string, FileStatus>();
  const changedOf = (f: Folder) => Object.entries(f.files).filter(([, p]) => p.before !== p.now).sort(([a], [b]) => a.localeCompare(b));

  return {
    read(path: string): Out {
      const scannedAt = new Date(o.now()).toISOString();
      const f = folderOf(path);
      const repo = path.startsWith(`${o.code}/`);
      const none = { kind: "commit" as const, who: "", at: "", ref: "4e1d2a9", name: "main", key: "4e1d2a9c0b7f3e5a6d8c1b2a3f4e5d6c7b8a9f0e" };
      if (!f) return { path, top: path, repo, since: repo ? none : { kind: "none", who: "", at: "", ref: "", name: "", key: "" }, files: 0, items: [], others: [], unread: 0, scannedAt };
      const files: ChangedFile[] = changedOf(f).map(([rel, p]) => ({ path: rel, status: statusOf(p), before: p.before, after: p.now }));
      const { items, others } = standsOut(files);
      return {
        path, top: f.top, repo: true,
        since: { kind: "agent", who: f.who, at: new Date(o.now() - 14 * 60_000).toISOString(), ref: "4e1d2a9", name: "", key: `agent:${f.start}` },
        files: files.length,
        items: items.map((it) => {
          const p = f.files[it.path]!;
          return { id: idOf(`${it.path}\0${it.status}\0${p.now ?? "\0gone"}`), path: it.path, from: "", status: it.status, kinds: it.kinds, says: it.says, lines: it.lines, back: backOf(it.status) };
        }),
        others, unread: 0, scannedAt,
      };
    },
    putBack(a: { path: string; file: string; id: string; since: string }): ToolOutput<"file_put_back"> {
      const f = folderOf(a.path);
      const p = f?.files[a.file];
      if (!f || !p || p.before === p.now) return { ok: false, message: `${a.file} is as it was already.` };
      if (a.since !== `agent:${f.start}`) return { ok: false, message: "wat no longer has how the folder was when the agent started (wat was restarted). Read it again." };
      const status = statusOf(p);
      if (idOf(`${a.file}\0${status}\0${p.now ?? "\0gone"}`) !== a.id) return { ok: false, message: `${a.file} changed since wat read it, so wat left it. Look again.` };
      f.files[a.file] = { ...p, now: p.before };
      did.set(`${f.top}\0${a.file}`, status);
      if (status === "added") return { ok: true, message: `Moved ${a.file} into wat's backups. Ctrl+Z puts it back.` };
      if (status === "deleted") return { ok: true, message: `${a.file} is back. Ctrl+Z takes it away again.` };
      return { ok: true, message: `${a.file} is as it was. Ctrl+Z brings back the changed one.` };
    },
    /** How a put-back put its file back (for undo's words), or null. */
    what: (path: string, file: string) => {
      const f = folderOf(path);
      return f ? (did.get(`${f.top}\0${file}`) ?? null) : null;
    },
    /** api as the agent left it again, so the scene can be seen again. */
    reset() {
      world.folders = changedStart(o.code).folders;
      did.clear();
    },
    snapshot: () => JSON.stringify(world),
    restore(json: string) {
      world.folders = (JSON.parse(json) as ChangedWorld).folders;
    },
  };
}

export type DemoChanged = ReturnType<typeof demoChanged>;
