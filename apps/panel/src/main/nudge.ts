/**
 * The failure nudge. When a command fails in a terminal with the wat hook, the hook tells the
 * app (POST /nudge on the 127.0.0.1 bridge: a history id and an exit code, nothing else). The
 * duck in the menu bar shows it noticed: a red-pen dot, and the command in its tooltip. Nothing
 * opens, focus stays in the terminal, nothing reaches a model. Opening the panel clears it.
 */
import fs from "node:fs";
import type http from "node:http";
import { nativeImage, type NativeImage, type Tray } from "electron";

type Reply = (code: number, body: unknown) => void;

let base: { tray: Tray; icon: NativeImage; tip: string } | null = null;
let marked: NativeImage | null = null;
let timer: NodeJS.Timeout | null = null;
/** How long the duck keeps looking up when nobody opens the panel. */
const FORGET_MS = 15 * 60 * 1000;

/** Remember the tray as it normally looks, so a notice can be undone exactly. */
export function watchTray(tray: Tray, icon: NativeImage, tip: string): void {
  base = { tray, icon, tip };
  marked = null;
}

/** A small filled dot in the top-left corner (the duck faces right, so that corner is empty), in every representation (BGRA bitmaps). */
export function withDot(icon: NativeImage, rgb: [number, number, number]): NativeImage {
  const out = nativeImage.createEmpty();
  for (const scaleFactor of icon.getScaleFactors?.() ?? [1]) {
    const bmp = Buffer.from(icon.toBitmap({ scaleFactor }));
    const { width: w0, height: h0 } = icon.getSize(scaleFactor);
    let w = Math.round(w0 * scaleFactor);
    let h = Math.round(h0 * scaleFactor);
    if (w * h * 4 !== bmp.length) {
      w = h = Math.round(Math.sqrt(bmp.length / 4)); // square icons: trust the pixel count
      if (w * h * 4 !== bmp.length) continue;
    }
    const r = w * 0.15;
    const cx = r + w * 0.04;
    const cy = r + h * 0.04;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const i = (y * w + x) * 4;
        if (d <= r) {
          const a = Math.round(255 * Math.min(1, r - d + 0.5));
          bmp[i] = rgb[2];
          bmp[i + 1] = rgb[1];
          bmp[i + 2] = rgb[0];
          bmp[i + 3] = Math.max(a, bmp[i + 3]! * (1 - a / 255));
        } else if (d <= r + w * 0.06) {
          bmp[i + 3] = 0; // a clear ring, so the dot reads at 16px even if it touches the duck
        }
      }
    }
    out.addRepresentation({ scaleFactor, width: w0, height: h0, buffer: nativeImage.createFromBitmap(bmp, { width: w, height: h, scaleFactor }).toPNG() });
  }
  if (icon.isTemplateImage?.()) out.setTemplateImage(true);
  return out.isEmpty() ? icon : out;
}

/** The command line for a history id, read back from history.jsonl (the hook sends only the id). */
export function commandFor(id: string, historyFile: string): string | null {
  try {
    const fd = fs.openSync(historyFile, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - 64 * 1024);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString("utf8").split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i]!.includes(`"${id}"`)) continue;
        const cmd = (JSON.parse(lines[i]!) as { id?: unknown; cmd?: unknown });
        return cmd.id === id && typeof cmd.cmd === "string" ? cmd.cmd : null;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* no history: the tooltip just says something failed */
  }
  return null;
}

const short = (s: string, max = 48): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Show that a command failed. */
export function notice(exit: number, cmd: string | null): void {
  if (!base) return;
  marked ??= withDot(base.icon, process.platform === "darwin" ? [0, 0, 0] : [0xd9, 0x41, 0x2c]);
  base.tray.setImage(marked);
  base.tray.setToolTip(`${cmd ? `${short(cmd)} failed` : "A command failed"} (exit ${exit}) · type wat\n${base.tip}`);
  if (timer) clearTimeout(timer);
  timer = setTimeout(clearNotice, FORGET_MS);
  shown({ exit, cmd });
}

/** The tray can't be inspected from outside, so the real-app e2e reads this instead. Nothing else does. */
const shown = (state: { exit: number; cmd: string | null } | null): void => {
  (globalThis as { __watTrayNotice?: unknown }).__watTrayNotice = state;
};

/** Back to the plain duck (the panel opened, or it has been a while). */
export function clearNotice(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!base || !marked) return;
  base.tray.setImage(base.icon);
  base.tray.setToolTip(base.tip);
  shown(null);
}

/** POST /nudge {id, exit}: validate, answer at once, then notice. `quiet` is true while the panel is open. */
export function nudgeRoute(req: http.IncomingMessage, reply: Reply, historyFile: string, quiet: () => boolean): void {
  let body = "";
  req.on("data", (c: Buffer) => {
    body += c;
    if (body.length > 2000) req.destroy();
  });
  req.on("end", () => {
    let n: { id?: unknown; exit?: unknown };
    try {
      n = JSON.parse(body) as typeof n;
    } catch {
      return reply(400, { ok: false });
    }
    const exit = typeof n.exit === "number" && Number.isInteger(n.exit) && n.exit > 0 && n.exit < 256 ? n.exit : null;
    if (exit === null) return reply(400, { ok: false });
    const id = typeof n.id === "string" && /^h_\d{1,16}_\d{1,10}$/.test(n.id) ? n.id : null;
    reply(200, { ok: true });
    if (!quiet()) notice(exit, id ? commandFor(id, historyFile) : null);
  });
}
