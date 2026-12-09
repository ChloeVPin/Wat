import { useEffect, useId, useRef } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { CircleCheckIcon } from "lucide-react";
import { cn } from "cn";
import { bool, mutation, num, obj, str } from "../util";
import { Alert, AlertDescription } from "../ui/alert";
import { Progress } from "../ui/progress";
import { Slider as UiSlider } from "../ui/slider";
import { Lede, Page, RunButton, Skeleton, Title } from "./shared";

/** Rough GIF size: palette-quantised frames of screen content land around 0.11 bytes per pixel-frame. */
export function estimateGifBytes(w: number, h: number, fps: number, seconds: number): number {
  return Math.round(w * h * fps * Math.max(0, seconds) * 0.11);
}

function Slider(p: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
      <span id={id}>{p.label}</span>
      <UiSlider aria-labelledby={id} min={p.min} max={p.max} step={p.step} value={[p.value]} onValueChange={([v]) => p.onChange(v)} />
      <output className="text-right font-mono text-xs text-muted-foreground tabular-nums">
        {p.value}
        {p.unit}
      </output>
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
            {!waiting && (
              <Lede>
                <span className="font-mono text-xs break-all text-foreground">{tildify(path)}</span> doesn't exist. Run wat from the folder that has the clip, or give the full path.
              </Lede>
            )}
          </header>
        </Page>
      );
    }

    const over = budget > 0 && estimate > budget;
    const out = str(result.data.output);
    return (
      <Page>
        <header className="flex flex-col gap-1.5">
          <Title className="wrap-anywhere">
            {name} <span className="font-normal text-muted-foreground">to {format.toUpperCase()}</span>
          </Title>
          <Lede>
            {srcW}×{srcH}, {dur.toFixed(1)}s, {formatBytes(num(probe.bytes))}. A new file is written next to it; the original is never touched.
          </Lede>
        </header>
        <div className="flex flex-col gap-2" aria-live="polite">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-4xl leading-none font-semibold tracking-tighter tabular-nums">≈ {formatBytes(estimate)}</span>
            {budget > 0 && <span className="text-sm text-muted-foreground">of {formatBytes(budget, 0)} allowed</span>}
          </p>
          {budget > 0 && (
            <>
              <Progress
                value={Math.min(100, (estimate / budget) * 100)}
                className={cn("h-1.5", over && "bg-warn/20 *:data-[slot=progress-indicator]:bg-warn")}
                aria-label={over ? "Over the size limit" : "Within the size limit"}
              />
              {over && <p className="text-sm text-muted-foreground">Over the limit. Lower the width or frame rate, or trim the clip.</p>}
            </>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <Slider label="Width" value={w} min={160} max={Math.max(160, srcW)} step={16} unit="px" onChange={width.setValue} />
          <Slider label="Frame rate" value={f} min={4} max={30} step={1} unit=" fps" onChange={fps.setValue} />
          <Slider label="Start" value={s} min={0} max={Math.max(0, e - 0.5)} step={0.1} unit="s" onChange={start.setValue} />
          <Slider label="End" value={e} min={Math.min(dur, s + 0.5)} max={dur} step={0.1} unit="s" onChange={end.setValue} />
        </div>
        <div className="flex flex-col gap-3">
          <RunButton
            label={`Make ${format.toUpperCase()}`}
            command={`ffmpeg -ss ${s} -to ${e} -i ${name} -vf "fps=${f},scale=${w}:-1" ${name.replace(/\.[^.]+$/, "")}-wat.${format}`}
            action={props.action}
            kind="primary"
            primaryKey
            result={result}
            doneLabel={out ? `Saved ${out.split("/").pop()}` : "Saved"}
          />
          {result.status === "loading" && <Progress value={null} className="h-1 animate-pulse *:data-[slot=progress-indicator]:transform-none!" aria-label="Converting" />}
          {result.status === "success" && num(result.data.bytes) > 0 && (
            <Alert role="status" className="bg-transparent">
              <CircleCheckIcon className="text-ok!" />
              <AlertDescription className="text-foreground">
                <p>
                  <span className="font-mono text-xs break-all">{tildify(out)}</span> is {formatBytes(num(result.data.bytes))}.
                </p>
              </AlertDescription>
            </Alert>
          )}
        </div>
      </Page>
    );
  },
});
