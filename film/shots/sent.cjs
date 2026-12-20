// Shot 7 (22.091 to 24.273 s, 1 bar, straight after the redraw): "Secrets are taken out first."
// A question with a key pasted in it, in the terminal; the key is circled. Whip to the panel's What wat sent:
// the same question, with the key replaced by [redacted:stripe-key].
// The key is plainly fake, and is put together here so no file holds one.
const { focusTerm, ON } = require("./lib.cjs");
const KEY = ["sk", "live", "51DemoNotARealKey0000"].join("_");
const ASK = `wat why does STRIPE_KEY=${KEY} fail`;
const T_WHIP = 0.78;
module.exports = {
  name: "sent",
  url: "theme=light&play=catch",
  seconds: 2.182,
  pre: 5.6,
  setup: focusTerm,
  cues: [
    { t: -5.5, type: ASK, cps: 24 },
    { t: -5.5 + ASK.length / 24 + 0.1, type: "\n" },
    // open What wat sent once the card is whole
    { t: -0.9, js: `(() => { const b = F.byText("What wat sent", true, ".demo-side")[0]; b && b.click(); return !!b; })()`, log: true },
    { t: 0.14, sfx: "pen" },
    { t: T_WHIP, sfx: "swoosh" },
    { t: T_WHIP + 0.5, sfx: "pen2" },
  ],
  cfg: {
    drift: 0.008,
    float: [{ t: T_WHIP - 0.05, on: true, dur: 0.4 }],
    camera: [
      { t: 0, at: { sub: "STRIPE_KEY=", sel: ".demo-term", fx: 0.9 }, s: 2.35, rx: 3, ry: 8, rz: -0.8, ax: 640, ay: 420 },
      { t: 0.02, dur: 0.8, ease: "out", s: 2.45, ry: 7 },
      { t: T_WHIP, dur: 0.75, ease: "spring", at: { text: "[redacted:stripe-key]", fx: 0.2, dy: 40 }, s: 1.72, rx: 2, ry: -6, rz: 0, ax: 1000, ay: 380 },
    ],
    captions: [{ t0: T_WHIP + 0.22, text: "Secrets are\ntaken out first.", key: "taken out", x: 92, y: 92, size: 44 }],
    marks: [
      { type: "circle", t0: 0.12, dur: 0.36, at: { sub: KEY, sel: ".demo-term" }, pad: 6, width: 2.2, color: "#ff7a66", seed: 0.7 },
      { type: "circle", t0: T_WHIP + 0.5, dur: 0.4, at: { text: "[redacted:stripe-key]" }, pad: 6, width: 2.2, color: "#3b5bdb", seed: 3.1 },
    ],
  },
};
