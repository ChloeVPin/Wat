/**
 * Find in the terminal (renderer/term-find.ts): the colours its matches are marked in, what its
 * count says, and what a selection puts in its field.
 *
 * Matches are the duck's yellow, mixed into the terminal's own background as far as its text still
 * reads on it, with a yellow line round each. The match in front is the yellow itself, its text in
 * wat's ink, whatever the theme. On a light background the lines are the duck's darker yellow (its
 * wing), which shows there.
 *
 * (No Node and no DOM here: the terminal's page uses this file, and so do its tests.)
 */
import { luminance, mix } from "./themes";

/** The duck's yellow, and the darker one of its wing. */
export const FIND_YELLOW = "#ffcf33";
const WING = "#e0a800";
/** wat's ink: the text of the match in front. */
const INK = "#141413";

/** How far apart two colours read (WCAG's contrast ratio, 1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** What the search addon marks matches with (its decoration options), and the match in front's own colours. */
export type FindColors = {
  matchBackground: string;
  matchBorder: string;
  matchOverviewRuler: string;
  activeMatchBackground: string;
  activeMatchBorder: string;
  activeMatchColorOverviewRuler: string;
  /** the match in front: drawn over the selection the addon makes of it */
  active: { background: string; foreground: string };
};

export function findColors(theme: { background: string; foreground: string }): FindColors {
  const { background: bg, foreground: fg } = theme;
  const light = luminance(bg) > 0.4;
  // As much yellow as keeps the text readable: 4.5 to 1, or most of what the theme had if it had
  // less. Where the background itself is too close to the text, the yellow goes into a deeper one.
  // (A light background takes less of it, so the match in front, all yellow, stands out there too.)
  const enough = Math.min(4.5, contrast(fg, bg) * 0.8);
  const deeper = mix(light ? "#ffffff" : "#000000", bg, 0.6);
  let match = mix(FIND_YELLOW, deeper, 0.25);
  find: for (const base of [bg, deeper]) {
    for (let twentieths = light ? 8 : 12; twentieths >= 5; twentieths--) {
      const tried = mix(FIND_YELLOW, base, twentieths / 20);
      if (contrast(fg, tried) < enough) continue;
      match = tried;
      break find;
    }
  }
  const line = light ? WING : mix(FIND_YELLOW, bg, 0.75);
  return {
    matchBackground: match,
    matchBorder: line,
    matchOverviewRuler: line,
    activeMatchBackground: FIND_YELLOW,
    activeMatchBorder: light ? WING : FIND_YELLOW,
    activeMatchColorOverviewRuler: FIND_YELLOW,
    active: { background: FIND_YELLOW, foreground: INK },
  };
}

/** What the count beside the field says: "3 of 12", "No matches", or nothing while the field is empty. */
export function findCount(query: string, r: { resultIndex: number; resultCount: number } | null, limit: number): string {
  if (!query) return "";
  if (!r || r.resultCount === 0) return "No matches";
  // (the addon counts so far and no further)
  const all = r.resultCount >= limit ? `${limit}+` : String(r.resultCount);
  return r.resultIndex < 0 ? `${all} matches` : `${r.resultIndex + 1} of ${all}`;
}

/** What a selection puts in the field when find opens: its first line that has something on it, at most 200 characters. */
export function findSeed(selection: string): string {
  const first = selection.split(/\r?\n/).find((l) => l.trim()) ?? "";
  return first.trim().slice(0, 200);
}
