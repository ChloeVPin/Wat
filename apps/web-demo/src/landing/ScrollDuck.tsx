import { useLayoutEffect, useRef } from "react";
import { BELLY_X, BODY, EYES, MARKS, PENCIL, PENCIL_WING, POINT_WING, PROPS, TILE, WING } from "./duck-ink";
import { bowed, clamp01, decide, flight, flyAt, LANE_AT, laneX, outline, overlaps, type Aim, type Box, type Flight, type Mood, type Plan, type Point, type Prop, type Spot } from "./duck-plan";
import { Ink } from "./DuckInk";

/**
 * The duck that leaves the app icon and comes down the page with you.
 *
 * It sits on something near what you're reading and keeps you company as you scroll: it stays on
 * its perch while that's in view, hops to another that will still be in view when it lands, and
 * flies alongside the words while the page moves too fast for that (duck-plan.ts decide). Getting
 * anywhere is a jump with its own timing (a crouch, an arc, a landing), so it never snaps however
 * fast the page moves and never hangs in the air when the page stops. Its perches are the elements
 * marked data-duck-stop and the rules of long lists, measured on load, on resize and once the fonts
 * are in, never while scrolling. The layer is one absolutely positioned element in the page, so a
 * duck that sits scrolls with what it sits on in the compositor; only jumps and flying alongside
 * move it, by transform.
 *
 * Everything else is secondary motion on top of that: a squash before it jumps and on landing, a
 * stretch in the air, wings that flap on long hops, an eye that follows the pointer, blinks, a
 * flinch when the pointer comes too close, and something to wear at most stops. One
 * requestAnimationFrame loop drives it and sleeps once nothing is moving; nothing in the loop reads
 * layout. It never takes pointer events. With reduced motion the page draws the duck in the icon
 * instead, and this isn't mounted.
 */
export function ScrollDuck() {
  const layer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = layer.current;
    if (!root) return;
    const q = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
    const el = {
      pos: q<HTMLDivElement>(".duck-pos"),
      enter: q<HTMLDivElement>(".duck-enter"),
      pose: q<SVGGElement>(".duck-pose"),
      eye: q<SVGGElement>(".duck-eye"),
      wing: q<SVGGElement>(".duck-wing"),
      wings: { stand: q<SVGGElement>(".duck-wing"), pencil: q<SVGGElement>(".duck-wing-pencil"), point: q<SVGGElement>(".duck-wing-point") },
      faces: Object.fromEntries((["wat", "plain", "happy", "asleep"] as const).map((m) => [m, q<SVGGElement>(`.duck-face-${m}`)])) as Record<Mood, SVGGElement>,
      props: Object.fromEntries(PROP_NAMES.map((p) => [p, q<SVGGElement>(`.duck-prop-${p}`)])) as Record<Prop, SVGGElement>,
      bang: q<SVGGElement>(".duck-bang"),
      z: q<HTMLDivElement>(".duck-z"),
    };

    let plan: Plan | null = null;
    let inkMap: InkMap | null = null;
    let view = window.innerHeight;
    // Where it's on or going to (a stop, or the lane alongside the page), and the jump it's making (if any).
    let heading: Aim = 0;
    let fly: Flight | null = null;
    let flyFrom = 0;
    let crouchMs = 0;
    let pos: Point = { x: 0, y: 0 };
    // Flying alongside, it goes with you: with the scroll, a little behind it (on a spring, so it's
    // smooth in the page even when the page moves in steps), and never far enough behind to leave
    // the window. A jump there is made in that moving frame; `inFrame`: the jump under way is.
    const frame0 = { x: 0, v: 0 };
    let inFrame = false;
    // Where that frame was when the jump under way left its perch (see below).
    let flyS0 = 0;
    let decidedAt = -1e9;
    // Where across the lane is (beside the words, or beside the film), eased from one to the other.
    const across = { x: 0, v: 0 };
    let scrolledAt = -1e9;
    const hover = { x: 0, v: 0 };
    // What it wears and how it looks, from the stop it last sat on (it changes them as it lands).
    let wearing: Prop | null = null;
    let feeling: Mood = "wat";
    // How fast the page is moving (px/s), for where it looks with no pointer about.
    // (Over the last third of a second, and eased: a mouse wheel moves the page in steps, and a
    // frame's step is no measure of its speed.)
    let lastScroll = window.scrollY;
    let scrollVel = 0;
    const recentScroll: { t: number; s: number }[] = [];
    const pointer = { x: 0, y: 0, t: -1e9, fine: window.matchMedia("(hover: hover) and (pointer: fine)").matches };
    // Springs: squash and stretch, which way it faces, where it looks, a flinch, each prop's pop.
    const squash = { x: 0, v: 0 };
    const flip = { x: 1, v: 0 };
    const look = { x: 0, y: 0, vx: 0, vy: 0 };
    const flinch = { x: 0, v: 0, dir: 1, last: -1e9, inside: false };
    const pops = Object.fromEntries(PROP_NAMES.map((p) => [p, { x: 0, v: 0 }])) as Record<Prop, { x: number; v: number }>;
    let face: 1 | -1 = 1;
    let behindSince = 0;
    let blinkAt = -1e9;
    let blinkTwice = false;
    let blinkTimer = 0;
    let sitSince = -1e9;
    let wasHop = false;
    let lastAt = "";
    let raf = 0;
    let last = 0;
    let flapPhase = 0;
    let first = true;
    const written = new Map<Element, string>();

    /** Set a transform (style, or the SVG attribute) or an opacity, only when it changes. */
    function write(node: Element, value: string, how: "style" | "attr" = "style") {
      if (written.get(node) === value) return;
      written.set(node, value);
      if (how === "attr") node.setAttribute("transform", value);
      else (node as HTMLElement).style.transform = value;
    }
    const shown = new Map<Element, boolean>();
    function show(node: Element, on: boolean) {
      if (shown.get(node) === on) return;
      shown.set(node, on);
      (node as HTMLElement).style.opacity = on ? "1" : "0";
    }

    function measureNow() {
      view = window.innerHeight;
      const measured = measure(root!);
      if (!measured) return;
      const next = measured.plan;
      plan = next;
      inkMap = measured.ink;
      root!.dataset.stops = next.spots.map((s) => s.id).join(" ");
      if (heading !== "lane") heading = Math.min(heading, next.spots.length - 1);
      // A jump on its way lands where its stop is now.
      if (fly && heading !== "lane") fly.to = { x: next.spots[heading]!.x, y: next.spots[heading]!.y };
      const home = next.spots[0]!;
      const tile = docBox(document.querySelector<HTMLElement>(".app-icon-tile"));
      if (tile) {
        el.enter.style.transformOrigin = `${(tile.l + tile.r) / 2 - home.x}px ${(tile.t + tile.b) / 2 - home.y}px`;
      }
      root!.style.setProperty("--duck-scale", String(next.scale));
      wake();
    }
    // Measured again when the page changes size or the fonts arrive (at most every 150 ms, and
    // once more after the last change), never in the scroll loop.
    let measureTimer = 0;
    let measuredAt = -1e9;
    const remeasure = () => {
      if (measureTimer) return;
      measureTimer = window.setTimeout(
        () => {
          measureTimer = 0;
          measuredAt = performance.now();
          measureNow();
        },
        Math.max(0, measuredAt + 150 - performance.now()),
      );
    };

    function wake() {
      if (raf || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    function scheduleBlink() {
      clearTimeout(blinkTimer);
      if (document.hidden) return;
      blinkTimer = window.setTimeout(
        () => {
          blinkAt = performance.now();
          blinkTwice = Math.random() < 0.22;
          wake();
          scheduleBlink();
        },
        2200 + Math.random() * 4200,
      );
    }

    /** A jump to `to`: straight, or bowed out beside the words it would cross, where there's room. */
    function jump(from: Point, to: Spot, scroll: number, scale: number, ceiling: number): Flight {
      const f = flight(from, { x: to.x, y: to.y }, scroll, view, ceiling);
      return inkMap ? bowed(f, sideFor(f, inkMap, scale, wearing, to.prop), view) : f;
    }

    function frame(now: number) {
      raf = 0;
      if (!plan) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      let busy = false;

      const scale = plan.scale;
      const spots = plan.spots;
      const scroll = window.scrollY;
      const ceiling = plan.ceiling;
      const jumped = Math.abs(scroll - lastScroll) > 1.5 * view;
      if (scroll !== lastScroll) scrolledAt = now;
      recentScroll.push({ t: now, s: scroll });
      while (recentScroll.length > 2 && now - recentScroll[1]!.t >= 320) recentScroll.shift();
      const since = recentScroll[0]!;
      const measured = now - since.t > 30 ? ((scroll - since.s) * 1000) / (now - since.t) : 0;
      scrollVel += (measured - scrollVel) * (1 - Math.exp(-dt / 0.1));
      lastScroll = scroll;
      if (Math.abs(scrollVel) > 4) busy = true;

      // 1. Where it should be: staying with its perch while that stays in view, else the best
      //    perch that will be in view when it lands, else the lane alongside the page. A change
      //    starts a jump there, from wherever it is: off its perch with a crouch, or straight on
      //    from the air. Where the page opens, or after a jump of the page itself (a link, find in
      //    page), it is simply there.
      const resting = now - scrolledAt > 160 && Math.abs(scrollVel) < 120;
      if (first || jumped) {
        frame0.x = scroll;
        frame0.v = 0;
      } else spring(frame0, scroll, 9, 1, dt);
      frame0.x = Math.max(scroll + ceiling + 6 - LANE_AT * view, Math.min(scroll + (0.8 - LANE_AT) * view, frame0.x));
      const acrossTo = laneX(plan, frame0.x + LANE_AT * view);
      if (first || jumped) {
        across.x = acrossTo;
        across.v = 0;
      } else spring(across, acrossTo, 5, 1, dt);
      const laneSpot: Point = { x: across.x, y: LANE_AT * view };
      if (first || jumped) {
        heading = decide(plan, -1, pos, scroll, 0, true, 0);
        fly = null;
        const at = heading === "lane" ? null : spots[heading]!;
        wearing = at ? at.prop : wearing;
        feeling = at ? at.mood : feeling;
      } else {
        const left = fly && heading !== "lane" ? Math.max(0, fly.dur + crouchMs - (now - flyFrom)) : 0;
        const next = decide(plan, heading, pos, scroll, scrollVel, resting, left);
        // Once it has made up its mind, it sticks to it for a moment (going home aside).
        if (next !== heading && (now - decidedAt > COMMIT_MS || next === 0)) {
          decidedAt = now;
          const airborne = !!fly || heading === "lane";
          // (A crouch is only ever on a perch, in the page.)
          const crouched = !!fly && now - flyFrom < crouchMs;
          const from = crouched ? fly!.from : pos;
          heading = next;
          if (heading === "lane") {
            // Off to fly alongside: no crouch, the page is going.
            fly = flight({ x: from.x, y: from.y - frame0.x }, laneSpot, 0, view, ceiling);
            inFrame = true;
            flyFrom = now;
            crouchMs = 0;
          } else {
            fly = jump(from, spots[heading]!, scroll, scale, ceiling);
            inFrame = false;
            flyS0 = frame0.x;
            if (!crouched) {
              flyFrom = now;
              const onScreen = from.y > scroll + ceiling && from.y < scroll + view;
              crouchMs = fly.entering || !onScreen || airborne || wasHop ? 0 : CROUCH_MS;
            }
          }
        }
      }
      const inLane = heading === "lane";
      if (inLane && fly) fly.to = { x: across.x, y: fly.to.y };

      // 2. Where that puts it.
      let x: number;
      let y: number;
      let pitch = 0;
      let want: 1 | -1 = face;
      let squashTo = 0;
      let prop: Prop | null = wearing;
      let mood: Mood = feeling;
      let spot: Spot | null = null;
      let flap = 0;
      let beat = false;
      let crouching = false;
      let lookTo = { x: 0, y: 0 };
      const target = inLane ? null : spots[heading as number]!;
      if (fly) {
        const t = now - flyFrom;
        busy = true;
        if (t < crouchMs) {
          // About to jump: it crouches, turned to where it's going.
          crouching = true;
          flyS0 = frame0.x;
          x = fly.from.x;
          y = fly.from.y;
          squashTo = -0.15 * easeInOut(t / crouchMs);
          if (Math.abs(fly.to.x - x) > 24) want = fly.to.x > x ? 1 : -1;
          lookTo = aim(fly.to.x - x, fly.to.y - y, 0.8);
        } else {
          const pt = flyAt(fly, t - crouchMs);
          // A jump to the lane is made in the moving frame. A jump to a perch starts in it too and
          // ends in the page: if the page moves while it's in the air, it takes off with you
          // instead of being carried off the screen with the page, and still lands on its perch.
          if (inFrame) pt.y += frame0.x;
          else pt.y += (1 - pt.q) * (frame0.x - flyS0);
          if (pt.done && inLane) {
            fly = null;
            x = pt.x;
            y = pt.y;
          } else if (pt.done) {
            fly = null;
            squash.v -= 3.4; // landing
            sitSince = now;
            wasHop = false;
            x = target!.x;
            y = target!.y;
          } else {
            x = pt.x;
            y = pt.y;
            if (!wasHop) squash.v += 2.6; // take-off
            wasHop = true;
            const q = pt.q;
            // It faces the way it's going across, and noses down as it falls, up as it rises.
            if (Math.abs(pt.dx) > 0.25 * Math.max(60, Math.abs(fly.to.x - fly.from.x))) want = pt.dx > 0 ? 1 : -1;
            const fade = clamp01(q / 0.12) * clamp01((1 - q) / 0.18);
            pitch = Math.max(-16, Math.min(22, ((Math.atan2(pt.dy, Math.abs(pt.dx) + 120) * 180) / Math.PI) * 0.32)) * fade;
            squashTo = 0.11 * Math.pow(Math.abs(1 - 2 * q), 1.5);
            // On a long jump it flaps; on a short one the wing just lifts a little.
            const long = fly.long;
            beat = long;
            flap = long ? Math.sin(Math.PI * clamp01((q - 0.08) / 0.78)) : 0.35 * Math.sin(Math.PI * q);
            // Near the end it's already dressed for where it lands.
            prop = q < 0.8 || !target ? wearing : target.prop;
            mood = soberOf(q < 0.8 || !target ? feeling : target.mood);
            lookTo = aim(fly.to.x - x, fly.to.y - y, 0.7);
          }
        }
      } else {
        x = 0;
        y = 0;
      }
      if (!fly && inLane) {
        // Alongside: wings going while the page moves, held out once it stops; a gentle bob.
        const active = now - scrolledAt < 1800;
        x = laneSpot.x;
        y = frame0.x + laneSpot.y + hover.x * Math.sin((now / 1000) * Math.PI * 2 * 1.1) * 3 * scale;
        if (Math.abs(frame0.x - scroll) > 0.5 || Math.abs(frame0.v) > 1 || Math.abs(across.x - acrossTo) > 0.5) busy = true;
        busy = spring(hover, active ? 1 : 0, 6, 1, dt) || busy;
        if (active) busy = true;
        beat = active;
        flap = 0.75;
        want = x > window.innerWidth / 2 ? -1 : 1;
        pitch = Math.max(-8, Math.min(8, scrollVel / 300));
        mood = soberOf(feeling);
        lookTo = { x: 0.35 * want, y: Math.max(-0.6, Math.min(0.6, scrollVel / 2500)) };
      } else if (!fly) {
        spot = spots[heading as number]!;
        x = spot.x;
        y = spot.y;
        prop = wearing = spot.prop;
        mood = feeling = spot.mood;
        if (wasHop) wasHop = false;
      }
      pos = { x, y };

      // 3. Which way it faces: where it's going; sitting, it turns to the pointer behind it.
      const screenX = x - window.scrollX;
      const screenY = y - scroll;
      const eyeX = screenX + face * 22 * scale;
      const eyeY = screenY - 39 * scale;
      const recent = pointer.fine && now - pointer.t < 9000;
      if (spot) {
        if (!crouching) {
          // Just landed, it looks the way it came a moment before settling round.
          want = spot.turn && now - sitSince < 520 ? face : spot.face;
          if (now - sitSince < 520) busy = true;
          if (recent && spot.turn) {
            const behind = (pointer.x - screenX) * face < -34 * scale;
            if (behind && !behindSince) behindSince = now;
            if (!behind) behindSince = 0;
            if (behind && now - behindSince > 260) want = face === 1 ? -1 : 1;
            else if (!behind) want = face;
            if (behind && now - behindSince <= 260) busy = true;
          }
        }
        if (recent && !crouching) lookTo = aim(pointer.x - eyeX, pointer.y - eyeY, 1);
        // No pointer (a phone): it looks ahead, and down or up the way the page is going.
        else if (!recent && !crouching) lookTo = { x: 0.35 * face, y: Math.max(-0.6, Math.min(0.6, scrollVel / 2500)) };
      }
      if (first) {
        // Where the page opens: already settled there, facing its way.
        face = want;
        flip.x = want;
      }
      if (want !== face) face = want;

      // Asleep only once it has sat a moment; mid-flinch it's wide awake.
      if (mood === "asleep" && (fly || now - sitSince < 700)) {
        mood = "plain";
        if (!fly) busy = true;
      }
      if (flinch.x > 0.25 && mood === "asleep") mood = "wat";

      // 4. A flinch, when the pointer comes right up to it (sitting, and not more than once in a while).
      if (recent && !fly) {
        const cx = screenX + face * 6 * scale;
        const cy = screenY - 24 * scale;
        const inside = Math.hypot(pointer.x - cx, (pointer.y - cy) * 1.2) < 34 * scale;
        if (inside && !flinch.inside && now - flinch.last > 1600) {
          flinch.v += 15;
          flinch.dir = pointer.x < cx ? 1 : -1;
          flinch.last = now;
        }
        flinch.inside = inside;
      }

      // 5. Springs.
      busy = spring(squash, squashTo, 30, 0.42, dt) || busy;
      busy = spring(flip, face, 24, 0.82, dt) || busy;
      busy = springXY(look, lookTo, 16, dt) || busy;
      busy = spring(flinch, 0, 22, 0.5, dt) || busy;
      for (const p of PROP_NAMES) busy = spring(pops[p], p === prop ? 1 : 0, 30, p === prop ? 0.5 : 1, dt) || busy;

      // 6. Write it out (transforms and opacity only).
      // (A plain 2D move, not a layer of its own: it's small, and painted with the page it sits in,
      // under the words, the page never has to be split into layers around it as it goes.)
      write(el.pos, `translate(${r2(x)}px, ${r2(y)}px)`);
      const f = flip.x;
      const facing = f >= 0 ? 1 : -1;
      const turning = 1 - Math.min(1, Math.abs(f));
      const fl = Math.max(0, flinch.x);
      const sq = squash.x - 0.08 * fl;
      const lift = -4 * scale * turning - 3 * scale * fl;
      // Head up or down toward what it looks at, nose along the arc, and a lean away when startled.
      const nod = mood === "asleep" ? 7 : 0;
      const tilt = facing * (look.y * 7 + pitch + nod) + flinch.dir * 9 * fl;
      const sx = f * scale * (1 - 0.55 * sq);
      const sy = scale * (1 + sq);
      write(el.pose, `translate(${r2(flinch.dir * 4 * scale * fl)} ${r2(lift)}) rotate(${r2(tilt)}) scale(${r3(sx)} ${r3(sy)})`, "attr");

      // The eye: a little toward what it looks at, a blink now and then, wide when startled.
      const lx = look.x * facing;
      let blink = 1;
      const bt = now - blinkAt;
      if (bt < 170) blink = blinkCurve(bt);
      else if (blinkTwice && bt < 420) blink = blinkCurve(bt - 250);
      if (bt < 420) busy = true;
      const es = 1 + 0.32 * fl;
      write(el.eye, `translate(${r2(22 + lx * 1.3)} ${r2(-39 + look.y * 1.1)}) scale(${r3(es)} ${r3(es * blink)}) translate(-22 39)`, "attr");
      for (const m of ["wat", "plain", "happy", "asleep"] as const) show(el.faces[m], m === mood);

      // Wings: the one at rest flaps on long hops; a held prop keeps its own.
      const held = prop === "pencil" ? "pencil" : prop === "magnifier" ? "point" : "stand";
      show(el.wings.stand, held === "stand");
      show(el.wings.pencil, held === "pencil");
      show(el.wings.point, held === "point");
      if (flap > 0.01 && held === "stand") {
        if (beat) flapPhase += dt * 5.2;
        const k = beat ? 0.5 - 0.5 * Math.cos(flapPhase * Math.PI * 2) : 1;
        write(el.wing, `rotate(${r2(58 * flap * k)} 6 -14)`, "attr");
      } else {
        flapPhase = 0;
        write(el.wing, "rotate(0 6 -14)", "attr");
      }

      for (const p of PROP_NAMES) {
        const k = Math.max(0, pops[p].x);
        const pv = PIVOTS[p];
        show(el.props[p], k > 0.02);
        if (k > 0.02) write(el.props[p], `translate(${pv[0]} ${pv[1]}) scale(${r3(k)}) translate(${-pv[0]} ${-pv[1]})`, "attr");
      }
      const bang = clamp01((fl - 0.12) * 2.5);
      show(el.bang, bang > 0.02);
      if (bang > 0.02) write(el.bang, `translate(30 -58) scale(${r3(0.6 + 0.4 * bang)}) translate(-30 58)`, "attr");
      const asleep = mood === "asleep";
      if (el.z.dataset.on !== String(asleep)) {
        el.z.dataset.on = String(asleep);
        el.z.style.opacity = asleep ? "1" : "0";
      }
      if (asleep) write(el.z, `translate(${r2(facing * 26 * scale - 4)}px, ${r2(-70 * scale)}px)`);

      // For anyone checking where it is (the landing flows): where it sits, or "hop".
      const where = fly ? "hop" : inLane ? "alongside" : spots[heading as number]!.id;
      if (where !== lastAt) {
        lastAt = where;
        root!.dataset.at = where;
      }

      first = false;
      if (busy) raf = requestAnimationFrame(frame);
    }

    const onScroll = () => wake();
    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.t = performance.now();
      pointer.fine = true;
      wake();
    };
    const onLeave = () => {
      pointer.t = -1e9;
      wake();
    };
    const onVisible = () => {
      root!.classList.toggle("is-paused", document.hidden);
      if (document.hidden) {
        clearTimeout(blinkTimer);
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        scheduleBlink();
        wake();
      }
    };

    measureNow();
    scheduleBlink();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("resize", remeasure, { passive: true });
    window.addEventListener("load", remeasure);
    const ro = new ResizeObserver(remeasure);
    ro.observe(document.body);
    document.fonts?.ready.then(remeasure);
    document.fonts?.addEventListener("loadingdone", remeasure);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(measureTimer);
      clearTimeout(blinkTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("resize", remeasure);
      window.removeEventListener("load", remeasure);
      document.fonts?.removeEventListener("loadingdone", remeasure);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="duck-layer" ref={layer} aria-hidden="true">
      <div className="duck-pos">
        <div className="duck-enter">
          <svg className="duck-svg duck-ink" viewBox="-80 -110 170 130" width="170" height="130">
            <g className="duck-pose">
              <g transform={`translate(${-BELLY_X} 0)`}>
                <Ink paths={BODY} />
                <g className="duck-wing-pencil" style={{ opacity: 0 }}>
                  <g className="duck-prop-pencil">
                    <Ink paths={PENCIL} />
                  </g>
                  <Ink paths={PENCIL_WING} />
                </g>
                <g className="duck-wing-point" style={{ opacity: 0 }}>
                  <Ink paths={POINT_WING} />
                </g>
                <g className="duck-wing">
                  <Ink paths={WING} />
                </g>
                <g className="duck-eye">
                  <g className="duck-face-wat">
                    <Ink paths={EYES.wat} />
                  </g>
                  <g className="duck-face-plain" style={{ opacity: 0 }}>
                    <Ink paths={EYES.plain} />
                  </g>
                </g>
                <g className="duck-face-happy" style={{ opacity: 0 }}>
                  <Ink paths={EYES.happy} />
                </g>
                <g className="duck-face-asleep" style={{ opacity: 0 }}>
                  <Ink paths={EYES.asleep} />
                </g>
                {PROP_NAMES.filter((p) => p !== "pencil").map((p) => (
                  <g key={p} className={`duck-prop-${p}`} style={{ opacity: 0 }}>
                    <Ink paths={PROPS[p as Exclude<Prop, "pencil">]} />
                  </g>
                ))}
                <g className="duck-bang" style={{ opacity: 0 }}>
                  <Ink paths={MARKS.bang} />
                </g>
              </g>
            </g>
          </svg>
          <div className="duck-z" style={{ opacity: 0 }}>
            <svg className="duck-ink" viewBox="-1 -1 8 9" width="8" height="9">
              <Ink paths={MARKS.z} />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}

/** How far above its feet the duck reaches, hat and stretch included, in units: no hop goes higher on the screen. */
const CEILING = 76;
/** How long it crouches before it jumps off a stop (ms). */
const CROUCH_MS = 120;
/** It doesn't change its mind about where it's going more often than this. */
const COMMIT_MS = 300;
const PROP_NAMES: Prop[] = ["glasses", "hardhat", "magnifier", "pencil", "partyhat", "nightcap"];
/** What each prop pops in from (the duck's own units). */
const PIVOTS: Record<Prop, [number, number]> = {
  glasses: [22, -39],
  hardhat: [17, -47],
  magnifier: [41, -27],
  pencil: [38, -28],
  partyhat: [17, -48],
  nightcap: [16, -47],
};

/** A happy or sleepy face is for sitting; in the air it's the everyday one. */
const soberOf = (m: Mood): Mood => (m === "asleep" || m === "happy" ? "plain" : m);

/** A direction to look in, at most `reach` long. */
function aim(dx: number, dy: number, reach: number) {
  const d = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, d / 160) * reach;
  return { x: (dx / d) * k, y: (dy / d) * k };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
/** The eye's height through a blink: shut in 70 ms, open again in 100. */
function blinkCurve(t: number): number {
  if (t < 0 || t > 170) return 1;
  return t < 70 ? 1 - 0.9 * (t / 70) : 0.1 + 0.9 * ((t - 70) / 100);
}

/** A damped spring toward `target`, stepped in small slices. Returns whether it is still moving. */
function spring(s: { x: number; v: number }, target: number, omega: number, zeta: number, dt: number): boolean {
  const n = Math.ceil(dt / 0.004);
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.v += (omega * omega * (target - s.x) - 2 * zeta * omega * s.v) * h;
    s.x += s.v * h;
  }
  if (Math.abs(target - s.x) < 0.0015 && Math.abs(s.v) < 0.01) {
    s.x = target;
    s.v = 0;
    return false;
  }
  return true;
}
function springXY(s: { x: number; y: number; vx: number; vy: number }, to: { x: number; y: number }, omega: number, dt: number): boolean {
  const a = { x: s.x, v: s.vx };
  const b = { x: s.y, v: s.vy };
  const ma = spring(a, to.x, omega, 1, dt);
  const mb = spring(b, to.y, omega, 1, dt);
  s.x = a.x;
  s.vx = a.v;
  s.y = b.x;
  s.vy = b.v;
  return ma || mb;
}

/* ---------------------------------------------------------------------------------------
 * Measuring: where the stops are, and what the duck must stay off.
 * ------------------------------------------------------------------------------------- */

/** An element's box in the page from layout alone (offsets), so an entrance transform doesn't move it. */
function docBox(node: HTMLElement | null): Box | null {
  if (!node) return null;
  let l = 0;
  let t = 0;
  for (let e: HTMLElement | null = node; e; e = e.offsetParent as HTMLElement | null) {
    l += e.offsetLeft;
    t += e.offsetTop;
  }
  return { l, t, r: l + node.offsetWidth, b: t + node.offsetHeight };
}

type Glyph = Box & { line: number; word: number };

let measurer: CanvasRenderingContext2D | null = null;

/** The ink of each letter of a heading: where it is across, and how high its top really reaches. */
function glyphsOf(heading: HTMLElement): { glyphs: Glyph[]; words: string[] } {
  measurer ??= document.createElement("canvas").getContext("2d");
  const cs = getComputedStyle(heading);
  const ctx = measurer!;
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const glyphs: Glyph[] = [];
  const words: string[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  let word = -1;
  let inWord = false;
  let lineTop = -1e9;
  let line = -1;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data;
    inWord = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (/\s/.test(ch)) {
        inWord = false;
        continue;
      }
      if (!inWord) {
        word++;
        words.push("");
        inWord = true;
      }
      words[word] += ch;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      if (Math.abs(r.top - lineTop) > 4) {
        line++;
        lineTop = r.top;
      }
      const m = ctx.measureText(ch);
      const baseline = r.top + window.scrollY + m.fontBoundingBoxAscent;
      const left = r.left + window.scrollX;
      glyphs.push({
        l: left - m.actualBoundingBoxLeft,
        r: left + m.actualBoundingBoxRight,
        t: baseline - m.actualBoundingBoxAscent,
        b: baseline + m.actualBoundingBoxDescent,
        line,
        word,
      });
    }
  }
  return { glyphs, words };
}

/** Lines of text on the page (outside the duck and the stop headings), as boxes. */
function textBoxes(skip: Element[]): Box[] {
  const out: Box[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (!n.textContent?.trim() || skip.some((s) => s.contains(n)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      out.push({ l: r.left + window.scrollX, r: r.right + window.scrollX, t: r.top + window.scrollY, b: r.bottom + window.scrollY });
    }
  }
  return out;
}

/** Boxes filed by rows of the page, to look up what's near a point quickly. */
type Rows = Map<number, Box[]>;
const ROW = 40;
function rows(boxes: Box[]): Rows {
  const out: Rows = new Map();
  for (const o of boxes) {
    for (let r = Math.floor(o.t / ROW); r <= Math.floor(o.b / ROW); r++) {
      const row = out.get(r);
      if (row) row.push(o);
      else out.set(r, [o]);
    }
  }
  return out;
}

/** The words and buttons a jump should go round: filed by rows, all of them, and how wide the page is. */
type InkMap = { rows: Rows; boxes: Box[]; width: number };

/** How many of 25 points along jump `f` have the duck over one of the boxes in `rows` (counting stops at `enough`). */
function crossings(f: Flight, rows: Rows, scale: number, a: Prop | null, b: Prop | null, enough: number): number {
  let hits = 0;
  for (let i = 3; i <= 27; i++) {
    const pt = flyAt(f, (f.dur * i) / 30);
    const body = outline(pt.x, pt.y, scale, pt.dx >= 0 ? 1 : -1, pt.q < 0.8 ? a : b);
    let hit = false;
    for (const d of body) {
      for (let r = Math.floor(d.t / ROW); r <= Math.floor(d.b / ROW) && !hit; r++) hit = !!rows.get(r)?.some((o) => overlaps(d, o));
      if (hit) break;
    }
    if (hit && ++hits >= enough) break;
  }
  return hits;
}

/**
 * Where a jump that would cross words bows out to: just past the edge of the words between its two
 * ends, on the side that crosses fewest, where the whole duck fits (null: straight, behind the
 * words, as on a phone).
 */
function sideFor(f: Flight, ink: InkMap, scale: number, a: Prop | null, b: Prop | null): number | null {
  const straight = crossings(f, ink.rows, scale, a, b, Infinity);
  if (straight <= 2 || ink.width < 600) return null;
  const lo = Math.min(f.from.y, f.to.y);
  const hi = Math.max(f.from.y, f.to.y);
  const band = ink.boxes.filter((o) => o.b > lo + 4 && o.t < hi - 4);
  if (!band.length) return null;
  const left = Math.min(...band.map((o) => o.l));
  const right = Math.max(...band.map((o) => o.r));
  // (A little more room than the duck's outline: in the air it leans, and stretches.)
  const reach = 43 * scale;
  const gap = 14;
  const sides: number[] = [];
  if (right + gap + 2 * reach + 4 <= ink.width) sides.push(right + gap + reach);
  if (left - gap - 2 * reach - 4 >= 0) sides.push(left - gap - reach);
  const mid = (f.from.x + f.to.x) / 2;
  sides.sort((u, v) => Math.abs(u - mid) - Math.abs(v - mid));
  let best: number | null = null;
  let fewest = straight;
  for (const x of sides) {
    const hits = crossings({ ...f, side: x }, ink.rows, scale, a, b, fewest);
    if (hits < fewest) {
      best = x;
      fewest = hits;
    }
  }
  return best;
}

function measure(layer: HTMLElement): { plan: Plan; ink: InkMap } | null {
  const tileEl = document.querySelector<HTMLElement>(".app-icon-tile");
  const tile = docBox(tileEl);
  if (!tile || !tileEl) return null;
  const unit = (tile.r - tile.l) / 100;
  const scale = unit * TILE.duck.scale;
  const width = document.documentElement.clientWidth;
  const spots: Spot[] = [
    { id: "home", x: tile.l + TILE.duck.x * unit, y: tile.t + TILE.duck.y * unit, face: 1, turn: false, prop: null, mood: "wat" },
  ];

  const stops = [...document.querySelectorAll<HTMLElement>("[data-duck-stop]")];
  const headings = stops.filter((s) => /^H[1-6]$/.test(s.tagName));
  const obstacles: Box[] = textBoxes([layer, ...headings]);
  for (const sel of [".pill", ".sound-btn", ".video-stage", ".app-icon-tile", ".intel-link"]) {
    for (const n of document.querySelectorAll<HTMLElement>(sel)) {
      const b = docBox(n);
      if (b) obstacles.push(b);
    }
  }
  const glyphsByHeading = new Map(headings.map((h) => [h, glyphsOf(h)]));
  for (const { glyphs } of glyphsByHeading.values()) obstacles.push(...glyphs);

  // Clear of every word and button, and all of it on the screen.
  const clear = (x: number, y: number, face: 1 | -1, prop: Prop | null) =>
    outline(x, y, scale, face, prop).every((d) => d.l >= 4 && d.r <= width - 4 && !obstacles.some((o) => overlaps(d, o)));
  const towardMiddle = (x: number): 1 | -1 => (x < width / 2 ? 1 : -1);

  for (const stop of stops) {
    const prop = (stop.dataset.duckStop || null) as Prop | null;
    const mood = (stop.dataset.duckMood || "plain") as Mood;
    const id = stop.dataset.duckId || stop.closest("[id]")?.id || "stop";
    // Candidates, best first: [x, y, facing].
    const tries: [number, number, 1 | -1][] = [];
    if (glyphsByHeading.has(stop)) {
      const { glyphs, words } = glyphsByHeading.get(stop)!;
      const wanted = (stop.dataset.duckWord ?? "").split(" ").map((w) => w.replace(/[^\w]/g, "")).filter(Boolean);
      const half = 15 * scale;
      const cands: { x: number; y: number; score: number }[] = [];
      for (let i = 0; i < glyphs.length; i++) {
        const g = glyphs[i]!;
        const next = glyphs[i + 1];
        const centres = [(g.l + g.r) / 2];
        if (next && next.line === g.line) centres.push((g.r + next.l) / 2);
        for (const cx of centres) {
          const under = glyphs.filter((h) => h.line === g.line && h.r > cx - half && h.l < cx + half);
          if (!under.length) continue;
          const top = Math.min(...under.map((h) => h.t));
          const flat = under.filter((h) => h.t - top < 2.5).length;
          const word = words[g.word]!.replace(/[^\w]/g, "");
          const rank = wanted.indexOf(word);
          cands.push({ x: cx, y: top + 0.6, score: (rank >= 0 ? 100 - rank * 10 : 0) + flat * 3 - Math.abs(cx - (g.l + g.r) / 2) * 0.01 });
        }
      }
      cands.sort((a, b) => b.score - a.score);
      for (const c of cands) tries.push([c.x, c.y, towardMiddle(c.x)]);
    } else if (stop.dataset.duckKind === "pills") {
      const pills = [...stop.querySelectorAll<HTMLElement>(".pill")]
        .map((p) => docBox(p)!)
        .sort((a, b) => a.t - b.t || a.l - b.l);
      // Beside the first button, where there's room, and out past the words just above the row
      // (so it comes straight down to it). Else on top of a button (and in over the words, behind
      // them, as it lands).
      const row = pills[0];
      if (row) {
        const above = obstacles.filter((o) => o.b <= row.t && o.b > row.t - 160 && o.l < row.r);
        tries.push([Math.min(row.l, ...above.map((o) => o.l)) - 14 - 43 * scale, row.b, 1]);
      }
      for (const p of pills) {
        const h = p.b - p.t;
        for (const f of [0.78, 0.22]) {
          const x = p.l + h / 2 + (p.r - p.l - h) * f;
          tries.push([x, p.t + 0.5, towardMiddle(x)]);
        }
      }
      for (const p of pills) tries.push([p.r + 8 + 43 * scale, p.b, -1]);
    } else {
      const b = stop.dataset.duckBox ? docBox(stop.querySelector<HTMLElement>(stop.dataset.duckBox)) : docBox(stop);
      if (!b) continue;
      const inset = Number(stop.dataset.duckInset ?? 16) + 15 * scale;
      for (const f of (stop.dataset.duckAt ?? "0.8 0.2").split(" ").map(Number)) {
        const x = Math.max(b.l + inset, Math.min(b.r - inset, b.l + (b.r - b.l) * f));
        tries.push([x, b.t + 0.5, towardMiddle(x)]);
      }
    }
    for (const [x, y, face] of tries) {
      if (!clear(x, y, face, prop)) continue;
      spots.push({ id, x, y, face, turn: clear(x, y, face === 1 ? -1 : 1, prop), prop, mood });
      break;
    }
  }
  const view = window.innerHeight;

  // Between two stops more than half a window apart (a long list), it also perches on the rules
  // between the list's items, a third of a window apart at least, where there's room above the
  // rule: so it comes down the list beside you instead of leaving the screen. It keeps what it
  // wore on the section's heading.
  const rules: { y: number; l: number; r: number }[] = [];
  for (const li of document.querySelectorAll<HTMLElement>(".how-step, .safety-rule")) {
    const b = docBox(li);
    if (!b) continue;
    rules.push({ y: b.t, l: b.l, r: b.r });
    if (li.matches(".how-step:last-child")) rules.push({ y: b.b, l: b.l, r: b.r });
  }
  rules.sort((u, v) => u.y - v.y);
  const gap = 0.33 * view;
  const perched: Spot[] = [];
  for (let k = 0; k + 1 < spots.length; k++) {
    const a = spots[k]!;
    const b = spots[k + 1]!;
    perched.push(a);
    if (k === 0 || b.y - a.y < 0.55 * view) continue;
    let lastY = a.y;
    for (const rule of rules) {
      if (rule.y < lastY + gap || rule.y > b.y - gap) continue;
      for (const f of [0.92, 0.8, 0.66, 0.08, 0.2]) {
        const x = rule.l + (rule.r - rule.l) * f;
        const face = towardMiddle(x);
        if (!clear(x, rule.y + 0.5, face, a.prop)) continue;
        perched.push({ id: `${a.id}-rule`, x, y: rule.y + 0.5, face, turn: clear(x, rule.y + 0.5, face === 1 ? -1 : 1, a.prop), prop: a.prop, mood: "plain" });
        lastY = rule.y;
        break;
      }
    }
  }
  if (spots.length) perched.push(spots[spots.length - 1]!);
  spots.splice(0, spots.length, ...perched);

  // What a jump goes round: words and buttons, but not the film and what's on it (the duck goes
  // behind the film), nor the icon it starts in.
  const film = docBox(document.querySelector<HTMLElement>(".video-stage"));
  const inFilm = (o: Box) => !!film && o.l >= film.l - 1 && o.r <= film.r + 1 && o.t >= film.t - 1 && o.b <= film.b + 1;
  const inked = obstacles.filter((o) => !inFilm(o) && !(o.l === tile.l && o.t === tile.t && o.r === tile.r && o.b === tile.b));
  // Where it flies alongside: just right of the words (the widest line below the film), facing
  // them; beside the film, right of that (from a little above it, so all of the duck is clear). With
  // no room for the whole duck there (a phone, a narrow window), at the window's edge, its head
  // peeking in.
  const edge = width + 4 * scale;
  const beside = (r: number) => (r + 24 + 79 * scale + 8 <= width ? Math.min(r + 24 + 43 * scale, (r + width) / 2) : edge);
  const words = inked.filter((o) => o.t > (film?.b ?? 0) && o.b < (spots[spots.length - 2]?.y ?? Infinity));
  const lane = beside(Math.max(0, ...words.map((o) => o.r)));
  const lanes = film ? [{ t: film.t - 10, b: film.b + 80 * scale, x: beside(film.r) }] : [];
  const ceiling = CEILING * scale + 12;
  return { plan: { spots, view, scale, ceiling, lane, lanes }, ink: { rows: rows(inked), boxes: inked, width } };
}
