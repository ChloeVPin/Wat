import { chmodSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { ask, askInTerminal, assertLoopback, ensureApp, health, pidAlive, probeApp, readRuntime, request, toggle, type AskBody } from "../src/client.ts";
import { cleanupTmp, fakeApp, tmpDir, type FakeApp } from "./helpers.ts";

let app: FakeApp;
let home: string;

beforeEach(async () => {
  app = await fakeApp();
  home = tmpDir();
});
afterEach(async () => {
  await app.close();
});
afterAll(cleanupTmp);

const body: AskBody = {
  question: "why",
  context: {
    historyId: "h_1",
    cmd: "npm run dev",
    exit: 1,
    cwd: "/tmp/x",
    output: "Error: listen EADDRINUSE",
    outputSource: "tmux",
    tty: "/dev/ttys001",
    tmuxPane: "%0",
    term: "iTerm.app",
    at: new Date().toISOString(),
  },
};

describe("readRuntime", () => {
  it("reads a valid 0600 file without warnings", () => {
    app.writeRuntime(home);
    expect(readRuntime({ WAT_HOME: home })).toEqual({ runtime: { port: app.port, token: app.token, pid: process.pid } });
  });

  it("warns when the token file is readable by others", () => {
    app.writeRuntime(home, {}, 0o644);
    const r = readRuntime({ WAT_HOME: home });
    expect(r.runtime?.port).toBe(app.port);
    expect(r.warning).toMatch(/0644/);
    expect(r.warning).toMatch(/0600/);
  });

  it("is null when missing, malformed or pointing off-box", () => {
    expect(readRuntime({ WAT_HOME: home }).runtime).toBeNull();
    writeFileSync(join(home, "runtime.json"), "{nope");
    expect(readRuntime({ WAT_HOME: home })).toMatchObject({ runtime: null, warning: expect.stringMatching(/not valid JSON/) });
    writeFileSync(join(home, "runtime.json"), JSON.stringify({ port: "80", token: "x", pid: 1 }));
    expect(readRuntime({ WAT_HOME: home }).runtime).toBeNull();
    writeFileSync(join(home, "runtime.json"), JSON.stringify({ port: 80, token: "a\r\nX-Evil: 1", pid: 1 }));
    expect(readRuntime({ WAT_HOME: home }).runtime).toBeNull();
    app.writeRuntime(home, { host: "evil.example.com" });
    expect(readRuntime({ WAT_HOME: home })).toMatchObject({ runtime: null, warning: expect.stringMatching(/127\.0\.0\.1/) });
  });
});

describe("talking to the app", () => {
  it("sends the bearer token on /health", async () => {
    const rt = { port: app.port, token: app.token, pid: process.pid };
    expect(await health(rt)).toBe(true);
    expect(app.seen[0]).toMatchObject({ method: "GET", url: "/health", auth: `Bearer ${app.token}` });
  });

  it("health is false with the wrong token or a dead port", async () => {
    expect(await health({ port: app.port, token: "wrong", pid: process.pid })).toBe(false);
    const port = app.port;
    await app.close();
    expect(await health({ port, token: app.token, pid: process.pid })).toBe(false);
  });

  it("POST /ask carries the exact body", async () => {
    await ask({ port: app.port, token: app.token, pid: process.pid }, body);
    const seen = app.seen.at(-1)!;
    expect(seen).toMatchObject({ method: "POST", url: "/ask", auth: `Bearer ${app.token}` });
    expect(seen.body).toEqual(body);
  });

  it("POST /toggle, and non-200 answers throw", async () => {
    await toggle({ port: app.port, token: app.token, pid: process.pid });
    expect(app.seen.at(-1)).toMatchObject({ method: "POST", url: "/toggle" });
    await expect(ask({ port: app.port, token: "wrong", pid: process.pid }, body)).rejects.toThrow(/401/);
  });

  it("refuses to send the token anywhere but 127.0.0.1", async () => {
    expect(() => assertLoopback("127.0.0.1")).not.toThrow();
    for (const host of ["localhost", "0.0.0.0", "example.com", "127.0.0.1.evil.com", "::1"]) {
      expect(() => assertLoopback(host)).toThrow(/refusing/);
    }
    const rt = { port: app.port, token: app.token, pid: process.pid };
    await expect(request(rt, "GET", "/health", undefined, 500, "localhost")).rejects.toThrow(/refusing/);
    expect(app.seen).toHaveLength(0);
  });
});

describe("probeApp / ensureApp", () => {
  it("reachable when runtime.json, pid and /health all check out", async () => {
    app.writeRuntime(home);
    expect(await probeApp({ WAT_HOME: home })).toEqual({ runtime: { port: app.port, token: app.token, pid: process.pid }, reachable: true });
  });

  it("a dead pid means not reachable, without even calling the port", async () => {
    app.writeRuntime(home, { pid: 2 ** 22 + 12345 });
    expect(pidAlive(2 ** 22 + 12345)).toBe(false);
    expect((await probeApp({ WAT_HOME: home })).reachable).toBe(false);
    expect(app.seen).toHaveLength(0);
  });

  it("with nothing to launch, gives up immediately (linux, no WAT_APP_CMD)", async () => {
    const t0 = Date.now();
    const r = await ensureApp({ WAT_HOME: home }, "linux");
    expect(r).toEqual({ runtime: null, launched: false });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("launches via WAT_APP_CMD and waits for /health", async () => {
    const file = join(home, "runtime.json");
    const json = JSON.stringify({ port: app.port, token: app.token, pid: process.pid });
    // The "app" takes a moment to come up, then writes runtime.json (0600).
    const cmd = `sleep 0.4; umask 077; printf '%s' '${json}' > '${file}'`;
    const r = await ensureApp({ WAT_HOME: home, WAT_APP_CMD: cmd }, "linux");
    expect(r.launched).toBe(true);
    expect(r.runtime?.port).toBe(app.port);
    expect(r.warning).toBeUndefined();
  });

  it("launches the app its packaged command came with (WAT_APP), hidden, outside Node mode", async () => {
    const file = join(home, "runtime.json");
    const seen = join(home, "seen.txt");
    const json = JSON.stringify({ port: app.port, token: app.token, pid: process.pid });
    // A stand-in for the app executable: records its arguments and environment, then comes up.
    const exe = join(home, "wat-app");
    writeFileSync(exe, `#!/bin/sh\nprintf '%s|%s|%s|%s' "$*" "\${ELECTRON_RUN_AS_NODE-unset}" "\${APPDIR-unset}" "$PWD" > '${seen}'\nsleep 0.2; umask 077; printf '%s' '${json}' > '${file}'\n`);
    chmodSync(exe, 0o755);
    const r = await ensureApp({ WAT_HOME: home, WAT_APP: exe, HOME: home, PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: "1", APPDIR: "/tmp/.mount_watX" }, "linux");
    expect(r).toMatchObject({ launched: true, runtime: { port: app.port } });
    // (its real path: on macOS the temp dir is under /var, a link to /private/var)
    expect(readFileSync(seen, "utf8")).toBe(`--from-cli|unset|unset|${realpathSync(home)}`);
  });

  it("ignores a WAT_APP that isn't an absolute path", async () => {
    const r = await ensureApp({ WAT_HOME: home, WAT_APP: "wat-app" }, "linux");
    expect(r).toEqual({ runtime: null, launched: false });
  });

  it("times out when the launched app never answers", async () => {
    const r = await ensureApp({ WAT_HOME: home, WAT_APP_CMD: "true", WAT_LAUNCH_TIMEOUT_MS: "400" }, "linux");
    expect(r).toMatchObject({ runtime: null, launched: true });
  });

  it("passes the permission warning along", async () => {
    app.writeRuntime(home);
    chmodSync(join(home, "runtime.json"), 0o640);
    const r = await ensureApp({ WAT_HOME: home }, "linux");
    expect(r.runtime).not.toBeNull();
    expect(r.warning).toMatch(/0640/);
  });
});

describe("askInTerminal", () => {
  /** An app that answers /ask as wat's own terminal would, and keeps what it was sent. */
  const termApp = async (status: number, answer: unknown) => {
    const seen: { auth?: string; body?: unknown }[] = [];
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        seen.push({ auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    return { seen, rt: { port, token: "tok_term", pid: process.pid }, close: () => new Promise((r) => server.close(r)) };
  };

  it("sends the window's id with the ask, and is true when the app took it in its terminal", async () => {
    const t = await termApp(200, { ok: true, where: "terminal" });
    try {
      expect(await askInTerminal(t.rt, { ...body, session: "a1b2c3d4e5" })).toBe(true);
      expect(t.seen).toEqual([{ auth: "Bearer tok_term", body: { ...body, session: "a1b2c3d4e5" } }]);
    } finally {
      await t.close();
    }
  });

  it("is false when the app says this isn't that terminal (409), or is an app without one", async () => {
    const refused = await termApp(409, { ok: false, reason: "another terminal" });
    const old = await termApp(200, { ok: true });
    try {
      expect(await askInTerminal(refused.rt, { ...body, session: "a1b2c3d4e5" })).toBe(false);
      expect(await askInTerminal(old.rt, { ...body, session: "a1b2c3d4e5" })).toBe(false);
    } finally {
      await refused.close();
      await old.close();
    }
  });

  it("throws on any other answer", async () => {
    const broken = await termApp(500, {});
    try {
      await expect(askInTerminal(broken.rt, { ...body, session: "a1b2c3d4e5" })).rejects.toThrow(/HTTP 500/);
    } finally {
      await broken.close();
    }
  });
});
