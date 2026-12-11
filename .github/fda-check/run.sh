#!/bin/bash
# Real macOS check of the Full Disk Access note: beside System Settings, real clicks (cliclick).
# $1 = not-now | reopen | grant
set -u
D=$(cd "$(dirname "$0")" && pwd)
OUTD=$D/out; mkdir -p "$OUTD"
export H=$(mktemp -d) OUT=$GITHUB_WORKSPACE/apps/panel/out SHOT=$OUTD/note-$1.png
ELECTRON=$GITHUB_WORKSPACE/apps/panel/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
cd "$D"
"$ELECTRON" main.cjs > "$OUTD/log-$1.txt" 2>&1 &
PID=$!
for i in $(seq 1 120); do grep -q RECTS "$OUTD/log-$1.txt" && break; sleep 0.25; done
sleep 2
LINE=$(grep RECTS "$OUTD/log-$1.txt" | tail -1 | sed 's/^RECTS //')
echo "note: $LINE"
screencapture -x "$OUTD/screen-$1.png" || true
read X Y < <(python3 -c "import json,sys;d=json.loads(sys.argv[1]);b=d['bounds'];p=d['buttons'][sys.argv[2]];print(b['x']+p['x'],b['y']+p['y'])" "$LINE" "${1/grant/reopen}")
case $1 in
  grant) mkdir -p "$H/.Trash"; sleep 4 ;;
  *) cliclick "c:$X,$Y"; echo "clicked $1 at $X,$Y"; sleep 4 ;;
esac
echo "original alive: $(kill -0 $PID 2>/dev/null && echo yes || echo no)"
echo "marker: $(cat "$H/.wat/fda-resume.json" 2>/dev/null)"
echo "relaunched: $(pgrep -f 'main.cjs --fda-resume' | head -1)"
grep -E "EVENT|RECTS" "$OUTD/log-$1.txt"
pkill -f "Electron main.cjs" || true
