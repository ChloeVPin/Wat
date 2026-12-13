import { describe, expect, it } from "vitest";
import { buildShareCard, cardCommand, cardFileName, cardText, cut, cutWords, isCardPng, plain, pngSize, tildeHome, wrap } from "../src/sharecard.ts";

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
    expect(c.command).toBe("GITHUB_TOKEN=… git push --password [redacted:secret] origin main");
  });
  it("home folders are ~, the given one and anyone's", () => {
    const c = buildShareCard({ kind: "fixed", problem: "No such file /Users/sam/code/shop/.env", error: "ENOENT: open '/home/priya/work/api/.env' (from /Users/sam/code/shop)", fixed: "Made ~/code/shop/.env", command: "cp /Users/sam/code/shop/.env.example /Users/sam/code/shop/.env", home: "/Users/sam" });
    expect(cardText(c)).not.toMatch(/\/Users\/|\/home\/|sam|priya/);
    expect(c.command).toBe("cp ~/code/shop/.env.example ~/code/shop/.env");
    expect(tildeHome("/usr/home/x and /Users/sam/a:/home/bob", "")).toBe("/usr/home/x and ~/a:~");
  });
  it("long text is cut to fit: two lines of error, one of everything else, a command between its words", () => {
    const c = buildShareCard({ kind: "fixed", problem: "P".repeat(200), error: `Error: ${"word ".repeat(80)}`, fixed: "F".repeat(200), command: `docker compose --file docker-compose.dev.yml up --detach --build --remove-orphans postgres redis mailhog` });
    expect([...c.problem].length).toBe(64);
    expect(c.problem.endsWith("…")).toBe(true);
    expect(c.error.length).toBe(2);
    expect(c.error.every((l) => [...l].length <= 62)).toBe(true);
    expect(c.error[1]!.endsWith("…")).toBe(true);
    expect([...c.fixed].length).toBe(70);
    expect(c.command).toBe("docker compose --file docker-compose.dev.yml up --detach --build …");
    expect([...c.command].length).toBeLessThanOrEqual(66);
  });
});

describe("the command on a card", () => {
  // (made here, so no file holds anything shaped like a real key)
  const TOKEN = ["ghp", "cardCommandSecret0123456789abcdefghijk"].join("_");
  const PLAIN = "hunter2-not-a-known-shape";
  const never = (out: string) => { expect(out).not.toContain(TOKEN); expect(out).not.toContain(PLAIN); expect(out).not.toContain("redacted:env"); };
  it("a secret set first: the name stays, the value goes, the command it was set for stays", () => {
    const out = cardCommand(`API_TOKEN=${TOKEN} npm run dev`);
    expect(out).toBe("API_TOKEN=… npm run dev");
    never(out);
    expect(cardCommand(`API_TOKEN=${PLAIN} node server.js`)).toBe("API_TOKEN=… node server.js");
    expect(cardCommand(`export DB_PASSWORD="${PLAIN} with spaces" && npm start`)).toBe("export DB_PASSWORD=… && npm start");
  });
  it("a secret set in the middle, after && or ; or a pipe", () => {
    for (const [given, want] of [
      [`kill 26750 && API_TOKEN=${TOKEN} npm run dev`, "kill 26750 && API_TOKEN=… npm run dev"],
      [`kill 26750 && API_TOKEN=${PLAIN} npm run dev`, "kill 26750 && API_TOKEN=… npm run dev"],
      [`cd api; SECRET_KEY=${PLAIN} make serve`, "cd api; SECRET_KEY=… make serve"],
      [`cat seed.sql | PGPASSWORD=${PLAIN} psql shop`, "cat seed.sql | PGPASSWORD=… psql shop"],
      [`make build || API_KEY=${PLAIN} make build-slow`, "make build || API_KEY=… make build-slow"],
    ] as const) {
      const out = cardCommand(given);
      expect(out).toBe(want);
      never(out);
    }
  });
  it("several, with ones that are no secret left alone", () => {
    const out = cardCommand(`NODE_ENV=production PORT=3001 API_TOKEN=${TOKEN} STRIPE_SECRET=${PLAIN} npm start && AUTH_TOKEN=${PLAIN} npm test`);
    expect(out).toBe("NODE_ENV=production PORT=3001 API_TOKEN=… STRIPE_SECRET=… npm start && AUTH_TOKEN=… npm test");
    never(out);
  });
  it("one that was redacted before it got here reads the same way, and what is left of it is kept", () => {
    expect(cardCommand("kill 26750 && API_TOKEN=[redacted:env] npm run dev")).toBe("kill 26750 && API_TOKEN=… npm run dev");
    expect(cardCommand("kill 26750 && API_TOKEN=[redacted:env]")).toBe("kill 26750 && API_TOKEN=…");
    expect(cardCommand("$ API_TOKEN='[redacted:github-token]' node /Users/sam/code/shop/server.js", "/Users/sam")).toBe("API_TOKEN=… node ~/code/shop/server.js");
  });
  it("a secret that is no assignment is still taken out where it stands", () => {
    const out = cardCommand(`curl -H "Authorization: Bearer ${TOKEN}" https://api.example.com && git push https://sam:${PLAIN}@github.com/acme/shop.git`);
    never(out);
    expect(out).toContain("curl -H");
    expect(out).toContain("github.com/acme/shop.git");
  });
  it("a long one ends between words, never inside one", () => {
    const long = `kill 26750 && API_TOKEN=${TOKEN} node --enable-source-maps --max-old-space-size=4096 dist/server/index.js --port 3000`;
    const c = buildShareCard({ kind: "fixed", problem: "x", fixed: "y", command: long });
    expect(c.command).toBe("kill 26750 && API_TOKEN=… node --enable-source-maps …");
    expect(cutWords("npm run build", 66)).toBe("npm run build");
    expect(cutWords("one two three four", 12)).toBe("one two …");
    expect(cutWords(`${"x".repeat(80)} tail`, 20)).toBe(`${"x".repeat(19)}…`);
    never(c.command);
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
