/**
 * Hand it to your agent (0.1.8), as the demo page plays it: Claude Code added a quantity picker in
 * shop, and now `pnpm build` fails in its web app on a type error. Claude Code is still open in the
 * shop tab. Under wat's fix is "Hand to Claude Code": a click draws the problem into Claude Code's
 * input there and brings that tab to the front. Nothing is sent: in the app, Enter in that tab is
 * what sends it (apps/panel/src/main/terminal/handoff-ipc.ts types it, never with an Enter).
 */
import type { Example } from "@wat/library";
import type { HandoffBridge } from "@wat/library/host";
import { agentName, agentOf } from "@wat/tools/agents";
import { forInput } from "@wat/tools/handoff";
import type { TermLine } from "./sim";
import type { Line } from "./term";

const HOME = "/Users/sam";
/** The folder the build fails in, and the one Claude Code works in (around it). */
export const HANDOFF_WEB = `${HOME}/code/shop/apps/web`;
export const HANDOFF_CMD = "pnpm build";

const CODE = ["  40 |   const qty = searchParams.get(\"qty\") ?? \"1\";", "  41 |   const cart = await getCart(user.id);", "> 42 |   const total = cartTotal(cart, qty);", `     | ${" ".repeat(31)}^`, "  43 |   return <Checkout cart={cart} total={total} />;"];
const TYPE_ERROR = "Type error: Argument of type 'string' is not assignable to parameter of type 'number'.";

/** `pnpm build` in apps/web, as it fails. */
export const HANDOFF_BUILD: TermLine[] = [
  { kind: "cmd", text: HANDOFF_CMD },
  { kind: "dim", text: "> web@0.3.0 build" },
  { kind: "dim", text: "> next build" },
  { kind: "out", text: "" },
  { kind: "ok", text: "  ▲ Next.js 16.1.0" },
  { kind: "out", text: "   Creating an optimized production build ..." },
  { kind: "ok", text: " ✓ Compiled successfully in 4.2s" },
  { kind: "out", text: "   Linting and checking validity of types ..." },
  { kind: "err", text: "Failed to compile." },
  { kind: "out", text: "" },
  { kind: "err", text: "./app/checkout/page.tsx:42:32" },
  { kind: "err", text: TYPE_ERROR },
  { kind: "out", text: "" },
  ...CODE.map((text) => ({ kind: "out" as const, text })),
  { kind: "err", text: "Next.js build worker exited with code: 1 and signal: null" },
  { kind: "err", text: " ELIFECYCLE  Command failed with exit code 1." },
];
/** What the shell hook keeps of it: the output, for what wat sends the model. */
export const HANDOFF_OUT = HANDOFF_BUILD.slice(1).map((l) => l.text).join("\n");

/* ── Claude Code in shop, done with the picker and waiting at its input ── */
const RULE = "─".repeat(40);
const EMPTY = ["> "];
/** Claude Code's input box with `text` in it (the empty box with none). */
function inputBox(text: string | null): TermLine[] {
  const typed = text ? text.split("\n").map((l, i) => (i ? `  ${l}` : `> ${l}`)) : EMPTY;
  return [{ kind: "dim", text: RULE }, ...typed.map((t) => ({ kind: "out" as const, text: t })), { kind: "dim", text: RULE }, { kind: "dim", text: "  ? for shortcuts" }];
}
export const HANDOFF_AGENT: TermLine[] = [
  { kind: "cmd", text: "claude" },
  { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> add a quantity picker to checkout" },
  { kind: "out", text: "" },
  { kind: "out", text: "● Added a quantity picker to the checkout page, read from ?qty." },
  { kind: "out", text: "" },
  ...inputBox(null),
];

let typedN = 0;
/** A tab's lines with `text` in its agent's input: the box at the end filled in, or a box added under the lines. */
export function typedInto(lines: Line[], text: string): Line[] {
  const end = lines.length - 1;
  const top = lines.findLastIndex((l, i) => l.text === RULE && i < end - 1);
  const rest = top >= 0 && lines[end]?.text === "  ? for shortcuts" ? lines.slice(0, top) : lines;
  return [...rest, ...inputBox(text).map((l) => ({ ...l, key: `hand${++typedN}` }))];
}

const inside = (dir: string, parent: string) => !!dir && !!parent && (dir === parent || dir.startsWith(`${parent.replace(/\/+$/, "")}/`));
const tabName = (cwd: string) => cwd.split("/").filter(Boolean).pop() ?? "~";

/**
 * The demo's side of the panel's hand-off: the agent is read from what each tab runs, as the app
 * reads it, the one in or around the folder wat was asked from first. A hand-off draws the prompt,
 * as the agent would get it, into that tab's input; on a phone the panel steps aside to show it.
 */
export function handoffHost(h: {
  tabs: () => { id: string; cwd: string; busy: string | null }[];
  asked: () => string;
  patch: (id: string, fn: (t: { lines: Line[] }) => { lines: Line[] }) => void;
  front: (id: string) => void;
  hint: (text: string) => void;
  hide: () => void;
}): HandoffBridge {
  const find = () => {
    const tabs = h.tabs();
    const from = tabs.find((t) => t.id === h.asked())?.cwd ?? "";
    const agents = tabs.flatMap((t) => {
      const id = t.busy ? agentOf(t.busy) : null;
      return id ? [{ id: t.id, agent: agentName(id), cwd: t.cwd }] : [];
    });
    return agents.find((a) => inside(from, a.cwd) || inside(a.cwd, from)) ?? agents.at(-1) ?? null;
  };
  return {
    agent: async () => {
      const a = find();
      return a && { agent: a.agent, tab: tabName(a.cwd) };
    },
    hand: async (text) => {
      const a = find();
      if (!a) return { ok: false, reason: "No coding agent is running in a tab now." };
      const tab = tabName(a.cwd);
      h.patch(a.id, (t) => ({ lines: typedInto(t.lines, forInput(text)) }));
      h.front(a.id);
      h.hint(`It's in ${a.agent}'s input in the ${tab} tab, and nothing has been sent. In the app, Enter in that tab sends it. With no agent in a tab, the same button copies it for the one you use.`);
      if (window.matchMedia("(max-width: 860px)").matches) h.hide();
      return { ok: true, agent: a.agent, tab };
    },
  };
}

/** The recorded answer for the type error (the demo's alone: not a gallery state, not a few-shot). */
export const HANDOFF_EXAMPLE: Example = {
  id: "handoff-type-error", label: "pnpm build in shop/apps/web → a type error at checkout", screen: "FixCard",
  context: {
    question: null, mediaFiles: [], os: "macOS 15.2", home: HOME, today: "2026-12-09", lastWorkday: "2026-12-08",
    last: { historyId: "h_1765301500000_h1", cmd: HANDOFF_CMD, exit: 1, cwd: HANDOFF_WEB, output: HANDOFF_OUT, outputSource: "tmux", secondsAgo: 3 },
    project: null,
    git: null,
  },
  lang: `root = Screen([card])
copy = Mutation("clipboard_copy", {text: "const total = cartTotal(cart, Number(qty))"})
card = FixCard("The quantity is a string", "searchParams.get() gives a string, and cartTotal() takes the quantity as a number. The new picker passes it straight through.", ["./app/checkout/page.tsx:42:32", ${JSON.stringify(TYPE_ERROR)}], "Type error", [where], [fix])
where = Fact("Where", "app/checkout/page.tsx:42", true)
fix = ActionButton("Copy the line with Number(qty)", "const total = cartTotal(cart, Number(qty))", @Run(copy), "primary", copy, null, "Copied")`,
};
