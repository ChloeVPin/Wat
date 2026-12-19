import { describe, expect, it } from "vitest";
import { errorLines, forInput, handoffAbout, handoffKeys, handoffPrompt, MAX_HANDOFF, whereIn, type HandoffAsk } from "../src/handoff.ts";
import { redact } from "../src/redact.ts";

// Fake keys, built here so no key-shaped literal sits in the repo.
const STRIPE = ["sk", "live", "x".repeat(24)].join("_");
const GH = ["ghp", "Q".repeat(36)].join("_");
const HOME = "/Users/sam";
const SHOP = `${HOME}/code/shop`;

const failed = (output: string, more: Partial<HandoffAsk> = {}): HandoffAsk => ({
  question: null,
  home: HOME,
  last: { cmd: "pnpm build", exit: 1, cwd: SHOP, output, outputSource: "terminal" },
  ...more,
});

describe("hand it to your agent: which screens offer it", () => {
  it("a command that failed, or lines asked about; not a question, and not a command that worked", () => {
    expect(handoffAbout(failed("Error: boom"))).toBe("failure");
    expect(handoffAbout({ question: null, last: { cmd: "pnpm dev", exit: null, cwd: SHOP, output: "⨯ Error: x", outputSource: "selection" } })).toBe("selection");
    expect(handoffAbout({ ...failed("Error: boom"), question: "why is my disk full" })).toBeNull();
    expect(handoffAbout({ question: null, last: { cmd: "ls", exit: 0, cwd: SHOP, output: "a b", outputSource: "terminal" } })).toBeNull();
    expect(handoffAbout({ question: null, last: { cmd: null, exit: null, cwd: SHOP, output: null, outputSource: "none" } })).toBeNull();
    expect(handoffAbout({ question: null, last: { cmd: "pnpm dev", exit: null, cwd: SHOP, output: "  ", outputSource: "selection" } })).toBeNull();
    expect(handoffAbout(null)).toBeNull();
  });
});

describe("what it says", () => {
  it("as a person would ask: what ran, where, the error, wat's reading, the file and line", () => {
    const out = "> shop@0.3.0 build\n> next build\n\n   Creating an optimized production build ...\nFailed to compile.\n\n./app/checkout/page.tsx:42:18\nType error: Property 'currency' does not exist on type 'Cart'.\n";
    const text = handoffPrompt(failed(out, { title: "Cart has no currency", lede: "app/checkout/page.tsx reads cart.currency, and the Cart type lost it in the last commit." }));
    expect(text).toBe(
      [
        "`pnpm build` failed in ~/code/shop (exit 1):",
        "Failed to compile.",
        "./app/checkout/page.tsx:42:18",
        "Type error: Property 'currency' does not exist on type 'Cart'.",
        "wat thinks: Cart has no currency. app/checkout/page.tsx reads cart.currency, and the Cart type lost it in the last commit.",
        "It points at app/checkout/page.tsx:42.",
        "Can you fix it?",
      ].join("\n"),
    );
  });

  it("lines asked about: those lines, the command that printed them, and a softer ask", () => {
    const sel = " ⨯ StripeSignatureVerificationError: No signatures found matching the expected signature for payload.\n    at constructEvent (node_modules/stripe/cjs/Webhooks.js:93:19)\n    at POST (app/api/webhooks/stripe/route.ts:14:27)";
    const text = handoffPrompt({ question: null, home: HOME, last: { cmd: "pnpm dev", exit: null, cwd: SHOP, output: sel, outputSource: "selection" }, title: "Stripe's signature check failed", lede: "Stripe signs the raw request body." });
    const lines = text.split("\n");
    expect(lines[0]).toBe("I selected these lines from `pnpm dev` in ~/code/shop:");
    expect(lines.slice(1, 4)).toEqual([" ⨯ StripeSignatureVerificationError: No signatures found matching the expected signature for payload.", "    at constructEvent (node_modules/stripe/cjs/Webhooks.js:93:19)", "    at POST (app/api/webhooks/stripe/route.ts:14:27)"]);
    expect(text).toContain("wat thinks: Stripe's signature check failed. Stripe signs the raw request body.");
    // the program's own frame, not the library's
    expect(text).toContain("It points at app/api/webhooks/stripe/route.ts:14.");
    expect(lines.at(-1)).toBe("Can you take a look?");
  });

  it("the file and line the screen names comes first, made relative to the folder", () => {
    expect(whereIn(["Where app/api/webhooks/stripe/route.ts:14", "at x (/Users/sam/code/shop/lib/a.ts:3:1)"], SHOP)).toBe("app/api/webhooks/stripe/route.ts:14");
    expect(whereIn([null, "at x (/Users/sam/code/shop/lib/a.ts:3:1)"], SHOP)).toBe("lib/a.ts:3");
    expect(whereIn(['  File "/Users/sam/code/api/app.py", line 12, in main'], "/Users/sam/code/api")).toBe("app.py:12");
    expect(whereIn(["./app/checkout/page.tsx:42:32"], SHOP)).toBe("app/checkout/page.tsx:42");
    // a web address, a port, the runtime's own frames and a library's are not the program's file
    expect(whereIn(["see http://localhost:3000/a.js:12 and 127.0.0.1:5432", "at node:internal/modules/cjs/loader:1249:15", "at f (node_modules/x/y.js:3:1)"], SHOP)).toBeNull();
  });

  it("no key or secret reaches it, whichever piece it came in", () => {
    const text = handoffPrompt({
      question: null,
      home: HOME,
      last: { cmd: `STRIPE_SECRET_KEY=${STRIPE} pnpm dev --token ${GH}`, exit: 1, cwd: SHOP, output: `Error: Invalid API Key provided: ${STRIPE}\nAuthorization: Bearer ${GH}\n-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----`, outputSource: "terminal" },
      title: `Stripe refused ${STRIPE}`,
      lede: `The key ${GH} is not the shop's.`,
      screen: `Fact Key ${STRIPE}`,
    });
    expect(text).not.toContain(STRIPE);
    expect(text).not.toContain(GH);
    expect(text).not.toContain("MIIEow");
    expect(text).toContain("[redacted:");
    expect(text.split("\n")[0]).toBe("`STRIPE_SECRET_KEY=[redacted:stripe-key] pnpm dev --token [redacted:github-token]` failed in ~/code/shop (exit 1):");
    // (the main process redacts it again before typing it: the same words, copied or typed)
    expect(redact(text).text).toBe(text);
  });

  it("home folders are ~, anyone's", () => {
    const text = handoffPrompt(failed("Error: ENOENT: open '/home/priya/work/.env'\n    at main (/Users/sam/code/shop/src/env.ts:9:3)", { title: "No .env in /Users/sam/code/shop" }));
    expect(text).not.toMatch(/\/Users\/|\/home\/|priya/);
    expect(text).toContain("It points at src/env.ts:9.");
  });

  it("a command it doesn't know, a folder it doesn't know, no reading: what is left still reads", () => {
    expect(handoffPrompt({ question: null, last: { cmd: null, exit: 2, cwd: "", output: "fatal: not a git repository", outputSource: "terminal" } })).toBe("A command failed (exit 2):\nfatal: not a git repository\nCan you fix it?");
  });
});

describe("only the lines that matter", () => {
  it("15 at most, from the first error, and the last one too when they are far apart", () => {
    const noise = Array.from({ length: 30 }, (_, i) => `compiled module ${i}`);
    const out = [...noise, "Error: first thing broke", ...Array.from({ length: 30 }, (_, i) => `step ${i}`), "Error: it ended here", "Done in 4s"].join("\n");
    const lines = errorLines(out);
    expect(lines.length).toBe(15);
    expect(lines[0]).toBe("Error: first thing broke");
    expect(lines).toContain("…");
    expect(lines.at(-1)).toBe("Error: it ended here");
    expect(lines.some((l) => l.startsWith("compiled module"))).toBe(false);
  });
  it("the progress lines before the error are left out; where Node says it threw, just above, stays", () => {
    expect(errorLines("> api@1.0.0 dev\n> node src/server.js\nListening soon\nError: boom")).toEqual(["Error: boom"]);
    const threw = "> api@1.0.0 dev\n/Users/sam/code/api/src/env.ts:4\n  const key = need(\"KEY\");\n              ^\n\nError: KEY is not set";
    expect(errorLines(threw)).toEqual(["/Users/sam/code/api/src/env.ts:4", '  const key = need("KEY");', "              ^", "Error: KEY is not set"]);
  });
  it("a long stack: the program's own frames first, three at most", () => {
    const frames = ["    at a (node_modules/x/a.js:1:1)", "    at b (node:internal/x:2:2)", "    at handler (src/routes/pay.ts:30:7)", "    at c (node_modules/x/c.js:1:1)", "    at main (src/server.ts:9:1)", "    at d (node_modules/x/d.js:1:1)"];
    expect(errorLines(["TypeError: x is not a function", ...frames].join("\n"))).toEqual(["TypeError: x is not a function", "    at handler (src/routes/pay.ts:30:7)", "    at main (src/server.ts:9:1)", "    …"]);
  });
  it("a file's own top level (Object.<anonymous>) is the program's frame", () => {
    const frames = ["    at Module._resolveFilename (node:internal/modules/cjs/loader:1430:15)", "    at defaultResolveImpl (node:internal/modules/cjs/loader:1040:19)", "    at Module._load (node:internal/modules/cjs/loader:1200:37)", "    at Object.<anonymous> (/Users/sam/code/shop/index.js:1:7)", "    at eval (<anonymous>)"];
    expect(errorLines(["Error: Cannot find module 'left-pad'", ...frames].join("\n"))).toEqual(["Error: Cannot find module 'left-pad'", "    at Object.<anonymous> (/Users/sam/code/shop/index.js:1:7)", "    …"]);
  });
  it("no error line: the last ones; colours and control characters gone", () => {
    const out = Array.from({ length: 40 }, (_, i) => `\x1b[32mline ${i}\x1b[0m\x07`).join("\r\n");
    const lines = errorLines(out);
    expect(lines.length).toBe(15);
    expect(lines[0]).toBe("line 25");
    expect(lines.at(-1)).toBe("line 39");
  });
  it("lines asked about are taken from the top", () => {
    const lines = errorLines(Array.from({ length: 20 }, (_, i) => `row ${i}`).join("\n"), 15, true);
    expect(lines).toEqual([...Array.from({ length: 14 }, (_, i) => `row ${i}`), "…"]);
  });
});

describe("what reaches the agent's input", () => {
  it("newlines and no other control character: no carriage return, no escape, nothing to end a paste early", () => {
    const t = forInput("a\r\nb\rc\x1b[201~d\x07e\tf\u202eg\x9bh\x00");
    expect(t).toBe("a\nb\nc[201~de  fgh");
    expect(forInput("x".repeat(MAX_HANDOFF + 50)).length).toBe(MAX_HANDOFF);
  });
  it("one bracketed paste, never an Enter; one line for a program that hasn't asked for pastes", () => {
    const keys = handoffKeys("`pnpm build` failed:\nError: x\r\nCan you fix it?\n", true);
    expect(keys).toBe("\x1b[200~`pnpm build` failed:\nError: x\nCan you fix it?\x1b[201~");
    expect(keys).not.toMatch(/\r/);
    expect(keys.slice(6, -6)).not.toContain("\x1b");
    const line = handoffKeys("a\nb\n\nc", false);
    expect(line).toBe("a b c");
    expect(line).not.toMatch(/[\r\n\x1b]/);
    expect(handoffKeys(" \n\x07 ", true)).toBe("");
  });
});
