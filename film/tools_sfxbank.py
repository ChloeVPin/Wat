# Builds the film's sound bank (48 kHz mono WAVs in sfx/bank) from the Mixkit previews and a few synthesized hits.
import subprocess, numpy as np, wave, os
SR = 48000
RAW = "sfx/raw"; OUT = "sfx/bank"
def load(p, sr=SR):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()
def save(name, x, peak=0.9):
    x = x / (np.abs(x).max() + 1e-9) * peak
    with wave.open(os.path.join(OUT, name + ".wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
def fade(x, a=0.002, b=0.02):
    n = len(x); ia = int(a * SR); ib = int(b * SR)
    if ia: x[:ia] *= np.linspace(0, 1, ia)
    if ib: x[-ib:] *= np.linspace(1, 0, ib) ** 2
    return x
def env(x, hop=240):
    return np.array([np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, len(x) - hop, hop)])
def onsets(x, thr=0.25, gap=0.09, hop=240):
    e = env(x, hop); e = e / (e.max() + 1e-9); out = []
    for i in range(1, len(e)):
        if e[i] > thr and e[i - 1] <= thr and (not out or (i * hop - out[-1]) > gap * SR): out.append(i * hop)
    return out
def centroid(x):
    s = np.abs(np.fft.rfft(x)); f = np.fft.rfftfreq(len(x), 1 / SR); return (s * f).sum() / (s.sum() + 1e-9)
def hp(x, fc):  # one-pole high-pass
    a = np.exp(-2 * np.pi * fc / SR); y = np.zeros_like(x); px = py = 0.0
    for i, v in enumerate(x): py = a * (py + v - px); px = v; y[i] = py
    return y
def lp(x, fc):
    a = np.exp(-2 * np.pi * fc / SR); y = np.zeros_like(x); p = 0.0
    for i, v in enumerate(x): p = (1 - a) * v + a * p; y[i] = p
    return y
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

# keys: isolated strokes from the typing recordings
strokes = []
for src in ["2531", "2532", "2539"]:
    x = load(f"{RAW}/{src}.mp3"); on = onsets(x)
    for i, o in enumerate(on):
        nxt = on[i + 1] if i + 1 < len(on) else len(x)
        if nxt - o < int(0.11 * SR): continue
        s = x[max(0, o - int(0.004 * SR)): o + int(0.085 * SR)].copy()
        if len(s) < int(0.07 * SR): continue
        strokes.append((np.abs(s).max(), centroid(s), s))
strokes.sort(key=lambda t: -t[0])
good = [s for s in strokes[:60]]
print("strokes", len(strokes))
keys = sorted(good, key=lambda t: t[1])
for i, (_, c, s) in enumerate(keys[len(keys) // 3: len(keys) // 3 + 8]): save(f"key{i}", fade(s.copy(), 0.001, 0.03), 0.8)
save("space", fade(keys[1][2].copy(), 0.001, 0.04), 0.85)
save("space1", fade(keys[3][2].copy(), 0.001, 0.04), 0.85)
# enter: a strong low stroke, with a little body under it
ent = keys[0][2].copy(); t = np.arange(len(ent)) / SR
ent = ent / np.abs(ent).max() + 0.25 * np.sin(2 * np.pi * 110 * t) * np.exp(-t * 60)
save("enter", fade(ent, 0.001, 0.03), 0.9)

# mouse click: the main transient of 1119 / 1125
for nm, src in [("click", "1125"), ("click1", "1119")]:
    x = load(f"{RAW}/{src}.mp3"); o = onsets(x, 0.3)[0] if onsets(x, 0.3) else 0
    save(nm, fade(x[max(0, o - 100): o + int(0.07 * SR)].copy(), 0.001, 0.02), 0.85)

# pen: pencil strokes from 3194 (and the quieter 2376, 3011)
x = load(f"{RAW}/3194.mp3"); x = hp(x, 300)
on = onsets(x, 0.2, 0.12); print("pen onsets", [round(o / SR, 2) for o in on])
save("pen-long", fade(x[on[0]: on[0] + int(1.25 * SR)].copy(), 0.01, 0.2), 0.8)
save("pen", fade(x[on[0]: on[0] + int(0.38 * SR)].copy(), 0.005, 0.12), 0.8)
o2 = on[min(3, len(on) - 1)]
save("pen2", fade(x[o2: o2 + int(0.42 * SR)].copy(), 0.005, 0.14), 0.8)
m = load(f"{RAW}/3011.mp3"); m = hp(m, 500)
a = np.argmax(env(m)) * 240
save("marker", fade(m[max(0, a - int(0.08 * SR)): a + int(0.42 * SR)].copy(), 0.02, 0.15), 0.75)

# swoosh: the air woosh, its loud middle
w = load(f"{RAW}/1492.mp3"); e = env(w); pk = int(np.argmax(e) * 240)
sw = w[max(0, pk - int(0.45 * SR)): pk + int(0.25 * SR)].copy()
save("swoosh", fade(sw, 0.15, 0.12), 0.8)
# riser into the drop: the woosh reversed, its peak at the end
r = w[max(0, pk - int(0.9 * SR)): pk + int(0.02 * SR)].copy()[::-1][::-1]
rv = w[pk - int(0.05 * SR): pk + int(0.6 * SR)].copy()[::-1]
save("riser", fade(rv, 0.2, 0.01), 0.8)
# drop impact: the low whoosh impact
im = load(f"{RAW}/2623.mp3"); a = onsets(im, 0.3)
a0 = a[0] if a else 0
save("impact", fade(im[a0: a0 + int(1.6 * SR)].copy(), 0.002, 0.6), 0.9)

# synthesized: guard tick (a small wood tock), error thud, landing thump
t = np.arange(int(0.07 * SR)) / SR
tick = (np.sin(2 * np.pi * 1850 * t) * 0.7 + np.sin(2 * np.pi * 2770 * t) * 0.35) * np.exp(-t * 85)
tick += rng.normal(0, 1, len(t)) * np.exp(-t * 900) * 0.25
save("tick", fade(tick, 0.0005, 0.01), 0.7)
t = np.arange(int(0.42 * SR)) / SR
f = 78 * np.exp(-t * 3)
thud = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 11) + lp(rng.normal(0, 1, len(t)), 900) * np.exp(-t * 45) * 0.9
save("thud", fade(thud, 0.001, 0.05), 0.95)
t = np.arange(int(0.3 * SR)) / SR
f = 120 * np.exp(-t * 4)
land = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 16) + lp(rng.normal(0, 1, len(t)), 1500) * np.exp(-t * 60) * 0.5
save("land", fade(land, 0.001, 0.04), 0.9)
# squeak: the duck's own
sq = load("sfx/squeak.wav")  # the app's own squeak (terminal.ts), rendered offline
save("squeak", sq, 0.9)
print(sorted(os.listdir(OUT)))
