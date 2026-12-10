/**
 * Finishing a chain that stopped part way (packages/library/src/components/shared.tsx, restOf): only
 * the steps that didn't run, never one that did, and a destructive one still says what it touches.
 */
import { describe, expect, it } from "vitest";
import { ownEvents, restOf, type ToolEvent } from "../packages/library/src/components/shared.tsx";

const run = (statementId: string) => ({ type: "run", statementId, refType: "mutation" });
const chain = (...ids: string[]) => ({ steps: [...ids.map(run), { type: "run", statementId: "log", refType: "query" }] });
const toolOf = (m: Record<string, string>) => (id: string) => m[id];
const ok = (tool: string, args: Record<string, unknown> = {}): ToolEvent => ({ tool, ok: true, message: "", args });
const fail = (tool: string, args: Record<string, unknown> = {}): ToolEvent => ({ tool, ok: false, message: "no", args });

describe("the rest of a chain", () => {
  it("another button's change, finishing while this chain ran, is not one of its steps", () => {
    const tools = toolOf({ kill: "process_kill", rerun: "command_rerun", open: "open_url" });
    const action = chain("kill", "rerun", "open");
    // the stop ran; a copy clicked elsewhere meanwhile worked; then the rerun failed
    const events = [ok("process_kill", { pid: 4127 }), ok("clipboard_copy", { text: "x" }), fail("command_rerun", { historyId: "h1" })];
    const rest = restOf(action, events, "kill 4127 && npm run dev && open http://localhost:3000", tools)!;
    expect(rest.ran).toBe(1);
    expect(rest.action.steps.map((s) => (s as { statementId: string }).statementId)).toEqual(["rerun", "open", "log"]);
    expect(rest.label).toBe("Rerun npm run dev and open the page");
    expect(rest.command).toBe("npm run dev && open http://localhost:3000");
  });

  it("another button's failure is not this chain's", () => {
    const tools = toolOf({ kill: "process_kill", rerun: "command_rerun" });
    const mine = ownEvents(chain("kill", "rerun"), [ok("process_kill"), fail("git_delete_branches"), ok("command_rerun")], tools);
    expect(mine.map((e) => `${e.tool}:${e.ok}`)).toEqual(["process_kill:true", "command_rerun:true"]);
    // nothing after this chain's own failure is its own
    expect(ownEvents(chain("kill", "rerun"), [fail("process_kill"), ok("command_rerun")], tools).length).toBe(1);
    // without the program there is nothing to match against: every event counts, as before
    expect(ownEvents(chain("kill"), [ok("a"), ok("b")]).length).toBe(2);
  });

  it("two buttons running the same tool are told apart by their run, not by the tool's name", () => {
    const tools = toolOf({ rerun: "command_rerun", rerunOther: "command_rerun", kill: "process_kill" });
    const mine = (e: ToolEvent, chain: string): ToolEvent => ({ ...e, chain });
    // "Use 3001 instead" (run2) fails while "Stop it and rerun" (run1) is still going: by tool name alone
    // the failure would look like run1's rerun.
    const events = [mine(ok("process_kill", { pid: 4127 }), "run1"), mine(fail("command_rerun", { historyId: "h1", env: { PORT: "3001" } }), "run2"), mine(ok("command_rerun", { historyId: "h1" }), "run1")];
    expect(ownEvents(chain("kill", "rerun"), events, tools, "run1").map((e) => `${e.tool}:${e.ok}`)).toEqual(["process_kill:true", "command_rerun:true"]);
    expect(ownEvents(chain("rerunOther"), events, tools, "run2").map((e) => `${e.tool}:${e.ok}`)).toEqual(["command_rerun:false"]);
    // the same run's rest is computed from its own events only
    expect(restOf(chain("kill", "rerun"), events, "kill 4127 && npm run dev", tools, "run1")).toBeNull();
    // an event with no tool and no run (the action itself threw) is still everyone's to see
    expect(ownEvents(chain("kill"), [{ tool: "", ok: false, message: "threw" }], tools, "run1").length).toBe(1);
  });

  it("a destructive step left names what it touches; one it can't name keeps the first button's question", () => {
    const tools = toolOf({ untrack: "git_untrack", trash: "trash_paths", ignore: "gitignore_add", branches: "git_delete_branches" });
    const named = restOf(chain("untrack", "trash"), [ok("git_untrack"), fail("trash_paths", { paths: ["/Users/sam/code/api/node_modules", "/Users/sam/code/web/.next"] })], undefined, tools)!;
    expect(named.label).toBe("Move api/node_modules and web/.next to the Trash");
    expect(named.named).toBe(true);
    const branches = restOf(chain("untrack", "branches"), [ok("git_untrack"), fail("git_delete_branches", { repo: "/r", branches: ["old-a", "old-b", "old-c", "old-d"] })], undefined, tools)!;
    expect(branches.label).toBe("Delete old-a, old-b and 2 more");
    // the failed step isn't destructive, but one after it is: its arguments are only read when it runs
    const later = restOf(chain("untrack", "ignore", "trash"), [ok("git_untrack"), fail("gitignore_add", { pattern: ".env" })], undefined, tools)!;
    expect(later.named).toBe(false);
    // nothing destructive left: nothing to name
    expect(restOf(chain("untrack", "ignore"), [ok("git_untrack"), fail("gitignore_add", { pattern: ".env" })], undefined, tools)!.named).toBe(true);
  });

  it("nothing is left to offer when no change ran, or all of them did", () => {
    const tools = toolOf({ kill: "process_kill", rerun: "command_rerun" });
    expect(restOf(chain("kill", "rerun"), [fail("process_kill")], undefined, tools)).toBeNull();
    expect(restOf(chain("kill", "rerun"), [ok("process_kill"), ok("command_rerun"), { tool: "", ok: false, message: "read failed" }], undefined, tools)).toBeNull();
  });
});
