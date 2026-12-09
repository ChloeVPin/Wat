import { useEffect, useId, useMemo, useRef } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { cn } from "cn";
import { bool, mutation, num, obj, str } from "../util";
import { draw, InkBox, Sketch, Tick, RED, SOFT } from "../ink/ink";
import { Slider as UiSlider } from "../ui/slider";
import { Lede, Page, RunButton, Skeleton, Title } from "./shared";

/** Rough GIF size: palette-quantised frames of screen content land around 0.11 bytes per pixel-frame. */
export function estimateGifBytes(w: number, h: number, fps: number, seconds: number): number {
  return Math.round(w * h * fps * Math.max(0, seconds) * 0.11);
}

const TRACK = [draw.line(2, 5, 198, 5, { seed: 11, roughness: 0.6, strokeWidth: 1.5 })];

/** Radix does the dragging and the arrow keys; the track is an ink line and the thumb a highlighter dot. */
function Slider(p: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_4rem] items-center gap-3 text-[15px]">
      <span id={id} className="font-semibold">{p.label}</span>
      <span className="relative flex h-6 items-center">
        <svg viewBox="0 0 200 10" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-1/2 h-2.5 w-full -translate-y-1/2 overflow-visible" aria-hidden="true">
          <Sketch shapes={TRACK} />
        </svg>
        <UiSlider
          aria-labelledby={id}
          min={p.min}
          max={p.max}
          step={p.step}
          value={[p.value]}
          onValueChange={([v]) => p.onChange(v)}
          className="h-6 [&_[data-slot=slider-range]]:bg-transparent! [&_[data-slot=slider-thumb]]:size-[18px]! [&_[data-slot=slider-thumb]]:rounded-[52%_48%_46%_54%/48%_54%_46%_52%]! [&_[data-slot=slider-thumb]]:border-[1.6px]! [&_[data-slot=slider-thumb]]:border-ink! [&_[data-slot=slider-thumb]]:bg-hl! [&_[data-slot=slider-thumb]]:shadow-none! [&_[data-slot=slider-thumb]]:ring-0! [&_[data-slot=slider-track]]:bg-transparent!"
        />
      </span>
      <output className="text-right text-muted-foreground tabular-nums">
        {p.value}
        {p.unit}
      </output>
    </div>
  );
}

const FILM_W = 400;
const FILM_H = 112;

/** One frame of film, drawn around the number that matters. */
function FilmFrame({ children }: { children: React.ReactNode }) {
  const shapes = useMemo(() => {
    const out = [
      draw.rect(2, 2, FILM_W - 4, FILM_H - 4, { seed: 21, roughness: 0.9, fill: "var(--paper)", fillStyle: "solid" }),
      draw.line(2, 20, FILM_W - 2, 20, { seed: 22, roughness: 0.7, strokeWidth: 1.1 }),
      draw.line(2, FILM_H - 20, FILM_W - 2, FILM_H - 20, { seed: 23, roughness: 0.7, strokeWidth: 1.1 }),
    ];
    for (let x = 14; x < FILM_W - 16; x += 24) {
      out.push(draw.rect(x, 7, 11, 8, { seed: 30 + x, roughness: 0.6, strokeWidth: 1, stroke: SOFT }));
      out.push(draw.rect(x, FILM_H - 15, 11, 8, { seed: 60 + x, roughness: 0.6, strokeWidth: 1, stroke: SOFT }));
    }
    return out;
  }, []);
  return (
    <div className="relative w-full" style={{ aspectRatio: `${FILM_W} / ${FILM_H}` }}>
      <svg viewBox={`0 0 ${FILM_W} ${FILM_H}`} className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <Sketch shapes={shapes} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export const MediaPanel = defineComponent({
  name: "MediaPanel",
  description:
    "The screen for converting a clip (e.g. to a GIF under a size budget): sliders for width, fps and trim with a live size estimate, already set to fit the budget. Bind width, fps, start, end to $variables used as the media_convert arguments.",
  props: z.object({
    probe: z.any().optional().describe('Query("media_probe", {path}, {exists: false})'),
    width: reactive(z.number().optional().describe("$variable, declare as 0 to let the screen pick")),
    fps: reactive(z.number().optional().describe("$variable, declare as 0 to let the screen pick")),
    start: reactive(z.number().optional().describe("$variable seconds, declare as 0")),
    end: reactive(z.number().optional().describe("$variable seconds, declare as 0 for full length")),
    action: action().optional().describe("@Run(convertMutation)"),
    result: z.any().optional().describe("the media_convert Mutation reference"),
    budgetBytes: z.number().optional().describe("size limit the user asked for, in bytes (10mb = 10000000)"),
    format: z.enum(["gif", "mp4", "webm"]).optional(),
  }),
  component: ({ props }) => {
    const streaming = useIsStreaming();
    const probe = obj(props.probe);
    const exists = bool(probe.exists);
    const srcW = num(probe.width), srcH = num(probe.height), dur = num(probe.durationSec);
    const width = useStateField("width", props.width);
    const fps = useStateField("fps", props.fps);
    const start = useStateField("start", props.start);
    const end = useStateField("end", props.end);
    const result = mutation(props.result);
    const budget = num(props.budgetBytes);
    const format = str(props.format, "gif");

    const w = num(width.value), f = num(fps.value), s = num(start.value), e = num(end.value) || dur;
    const h = srcW ? Math.round((w / srcW) * srcH) : 0;
    const estimate = estimateGifBytes(w, h, f, e - s);

    // "Already set": pick the largest width/fps that fits the budget.
    const seeded = useRef(false);
    useEffect(() => {
      if (seeded.current || streaming || !exists || !srcW) return;
      seeded.current = true;
      if (!num(end.value)) end.setValue(Math.round(dur * 10) / 10);
      if (num(width.value) && num(fps.value)) return;
      let pick = { w: Math.min(srcW, 960), f: 15 };
      if (budget) {
        outer: for (const ff of [15, 12, 10, 8]) {
          for (const ww of [960, 800, 720, 640, 560, 480, 400, 320]) {
            if (ww > srcW) continue;
            if (estimateGifBytes(ww, Math.round((ww / srcW) * srcH), ff, dur) <= budget * 0.95) {
              pick = { w: ww, f: ff };
              break outer;
            }
          }
          pick = { w: 320, f: 8 };
        }
      }
      if (!num(width.value)) width.setValue(pick.w);
      if (!num(fps.value)) fps.setValue(pick.f);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [exists, srcW, streaming]);

    const path = str(probe.path);
    const name = path.split("/").pop() ?? "";

    if (!exists) {
      const waiting = streaming || !("exists" in probe) || (probe.exists === false && !path);
      return (
        <Page aria-busy={waiting}>
          <header className="flex flex-col gap-1.5">
            {waiting ? (
              <>
                <Skeleton w="60%" h={22} />
                <Skeleton w="80%" />
              </>
            ) : (
              <Title>Can't find that file</Title>
            )}
            {!waiting && path && <Lede className="font-mono text-xs break-all">{tildify(path)}</Lede>}
          </header>
        </Page>
      );
    }

    const over = budget > 0 && estimate > budget;
    const out = str(result.data.output);
    const [sizeNum, sizeUnit] = formatBytes(estimate).split(" ");
    const pct = budget > 0 ? Math.min(100, (estimate / budget) * 100) : 0;
    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title className="wrap-anywhere">
            {name} <span className="font-normal text-muted-foreground">to {format === "gif" ? "GIF" : format}</span>
          </Title>
        </header>
        <div className="flex flex-col gap-3" aria-live="polite">
          <FilmFrame>
            <p className="flex items-baseline gap-2">
              <span className={cn("text-5xl leading-none font-extrabold tracking-tight tabular-nums", over && "text-pen")}>{sizeNum}</span>
              <span className="text-xl font-bold">{sizeUnit}</span>
              <span className="sr-only">estimated</span>
            </p>
          </FilmFrame>
          {budget > 0 && (
            <div className="flex items-center gap-3">
              <InkBox radius={7} weight={1.4} stroke={over ? RED : undefined} className="h-4 flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={over ? "Over the size limit" : "Within the size limit"}>
                <span className="absolute inset-y-[3px] left-[3px] -z-20 rounded-[5px]" style={{ width: `calc(${pct}% - 6px)`, background: over ? "color-mix(in srgb, var(--pen) 55%, transparent)" : "var(--hl)" }} />
              </InkBox>
              <span className={cn("shrink-0 text-[15px] tabular-nums", over ? "font-semibold text-pen" : "text-muted-foreground")}>{over ? "too big for" : "of"} {formatBytes(budget, 0)}</span>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <Slider label="Width" value={w} min={160} max={Math.max(160, srcW)} step={16} unit="px" onChange={width.setValue} />
          <Slider label="Speed" value={f} min={4} max={30} step={1} unit=" fps" onChange={fps.setValue} />
          <Slider label="From" value={s} min={0} max={Math.max(0, e - 0.5)} step={0.1} unit="s" onChange={start.setValue} />
          <Slider label="To" value={e} min={Math.min(dur, s + 0.5)} max={dur} step={0.1} unit="s" onChange={end.setValue} />
        </div>
        <div className="flex flex-col gap-3">
          <RunButton
            label={`Make ${format === "gif" ? "GIF" : format}`}
            command={`ffmpeg -ss ${s} -to ${e} -i ${name} -vf "fps=${f},scale=${w}:-1" ${name.replace(/\.[^.]+$/, "")}-wat.${format}`}
            action={props.action}
            kind="primary"
            primaryKey
            result={result}
            doneLabel="Saved"
          />
          {result.status === "loading" && (
            <InkBox radius={7} weight={1.4} dashed className="h-4" role="progressbar" aria-label="Converting">
              <span className="absolute inset-[3px] -z-20 animate-pulse rounded-[5px] bg-hl" />
            </InkBox>
          )}
          {result.status === "success" && num(result.data.bytes) > 0 && (
            <p role="status" className="flex items-center gap-2 px-1 text-[15px]">
              <Tick />
              <span className="min-w-0 truncate font-semibold">{out.split("/").pop()}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(num(result.data.bytes))}</span>
            </p>
          )}
        </div>
      </Page>
    );
  },
});
