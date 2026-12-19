import { contextBridge, ipcRenderer } from "electron";

type StreamEvent = { type: string; [k: string]: unknown };

// Whether this panel is on screen: main says when it is shown or put away, and again once the page
// has loaded. Heard from here, before the page's own scripts run, so no word of it is missed. Both
// panels start out of sight (created hidden, kept warm).
let shown = false;
const onShown = new Set<(shown: boolean) => void>();
ipcRenderer.on("wat:shown", (_e, on: unknown) => {
  shown = on === true;
  for (const f of onShown) f(shown);
});

contextBridge.exposeInMainWorld("wat", {
  // The panel docked in wat's terminal window (src/main/terminal/window.ts), not the floating one.
  docked: process.argv.includes("--wat-docked"),
  /** whether the panel is on screen, now and each time that changes */
  onShown: (cb: (shown: boolean) => void) => {
    onShown.add(cb);
    cb(shown);
    return () => void onShown.delete(cb);
  },
  tool: (name: string, args: unknown, run?: string) => ipcRenderer.invoke("wat:tool", name, args, run),
  undo: {
    plan: () => ipcRenderer.invoke("wat:undo:plan"),
    run: (id: string) => ipcRenderer.invoke("wat:undo:run", id),
    pass: (id: string) => ipcRenderer.invoke("wat:undo:pass", id),
  },
  // Your turn: what the hook saw in the terminal wat was called from, and the field guide's pledges.
  practice: {
    can: () => ipcRenderer.invoke("wat:practice:can"),
    seen: (since: number) => ipcRenderer.invoke("wat:practice:seen", since),
    pledge: (id: string, on: boolean) => ipcRenderer.invoke("wat:practice:pledge", id, on),
    pass: (id: string) => ipcRenderer.invoke("wat:practice:pass", id),
    typed: (id: string, entryId: string) => ipcRenderer.invoke("wat:practice:typed", id, entryId),
  },
  // `wat if <command>`: the folder the panel was asked from, and the repo it is in (nothing runs)
  whereAsked: () => ipcRenderer.invoke("wat:where"),
  // `wat run this`: the plan for the folder the panel was asked from. This page names a plan and a
  // step; the command a click types into wat's terminal is the main process's own.
  runThis: {
    plan: () => ipcRenderer.invoke("wat:runthis:plan"),
    run: (plan: string, step: string) => ipcRenderer.invoke("wat:runthis:run", plan, step),
    copy: (plan: string, step: string) => ipcRenderer.invoke("wat:runthis:copy", plan, step),
    fix: (plan: string, step: string) => ipcRenderer.invoke("wat:runthis:fix", plan, step),
    onStep: (cb: (ev: unknown) => void) => {
      const f = (_e: unknown, ev: unknown) => cb(ev);
      ipcRenderer.on("wat:runthis:step", f);
      return () => ipcRenderer.removeListener("wat:runthis:step", f);
    },
  },
  // While you were away (src/main/terminal/away-watch.ts): the card, and a row's button. This page names a row, never a tab or a command.
  away: {
    onCard: (cb: (card: unknown) => void) => {
      const f = (_e: unknown, card: unknown) => cb(card);
      ipcRenderer.on("wat:away", f);
      return () => ipcRenderer.removeListener("wat:away", f);
    },
    open: (row: string) => ipcRenderer.invoke("wat:away:open", row),
  },
  // Share cards: the PNG this page drew goes to the main process, which saves it and copies it.
  share: {
    save: (png: Uint8Array) => ipcRenderer.invoke("wat:share:save", png),
    where: () => ipcRenderer.invoke("wat:share:where"),
  },
  // Hand it to your agent: null asks which agent would get it; a text is typed into its input, unsent.
  handoff: (text: string | null) => ipcRenderer.invoke("wat:handoff", text),
  hide: () => ipcRenderer.send("wat:hide"),
  /** a fix on this panel's screen worked: the log entry of the command it fixed */
  fixed: (entryId: string) => ipcRenderer.send("wat:fixed", entryId),
  onAsk: (cb: (req: { question: string | null }) => void) => {
    const f = (_e: unknown, req: { question: string | null }) => cb(req);
    ipcRenderer.on("wat:ask", f);
    return () => ipcRenderer.removeListener("wat:ask", f);
  },
  /** a screen wat draws itself (a port or a pid clicked in wat's terminal): the kind and one number */
  onShow: (cb: (show: unknown) => void) => {
    const f = (_e: unknown, show: unknown) => cb(show);
    ipcRenderer.on("wat:show", f);
    return () => ipcRenderer.removeListener("wat:show", f);
  },
  /** a screen drawn ahead that is no longer wanted: take it off (the docked panel, while hidden) */
  onDrop: (cb: () => void) => {
    const f = () => cb();
    ipcRenderer.on("wat:drop", f);
    return () => ipcRenderer.removeListener("wat:drop", f);
  },
  onSettings: (cb: () => void) => {
    const f = () => cb();
    ipcRenderer.on("wat:settings", f);
    return () => ipcRenderer.removeListener("wat:settings", f);
  },
  onWelcome: (cb: () => void) => {
    const f = () => cb();
    ipcRenderer.on("wat:welcome", f);
    return () => ipcRenderer.removeListener("wat:welcome", f);
  },
  stream: (id: string, question: string | null, cb: (ev: StreamEvent) => void) => {
    const ch = `wat:stream:${id}`;
    const f = (_e: unknown, ev: StreamEvent) => {
      cb(ev);
      if (ev.type === "end") ipcRenderer.removeListener(ch, f);
    };
    ipcRenderer.on(ch, f);
    ipcRenderer.send("wat:stream", id, question);
    return () => ipcRenderer.send("wat:cancel", id);
  },
  // Settings (contract: src/main/ai/README.md). Keys go in through setKey and never come back.
  getProviderState: () => ipcRenderer.invoke("wat:ai:state"),
  listPresets: () => ipcRenderer.invoke("wat:ai:presets"),
  listModels: (target?: unknown) => ipcRenderer.invoke("wat:ai:models", target ?? null),
  setProvider: (provider: unknown) => ipcRenderer.invoke("wat:ai:set-provider", provider),
  setKey: (target: unknown, key: string | null) => ipcRenderer.invoke("wat:ai:set-key", target, key),
  testProvider: () => ipcRenderer.invoke("wat:ai:test"),
  detectAgents: () => ipcRenderer.invoke("wat:ai:agents"),
  // "wat in your terminal" (src/main/command.ts): what it would change, then doing exactly that.
  commandPlan: (shell?: string) => ipcRenderer.invoke("wat:command:plan", shell ?? null),
  installCommand: (shell: string, token: string, parts: unknown) => ipcRenderer.invoke("wat:command:install", shell, token, parts),
  // wat's terminal: its settings (src/main/terminal/prefs.ts). Switches only; the shell is not reachable from here.
  terminalPrefs: () => ipcRenderer.invoke("wat:terminal:prefs"),
  setTerminalPrefs: (patch: unknown) => ipcRenderer.invoke("wat:terminal:set-prefs", patch),
  // How the terminal looks (its presets, what the window can show at once); which other terminals have a config here (by name), and one read when asked.
  terminalLook: () => ipcRenderer.invoke("wat:terminal:look"),
  terminalLooks: () => ipcRenderer.invoke("wat:terminal:looks"),
  terminalLookFrom: (id: string) => ipcRenderer.invoke("wat:terminal:look-from", id),
  // The agent guard (src/main/guard.ts): a risky command an agent wants to run, and the click that answers it.
  guard: {
    current: () => ipcRenderer.invoke("wat:guard:current"),
    answer: (id: string, choice: string) => ipcRenderer.invoke("wat:guard:answer", id, choice),
    onAsk: (cb: (view: unknown) => void) => {
      const f = (_e: unknown, view: unknown) => cb(view);
      ipcRenderer.on("wat:guard", f);
      return () => ipcRenderer.removeListener("wat:guard", f);
    },
    onOver: (cb: (over: unknown) => void) => {
      const f = (_e: unknown, over: unknown) => cb(over);
      ipcRenderer.on("wat:guard:over", f);
      return () => ipcRenderer.removeListener("wat:guard:over", f);
    },
  },
  // "Guard coding agents" (Settings): what the hook would add to an agent's config file (Claude Code's by default), then exactly that.
  guardPlan: (scope?: string, agent?: string) => ipcRenderer.invoke("wat:guard:plan", scope ?? "user", agent ?? "claude"),
  installGuard: (scope: string, token: string, agent?: string) => ipcRenderer.invoke("wat:guard:install", scope, token, agent ?? "claude"),
  uninstallGuard: (scope: string, token: string, agent?: string) => ipcRenderer.invoke("wat:guard:uninstall", scope, token, agent ?? "claude"),
  // The Trash screen's "Open Full Disk Access settings" (src/main/fda-helper.ts). macOS only.
  ...(process.platform === "darwin" ? { openFullDiskAccess: () => ipcRenderer.invoke("wat:fda:open") } : {}),
});
