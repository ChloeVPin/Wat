// The terminal page's bridge (src/main/terminal/window.ts): its own shell, the clipboard for copy
// and paste, and opening a web link. Nothing of the panel's: no tools, no model, no settings.
import { contextBridge, ipcRenderer } from "electron";

type Started = { id: string; nonce: string; shell: string; integrated: boolean; platform: string; home: string };
const on = <T extends unknown[]>(channel: string, cb: (...args: T) => void) => {
  const f = (_e: unknown, ...args: unknown[]) => cb(...(args as T));
  ipcRenderer.on(channel, f);
  return () => ipcRenderer.removeListener(channel, f);
};

contextBridge.exposeInMainWorld("watTerm", {
  platform: process.platform,
  start: (size: { cols: number; rows: number }): Promise<Started> => ipcRenderer.invoke("term:start", size),
  write: (id: string, data: string) => ipcRenderer.send("term:write", id, data),
  resize: (id: string, cols: number, rows: number) => ipcRenderer.send("term:resize", id, cols, rows),
  /** the page drew this many characters (the shell is paused while too many wait) */
  ack: (id: string, chars: number) => ipcRenderer.send("term:ack", id, chars),
  onData: (cb: (id: string, chunk: string) => void) => on("term:data", cb),
  onExit: (cb: (id: string, code: number) => void) => on("term:exit", cb),
  onCwd: (cb: (id: string, cwd: string) => void) => on("term:cwd", cb),
  /** a command started or ended (its exit code), from the shell's own marks */
  onCommand: (cb: (id: string, ev: { type: "start" | "end"; id: string; exit: number | null; command: string }) => void) => on("term:command", cb),
  /** how much of the window's right side wat's panel takes */
  onLayout: (cb: (layout: { panel: number }) => void) => on("term:layout", cb),
  readClipboard: (): Promise<string> => ipcRenderer.invoke("term:clipboard:read"),
  writeClipboard: (text: string) => ipcRenderer.send("term:clipboard:write", text),
  /** X11's selection (middle-click paste); nothing elsewhere */
  writeSelection: (text: string) => ipcRenderer.send("term:selection:write", text),
  open: (url: string) => ipcRenderer.send("term:open", url),
});
