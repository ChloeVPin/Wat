import { contextBridge, ipcRenderer } from "electron";

type StreamEvent = { type: string; [k: string]: unknown };

contextBridge.exposeInMainWorld("wat", {
  tool: (name: string, args: unknown) => ipcRenderer.invoke("wat:tool", name, args),
  undo: () => ipcRenderer.invoke("wat:undo"),
  hide: () => ipcRenderer.send("wat:hide"),
  onAsk: (cb: (req: { question: string | null }) => void) => {
    const f = (_e: unknown, req: { question: string | null }) => cb(req);
    ipcRenderer.on("wat:ask", f);
    return () => ipcRenderer.removeListener("wat:ask", f);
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
});
