import { EXAMPLES, type Example } from "@wat/library";
import type { Sim, TermLine } from "./sim";

export type Scenario = {
  id: string;
  chip: string;
  /** what "happened" in the terminal before wat was typed */
  setup: (sim: Sim) => { cwd: string; lines: TermLine[] };
  question: string | null;
};

const EADDR = `> new-app@0.1.0 dev
> next dev

Error: listen EADDRINUSE: address already in use :::3000
    at Server.setupListenHandle [as _listen2] (node:net:1908:16)
    at listenInCluster (node:net:1965:12) {
  code: 'EADDRINUSE',
  errno: -48,
  syscall: 'listen',
  address: '::',
  port: 3000
}`;

const out = (text: string, kind: TermLine["kind"] = "out"): TermLine[] => text.split("\n").map((t) => ({ kind, text: t }));

export const SCENARIOS: Scenario[] = [
  {
    id: "port", chip: "Port 3000 is taken", question: null,
    setup: (sim) => {
      const cwd = `${sim.CODE}/new-app`;
      sim.record("h_1765300000000_a1", "npm run dev", cwd, 1, EADDR);
      return { cwd, lines: [{ kind: "cmd", text: "npm run dev" }, ...out(EADDR, "err")] };
    },
  },
  {
    id: "env", chip: "I committed my .env", question: "undo my last commit",
    setup: (sim) => {
      const cwd = `${sim.CODE}/api`;
      const o = "[main 9f2c1ab] ship it\n 3 files changed, 48 insertions(+), 2 deletions(-)\n create mode 100644 .env\n create mode 100644 src/routes/checkout.ts";
      sim.record("h_1765300200000_b2", 'git commit -am "ship it"', cwd, 0, o);
      return { cwd, lines: [{ kind: "cmd", text: 'git add -A && git commit -m "ship it"' }, ...out(o)] };
    },
  },
  { id: "disk", chip: "Disk is full", question: "what's eating my disk", setup: (sim) => ({ cwd: sim.CODE, lines: [{ kind: "cmd", text: "pnpm install" }, { kind: "err", text: "ERR_PNPM_ENOSPC  ENOSPC: no space left on device, write" }] }) },
  {
    id: "home", chip: "Nothing's wrong", question: null,
    setup: (sim) => {
      const cwd = `${sim.CODE}/docs`;
      sim.record("h_1765300500000_d4", "git status", cwd, 0, "On branch main\nnothing to commit, working tree clean");
      return { cwd, lines: [{ kind: "cmd", text: "git status" }, ...out("On branch main\nnothing to commit, working tree clean")] };
    },
  },
  { id: "standup", chip: "What did I do yesterday", question: "what did I do yesterday", setup: (sim) => ({ cwd: sim.CODE, lines: [] }) },
  { id: "branches", chip: "Which branches can I delete", question: "which branches can I delete", setup: (sim) => ({ cwd: `${sim.CODE}/api`, lines: [] }) },
  { id: "gif", chip: "Make demo.mov a GIF under 10 MB", question: "make demo.mov a gif under 10mb", setup: (sim) => ({ cwd: `${sim.HOME}/Desktop`, lines: [{ kind: "cmd", text: "ls" }, { kind: "out", text: "demo.mov   Screenshot 2026-12-08.png" }] }) },
];

const FALLBACK_CHOOSER = (q: string) => `root = Screen([pick])
pick = Chooser("wat isn't sure what \\"${q.replace(/["\\]/g, "").slice(0, 40)}\\" means here", [a, b, c])
a = Choice("Fix the last error", "Look at the last command that failed and build the screen that fixes it.", "what just went wrong")
b = Choice("Free up disk space", "Find stale node_modules, build output and caches.", "what's eating my disk")
c = Choice("See what's running", "Every port in use, grouped by project.", "what's running")`;

/** Pick the recording to replay when the live model is unavailable. */
export function recordingFor(question: string | null, sim: Sim): { example: Example | null; lang: string } {
  const pick = (id: string) => {
    const example = EXAMPLES.find((e) => e.id === id)!;
    return { example, lang: example.lang };
  };
  if (!question) {
    const h = sim.state.history[sim.state.history.length - 1];
    if (h && h.exit !== 0 && /EADDRINUSE/.test(h.output)) return pick("port");
    return pick("home");
  }
  const q = question.toLowerCase();
  if (/undo|commit|amend|revert|\.env/.test(q)) return pick("env");
  if (/disk|space|storage|node_modules|eating|free up/.test(q)) return pick("disk");
  if (/branch/.test(q)) return pick("branches");
  if (/yesterday|standup|did i do|worked on/.test(q)) return pick("standup");
  if (/gif|\.mov|\.mp4|video|convert/.test(q)) return pick("gif");
  if (/running|port|listening|server/.test(q)) return pick("ports");
  if (/went wrong|error|fix|why/.test(q)) {
    const h = sim.state.history[sim.state.history.length - 1];
    if (h && /EADDRINUSE/.test(h.output)) return pick("port");
  }
  if (/clean/.test(q)) return pick("ambiguous");
  return { example: null, lang: FALLBACK_CHOOSER(question) };
}
