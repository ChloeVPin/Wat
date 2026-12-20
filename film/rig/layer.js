/*
 * The film layer, run inside the web demo page. Everything it draws is a pure function of the shot's time t
 * (seconds), so a frame is the same picture whenever it is rendered:
 *
 *   F.init(cfg)    builds the overlays from the shot's description
 *   F.render(t)    places the camera (a CSS 3D transform on the window), the pointer, captions, the program card
 *                  and ink marks for time t, and returns where the pointer's tip is on the screen (for real mouse
 *                  events)
 *   F.probe(js)    evaluates a probe (for measuring when something appears)
 *
 * Positions in the window ("local") are CSS px from the window's top left, as it is laid out (untransformed).
 * A target is {x, y} or {text, nth, fx, fy, dx, dy} (the smallest element whose text is exactly that) or
 * {sel, nth, ...} or {sub, sel?, nth} (a piece of text inside a text node).
 */
(function () {
  "use strict";
  var W = window.innerWidth, H = window.innerHeight;
  var F = (window.F = {});
  var cfg, win, side, term, local, layer, x0 = 0, y0 = 0;
  var cache = new Map();

  function clamp(u) { return u < 0 ? 0 : u > 1 ? 1 : u; }
  function spring(u, z, w) {
    if (u <= 0) return 0; if (u >= 1) return 1;
    z = z || 0.78; w = w || 11;
    var wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * u) * (Math.cos(wd * u) + ((z * w) / wd) * Math.sin(wd * u));
  }
  function smooth(u) { u = clamp(u); return u * u * u * (u * (u * 6 - 15) + 10); }
  function out3(u) { u = clamp(u); return 1 - Math.pow(1 - u, 3); }
  function out5(u) { u = clamp(u); return 1 - Math.pow(1 - u, 5); }
  function inout(u) { u = clamp(u); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  var EASE = { spring: function (u) { return spring(u); }, soft: function (u) { return spring(u, 0.95, 9); }, bouncy: function (u) { return spring(u, 0.55, 13); }, smooth: smooth, out: out3, out5: out5, inout: inout, cut: function (u) { return u >= 0 ? 1 : 0; } };
  F.ease = EASE;

  /* ---- finding things in the window ---- */
  function untransformed(fn) {
    var prev = win.style.transform;
    win.style.transform = "none";
    var wr = win.getBoundingClientRect();
    var r = fn(wr);
    win.style.transform = prev;
    return r;
  }
  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
  function visible(e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
  function byText(text, exact, within) {
    var root = within ? document.querySelector(within) : win;
    if (!root) return [];
    var all = root.querySelectorAll("*"), hits = [];
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.closest("#F-local")) continue;
      var t = norm(e.textContent);
      if (exact ? t === text : t.indexOf(text) >= 0) hits.push(e);
    }
    // the smallest: no other hit inside it
    return hits.filter(function (e) { return visible(e) && !hits.some(function (o) { return o !== e && e.contains(o); }); });
  }
  function rectOf(spec, wr) {
    var rect = null;
    if (spec.sub) {
      var root = spec.sel ? document.querySelector(spec.sel) : win;
      if (!root) return null;
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), n, k = spec.nth || 0;
      while ((n = walker.nextNode())) {
        if (n.parentElement && n.parentElement.closest("#F-local")) continue;
        var i = n.data.indexOf(spec.sub);
        if (i >= 0 && k-- === 0) { var rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + spec.sub.length); rect = rg.getBoundingClientRect(); break; }
      }
    } else if (spec.sel) {
      var els = Array.prototype.filter.call(document.querySelectorAll(spec.sel), visible);
      var el = els[spec.nth || 0]; if (el) rect = el.getBoundingClientRect();
    } else if (spec.text) {
      var hits = byText(spec.text, spec.exact !== false, spec.within);
      var h = hits[spec.nth || 0]; if (h) rect = h.getBoundingClientRect();
    }
    if (!rect || (!rect.width && !rect.height)) return null;
    return { x: rect.left - wr.left, y: rect.top - wr.top, w: rect.width, h: rect.height };
  }
  function resolve(spec) {
    if (spec == null) return null;
    if (spec.x != null && !spec.text && !spec.sel && !spec.sub) return { x: spec.x, y: spec.y, w: spec.w || 0, h: spec.h || 0 };
    var key = JSON.stringify(spec);
    if (!spec.live && cache.has(key)) return cache.get(key);
    var r = untransformed(function (wr) { return rectOf(spec, wr); });
    if (r && !spec.live) cache.set(key, r);
    return r;
  }
  function point(spec) {
    var r = resolve(spec);
    if (!r) return null;
    return { x: r.x + r.w * (spec.fx == null ? 0.5 : spec.fx) + (spec.dx || 0), y: r.y + r.h * (spec.fy == null ? 0.5 : spec.fy) + (spec.dy || 0) };
  }
  F.resolve = resolve; F.point = point;

  /* ---- keyframed values: each key eases from wherever the value was at its start ---- */
  function chain(keys, init, targetOf) {
    return function (t) {
      var fn = typeof init === "function" ? init : function () { return init; };
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.t > t) break;
        (function (k, prev) {
          var from = prev(k.t), to = targetOf(k, from), e = EASE[k.ease || "spring"], d = k.dur == null ? 0.9 : k.dur;
          fn = function (tt) {
            var u = d > 0 ? e((tt - k.t) / d) : 1, o = {};
            for (var p in to) o[p] = from[p] + (to[p] - from[p]) * u;
            return o;
          };
        })(k, fn);
      }
      return fn(t);
    };
  }
  var CAM0 = { cx: 0, cy: 0, s: 1, rx: 0, ry: 0, rz: 0, ax: W / 2, ay: H / 2 };
  function camTarget(k, from) {
    var o = {}; for (var p in from) o[p] = from[p];
    if (k.at) { var q = point(k.at); if (q) { o.cx = q.x; o.cy = q.y; } }
    ["s", "rx", "ry", "rz", "ax", "ay", "cx", "cy"].forEach(function (p) { if (k[p] != null) o[p] = k[p]; });
    return o;
  }

  /* ---- build ---- */
  function el(tag, cls, parent, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; (parent || layer).appendChild(e); return e; }
  var ARROW = '<svg width="17" height="25" viewBox="0 0 17 25"><path d="M1 1 L1 19.5 L5.6 15.4 L8.6 22.6 L11.7 21.3 L8.8 14.2 L14.8 14.2 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  var hlBox = null;
  var caps = [], progs = [], marks = [], ptr = null, ptrSvg = null, camAt = null, ptrAt = null;

  function capDom(c) {
    var d = el("div", "F-cap");
    d.style.fontSize = (c.size || 44) + "px";
    var words = [], lines = String(c.text).split("\n");
    lines.forEach(function (line, li) {
      if (li) el("br", null, d);
      line.split(" ").forEach(function (w, wi) {
        if (wi) d.appendChild(document.createTextNode(" "));
        var key = c.key && c.key.split(" ").indexOf(w) >= 0;
        var s = el("span", "w" + (key ? " k" : ""), d);
        if (key) { var sw = el("span", "sw", s); el("span", "tx", s).textContent = w; words.push({ e: s, sw: sw, key: true }); }
        else { s.textContent = w; words.push({ e: s, key: false }); }
      });
    });
    if (c.sub) { var sb = el("span", "F-sub", d); sb.textContent = c.sub; words.push({ e: sb, key: false, sub: true }); }
    if (c.color) d.style.color = c.color;
    return { c: c, d: d, words: words };
  }
  function progDom(p) {
    var d = el("div", "F-prog");
    d.style.width = (p.w || 520) + "px";
    var hd = el("div", "hd", d); el("span", null, hd).textContent = p.title || "OpenUI Lang"; var st = el("span", "st", hd); st.textContent = p.status || "";
    var lines = p.lines.map(function (L) {
      var ln = el("div", "ln", d), tx = el("div", "tx", ln);
      var ck = el("div", "ck", ln, '<svg width="18" height="18" viewBox="0 0 18 18"><path d="M3.5 9.6 L7.3 13.2 L14.6 4.6" pathLength="1"/></svg>');
      return { L: L, ln: ln, tx: tx, ck: ck, path: ck.querySelector("path"), shown: -1 };
    });
    return { p: p, d: d, st: st, lines: lines };
  }
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }
  function colour(s) {
    // strings in biro, Components bold, the name before " = " semibold
    var out = "", m, re = /("(?:[^"\\]|\\.)*"?)|([A-Z][A-Za-z]+)(?=\()|(^[a-zA-Z]+)(?= =)|([^"A-Za-z]+|[a-z][A-Za-z]*|[A-Z][A-Za-z]*)/g;
    while ((m = re.exec(s))) {
      if (m[1]) out += '<span class="s">' + esc(m[1]) + "</span>";
      else if (m[2]) out += '<span class="c">' + esc(m[2]) + "</span>";
      else if (m[3]) out += '<span class="n">' + esc(m[3]) + "</span>";
      else out += esc(m[4] || m[0]);
      if (!m[0]) re.lastIndex++;
    }
    return out;
  }
  function roughEllipse(w, h, seed) {
    // a hand-drawn loop: an ellipse drawn once round and a little past, its radius wobbling
    var cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2, pts = [], n = 44, a0 = -2.3;
    for (var i = 0; i <= n; i++) {
      var a = a0 + (i / n) * Math.PI * 2 * 1.12;
      var wob = 1 + 0.035 * Math.sin(a * 3 + seed) + 0.02 * Math.sin(a * 5 + seed * 2) + (i / n) * 0.06;
      pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob]);
    }
    return "M" + pts.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" L");
  }
  function markDom(m) {
    if (m.type === "hl") { return { m: m, d: el("div", "F-hlm", hlBox) }; }
    if (m.type === "q") { var q = el("div", "F-q", local); q.textContent = m.text || "?"; q.style.fontSize = (m.size || 22) + "px"; if (m.color) q.style.color = m.color; return { m: m, d: q }; }
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("class", "F-mark"); local.appendChild(s);
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path"); s.appendChild(p);
    p.setAttribute("pathLength", "1"); p.style.stroke = m.color || "#ff7a66"; p.style.strokeWidth = (m.width || 2.6) + "px";
    p.style.strokeDasharray = "1 1";
    return { m: m, d: s, p: p, built: false };
  }

  F.init = function (c) {
    cfg = c;
    win = document.querySelector(".demo-win");
    side = document.querySelector(".demo-side");
    term = document.querySelector(".demo-term");
    var r = win.getBoundingClientRect(); x0 = r.left; y0 = r.top;
    F.win = { x: x0, y: y0, w: r.width, h: r.height };
    local = el("div", null, win); local.id = "F-local";
    hlBox = el("div", null, win); hlBox.id = "F-hl";
    layer = el("div", null, document.body); layer.id = "F-layer";
    if (cfg.css) { var st = document.createElement("style"); st.textContent = cfg.css; document.head.appendChild(st); }
    caps = (cfg.captions || []).map(capDom);
    progs = (cfg.program ? [cfg.program] : []).map(progDom);
    marks = (cfg.marks || []).map(markDom);
    if (cfg.pointer) { ptr = el("div", "F-ptr", local); ptr.innerHTML = ARROW; ptrSvg = ptr.querySelector("svg"); }
    var cam = (cfg.camera || [{ t: 0 }]).slice().sort(function (a, b) { return a.t - b.t; });
    // the first framing is found when its target is on the page (it may appear in the pre-roll)
    var k0 = cam[0], v0 = null, base = { cx: r.width / 2, cy: r.height / 2, s: 0.86, rx: 0, ry: 0, rz: 0, ax: W / 2, ay: H / 2 };
    var init = function () { if (v0) return v0; var v = camTarget(k0, base); if (!k0.at || point(k0.at)) v0 = v; return v; };
    camAt = chain(cam.slice(1), init, camTarget);
    if (cfg.pointer) {
      var pk = cfg.pointer.slice();
      ptrAt = { keys: pk.slice(1), a0: pk[0].at, p0: null, fb: { x: r.width * 0.45, y: r.height * 0.8 } };
    }
    return F.win;
  };

  function pointerAt(t) {
    // glides between targets on a slight arc, eased
    if (!ptrAt.p0) { var q0 = point(ptrAt.a0); if (q0) ptrAt.p0 = q0; }
    var cur = ptrAt.p0 || ptrAt.fb, keys = ptrAt.keys, pos = cur;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.t > t) break;
      var to = point(k.at) || cur, d = k.dur == null ? 0.75 : k.dur, u = smooth((t - k.t) / d);
      var mx = (cur.x + to.x) / 2 + (k.bend == null ? 30 : k.bend), my = Math.min(cur.y, to.y) - (k.lift == null ? 24 : k.lift);
      pos = { x: (1 - u) * (1 - u) * cur.x + 2 * (1 - u) * u * mx + u * u * to.x, y: (1 - u) * (1 - u) * cur.y + 2 * (1 - u) * u * my + u * u * to.y };
      if (u >= 1) cur = to; else { cur = pos; break; }
      pos = cur;
    }
    return pos;
  }
  function onOff(list, t) {
    // 0..1 from a list of {t, on, dur}
    var v = 0;
    (list || []).forEach(function (k) { if (k.t <= t) { var u = smooth((t - k.t) / (k.dur == null ? 0.5 : k.dur)); v = v + ((k.on ? 1 : 0) - v) * u; } });
    return v;
  }

  F.render = function (t) {
    /* camera */
    // the window's own place on the page (it widens when the panel opens, and stays centred)
    win.style.transform = "none";
    var lr = win.getBoundingClientRect(); x0 = lr.left; y0 = lr.top; F.win.w = lr.width; F.win.h = lr.height;
    var c = camAt(t), s = c.s * (1 + (cfg.drift || 0) * t);
    win.style.transform = "translate(" + (c.ax - x0).toFixed(3) + "px," + (c.ay - y0).toFixed(3) + "px) perspective(" + (cfg.persp || 1800) + "px) rotateX(" + c.rx.toFixed(4) + "deg) rotateY(" + c.ry.toFixed(4) + "deg) rotateZ(" + c.rz.toFixed(4) + "deg) scale(" + s.toFixed(5) + ") translate(" + (-c.cx).toFixed(3) + "px," + (-c.cy).toFixed(3) + "px)";
    document.documentElement.style.setProperty("--bgx", (-(c.cx - F.win.w / 2) * 0.06 * s).toFixed(2) + "px");
    document.documentElement.style.setProperty("--bgy", (-(c.cy - F.win.h / 2) * 0.06 * s).toFixed(2) + "px");

    /* the panel alone, floating (the terminal fades out) */
    var f = onOff(cfg.float, t);
    win.classList.toggle("F-float", f > 0.001);
    if (term) term.style.opacity = f > 0 ? String(1 - f) : "";
    win.style.setProperty("--ring", (0.13 * (1 - f)).toFixed(3));
    win.style.setProperty("--ring2", (0.06 * (1 - f)).toFixed(3));
    win.style.setProperty("--sh", (0.8 * (1 - f)).toFixed(3));
    win.style.setProperty("--sh2", (0.55 * (1 - f)).toFixed(3));
    if (side) {
      side.style.setProperty("--srad", (11 * f).toFixed(2) + "px");
      side.style.boxShadow = f > 0.001 ? "0 0 0 1px rgba(236,235,228," + (0.1 * f).toFixed(3) + "), 0 50px 90px -30px rgba(0,0,0," + (0.8 * f).toFixed(3) + "), 0 18px 36px -18px rgba(0,0,0," + (0.55 * f).toFixed(3) + ")" : "";
    }
    /* a dim over the terminal (to let the panel lead without hiding the terminal) */
    if (term && cfg.dim) { var dm = onOff(cfg.dim, t); term.style.filter = dm > 0 ? "brightness(" + (1 - 0.55 * dm).toFixed(3) + ")" : ""; }

    /* things shown, classed, popped and typed at set times */
    (cfg.shows || []).forEach(function (sh) {
      var on = t >= sh.t0 && (sh.t1 == null || t < sh.t1);
      document.querySelectorAll(sh.sel).forEach(function (e) { e.style.visibility = on ? "" : "hidden"; });
    });
    (cfg.classes || []).forEach(function (cl) {
      var on = t >= cl.t0 && (cl.t1 == null || t < cl.t1);
      document.querySelectorAll(cl.sel).forEach(function (e) { e.classList.toggle(cl.cls, on); });
    });
    (cfg.pops || []).forEach(function (po) {
      var u = EASE[po.ease || "bouncy"]((t - po.t0) / (po.dur || 0.5)), from = po.from == null ? 0.2 : po.from;
      document.querySelectorAll(po.sel).forEach(function (e) {
        e.style.transformOrigin = po.origin || "50% 60%";
        e.style.transform = t < po.t0 ? "scale(" + from + ")" : "scale(" + (from + (1 - from) * u).toFixed(4) + ")" + (po.lift ? " translateY(" + (-po.lift * Math.sin(clamp((t - po.t0) / (po.dur || 0.5)) * Math.PI)).toFixed(2) + "px)" : "");
        e.style.opacity = clamp((t - po.t0) / 0.06).toFixed(3);
      });
    });
    (cfg.typed || []).forEach(function (ty) {
      var n = Math.max(0, Math.min(ty.n, Math.floor((t - ty.t0) * ty.cps + 1e-6)));
      document.querySelectorAll(ty.sel).forEach(function (e) { e.style.setProperty("--n", String(t < ty.t0 ? 0 : n)); e.classList.toggle("F-typing", t >= (ty.cursor0 == null ? ty.t0 - 0.3 : ty.cursor0) && (ty.t1 == null || t < ty.t1)); });
    });

    /* captions */
    caps.forEach(function (C) {
      var c0 = C.c, on = t >= c0.t0 - 0.001 && (c0.t1 == null || t < c0.t1);
      C.d.style.display = on ? "" : "none";
      if (!on) return;
      C.d.style.left = c0.x + "px"; C.d.style.top = c0.y + "px";
      if (c0.align === "right") C.d.style.transform = "translateX(-100%)";
      else if (c0.align === "center") C.d.style.transform = "translateX(-50%)";
      var st = c0.stagger == null ? 0.055 : c0.stagger, exit = c0.t1 != null && c0.exit !== false ? clamp((t - (c0.t1 - 0.24)) / 0.24) : 0;
      C.words.forEach(function (w, i) {
        var u = t - c0.t0 - i * st;
        var o = clamp(u / 0.16) * (1 - exit), y = 22 * (1 - spring(u / 0.6, 0.72, 11)) - 10 * smooth(exit);
        w.e.style.opacity = o.toFixed(3);
        w.e.style.transform = "translateY(" + y.toFixed(2) + "px)";
        if (w.key) { var sw = out5((u - 0.2) / 0.42); w.sw.style.transform = "skewX(-8deg) rotate(-1.2deg) scaleX(" + sw.toFixed(4) + ")"; }
      });
    });

    /* the program card */
    progs.forEach(function (P) {
      var p = P.p, on = t >= p.t0 && (p.t1 == null || t < p.t1);
      P.d.style.display = on ? "" : "none";
      if (!on) return;
      var u = spring((t - p.t0) / 0.8, 0.8, 10), ex = p.t1 != null ? smooth((t - (p.t1 - 0.3)) / 0.3) : 0;
      P.d.style.left = p.x + "px"; P.d.style.top = p.y + "px";
      P.d.style.opacity = (clamp((t - p.t0) / 0.2) * (1 - ex)).toFixed(3);
      P.d.style.transform = "perspective(1400px) translateX(" + (-40 * (1 - u) - 30 * ex).toFixed(2) + "px) rotateY(" + (p.ry || 0) + "deg) rotateX(" + (p.rx || 0) + "deg) scale(" + (0.96 + 0.04 * u).toFixed(4) + ")";
      var done = 0;
      P.lines.forEach(function (Ln, i) {
        var L = Ln.L, k = L.done > L.at ? clamp((t - L.at) / (L.done - L.at)) : t >= L.at ? 1 : 0;
        var n = Math.round(L.text.length * k);
        Ln.ln.style.visibility = t >= L.at ? "visible" : "hidden";
        if (n !== Ln.shown) { Ln.tx.innerHTML = colour(L.text.slice(0, n)) + (n < L.text.length && t >= L.at ? '<span class="cur"></span>' : ""); Ln.shown = n; }
        var tk = clamp((t - L.done - 0.05) / 0.22);
        Ln.path.style.strokeDasharray = "1 1"; Ln.path.style.strokeDashoffset = (1 - tk).toFixed(4);
        Ln.ck.style.opacity = tk > 0 ? "1" : "0";
        if (tk >= 1) done++;
      });
      if (p.status) P.st.textContent = p.status.replace("{n}", done).replace("{of}", P.lines.length);
    });

    /* marks */
    marks.forEach(function (M) {
      var m = M.m, on = t >= m.t0 && (m.t1 == null || t < m.t1);
      M.d.style.display = on ? "" : "none";
      if (!on) return;
      var r = resolve(m.at);
      if (!r) { M.d.style.display = "none"; return; }
      if (m.type === "hl") {
        // a marker swipe behind a line of text: drawn left to right, multiplied so the ink stays black
        var hp = m.pad == null ? 3 : m.pad;
        M.d.style.left = (r.x - hp) + "px"; M.d.style.top = (r.y + r.h * 0.08) + "px";
        M.d.style.width = (r.w + hp * 2) + "px"; M.d.style.height = (r.h * 0.96) + "px";
        M.d.style.opacity = String(m.alpha || 0.85);
        M.d.style.transform = "skewX(-8deg) rotate(" + (m.rot || -0.8) + "deg) scaleX(" + out5((t - m.t0) / (m.dur || 0.32)).toFixed(4) + ")";
        return;
      }
      if (m.type === "q") {
        var pt = point(m.at), u = spring((t - m.t0) / 0.55, 0.5, 13);
        M.d.style.left = pt.x + "px"; M.d.style.top = pt.y + "px";
        M.d.style.opacity = clamp((t - m.t0) / 0.08).toFixed(3);
        M.d.style.transform = "translate(-50%,-100%) rotate(" + (m.rot || 8) + "deg) scale(" + (0.2 + 0.8 * u).toFixed(4) + ")";
        return;
      }
      var pad = m.pad == null ? 6 : m.pad, w = r.w + pad * 2, h = r.h + pad * 2;
      if (!M.built) { M.d.setAttribute("width", w); M.d.setAttribute("height", h); M.p.setAttribute("d", roughEllipse(w, h, m.seed || 1.7)); M.built = true; }
      M.d.style.left = (r.x - pad) + "px"; M.d.style.top = (r.y - pad) + "px";
      M.p.style.strokeDashoffset = (1 - out3((t - m.t0) / (m.dur || 0.38))).toFixed(4);
    });

    /* the pointer: a constant size on screen, whatever the zoom */
    var tip = null;
    if (ptr) {
      var vis = onOff(cfg.pointerShow || [{ t: 0, on: true, dur: 0 }], t);
      var pp = pointerAt(t);
      var press = 0;
      (cfg.clicks || []).forEach(function (ct) { var d = t - ct; if (d >= 0 && d < 0.22) press = Math.sin((d / 0.22) * Math.PI); });
      ptr.style.left = pp.x + "px"; ptr.style.top = pp.y + "px";
      ptr.style.opacity = vis.toFixed(3);
      ptrSvg.style.transform = "scale(" + ((1.18 / s) * (1 - 0.14 * press)).toFixed(4) + ")";
      var pr = ptr.getBoundingClientRect();
      tip = { x: pr.left, y: pr.top, shown: vis > 0.5 };
    }
    return tip;
  };

  F.probe = function (js) { try { return !!new Function("F", js)(F); } catch (e) { return false; } };
  F.byText = byText;
})();
