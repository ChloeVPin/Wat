// The Full Disk Access note's bridge (src/main/fda-helper.ts): its three buttons and the state it shows.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("fda", {
  notNow: () => ipcRenderer.send("fda:not-now"),
  reopen: () => ipcRenderer.send("fda:reopen"),
  drag: () => ipcRenderer.send("fda:drag"),
  onState: (cb: (state: { side: string; draggable: boolean; status: string }) => void) => {
    ipcRenderer.on("fda:state", (_e, state) => cb(state));
  },
});
