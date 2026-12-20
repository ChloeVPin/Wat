/*
 * The film clock. Loaded first in index.html, term.html and panel.html, before any other script.
 *
 * Every page of the film runs on a virtual clock that only moves when the film says so:
 *
 *   window.filmClock.advance(ms)   bring the clock to `ms` (virtual ms since the page loaded; never backwards),
 *                                  running every timer that falls due on the way, in time order, then one round
 *                                  of animation-frame callbacks; CSS animations and transitions are stepped to
 *                                  the same time
 *   window.filmClock.now()         the virtual time, ms since the page loaded
 *   window.filmClock.frames(n)     resolves after n real animation frames
 *   window.filmClock.flush()       hands ResizeObserver and IntersectionObserver callbacks what the browser has
 *                                  reported since the last flush (they are held until then: see below)
 *   window.filmClock.painted()     resolves after the browser has really painted (four real animation frames),
 *                                  with every animation still held on the virtual clock
 *
 * Math.random is a fixed sequence (wat draws some of its lines with a random wobble).
 * Replaced with the virtual clock: Date (no arguments) and Date.now, performance.now, setTimeout / clearTimeout,
 * setInterval / clearInterval, requestAnimationFrame / cancelAnimationFrame. CSS animations, transitions and
 * element.animate() are paused as soon as they exist and their currentTime is set from the virtual clock, so a
 * picture never depends on how long the machine took to draw it. A smooth scroll (scrollTo, scrollBy, scrollIntoView
 * with behavior "smooth") is run by this clock too: 320 ms, eased, instead of the browser's own real-time one.
 */
(function () {
  "use strict";
  var RealDate = Date;
  var realRAF = window.requestAnimationFrame.bind(window);
  // The morning the film is set on: 18 December 2026, 9:41 UTC.
  var EPOCH = RealDate.UTC(2026, 11, 18, 9, 41, 0);
  var now = 0;

  /* ---- Date ---- */
  function FilmDate() {
    var a = arguments;
    if (!(this instanceof FilmDate)) return new RealDate(EPOCH + Math.floor(now)).toString();
    var d = a.length === 0 ? new RealDate(EPOCH + Math.floor(now)) : new (Function.prototype.bind.apply(RealDate, [null].concat([].slice.call(a))))();
    Object.setPrototypeOf(d, new.target ? new.target.prototype : FilmDate.prototype);
    return d;
  }
  FilmDate.prototype = RealDate.prototype;
  FilmDate.now = function () { return EPOCH + Math.floor(now); };
  FilmDate.parse = RealDate.parse; FilmDate.UTC = RealDate.UTC;
  window.Date = FilmDate;
  performance.now = function () { return now; };

  /* ---- chance: Math.random is a fixed sequence, so a hand-drawn line wobbles the same way on every run ---- */
  var seed = 0x9e3779b9 ^ (location.pathname.length * 2654435761);
  var drawnNumbers = 0;
  Math.random = function () {
    drawnNumbers++;
    seed = (seed + 0x6d2b79f5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /* ---- timers ---- */
  var timers = new Map(), seq = 0, nextId = 1, inTimer = false;
  function add(fn, ms, args, every) {
    if (typeof fn !== "function") return 0;
    ms = Number(ms); if (!(ms > 0)) ms = 0;
    // (a timer set from inside a timer never lands on the same instant: a chain of zero delays must move on)
    if (inTimer && ms < 1) ms = 1;
    if (every !== null && ms < 1) ms = 1;
    var id = nextId++;
    timers.set(id, { id: id, at: now + ms, seq: seq++, fn: fn, args: args, every: every === null ? null : ms });
    return id;
  }
  window.setTimeout = function (fn, ms) { return add(fn, ms, [].slice.call(arguments, 2), null); };
  window.setInterval = function (fn, ms) { return add(fn, ms, [].slice.call(arguments, 2), 1); };
  window.clearTimeout = window.clearInterval = function (id) { timers.delete(id); };

  /* ---- animation frames: one round per advance ---- */
  var rafs = [], rafId = 1;
  window.requestAnimationFrame = function (cb) { var id = rafId++; rafs.push({ id: id, cb: cb }); return id; };
  window.cancelAnimationFrame = function (id) { rafs = rafs.filter(function (r) { return r.id !== id; }); };

  /* ---- real tasks, for letting React's scheduler (a MessageChannel) and promise chains finish ---- */
  var chan = new MessageChannel(), waiting = [];
  chan.port1.onmessage = function () { var r = waiting.shift(); if (r) r(); };
  function task() { return new Promise(function (r) { waiting.push(r); chan.port2.postMessage(0); }); }
  // (Twelve tasks, in a row: React's work after a timer can take several of its own, one posting the next. With too
  // few, a commit lands a tick later on one run than on another.)
  function settle() { var p = task(); for (var i = 1; i < 12; i++) p = p.then(task); return p; }

  /* ---- CSS animations, transitions and element.animate(): held on the virtual clock ---- */
  var held = new Map(); // Animation -> the virtual time it began at
  var done = new WeakSet(); // animations that have run to their end (one that fills forwards stays in the list)
  function sync() {
    stepGlides();
    var list;
    try { list = document.getAnimations(); } catch (e) { return; }
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (done.has(a)) { try { if (a.playState !== "finished") a.finish(); } catch (e) {} continue; }
      if (!held.has(a)) {
        // born since the last look: it starts now, on the virtual clock
        held.set(a, now);
        try { a.pause(); } catch (e) {}
      }
      var t = now - held.get(a);
      var end = Infinity;
      try { end = a.effect ? a.effect.getComputedTiming().endTime : 0; } catch (e) {}
      try {
        if (typeof end === "number" && isFinite(end) && t >= end) { held.delete(a); done.add(a); a.finish(); }
        else {
          if (a.playState !== "paused") a.pause();
          // (written only when it changes: every write makes the browser restart the animation on its drawing thread)
          var ct = a.currentTime; if (ct === null || Math.abs(Number(ct) - t) > 0.001) a.currentTime = t;
        }
      } catch (e) {}
    }
    if (held.size > list.length + 64) { var live = new Set(list); held.forEach(function (_, k) { if (!live.has(k)) held.delete(k); }); }
  }

  /* ---- smooth scrolling: the browser runs it on the real clock, so the film clock runs it instead ---- */
  var glides = new Map(); // element -> { from, to, t0 }
  var GLIDE = 320;
  function glide(el, to) {
    to = Math.max(0, Math.min(to, el.scrollHeight - el.clientHeight));
    if (Math.abs(to - el.scrollTop) < 1) { glides.delete(el); el.scrollTop = to; return; }
    glides.set(el, { from: el.scrollTop, to: to, t0: now });
  }
  function stepGlides() {
    glides.forEach(function (g, el) {
      var p = Math.min(1, (now - g.t0) / GLIDE), e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      el.scrollTop = Math.round((g.from + (g.to - g.from) * e) * 4) / 4;
      if (p >= 1) glides.delete(el);
    });
  }
  var EP = Element.prototype, nativeTo = EP.scrollTo, nativeBy = EP.scrollBy, nativeInto = EP.scrollIntoView;
  var isSmooth = function (o) { return o && typeof o === "object" && o.behavior === "smooth"; };
  EP.scrollTo = function (o) {
    if (isSmooth(o)) { if (o.top !== undefined) glide(this, Number(o.top)); return; }
    glides.delete(this); return nativeTo.apply(this, arguments);
  };
  EP.scrollBy = function (o) {
    if (isSmooth(o)) { var g = glides.get(this); glide(this, (g ? g.to : this.scrollTop) + Number(o.top || 0)); return; }
    glides.delete(this); return nativeBy.apply(this, arguments);
  };
  EP.scrollIntoView = function (o) {
    if (!isSmooth(o)) return nativeInto.apply(this, arguments);
    // where an instant scroll would leave every scroller above this element; then go there on the film clock
    var ups = [], e = this.parentElement;
    for (; e; e = e.parentElement) ups.push([e, e.scrollTop]);
    var opt = {}; for (var k in o) opt[k] = o[k]; opt.behavior = "instant";
    nativeInto.call(this, opt);
    for (var i = 0; i < ups.length; i++) { var el = ups[i][0], was = ups[i][1], to = el.scrollTop; if (to !== was) { el.scrollTop = was; glide(el, to); } }
  };

  /* ---- observers: the browser reports to a ResizeObserver or an IntersectionObserver when it really draws, which
   * is at no particular moment of the film clock. Their reports are held, the latest for each element, and handed
   * over only when the film asks (flush), which it does at the same point of every frame. ---- */
  var waitingObs = [], obsSeq = 0;
  function held_observer(Native) {
    if (!Native) return Native;
    function Held(cb, opts) {
      var self = this, rec = { seq: obsSeq++, cb: cb, self: self, map: new Map(), queued: false };
      var real = new Native(function (entries) {
        for (var i = 0; i < entries.length; i++) rec.map.set(entries[i].target, entries[i]);
        if (!rec.queued) { rec.queued = true; waitingObs.push(rec); }
      }, opts);
      this.observe = function (t, o) { return real.observe(t, o); };
      this.unobserve = function (t) { rec.map.delete(t); return real.unobserve(t); };
      this.disconnect = function () { rec.map.clear(); return real.disconnect(); };
      this.takeRecords = function () { return real.takeRecords ? real.takeRecords() : []; };
      ["root", "rootMargin", "thresholds"].forEach(function (k) { if (k in real) Object.defineProperty(self, k, { get: function () { return real[k]; } }); });
    }
    Held.prototype = Native.prototype;
    return Held;
  }
  window.ResizeObserver = held_observer(window.ResizeObserver);
  window.IntersectionObserver = held_observer(window.IntersectionObserver);
  function flush() {
    var list = waitingObs.sort(function (a, b) { return a.seq - b.seq; }), n = 0; waitingObs = [];
    for (var i = 0; i < list.length; i++) {
      var rec = list[i], entries = Array.from(rec.map.values()); rec.queued = false; rec.map.clear();
      if (!entries.length) continue;
      n++;
      try { rec.cb.call(rec.self, entries, rec.self); } catch (e) { console.error("film clock: an observer threw", e && e.stack ? e.stack : e); }
    }
    return n;
  }

  /* ---- one real frame of the browser. When the renderer drives the browser's frames itself (render.cjs starts
   * Chromium so that it draws only when told, and gives the page window.__filmFrame to ask with), the browser
   * draws exactly when the film asks and at no other time; otherwise this is just the next animation frame. ---- */
  function realFrame() {
    return new Promise(function (res) {
      realRAF(function () { res(); });
      var ask = null; try { ask = window.top.__filmFrame; } catch (e) {}
      if (ask) ask();
    });
  }

  var chain = Promise.resolve();
  function advanceTo(to) {
    return (async function () {
      to = Math.max(now, Number(to) || 0);
      sync();
      for (var guard = 0; guard < 100000; guard++) {
        var next = null;
        timers.forEach(function (t) { if (t.at <= to && (!next || t.at < next.at || (t.at === next.at && t.seq < next.seq))) next = t; });
        if (!next) break;
        now = Math.max(now, next.at);
        if (next.every === null) timers.delete(next.id); else { next.at += next.every; next.seq = seq++; }
        inTimer = true;
        try { next.fn.apply(window, next.args); } catch (e) { console.error("film clock: a timer threw", e && e.stack ? e.stack : e); }
        inTimer = false;
        await settle();
      }
      now = to;
      var run = rafs; rafs = [];
      for (var i = 0; i < run.length; i++) { try { run[i].cb(now); } catch (e) { console.error("film clock: an animation frame threw", e && e.stack ? e.stack : e); } }
      await settle();
      sync();
    })();
  }
  window.filmClock = {
    advance: function (ms) { chain = chain.then(function () { return advanceTo(ms); }); return chain; },
    now: function () { return now; },
    painted: function () {
      // (the animations are set, then the browser draws three more times with nothing written: an animation it runs
      // on its drawing thread, an opacity or a transform, takes a frame or two to take a new time)
      return realFrame().then(function () { sync(); return realFrame(); }).then(realFrame).then(realFrame).then(function () { flush(); });
    },
    /** `n` real animation frames. The browser hands out what it observes (a ResizeObserver's callback, an
     *  IntersectionObserver's) only when it really draws, so the film lets it draw the same number of times at every
     *  frame, whether that frame is photographed or only passed through on the way to a later one. */
    frames: function (n) {
      var p = Promise.resolve();
      for (var i = 0; i < n; i++) p = p.then(realFrame).then(sync);
      return p;
    },
    /** hands the observers what the browser has reported to them since the last time; returns how many were told */
    flush: flush,
    /** how many timers are waiting, and animations held (for the determinism check) */
    stats: function () { return { now: now, timers: timers.size, rafs: rafs.length, held: held.size, random: drawnNumbers }; },
  };
})();
