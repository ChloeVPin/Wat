/**
 * The web demo's recorded screens for 0.1.3's chips: "show me my git" replays the graph recording
 * only while the demo repo is the shape its words describe, and anything else is a drawing whose
 * program passes the same checks as the model's.
 */
import { describe, expect, it } from "vitest";
import { createSim } from "../apps/web-demo/src/sim.ts";
import { recordingFor } from "../apps/web-demo/src/scenarios.ts";
import { checkProgram } from "./checks.ts";

const sim = () => createSim();

describe("show me my git, on the demo machine", () => {
  it("replays the graph recording while the api repo is 2 ahead of origin and 3 behind", () => {
    const s = sim();
    s.shapeApi("push");
    const r = recordingFor("show me my git", s);
    expect(r.example?.id).toBe("graph");
    expect(r.lang).toContain("Pull, then put your 2 on top");
  });

  it("after the pull, the drawing alone: no button whose words would be wrong now", () => {
    const s = sim();
    s.shapeApi("push");
    expect(s.shell("git pull --rebase", `${s.CODE}/api`)?.exit).toBe(0);
    const r = recordingFor("show me my git", s);
    expect(r.example).toBeNull();
    expect(r.lang).not.toMatch(/your 2|3 new/);
    const c = checkProgram(r.lang);
    expect(c.ok, JSON.stringify(c.checks)).toBe(true);
    expect(c.calls.map((x) => x.tool)).toEqual(["git_graph"]);
  });

  it("other git words still go where they went", () => {
    const s = sim();
    s.shapeApi("env");
    expect(recordingFor("undo my last commit", s).example?.id).toBe("env");
    expect(recordingFor("which branches can I delete", s).example?.id).toBe("branches");
  });
});
