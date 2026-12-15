/**
 * Where the scroll duck is, as a pure function of how far the page is scrolled.
 *
 * The duck sits on a stop (the app icon, the top edge of the film, a button, a heading...) and
 * hops to the next one as the page scrolls. Every position is in document pixels, so while it sits
 * it scrolls with what it sits on, like any other thing on the page. A hop takes a window of the
 * scroll: it takes off as its stop nears the top of the screen (or sooner, when the next stop is
 * close), and lands as the next stop reaches the upper middle. On screen that is a hop from high
 * to lower down, whatever the distance between the stops in the page.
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

export type Hop = {
  /** Scroll offsets: the crouch starts, it takes off, it lands. */
  crouch: number;
  take: number;
  land: number;
  /** How far above the higher end, on screen, the arc rises (px). */
  lift: number;
  /** A long hop: it flaps on the way. */
  long: boolean;
  /** The arc's depth (see hopPoint), worked out once. */
  depth: number;
  /**
   * How much quicker than the scroll the hop starts (and slower it ends), -0.5 to 0.6: enough,
   * where it can be, that it rises off its stop instead of sinking into it as the page goes up.
   */
  rush: number;
  /**
   * A long hop's swing out beside the column of text, so that on its way down it flies past the
   * words instead of across them (null: straight, where there's no room). `x` is where it goes
   * to; it is out by `out` (a share of the hop) and starts back in at `back`.
   */
  swing: Swing | null;
};

export type Swing = { x: number; out: number; back: number };

export type Plan = { spots: Spot[]; hops: Hop[]; view: number; scale: number };

/** Where on the screen (a share of its height) a stop is left, and landed on. */
const TAKE_AT = 0.16;
const LAND_AT = 0.5;

/**
 * The scroll windows of the hops between `spots` (spots[0] is home: it leaves at the first bit of
 * scroll). `view` is the window's height, `max` the furthest the page scrolls, `height` how tall
 * the duck stands (its arc never takes it off the top of the screen).
 */
export function schedule(spots: Spot[], view: number, max: number, height = 60): Hop[] {
  const n = spots.length - 1;
  if (n < 1) return [];
  const minHop = 0.24 * view;
  // A hop over more than about a screen would crawl; the one far hop (down behind the film) is out
  // of sight most of the way.
  const maxHop = 1.0 * view;
  const rest = 0.1 * view;
  const firstCrouch = Math.min(36, 0.05 * view);
  const take: number[] = [];
  const land: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = spots[k]!;
    const b = spots[k + 1]!;
    const idealLand = b.y - LAND_AT * view;
    let t: number;
    if (k === 0) t = firstCrouch;
    else {
      t = Math.min(a.y - TAKE_AT * view, idealLand - minHop);
      t = Math.max(t, idealLand - maxHop, land[k - 1]! + rest);
    }
    take.push(t);
    land.push(Math.max(idealLand, t + minHop));
  }
  // The last landing has to happen before the page runs out: pull the end in, then make room
  // backwards (hops get shorter, rests shorter), keeping the first take-off where it is.
  const end = Math.max(0, max - 2);
  if (land[n - 1]! > end) {
    land[n - 1] = end;
    for (let k = n - 1; k >= 0; k--) {
      const shortest = k === n - 1 ? 0.6 * minHop : minHop;
      if (take[k]! > land[k]! - shortest) take[k] = land[k]! - shortest;
      if (k > 0 && land[k - 1]! > take[k]! - 0.5 * rest) land[k - 1] = take[k]! - 0.5 * rest;
    }
  }
  // Still no room (a very short page, or a very tall window): share the scroll out evenly.
  const ok = take.every((t, k) => t >= (k ? land[k - 1]! : 0) && land[k]! > t + 8);
  if (!ok) {
    const span = Math.max(n * 40, end - firstCrouch);
    for (let k = 0; k < n; k++) {
      take[k] = firstCrouch + (span * k) / n;
      land[k] = firstCrouch + (span * (k + 0.8)) / n;
    }
  }
  return take.map((t, k) => {
    const a = spots[k]!;
    const b = spots[k + 1]!;
    const prev = k ? land[k - 1]! : 0;
    const crouch = Math.max(prev + 0.4 * (t - prev), t - Math.min(0.06 * view, 60));
    const ay = a.y - t;
    const by = b.y - land[k]!;
    const onScreen = Math.hypot(b.x - a.x, by - ay);
    const top = Math.max(height + 12, Math.min(ay, by) - Math.min(90, Math.max(26, 0.09 * view, 0.12 * onScreen)));
    const hop: Hop = { crouch: k === 0 ? 0 : crouch, take: t, land: land[k]!, lift: 0, long: onScreen > 0.32 * view, depth: 0, rush: 0, swing: null };
    return arc(hop, a, b, Math.max(0, Math.min(ay, by) - top));
  });
}

/**
 * Give a hop from `a` to `b` an arc that rises `lift` above its higher end, on the screen. `level`
 * lets it start slower than the scroll too, so that it leaves its stop level instead of rising
 * off it (off a button with words just above).
 */
export function arc(h: Hop, a: Spot, b: Spot, lift: number, level = false): Hop {
  const ay = a.y - h.take;
  const by = b.y - h.land;
  h.lift = lift;
  h.depth = arcDepth(ay, by, Math.min(ay, by) - lift);
  // In the page, it leaves its stop at (by - ay - depth) * speed + (land - take) a unit of the
  // hop: not downward, if the start is quick enough (and, `level`, not upward either).
  const rise = h.depth - (by - ay);
  h.rush = rise > 0 ? Math.min(0.6, Math.max(level ? -0.5 : 0, (h.land - h.take) / rise - 1)) : 0.6;
  return h;
}

/** Where the plan has the duck at scroll offset `s`. */
export type At =
  | { kind: "sit"; spot: number; crouch: number; next: number }
  | { kind: "hop"; hop: number; p: number };

export function at(plan: Plan, s: number): At {
  const { hops } = plan;
  for (let k = 0; k < hops.length; k++) {
    const h = hops[k]!;
    if (s < h.take) {
      const crouch = h.take > h.crouch ? clamp01((s - h.crouch) / (h.take - h.crouch)) : 0;
      return { kind: "sit", spot: k, crouch, next: k + 1 };
    }
    if (s < h.land) return { kind: "hop", hop: k, p: (s - h.take) / (h.land - h.take) };
  }
  return { kind: "sit", spot: hops.length, crouch: 0, next: -1 };
}

/** The duck mid-hop: document position, and on-screen velocity per unit of p (for its pitch and facing). */
export function hopPoint(plan: Plan, k: number, p: number) {
  const here = path(plan, k, p);
  const e = 0.004;
  const lo = path(plan, k, Math.max(0, p - e));
  const hi = path(plan, k, Math.min(1, p + e));
  const span = Math.min(1, p + e) - Math.max(0, p - e);
  return { x: here.x, y: here.ys + here.s, dx: (hi.x - lo.x) / span, dy: (hi.ys - lo.ys) / span };
}

/** Just where the duck is mid-hop, in the page (for trying paths out). */
export function hopXY(plan: Plan, k: number, p: number) {
  const here = path(plan, k, p);
  return { x: here.x, y: here.ys + here.s };
}

function path(plan: Plan, k: number, u: number) {
  const h = plan.hops[k]!;
  const a = plan.spots[k]!;
  const b = plan.spots[k + 1]!;
  const q = u + h.rush * u * (1 - u);
  // On screen it goes from where its stop is at take-off to where the next is at landing, on a
  // parabola through both whose top is `lift` above the higher end...
  const ay = a.y - h.take;
  const by = b.y - h.land;
  const ys = ay + (by - ay) * q - h.depth * q * (1 - q);
  // ...a little quicker sideways at the start, as a jump is...
  let x = a.x + (b.x - a.x) * (1 - Math.pow(1 - q, 1.3));
  // ...and out beside the text and back in, on a long hop that would cross it.
  // (Out while it is still up by the stop it left, back in only over the space above the next.)
  const w = h.swing;
  if (w) x += (w.x - x) * smooth(0.03, w.out, q) * (1 - smooth(w.back, 0.985, q));
  return { x, ys, s: h.take + (h.land - h.take) * u };
}

/** 0 before a, 1 after b, smooth between. */
function smooth(a: number, b: number, t: number): number {
  const u = clamp01((t - a) / (b - a));
  return u * u * (3 - 2 * u);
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
