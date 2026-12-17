/**
 * The update check at work (update.ts decides, update-fetch.ts asks): a few seconds after start
 * and then every hour it looks whether a day has passed since the last ask, and asks only then,
 * only while Settings' switch is on. The last ask, the newest release and the version put away are
 * kept in ~/.wat/update.json. The note goes to wat's terminal, which draws it in its top band
 * (renderer/term-update.ts); that page can ask for the note and put it away, nothing more.
 */
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs";
import path from "node:path";
import { writePrivate } from "./private-file";
import { trustSystemCAs } from "./trust";
import { afterAsk, DAY, dismiss, due, noteFor, stateOf, updateSource, type UpdateNote, type UpdateState } from "./update";
import { fetchLatest } from "./update-fetch";

type Host = {
  /** wat's home folder (WAT_HOME) */
  home: string;
  /** the running app's version */
  version: string;
  packaged: boolean;
  env: Record<string, string | undefined>;
  /** Settings' switch, "Tell me when a new version is out" */
  on: () => boolean;
  /** the note changed (null: none): to wat's terminal */
  tell: (note: UpdateNote | null) => void;
  /** whether a message came from wat's terminal page */
  fromTerminal: (e: IpcMainEvent | IpcMainInvokeEvent) => boolean;
};

/** The first look, once the app is up; then a look every hour (the app can run for days). */
const FIRST_MS = 5_000;
const EVERY_MS = 60 * 60 * 1000;

let host: Host | null = null;
let file = "";
let asking = false;
/** when this run last asked (monotonic ms): once a day even if the file can't be written */
let triedAt: number | null = null;

const read = (): UpdateState => {
  try {
    return stateOf(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return stateOf(null);
  }
};
const write = (s: UpdateState) => {
  try {
    writePrivate(file, JSON.stringify(s));
  } catch {
    /* in memory only: asked again next launch */
  }
};
/** Where this copy asks; null: it doesn't (WAT_UPDATE_CHECK=0, or a checkout with no WAT_UPDATE_URL), and shows nothing either. */
const source = () => (host ? updateSource(host.env, host.packaged) : null);

/** The note for the terminal's top band, or null. */
export const updateNote = (): UpdateNote | null => (host && source() ? noteFor(read(), host.version, host.on()) : null);
/** When wat last asked (ms), for Settings; null: never. */
export const updateAsked = (): number | null => (host ? read().asked : null);

async function ask() {
  const h = host;
  const url = source();
  if (!h || !url || asking || !due(read(), Date.now(), h.on())) return;
  if (triedAt !== null && performance.now() - triedAt < DAY) return;
  asking = true;
  triedAt = performance.now();
  // (counted before the request goes: once a day, even when this one never comes back)
  write({ ...read(), asked: Date.now() });
  try {
    trustSystemCAs();
    write(afterAsk(read(), await fetchLatest(url, h.version)));
    h.tell(updateNote());
  } finally {
    asking = false;
  }
}

export function startUpdateCheck(h: Host) {
  host = h;
  file = path.join(h.home, "update.json");
  ipcMain.handle("term:update:get", (e) => (h.fromTerminal(e) ? updateNote() : null));
  // The note's ×: that version, and any older, is not shown again.
  ipcMain.on("term:update:dismiss", (e, version: unknown) => {
    if (!h.fromTerminal(e) || typeof version !== "string" || !source()) return;
    write(dismiss(read(), version));
    h.tell(updateNote());
  });
  setTimeout(() => void ask(), FIRST_MS);
  setInterval(() => void ask(), EVERY_MS);
}

/** Settings' switch moved: the note goes, or comes back, and once it is on a day-old ask is made now. */
export function updateSwitched() {
  if (!host) return;
  host.tell(updateNote());
  void ask();
}
