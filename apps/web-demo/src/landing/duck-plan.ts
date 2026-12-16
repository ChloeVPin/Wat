/**
 * Where the scroll duck goes, as pure functions.
 *
 * The duck keeps you company down the page. While you read, it sits on something near what you're
 * reading (the app icon, the film's top edge, the download row, each heading, the rules of a list,
 * the footer). When its perch is about to leave the window, it hops to another one that will still
 * be in view when it lands; when none will be (the page is moving fast), it flies alongside you, in
 * the margin, until there is one. Every move is a jump of its own, timed like one: a crouch, an arc
 * under gravity, a landing. Both ends of a jump are points in the page, so the page can keep
 * scrolling under it and it still lands exactly on its perch. It never snaps to a place and never
 * hangs in the air because the page stopped.
 */

export type Prop = "glasses" | "hardhat" | "magnifier" | "pencil" | "partyhat" | "nightcap";
export type Mood = "wat" | "plain" | "happy" | "asleep";

/** A place the duck sits: the middle of its belly, in document pixels. */
export type Spot = {
  id: string;
  x: number;
  y: number;
  /** 1 faces right, -1 left. */
  face: 1 | -1;
  /** Whether it may turn round to look at the pointer (there is room for it facing either way). */
  turn: boolean;
  prop: Prop | null;
  mood: Mood;
};

/**
 * Everything measured once per layout. `ceiling`: how far below the top of the window a perch must
 * be for the whole duck to show above it (px). `lane`: where across it flies alongside the page,
 * beside the words (or at the window's right edge, its head peeking in, with no room beside them);
 * `lanes`: other places across for stretches of the page (from `t` to `b`) that are wider, like the film.
 */
export type Plan = {
  spots: Spot[];
  view: number;
  scale: number;
  ceiling: number;
  lane: number;
  lanes: { t: number; b: number; x: number }[];
};

/** Where across the duck flies alongside the page at document height `y`. */
export function laneX(plan: Plan, y: number): number {
  for (const l of plan.lanes) if (y >= l.t && y <= l.b) return l.x;
  return plan.lane;
}

/** Scrolled less than this, the duck is home, in the icon. */
export const HOME_SCROLL = 24;
/** Flying alongside, it keeps about this far down the window (a share of its height). */
export const LANE_AT = 0.38;
/** While the page moves it settles on a perch that will be here when it lands (shares of the window). */
const LAND_LOW = 0.12;
const LAND_HIGH = 0.66;
/** It aims for perches near here, where you read. */
const READ_AT = 0.42;

/** Where the duck is going: a stop (its index) or the lane alongside the page. */
export type Aim = number | "lane";

/** How long a jump of `d` px is in the air, in ms. */
export const jumpMs = (d: number) => Math.max(480, Math.min(1300, 420 + 0.58 * d));

/** Where stop `s` is on the screen (px from the window's top) `ahead` s from now, the page going at `vel` px/s. */
const screenAt = (s: Spot, scroll: number, vel: number, ahead: number) => s.y - scroll - vel * ahead;
/** While the page moves, it lands only where it can then stay this long (s), not to be off again at once. */
const DWELL = 0.7;

/** Whether a perch `y` px from the top of the window shows the whole duck. */
export function inView(plan: Plan, y: number): boolean {
  return y >= plan.ceiling && y <= plan.view - 10;
}

/**
 * Whether the duck can stay with stop `i` (on it, or on its way there and landing in `ahead` s):
 * the perch is in view with a little room, now and when it would land. Home is home only at the top.
 */
export function keeps(plan: Plan, i: number, scroll: number, vel: number, ahead: number): boolean {
  if (i === 0) return scroll < HOME_SCROLL;
  const s = plan.spots[i];
  if (!s || scroll < HOME_SCROLL) return false;
  const now = screenAt(s, scroll, 0, 0);
  const then = screenAt(s, scroll, vel, ahead);
  return roomy(plan, Math.min(now, then)) && roomy(plan, Math.max(now, then));
}

/** In view with a little room to spare (px from the top of the window). */
const roomy = (plan: Plan, y: number) => y >= plan.ceiling + 0.03 * plan.view && y <= plan.view - 10;

/**
 * The perch to go to from `from`, or null to fly alongside. It must be in view now, and where it
 * will be once the duck gets there (the page going on at `vel` px/s) must be well inside the
 * window; with the page at rest, anywhere in view. Of those, the one nearest where you read.
 */
export function perchFor(plan: Plan, from: Point, scroll: number, vel: number, resting: boolean): number | null {
  const { spots, view, ceiling } = plan;
  if (scroll < HOME_SCROLL) return 0;
  const lo = ceiling + (resting ? 0.04 : LAND_LOW) * view;
  const hi = resting ? view - 20 : LAND_HIGH * view;
  let best: number | null = null;
  let bestOff = Infinity;
  for (let i = 1; i < spots.length; i++) {
    const s = spots[i]!;
    if (!inView(plan, screenAt(s, scroll, 0, 0))) continue;
    const t = (jumpMs(Math.hypot(s.x - from.x, s.y - from.y)) + 120) / 1000;
    const at = screenAt(s, scroll, resting ? 0 : vel, t);
    if (at < lo || at > hi) continue;
    if (!resting && !roomy(plan, screenAt(s, scroll, vel, t + DWELL))) continue;
    const off = Math.abs(at - READ_AT * view);
    if (off < bestOff) {
      best = i;
      bestOff = off;
    }
  }
  return best;
}

/**
 * Where the duck goes next, given where it's going now (`aim`), where it is, and the page: at
 * `scroll`, moving `vel` px/s, at rest or not. `left`: ms until it lands, if it's in the air on
 * its way to a stop. It stays with its stop for as long as that stop will be in view; leaving the
 * icon, it goes onto the film if that's in view; otherwise it takes the best perch, or the lane.
 * Staying needs less room than choosing, so it never goes back and forth on the same spot.
 */
export function decide(plan: Plan, aim: Aim, pos: Point, scroll: number, vel: number, resting: boolean, left: number): Aim {
  if (scroll < HOME_SCROLL) return 0;
  if (aim !== "lane" && aim !== 0 && keeps(plan, aim, scroll, vel, left > 0 ? left / 1000 : 0.15)) return aim;
  const film = plan.spots[1];
  if (aim === 0 && film && keeps(plan, 1, scroll, vel, 0.75)) return 1;
  return perchFor(plan, pos, scroll, vel, resting) ?? "lane";
}

export type Point = { x: number; y: number };

/** A jump from `from` to `to` (document px), `dur` ms in the air. */
export type Flight = {
  from: Point;
  to: Point;
  dur: number;
  /** The arc's depth (see arcDepth). */
  depth: number;
  /** Where across it is halfway, out beside the words in between (null: straight). */
  side: number | null;
  /** It came in from off the screen (above or below): no ceiling for it. */
  entering: boolean;
  /** A long way (over a third of the window): it flies, flapping, and brakes before it lands. */
  long: boolean;
};

/**
 * A jump from `from` to `to`, seen from scroll offset `scroll`. A duck whose stop has gone off the
 * screen doesn't make the whole trip in view: it comes in from just past the edge. A jump takes
 * longer the further it goes (480 to 1150 ms), and rises a little above its higher end, never
 * above `ceiling` px from the top of the window unless it starts there.
 */
export function flight(from: Point, to: Point, scroll: number, view: number, ceiling: number, side: number | null = null): Flight {
  const top = scroll - 12;
  const bottom = scroll + view + ceiling;
  const start = { x: from.x, y: Math.max(top, Math.min(bottom, from.y)) };
  const entering = start.y !== from.y || from.y < scroll + ceiling;
  const d = Math.hypot(to.x - start.x, to.y - start.y);
  const dur = jumpMs(d);
  const high = Math.min(start.y, to.y);
  let apex = high - Math.max(22, Math.min(110, 28 + 0.16 * d));
  if (entering) apex = high - 10;
  else apex = Math.max(apex, Math.min(high, scroll + ceiling));
  return { from: start, to, dur, depth: arcDepth(start.y, to.y, apex), side, entering, long: d > 0.35 * view };
}

/**
 * How far through the jump it is at `t` ms after take-off (0 to 1). A hop is steady, a touch soft at
 * each end, so its arc falls the way a thrown thing does; a long flight eases out of the air,
 * wings braking, instead of hitting the ground at its fastest.
 */
export function progress(f: Flight, t: number): number {
  const u = clamp01(t / f.dur);
  const soft = u * u * (3 - 2 * u);
  return f.long ? 0.3 * u + 0.7 * soft : 0.84 * u + 0.16 * soft;
}

/** Where the duck is `t` ms after take-off (document px), and its velocity there (px per unit of the jump). */
export function flyAt(f: Flight, t: number) {
  const q = progress(f, t);
  const { from: a, to: b, depth, side } = f;
  const y = a.y + (b.y - a.y) * q - depth * q * (1 - q);
  const dy = b.y - a.y - depth * (1 - 2 * q);
  let x: number;
  let dx: number;
  if (side === null) {
    x = a.x + (b.x - a.x) * q;
    dx = b.x - a.x;
  } else {
    // A curve that passes through `side` halfway.
    const c = 2 * side - (a.x + b.x) / 2;
    x = (1 - q) * (1 - q) * a.x + 2 * q * (1 - q) * c + q * q * b.x;
    dx = 2 * (1 - q) * (c - a.x) + 2 * q * (b.x - c);
  }
  return { x, y, dx, dy, q, done: t >= f.dur };
}

/**
 * The jump `f`, bowed out through `side` halfway across (null: straight), and timed for the way
 * it now goes: a bow round some words makes the path longer, so the jump takes longer too and the
 * duck never darts.
 */
export function bowed(f: Flight, side: number | null, view: number): Flight {
  const g = { ...f, side };
  let len = 0;
  let prev = flyAt({ ...g, dur: 1, long: false }, 0);
  for (let i = 1; i <= 24; i++) {
    const p = flyAt({ ...g, dur: 24, long: false }, i);
    len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  // (Measured along the arc, less what a straight jump's own arc adds, which jumpMs already allows for.)
  const straight = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y);
  const d = side === null ? straight : Math.max(straight, len - 0.2 * f.depth);
  return { ...g, dur: jumpMs(d), long: d > 0.35 * view };
}

/** c such that min over p of ay + (by - ay) p - c p (1 - p) is `top`. */
function arcDepth(ay: number, by: number, top: number): number {
  let lo = 0;
  let hi = 8 * (Math.max(ay, by) - top) + 1;
  for (let i = 0; i < 40; i++) {
    const c = (lo + hi) / 2;
    const p = clamp01(0.5 - (by - ay) / (2 * c));
    const min = ay + (by - ay) * p - c * p * (1 - p);
    if (min > top) lo = c;
    else hi = c;
  }
  return (lo + hi) / 2;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* ---------------------------------------------------------------------------------------
 * The duck's outline, for keeping it off words and buttons: boxes in its own units (facing
 * right, belly's middle at the origin, y down), with what it wears.
 * ------------------------------------------------------------------------------------- */

export type Box = { l: number; t: number; r: number; b: number };

const BODY_BOXES: Box[] = [
  { l: -24, t: -21, r: 22, b: 0 }, // belly
  { l: -36, t: -29, r: -24, b: -7 }, // tail
  { l: 22, t: -23, r: 32, b: -4 }, // chest
  { l: -1, t: -53, r: 32, b: -21 }, // head
  { l: 28, t: -42, r: 43, b: -30 }, // beak
];
const PROP_BOXES: Record<Prop, Box[]> = {
  glasses: [{ l: 2, t: -45, r: 29, b: -33 }],
  hardhat: [{ l: 0, t: -63, r: 37, b: -44 }],
  magnifier: [{ l: 37, t: -50, r: 59, b: -24 }],
  pencil: [{ l: 30, t: -32, r: 48, b: -2 }],
  partyhat: [{ l: 4, t: -78, r: 27, b: -46 }],
  nightcap: [{ l: -18, t: -63, r: 30, b: -35 }],
};

/** The duck's boxes in document pixels, sitting at (x, y), `scale` px a unit, facing `face`. */
export function outline(x: number, y: number, scale: number, face: 1 | -1, prop: Prop | null): Box[] {
  const boxes = prop ? [...BODY_BOXES, ...PROP_BOXES[prop]] : BODY_BOXES;
  return boxes.map((b) =>
    face === 1
      ? { l: x + b.l * scale, r: x + b.r * scale, t: y + b.t * scale, b: y + b.b * scale }
      : { l: x - b.r * scale, r: x - b.l * scale, t: y + b.t * scale, b: y + b.b * scale },
  );
}

/** Whether two boxes overlap by more than `slack` px each way (touching is sitting, not covering). */
export function overlaps(a: Box, b: Box, slack = 2): boolean {
  return Math.min(a.r, b.r) - Math.max(a.l, b.l) > slack && Math.min(a.b, b.b) - Math.max(a.t, b.t) > slack;
}
