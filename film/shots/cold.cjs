// Shot 1 (0 to 2.454 s): the cold open. In wat's dark terminal, npm run dev is typed and fails on
// EADDRINUSE. wat's red stroke and its duck appear by the line (the app's own marks), a red "?" pops over the
// duck and the error code is circled. A fast push-in all the way.
// The page is the demo's "A dev server fails" scene; the film hides its lines and shows them as if printed.
const CPS = 19, T_TYPE = 0.1, CMD = "npm run dev", T_ENTER = T_TYPE + CMD.length / CPS + 0.08;
const OUT0 = T_ENTER + 0.05;
const lineAt = (i) => (i <= 4 ? OUT0 + (i - 2) * 0.035 : i === 5 ? OUT0 + 0.13 : OUT0 + 0.16 + (i - 6) * 0.022);
const T_CAUGHT = 1.02;

module.exports = {
  name: "cold",
  url: "theme=light&play=catch",
  seconds: 2.454,
  pre: 0.3,
  async setup({ page }) {
    await page.evaluate(() => {
      // number the lines, and put the command's text in a span that can be typed out
      document.querySelectorAll(".demo-line").forEach((e, i) => e.setAttribute("data-fi", String(i)));
      const line = document.querySelector(".wat-failed");
      line.setAttribute("data-fail", "");
      for (const n of [...line.childNodes]) if (n.nodeType === 3 && n.data.trim() === "npm run dev") {
        const w = document.createElement("span"); w.className = "F-tw";
        w.innerHTML = '<span class="F-type">npm run dev</span><span class="F-cursor"></span>';
        n.replaceWith(w);
      }
    });
  },
  cues: [
    ...[...CMD].map((c, i) => ({ t: T_TYPE + i / CPS, sfx: c === " " ? "space" : "key" })),
    { t: T_ENTER, sfx: "enter" },
    { t: lineAt(5), sfx: "thud" },
    { t: T_CAUGHT, sfx: "squeak" },
    { t: T_CAUGHT + 0.2, sfx: "pen" },
  ],
  cfg: {
    persp: 1600,
    css: `.F-tw { position: relative; display: inline-block; }
      .demo-line[data-fail]:not(.F-caught) { }
      .demo-line[data-fail]:not(.F-caught)::before { opacity: 0; }
      .demo-line[data-fail]:not(.F-caught) .term-duck { visibility: hidden; }
      .demo-prompt { transition: none !important; }`,
    typed: [{ sel: ".F-tw", t0: T_TYPE, cps: CPS, n: CMD.length, cursor0: -1, t1: T_ENTER }],
    classes: [{ sel: ".demo-line[data-fail]", cls: "F-caught", t0: T_CAUGHT }],
    shows: [
      ...Array.from({ length: 12 }, (_, k) => ({ sel: `.demo-line[data-fi="${k + 2}"]`, t0: lineAt(k + 2) })),
      { sel: ".demo-prompt", t0: lineAt(13) + 0.08 },
    ],
    pops: [{ sel: ".demo-line[data-fail] .term-duck", t0: T_CAUGHT, dur: 0.5, from: 0.1, ease: "bouncy", origin: "50% 80%" }],
    marks: [
      { type: "q", t0: T_CAUGHT + 0.12, at: { sel: ".demo-line[data-fail] .term-duck", fx: 0.9, fy: -0.1 }, size: 20, rot: 10 },
      { type: "circle", t0: T_CAUGHT + 0.2, dur: 0.36, at: { sub: "EADDRINUSE", nth: 0 }, pad: 5, width: 2.2, color: "#ff7a66" },
    ],
    camera: [
      { t: 0, at: { x: 120, y: 82 }, s: 2.75, rx: 4, ry: 7, rz: -1.2, ax: 700, ay: 410 },
      { t: 0.02, dur: 0.75, ease: "out", at: { x: 140, y: 88 }, s: 2.85 },
      { t: T_ENTER, dur: 0.55, ease: "spring", at: { x: 205, y: 150 }, s: 2.3, rx: 3, ry: 5, rz: -0.6 },
      { t: T_CAUGHT - 0.05, dur: 1.4, ease: "out", at: { x: 175, y: 135 }, s: 2.62, rx: 2, ry: 4, rz: 0 },
    ],
  },
};
