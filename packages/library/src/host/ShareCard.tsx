// Share cards: a 1200×630 picture of a fix, drawn by hand like the rest of wat. What it says is
// decided by @wat/tools/sharecard (secrets out, home as ~, cut to fit) before a stroke is drawn;
// this file draws those strings on a canvas with rough.js and shows the picture before it is
// saved. Saving and the clipboard are the host's (Electron: the main process, which takes a PNG of
// exactly this size and nothing else).
import { useCallback, useState } from "react";
import rough from "roughjs";
import { buildShareCard, CARD_HEIGHT, CARD_WIDTH, cardText, type ShareCard, type ShareInput } from "@wat/tools/sharecard";
import { InkBox, ReturnKey, Tick } from "../ink/ink";
import { DUCK_BEAK, DUCK_BODY, DUCK_MOUTH, WINGS } from "../ink/art";
import { Lede, Page, Title, type ShareAsk } from "../components/shared";

export type ShareSaved = { ok: boolean; path?: string; copied?: boolean; reason?: string };
export type ShareBridge = {
  /** save this PNG (to Downloads, or where the person says) and put it on the clipboard */
  save(png: Uint8Array): Promise<ShareSaved>;
  /** where a card will be saved, in words: "~/Downloads", or "asks where" */
  where?(): Promise<string>;
};
export type ShareState = { card: ShareCard; url: string | null; png: Uint8Array | null; saved: ShareSaved | null; saving: boolean; where: string };

// Paper by day, whatever the panel's theme: a card is read somewhere else.
const C = { paper: "#fbfaf6", line: "#eef0f3", ink: "#262a33", soft: "#717887", hl: "#ffcf33", wash: "#fff1b8", pen: "#cf3b27", ok: "#1f7a4b", beak: "#f08a24", wing: "#f5b62a", eye: "#22262e" };
const HAND = '"Shantell Sans Variable", "Comic Neue", ui-rounded, system-ui, sans-serif';
const MONO = '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace';

/** The largest size from `from` down to `min` at which `text` fits `width`. */
function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, family: string, from: number, min: number, width: number): number {
  let size = from;
  for (; size > min; size -= 2) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= width) break;
  }
  ctx.font = `${weight} ${size}px ${family}`;
  return size;
}
/** Break `text` into at most two lines that fit `width` at the current font. */
function twoLines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  if (ctx.measureText(text).width <= width) return [text];
  const words = text.split(" ");
  let first = "";
  let i = 0;
  for (; i < words.length; i++) {
    const next = first ? `${first} ${words[i]}` : words[i]!;
    if (ctx.measureText(next).width > width && first) break;
    first = next;
  }
  let rest = words.slice(i).join(" ");
  while (rest && ctx.measureText(rest).width > width) rest = `${rest.slice(0, -2).trimEnd()}…`;
  return rest ? [first, rest] : [first];
}

/** Draw `card` on a 1200×630 canvas. Draws only the card's own strings. */
export function drawShareCard(canvas: HTMLCanvasElement, card: ShareCard) {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const rc = rough.canvas(canvas);
  const typed = card.kind === "typed";
  // the page: paper with a faint grid, and a frame inked by hand
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let x = 30; x < CARD_WIDTH; x += 30) (ctx.moveTo(x, 0), ctx.lineTo(x, CARD_HEIGHT));
  for (let y = 30; y < CARD_HEIGHT; y += 30) (ctx.moveTo(0, y), ctx.lineTo(CARD_WIDTH, y));
  ctx.stroke();
  rc.rectangle(26, 26, CARD_WIDTH - 52, CARD_HEIGHT - 52, { seed: 11, roughness: 1.1, bowing: 0.5, stroke: C.ink, strokeWidth: 3.2 });

  const LEFT = 76;
  const WIDTH = 760;
  ctx.textBaseline = "alphabetic";
  // the small line above
  ctx.fillStyle = C.soft;
  ctx.font = `500 23px ${MONO}`;
  ctx.fillText(card.label, LEFT, 104);

  // what was wrong, struck through in red pen
  ctx.fillStyle = C.ink;
  const size = fit(ctx, card.problem, 700, HAND, 60, 44, WIDTH);
  const title = twoLines(ctx, card.problem, WIDTH);
  let y = 104 + 28 + size;
  for (const [i, line] of title.entries()) {
    ctx.fillStyle = C.ink;
    ctx.fillText(line, LEFT, y);
    const w = ctx.measureText(line).width;
    rc.line(LEFT - 8, y - size * 0.3, LEFT + w + 10, y - size * 0.36, { seed: 21 + i, roughness: 1.6, bowing: 1.2, stroke: C.pen, strokeWidth: 4 });
    y += Math.round(size * 1.16);
  }
  y -= Math.round(size * 1.16);
  // the line of output that said so
  ctx.font = `400 21px ${MONO}`;
  ctx.fillStyle = C.soft;
  y += 46;
  for (const line of card.error) {
    ctx.fillText(line, LEFT, y);
    y += 31;
  }
  if (card.error.length) y -= 31;

  // what is true now, with a green tick
  y = Math.max(y + 84, 372);
  rc.linearPath([[LEFT, y - 20], [LEFT + 17, y - 2], [LEFT + 48, y - 46]], { seed: 31, roughness: 0.9, stroke: C.ok, strokeWidth: 6.5 });
  ctx.fillStyle = C.ink;
  fit(ctx, card.fixed, 700, HAND, 44, 28, WIDTH - 70);
  ctx.fillText(card.fixed, LEFT + 68, y);

  // the command that did it, in a dashed box
  if (card.command) {
    y += 34;
    const text = `$ ${card.command}`;
    const cs = fit(ctx, text, 500, MONO, 25, 17, WIDTH - 44);
    const w = Math.min(WIDTH, ctx.measureText(text).width + 44);
    rc.rectangle(LEFT, y, w, 58, { seed: 41, roughness: 0.9, bowing: 0.4, stroke: C.ink, strokeWidth: 1.8, strokeLineDash: [9, 8], fill: C.wash, fillStyle: "solid" });
    ctx.fillStyle = C.soft;
    ctx.fillText("$", LEFT + 22, y + 29 + cs * 0.34);
    ctx.fillStyle = C.ink;
    ctx.fillText(card.command, LEFT + 22 + ctx.measureText("$ ").width, y + 29 + cs * 0.34);
  }

  // the duck, bottom right, on a scribble of highlighter
  rc.ellipse(985, 520, 300, 34, { seed: 51, roughness: 1.4, stroke: "transparent", fill: C.hl, fillStyle: "zigzag", hachureGap: 7, fillWeight: 3 });
  ctx.save();
  ctx.translate(960, 516);
  ctx.scale(4.3, 4.3);
  rc.path(DUCK_BODY, { seed: 3, roughness: 0.3, bowing: 0.4, preserveVertices: true, stroke: C.ink, strokeWidth: 1.15, fill: C.hl, fillStyle: "solid" });
  rc.path(DUCK_BEAK, { seed: 4, roughness: 0.25, preserveVertices: true, stroke: C.ink, strokeWidth: 1, fill: C.beak, fillStyle: "solid" });
  rc.path(DUCK_MOUTH, { seed: 5, roughness: 0.2, stroke: C.ink, strokeWidth: 0.8, disableMultiStroke: true });
  rc.path(WINGS[typed ? "pencil" : "stand"], { seed: 6, roughness: 0.3, preserveVertices: true, stroke: C.ink, strokeWidth: 1, fill: C.wing, fillStyle: "solid" });
  ctx.fillStyle = C.eye;
  ctx.beginPath();
  ctx.arc(22, -39, 3.2, 0, Math.PI * 2);
  ctx.fill();
  // a happy cheek
  rc.path("M14 -31Q18 -28.5 22 -31", { seed: 7, roughness: 0.2, stroke: C.ink, strokeWidth: 0.8, disableMultiStroke: true });
  ctx.restore();

  // typed by hand: the stamp
  if (card.stamp) {
    ctx.save();
    ctx.translate(985, 190);
    ctx.rotate(-0.16);
    ctx.font = `700 24px ${MONO}`;
    const w = ctx.measureText(card.stamp).width + 56;
    rc.rectangle(-w / 2, -34, w, 68, { seed: 61, roughness: 1.3, stroke: C.pen, strokeWidth: 3.4 });
    rc.rectangle(-w / 2 + 7, -27, w - 14, 54, { seed: 62, roughness: 1.1, stroke: C.pen, strokeWidth: 1.4 });
    ctx.fillStyle = C.pen;
    ctx.textAlign = "center";
    ctx.fillText(card.stamp, 0, 9);
    ctx.restore();
    ctx.textAlign = "left";
  }

  // the wordmark
  ctx.fillStyle = C.ink;
  ctx.font = `800 46px ${HAND}`;
  ctx.fillText("wat", LEFT, 566);
  const ww = ctx.measureText("wat").width;
  rc.line(LEFT - 2, 577, LEFT + ww + 4, 575, { seed: 71, roughness: 1.2, stroke: C.hl, strokeWidth: 6 });
}

/** The card as PNG bytes, once the hand and mono faces are loaded (a card drawn in a fallback face is not the card). */
export async function renderShareCard(card: ShareCard): Promise<Uint8Array> {
  await Promise.all([document.fonts.load(`700 60px ${HAND}`), document.fonts.load(`800 46px ${HAND}`), document.fonts.load(`500 24px ${MONO}`), document.fonts.load(`700 24px ${MONO}`)]).catch(() => {});
  const canvas = document.createElement("canvas");
  drawShareCard(canvas, card);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("the card could not be drawn");
  return new Uint8Array(await blob.arrayBuffer());
}

/** PNG bytes as a data: address. */
export function dataUrl(png: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

/** The card on show (if one is): built from what the fix's screen says, drawn, and waiting to be saved. */
export function useShare(bridge: ShareBridge | undefined, home: string) {
  const [state, setState] = useState<ShareState | null>(null);
  const open = useCallback(
    (ask: ShareAsk) => {
      if (!bridge) return;
      const input: ShareInput = { ...ask, home, at: new Date().toISOString() };
      const card = buildShareCard(input);
      setState({ card, url: null, png: null, saved: null, saving: false, where: "" });
      void bridge.where?.().then((where) => setState((s) => (s && s.card === card ? { ...s, where } : s)), () => {});
      void renderShareCard(card).then(
        // (a data: address, which the panel's page may show; it may not show a blob:)
        (png) => setState((s) => (s && s.card === card ? { ...s, png, url: dataUrl(png) } : s)),
        () => setState((s) => (s && s.card === card ? { ...s, saved: { ok: false, reason: "wat couldn't draw the card." } } : s)),
      );
    },
    [bridge, home],
  );
  const save = async () => {
    if (!bridge || !state?.png || state.saving) return;
    const png = state.png;
    setState((s) => (s ? { ...s, saving: true } : s));
    const saved = await bridge.save(png).catch((): ShareSaved => ({ ok: false, reason: "wat couldn't save the card." }));
    setState((s) => (s && s.png === png ? { ...s, saving: false, saved } : s));
  };
  const close = () => setState(null);
  return { state, open, save, close };
}

export function ShareCardScreen({ state, onSave, onDone }: { state: ShareState; onSave: () => void; onDone: () => void }) {
  const { card, url, saved, saving } = state;
  const done = !!saved?.ok;
  return (
    <Page className="pt-4" aria-labelledby="wat-share-title" data-wat-share={done ? "saved" : saved ? "failed" : url ? "ready" : "drawing"} data-wat-share-card={JSON.stringify(card)}>
      <header className="flex flex-col gap-1.5">
        <Title id="wat-share-title">{done ? "Saved, and on your clipboard" : "A card for this fix"}</Title>
        <Lede>
          {done ? (
            <>
              <span className="font-mono text-[13px] [overflow-wrap:anywhere]" data-wat-share-path="">{saved.path}</span>
              {saved.copied ? ". Paste it anywhere." : ". The clipboard wouldn't take it; the file is there."}
            </>
          ) : (
            "This is the picture, 1200 × 630. Secrets are taken out and your home folder is written as ~ before it is drawn."
          )}
        </Lede>
      </header>
      <InkBox radius={10} weight={1.4} className="overflow-hidden p-1.5">
        {url ? (
          <img src={url} width={CARD_WIDTH} height={CARD_HEIGHT} alt={`Share card. ${cardText(card).replace(/\n+/g, ". ")}`} className="block h-auto w-full rounded-[6px]" data-wat-share-preview="" />
        ) : (
          <div className="aspect-[1200/630] w-full animate-pulse rounded-[6px] bg-[color-mix(in_srgb,var(--ink-soft)_12%,transparent)]" aria-hidden="true" />
        )}
      </InkBox>
      {saved && !saved.ok && (
        <p className="text-[14px] leading-snug text-pen" role="alert" data-wat-share-error="">
          {saved.reason || "wat couldn't save the card."}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <InkBox
          as="button"
          type="button"
          fill="hatch"
          weight={2}
          radius={12}
          disabled={!done && (!url || saving)}
          className="flex min-h-12 w-full flex-col justify-center gap-1 px-4 py-2.5 text-left transition-transform duration-100 active:translate-y-px disabled:opacity-60"
          onClick={done ? onDone : onSave}
          data-wat-primary=""
          data-wat-act=""
          data-wat-share-save={done ? undefined : ""}
          data-wat-share-done={done ? "" : undefined}
        >
          <span className="flex items-baseline justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2 text-[17px] font-semibold text-balance">
              {done && <Tick size={16} />}
              {done ? "Back to the screen" : saving ? "Saving…" : "Save the PNG and copy it"}
            </span>
            <span className="shrink-0 text-sm font-normal whitespace-nowrap opacity-60" aria-hidden="true">
              <ReturnKey />
            </span>
          </span>
        </InkBox>
        {!done && (
          <p className="px-1 text-[13.5px] leading-snug text-muted-foreground text-pretty" data-wat-share-where="">
            {state.where ? `${state.where}. ` : ""}Nothing is uploaded: the file and the clipboard are both on this machine, and where it goes from there is yours to decide.
          </p>
        )}
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {done ? `Saved to ${saved.path}.` : ""}
      </span>
    </Page>
  );
}
