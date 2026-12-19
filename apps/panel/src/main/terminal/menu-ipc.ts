/**
 * The terminal's right-click menu (menu.ts has its lines): the terminal's page asks for it, it is
 * built here as the system's own menu over the window, and the line picked is told back to the
 * page, which acts on the pane that was right-clicked. The page names its ask with a number of its
 * own, and says whether something is selected and whether there is anything to ask wat about;
 * nothing else comes from it (what is asked about stays in the page until a line is picked).
 */
import { ipcMain, Menu, type BrowserWindow, type IpcMainEvent, type MenuItemConstructorOptions } from "electron";
import { menuAction, menuTemplate, type MenuAction, type MenuLine } from "./menu";

/** The menu shown last: its lines, its window, what a click on one of them does, and whether it is up. */
let shown: { lines: MenuLine[]; menu: Menu; window: BrowserWindow; pick: (action: MenuAction) => void; up: number; closed: Promise<void> } | null = null;
let asked = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export function startTermMenu(h: { window: () => BrowserWindow | null; fromTerminal: (e: IpcMainEvent) => boolean }) {
  ipcMain.on("term:menu", (e, n: unknown, state: unknown) => {
    const w = h.window();
    if (!w || w.isDestroyed() || !h.fromTerminal(e) || typeof n !== "number" || !Number.isSafeInteger(n)) return;
    const said = (k: "selection" | "about") => !!state && typeof state === "object" && (state as Record<string, unknown>)[k] === true;
    const lines = menuTemplate({ mac: process.platform === "darwin", selection: said("selection"), about: said("about") });
    const page = e.sender;
    const pick = (action: MenuAction) => void (!page.isDestroyed() && page.send("term:menu:pick", n, action));
    // (each key is shown beside its line and registered nowhere: the page has them already)
    const items = lines.map((l): MenuItemConstructorOptions =>
      "type" in l ? { type: "separator" } : { label: l.label, enabled: l.enabled, click: () => pick(l.action), ...(l.accelerator ? { accelerator: l.accelerator, registerAccelerator: false } : {}) },
    );
    const menu = Menu.buildFromTemplate(items);
    let done = () => {};
    // (up: when it came up, 0 while it isn't)
    const now = { lines, menu, window: w, pick, up: 0, closed: new Promise<void>((r) => (done = r)) };
    menu.once("menu-will-show", () => (now.up = Date.now()));
    shown = now;
    asked++;
    menu.popup({ window: w, callback: () => ((now.up = 0), done()) });
  });
}

/**
 * For the checks (evals/e2e-tier4.cjs): a native menu can't be clicked from a test, so a line is
 * picked here as a hand would pick it. The menu is up a moment, it closes, and then the page is
 * told. (Closed within a few milliseconds of coming up, and shown again as soon, the menu brought
 * the app down now and then under the test's virtual display.)
 */
(globalThis as { __watMenu?: unknown }).__watMenu = {
  asked: () => asked,
  up: () => !!shown?.up,
  lines: () => shown?.lines.map((l) => ("type" in l ? "-" : { action: l.action, label: l.label, enabled: l.enabled, accelerator: l.accelerator })) ?? null,
  pick: async (picked: unknown) => {
    const s = shown;
    const action = menuAction(picked);
    const line = s?.lines.find((l) => "action" in l && l.action === action);
    if (!s || !action || !line || !("enabled" in line) || !line.enabled) return false;
    if (s.up && !s.window.isDestroyed()) {
      await wait(150 - (Date.now() - s.up));
      if (!s.window.isDestroyed()) s.menu.closePopup(s.window);
      await Promise.race([s.closed, wait(2000)]);
      await wait(100);
    }
    s.pick(action);
    return true;
  },
};
