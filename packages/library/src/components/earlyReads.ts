import { createContext, useContext } from "react";

/**
 * Answers to reads wat made while the model was still thinking (host/reads.ts), as the host has
 * them: for a picture to show what is already known before its own Query has run (a Query waits
 * for the whole program). Only ever shown: what a button acts on still comes from the screen's own
 * Query, which gets the same answer from the cache once it runs.
 */
export const EarlyReads = createContext<((tool: string, args: Record<string, unknown>) => unknown) | null>(null);

/** The early answer to this read, or undefined: none was made, or it hasn't come back. */
export function useEarlyRead(tool: string, args: Record<string, unknown>): unknown {
  return useContext(EarlyReads)?.(tool, args);
}
