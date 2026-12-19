/**
 * Ask about what you selected (0.1.7), as the demo page plays it: shop's dev server is still up, a
 * Stripe webhook failed in it, and the lines that say so are selected. {fix} asks wat about those
 * lines alone, the way the app does (apps/panel/src/renderer/term-ask.ts): nothing is typed in the
 * terminal, and the server keeps running.
 */
import type { Example } from "@wat/library";
import type { Sim, TermLine } from "./sim";

const HOME = "/Users/sam";
const SHOP = `${HOME}/code/shop`;

export const SELECT_CMD = "pnpm dev";
/** The line the error starts on: the scene selects from it. */
export const SELECT_ERROR = " ⨯ StripeSignatureVerificationError: No signatures found matching the expected signature for payload. Are you passing the raw request body you received from Stripe?";
const STACK = ["    at constructEvent (node_modules/stripe/cjs/Webhooks.js:93:19)", "    at POST (app/api/webhooks/stripe/route.ts:14:27)"];

/** shop's dev server as it starts (one batch: the command and its first lines). */
export const SELECT_UP: TermLine[] = [
  { kind: "cmd", text: SELECT_CMD },
  { kind: "dim", text: "> shop@0.3.0 dev" },
  { kind: "dim", text: "> next dev" },
  { kind: "out", text: "" },
  { kind: "ok", text: "  ▲ Next.js 16.1.0" },
  { kind: "out", text: "  - Local:  http://localhost:3000" },
  { kind: "ok", text: "  ✓ Ready in 1.2s" },
  { kind: "out", text: "  GET / 200 in 84ms" },
];
/** What it printed later, while still running (a batch of its own, so the command isn't marked as failed: it hasn't ended). */
export const SELECT_LATER: TermLine[] = [
  { kind: "out", text: "  POST /api/webhooks/stripe 400 in 41ms" },
  { kind: "err", text: SELECT_ERROR },
  ...STACK.map((text) => ({ kind: "err" as const, text })),
  { kind: "out", text: "  GET /checkout 200 in 37ms" },
];

/** The lines a person selected inside `body`, as the app reads them: trailing spaces and blank edges gone; null when there are none. */
export function selectedIn(body: HTMLElement): string | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return null;
  const text = sel
    .toString()
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
  return text.trim() ? text : null;
}

/**
 * {fix}, or the duck up top, with lines selected in the tab in front: wat reads those alone, from that
 * tab, and nothing is typed there. False with none selected. `text` is the selection as it was when the
 * duck was pressed: a tap on a phone can clear the selection before the click lands.
 */
export function askAbout(body: HTMLElement | null, tab: { id: string; cwd: string; busy: string | null } | undefined, sim: Pick<Sim, "select" | "HOME">, ask: (question: null, from: string, quiet: boolean) => void, text = body && selectedIn(body)): boolean {
  if (!tab || !text) return false;
  sim.select({ text, cmd: tab.busy, cwd: tab.cwd.replace(/^~(?=\/|$)/, sim.HOME) });
  ask(null, tab.id, true);
  return true;
}

/**
 * The duck up top, with lines selected in the tab in front: it asks about those, as {fix} does, since a
 * phone has no {fix}. A tap can clear the selection before the click lands, so the selection is read as
 * the duck is pressed (`down`), and the click `take`s it; a key that clicks the duck reads it then.
 */
export function pressOn(body: () => HTMLElement | null) {
  let pressed: string | null = null;
  return {
    down: () => {
      const b = body();
      pressed = b && selectedIn(b);
    },
    take: () => {
      const text = pressed ?? undefined;
      pressed = null;
      return text;
    },
  };
}

/** Select, in `body`, the line that reads `first` and the `more` lines after it (the scene's selection). False while the line isn't drawn yet. */
export function selectLines(body: HTMLElement, first: string, more: number): boolean {
  const lines = [...body.querySelectorAll<HTMLElement>(".demo-line")];
  const at = lines.findIndex((l) => l.textContent === first);
  if (at < 0) return false;
  const last = lines[Math.min(at + more, lines.length - 1)]!;
  const range = document.createRange();
  range.setStart(lines[at]!, 0);
  range.setEnd(last, last.childNodes.length);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return true;
}

/** The recorded answer for the Stripe lines (the demo's alone: not a gallery state, not a few-shot). */
export const SELECT_EXAMPLE: Example = {
  id: "selection", label: "Lines selected in a running pnpm dev → a Stripe webhook error", screen: "FixCard",
  context: {
    question: null, mediaFiles: [], os: "macOS 15.2", home: HOME, today: "2026-12-09", lastWorkday: "2026-12-08",
    last: { historyId: null, cmd: SELECT_CMD, exit: null, cwd: SHOP, output: [SELECT_ERROR, ...STACK].join("\n"), outputSource: "selection", secondsAgo: 2 },
    project: { name: "shop", scripts: { dev: "next dev", build: "next build" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" },
    git: null,
  },
  lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "const body = await req.text()"})
card = FixCard("Stripe's signature check failed", "Stripe signs the raw request body. The webhook route checks a parsed body, or uses another signing secret, so the signature doesn't match.", [${JSON.stringify(SELECT_ERROR)}], "No signatures found", [where, up], [fix])
where = Fact("Where", "app/api/webhooks/stripe/route.ts:14", true)
up = Fact("pnpm dev", "still running", false, "good")
fix = ActionButton("Copy the raw-body read", "const body = await req.text()", @Run(copy), "primary", copy, null, "Copied")`,
};
