/**
 * What a git button would do, told to the drawing above it. Its own module (only react and the
 * pure gitgraph types) so the buttons in shared.tsx can reach it without importing the drawing.
 */
import { createContext } from "react";
import { gitOpOf, opOfTool, type GitOp } from "@wat/tools/gitgraph";

/** A git button pointed at (hovered, or focused from the keys) or pressed: the op it runs and its label. */
export type GitAsk = { op: GitOp; label: string };
export type GitPreviewSink = {
  /** `from`: which button, so leaving one doesn't clear what another just started showing */
  hover: (ask: GitAsk | null, from: string) => void;
  press: (ask: GitAsk, from: string) => void;
  /** the press changed nothing (it failed, or was cancelled): stop showing it as under way */
  fail: (from: string) => void;
};
/** Set by a screen that draws a graph: the buttons under it show what they'd do to it. */
export const GitPreview = createContext<GitPreviewSink | null>(null);

/**
 * The op a button runs, from what it calls: wat's own git tools first (they keep backup refs the
 * plain command doesn't), else its command line. null for a button that moves no commits.
 */
export function gitOpOfButton(tools: string[], command: string | undefined): GitOp | null {
  const parsed = command ? gitOpOf(command)?.op ?? null : null;
  for (const t of tools) {
    if (t === "git_undo_commit") {
      if (parsed?.op === "amend") return { op: "amend", message: parsed.message, only: true, backup: true };
      return { op: "undo", mode: parsed?.op === "reset" && parsed.mode === "soft" ? "soft" : "mixed", backup: true };
    }
    if (t === "git_revert") return parsed?.op === "revert" ? parsed : null;
    const op = opOfTool(t, {});
    if (op) return op;
  }
  return parsed;
}
