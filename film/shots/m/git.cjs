const { cut } = require("../lib.cjs");
module.exports = cut({ name: "m-git", url: "theme=light&play=draw-git", seconds: 2.182, pre: 2.4, float: true,
  label: "Your git, drawn.", key: "drawn.", cam: { x: 1172, y: 360, s: 1.42, ry: -6, ax: 1000, ay: 400 }, from: { ry: 12, dx: 40 },
  cues: [{ t: 0.05, sfx: "pen" }] });
