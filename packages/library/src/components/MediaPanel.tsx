import { useEffect, useId, useMemo, useRef, useState } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { Slider as S } from "radix-ui";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { cn } from "../cn";
import { bool, mutation, num, obj, str } from "../util";
import { draw, InkBox, InkPlaceholder, roundRect, Sketch, RED, SOFT, PEN, FINE, STEADY, LOOSE } from "../ink/ink";
import { Lede, Page, ReadFailed, RunButton, Skeleton, Title, useReadFailure } from "./shared";

/** Rough GIF size: palette-quantised frames of screen content land around 0.11 bytes per pixel-frame. */
export function estimateGifBytes(w: number, h: number, fps: number, seconds: number): number {
  return Math.round(w * h * fps * Math.max(0, seconds) * 0.11);
}

const TRACK = [draw.line(2, 5, 198, 5, { seed: 11, roughness: STEADY, strokeWidth: PEN })];
const secs = (v: number) => String(Math.round(v * 10) / 10);

/**
 * Radix does the dragging and the arrow keys. The track is an ink line, the part that counts is
 * a highlighter swipe under it, and each thumb is a highlighter dot. Two values make a range.
 */
function InkSlider(p: { label: string; values: number[]; names?: string[]; min: number; max: number; step: number; shown: string; disabled?: boolean; onChange: (v: number[]) => void }) {
  const id = useId();
  const single = p.values.length === 1;
  return (
    <>
      <span id={id} className="font-semibold">{p.label}</span>
      <S.Root
        aria-labelledby={id}
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.values}
        onValueChange={p.onChange}
        disabled={p.disabled}
        minStepsBetweenThumbs={single ? 0 : 5}
        className="relative flex h-7 touch-none items-center select-none data-[disabled]:opacity-55"
      >
        <S.Track className="relative mx-[9px] h-2.5 grow">
          <S.Range className="absolute inset-y-0 rounded-[3px] bg-hl opacity-60 dark:opacity-40" />
          <svg viewBox="0 0 200 10" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
            <Sketch shapes={TRACK} />
          </svg>
        </S.Track>
        {p.values.map((_, i) => (
          <S.Thumb
            key={i}
            aria-labelledby={single ? id : undefined}
            aria-label={single ? undefined : p.names?.[i]}
            className="block size-[18px] rounded-[52%_48%_46%_54%/48%_54%_46%_52%] border-[1.6px] border-ink bg-hl transition-transform duration-100 outline-none hover:scale-110 active:scale-110 data-[disabled]:hover:scale-100"
          />
        ))}
      </S.Root>
      <output className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{p.shown}</output>
    </>
  );
}

const FILM_W = 400;
const FILM_H = 112;
const HOLE_PITCH = 24;

/** One frame of film, drawn around the number that matters. While a clip is being made, the film runs. */
function FilmFrame({ running, children }: { running: boolean; children: React.ReactNode }) {
  const clip = useId();
  const frame = useMemo(
    () => [
      draw.rect(2, 2, FILM_W - 4, FILM_H - 4, { seed: 21, roughness: LOOSE, fill: "var(--paper)", fillStyle: "solid" }),
      draw.line(2, 20, FILM_W - 2, 20, { seed: 22, roughness: LOOSE, strokeWidth: FINE }),
      draw.line(2, FILM_H - 20, FILM_W - 2, FILM_H - 20, { seed: 23, roughness: LOOSE, strokeWidth: FINE }),
    ],
    [],
  );
  // One pitch more than fits, so the strip can move a whole pitch and loop without a gap.
  const holes = useMemo(() => {
    const out = [];
    for (let x = 14; x < FILM_W + HOLE_PITCH; x += HOLE_PITCH) {
      out.push(draw.path(roundRect(x, 7, 11, 8, 2.2), { seed: 30 + x, roughness: STEADY, bowing: 0.5, strokeWidth: FINE, stroke: SOFT, disableMultiStroke: true }));
      out.push(draw.path(roundRect(x, FILM_H - 15, 11, 8, 2.2), { seed: 60 + x, roughness: STEADY, bowing: 0.5, strokeWidth: FINE, stroke: SOFT, disableMultiStroke: true }));
    }
    return out;
  }, []);
  return (
    <div className="relative w-full" style={{ aspectRatio: `${FILM_W} / ${FILM_H}` }}>
      <svg viewBox={`0 0 ${FILM_W} ${FILM_H}`} className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <rect x={4} y={3} width={FILM_W - 8} height={FILM_H - 6} />
          </clipPath>
        </defs>
        <Sketch shapes={frame} />
        <g clipPath={`url(#${clip})`}>
          <g className={running ? "wat-film-run" : undefined}>
            <Sketch shapes={holes} />
          </g>
        </g>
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

    // What the last Make was given. Change a setting after it and the button is ready to make
    // another (a fresh button, so "Saved" never sits under settings that weren't used).
    const settings = `${w}|${f}|${s}|${e}`;
    const [ranWith, setRanWith] = useState<string | null>(null);
    const [round, setRound] = useState(0);
    useEffect(() => {
      if (ranWith === null || ranWith === settings || result.status === "loading") return;
      setRanWith(null);
      setRound((r) => r + 1);
    }, [settings, ranWith, result.status]);

    const failure = useReadFailure();
    if (!exists) {
      if (failure && !streaming) return <ReadFailed title="Couldn't read that clip" failure={failure} />;
      // A real answer names the file; the Query's default ({exists: false}) doesn't, and isn't one.
      const waiting = streaming || !("exists" in probe) || (probe.exists === false && !path);
      if (waiting) {
        // The screen it will be, in pencil: nothing moves when the clip's details arrive.
        return (
          <Page aria-busy="true">
            <header className="flex flex-col">
              <Skeleton w="58%" h={30} />
            </header>
            <div className="flex flex-col gap-3">
              <InkPlaceholder className="aspect-[400/112] w-full" />
              <Skeleton w="100%" h={16} />
            </div>
            <div className="flex flex-col gap-3.5 py-0.5">
              <Skeleton w="92%" h={24} />
              <Skeleton w="88%" h={24} />
              <Skeleton w="94%" h={24} />
            </div>
            <InkPlaceholder className="h-12 w-full" />
          </Page>
        );
      }
      return (
        <Page>
          <header className="flex flex-col gap-1.5">
            <Title>Can't find that file</Title>
            {path && <Lede className="font-mono text-note break-all">{tildify(path)}</Lede>}
          </header>
        </Page>
      );
    }

    const running = result.status === "loading";
    // Once made (and nothing has been moved since), the frame shows the real file, not the guess.
    const made = result.status === "success" && ranWith === settings && num(result.data.bytes) > 0;
    const bytes = made ? num(result.data.bytes) : estimate;
    const over = budget > 0 && bytes > budget;
    const out = str(result.data.output);
    const [sizeNum, sizeUnit] = formatBytes(bytes).split(" ");
    const pct = budget > 0 ? Math.min(100, (bytes / budget) * 100) : 0;
    const label = format === "gif" ? "GIF" : format;
    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title className="wrap-anywhere">
            {name} <span className="font-normal text-muted-foreground">to {label}</span>
          </Title>
        </header>
        <div className="flex flex-col gap-3" aria-live="polite">
          <FilmFrame running={running}>
            <p key={made ? "made" : "guess"} className={cn("flex items-baseline gap-2", made && "wat-settle")}>
              {!made && <span className="text-title leading-none font-semibold text-muted-foreground" aria-hidden="true">≈</span>}
              <span className={cn("text-6xl leading-none font-bold tracking-tight tabular-nums", over && "text-pen")}>{sizeNum}</span>
              <span className="text-section font-bold">{sizeUnit}</span>
              <span className="sr-only">{made ? "saved" : "estimated"}</span>
            </p>
          </FilmFrame>
          {budget > 0 && (
            <div className="flex items-center gap-3">
              <InkBox radius={7} weight={PEN} stroke={over ? RED : undefined} className="h-4 flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={over ? "Over the size limit" : "Within the size limit"}>
                <span className="absolute inset-y-[3px] left-[3px] -z-20 rounded-[5px] transition-[width] duration-200 ease-out" style={{ width: `calc(${pct}% - 6px)`, background: over ? "color-mix(in srgb, var(--pen) 55%, transparent)" : "var(--hl)" }} />
              </InkBox>
              <span className={cn("shrink-0 text-body tabular-nums", over ? "font-semibold text-pen" : "text-muted-foreground")}>{over ? "too big for" : "of"} {formatBytes(budget, 0)}</span>
            </div>
          )}
        </div>
        {/* One grid for every slider, so the tracks start and end together. Held still while a clip is being made. */}
        <div className="grid grid-cols-[3.75rem_minmax(0,1fr)_5.25rem] items-center gap-x-3 gap-y-2 text-body">
          <InkSlider label="Width" values={[w]} min={160} max={Math.max(160, srcW)} step={16} shown={`${w}px`} disabled={running} onChange={([v]) => width.setValue(v)} />
          <InkSlider label="Frames" values={[f]} min={4} max={30} step={1} shown={`${f} fps`} disabled={running} onChange={([v]) => fps.setValue(v)} />
          <InkSlider
            label="Trim"
            values={[s, e]}
            names={["Trim start", "Trim end"]}
            min={0}
            max={dur}
            step={0.1}
            shown={`${secs(s)}–${secs(e)}s`}
            disabled={running}
            onChange={([a, b]) => {
              if (a !== s) start.setValue(a);
              if (b !== e) end.setValue(b);
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <RunButton
            key={round}
            label={`Make ${label}`}
            command={`ffmpeg -ss ${s} -to ${e} -i ${name} -vf "fps=${f},scale=${w}:-1" ${name.replace(/\.[^.]+$/, "")}-wat.${format}`}
            action={props.action}
            kind="primary"
            primaryKey
            result={result}
            doneLabel="Saved"
            before={() => setRanWith(settings)}
          />
          {made && out && (
            <p role="status" className="wat-settle min-w-0 truncate px-1 font-mono text-note text-muted-foreground" title={out}>
              {tildify(out)}
            </p>
          )}
        </div>
      </Page>
    );
  },
});
