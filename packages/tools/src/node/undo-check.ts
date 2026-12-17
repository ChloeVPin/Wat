/**
 * What undo knows of one change, looked at now (undo.ts): what putting it back would do, or how to
 * do it by hand.
 */
import type { UndoStep } from "./undo.ts";

export type Applied = { ok: boolean; title: string; items: string[]; note?: string; message: string; steps?: UndoStep[]; partial?: boolean };
/** A change, looked at now: what putting it back would do, or how to do it by hand. */
export type Check =
  | { ok: true; line: string; title: string; items: string[]; note?: string; button: string; blocked?: string[]; steps?: UndoStep[]; apply: () => Promise<Applied> }
  | { ok: false; line: string; title: string; items: string[]; steps: UndoStep[] };

export const how = (line: string, title: string, steps: UndoStep[], items: string[] = []): Check => ({ ok: false, line, title, items, steps });
export const sh = (s: string) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
