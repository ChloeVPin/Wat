const { cut } = require("../lib.cjs");
module.exports = cut({ name: "m-split", url: "theme=light&play=split", seconds: 1.636, pre: 0.6,
  label: "Split panes.", key: "Split", cam: { x: 476, y: 230, s: 1.4, ry: -5, ax: 720, ay: 440 }, from: { ry: 10, dx: 60 },
  cues: [{ t: 0.05, sfx: "key" }] });
