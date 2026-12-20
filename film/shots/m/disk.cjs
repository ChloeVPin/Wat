const { cut } = require("../lib.cjs");
module.exports = cut({ name: "m-disk", url: "theme=light&play=disk", seconds: 1.636, pre: 3.2, float: true,
  label: "Old junk, found.", key: "found.", cam: { x: 1172, y: 250, s: 1.55, ry: 6, ax: 1000, ay: 410 }, from: { ry: -12, dx: -40, rz: -1.2 },
  cues: [{ t: 0.05, sfx: "pen2" }] });
