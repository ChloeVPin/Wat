const { cut } = require("../lib.cjs");
module.exports = cut({ name: "m-whatif", url: "theme=light&play=what-if", seconds: 1.636, pre: 3.4, float: true,
  label: "See it before\nyou run it.", key: "before", cam: { x: 1172, y: 330, s: 1.45, ry: -7, ax: 1000, ay: 400 }, from: { ry: 12, dy: 50 },
  cues: [{ t: 0.05, sfx: "pen" }] });
