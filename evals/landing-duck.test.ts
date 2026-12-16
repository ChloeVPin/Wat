/**
 * The landing page's scroll duck (apps/web-demo/src/landing/duck-plan.ts): it stays on its perch
 * while that's in view, goes to perches that will still be in view when it lands, flies alongside
 * when there are none, never changes its mind back and forth, and every jump starts where it is and
 * ends on its perch without a jump in between. Its drawing is the library's duck.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bowed, decide, flight, flyAt, HOME_SCROLL, jumpMs, keeps, laneX, perchFor, type Aim, type Plan, type Point, type Spot } from "../apps/web-demo/src/landing/duck-plan.ts";

const spot = (id: string, x: number, y: number, face: 1 | -1 = 1): Spot => ({ id, x, y, face, turn: true, prop: null, mood: "plain" });

// Roughly the page at 1440 by 900: the icon, the film's top edge, the download row, the headings, the footer.
const SPOTS = [spot("home", 713, 214), spot("film", 1140, 617, -1), spot("download", 345, 1739), spot("new-0-1-4", 590, 1984), spot("new-0-1-3", 801, 2812, -1), spot("how", 792, 4250, -1), spot("closing", 918, 5453, -1), spot("footer", 865, 5821, -1)];
const VIEW = 900;
const MAX = 5336;
const CEILING = 88;
const PLAN: Plan = { spots: SPOTS, view: VIEW, scale: 1, ceiling: CEILING, lane: 1100, lanes: [{ t: 607, b: 1392, x: 1389 }] };
const HOME: Point = { x: 713, y: 214 };
const at = (i: number): Point => ({ x: SPOTS[i]!.x, y: SPOTS[i]!.y });

describe("where it goes", () => {
  it("home is the icon, at the top of the page only", () => {
    expect(decide(PLAN, 3, at(3), 0, 0, true, 0)).toBe(0);
    expect(decide(PLAN, "lane", HOME, HOME_SCROLL - 1, -400, false, 0)).toBe(0);
    expect(keeps(PLAN, 0, HOME_SCROLL - 1, 0, 0)).toBe(true);
    expect(keeps(PLAN, 0, HOME_SCROLL + 1, 0, 0)).toBe(false);
  });

  it("a gentle first scroll takes it out of the icon onto the film; a hard flick, alongside", () => {
    expect(decide(PLAN, 0, HOME, 30, 400, false, 0)).toBe(1);
    expect(decide(PLAN, 0, HOME, 30, 3000, false, 0)).toBe("lane");
  });

  it("it stays on its perch while that's in view, and leaves it as it goes", () => {
    const film = SPOTS[1]!.y;
    expect(decide(PLAN, 1, at(1), film - 400, 300, false, 0)).toBe(1);
    expect(decide(PLAN, 1, at(1), film - CEILING, 300, false, 0)).not.toBe(1);
    // Back up the page, it leaves it as that slides out of the bottom.
    expect(decide(PLAN, 3, at(3), SPOTS[3]!.y - VIEW + 5, -300, false, 0)).not.toBe(3);
  });

  it("at rest it sits on the perch in view nearest where you read, or flies alongside if none is", () => {
    // The download row and the heading under it are both in view; the row is nearer the middle.
    expect(perchFor(PLAN, HOME, 1739 - 0.42 * VIEW, 0, true)).toBe(2);
    // Between the 0.1.3 heading and the how-it-works heading there is nothing to sit on.
    expect(perchFor(PLAN, HOME, 3200, 0, true)).toBe(null);
    expect(decide(PLAN, "lane", HOME, 3200, 0, true, 0)).toBe("lane");
  });

  it("while the page moves, it only takes perches it can stay on a while", () => {
    for (let s = HOME_SCROLL; s < MAX; s += 37) {
      for (const vel of [-2500, -900, -300, 300, 900, 2500]) {
        const i = perchFor(PLAN, at(2), s, vel, false);
        if (i === null) continue;
        const t = (jumpMs(Math.hypot(SPOTS[i]!.x - SPOTS[2]!.x, SPOTS[i]!.y - SPOTS[2]!.y)) + 120) / 1000;
        for (const ahead of [0, t, t + 0.7]) {
          const y = SPOTS[i]!.y - s - vel * ahead;
          expect(y).toBeGreaterThanOrEqual(CEILING);
          expect(y).toBeLessThanOrEqual(VIEW);
        }
      }
    }
    // Fast enough, there's none: it flies alongside.
    expect(perchFor(PLAN, at(2), 2000, 2500, false)).toBe(null);
  });

  it("at rest it never goes back and forth: where it decides to go, it decides to stay", () => {
    for (let s = 0; s <= MAX; s += 11) {
      const a = decide(PLAN, "lane", HOME, s, 0, true, 0);
      if (a === "lane") continue;
      expect(decide(PLAN, a, at(a), s, 0, true, 0)).toBe(a);
    }
  });
});

/**
 * The page scrolled at `speed` px/s from top to bottom, then at rest; the duck deciding every frame
 * as ScrollDuck does (sticking to a decision for 300 ms) and landing when its jump is over.
 */
function run(speed: number) {
  let aim: Aim = 0;
  let pos = HOME;
  let decidedAt = -1e9;
  let landAt = 0;
  let movedAt = 0;
  let changes = 0;
  const landings: { i: number; y: number }[] = [];
  const end = (MAX / speed) * 1000;
  for (let t = 0; t < end + 2000; t += 16) {
    const scroll = Math.min(MAX, (speed * t) / 1000);
    const vel = t < end ? speed : 0;
    if (t < end) movedAt = t;
    const resting = t - movedAt > 160;
    const left = typeof aim === "number" && t < landAt ? landAt - t : 0;
    const next = decide(PLAN, aim, pos, scroll, vel, resting, left);
    if (next !== aim && (t - decidedAt > 300 || next === 0)) {
      changes++;
      decidedAt = t;
      aim = next;
      landAt = typeof aim === "number" ? t + jumpMs(Math.hypot(SPOTS[aim]!.x - pos.x, SPOTS[aim]!.y - pos.y)) : t + 600;
    }
    if (typeof aim === "number" && t >= landAt && (pos.x !== SPOTS[aim]!.x || pos.y !== SPOTS[aim]!.y)) {
      pos = at(aim);
      landings.push({ i: aim, y: SPOTS[aim]!.y - scroll });
    }
  }
  return { aim, changes, landings, seconds: (end + 2000) / 1000 };
}

describe("down the whole page", () => {
  for (const speed of [150, 400, 900, 2000]) {
    it(`at ${speed} px/s it lands only on perches in view, changes its mind rarely, and ends up sitting`, () => {
      const r = run(speed);
      for (const l of r.landings) {
        expect(l.y).toBeGreaterThanOrEqual(CEILING - 1);
        expect(l.y).toBeLessThanOrEqual(VIEW);
      }
      expect(r.changes / r.seconds).toBeLessThan(2);
      // At the bottom of the page, at rest: on the closing heading or the footer.
      expect([6, 7]).toContain(r.aim);
    });
  }
  it("read slowly, it sits on what you read on the way", () => {
    const seen = new Set(run(150).landings.map((l) => SPOTS[l.i]!.id));
    for (const id of ["film", "download", "new-0-1-3", "how"]) expect(seen).toContain(id);
  });
});

describe("a jump", () => {
  const cases: [Point, Point, number][] = [
    [at(1), at(2), 1100],
    [at(2), at(3), 1500],
    [{ x: 1389, y: 3000 }, at(4), 2500],
    [at(4), at(5), 3800],
    [{ x: 713, y: 100 }, at(1), 300], // from off the top of the window: it comes in from the edge
  ];
  it("starts where it is (or just past the window's edge), ends on its perch, and takes 480 to 1300 ms", () => {
    for (const [from, to, scroll] of cases) {
      const f = flight(from, to, scroll, VIEW, CEILING);
      const a = flyAt(f, 0);
      const b = flyAt(f, f.dur);
      expect(a.y).toBeCloseTo(Math.max(scroll - 12, Math.min(scroll + VIEW + CEILING, from.y)), 6);
      expect(a.x).toBeCloseTo(from.x, 6);
      expect(b.x).toBeCloseTo(to.x, 6);
      expect(b.y).toBeCloseTo(to.y, 6);
      expect(b.done).toBe(true);
      expect(f.dur).toBeGreaterThanOrEqual(480);
      expect(f.dur).toBeLessThanOrEqual(1300);
    }
  });

  it("never darts: no frame moves it more than 40 px, bowed round words or not", () => {
    for (const [from, to, scroll] of cases) {
      const straight = flight(from, to, scroll, VIEW, CEILING);
      for (const f of [straight, bowed(straight, Math.min(from.x, to.x) - 160, VIEW), bowed(straight, Math.max(from.x, to.x) + 160, VIEW)]) {
        let last = flyAt(f, 0);
        for (let t = 16; t <= f.dur + 16; t += 16) {
          const p = flyAt(f, t);
          expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThan(40);
          last = p;
        }
      }
    }
  });

  it("a bow round some words makes it take longer, and it still lands on its perch", () => {
    const f = flight(at(2), at(3), 1500, VIEW, CEILING);
    const g = bowed(f, 100, VIEW);
    expect(g.dur).toBeGreaterThanOrEqual(f.dur);
    expect(flyAt(g, g.dur).x).toBeCloseTo(at(3).x, 6);
    expect(flyAt(g, g.dur / 2).x).toBeCloseTo(100, 6);
  });

  it("rises no higher than the ceiling when it starts on the screen", () => {
    for (const [from, to, scroll] of cases.slice(0, 4)) {
      const f = flight(from, to, scroll, VIEW, CEILING);
      for (let t = 0; t <= f.dur; t += 8) expect(flyAt(f, t).y).toBeGreaterThanOrEqual(Math.min(scroll + CEILING, from.y, to.y) - 0.5);
    }
  });
});

describe("flying alongside", () => {
  it("beside the film while that's level with it, beside the words elsewhere", () => {
    expect(laneX(PLAN, 900)).toBe(1389);
    expect(laneX(PLAN, 300)).toBe(1100);
    expect(laneX(PLAN, 2400)).toBe(1100);
  });
});

describe("its drawing", () => {
  it("duck-ink.ts is what the library's duck draws (else: tsx apps/web-demo/scripts/landing-duck.tsx)", () => {
    const root = path.resolve(__dirname, "..");
    const out = execFileSync(path.join(root, "node_modules/.bin/tsx"), ["apps/web-demo/scripts/landing-duck.tsx", "--check"], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/up to date/);
  }, 30_000);
});
