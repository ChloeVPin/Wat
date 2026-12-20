// Shot 11 (33.0 to 41.727 s, 4 bars, on the drop): "What did I miss?"
// Back from a break. On the drop the card opens out of the dark: While you were away, 2 things need you and
// 2 jobs finished. The camera leans in on the first, Claude Code's question; Answer it takes you to the api tab,
// where the question waits. Pull back wide on the whole app, then ease in on the question.
// everything starts 0.15 s earlier than first cut, so the card swings in on the drop frame itself
const PRE = 0.70, T_ANSWER = 4.30, T_WIDE = 4.47;
module.exports = {
  name: "away",
  url: "theme=light&play=away",
  seconds: 8.727,
  pre: PRE,
  cues: [
    { t: 0.05, sfx: "swoosh" }, { t: 0.47, sfx: "squeak" },
    { t: 0.6, sfx: "tick" }, { t: 0.71, sfx: "tick" }, { t: 0.82, sfx: "tick" },
    { t: T_ANSWER, click: true },
    { t: T_WIDE, sfx: "swoosh" },
  ],
  probes: { asked: `return /remove it\\?/.test(document.querySelector(".demo-term").textContent)` },
  cfg: {
    drift: 0.006,
    float: [{ t: -1, on: true, dur: 0.001 }, { t: T_WIDE - 0.05, on: false, dur: 0.5 }],
    camera: [
      { t: 0, at: { x: 1172, y: 330 }, s: 1.0, rx: 7, ry: 15, rz: 0.8, ax: 1010, ay: 560 },
      { t: 0, dur: 1.5, ease: "spring", at: { x: 1172, y: 330 }, s: 1.08, rx: 2, ry: -5, rz: 0, ax: 1000, ay: 405 },
      { t: 2.35, dur: 1.7, ease: "smooth", at: { x: 1190, y: 262 }, s: 1.75, rx: 2, ry: -3, ax: 1010, ay: 420 },
      { t: T_WIDE, dur: 1.1, ease: "soft", at: { x: 700, y: 380 }, s: 0.98, rx: 3, ry: -4, ax: 720, ay: 420 },
      { t: 5.75, dur: 2.9, ease: "smooth", at: { x: 250, y: 286 }, s: 1.66, rx: 2, ry: 3, ax: 640, ay: 400 },
    ],
    captions: [
      { t0: 0, t1: T_WIDE + 0.1, text: "What did I\nmiss?", key: "miss?", x: 92, y: 92, size: 60 },
      { t0: 5.2, text: "Straight to\nwhat needs you.", key: "needs you.", x: 250, y: 560, size: 50 },
    ],
    pointer: [
      { at: { x: 1392, y: 700 } },
      { t: 3.3, dur: 0.85, at: { text: "Answer it", fx: 0.5, fy: 0.62 }, bend: -30, lift: 10 },
      { t: T_WIDE + 0.1, dur: 0.9, at: { x: 1300, y: 420 }, bend: 10, lift: 0 },
    ],
    pointerShow: [{ t: 3.25, on: true, dur: 0.15 }, { t: T_WIDE + 0.15, on: false, dur: 0.3 }],
  },
};
