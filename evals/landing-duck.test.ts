/**
 * The landing page's scroll duck (apps/web-demo/src/landing/duck-plan.ts): where it is is a pure
 * function of the scroll, it never jumps, its hops don't overlap or run past the end of the page,
 * no arc takes it off the top of the screen, and its drawing is the library's duck.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { arc, at, hopPoint, schedule, type Plan, type Spot } from "../apps/web-demo/src/landing/duck-plan.ts";

const spot = (id: string, x: number, y: number, face: 1 | -1 = 1): Spot => ({ id, x, y, face, turn: true, prop: null, mood: "plain" });

// Roughly the page at 1440 by 900: the icon, the film's top edge, the download row, the headings, the footer.
const SPOTS = [spot("home", 713, 214), spot("film", 1140, 617, -1), spot("download", 345, 1739), spot("new-0-1-4", 590, 1984), spot("new-0-1-3", 801, 2812, -1), spot("how", 792, 4250, -1), spot("closing", 918, 5453, -1), spot("footer", 865, 5821, -1)];
const VIEW = 900;
const MAX = 5336;
const HEIGHT = 80;

function plan(spots = SPOTS, view = VIEW, max = MAX): Plan {
  return { spots, hops: schedule(spots, view, max, HEIGHT), view, scale: 1 };
}

/** Where the duck is at scroll offset s: the spot it sits on, or the point on its hop. */
function where(p: Plan, s: number) {
  const st = at(p, s);
  if (st.kind === "sit") return { x: p.spots[st.spot]!.x, y: p.spots[st.spot]!.y };
  return hopPoint(p, st.hop, st.p);
}

describe("schedule: one hop after another, all before the page runs out", () => {
  for (const [view, max] of [[900, 5336], [1024, 4771], [844, 4176], [900, 1800]]) {
    it(`a ${view} px window, ${max} px of scroll`, () => {
      const p = plan(SPOTS, view, max);
      expect(p.hops).toHaveLength(SPOTS.length - 1);
      p.hops.forEach((h, k) => {
        expect(h.crouch).toBeLessThanOrEqual(h.take);
        expect(h.land).toBeGreaterThan(h.take);
        if (k) expect(h.take).toBeGreaterThanOrEqual(p.hops[k - 1]!.land);
      });
      expect(p.hops.at(-1)!.land).toBeLessThanOrEqual(max);
    });
  }
});

describe("where it is: a pure function of the scroll, without a jump", () => {
  it("each hop starts on its stop and ends on the next", () => {
    const p = plan();
    p.hops.forEach((h, k) => {
      for (const [q, s] of [[0, p.spots[k]!], [1, p.spots[k + 1]!]] as const) {
        const pt = hopPoint(p, k, q);
        expect(pt.x).toBeCloseTo(s.x, 6);
        expect(pt.y).toBeCloseTo(s.y, 6);
      }
    });
  });

  it("it moves a little for a little scroll, everywhere on the page, swings and flatter arcs included", () => {
    const p = plan();
    arc(p.hops[2]!, p.spots[2]!, p.spots[3]!, 0, true);
    p.hops[3]!.swing = { x: 1058, out: 0.15, back: 0.85 };
    p.hops[5]!.swing = { x: -50, out: 0.3, back: 0.9 };
    let last = where(p, 0);
    for (let s = 1; s <= MAX; s++) {
      const now = where(p, s);
      // A pixel of scroll never moves it more than a few dozen: no jumps, at the joins either.
      expect(Math.hypot(now.x - last.x, now.y - last.y)).toBeLessThan(40);
      last = now;
    }
  });

  it("no arc takes it off the top of the screen", () => {
    const p = plan();
    p.hops.forEach((h, k) => {
      for (let i = 0; i <= 200; i++) {
        const pt = hopPoint(p, k, i / 200);
        const onScreen = pt.y - (h.take + (h.land - h.take) * (i / 200));
        expect(onScreen).toBeGreaterThanOrEqual(Math.min(HEIGHT + 12, p.spots[k]!.y - h.take, p.spots[k + 1]!.y - h.land) - 0.5);
      }
    });
  });
});

describe("its drawing", () => {
  it("duck-ink.ts is what the library's duck draws (else: tsx apps/web-demo/scripts/landing-duck.tsx)", () => {
    const root = path.resolve(__dirname, "..");
    const out = execFileSync(path.join(root, "node_modules/.bin/tsx"), ["apps/web-demo/scripts/landing-duck.tsx", "--check"], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/up to date/);
  }, 30_000);
});
