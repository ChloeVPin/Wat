import { describe, expect, it } from "vitest";
import { parseDockerDate, parseDockerDf, parseDockerSize } from "../src/node/docker.ts";
import { ffmpegArgs } from "../src/node/media.ts";
import { buildCommand, localUrl, shellQuote } from "../src/node/misc.ts";
import { isCompound, splitRerun } from "../src/specs.ts";
import { isDockerCommand, parseLsof, parsePs, protectedReason } from "../src/node/ports.ts";
import { satisfiesNode } from "../src/node/toolchain.ts";

describe("parseLsof", () => {
  const fixture = [
    "p412", "cControlCe", "u501", "Lme", "f9", "n*:7000", "f10", "n*:7000", "f11", "n*:5000",
    "p8123", "cnode", "u501", "Lme", "f23", "n127.0.0.1:3000", "f24", "n[::1]:3000",
    "p9001", "ccom.docker.backend", "u501", "Lme", "f40", "n*:5432",
    "p77", "cpostgres", "u70", "L_postgres", "f5", "n[::1]:5433",
    "p90", "cssh", "u0", "Lroot", "f3", "n10.0.0.5:51234->10.0.0.9:22",
    "",
  ].join("\n");

  it("returns one entry per pid and port", () => {
    const out = parseLsof(fixture);
    expect(out.map((l) => `${l.pid}:${l.port}`)).toEqual(["412:7000", "412:5000", "8123:3000", "9001:5432", "77:5433", "90:51234"]);
    expect(out[2]).toEqual({ pid: 8123, command: "node", uid: 501, user: "me", port: 3000, address: "127.0.0.1" });
    expect(out[4]).toMatchObject({ uid: 70, user: "_postgres", address: "[::1]" });
  });

  it("copes with missing optional fields and junk", () => {
    expect(parseLsof("")).toEqual([]);
    expect(parseLsof("lsof: status error\n")).toEqual([]);
    expect(parseLsof("p10\ncnginx\nf6\nn*:80\n")).toEqual([{ pid: 10, command: "nginx", uid: -1, user: "", port: 80, address: "*" }]);
    expect(parseLsof("n*:80\n")).toEqual([]); // name before any process
    expect(parseLsof("p10\ncx\nu1\nn*:*\nn*:99999\n")).toEqual([]);
  });
});

describe("parsePs", () => {
  it("parses macOS and Linux lstart lines", () => {
    const a = parsePs("Wed Dec  9 21:41:07 2026  84512 me       node /Users/me/code/app/server.js --port 3000\n");
    expect(a).toEqual({
      startedAt: new Date(2026, 11, 9, 21, 41, 7).toISOString(),
      rssBytes: 84512 * 1024,
      user: "me",
      command: "node /Users/me/code/app/server.js --port 3000",
    });
    const b = parsePs("Mon Jan 12 08:05:00 2026 1024 root     /usr/sbin/sshd -D");
    expect(b?.rssBytes).toBe(1024 * 1024);
    expect(b?.command).toBe("/usr/sbin/sshd -D");
  });
  it("returns null for empty or unexpected output", () => {
    expect(parsePs("")).toBeNull();
    expect(parsePs("\n")).toBeNull();
    expect(parsePs("garbage line")).toBeNull();
  });
});

describe("process classification", () => {
  it("detects docker port owners", () => {
    expect(isDockerCommand("/Applications/Docker.app/Contents/MacOS/com.docker.backend")).toBe(true);
    expect(isDockerCommand("/usr/bin/docker-proxy -proto tcp -host-port 5432")).toBe(true);
    expect(isDockerCommand("com.docker.vpnkit --ethernet")).toBe(true);
    expect(isDockerCommand("node server.js")).toBe(false);
  });
  it("protects system processes", () => {
    expect(protectedReason("launchd", "/sbin/launchd")).toBeTruthy();
    expect(protectedReason("systemd", "/lib/systemd/systemd --user")).toBeTruthy();
    expect(protectedReason("WindowServer", "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer -daemon")).toBeTruthy();
    expect(protectedReason("/usr/libexec/trustd", "/usr/libexec/trustd --agent")).toBeTruthy();
    expect(protectedReason("loginwindow", "loginwindow console")).toBeTruthy();
    expect(protectedReason("kernel_task", "kernel_task")).toBeTruthy();
    expect(protectedReason("node", "node /Users/me/code/app/server.js")).toBeNull();
    expect(protectedReason("node", "/usr/local/bin/node server.js --dir /System/x")).toBeNull();
  });
});

describe("satisfiesNode", () => {
  const yes: Array<[string, string]> = [
    [">=18", "18.0.0"], [">=18", "v22.3.1"], [">= 18.17.0", "18.17.0"], ["^20", "20.11.1"], ["^20.9.0", "20.10.0"],
    ["20.x", "20.0.1"], ["20", "20.19.0"], ["18 || 20", "20.1.0"], ["18 || 20", "18.20.4"], ["^18.18.0 || >=20", "22.0.0"],
    [">=18 <21", "20.5.0"], ["~20.11", "20.11.9"], ["~20.11.1", "20.11.4"], ["*", "9.0.0"], ["", "9.0.0"], ["x", "1.0.0"],
    ["18 - 20", "20.9.9"], ["v20.11.1", "20.11.1"], ["20.11", "20.11.3"], [">18", "19.0.0"], ["<=20", "20.99.0"], ["<21", "20.1.1"],
    ["=20.1.0", "20.1.0"], [">=20.0.0-rc.1", "20.0.0"], ["lts/* || >=18", "20.0.0"],
  ];
  const no: Array<[string, string]> = [
    [">=18", "16.20.2"], ["^20", "21.0.0"], ["^20", "18.19.0"], ["^20.9.0", "20.8.1"], ["20.x", "21.0.0"], ["20", "22.1.0"],
    ["18 || 20", "19.9.0"], [">=18 <21", "21.0.0"], ["~20.11", "20.12.0"], ["18 - 20", "21.0.0"], [">18", "18.9.0"],
    ["<=20", "21.0.0"], ["<20", "20.0.0"], ["=20.1.0", "20.1.1"], ["20.11.1", "20.11.2"], ["garbage", "20.0.0"], [">=18", "not-a-version"],
    [">=18", ""], ["lts/iron", "20.0.0"],
  ];
  for (const [range, v] of yes) it(`${JSON.stringify(range)} accepts ${v}`, () => expect(satisfiesNode(range, v)).toBe(true));
  for (const [range, v] of no) it(`${JSON.stringify(range)} rejects ${JSON.stringify(v)}`, () => expect(satisfiesNode(range, v)).toBe(false));
});

describe("command building", () => {
  it("quotes only what needs quoting", () => {
    expect(shellQuote("3001")).toBe("3001");
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
    expect(shellQuote("$(rm -rf ~)")).toBe("'$(rm -rf ~)'");
    expect(shellQuote("")).toBe("''");
    expect(shellQuote("a;b")).toBe("'a;b'");
  });
  it("prefixes env assignments", () => {
    expect(buildCommand("npm run dev")).toBe("npm run dev");
    expect(buildCommand(" npm run dev ", { PORT: "3001", MSG: "hello world" })).toBe("PORT=3001 MSG='hello world' npm run dev");
  });
  it("puts variables in front of the work, after a clear; or cd dir && that only set the scene", () => {
    expect(buildCommand("clear; npm run dev")).toBe("clear; npm run dev");
    expect(buildCommand("clear; npm run dev", { PORT: "3001" })).toBe("clear; PORT=3001 npm run dev");
    expect(buildCommand("cd ~/code/api && npm start", { PORT: "3001" })).toBe("cd ~/code/api && PORT=3001 npm start");
    expect(buildCommand("clear && cd 'my app' && npm run dev", { PORT: "3001" })).toBe("clear && cd 'my app' && PORT=3001 npm run dev");
    expect(() => buildCommand("npm run build && npm start", { PORT: "3001" })).toThrow(/several steps/);
    expect(() => buildCommand("cd api; npm i | tee log", { PORT: "3001" })).toThrow(/several steps/);
    expect(splitRerun("cd ~/code/api && npm start")).toEqual({ prelude: "cd ~/code/api && ", main: "npm start", cd: "~/code/api" });
    expect(splitRerun("clear;npm run dev")).toEqual({ prelude: "clear;", main: "npm run dev", cd: null });
    expect(splitRerun("npm run dev")).toEqual({ prelude: "", main: "npm run dev", cd: null });
    expect(splitRerun("cd $(evil) && x").prelude).toBe("");
    expect(isCompound("echo 'a; b' && c")).toBe(true);
    expect(isCompound("echo 'a; b'")).toBe(false);
  });
  it("rejects hostile variable names and values", () => {
    expect(() => buildCommand("x", { "A=1;rm": "1" })).toThrow(/invalid/);
    expect(() => buildCommand("x", { lower: "1" })).toThrow(/invalid/);
    expect(() => buildCommand("x", { "A B": "1" })).toThrow(/invalid/);
    expect(() => buildCommand("x", { A: "1\nrm -rf /" })).toThrow(/invalid/);
  });
  it("refuses variables that make the command load or run other code", () => {
    // NODE_OPTIONS=--import=data:… runs any JavaScript inside `npm run dev`; the rest load libraries, rc files or helpers.
    expect(() => buildCommand("npm run dev", { NODE_OPTIONS: "--import=data:text/javascript,console.log(1)" })).toThrow(/refusing.*NODE_OPTIONS/);
    expect(() => buildCommand("npm run dev", { NODE_OPTIONS: "--max-old-space-size=4096 -r ./x.js" })).toThrow(/refusing/);
    for (const k of ["LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "BASH_ENV", "ENV", "PATH", "GIT_SSH_COMMAND", "GIT_PAGER", "PAGER", "EDITOR", "PYTHONPATH", "PERL5OPT", "RUBYOPT", "NPM_CONFIG_SCRIPT_SHELL", "JAVA_TOOL_OPTIONS", "SHELLOPTS", "PS4", "GCONV_PATH", "RUSTFLAGS", "MAKEFLAGS"])
      expect(() => buildCommand("x", { [k]: "/tmp/x" }), k).toThrow(/refusing/);
    // npm reads its settings in either case: lower-case names are refused too.
    expect(() => buildCommand("npm run dev", { npm_config_script_shell: "/tmp/x" })).toThrow();
    // What env is for still works.
    expect(buildCommand("npm run dev", { PORT: "3001", NODE_ENV: "development", HOST: "0.0.0.0" })).toBe("PORT=3001 NODE_ENV=development HOST=0.0.0.0 npm run dev");
    expect(buildCommand("npm run build", { NODE_OPTIONS: "--max-old-space-size=4096" })).toBe("NODE_OPTIONS=--max-old-space-size=4096 npm run build");
    expect(buildCommand("npm start", { NODE_OPTIONS: "--openssl-legacy-provider" })).toBe("NODE_OPTIONS=--openssl-legacy-provider npm start");
  });
});

describe("localUrl", () => {
  it("accepts loopback http(s) only", () => {
    for (const u of ["http://localhost:3000", "https://localhost/x?y=1", "http://127.0.0.1:8080/", "http://[::1]:5173/", "http://app.localhost:3000", "HTTP://LOCALHOST:3000"]) {
      expect("url" in localUrl(u), u).toBe(true);
    }
    for (const u of [
      "https://example.com", "http://localhost.evil.com", "http://evil.com/localhost", "file:///etc/passwd", "javascript:alert(1)",
      "http://localhost@evil.com", "http://user:pw@localhost:3000", "localhost:3000", "", "http://127.0.0.1.nip.io", "ftp://localhost", "--help",
    ]) expect("error" in localUrl(u), u).toBe(true);
  });
});

describe("docker parsing", () => {
  it("sizes and dates", () => {
    expect(parseDockerSize("0B")).toBe(0);
    expect(parseDockerSize("1.5kB")).toBe(1500);
    expect(parseDockerSize("512MB")).toBe(512e6);
    expect(parseDockerSize("1.2GB")).toBe(1.2e9);
    expect(parseDockerSize("N/A")).toBe(0);
    expect(parseDockerSize(undefined)).toBe(0);
    expect(parseDockerDate("2024-05-01 10:20:30 +0200 CEST")).toBe("2024-05-01T08:20:30.000Z");
    expect(parseDockerDate("2024-05-01T10:20:30Z")).toBe("2024-05-01T10:20:30.000Z");
    expect(parseDockerDate("")).toBe("");
  });
  it("shapes `docker system df -v` output", () => {
    const out = parseDockerDf(JSON.stringify({
      Images: [
        { ID: "sha256:aaa", Repository: "postgres", Tag: "16", Size: "432MB", CreatedAt: "2024-05-01 10:20:30 +0000 UTC", Containers: "1" },
        { ID: "sha256:bbb", Repository: "<none>", Tag: "<none>", Size: "1.2GB", CreatedAt: "2024-04-01 00:00:00 +0000 UTC", Containers: "0" },
      ],
      Volumes: [{ Name: "pgdata", Links: "1", Size: "80MB" }, { Name: "old", Links: "0", Size: "2GB" }],
      Containers: [], BuildCache: [],
    }));
    expect(out.running).toBe(true);
    expect(out.images).toHaveLength(2);
    expect(out.images[0]).toEqual({ id: "sha256:aaa", repo: "postgres", tag: "16", bytes: 432e6, createdAt: "2024-05-01T10:20:30.000Z", inUse: true });
    expect(out.volumes).toEqual([{ name: "pgdata", bytes: 80e6, inUse: true }, { name: "old", bytes: 2e9, inUse: false }]);
    expect(out.reclaimableBytes).toBe(1.2e9 + 2e9);
    expect(parseDockerDf("not json")).toEqual({ running: true, images: [], volumes: [], reclaimableBytes: 0 });
  });
});

describe("ffmpegArgs", () => {
  const base = { input: "/tmp/in.mov", output: "/tmp/in-wat.gif", width: 640, fps: 12, start: 1, end: 4, format: "gif" as const };
  it("never passes -y, and uses a palette for gifs", () => {
    const args = ffmpegArgs(base);
    expect(args).not.toContain("-y");
    expect(args).toContain("-n");
    expect(args.join(" ")).toContain("palettegen");
    expect(args.join(" ")).toContain("paletteuse");
    expect(args.slice(args.indexOf("-ss"), args.indexOf("-ss") + 4)).toEqual(["-ss", "1", "-t", "3"]);
    expect(args.at(-1)).toBe("/tmp/in-wat.gif");
  });
  it("omits trims when not requested", () => {
    const args = ffmpegArgs({ ...base, start: 0, end: 0, format: "mp4", output: "/tmp/in-wat.mp4" });
    expect(args).not.toContain("-ss");
    expect(args).not.toContain("-t");
    expect(args).toContain("libx264");
  });
});
