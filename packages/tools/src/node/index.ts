/**
 * The real-machine implementation of the tool contract (see ../specs.ts).
 *
 *   createNodeTools()        → typed implementations; successful mutations are logged for undo
 *   createGuardedNodeTools() → the same behind `guard()` (zod-validated input), for anything
 *                              that takes tool calls from a generated screen
 */
import os from "node:os";
import { guard, isMutation, TOOL_NAMES, type ToolImpls, type ToolName } from "../specs.ts";
import { diskJunk, trashPaths } from "./disk.ts";
import { dockerRemove, dockerSummary } from "./docker.ts";
import { folderFind, folderSize, revealPath, trashList, trashPutBack } from "./files.ts";
import { chmodExec, dockerStart, packageAdd } from "./fixes.ts";
import {
  commitsSince, gitBranches, gitDeleteBranches, gitDiscardLast, gitignoreAdd, gitLog, gitPullRebase, gitPush, gitRevert, gitStatus, gitUndoCommit, gitUntrack, reposScan,
} from "./git.ts";
import { gitGraph } from "./gitgraph.ts";
import { agentKeyRemove, agentKeys, agentsList, keyPageOpen, workSave } from "./agents.ts";
import { autorunOff, folderAutoruns } from "./autoruns.ts";
import { agentStarted, filePutBack, whatChanged } from "./changed.ts";
import { whatIf } from "./whatif.ts";
import { lastContext } from "./history.ts";
import type { Copy, SendResult } from "./terminal.ts";
import { inverseOf, type Inverse } from "./inverse.ts";
import { mediaConvert, mediaProbe } from "./media.ts";
import { clipboardCopy, commandRerun, openUrl } from "./misc.ts";
import { portOwner, portsList, processInfo, processKill, processTop } from "./ports.ts";
import { readGuide } from "./guide.ts";
import { toolchain } from "./toolchain.ts";
import { logAction } from "./undo.ts";

export type NodeToolsOptions = {
  /** Home directory to act on. Defaults to the current user's. (`WAT_HOME` / `WAT_ROOTS` still apply.) */
  home?: string;
  /**
   * wat's own process (the app sets it to its main process): it and everything it started (helpers,
   * its bridge and DevTools listeners, a clipboard helper) are never listed as servers or stopped.
   * Without it only the calling process itself is protected (tests run servers as their children).
   */
  own?: number;
  /** The shells of wat's own terminal: what runs under them is the person's, not wat's (the shells themselves stay wat's). */
  guests?: () => number[];
  /** How to put text on the clipboard. The app passes Electron's clipboard; without it, pbcopy/xclip/xsel/wl-copy/clip. */
  clipboard?: Copy;
  /** wat's own terminal (the app passes it): the commands it logged, and typing one back into it. */
  terminal?: OwnTerminal;
};

/**
 * A terminal the host runs itself. `find` answers for the ids of commands it logged (null: not
 * one of its own, look in the shell hook's history); `send` types the command line into the
 * terminal that command ran in, or says why it couldn't.
 */
export type OwnTerminal = {
  find: (historyId: string) => { cmd: string } | null;
  send: (historyId: string, command: string) => Promise<SendResult>;
};

/** `media_convert` additionally accepts a progress listener as a second argument. */
export type NodeToolImpls = Omit<ToolImpls, "media_convert"> & {
  media_convert: (args: Parameters<ToolImpls["media_convert"]>[0], onProgress?: (fraction: number) => void) => ReturnType<ToolImpls["media_convert"]>;
};

/** Implementations without the action log. Used by undo; everyone else wants createNodeTools. */
export function createRawNodeTools(opts: NodeToolsOptions = {}): NodeToolImpls {
  // Resolved per call, not captured: the tools always act on the home directory in effect
  // when they run (tests swap $HOME; a long-lived host should not pin a stale value).
  const home = () => opts.home ?? os.homedir();
  return {
    last_context: () => lastContext(home()),
    port_owner: (a) => portOwner(a.port, home()),
    ports_list: () => portsList(home(), opts.own, opts.guests?.() ?? []),
    process_top: (a) => processTop(a, home()),
    process_info: (a) => processInfo(a.pid, home()),
    git_log: (a) => gitLog(a, home()),
    git_status: (a) => gitStatus(a, home()),
    git_graph: (a) => gitGraph(a, home()),
    what_if: (a) => whatIf(a, home()),
    git_branches: (a) => gitBranches(a, home()),
    repos_scan: (a) => reposScan(a, home()),
    disk_junk: (a) => diskJunk(a, home()),
    docker_summary: () => dockerSummary(),
    media_probe: (a) => mediaProbe(a),
    commits_since: (a) => commitsSince(a, home()),
    toolchain: (a) => toolchain(a, home()),
    trash_list: (a) => trashList(a, home()),
    folder_find: (a) => folderFind(a, home()),
    folder_size: (a) => folderSize(a, home()),
    field_guide: () => readGuide(home()),
    agents_list: () => agentsList(home(), opts.own, opts.guests?.() ?? []),
    agent_keys: () => agentKeys(home()),
    folder_autoruns: (a) => folderAutoruns(a, home()),
    what_changed: (a) => whatChanged(a, home()),

    process_kill: (a) => processKill(a, opts.own, opts.guests?.() ?? []),
    command_rerun: (a) => commandRerun(a, home(), opts.clipboard, opts.terminal),
    git_undo_commit: (a) => gitUndoCommit(a, home()),
    git_discard_last: (a) => gitDiscardLast(a, home()),
    git_revert: (a) => gitRevert(a, home()),
    gitignore_add: (a) => gitignoreAdd(a, home()),
    git_untrack: (a) => gitUntrack(a, home()),
    git_delete_branches: (a) => gitDeleteBranches(a, home()),
    trash_paths: (a) => trashPaths(a, home()),
    package_add: (a) => packageAdd(a, home()),
    docker_start: () => dockerStart({ home: home() }),
    chmod_exec: (a) => chmodExec(a, home()),
    git_pull_rebase: (a) => gitPullRebase(a, home()),
    git_push: (a) => gitPush(a, home()),
    docker_remove: (a) => dockerRemove(a),
    media_convert: (a, onProgress) => mediaConvert(a, onProgress, home()),
    reveal_path: (a) => revealPath(a, home()),
    trash_put_back: (a) => trashPutBack(a, home()),
    work_save: (a) => workSave(a, home()),
    agent_key_remove: (a) => agentKeyRemove(a, home()),
    autorun_off: (a) => autorunOff(a, home()),
    file_put_back: (a) => filePutBack(a, home()),
    key_page_open: (a) => keyPageOpen(a),
    clipboard_copy: (a) => clipboardCopy(a, opts.clipboard),
    open_url: (a) => openUrl(a),
  };
}

/** Inverse recorded for mutations that did not attach a more specific one. */
const DEFAULT_INVERSE: Partial<Record<ToolName, Inverse>> = {
  process_kill: { kind: "guidance", message: "A stopped process can't be brought back. Start it again from your terminal." },
  clipboard_copy: { kind: "guidance", message: "Copying to the clipboard changed nothing on disk.", skip: true },
  open_url: { kind: "guidance", message: "Opening a URL changed nothing on disk.", skip: true },
  key_page_open: { kind: "guidance", message: "Opening a page changed nothing on disk.", skip: true },
  reveal_path: { kind: "guidance", message: "Showing a file in the file manager changed nothing on disk.", skip: true },
  trash_put_back: { kind: "guidance", message: "Move the item back to the Trash by hand if you want it there again." },
};

export function createNodeTools(opts: NodeToolsOptions = {}): NodeToolImpls {
  const raw = createRawNodeTools(opts) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const wrapped: Record<string, (...a: unknown[]) => Promise<unknown>> = {};
  for (const name of TOOL_NAMES) {
    const impl = raw[name]!;
    if (!isMutation(name)) { wrapped[name] = impl; continue; }
    wrapped[name] = async (...a: unknown[]) => {
      const result = await impl(...a);
      // A tool that changed something attaches an inverse (also on partial success). The few
      // that never attach one are logged with their default when they report ok.
      const inverse = inverseOf(result) ?? ((result as { ok?: boolean } | null)?.ok === true ? DEFAULT_INVERSE[name] : undefined);
      if (inverse) await logAction(name, a[0], inverse, opts.home).catch(() => { /* a failing log must not fail the action */ });
      return result;
    };
  }
  return wrapped as unknown as NodeToolImpls;
}

export function createGuardedNodeTools(opts: NodeToolsOptions = {}) {
  return guard(createNodeTools(opts));
}

export { assertRepo, assertTrashable, getRoots, knownCacheDirs, knownCaches, loadConfig, watHome } from "./allowlist.ts";
export { folderAutoruns } from "./autoruns.ts";
export { agentStarted, whatChanged } from "./changed.ts";
export { invalidateDiskCache } from "./disk.ts";
export { guardLogFile, readGuardLog, recordGuard } from "./guardlog.ts";
export { forgetGuide, guideFile, passInGuide, platformNow, pledgeInGuide, readGuide, recordToolRun, typedInGuide, updateGuide } from "./guide.ts";
export { inTerminal, seenSince, type Terminal } from "./history.ts";
export { addCommand, detectManager, findBinary, findProject } from "./fixes.ts";
export { findHistory, readHistory, type HistoryEntry } from "./history.ts";
export { parseLsof, parsePs } from "./ports.ts";
export { captureTerminal, copyToClipboard, sendToTerminal } from "./terminal.ts";
export { satisfiesNode } from "./toolchain.ts";
export { inRun, listActions, passUndo, planUndo, runUndo, undoLast, type Action, type Inverse, type UndoDone, type UndoPlan, type UndoStep } from "./undo.ts";
export { allRiskFacts, repoRoot, riskFacts } from "./risk-facts.ts";
export { agentHome, guardPlan, hookFile, installGuard, noPlan, shellQuote, uninstallGuard, type GuardPlan, type GuardResult, type Scope as GuardScope } from "./agent-settings.ts";
export { dockerRows, probeServices } from "./services.ts";
export { installedPrograms, readManifests, runThisPlan } from "./runthis.ts";
