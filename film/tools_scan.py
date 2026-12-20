# energy profile per track: loudness (dB RMS) per 2 s and low-band share, to find builds and drops
import sys, subprocess, numpy as np, glob, os
SR=11025
def load(p):
    raw=subprocess.run(["ffmpeg","-v","error","-i",p,"-ac","1","-ar",str(SR),"-f","f32le","-"],capture_output=True,check=True).stdout
    return np.frombuffer(raw,dtype=np.float32)
chars=" .:-=+*#%@"
for p in sorted(glob.glob(sys.argv[1] if len(sys.argv)>1 else "*.mp3"), key=lambda s:int(os.path.basename(s).split('.')[0])):
    y=load(p); dur=len(y)/SR
    W=SR*2; n=len(y)//W
    r=np.array([np.sqrt(np.mean(y[i*W:(i+1)*W]**2))+1e-9 for i in range(n)])
    db=20*np.log10(r); top=db.max()
    s="".join(chars[min(9,max(0,int((d-top+24)/24*9.99)))] for d in db)
    # biggest 2-window jump
    j=np.diff(db); k=int(np.argmax(j))
    print(f"{os.path.basename(p):9s} {dur:5.0f}s  |{s}|  jump {j[k]:4.1f} dB at {2*(k+1)}s")
