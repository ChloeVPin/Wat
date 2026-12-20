import subprocess, numpy as np, os, sys
D = "sfx/raw"
def load(p):
    raw = subprocess.run(["ffmpeg","-v","error","-i",p,"-ac","1","-ar","22050","-f","f32le","-"],capture_output=True).stdout
    return np.frombuffer(raw, np.float32)
for f in sorted(os.listdir(D), key=lambda x: int(x.split('.')[0])):
    x = load(os.path.join(D,f)); sr=22050
    if len(x)==0: print(f,"empty"); continue
    dur=len(x)/sr; peak=np.abs(x).max()
    # active part: frames over -40 dB of peak
    hop=256; fr=np.array([np.sqrt(np.mean(x[i:i+hop]**2)) for i in range(0,len(x)-hop,hop)])
    act=(fr>peak*0.01).sum()*hop/sr
    # onsets: count peaks in envelope
    env=fr/ (fr.max()+1e-9); on=((env[1:]>0.3)&(env[:-1]<=0.3)).sum()
    spec=np.abs(np.fft.rfft(x[:min(len(x),sr*3)])); fq=np.fft.rfftfreq(min(len(x),sr*3),1/sr)
    cen=(spec*fq).sum()/spec.sum()
    print(f"{f:10s} dur {dur:6.2f}s active {act:5.2f}s onsets {on:3d} centroid {cen:6.0f} Hz peak {peak:.2f}")
