// Shot 9 (27.0 to 29.727 s): the caption from shot 8 stays. What Claude Code changed: 3 things worth a look.
// The pointer clicks Put this file back on src/config.ts (a key written into it), and wat asks first.
const { ON } = require("./lib.cjs");
const { CAP } = require("./agents.cjs");
const T_CLICK = 1.15;
module.exports = {
  name: "changed",
  url: "theme=light&play=changed",
  seconds: 2.727,
  pre: 6.2,
  cues: [
    { t: -4.7, js: `(() => { const d = [...document.querySelectorAll(".term-duck")].pop(); d && d.click(); return !!d; })()`, log: true },
    { t: T_CLICK, click: true }, { t: T_CLICK + 0.1, sfx: "pen" },
  ],
  cfg: {
    drift: 0.009,
    float: ON(-3),
    camera: [
      { t: 0, at: { x: 1176, y: 236 }, s: 1.62, rx: 3, ry: -10, rz: -0.6, ax: 1040, ay: 400 },
      { t: 0.02, dur: 1.2, ease: "out", at: { x: 1176, y: 250 }, s: 1.72, ry: -8, rz: -0.3 },
      { t: T_CLICK + 0.05, dur: 1.2, ease: "spring", at: { x: 1182, y: 268 }, s: 1.86, rx: 2, ry: -5, rz: 0, ax: 1040, ay: 405 },
    ],
    captions: [{ t0: -5, ...CAP }],
    pointer: [
      { at: { x: 1320, y: 560 } },
      { t: 0.25, dur: 0.72, at: { text: "Put this file back", nth: 0, fx: 0.4, fy: 0.6 }, bend: 30, lift: 10 },
    ],
  },
};
