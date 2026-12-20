// Shot 6 (17.727 to 22.091 s, 2 bars, straight after Stop old-landing?): "The screen updates itself."
// old-landing is stopped in its own tab, not from wat. The card reads port 3000 again by itself: the sleeping
// process leaves the drawing, the box says free, the title and the button are rewritten. The first framing keeps
// the old "Stop it and rerun" button (window y 334 down) just below the frame, so it doesn't undo the question
// the shot before ended on; the camera pulls back only once the button has been rewritten.
// Page times (measured, deterministic): ^C 5.15 s, "free" 5.72 s, new title 6.92 s.
const { inSide } = require("./lib.cjs");
const PRE = 4.4; // shot t = page t - PRE
module.exports = {
  name: "live",
  url: "theme=light&play=live",
  seconds: 4.364,
  pre: PRE,
  probes: { free: inSide("free"), title: inSide("Port 3000 is free now"), rerun: inSide("Rerun npm run dev") },
  cues: [{ t: 5.72 - PRE - 0.3, sfx: "pen" }, { t: 6.92 - PRE, sfx: "pen2" }, { t: 7.25 - PRE, sfx: "tick" }],
  cfg: {
    // the card's subtitle ("old-landing stopped, and not from here.") is right for this scene, where old-landing
    // stopped in its own tab; in the cut this shot follows the Stop old-landing? click, so the line is left off
    css: `[aria-live="polite"][class*="wat-title-in"] { display: none !important; }`,
    drift: 0.007,
    float: [{ t: -1, on: true, dur: 0.001 }],
    camera: [
      { t: 0, at: { x: 1172, y: 222 }, s: 1.9, rx: 2, ry: 9, rz: 0.3, ax: 945, ay: 600 },
      { t: 0.02, dur: 1.6, ease: "out", at: { x: 1176, y: 226 }, s: 2.0, ry: 7 },
      { t: 6.92 - PRE + 0.08, dur: 1.4, ease: "spring", at: { x: 1172, y: 292 }, s: 1.36, rx: 2, ry: -6, rz: 0, ax: 985, ay: 402 },
    ],
    captions: [{ t0: 0.15, text: "The screen\nupdates itself.", key: "itself.", x: 92, y: 92, size: 44 }],
  },
};
