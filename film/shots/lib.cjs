// shared bits for shots
const PROGRAM = [
  'root = Screen([card])',
  'owner = Query("port_owner", {port: 3000}, {port: 3000, free: false, pid: 0}, 3)',
  'kill = Mutation("process_kill", {pid: owner.pid})',
  'rerun = Mutation("command_rerun", {historyId: "h_1765300000000_a1"})',
  'rerunOther = Mutation("command_rerun", {historyId: "h_1765300000000_a1", env: {PORT: "3001"}})',
  'open = Mutation("open_url", {url: "http://localhost:3000"})',
  'card = FixCard("Port 3000 is taken", "Another process is already listening on port 3000, so next dev could not start.", ["Error: listen EADDRINUSE: address already in use :::3000"], "EADDRINUSE", [who], [fix, other, look])',
  'who = PortOwner(3000, owner)',
  'fix = ActionButton("Stop it and rerun", "kill " + owner.pid + " && npm run dev", Action([@Run(kill), @Run(owner), @Run(rerun)]), "primary", kill, "Stop " + owner.project + " (pid " + owner.pid + ")?", "Stopped and rerunning")',
  'other = ActionButton("Use 3001 instead", "PORT=3001 npm run dev", @Run(rerunOther), "secondary", rerunOther, null, "Rerunning on 3001")',
  'look = ActionButton("Open what\'s on 3000", "open http://localhost:3000", @Run(open), "secondary", open, null, "Opened")',
];
const inSide = (text) => `return F.byText(${JSON.stringify(text)}, true, ".demo-side").length > 0`;
module.exports = { PROGRAM, inSide };
// focus the terminal (a click on its empty part) and park the mouse off the window
async function focusTerm({ mouse }) {
  await mouse("mouseMoved", 400, 600); await mouse("mousePressed", 400, 600, { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", 400, 600, { button: "left", clickCount: 1 }); await mouse("mouseMoved", 1500, 900);
}
// type a command in the pre-roll, so the panel is whole when the shot starts
const preType = (text, t0, cps = 12) => [{ t: t0, type: text, cps }, { t: t0 + text.length / cps + 0.12, type: "\n" }];
const ON = (t) => [{ t, on: true, dur: 0.001 }];
module.exports.focusTerm = focusTerm; module.exports.preType = preType; module.exports.ON = ON;
// a montage cut: a whip-in to one framing, a label, a slow drift
function cut(o) {
  const c = o.cam;
  return {
    name: o.name, url: o.url, seconds: o.seconds, pre: o.pre || 0, setup: o.setup, cues: o.cues || [], probes: o.probes,
    cfg: {
      drift: 0.012, float: o.float ? ON(-5) : undefined, css: o.css,
      camera: [
        { t: 0, at: { x: c.x + (o.from?.dx ?? 60), y: c.y + (o.from?.dy ?? 30) }, s: c.s * 0.86, rx: (c.rx ?? 2) + 4, ry: (c.ry ?? 0) + (o.from?.ry ?? 10), rz: o.from?.rz ?? 1.2, ax: c.ax, ay: c.ay + 30 },
        { t: 0.0, dur: 0.75, ease: "spring", at: { x: c.x, y: c.y }, s: c.s, rx: c.rx ?? 2, ry: c.ry ?? 0, rz: 0, ax: c.ax, ay: c.ay },
      ],
      captions: [{ t0: 0.06, text: o.label, key: o.key, x: 92, y: 92, size: 42, stagger: 0.04 }],
      marks: o.marks, pointer: o.pointer,
    },
  };
}
module.exports.cut = cut;
