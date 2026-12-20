// Shot 10 (29.727 to 33.0 s, into the drop): the caption from shot 8, then the hand-off.
// pnpm build failed in the web tab; wat's fix card has Hand to Claude Code. A click, and wat switches to the shop
// tab, where Claude Code is open, and types the whole problem into its input, where it waits for Enter.
// The camera pulls back on the click so you see the tab change and the text land beside "Handed to Claude Code",
// then dives in on the input box (its top rule at window y 214, "? for shortcuts" at 590, x 24 to 920) and grows
// upward from the box's bottom-left corner into the drop, so the frame never rests on empty terminal.
const { CAP } = require("./agents.cjs");
const T_CLICK = 0.62, T_OUT = 0.74, T_IN = 1.36, T_PUSH = 2.45;
const BOX = { x: 24, y: 600 }; // the input box's bottom-left corner, held at screen (268, 622)
module.exports = {
  name: "handoff",
  url: "theme=light&play=handoff",
  seconds: 3.273,
  pre: 6.2,
  cues: [
    { t: -5.6, js: `(() => { const d = [...document.querySelectorAll(".term-duck")].pop(); d && d.click(); return !!d; })()`, log: true },
    { t: T_CLICK, click: true }, { t: T_IN, sfx: "swoosh" },
  ],
  probes: { handed: `return F.byText("Handed to Claude Code", false, ".demo-side").length > 0`, typed: `return /Can you fix it\\?/.test(document.querySelector(".demo-term").textContent)` },
  cfg: {
    drift: 0.004,
    float: [{ t: -3, on: true, dur: 0.001 }, { t: T_OUT, on: false, dur: 0.45 }],
    camera: [
      { t: 0, at: { x: 1166, y: 548 }, s: 1.86, rx: 3, ry: 9, rz: 0.6, ax: 985, ay: 430 },
      { t: 0.02, dur: 0.9, ease: "out", at: { x: 1168, y: 560 }, s: 1.95, ry: 7, rz: 0.3 },
      { t: T_OUT, dur: 0.6, ease: "spring", at: { x: 698, y: 381 }, s: 0.97, rx: 2, ry: -3, rz: 0, ax: 720, ay: 410 },
      { t: T_IN, dur: 0.75, ease: "spring", at: BOX, s: 1.3, rx: 1, ry: 0.5, rz: 0, ax: 268, ay: 622 },
      { t: T_PUSH, dur: 0.85, ease: "inout", at: BOX, s: 1.55, rx: 1, ry: 0.5, ax: 268, ay: 622 },
    ],
    captions: [
      { t0: -5, t1: T_CLICK + 0.08, ...CAP },
      { t0: T_IN + 0.22, text: "Handed to\nClaude Code.", key: "Claude Code.", x: 92, y: 660, size: 42 },
    ],
    pointer: [
      { at: { x: 1330, y: 760 } },
      { t: 0.0, dur: 0.55, at: { text: "Hand to Claude Code", fx: 0.4, fy: 0.6 }, bend: 20, lift: 8 },
      { t: T_OUT + 0.1, dur: 0.6, at: { x: 1300, y: 690 }, bend: 10, lift: 0 },
    ],
    pointerShow: [{ t: 0, on: true, dur: 0.001 }, { t: T_IN - 0.1, on: false, dur: 0.2 }],
  },
};
