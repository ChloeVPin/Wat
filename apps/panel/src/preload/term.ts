// The terminal page's bridge (src/main/terminal/window.ts): its own shell, the clipboard for copy
// and paste, the paths of files dropped on it, and opening a web link. Nothing of the panel's: no
// tools, no model, no settings to read or change. Its palette can hand the panel a question, as
// `wat` typed in the tab would, and bring up the panel's Settings page, where nothing changes
// without a click.
import { contextBridge, ipcRenderer, webUtils } from "electron";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string; cwd: string };
type Init = { platform: string; home: string; restore: { titles: string[]; active: number; screens?: (string | null)[] } | null; maxTabs: number; chrome: unknown; look: unknown };
const on = <T extends unknown[]>(channel: string, cb: (...args: T) => void) => {
  const f = (_e: unknown, ...args: unknown[]) => cb(...(args as T));
  ipcRenderer.on(channel, f);
  return () => ipcRenderer.removeListener(channel, f);
};

contextBridge.exposeInMainWorld("watTerm", {
  platform: process.platform,
  /** this page loaded: what it starts with (last launch's tabs, when they are to be reopened) */
  init: (): Promise<Init> => ipcRenderer.invoke("term:init"),
  /** one more shell, for a new tab: a remembered tab (`restore`), in the folder of the tab `like`, or in `cwd` (a tab reopened); `screen`: the old shell whose kept screen it takes over */
  start: (size: { cols: number; rows: number }, opts?: { restore?: number; like?: string; cwd?: string; screen?: string }): Promise<Started> => ipcRenderer.invoke("term:start", size, opts ?? {}),
  /** what a remembered tab's pane last showed (main/terminal/screens.ts), once, as it reopens; null when nothing was kept */
  screen: (id: string): Promise<unknown> => ipcRenderer.invoke("term:screen", id),
  /** the panes' screens, to keep for the next launch (their keys are hidden before anything is written) */
  keepScreens: (list: { id: string; text: string; cols: number; rows: number; at: number }[]) => ipcRenderer.send("term:screens", list),
  /** the same as the page closes: it waits until they are written */
  keepScreensNow: (list: { id: string; text: string; cols: number; rows: number; at: number }[]) => void ipcRenderer.sendSync("term:screens:now", list),
  /** a tab was closed: its shell ends */
  close: (id: string) => ipcRenderer.send("term:close", id),
  /** which tab is in front */
  active: (id: string) => ipcRenderer.send("term:active", id),
  /** the tabs, left to right, with their titles */
  tabs: (list: { id: string; title: string }[]) => ipcRenderer.send("term:tabs", list),
  /** which of these files (as the output named them, from the folder `cwd`) are there */
  linksExist: (cwd: string, paths: string[]): Promise<boolean[]> => ipcRenderer.invoke("term:links:exist", cwd, paths),
  /** a link in the output was clicked: a port or a pid (wat's panel shows who that is), or a file (your editor opens it) */
  link: (id: string, link: { kind: "port"; port: number } | { kind: "pid"; pid: number } | { kind: "path"; cwd: string; path: string; line: number; col: number | null }) => ipcRenderer.send("term:link", id, link),
  /** open wat's panel on a failed command of this terminal (its duck, or the duck's key) */
  openCaught: (commandId: string) => ipcRenderer.send("term:catch:open", commandId),
  /** how far wat is with a caught command's screen */
  onCatch: (cb: (id: string, ev: { id: string; state: "drawing" | "ready" | "idle" | "fixed" }) => void) => on("term:catch", cb),
  /** open wat's panel on what a clone of this terminal runs on its own (its duck, or the duck's key) */
  openClone: (commandId: string) => ipcRenderer.send("term:clone:open", commandId),
  /** a clone that ended well was read: how many things the new folder runs on its own, and whether the duck squeaks */
  onClone: (cb: (id: string, ev: { id: string; says: string; loud: boolean; n: number }) => void) => on("term:clone", cb),
  /** a notification was sent for a command of this terminal that finished while you were elsewhere */
  onAlert: (cb: (id: string, alert: { title: string }) => void) => on("term:alert", cb),
  /** what a program in this tab said about itself (main/agent-taps.ts): waiting on you, done, failed, or null */
  onStatus: (cb: (id: string, status: unknown) => void) => on("term:status", cb),
  /** the tab in front was looked at: what its program finished has been seen */
  statusSeen: (id: string) => ipcRenderer.send("term:status:seen", id),
  /** bring this tab to the front (its finished command's notification was clicked) */
  onFront: (cb: (id: string, keys?: boolean) => void) => on("term:front", cb),
  /** what the tabs have running (dev servers, watchers, containers), whenever that changes */
  onServices: (cb: (chips: unknown[]) => void) => on("term:services", cb),
  /** a button on a service's chip: wat names nothing but the chip and the button */
  service: (id: string, action: "open" | "stop" | "restart" | "dismiss" | "fix") => ipcRenderer.send("term:service", id, action),
  /** a server's peek: its last lines, read from its tab's log; this reads and types nothing */
  servicePeek: (id: string): Promise<unknown> => ipcRenderer.invoke("term:service:peek", id),
  /** its peek's Ask wat: the panel opens on those lines, as on a selection of them */
  serviceAsk: (id: string) => ipcRenderer.send("term:service:ask", id),
  /** its peek's Restart: Ctrl+C to its tab if it still runs, then its own command, once at a prompt */
  serviceRestart: (id: string): Promise<string> => ipcRenderer.invoke("term:service:restart", id),
  /** the palette (Cmd+P / Ctrl+Shift+P): the questions asked lately, listed after wat's own commands */
  recent: (): Promise<string[]> => ipcRenderer.invoke("term:palette:recent"),
  /** a line of the palette: the panel asks what `wat <question>` typed in this tab would (null: `wat` on its own); nothing is typed */
  ask: (id: string, question: string | null) => ipcRenderer.send("term:palette:ask", id, question),
  /** lines selected in a pane, asked about: the panel opens on them */
  askAbout: (id: string, text: string, cwd: string) => ipcRenderer.send("term:ask:selection", id, text, cwd),
  /** the palette's Settings line: Settings opens beside the terminal */
  settings: () => ipcRenderer.send("term:palette:settings"),
  /** a right-click on a pane: the system's own menu for it (main/terminal/menu-ipc.ts); Copy needs something selected, Ask something to ask about */
  menu: (n: number, state: { selection: boolean; about: boolean }) => ipcRenderer.send("term:menu", n, state),
  /** the line picked in the menu `n` */
  onMenu: (cb: (n: number, action: string) => void) => on("term:menu:pick", cb),
  /** a key the app's menu would otherwise take (macOS: Cmd+W closes a tab) */
  onKey: (cb: (key: string) => void) => on("term:key", cb),
  write: (id: string, data: string) => ipcRenderer.send("term:write", id, data),
  resize: (id: string, cols: number, rows: number) => ipcRenderer.send("term:resize", id, cols, rows),
  /** the page drew this many characters (the shell is paused while too many wait) */
  ack: (id: string, chars: number) => ipcRenderer.send("term:ack", id, chars),
  onData: (cb: (id: string, chunk: string) => void) => on("term:data", cb),
  onExit: (cb: (id: string, code: number) => void) => on("term:exit", cb),
  onCwd: (cb: (id: string, cwd: string) => void) => on("term:cwd", cb),
  /** a command started or ended (its exit code), from the shell's own marks */
  onCommand: (cb: (id: string, ev: { type: "start" | "end"; id: string; exit: number | null; command: string; caught?: boolean; errorLine?: string }) => void) => on("term:command", cb),
  /** how much of the window's right side wat's panel takes, and how long its view slides in or out for */
  onLayout: (cb: (layout: { panel: number; slideIn?: number; slideOut?: number }) => void) => on("term:layout", cb),
  /** the window's frame: whose buttons sit where, and whether it is full screen */
  onChrome: (cb: (chrome: unknown) => void) => on("term:chrome", cb),
  /** how the terminal looks (Settings): colours, font, cursor, how see-through */
  onLook: (cb: (look: unknown) => void) => on("term:look", cb),
  /** "wat 0.1.7 is out" (main/update.ts): the note for the top band, or null, now and whenever it changes */
  update: (): Promise<unknown> => ipcRenderer.invoke("term:update:get"),
  onUpdate: (cb: (note: unknown) => void) => on("term:update", cb),
  /** the note's ×: that version is not mentioned again */
  dismissUpdate: (version: string) => ipcRenderer.send("term:update:dismiss", version),
  /** how high the bar along the top is now (macOS keeps its traffic lights centred on it) */
  bar: (height: number) => ipcRenderer.send("term:bar", height),
  readClipboard: (): Promise<string> => ipcRenderer.invoke("term:clipboard:read"),
  writeClipboard: (text: string) => ipcRenderer.send("term:clipboard:write", text),
  /** the clipboard holds a picture and no text: it is saved under ~/.wat/pastes and this is its path (null: no picture) */
  pastePicture: (): Promise<string | null> => ipcRenderer.invoke("term:clipboard:picture"),
  /** where a file dropped on the terminal is on disk ("" for one that is not a file, such as a picture dragged out of a web page) */
  pathOf: (file: File): string => webUtils.getPathForFile(file),
  /** X11's selection (middle-click paste); nothing elsewhere */
  writeSelection: (text: string) => ipcRenderer.send("term:selection:write", text),
  open: (url: string) => ipcRenderer.send("term:open", url),
});
