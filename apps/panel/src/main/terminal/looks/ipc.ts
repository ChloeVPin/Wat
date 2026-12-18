/**
 * Settings asks "wat:terminal:looks": every other terminal's config found here (only read), with
 * what wat would take from each, to be shown and then saved through set-prefs like any other change.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import type { TerminalPrefs } from "../prefs";
import { lookPatch } from "./found";
import { readLooks } from "./index";

const PLIST_MAX = 8 * 1024 * 1024;

/** macOS: a property list as XML text, by the system's own plutil (no shell; 5 s at most). Null when it isn't there or can't be read. */
function plutilXml(file: string): Promise<string | null> {
  if (process.platform !== "darwin") return Promise.resolve(null);
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > PLIST_MAX) return Promise.resolve(null);
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", file], { timeout: 5000, maxBuffer: PLIST_MAX, encoding: "utf8" }, (err, out) => resolve(err ? null : out));
  });
}

export function startLooks(host: {
  /** throws unless the ask came from one of wat's panels */
  fromPanel: (e: IpcMainInvokeEvent) => unknown;
  /** a small file's text, or null */
  read: (file: string) => string | null;
  prefs: () => TerminalPrefs;
  dark: () => boolean;
}) {
  ipcMain.handle("wat:terminal:looks", async (e) => {
    host.fromPanel(e);
    const looks = await readLooks({ home: os.homedir(), platform: process.platform, env: process.env, read: host.read, plist: plutilXml }, { dark: host.dark() });
    const now = host.prefs();
    return looks.map((l) => ({ ...l, patch: lookPatch(l.found, now) }));
  });
}
