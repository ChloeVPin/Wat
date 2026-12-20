// Three dark thumbnails for the wat 0.1.8 film, plus a 160 px legibility sheet.
// usage: node thumbs/make.cjs   -> out/thumbs/<name>.png (2560x1440), <name>.jpg (1280x720), test-160.png
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "out", "thumbs");
fs.mkdirSync(OUT, { recursive: true });
const D = JSON.parse(fs.readFileSync(path.join(ROOT, "rig/assets/duck.json"), "utf8"));

// deterministic wobble for hand-drawn lines
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const j = (a) => (rnd() - 0.5) * 2 * a;

const ink = (paths) => paths.map(([d, stroke, sw, fill]) => fill
  ? `<path d="${d}" fill="${fill}"/>`
  : `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`).join("");
// the duck faces right; flip=true faces it left
function duck({ x, y, s, wing = "rest", eye = "wat", flip = false }) {
  const body = `${ink(D.BODY)}${ink(wing === "point" ? D.POINT_WING : D.WING)}${ink(D.EYES[eye])}`;
  return `<g filter="url(#sticker)"><g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s}) translate(${-D.BELLY_X} 0)">${body}</g></g>`;
}
// a rough line drawn twice, like the app's ink
function rough(x1, y1, x2, y2, { c = "var(--ink)", w = 4, a = 2 } = {}) {
  const one = () => { const mx = (x1 + x2) / 2 + j(a), my = (y1 + y2) / 2 + j(a); return `<path d="M${x1 + j(a)} ${y1 + j(a)} Q ${mx} ${my} ${x2 + j(a)} ${y2 + j(a)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`; };
  return one() + one();
}
function roughRect(x, y, w, h, o = {}) {
  return rough(x, y, x + w, y, o) + rough(x + w, y, x + w, y + h, o) + rough(x + w, y + h, x, y + h, o) + rough(x, y + h, x, y, o);
}
// a hand-drawn loop around a box, open at the end like a pen circle
function loop(cx, cy, rx, ry, { c = "#f5c211", w = 7, turns = 1.12, tilt = -6 } = {}) {
  const pts = [];
  const n = 48;
  for (let i = 0; i <= n * turns; i++) {
    const t = (i / n) * Math.PI * 2 - 2.2;
    const k = 1 + 0.04 * Math.sin(i * 0.7) + (i / (n * turns)) * 0.06;
    pts.push([rx * k * Math.cos(t), ry * k * Math.sin(t)]);
  }
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  return `<g transform="translate(${cx} ${cy}) rotate(${tilt})"><path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}
// a tick and a strike, ink style
const tick = (x, y, s, c) => `<path d="M${x} ${y} l ${s * 0.38} ${s * 0.4} l ${s * 0.72} ${-s * 0.9}" fill="none" stroke="${c}" stroke-width="${s * 0.16}" stroke-linecap="round" stroke-linejoin="round"/>`;

const SVGDEFS = `<svg width="0" height="0" style="position:absolute"><defs>
<filter id="sticker" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
  <feMorphology in="SourceAlpha" operator="dilate" radius="4" result="d0"/><feGaussianBlur in="d0" stdDeviation="4" result="d1"/><feComponentTransfer in="d1" result="d"><feFuncA type="linear" slope="6" intercept="-1.4"/></feComponentTransfer>
  <feFlood flood-color="#fbfaf6"/><feComposite in2="d" operator="in" result="o"/>
  <feGaussianBlur in="d" stdDeviation="14" result="b"/><feOffset in="b" dy="16" result="bo"/>
  <feFlood flood-color="#000" flood-opacity=".55"/><feComposite in2="bo" operator="in" result="sh"/>
  <feMerge><feMergeNode in="sh"/><feMergeNode in="o"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter></defs></svg>`;

const head = (spot) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face{font-family:S;src:url(../../rig/assets/shantell.woff2) format("woff2");font-weight:300 800}
@font-face{font-family:M;src:url(../../rig/assets/jbm.woff2) format("woff2");font-weight:100 800}
:root{--paper:#fbfaf6;--ink:#262a33;--soft:#6b7280;--hl:#ffcf33;--beak:#f08a24;--biro:#3b5bdb;--mark:#f5c211;--red:#d9412c;--green:#2f9e44}
*{box-sizing:border-box;margin:0}
html,body{width:1280px;height:720px;overflow:hidden}
body{position:relative;font-family:S,sans-serif;color:var(--paper);background:#1d2027}
.bg{position:absolute;inset:0;background:
  ${spot},
  radial-gradient(140% 120% at 50% 50%, transparent 55%, rgba(0,0,0,.42) 100%),
  linear-gradient(rgba(251,250,246,.055) 1.5px,transparent 1.5px) -1px -1px/40px 40px,
  linear-gradient(90deg,rgba(251,250,246,.055) 1.5px,transparent 1.5px) -1px -1px/40px 40px,#1d2027}
.h{position:absolute;font-weight:800;line-height:.96;letter-spacing:-.02em;color:var(--paper);text-shadow:0 6px 30px rgba(0,0,0,.45)}
.k{position:relative;display:inline-block;color:var(--ink);text-shadow:none;isolation:isolate;padding:0 .08em}
.k::before{content:"";position:absolute;left:-.04em;right:-.06em;top:.12em;bottom:-.02em;background:var(--mark);border-radius:.16em .3em .22em .28em;transform:skewX(-7deg) rotate(-2deg);z-index:-1;box-shadow:0 10px 30px rgba(245,194,17,.25)}
.badge{position:absolute;right:34px;top:28px;font:800 48px M,monospace;color:var(--ink);background:var(--mark);padding:6px 20px 9px;border-radius:14px;transform:rotate(3deg);box-shadow:0 10px 24px rgba(0,0,0,.45);letter-spacing:-.02em}
.paper{position:absolute;background:var(--paper);color:var(--ink);border-radius:22px;
  background-image:linear-gradient(rgba(59,91,219,.07) 1.2px,transparent 1.2px),linear-gradient(90deg,rgba(59,91,219,.07) 1.2px,transparent 1.2px);background-size:28px 28px;
  box-shadow:0 2px 0 rgba(255,255,255,.6) inset,0 50px 80px -20px rgba(0,0,0,.75),0 18px 30px rgba(0,0,0,.35),0 2px 6px rgba(0,0,0,.3)}
.btn{position:relative;border:4px solid var(--ink);border-radius:16px 20px 18px 14px;font-weight:800;color:var(--ink);
  background:repeating-linear-gradient(-45deg,#ffd84d 0 9px,#ffcf33 9px 18px);
  box-shadow:0 0 0 6px rgba(245,194,17,.28),0 0 60px 18px rgba(245,194,17,.42),0 8px 0 rgba(38,42,51,.9)}
svg.over{position:absolute;left:0;top:0;overflow:visible}
</style></head><body><div class="bg"></div>${SVGDEFS}`;

const designs = {
  // 1. primary: What did I miss?
  miss: () => `${head(`radial-gradient(520px 380px at 960px 360px, rgba(255,232,190,.16), transparent 70%), radial-gradient(420px 300px at 300px 600px, rgba(255,232,190,.10), transparent 70%)`)}
<div class="h" style="left:58px;top:70px;font-size:142px">What did<br>I <span class="k">miss?</span></div>
<div class="paper" style="left:746px;top:122px;width:470px;height:470px;transform:rotate(4deg);padding:42px 40px">
  <div style="font-weight:800;font-size:58px;line-height:1.0;letter-spacing:-.02em">While you<br>were away</div>
  <div style="display:flex;gap:18px;margin-top:40px;align-items:flex-start">
    <svg width="40" height="40" viewBox="0 0 40 40" style="flex:none;margin-top:4px">${roughRect(4, 4, 32, 32, { w: 4, a: 1.2 })}</svg>
    <div style="font-weight:760;font-size:36px;line-height:1.1">Claude Code<br>has a question</div>
  </div>
  <div class="btn" style="margin-top:40px;font-size:48px;padding:14px 26px 18px;display:flex;justify-content:space-between;align-items:center">Answer it <span style="font:500 38px M,monospace;opacity:.6">↵</span></div>
</div>
<svg class="over" width="1280" height="720">${duck({ x: 352, y: 682, s: 5.0, wing: "point", eye: "wat" })}</svg>
<div class="badge">0.1.8</div>`,

  // 2. Port freed.
  port: () => `${head(`radial-gradient(560px 400px at 900px 380px, rgba(255,232,190,.17), transparent 70%)`)}
<div class="h" style="left:56px;top:170px;font-size:150px">Port<br><span class="k">freed.</span></div>
<div class="paper" style="left:578px;top:104px;width:662px;height:530px;transform:rotate(-2.5deg)">
  <svg width="662" height="530" viewBox="0 0 662 530" style="position:absolute;inset:0;overflow:visible">
    ${rough(28, 410, 634, 410, { w: 4, a: 1.5 })}
    <g>${roughRect(56, 214, 292, 196, { w: 6, a: 2.5 })}${rough(56, 256, 348, 256, { w: 5, a: 2 })}
      ${rough(74, 294, 88, 280, { w: 4, a: .6 })}${rough(330, 380, 316, 394, { w: 4, a: .6 })}
      <text x="202" y="370" text-anchor="middle" font-family="S" font-weight="800" font-size="100" fill="#262a33" letter-spacing="-2">3000</text></g>
    <text x="62" y="104" font-family="S" font-weight="800" font-size="70" fill="#d9412c">taken</text>
    ${rough(50, 82, 260, 72, { c: "#d9412c", w: 9, a: 2 })}
    <text x="132" y="186" font-family="S" font-weight="800" font-size="70" fill="#2f9e44">free</text>
    ${tick(284, 150, 62, "#2f9e44")}
  </svg>
</div>
<svg class="over" width="1280" height="720">${duck({ x: 1108, y: 506, s: 3.5, eye: "happy", flip: true })}</svg>
<div class="badge">0.1.8</div>`,

  // 3. Your agents, watched.
  agents: () => {
    const card = (x, y, name, rot) => `<div class="paper" style="left:${x}px;top:${y}px;width:474px;height:140px;transform:rotate(${rot}deg);display:flex;align-items:center;gap:22px;padding:0 30px;border-radius:20px">
      <svg width="86" height="66" viewBox="0 0 86 66" style="flex:none">${roughRect(4, 4, 78, 58, { w: 4.5, a: 1.2 })}${rough(18, 22, 30, 32, { w: 4.5, a: .5 })}${rough(30, 32, 18, 42, { w: 4.5, a: .5 })}${rough(38, 44, 62, 44, { w: 4.5, a: .5 })}</svg>
      <div style="font-weight:800;font-size:50px;letter-spacing:-.02em;white-space:nowrap">${name}</div></div>`;
    return `${head(`radial-gradient(520px 420px at 930px 380px, rgba(255,232,190,.16), transparent 70%), radial-gradient(380px 260px at 260px 610px, rgba(255,232,190,.09), transparent 70%)`)}
<div class="h" style="left:56px;top:62px;font-size:112px">Your<br>agents,<br><span class="k">watched.</span></div>
${card(772, 128, "Claude Code", -2)}
${card(772, 456, "Codex", 1.5)}
<svg class="over" width="1280" height="720">
  <g>${rough(744, 198, 716, 200, { c: "#ff5a45", w: 9, a: 1 })}${rough(716, 200, 718, 526, { c: "#ff5a45", w: 9, a: 2 })}${rough(718, 526, 746, 528, { c: "#ff5a45", w: 9, a: 1 })}
    <path d="M730 182 L756 198 L732 216" fill="none" stroke="#ff5a45" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M732 510 L758 528 L734 546" fill="none" stroke="#ff5a45" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></g>
  <text x="752" y="374" font-family="M" font-weight="700" font-size="34" fill="#ff8f80">src/auth/session.ts</text>
  ${loop(930, 362, 262, 64, { w: 8, tilt: -3 })}
  ${duck({ x: 300, y: 680, s: 4.2, wing: "point", eye: "wat" })}
</svg>
<div class="badge">0.1.8</div>`;
  },
};

(async () => {
  const b = await chromium.launch();
  const big = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const names = Object.keys(designs);
  for (const name of names) {
    seed = 7;
    const file = path.join(OUT, `${name}.html`);
    fs.writeFileSync(file, designs[name]() + "</body></html>");
    await big.goto("file://" + file);
    await big.evaluate(() => document.fonts.ready);
    await big.waitForTimeout(250);
    await big.screenshot({ path: path.join(OUT, `${name}.png`) });
  }
  // 1280x720 jpgs and the 160 px test, drawn from the 2x masters
  const s = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  for (const name of names) {
    await s.goto("file://" + path.join(OUT, `${name}.html`));
    await s.evaluate(() => document.fonts.ready);
    await s.waitForTimeout(250);
    await s.screenshot({ path: path.join(OUT, `${name}.jpg`), type: "jpeg", quality: 92 });
  }
  const imgs = names.map((n) => `<div><img src="${n}.png" style="width:160px;height:90px;display:block;border-radius:6px"><img src="${n}.png" style="width:320px;height:180px;display:block;border-radius:8px;margin-top:14px"></div>`).join("");
  fs.writeFileSync(path.join(OUT, "test.html"), `<!DOCTYPE html><body style="margin:0;background:#fff;padding:24px;display:flex;gap:40px;font:14px sans-serif">${imgs}</body>`);
  const t = await b.newPage({ viewport: { width: 1100, height: 300 }, deviceScaleFactor: 1 });
  await t.goto("file://" + path.join(OUT, "test.html"));
  await t.waitForTimeout(300);
  await t.screenshot({ path: path.join(OUT, "test-160.png") });
  await b.close();
  console.log("ok", names.join(" "));
})();
