// Shot 4 (11.181 to 15.545 s, 2 bars): "Every part shows where it came from."
// The port card, floating. The pointer clicks How wat knows, then the old-landing drawing; its receipt opens
// (the read, what it is, when it ran, what came back) and the camera goes straight in on it. A marker swipes the
// read (port_owner) and then what it returned (pid: 48211), so the receipt reads in two seconds.
const { focusTerm, preType, ON } = require("./lib.cjs");
const T_KNOWS = 0.72, T_PART = 1.45, T_HL1 = 2.15, T_HL2 = 2.6;
module.exports = {
  name: "knows",
  url: "theme=light&play=catch",
  seconds: 4.364,
  pre: 3.6,
  setup: focusTerm,
  cues: [...preType("wat", -3.5, 10), { t: T_KNOWS, click: true }, { t: T_PART, click: true }, { t: T_PART + 0.12, sfx: "pen" }, { t: T_HL1, sfx: "marker" }, { t: T_HL2, sfx: "marker" }],
  probes: { card: "return !!document.querySelector('[data-wat-knows-card]')" },
  cfg: {
    drift: 0.008,
    float: ON(-2),
    // the app places the receipt from on-screen sizes, which the camera's scale would stretch: pin it where it
    // sits at scale 1 (measured: 287.3 px)
    css: "[data-wat-knows-card] { top: 287.3px !important; }",
    camera: [
      { t: 0, at: { x: 1172, y: 372 }, s: 0.97, rx: -2, ry: 7, rz: 0.4, ax: 1010, ay: 402 },
      { t: 0.02, dur: 1.6, ease: "out", at: { x: 1172, y: 392 }, s: 1.02, ry: 5, rz: 0 },
      // the panel's left edge (window x 952) stays right of the caption; the read and its result fill the frame
      { t: T_PART + 0.08, dur: 1.0, ease: "spring", at: { x: 1150, y: 455 }, s: 2.0, rx: 1.2, ry: -3, ax: 1040, ay: 470 },
    ],
    captions: [{ t0: 0.25, text: "Every part shows\nwhere it came from.", key: "came from.", x: 92, y: 92, size: 44 }],
    pointer: [
      { at: { x: 1300, y: 640 } },
      { t: 0.12, dur: 0.55, at: { text: "How wat knows", fx: 0.45, fy: 0.6 }, bend: -20, lift: 10 },
      { t: 0.84, dur: 0.55, at: { text: "old-landing", fx: 0.5, fy: 0.55 }, bend: 40, lift: 40 },
    ],
    pointerShow: [{ t: 0, on: true, dur: 0.001 }, { t: T_PART + 0.25, on: false, dur: 0.25 }],
    marks: [
      { type: "hl", t0: T_HL1, dur: 0.34, at: { sub: "port_owner", sel: "[data-wat-knows-card]" } },
      { type: "hl", t0: T_HL2, dur: 0.3, at: { sub: "pid: 48211", sel: "[data-wat-knows-card]" } },
    ],
  },
};
