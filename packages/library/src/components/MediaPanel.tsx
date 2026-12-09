import { useEffect, useId, useRef } from "react";
import { action, defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { formatBytes, tildify } from "@wat/tools/format";
import { bool, cx, mutation, num, obj, str } from "../util";
import { RunButton, Skeleton } from "./shared";

/** Rough GIF size: palette-quantised frames of screen content land around 0.11 bytes per pixel-frame. */
export function estimateGifBytes(w: number, h: number, fps: number, seconds: number): number {
  return Math.round(w * h * fps * Math.max(0, seconds) * 0.11);
}

function Slider(p: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (n: number) => void }) {
  const id = useId();
  return (
    <div className="wat-slider">
      <label htmlFor={id}>{p.label}</label>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
      <output htmlFor={id} className="wat-mono">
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
        <article className="wat-media" aria-busy={waiting}>
          <header className="wat-head">
            {waiting ? <Skeleton w="60%" h={22} /> : <h1 className="wat-title">Can't find that file</h1>}
            {!waiting && (
              <p className="wat-lede">
                <span className="wat-mono">{tildify(path)}</span> doesn't exist. Run wat from the folder that has the clip, or give the full path.
              </p>
            )}
          </header>
        </article>
      );
    }

    const over = budget > 0 && estimate > budget;
    const out = str(result.data.output);
    return (
      <article className="wat-media">
        <header className="wat-head">
          <h1 className="wat-title">
            {name} <span className="wat-title-quiet">to {format.toUpperCase()}</span>
          </h1>
          <p className="wat-lede">
            <span className="wat-mono">{srcW}×{srcH}</span> · {dur.toFixed(1)}s · {formatBytes(num(probe.bytes))}. A new file is written next to it; the original is never touched.
          </p>
        </header>
        <div className={cx("wat-estimate", over && "is-over")} aria-live="polite">
          <p className="wat-big">
            ≈ {formatBytes(estimate)}
            {budget > 0 && <span className="wat-big-unit">of {formatBytes(budget, 0)} allowed</span>}
          </p>
          {budget > 0 && (
            <div className="wat-meter" role="img" aria-label={over ? "Over the size limit" : "Within the size limit"}>
              <span style={{ width: `${Math.min(100, (estimate / budget) * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="wat-sliders">
          <Slider label="Width" value={w} min={160} max={Math.max(160, srcW)} step={16} unit="px" onChange={width.setValue} />
          <Slider label="Frame rate" value={f} min={4} max={30} step={1} unit=" fps" onChange={fps.setValue} />
          <Slider label="Start" value={s} min={0} max={Math.max(0, e - 0.5)} step={0.1} unit="s" onChange={start.setValue} />
          <Slider label="End" value={e} min={Math.min(dur, s + 0.5)} max={dur} step={0.1} unit="s" onChange={end.setValue} />
        </div>
        <div className="wat-actions">
          <RunButton
            label={`Make ${format.toUpperCase()}`}
            command={`ffmpeg -ss ${s} -to ${e} -i ${name} -vf "fps=${f},scale=${w}:-1" ${name.replace(/\.[^.]+$/, "")}-wat.${format}`}
            action={props.action}
            kind="primary"
            primaryKey
            result={result}
            doneLabel={out ? `Saved ${out.split("/").pop()}` : "Saved"}
          />
          {result.status === "loading" && <div className="wat-progress" role="progressbar" aria-label="Converting" />}
          {result.status === "success" && num(result.data.bytes) > 0 && (
            <p className="wat-notice wat-notice--ok">
              <span>
                <span className="wat-mono">{tildify(out)}</span> is {formatBytes(num(result.data.bytes))}.
              </span>
            </p>
          )}
        </div>
      </article>
    );
  },
});
