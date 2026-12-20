# Film 11: cut the shots together on the bar grid, build the music and Foley, mix to -14 LUFS, and encode
#   out/wat-0.1.8-film.mp4        16:9 1080p60 master
#   out/wat-0.1.8-film-4x5.mp4    4:5 1080x1350 (LinkedIn): the film in a slate frame with a title and the site
#   out/wat-0.1.8-film-discord.mp4  720p60, under 20 MB
import json, os, subprocess, wave, sys
import numpy as np
ROOT = os.path.dirname(os.path.abspath(__file__))
SH = os.path.join(ROOT, "work", "shots"); OUT = os.path.join(ROOT, "out"); BANK = os.path.join(ROOT, "sfx", "bank")
os.makedirs(OUT, exist_ok=True)
FPS = 60; SR = 48000
BAR = 2.18183; BEAT = BAR / 4; B0 = 33.0 - 14 * BAR  # film bar 0 (the title cut); the drop is bar 14
def bar(n): return B0 + n * BAR
# (shot, film start); each runs to the next start
CUT = [("cold", 0.0), ("title", bar(0)), ("magic", bar(1)), ("knows", bar(4)), ("ask", bar(6)), ("live", bar(7)),
       ("sent", bar(9)), ("agents", bar(10)), ("changed", bar(10) + 5 * BEAT), ("handoff", bar(10) + 10 * BEAT),
       ("away", bar(14)), ("m-git", bar(18)), ("m-disk", bar(18) + 4 * BEAT), ("m-whatif", bar(18) + 7 * BEAT),
       ("m-palette", bar(18) + 10 * BEAT), ("m-split", bar(18) + 13 * BEAT), ("m-peek", bar(18) + 16 * BEAT), ("end", bar(23))]
END = bar(23) + 8.5
starts = [round(t * FPS) for _, t in CUT] + [round(END * FPS)]
TOTAL = starts[-1]

def video(master):
    ins, parts = [], []
    for i, (name, _) in enumerate(CUT):
        need = starts[i + 1] - starts[i]
        p = os.path.join(SH, name + ".mp4")
        n = int(subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", p], capture_output=True, text=True).stdout.strip())
        pad = max(0, need - n)
        if pad > 2 or n - need > 2: print(f"  note: {name} has {n} frames, the cut needs {need}")
        ins += ["-i", p]
        parts.append(f"[{i}:v]trim=end_frame={need},setpts=PTS-STARTPTS" + (f",tpad=stop_mode=clone:stop={pad}" if pad else "") + f"[v{i}]")
    fc = ";".join(parts) + ";" + "".join(f"[v{i}]" for i in range(len(CUT))) + f"concat=n={len(CUT)}:v=1:a=0[v]"
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *ins, "-filter_complex", fc, "-map", "[v]",
                    "-c:v", "libx264", "-preset", "slow", "-crf", "13", "-profile:v", "high", "-pix_fmt", "yuv420p",
                    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-r", str(FPS), master], check=True)

def load(p, ch=2):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-ac", str(ch), "-ar", str(SR), "-f", "f32le", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, ch).copy()
def db(x): return 10 ** (x / 20)

GAIN = {"key": -19, "space": -18, "enter": -13, "click": -10, "thud": -6, "squeak": -8, "pen": -15, "pen2": -15, "pen-long": -14,
        "marker": -14, "tick": -20, "swoosh": -15, "land": -8, "riser": -11, "impact": -9}
def audio(wav):
    n = int(round(END * SR)) + SR
    mix = np.zeros((n, 2), np.float32)
    track = load(os.path.join(ROOT, "music", "834.mp3"))
    OFF = 6.844  # track time = film time + OFF (kick attacks land 0 to 8 ms after the picture cuts)
    def place(x, t, g=1.0, pan=0.0):
        i = int(round(t * SR))
        if i >= n: return
        if i < 0: x = x[-i:]; i = 0
        x = x[: n - i]
        l, r = (1 - max(0, pan)), (1 + min(0, pan))
        mix[i:i + len(x), 0] += x[:, 0] * g * l; mix[i:i + len(x), 1] += x[:, 1] * g * r
    # music: in on the title cut; the main run to bar 23, then the track's own ending (its bar 39) under the end card
    a0, a1 = bar(0) + OFF, bar(23) + OFF
    A = track[int(a0 * SR): int(a1 * SR)].copy()
    A[: int(0.03 * SR)] *= np.linspace(0, 1, int(0.03 * SR))[:, None]
    # the last beat before the drop drops out (the riser fills it), then the drop lands on the cut to the card
    g0 = int((bar(14) - BEAT - bar(0)) * SR); g1 = int((bar(14) - bar(0)) * SR)
    env = np.ones(len(A), np.float32); ramp = int(0.04 * SR)
    # a real build under the agents section (the track itself is flat here): the bed climbs 3 dB from bar 11 to the gap
    def ix(t): return int(round((t - bar(0)) * SR))
    i11, ig = ix(bar(11)), g0
    u = np.linspace(0, 1, ig - i11)
    env[i11:ig] = db(3.0 * u ** 1.6); env[ig:g1] = db(3.0)
    env[g0:g1] *= db(-20); env[g0:g0 + ramp] = np.linspace(db(3.0), db(-17), ramp)
    # ... and its low end thins out over the last two bars, so the drop brings the bass back
    i0, i1 = ix(bar(11.5)), ix(bar(14) + 0.5)
    seg = A[i0:i1].copy()
    f = np.fft.rfftfreq(len(seg), 1 / SR)
    mask = np.clip((240 - f) / 120, 0, 1); mask = 0.5 - 0.5 * np.cos(np.pi * mask)  # lows below 120 Hz, gone by 240 Hz
    low = np.fft.irfft(np.fft.rfft(seg, axis=0) * mask[:, None], n=len(seg), axis=0).astype(np.float32)
    lg = np.ones(len(seg), np.float32)
    j0, j1, j2 = ix(bar(12)) - i0, g0 - i0, ix(bar(14) - 0.01) - i0
    v = np.linspace(0, 1, j1 - j0); lg[j0:j1] = 1 - 0.75 * (0.5 - 0.5 * np.cos(np.pi * v)); lg[j1:j2] = 0.25
    A[i0:i1] = (seg - low) + low * lg[:, None]
    A *= env[:, None]
    xf = int(0.05 * SR)
    A[-xf:] *= np.linspace(1, 0, xf)[:, None]
    place(A, bar(0))
    b0 = 39 * BAR + 0.5779  # the track's bar 39 downbeat (its kick lands on the end card's cut frame)
    Bm = track[int((b0 - 0.05) * SR):].copy()
    Bm[:xf] *= np.linspace(0, 1, xf)[:, None]
    place(Bm, bar(23) - 0.05)
    # Foley from each shot's own cue list
    bank = {f[:-4]: load(os.path.join(BANK, f), 1) for f in os.listdir(BANK) if f.endswith(".wav")}
    rng = np.random.default_rng(3); rng_sw = np.random.default_rng(11)
    count = 0
    for name, st in CUT:
        js = os.path.join(SH, name + ".json")
        if not os.path.exists(js): continue
        for s in json.load(open(js))["sounds"]:
            if s["t"] < 0: continue
            k = s["sfx"]
            if k == "key": snd = bank[f"key{rng.integers(0, 8)}"]; g = GAIN["key"] + rng.uniform(-2, 1.5)
            elif k == "space": snd = bank[["space", "space1"][rng.integers(0, 2)]]; g = GAIN["space"]
            else: snd = bank[k]; g = GAIN.get(k, -12)
            if s.get("gain"): g += 20 * np.log10(s["gain"])
            place(np.repeat(snd, 2, axis=1), st + s["t"], db(g), pan=rng.uniform(-0.12, 0.12) if k in ("key", "space") else 0)
            count += 1
    # a two-bar noise swell into the drop: band-passed stereo noise climbing 300 Hz to 5 kHz, cut dead on the drop
    D = bar(14) - bar(12); hop = 512; nf = 2048; nfr = int(D * SR / hop) + 4
    win = np.hanning(nf).astype(np.float32); fq = np.fft.rfftfreq(nf, 1 / SR)
    sw = np.zeros((nfr * hop + nf, 2), np.float32)
    for c in range(2):
        for k in range(nfr):
            p = min(1.0, k / (nfr - 4))
            fc = 300 * (5000 / 300) ** (p ** 1.3)
            band = np.exp(-0.5 * (np.log2(np.maximum(fq, 1) / fc) / 0.6) ** 2)
            spec = band * np.exp(2j * np.pi * rng_sw.random(len(fq)))
            sw[k * hop:k * hop + nf, c] += np.fft.irfft(spec, n=nf).astype(np.float32) * win
    sw = sw[nf // 2: nf // 2 + int(D * SR)]
    sw /= np.sqrt((sw ** 2).mean())
    tt = np.linspace(0, 1, len(sw))
    sw *= (db(-44 + 22 * tt ** 1.7))[:, None]  # -44 dB RMS rising to -22 dB at the drop, under the drop itself
    sw[-int(0.004 * SR):] *= np.linspace(1, 0, int(0.004 * SR))[:, None]
    place(sw, bar(12))
    # the riser into the drop, and an impact on it
    rs = bank["riser"]; place(np.repeat(rs, 2, axis=1), bar(14) - len(rs) / SR, db(GAIN["riser"]))
    place(np.repeat(bank["impact"], 2, axis=1), bar(14), db(GAIN["impact"]))
    print(f"  {count} Foley sounds placed")
    mix = mix[: int(round(END * SR))]
    tail = int(0.6 * SR); mix[-tail:] *= np.linspace(1, 0, tail)[:, None] ** 2
    raw = os.path.join(OUT, "mix-raw.wav")
    with wave.open(raw, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(mix / max(1.0, np.abs(mix).max() / 0.98), -1, 1) * 32767).astype(np.int16).tobytes())
    # two-pass loudnorm to -14 LUFS, true peak -1 dBTP, keeping the dynamics (linear)
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", raw, "-af", "loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json", "-f", "null", "-"], capture_output=True, text=True)
    m = json.loads(r.stderr[r.stderr.rindex("{"):])
    ln = f"loudnorm=I=-14:TP=-1.0:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", raw, "-af", ln + ",aresample=48000", "-c:a", "pcm_s16le", wav], check=True)
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", wav, "-af", "loudnorm=print_format=json", "-f", "null", "-"], capture_output=True, text=True)
    m2 = json.loads(r.stderr[r.stderr.rindex("{"):])
    print(f"  audio: in {m['input_i']} LUFS -> {m2['input_i']} LUFS, true peak {m2['input_tp']} dBTP, LRA {m2['input_lra']}")

if __name__ == "__main__":
    only = sys.argv[1] if len(sys.argv) > 1 else "all"
    silent = os.path.join(OUT, "film-video.mp4"); wav = os.path.join(OUT, "film-audio.wav")
    if only in ("all", "video"): print("video"); video(silent)
    if only in ("all", "audio"): print("audio"); audio(wav)
    master = os.path.join(OUT, "wat-0.1.8-film.mp4")
    print("master")
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", silent, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
                    "-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart", "-shortest", master], check=True)
    print("discord")
    dc = os.path.join(OUT, "wat-0.1.8-film-discord.mp4")
    common = ["-vf", "scale=1280:720:flags=lanczos", "-c:v", "libx264", "-preset", "slow", "-b:v", "2150k", "-maxrate", "3500k", "-bufsize", "6000k", "-pix_fmt", "yuv420p", "-r", "60"]
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", master, *common, "-pass", "1", "-passlogfile", os.path.join(OUT, "x264"), "-an", "-f", "mp4", "/dev/null"], check=True)
    # 128k AAC overshoots the master's -1 dBTP, so its audio comes from the wav through a limiter
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", master, "-i", wav, "-map", "0:v", "-map", "1:a", *common, "-pass", "2", "-passlogfile", os.path.join(OUT, "x264"),
                    "-af", "alimiter=limit=0.8:attack=2:release=60:level=false", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", dc], check=True)
    frame = os.path.join(OUT, "frame-4x5.png")
    if os.path.exists(frame):
        print("4:5")
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-loop", "1", "-framerate", "60", "-i", frame, "-i", master,
                        "-filter_complex", "[1:v]scale=1080:608:flags=lanczos[f];[0:v][f]overlay=0:371:shortest=1,format=yuv420p[v]", "-map", "[v]", "-map", "1:a",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-r", "60", "-c:a", "copy", "-movflags", "+faststart", os.path.join(OUT, "wat-0.1.8-film-4x5.mp4")], check=True)
    for f in sorted(os.listdir(OUT)):
        if f.endswith(".mp4"): print(f"  {f}: {os.path.getsize(os.path.join(OUT, f)) / 1e6:.1f} MB")
