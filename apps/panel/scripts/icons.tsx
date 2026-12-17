/**
 * The app icon: the duck from the panel (packages/library/src/ink/art/duck.tsx), drawn with the same
 * rough.js strokes, on a square of graph paper. Writes build/icon.icns (macOS), build/icons/*.png
 * (Linux) and build/icon.png. Run from the repo root after changing the duck:
 *
 *   npx tsx apps/panel/scripts/icons.tsx            (then LOOK at build/icons/*.png)
 *
 * Small sizes are drawn, not shrunk: no grid or question mark, and thicker pens, so the duck still
 * reads at 16 px.
 *
 * It also writes the duck in the menu bar (assets/tray*.png): on Linux the duck in colour with no
 * tile; on macOS a template image (black and clear only, which macOS paints to suit a light or dark
 * menu bar): the duck's silhouette with the wing, the beak's line and the eye left clear.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Duck } from "../../../packages/library/src/ink/art";
import { draw, roundRect, Sketch } from "../../../packages/library/src/ink/ink";

// tsx compiles JSX here and in the library the classic way (React.createElement).
(globalThis as { React?: unknown }).React = React;

const here = __dirname;
const out = path.join(here, "../build");
const require = createRequire(path.join(here, "../../../evals/package.json"));
const { chromium } = require("playwright") as typeof import("playwright");

// The light notebook (styles.css :root).
const VARS = "--paper:#fbfaf6;--paper-line:#e9ebef;--ink:#262a33;--ink-soft:#717887;--hl:#ffcf33;--pen:#d9412c;--beak:#f08a24;--eraser:#f4a7b4;--biro:#3b5bdb";

type Look = { margin: number; detail: boolean; pen: number; border: boolean };

/** One icon in a 100-unit square. `margin` is the empty edge (macOS leaves ~10%). */
function svg({ margin, detail, pen, border }: Look): string {
  const m = margin;
  const w = 100 - 2 * m;
  const r = w * 0.225;
  const tile = roundRect(m, m, w, w, r);
  const grid: string[] = [];
  if (detail) {
    const step = w / 8;
    for (let i = 1; i < 8; i++) {
      const at = m + i * step;
      grid.push(`M${at} ${m}V${m + w}`, `M${m} ${at}H${m + w}`);
    }
  }
  // The duck is ~77.5 x 51.5 in its own units, centred on (5.75, -24); belly at y = 0.
  const s = (w / 80) * (border ? 0.8 : 0.97);
  const cx = 50 - 5.75 * s - (detail ? 3 : 0);
  const cy = 50 + 24 * s + (detail ? 6 : 1);
  // A red-pen question mark over the beak: wat?
  const k = w / 140;
  const qx = cx + 38 * s, qy = cy - 64 * s;
  const ink = renderToStaticMarkup(
    <svg>
      <defs>
        <clipPath id="tile">
          <path d={tile} />
        </clipPath>
      </defs>
      <path d={tile} fill="var(--paper)" />
      {detail && <path d={grid.join("")} clipPath="url(#tile)" stroke="var(--paper-line)" strokeWidth={0.45} fill="none" />}
      {border && <Sketch shapes={[draw.path(tile, { seed: 7, roughness: 0.45, bowing: 0.3, strokeWidth: 1.15 * pen, stroke: "var(--ink)" })]} />}
      <Duck x={cx} y={cy} scale={s} mood="wat" seed={3} />
      {detail && (
        <Sketch
          shapes={[
            draw.path(`M${qx} ${qy}q0 ${-9 * k} ${8 * k} ${-9 * k}q${8 * k} 0 ${8 * k} ${7 * k}q0 ${6 * k} ${-7 * k} ${8 * k}v${5 * k}`, { seed: 12, roughness: 0.4, stroke: "var(--pen)", strokeWidth: 2.2 }),
            draw.circle(qx + 9 * k, qy + 19.5 * k, 2.4, { seed: 13, stroke: "var(--pen)", fill: "var(--pen)", fillStyle: "solid", roughness: 0.2 }),
          ]}
        />
      )}
    </svg>,
  ).replace(/^<svg>|<\/svg>$/g, "");
  // Thicker pens for small sizes: the duck's strokes are in its own units, scaled with it.
  const thick = pen === 1 ? ink : ink.replace(/stroke-width:([\d.]+)/g, (_, n) => `stroke-width:${(Number(n) * pen).toFixed(2)}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" style="${VARS}">${thick}</svg>`;
}

const MAC: Look = { margin: 100 / 10.24, detail: true, pen: 1, border: true };
const LINUX: Look = { margin: 3, detail: true, pen: 1, border: true };
const small = (base: Look, px: number): Look =>
  px <= 24 ? { ...base, detail: false, border: false, pen: 1.9 } : px <= 48 ? { ...base, detail: false, pen: 1.6 } : px <= 64 ? { ...base, pen: 1.25 } : base;

/** The duck alone, filling the width of a 100-unit square (it is about 79 x 52), belly low. */
function trayDuck(pen: number): string {
  const s = 97 / 79;
  const ink = renderToStaticMarkup(
    <svg>
      <Duck x={50 - 5.75 * s} y={50 + 24.25 * s} scale={s} mood="plain" seed={3} />
    </svg>,
  ).replace(/^<svg>|<\/svg>$/g, "");
  return ink.replace(/stroke-width:([\d.]+)/g, (_, n) => `stroke-width:${(Number(n) * pen).toFixed(2)}`);
}
/**
 * Each part of the duck's drawing, in the order Duck draws them, restyled by `edit`. A new part in
 * Duck stops this until it is named here.
 */
const PARTS = ["body", "body line", "beak", "beak line", "mouth", "wing", "wing line", "wing crease", "eye", "eye line", "eye glint"] as const;
function eachPart(markup: string, edit: (part: (typeof PARTS)[number], style: string) => string): string {
  let i = 0;
  const out = markup.replace(/<path ([^>]*)style="([^"]*)"/g, (_, attrs: string, style: string) => `<path ${attrs}style="${edit(PARTS[i++]!, style)}"`);
  if (i !== PARTS.length) throw new Error(`the duck has ${i} parts, icons.tsx knows ${PARTS.length}: name the new ones in PARTS`);
  return out;
}
/** In colour. At 1x the mouth and the wing's crease are left out: a pixel-wide line there only muddies the beak and the wing. */
const trayColour = (pen: number, small: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" style="${VARS}">${eachPart(trayDuck(pen), (part, style) => (small && (part === "mouth" || part === "wing crease") ? style.replace(/stroke:[^;]+/, "stroke:none") : style))}</svg>`;
/** The template: every part of the duck in a mask, white (kept) or black (left clear). */
function trayTemplate(pen: number): string {
  const clear = new Set(["mouth", "wing line", "wing crease", "eye", "eye line"]);
  const masked = eachPart(trayDuck(pen), (part, style) => {
    const colour = clear.has(part) ? "#000" : "#fff";
    return style.replace(/stroke:(?!none)[^;]+/, `stroke:${colour}`).replace(/fill:(?!none)[^;]+/, `fill:${colour}`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><mask id="duck" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#000"/>${masked}</mask></defs><rect width="100" height="100" fill="#000" mask="url(#duck)"/></svg>`;
}

async function main() {
  fs.mkdirSync(path.join(out, "icons"), { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const render = async (markup: string, px: number): Promise<Buffer> => {
    await page.setViewportSize({ width: px, height: px });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${markup.replace("<svg ", `<svg width="${px}" height="${px}" `)}</body></html>`);
    // macOS draws its own shadow under a tile in the Dock; the PNG is the tile only.
    return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
  };
  const png = (look: Look, px: number) => render(svg(small(look, px)), px);
  for (const px of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) fs.writeFileSync(path.join(out, "icons", `${px}x${px}.png`), await png(LINUX, px));
  fs.copyFileSync(path.join(out, "icons", "512x512.png"), path.join(out, "icon.png"));

  // icns: a header and one PNG per slot. Modern macOS reads PNG data in every one of these.
  const slots: [string, number][] = [["icp4", 16], ["icp5", 32], ["ic11", 32], ["icp6", 64], ["ic12", 64], ["ic07", 128], ["ic08", 256], ["ic13", 256], ["ic09", 512], ["ic14", 512], ["ic10", 1024]];
  const parts: Buffer[] = [];
  for (const [type, px] of slots) {
    const data = await png(MAC, px);
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    parts.push(head, data);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(out, "icon.icns"), Buffer.concat([head, body]));

  // The menu bar: 16 pt (16 px, and 32 px for Retina) on macOS, 32 px (and 64) on Linux. Pens are
  // thicker at 1x, where a pixel is a large part of a line.
  const assets = path.join(here, "../assets");
  fs.writeFileSync(path.join(assets, "trayTemplate.png"), await render(trayTemplate(4.4), 16));
  fs.writeFileSync(path.join(assets, "trayTemplate@2x.png"), await render(trayTemplate(2.2), 32));
  fs.writeFileSync(path.join(assets, "tray.png"), await render(trayColour(2.8, true), 32));
  fs.writeFileSync(path.join(assets, "tray@2x.png"), await render(trayColour(1.8, false), 64));
  fs.copyFileSync(path.join(out, "icon.png"), path.join(assets, "icon.png"));
  await browser.close();
  console.log("icons written to", path.relative(process.cwd(), out), "and", path.relative(process.cwd(), assets));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
