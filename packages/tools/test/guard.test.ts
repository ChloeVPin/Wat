import { describe, expect, it } from "vitest";
import { dropNullOptionals, guard, TOOLS, type ToolImpls } from "../src/specs.ts";

/** Implementations that only record what they were given. */
function recording() {
  const seen: Record<string, unknown>[] = [];
  const echo = async (args: unknown) => {
    seen.push(args as Record<string, unknown>);
    return { ok: true };
  };
  const impls = { git_branches: echo, process_kill: echo, commits_since: echo, git_delete_branches: echo } as unknown as Partial<ToolImpls>;
  return { tools: guard(impls), seen };
}

describe("guard: arguments", () => {
  it("takes null for an optional argument as not given (a program cut off mid-call)", async () => {
    const { tools, seen } = recording();
    // `merged = Query("git_branches", {mergedOnly:` closed by the parser at the end of the stream
    await expect(tools.git_branches!({ mergedOnly: null })).resolves.toEqual({ ok: true });
    await tools.git_branches!({ repos: null, mergedOnly: true });
    await tools.commits_since!({ since: "yesterday", author: null });
    expect(seen).toEqual([{}, { mergedOnly: true }, { since: "yesterday" }]);
  });

  it("still refuses null for a required argument, and a wrong type for an optional one", async () => {
    const { tools, seen } = recording();
    await expect(tools.process_kill!({ pid: null })).rejects.toThrow(/process_kill: invalid arguments \(pid /);
    await expect(tools.commits_since!({ since: null })).rejects.toThrow(/invalid arguments \(since /);
    await expect(tools.git_branches!({ mergedOnly: "yes" })).rejects.toThrow(/invalid arguments \(mergedOnly /);
    // a null inside an argument is not "not given": the list is refused as a whole
    await expect(tools.git_delete_branches!({ repo: "/r", branches: ["a", null] })).rejects.toThrow(/invalid arguments/);
    expect(seen).toEqual([]);
  });

  it("leaves anything that isn't null alone", () => {
    const input = TOOLS.git_branches.input;
    const args = { repos: [], mergedOnly: false, extra: null };
    // an unknown key is the schema's business (it strips it), not this helper's
    expect(dropNullOptionals(input, args)).toEqual({ repos: [], mergedOnly: false, extra: null });
    expect(dropNullOptionals(input, null)).toBe(null);
    expect(dropNullOptionals(input, [1])).toEqual([1]);
  });
});
