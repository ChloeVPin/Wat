// Shot 3 (4.636 s to 11.181 s of the film, 3 bars): "A model writes the screen."
// wat is typed under the failure, the panel slides in, the terminal fades, and the program that draws the card
// streams beside it, one statement at a time, each ticked as the guard passes it.
const { PROGRAM, inSide } = require("./lib.cjs");
const T = require("./timing.json").magic || {};
const at = (k, d) => (T[k] != null ? T[k] : d);

// statement i shows when it has streamed; the card's own parts appear as their statements complete
const L = (i, a, b) => ({ text: PROGRAM[i], at: a, done: b });
const t7 = at("title", 2.24), t8 = at("owner", 2.8), t9 = at("fix", 3.1), t10 = at("other", 3.7), t11 = at("look", 4.2), s0 = Math.max(1.56, at("stream", 1.56));
const pre = (i) => s0 + ((t7 - 0.25 - s0) * [0, 0.06, 0.26, 0.36, 0.5, 0.74, 0.88][i]);

const LINES = () => module.exports.cfg.program.lines;
module.exports = {
  name: "magic",
  url: "theme=light&play=catch",
  seconds: 6.545,
  pre: 0.6,
  async setup({ mouse }) { await mouse("mouseMoved", 400, 600); await mouse("mousePressed", 400, 600, { button: "left", buttons: 1, clickCount: 1 }); await mouse("mouseReleased", 400, 600, { button: "left", clickCount: 1 }); await mouse("mouseMoved", 1500, 900); },
  // the stream, slowed to about a real model's pace
  warp: [{ t0: 1.0, t1: 4.6, rate: 0.45 }],
  cues: [{ t: 0.12, type: "wat", cps: 8 }, { t: 0.62, type: "\n" }, { t: 0.7, sfx: "swoosh" }, { t: 2.3, sfx: "pen" }, { t: 2.85, sfx: "pen2" }],
  probes: {
    open: "return !!document.querySelector('.demo-stage.is-open')",
    title: inSide("Port 3000 is taken"),
    owner: inSide("old-landing"),
    fix: inSide("Stop it and rerun"),
    other: inSide("Use 3001 instead"),
    look: inSide("Open what's on 3000"),
  },
  cfg: {
    drift: 0.006,
    camera: [
      { t: 0, at: { x: 470, y: 290 }, s: 1.5, ry: 4, rx: 2, ax: 700, ay: 420 },
      { t: 0.05, dur: 1.2, ease: "out", at: { x: 450, y: 310 }, s: 1.56, ry: 3 },
      // the panel arrives: pull back to it
      { t: 0.95, dur: 1.4, ease: "soft", at: { x: 1172, y: 380 }, s: 0.9, ry: -7, rx: 2, ax: 1030, ay: 408 },
      { t: 3.2, dur: 3.2, ease: "smooth", at: { x: 1172, y: 380 }, s: 0.94, ry: -9, rx: 2.5, ax: 1040, ay: 410 },
    ],
    float: [{ t: 0.95, on: true, dur: 0.5 }],
    captions: [{ t0: 1.42, text: "A model writes\nthe screen.", key: "writes", x: 92, y: 92, size: 46 }],
    program: {
      t0: 1.5, x: 84, y: 286, w: 560, ry: 7, rx: 2, title: "OpenUI Lang", status: "{n} of {of} checked",
      lines: [L(0, pre(0), pre(1)), L(1, pre(1), pre(2)), L(2, pre(2), pre(3)), L(3, pre(3), pre(4)), L(4, pre(4), pre(5)), L(5, pre(5), pre(6)), L(6, pre(6), t7), L(7, t7 + 0.02, t8), L(8, t8 + 0.02, t9), L(9, t9 + 0.02, t10), L(10, t10 + 0.02, t11)],
    },
  },
};

module.exports.cues.push(...module.exports.cfg.program.lines.map((l) => ({ t: l.done + 0.06, sfx: "tick" })));
