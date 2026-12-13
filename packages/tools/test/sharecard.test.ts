import { describe, expect, it } from "vitest";
import { buildShareCard, cardFileName, cardText, cut, isCardPng, plain, pngSize, tildeHome, wrap } from "../src/sharecard.ts";

const GH = "ghp_shareCardSecret0123456789abcdefghijkl";
const AWS = "AKIAIOSFODNN7EXAMPLE";

describe("share cards: what goes on the picture", () => {
  it("a fix wat ran", () => {
    const c = buildShareCard({ kind: "fixed", problem: "Port 3000 is taken", error: "Error: listen EADDRINUSE: address already in use :::3000", fixed: "Stopped old-landing", command: "kill 4127", home: "/Users/sam" });
    expect(c).toEqual({ kind: "fixed", label: "fixed with wat", problem: "Port 3000 is taken", error: ["Error: listen EADDRINUSE: address already in use :::3000"], fixed: "Stopped old-landing", command: "kill 4127", stamp: null });
  });
  it("one typed by hand carries the stamp", () => {
    const c = buildShareCard({ kind: "typed", problem: "main is behind origin", fixed: "Typed by hand", command: "$ git pull --rebase", at: "2026-12-12T09:30:00Z" });
    expect(c.stamp).toBe("BY HAND · DEC 12");
    expect(c.command).toBe("git pull --rebase");
    expect(c.label).toBe("fixed by hand, with wat watching");
    expect(buildShareCard({ kind: "typed", problem: "x", fixed: "y", at: "not a date" }).stamp).toBe("BY HAND");
  });
  it("no secret reaches a card, whichever field it came in", () => {
    const c = buildShareCard({
      kind: "fixed",
      problem: `Push rejected for token ${GH}`,
      error: `fatal: Authentication failed for 'https://sam:${GH}@github.com/acme/shop.git' AWS_ACCESS_KEY_ID=${AWS}`,
      fixed: `Signed in again with ${GH}`,
      command: `GITHUB_TOKEN=${GH} git push --password hunter2secret origin main`,
      home: "/Users/sam",
    });
    const text = cardText(c);
    expect(text).not.toContain(GH);
    expect(text).not.toContain(AWS);
    expect(text).not.toContain("hunter2secret");
    expect(c.command).toMatch(/^GITHUB_TOKEN=\[redacted/);
  });
  it("home folders are ~, the given one and anyone's", () => {
    const c = buildShareCard({ kind: "fixed", problem: "No such file /Users/sam/code/shop/.env", error: "ENOENT: open '/home/priya/work/api/.env' (from /Users/sam/code/shop)", fixed: "Made ~/code/shop/.env", command: "cp /Users/sam/code/shop/.env.example /Users/sam/code/shop/.env", home: "/Users/sam" });
    expect(cardText(c)).not.toMatch(/\/Users\/|\/home\/|sam|priya/);
    expect(c.command).toBe("cp ~/code/shop/.env.example ~/code/shop/.env");
    expect(tildeHome("/usr/home/x and /Users/sam/a:/home/bob", "")).toBe("/usr/home/x and ~/a:~");
  });
  it("long text is cut to fit: two lines of error, one of everything else, a command keeps both ends", () => {
    const c = buildShareCard({ kind: "fixed", problem: "P".repeat(200), error: `Error: ${"word ".repeat(80)}`, fixed: "F".repeat(200), command: `docker run --rm -v ${"/very/long/path".repeat(12)}:/data postgres:16 --flag-at-the-end` });
    expect([...c.problem].length).toBe(64);
    expect(c.problem.endsWith("…")).toBe(true);
    expect(c.error.length).toBe(2);
    expect(c.error.every((l) => [...l].length <= 62)).toBe(true);
    expect(c.error[1]!.endsWith("…")).toBe(true);
    expect([...c.fixed].length).toBe(70);
    expect([...c.command].length).toBe(66);
    expect(c.command.startsWith("docker run --rm")).toBe(true);
    expect(c.command.endsWith("--flag-at-the-end")).toBe(true);
  });
  it("colour codes, control characters and line breaks never reach a card", () => {
    const c = buildShareCard({ kind: "fixed", problem: "\x1b[31mBroken\x1b[0m\n\tbuild\u202e", error: "line one\r\nline two\x07", fixed: "  Fixed  ", command: "npm\nrun\tbuild" });
    expect(c.problem).toBe("Broken build");
    expect(c.error).toEqual(["line one line two"]);
    expect(c.fixed).toBe("Fixed");
    expect(c.command).toBe("npm run build");
    expect(plain("\x1b]0;title\x07hello \x1b[1;32mworld\x1b[0m")).toBe("hello world");
  });
  it("empty fields have something honest in them, or nothing", () => {
    const c = buildShareCard({ kind: "fixed", problem: "", fixed: "" });
    expect(c).toMatchObject({ problem: "Something broke", fixed: "Fixed", error: [], command: "" });
  });
});

describe("the helpers", () => {
  it("cut and wrap count characters, not bytes", () => {
    expect(cut("héllo wörld", 7)).toBe("héllo…");
    expect(cut("abcdefghij", 7, true)).toBe("abcd…ij");
    expect(wrap("the quick brown fox jumps over the lazy dog", 16, 2)).toEqual(["the quick brown", "fox jumps over…"]);
    expect(wrap("", 10, 2)).toEqual([]);
    expect(wrap("x".repeat(30), 10, 2)).toEqual(["x".repeat(10), `${"x".repeat(9)}…`]);
  });
  it("the file name is the time and nothing from the card", () => {
    expect(cardFileName(new Date(2026, 11, 12, 9, 5, 7))).toBe("wat-card-20261212-090507.png");
  });
  it("only a 1200×630 PNG is a card", () => {
    const png = (w: number, h: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, (w >> 24) & 255, (w >> 16) & 255, (w >> 8) & 255, w & 255, (h >> 24) & 255, (h >> 16) & 255, (h >> 8) & 255, h & 255, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    expect(pngSize(png(1200, 630))).toEqual({ width: 1200, height: 630 });
    expect(isCardPng(png(1200, 630))).toBe(true);
    expect(isCardPng(png(1201, 630))).toBe(false);
    expect(isCardPng(new TextEncoder().encode("#!/bin/sh\nrm -rf ~\n".repeat(4)))).toBe(false);
    expect(pngSize(new Uint8Array(4))).toBeNull();
  });
});
