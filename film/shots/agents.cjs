// Shot 8 (24.272 to 27.0 s): "Your coding agents, watched."
// wat show me my agents: three agents at work, and a red line between the two that changed the same file.
const { focusTerm, preType, ON } = require("./lib.cjs");
const CAP = { text: "Your coding agents,\nwatched.", key: "watched.", x: 92, y: 92, size: 44 };
module.exports = {
  name: "agents",
  url: "theme=light",
  seconds: 2.728,
  pre: 7.0,
  setup: focusTerm,
  cues: [...preType("wat show me my agents", -6.9, 22), { t: 0.62, sfx: "marker" }],
  CAP,
  cfg: {
    drift: 0.009,
    float: ON(-3),
    camera: [
      { t: 0, at: { x: 1176, y: 292 }, s: 1.66, rx: -2, ry: 9, rz: 0.5, ax: 1045, ay: 430 },
      { t: 0.02, dur: 2.6, ease: "smooth", at: { x: 1170, y: 268 }, s: 1.86, rx: 1, ry: 3, rz: 0, ax: 1040, ay: 420 },
    ],
    captions: [{ t0: 0.1, ...CAP }],
    marks: [{ type: "circle", t0: 0.6, dur: 0.42, at: { sub: "src/auth/session.ts", sel: ".demo-side" }, pad: 6, width: 3, color: "#f5c211", seed: 1.2 }],
  },
};
