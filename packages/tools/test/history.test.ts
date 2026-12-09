import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createNodeTools } from "../src/node/index.ts";
import { findHistory, readHistory } from "../src/node/history.ts";
import { sandbox, type Sandbox } from "./helpers.ts";

let sb: Sandbox;
const line = (o: object) => JSON.stringify(o) + "\n";

beforeAll(() => { sb = sandbox(); });
beforeEach(() => {
  rmSync(sb.watHome, { recursive: true, force: true }); // our own temp dir
  mkdirSync(path.join(sb.watHome, "capture"), { recursive: true });
});

describe("history", () => {
  it("is empty when nothing was recorded", async () => {
    expect(await readHistory()).toEqual([]);
    expect(await findHistory("h_1")).toBeNull();
    expect(await createNodeTools().last_context({})).toEqual({ historyId: "", cmd: "", exit: 0, cwd: "", output: "", at: "", captured: false });
  });

  it("parses entries, derives missing ids and skips malformed lines", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"),
      line({ id: "h_a", cmd: "npm test", cwd: "/x", exit: 0, started: 1765000000, duration: 3, tty: "/dev/ttys001" }) +
      "{ not json\n\n" +
      line({ cmd: "npm run dev", cwd: "/y", exit: 1, started: 1765000100, duration: 1, tty: "ttys002" }) +
      line({ id: "h_empty", cmd: "   " }));
    const all = await readHistory();
    expect(all.map((h) => h.id)).toEqual(["h_a", "h_1765000100"]);
    expect(await findHistory("h_1765000100")).toMatchObject({ cmd: "npm run dev", exit: 1, cwd: "/y", tty: "ttys002" });
    expect(await findHistory("nope")).toBeNull();
  });
});

describe("last_context", () => {
  const tools = createNodeTools();

  it("skips wat's own commands and reads the per-command capture, redacted", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"),
      line({ id: "h_1", cmd: "ls", cwd: "/a", exit: 0, started: 1765000000, duration: 0, tty: "" }) +
      line({ id: "h_2", cmd: "npm run dev", cwd: "/code/app", exit: 1, started: 1765000100, duration: 2, tty: "" }) +
      line({ id: "h_3", cmd: "wat", cwd: "/code/app", exit: 0, started: 1765000200, duration: 0, tty: "" }) +
      line({ id: "h_4", cmd: "wat why", cwd: "/code/app", exit: 0, started: 1765000300, duration: 0, tty: "" }));
    writeFileSync(path.join(sb.watHome, "capture/h_2.log"),
      "\x1b[31mError: listen EADDRINUSE: address already in use :::3000\x1b[0m\r\nSTRIPE_KEY=" + "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc\n    at Server.setupListenHandle (node:net:1937:16)\n");
    writeFileSync(path.join(sb.watHome, "last-output.log"), "should not be used\n");
    const ctx = await tools.last_context({});
    expect(ctx).toEqual({
      historyId: "h_2", cmd: "npm run dev", exit: 1, cwd: "/code/app", captured: true,
      at: new Date(1765000100 * 1000).toISOString(),
      output: "Error: listen EADDRINUSE: address already in use :::3000\nSTRIPE_KEY=[redacted:stripe-key]\n    at Server.setupListenHandle (node:net:1937:16)",
    });
  });

  it("falls back to last-output.log, then to captured:false", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"), line({ cmd: "API_TOKEN=abc123def456 make", cwd: "/a", exit: 2, started: 1765000000000, duration: 0, tty: "" }));
    let ctx = await tools.last_context({});
    expect(ctx).toMatchObject({ historyId: "h_1765000000000", cmd: "API_TOKEN=[redacted:env] make", exit: 2, output: "", captured: false, at: new Date(1765000000000).toISOString() });
    writeFileSync(path.join(sb.watHome, "last-output.log"), "make: *** No targets.  Stop.\n");
    ctx = await tools.last_context({});
    expect(ctx).toMatchObject({ output: "make: *** No targets.  Stop.", captured: true });
  });

  it("keeps only the last 200 lines and 8KB", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"), line({ id: "h_big", cmd: "yes", cwd: "/", exit: 0, started: 1, duration: 0, tty: "" }));
    writeFileSync(path.join(sb.watHome, "capture/h_big.log"), Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n") + "\n");
    let out = (await tools.last_context({})).output.split("\n");
    expect(out).toHaveLength(200);
    expect(out[0]).toBe("line 800");
    expect(out.at(-1)).toBe("line 999");

    writeFileSync(path.join(sb.watHome, "capture/h_big.log"), Array.from({ length: 150 }, (_, i) => `${i} ${"x".repeat(200)}`).join("\n"));
    const text = (await tools.last_context({})).output;
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(8 * 1024);
    out = text.split("\n");
    expect(out.at(-1)).toBe(`149 ${"x".repeat(200)}`);
    expect(out[0]).toMatch(/^\d+ x+$/); // starts on a line boundary
  });

  it("does not let a hostile id escape the capture folder", async () => {
    writeFileSync(path.join(sb.base, "secret.log"), "outside\n");
    writeFileSync(path.join(sb.watHome, "history.jsonl"), line({ id: "../../../secret", cmd: "x", cwd: "/", exit: 0, started: 1, duration: 0, tty: "" }));
    expect(await tools.last_context({})).toMatchObject({ historyId: "../../../secret", output: "", captured: false });
  });
});

describe("command_rerun", () => {
  it("builds the command and falls back to the clipboard when no terminal can be driven", async () => {
    writeFileSync(path.join(sb.watHome, "history.jsonl"), line({ id: "h_9", cmd: "npm run dev", cwd: "/a", exit: 1, started: 5, duration: 0, tty: "" }));
    const tools = createNodeTools();
    const res = await tools.command_rerun({ historyId: "h_9", env: { PORT: "3001" } });
    expect(res.command).toBe("PORT=3001 npm run dev");
    if (process.platform === "linux") {
      expect(res.method).toBe("clipboard");
      expect(typeof res.ok).toBe("boolean"); // true only when xclip/wl-copy exists
      expect(res.message).not.toBe("");
    }
    expect(await tools.command_rerun({ historyId: "missing" })).toMatchObject({ ok: false, command: "" });
    expect(await tools.command_rerun({ historyId: "h_9", env: { "bad key": "1" } })).toMatchObject({ ok: false, command: "" });
  });
});
