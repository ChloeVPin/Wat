const { cut, focusTerm } = require("../lib.cjs");
module.exports = cut({ name: "m-palette", url: "theme=light&play=catch", seconds: 1.636, pre: 0.8, setup: focusTerm,
  label: "One palette.", key: "palette.", cam: { x: 420, y: 330, s: 1.32, ry: 5, ax: 930, ay: 430 }, from: { ry: -10, dx: -50, rz: -1 },
  cues: [{ t: -0.05, key: "Control+Shift+P" }] });
