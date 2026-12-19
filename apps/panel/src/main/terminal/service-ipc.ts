/**
 * The services strip's channel from the terminal page (services.ts keeps the chips). The page
 * names a chip and what it wants, never a command: a chip's button, its peek's last lines, Ask
 * wat about them, or the peek's Restart.
 */
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import type { serviceKeeper, ServiceAction } from "./services";

type Keeper = ReturnType<typeof serviceKeeper>;
const ACTIONS: ReadonlySet<string> = new Set<ServiceAction>(["open", "stop", "restart", "dismiss", "fix"]);
const chipId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 80;

export function serviceIpc(ipc: IpcMain, fromTerminal: (e: IpcMainEvent | IpcMainInvokeEvent) => boolean, keeper: () => Keeper | null) {
  ipc.on("term:service", (e, id: unknown, action: unknown) => {
    if (fromTerminal(e) && chipId(id) && typeof action === "string" && ACTIONS.has(action)) keeper()?.act(id, action as ServiceAction);
  });
  ipc.handle("term:service:peek", (e, id: unknown) => (fromTerminal(e) && chipId(id) ? (keeper()?.peek(id) ?? null) : null));
  ipc.on("term:service:ask", (e, id: unknown) => {
    if (fromTerminal(e) && chipId(id)) keeper()?.ask(id);
  });
  ipc.handle("term:service:restart", async (e, id: unknown) => (fromTerminal(e) && chipId(id) ? ((await keeper()?.restart(id)) ?? "gone") : "gone"));
}
