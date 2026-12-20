const { cut } = require("../lib.cjs");
// the notes dev server crashes as it starts; after the third time in a minute its chip says so (page 9.9 s)
module.exports = cut({ name: "m-peek", url: "theme=light&play=peek", seconds: 2.182, pre: 8.9,
  label: "Crash loops,\ncaught.", key: "caught.", cam: { x: 330, y: 690, s: 1.7, ry: 6, ax: 910, ay: 500 }, from: { ry: -10, dx: -40, rz: -1 },
  marks: [{ type: "circle", t0: 1.15, dur: 0.4, at: { sub: "restarted 3 times in a minute", sel: ".demo-win" }, pad: 6, width: 3, color: "#f5c211", seed: 2.2 }],
  cues: [{ t: 1.0, sfx: "thud", gain: 0.6 }, { t: 1.15, sfx: "marker" }] });
