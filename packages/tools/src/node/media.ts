/** ffprobe / ffmpeg. Converting always writes a NEW file; nothing is ever overwritten. */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ToolOutput } from "../specs.ts";
import { isInside } from "./allowlist.ts";
import { run } from "./exec.ts";
import { withInverse } from "./inverse.ts";

function rate(s: unknown): number {
  if (typeof s !== "string") return 0;
  const [a, b] = s.split("/").map(Number);
  const v = b ? a! / b : a!;
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

async function regularFile(p: string): Promise<{ real: string; size: number } | null> {
  if (typeof p !== "string" || !path.isAbsolute(p) || p.includes("\0")) return null;
  try {
    const real = await fs.realpath(p);
    const st = await fs.stat(real);
    return st.isFile() ? { real, size: st.size } : null;
  } catch { return null; }
}

export async function mediaProbe(args: { path: string }): Promise<ToolOutput<"media_probe">> {
  const empty = { path: args.path, exists: false, durationSec: 0, width: 0, height: 0, fps: 0, bytes: 0, codec: "" };
  const file = await regularFile(args.path);
  if (!file) return empty;
  const base = { ...empty, exists: true, bytes: file.size };
  // the path is absolute, so it can never be read as an option or a protocol
  const r = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file.real], { timeout: 20_000 });
  if (!r.ok) return base;
  try {
    const data = JSON.parse(r.stdout) as { format?: { duration?: string }; streams?: Array<Record<string, unknown>> };
    const v = data.streams?.find((s) => s.codec_type === "video");
    const duration = Number(data.format?.duration ?? v?.duration ?? 0);
    return {
      ...base,
      durationSec: Number.isFinite(duration) ? duration : 0,
      width: Number(v?.width ?? 0) || 0,
      height: Number(v?.height ?? 0) || 0,
      fps: rate(v?.avg_frame_rate) || rate(v?.r_frame_rate),
      codec: typeof v?.codec_name === "string" ? v.codec_name : "",
    };
  } catch { return base; }
}

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

/** `<dir>/<name>-wat.<ext>`, then `-wat-2`, `-wat-3`… — the first that does not exist. */
export async function freeOutputPath(input: string, format: string): Promise<string> {
  const dir = path.dirname(input);
  const stem = path.basename(input, path.extname(input));
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${stem}-wat${i === 1 ? "" : `-${i}`}.${format}`);
    if (!(await exists(candidate))) return candidate;
  }
  throw new Error("could not find a free output name");
}

type ConvertArgs = { input: string; output?: string; width: number; fps: number; start: number; end: number; format: "gif" | "mp4" | "webm" };

export function ffmpegArgs(a: ConvertArgs & { output: string }): string[] {
  const args = ["-hide_banner", "-nostdin", "-n", "-loglevel", "error", "-progress", "pipe:1", "-nostats"];
  if (a.start > 0) args.push("-ss", String(a.start));
  if (a.end > a.start) args.push("-t", String(a.end - a.start));
  args.push("-i", a.input);
  // never upscale; even dimensions for the video codecs
  const scale = `scale='min(${a.width},iw)':${a.format === "gif" ? -1 : -2}:flags=lanczos`;
  if (a.format === "gif") {
    args.push("-filter_complex", `[0:v]fps=${a.fps},${scale},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5`, "-loop", "0");
  } else if (a.format === "mp4") {
    args.push("-vf", `fps=${a.fps},${scale}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac");
  } else {
    args.push("-vf", `fps=${a.fps},${scale}`, "-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-row-mt", "1", "-c:a", "libopus");
  }
  args.push("-f", a.format, a.output);
  return args;
}

export async function mediaConvert(
  args: ConvertArgs,
  onProgress?: (fraction: number) => void,
  home: string = os.homedir(),
): Promise<ToolOutput<"media_convert">> {
  const no = (message: string) => ({ ok: false, output: "", bytes: 0, message });
  const file = await regularFile(args.input);
  if (!file) return no("The input must be an existing file (absolute path).");
  const format = args.format ?? "gif";
  if (args.end !== 0 && args.end <= args.start) return no("The end time must be after the start time.");

  let output: string;
  if (args.output) {
    output = path.resolve(args.output);
    if (!path.isAbsolute(args.output) || args.output.includes("\0")) return no("The output must be an absolute path.");
    if (path.extname(output).toLowerCase() !== `.${format}`) return no(`The output file must end in .${format}.`);
    const dir = await fs.realpath(path.dirname(output)).catch(() => "");
    if (!dir) return no("The output folder does not exist.");
    const homeReal = await fs.realpath(home).catch(() => home);
    if (dir !== path.dirname(file.real) && dir !== homeReal && !isInside(dir, homeReal)) return no("The output must be next to the input or inside your home folder.");
    output = path.join(dir, path.basename(output));
    if (await exists(output)) return no("The output file already exists; wat never overwrites.");
  } else {
    output = await freeOutputPath(file.real, format);
  }

  const probe = await mediaProbe({ path: file.real });
  const total = (args.end > args.start ? args.end : probe.durationSec) - args.start;

  const result = await new Promise<{ ok: boolean; error: string }>((resolve) => {
    let stderr = "";
    let buf = "";
    let settled = false;
    const child = spawn("ffmpeg", ffmpegArgs({ ...args, input: file.real, format, output }), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const finish = (ok: boolean, error = "") => { if (!settled) { settled = true; clearTimeout(timer); resolve({ ok, error }); } };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(false, "ffmpeg took longer than 10 minutes and was stopped"); }, 10 * 60_000);
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line); // both are microseconds
        if (m && total > 0) { try { onProgress?.(Math.max(0, Math.min(1, Number(m[1]) / 1e6 / total))); } catch { /* listener's problem */ } }
      }
    });
    child.stderr.on("data", (d: Buffer) => { if (stderr.length < 8192) stderr += d.toString(); });
    child.on("error", (e: NodeJS.ErrnoException) => finish(false, e.code === "ENOENT" ? "ffmpeg is not installed" : e.message));
    child.on("close", (code) => finish(code === 0, stderr.trim().split("\n").slice(-2).join(" ")));
  });

  const st = await fs.stat(output).catch(() => null);
  if (!result.ok || !st || st.size === 0) {
    // remove only the partial file this call created (-n guarantees it was not there before)
    if (st && !/already exists/i.test(result.error)) await fs.unlink(output).catch(() => {});
    return no("Conversion failed: " + (result.error || "ffmpeg produced no output"));
  }
  try { onProgress?.(1); } catch { /* ignore */ }
  return withInverse(
    { ok: true, output, bytes: st.size, message: `Saved ${path.basename(output)}.` },
    { kind: "guidance", message: `The original is untouched. Delete ${output} if you don't want the converted file.` },
  );
}
