// Shot 5 (15.545 to 17.727 s, 1 bar): "Nothing runs until you click."
// A macro on Stop it and rerun; the pointer clicks it and it turns into a question: Stop old-landing?
const { focusTerm, preType, ON } = require("./lib.cjs");
const T_CLICK = 0.7;
module.exports = {
  name: "ask",
  url: "theme=light&play=catch",
  seconds: 2.182,
  pre: 3.6,
  setup: focusTerm,
  cues: [...preType("wat", -3.5, 10), { t: T_CLICK, click: true }, { t: T_CLICK + 0.1, sfx: "pen" }],
  cfg: {
    drift: 0.01,
    float: ON(-2),
    camera: [
      { t: 0, at: { text: "Stop it and rerun", fx: 0.3 }, s: 2.3, rx: 4, ry: -9, rz: -0.6, ax: 905, ay: 470 },
      { t: 0.02, dur: 0.8, ease: "out", s: 2.18, rx: 3, ry: -7, rz: -0.3 },
      { t: T_CLICK + 0.05, dur: 1.0, ease: "spring", at: { x: 1182, y: 370 }, s: 1.8, rx: 2, ry: -5, rz: 0, ax: 1010, ay: 455 },
    ],
    captions: [{ t0: 0.08, text: "Nothing runs\nuntil you click.", key: "click.", x: 92, y: 92, size: 44 }],
    pointer: [
      { at: { x: 1330, y: 560 } },
      { t: 0.0, dur: 0.62, at: { text: "Stop it and rerun", fx: 0.42, fy: 0.62 }, bend: 20, lift: 6 },
    ],
  },
};
