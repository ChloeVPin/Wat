/**
 * The shape of a shell note (see shell.ts).
 */
import type { PageId } from "../notes.ts";

export type Tok = string | RegExp;
/** One flag: its spellings (a word, or a pattern for attached values like -iTCP:3000). */
export type Flag = {
  f: Tok[];
  /** takes the next word as its value, which must fit */
  v?: RegExp;
  /** ...only when the next word fits (lsof -i :3000 and lsof -i alike) */
  vOpt?: boolean;
  says: string;
  without?: string;
};
/** One argument, in order. `says` by value: only those values are known (chmod's modes). */
export type Arg = {
  says: string | Record<string, string>; re?: RegExp; many?: boolean; opt?: boolean;
  /** shown on the part: what happens without it */
  without?: string;
  /** said when it is left out */
  none?: string;
};

export type ShellNote = {
  id: string;
  page: PageId;
  canon: string;
  /** the command's fixed words; any of these spellings */
  head: Tok[][];
  says: string;
  without?: string;
  flags?: Flag[];
  args?: Arg[];
  /** what follows `--` (or, with `all`, everything after the head) goes on as is: wat has no notes on it */
  rest?: { says: string; all?: boolean };
  /** one of these flags must be there */
  need?: string[];
  reads: string;
  changes: string;
  undo: string;
  also?: string;
};
