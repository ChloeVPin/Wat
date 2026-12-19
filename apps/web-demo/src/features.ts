/**
 * What wat 0.1.2, 0.1.3 and 0.1.4 added, as the demo page plays it: all of it fixed data on the demo
 * machine. No command here runs anywhere; the agents, the clone and the servers are lines in a fake
 * terminal.
 */
import type { Example } from "@wat/library";
import type { RunThisView } from "@wat/library/host";
import { planRun } from "@wat/tools/runthis";
import type { ShareInput } from "@wat/tools/sharecard";
import type { TermLine } from "./sim";

export type Feature = { id: "catch" | "link" | "guard" | "runthis" | "crash" | "share" | "draw-git" | "what-if" | "codex" | "knows" | "live" | "agents" | "agent-key" | "clone" | "changed" | "tap" | "drop" | "split" | "reopen" | "welcome" | "select" | "away" | "handoff" | "peek"; chip: string; hint: string };
export const FEATURES: Feature[] = [
  { id: "catch", chip: "A dev server fails", hint: "wat caught it: a red stroke and a duck beside npm run dev. Click the duck, or press {fix}, for the fix." },
  { id: "link", chip: "Click a port in the output", hint: "Ports, pids and file:line in the output are links. Click localhost:5173 to see who holds it." },
  { id: "guard", chip: "Claude Code force-pushes", hint: "A coding agent asked to run something risky. wat shows what it would drop: keep those commits on a branch first, deny it, or allow it once." },
  { id: "runthis", chip: "Run a fresh clone", hint: "wat run this read the project's own files. Each step is typed into the terminal on your click." },
  { id: "crash", chip: "A service crashes", hint: "api crashed and its chip turned red. Click the duck on the chip for the fix, then Restart." },
  { id: "share", chip: "Share a fix", hint: "A card of a fix that worked, drawn here. Saving it downloads the PNG; nothing is uploaded." },
];

/** 0.1.3's, shown once it is released (or with ?next): landing/release.ts. */
export const FEATURES_0_1_3: Feature[] = [
  { id: "draw-git", chip: "Draw my git", hint: "Your 2 commits and origin's 3 new ones, either side of where they split. Point at the button to see what the pull would do before you click it." },
  { id: "what-if", chip: "wat if git push --force", hint: "What the command would do here, read before anything runs: origin's 3 new commits would go. The one button copies wat's version." },
  { id: "codex", chip: "Codex resets your work", hint: "The guard asks about Codex, Copilot CLI, Gemini CLI and Cursor too. Codex wants to throw away a commit and the changes to 3 files: stash them first, deny it, or allow it once." },
  { id: "knows", chip: "How wat knows", hint: "Click How wat knows, under the screen (or press w in the panel). Then click any part of the screen, like the pid: you see which read on the demo machine found it, when, and Read again." },
  { id: "live", chip: "A screen that updates itself", hint: "old-landing holds port 3000 in a tab of its own. A few seconds after the fix is drawn, it is stopped there, not from wat. Watch the card." },
];

/** 0.1.4's, shown once it is released (or with ?next). */
export const FEATURES_0_1_4: Feature[] = [
  { id: "agents", chip: "Show me my agents", hint: "Claude Code, Codex and Gemini CLI are at work in three tabs. One screen shows each of them: its folder, branch, uncommitted files and the port it serves. The red line joins the two changing the same file. Every button asks first." },
  { id: "agent-key", chip: "A key in an agent's settings", hint: "Claude Code saved two keys in api. The GitHub token is in a pushed commit: replace it at GitHub. The Anthropic key is in a file git doesn't ignore: take it out of the file ({undo} puts it back), or add the file to .gitignore." },
];

/** 0.1.5's chip: shown with SHOW_0_1_5 (landing/release.ts). */
export const FEATURES_0_1_5: Feature[] = [
  { id: "clone", chip: "Clone a stranger's repo", hint: "A made-up repo, built like the ones AI Hulud committed to on Dec 7: hooks in two agents' settings, an editor task and a Cursor rule, all running one packed script. The duck looked inside as the clone ended, before anything ran. Click it, or press {fix}, to see what runs." },
];

/** 0.1.6's chip: shown with SHOW_0_1_6 (landing/release.ts). */
export const FEATURES_0_1_6: Feature[] = [
  { id: "changed", chip: "Claude Code finishes a job", hint: "Claude Code says the flaky test is fixed. As it quit, the duck read the 6 files it changed: 3 are worth a look. Click it, or press {fix}." },
  { id: "tap", chip: "Claude Code has a question", hint: "Claude Code asked something in the api tab while you were here. The duck on that tab says so, and the app sends one notification. Click the tab to answer it." },
  { id: "drop", chip: "Drop a screenshot on it", hint: "A screenshot dropped on the terminal is typed at the prompt as its path, one word with its spaces escaped, ready for an agent to read. Nothing runs until you press Enter. Drop a file of yours, or paste a picture: the page reads only the file's name and uploads nothing." },
  { id: "split", chip: "Split a tab", hint: "The docs tab is in two halves now: its dev server on the left, and a new shell in the same folder on the right, with the keys. In the app that's {split}, or Split right in the palette." },
  { id: "reopen", chip: "Close a tab by mistake", hint: "The api tab just closed. Open the palette ({palette}) and pick Reopen closed tab: it comes back in ~/code/api with its last lines dimmed above a new prompt." },
  { id: "welcome", chip: "wat's first run", hint: "What you see the first time wat opens, before Settings: the terminal's colours, your kitty settings, and the guard for the coding agents on this machine. A click changes the terminal here and saves nothing." },
];

/** 0.1.7's chip: shown with SHOW_0_1_7 (landing/release.ts). */
export const FEATURES_0_1_7: Feature[] = [
  { id: "select", chip: "Ask about what you selected", hint: "pnpm dev is still running, and a Stripe webhook failed in it. Those lines are selected: click the duck up top, or press {fix}, and wat reads only them. The server keeps running. In the app, right-click them for Ask wat about this." },
];

/** 0.1.8's chips: shown with SHOW_0_1_8 (landing/release.ts). While you were away ("away"), Hand it to your agent ("handoff"), a dev server up close ("peek"). */
export const FEATURES_0_1_8: Feature[] = [
  { id: "away", chip: "Back from a break", hint: "You were away 42 minutes. Back at wat, one card beside the terminal says what happened there, with what needs you on top. Each button takes you to it: try Open the fix." },
  { id: "handoff", chip: "Hand it to Claude Code", hint: "pnpm build failed on a type error in the web tab, and Claude Code is still open in the shop tab. Click the duck, or press {fix}, and Hand to Claude Code is under wat's fix. It types the problem into Claude Code's input, where it waits for your Enter." },
  { id: "peek", chip: "A dev server keeps crashing", hint: "notes' dev server crashes as it starts, and its dev script starts it again each time. Watch its chip below: after the third time in a minute, it says so." },
];

/** What Claude Code asked in api (the tab's tooltip, as the app words it). */
export const TAP_SAYS = "Claude Code has a question: Keep the old /v1 webhook route, or remove it?";
/* ── Claude Code in api, partway through a job, asking before it goes on ── */
export const TAP_LINES: TermLine[] = [
  { kind: "cmd", text: "claude" },
  { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> move the webhooks to /v2" },
  { kind: "out", text: "" },
  { kind: "out", text: "● Moved the handlers and their tests to /v2." },
  { kind: "out", text: "" },
  { kind: "out", text: "  Keep the old /v1 webhook route, or remove it?" },
  { kind: "out", text: "  ❯ 1. Keep it, and log a warning" },
  { kind: "out", text: "    2. Remove it" },
];

/* ── Claude Code in api, asked to fix the flaky webhook test, as it quits ── */
export const CHANGED_LINES: TermLine[] = [
  { kind: "cmd", text: "claude" },
  { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> the webhook test is flaky, fix it" },
  { kind: "out", text: "" },
  { kind: "out", text: "● Added a retry around the signature check, with a test." },
  { kind: "out", text: "● The webhook tests pass now." },
  { kind: "out", text: "" },
  { kind: "out", text: "> /exit" },
];

const HOME = "/Users/sam";
const out = (text: string, kind: TermLine["kind"] = "out"): TermLine[] => text.split("\n").map((t) => ({ kind, text: t }));

/* ── a port, a pid and a file:line in ordinary output ── */
export const LINK_LINES: TermLine[] = [
  { kind: "cmd", text: "npm run lint" },
  ...out("> new-app@0.1.0 lint\n> next lint", "dim"),
  ...out("\nsrc/app/page.tsx:12:7  Warning: 'total' is assigned a value but never used.\n\n1 warning. The docs preview is still up on localhost:5173 (pid 61904)."),
];

/* ── the tab a docs server has been running in since the morning ── */
export const DOCS_LINES: TermLine[] = [{ kind: "cmd", text: "pnpm dev" }, ...out("> docs@2.3.0 dev\n> vite", "dim"), { kind: "out", text: "" }, { kind: "ok", text: "  VITE v7.0.4  ready in 412 ms" }, { kind: "out", text: "  Local:   http://localhost:5173/" }];

/* ── reopen a closed tab: what the api tab showed before it closed ── */
export const REOPEN_LINES: TermLine[] = [
  { kind: "cmd", text: "pnpm test" },
  { kind: "out", text: " ✓ src/webhooks.test.ts (12 tests) 412ms" },
  { kind: "out", text: " ✓ src/billing.test.ts (8 tests) 198ms" },
  { kind: "ok", text: " Test Files  2 passed (2)" },
  { kind: "out", text: "      Tests  20 passed (20)" },
  { kind: "cmd", text: "git log --oneline -2" },
  { kind: "out", text: "a41c9e2 Retry the webhook once before failing" },
  { kind: "out", text: "7d03b11 Bill in the customer's currency" },
];

/* ── the agent guard: Claude Code, in a tab of its own, about to force-push ── */
export const AGENT_LINES: TermLine[] = [
  { kind: "cmd", text: "claude" },
  { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> squash the last two commits and push" },
  { kind: "out", text: "" },
  { kind: "out", text: "● Squashed “Cart total” and “Fix typo” into one commit." },
  { kind: "out", text: "● Bash(git push --force origin main)" },
  { kind: "dim", text: "  ↳ waiting: wat is asking you first" },
];
export const AGENT_AFTER: Record<"allow" | "deny" | "safe" | "closed", TermLine[]> = {
  allow: [
    { kind: "out", text: "  ↳ To github.com:sam/shop.git" },
    { kind: "out", text: "     + 9f3c2ab...c0ffee1 main -> main (forced update)" },
    { kind: "out", text: "● Pushed. origin/main now matches this branch." },
    { kind: "dim", text: "(allowed once: the 2 commits that were only on origin are gone)" },
  ],
  deny: [
    { kind: "err", text: "  ↳ Denied by wat: the person said no to git push --force origin main" },
    { kind: "out", text: "● I won't force-push. Your squash is committed here; origin is as it was." },
  ],
  safe: [
    { kind: "dim", text: "  ↳ wat: not that one. Run git branch kept/main-9f3c2ab origin/main && git push --force-with-lease origin main instead" },
    { kind: "out", text: "● Bash(git branch kept/main-9f3c2ab origin/main && git push --force-with-lease origin main)" },
    { kind: "out", text: "  ↳ To github.com:sam/shop.git" },
    { kind: "out", text: "     + 9f3c2ab...c0ffee1 main -> main (forced update)" },
    { kind: "out", text: "● Pushed. The 2 commits that were only on origin are on a branch here, kept/main-9f3c2ab." },
  ],
  closed: [{ kind: "dim", text: "  ↳ wat's panel was put away: Claude Code asks in its own prompt instead (the demo stops here)" }],
};

/* ── 0.1.4: three coding agents, each in a tab of its own (simulated: nothing runs) ── */
export type AgentTab = { id: string; pid: number; cwd: string; busy: string; lines: TermLine[] };
export const AGENT_TABS: AgentTab[] = [
  {
    id: "agent-claude", pid: 52114, cwd: "~/code/api", busy: "claude",
    lines: [
      { kind: "cmd", text: "claude" },
      { kind: "dim", text: "Claude Code (simulated: no agent is running here)" },
      { kind: "out", text: "" },
      { kind: "out", text: "> add a checkout route, and refresh the session before it charges" },
      { kind: "out", text: "" },
      { kind: "out", text: "● Update(src/auth/session.ts)" },
      { kind: "out", text: "● Update(src/routes/checkout.ts)" },
      { kind: "dim", text: "  ↳ npm run dev is serving on localhost:8787" },
    ],
  },
  {
    id: "agent-codex", pid: 58830, cwd: "~/code/api-auth", busy: "codex",
    lines: [
      { kind: "cmd", text: "codex" },
      { kind: "dim", text: "Codex (simulated: no agent is running here)" },
      { kind: "out", text: "" },
      { kind: "out", text: "> sessions expire mid-checkout, make the refresh retry on a 401" },
      { kind: "out", text: "" },
      { kind: "out", text: "• Edited src/auth/session.ts (+18 -6)" },
      { kind: "out", text: "• Edited src/auth/tokens.ts (+9 -2)" },
      { kind: "out", text: "• Writing test/auth.test.ts" },
    ],
  },
  {
    id: "agent-gemini", pid: 61377, cwd: "~/code/landing", busy: "gemini",
    lines: [
      { kind: "cmd", text: "gemini" },
      { kind: "dim", text: "Gemini CLI (simulated: no agent is running here)" },
      { kind: "out", text: "" },
      { kind: "out", text: "> make the hero copy shorter" },
      { kind: "out", text: "" },
      { kind: "out", text: "✦ Edited app/page.tsx" },
    ],
  },
];

/* ── 0.1.3: your git, drawn, and wat if: the api repo two commits ahead of origin and three behind ── */
export const DIVERGED_OUT = "On branch main\nYour branch and 'origin/main' have diverged,\nand have 2 and 3 different commits each, respectively.\n  (use \"git pull\" if you want to integrate the remote branch with yours)\n\nnothing to commit, working tree clean";
export const DIVERGED_LINES: TermLine[] = [{ kind: "cmd", text: "git status" }, ...out(DIVERGED_OUT)];

/* ── 0.1.3: the guard for another agent: Codex, about to throw work away ── */
export const CODEX_LINES: TermLine[] = [
  { kind: "cmd", text: "codex" },
  { kind: "dim", text: "Codex (simulated: no agent is running here)" },
  { kind: "out", text: "" },
  { kind: "out", text: "> the Cart total commit broke checkout, get rid of it" },
  { kind: "out", text: "" },
  { kind: "out", text: "• Going back to the commit before it." },
  { kind: "out", text: "• Running git reset --hard HEAD~1" },
  { kind: "dim", text: "  ↳ waiting: wat is asking you first" },
];
/** What Codex does after each answer. Codex gets no allow from wat (it doesn't support one yet), and no answer at all is no decision: its own approval settings decide. */
export const CODEX_AFTER: Record<"allow" | "deny" | "safe" | "closed", TermLine[]> = {
  allow: [
    { kind: "dim", text: "  ↳ wat let it through; Codex's own approval settings decide (on the demo machine they let it run)" },
    { kind: "out", text: "  ↳ HEAD is now at 7a1e04b Checkout copy" },
    { kind: "out", text: "• Done. The Cart total commit is off main." },
    { kind: "dim", text: "(allowed once: the changes to src/cart.ts, src/checkout.ts and README.md are gone)" },
  ],
  deny: [
    { kind: "err", text: "  ↳ Denied by wat: the person said no to git reset --hard HEAD~1" },
    { kind: "out", text: "• I won't reset. The commit and your changes are as they were." },
  ],
  safe: [
    { kind: "dim", text: "  ↳ wat: not that one. Run git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1 instead" },
    { kind: "out", text: "• Running git stash push -m 'wat: before reset --hard' && git reset --hard HEAD~1" },
    { kind: "out", text: "  ↳ Saved working directory and index state On main: wat: before reset --hard" },
    { kind: "out", text: "  ↳ HEAD is now at 7a1e04b Checkout copy" },
    { kind: "out", text: "• Done. Your changes to 3 files are in a stash: git stash pop brings them back." },
  ],
  closed: [{ kind: "dim", text: "  ↳ wat's panel was put away: Codex decides by its own approval settings (the demo stops here)" }],
};

/* ── 0.1.3: a screen that updates itself: the old landing page's server, up for days in a tab of its own ── */
export const LANDING_LINES: TermLine[] = [
  { kind: "cmd", text: "npm run dev" },
  ...out("> old-landing@0.3.0 dev\n> next dev", "dim"),
  { kind: "out", text: "" },
  { kind: "out", text: "   ▲ Next.js 15.0.3" },
  { kind: "out", text: "   - Local:        http://localhost:3000" },
  { kind: "ok", text: " ✓ Ready in 1.9s" },
];

/* ── wat run this, in a clone made a moment ago ── */
export const CLONE_LINES: TermLine[] = [{ kind: "cmd", text: "git clone git@github.com:sam/storefront.git && cd storefront" }, ...out("Cloning into 'storefront'...\nReceiving objects: 100% (412/412), 1.08 MiB | 6.20 MiB/s, done.")];
export function runThisPlan(n: number): RunThisView {
  const plan = planRun(
    {
      ".nvmrc": "22\n",
      "package.json": JSON.stringify({ name: "storefront", packageManager: "pnpm@9.15.0", scripts: { dev: "next dev", setup: "node scripts/setup.js" }, dependencies: { next: "16.1.0" } }),
      ".env.example": "DATABASE_URL=\nSTRIPE_SECRET_KEY=\nNEXT_PUBLIC_URL=\n",
    },
    { dir: `${HOME}/code/storefront`, node: "22.11.0", programs: ["nvm", "pnpm"], present: ["pnpm-lock.yaml"] },
  );
  return { id: `rt_${n}`, name: plan.name, where: "~/code/storefront", stack: plan.stack, read: plan.read, steps: plan.steps, notes: plan.notes, canType: true };
}
/** What a step's command "prints" in the fake terminal, and how long it "takes". */
export function stepOutput(kind: string, port: number): { lines: TermLine[]; ms: number } {
  if (kind === "install") return { ms: 1500, lines: out("Lockfile is up to date, resolution step is skipped\nPackages: +312\nProgress: resolved 312, reused 312, downloaded 0, added 312, done\nDone in 4.1s") };
  if (kind === "env") return { ms: 500, lines: [] };
  if (kind === "setup") return { ms: 1200, lines: [...out("> storefront@0.1.0 setup\n> node scripts/setup.js", "dim"), { kind: "out", text: "" }, { kind: "out", text: "Seeded 24 products into storefront.db" }] };
  if (kind === "dev")
    return {
      ms: 1300,
      lines: [...out("> storefront@0.1.0 dev\n> next dev", "dim"), { kind: "out", text: "" }, ...(port !== 3000 ? [{ kind: "dim" as const, text: ` ⚠ Port 3000 is in use, using ${port} instead.` }] : []), { kind: "ok", text: "  ▲ Next.js 16.1.0" }, { kind: "out", text: `  - Local:  http://localhost:${port}` }, { kind: "ok", text: "  ✓ Ready in 1.4s" }],
    };
  return { ms: 700, lines: [] };
}

/* ── a server that was up, and then wasn't ── */
export const CRASH_CMD = "pnpm dev";
export const CRASH_OUT = "Error: Cannot find module 'ioredis'\nRequire stack:\n- /Users/sam/code/api/src/queue.ts\n- /Users/sam/code/api/src/server.ts\n    at Function._resolveFilename (node:internal/modules/cjs/loader:1249:15) {\n  code: 'MODULE_NOT_FOUND'\n}\n\nNode.js v22.11.0";
const API_UP: TermLine[] = [...out("> api@1.4.0 dev\n> tsx watch src/server.ts", "dim"), { kind: "out", text: "" }, { kind: "ok", text: "api listening on http://localhost:8787" }];
export const CRASH_LINES: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...API_UP, { kind: "dim", text: "[tsx] change in src/queue.ts, restarting" }, ...out(CRASH_OUT, "err")];
export const RESTART_UP: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...API_UP];
export const RESTART_DOWN: TermLine[] = [{ kind: "cmd", text: CRASH_CMD }, ...out("> api@1.4.0 dev\n> tsx watch src/server.ts\n", "dim"), ...out(CRASH_OUT, "err")];

/** The recorded fix for that crash (the demo's alone: not a gallery state, not a few-shot). */
export const CRASH_EXAMPLE: Example = {
  id: "crash", label: "pnpm dev → the server crashed: Cannot find module", screen: "FixCard",
  context: {
    question: null, mediaFiles: [], os: "macOS 15.2", home: HOME, today: "2026-12-09", lastWorkday: "2026-12-08",
    last: { historyId: "h_1765302500000_s1", cmd: CRASH_CMD, exit: 1, cwd: `${HOME}/code/api`, output: CRASH_OUT, outputSource: "tmux", secondsAgo: 4 },
    project: { name: "api", scripts: { dev: "tsx watch src/server.ts" }, enginesNode: null, nodeVersion: "v22.11.0", packageManager: "pnpm" },
    git: null,
  },
  lang: `root = Screen([card])
add = Mutation("package_add", {cwd: "/Users/sam/code/api", names: ["ioredis"]})
card = FixCard("ioredis isn't installed", "The api server restarted after src/queue.ts changed. That file now loads ioredis, and api doesn't list it in package.json.", ["Error: Cannot find module 'ioredis'"], "Cannot find module", null, [fix], "missing-module")
fix = ActionButton("Add ioredis", "pnpm add ioredis", @Run(add), "primary", add, "Add ioredis to api with pnpm?", "Added ioredis")`,
};

/* ── a share card, of the fix the page opens with ── */
export const SHARE_CARD: ShareInput = { kind: "fixed", problem: "Port 3000 is taken", error: "Error: listen EADDRINUSE: address already in use :::3000", fixed: "Stopped old-landing, npm run dev is running", command: "kill 48211 && npm run dev", home: HOME };
