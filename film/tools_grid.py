# python3 tools_grid.py shot f1 f2 ... -> work/preview/<shot>-grid.jpg (2 across, 720x405 tiles)
import subprocess, sys
name, frames = sys.argv[1], [int(x) for x in sys.argv[2:]]
ins = []
for f in frames: ins += ["-i", f"work/preview/{name}/{f:05d}.jpg"]
n = len(frames)
filt = "".join(f"[{i}:v]scale=720:405,drawtext=text='{frames[i]/60:.2f}s':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6[v{i}];" for i in range(n))
layout = "|".join(f"{(i%2)*720}_{(i//2)*405}" for i in range(n))
filt += "".join(f"[v{i}]" for i in range(n)) + f"xstack=inputs={n}:layout={layout}[o]"
subprocess.run(["ffmpeg", "-y", "-v", "error", *ins, "-filter_complex", filt, "-map", "[o]", f"work/preview/{name}-grid.jpg"], check=True)
