#!/bin/bash
# full renders (DPR 2, every frame), 3 at a time, each tried up to 3 times
cd "$(dirname "$0")"
mkdir -p work/shots work/logs
SHOTS="away magic live knows handoff agents changed sent ask cold m/git m/peek m/disk m/whatif m/palette m/split title end"
run() {
  local s=$1 n=$(basename $1)
  for i in 1 2 3; do
    timeout 1500 env -u WAT_API_KEY -u WAT_BASE_URL -u WAT_MODEL node rig/rig.cjs shots/$s.cjs > work/logs/$n.log 2>&1 && { echo "ok $s"; return 0; }
    echo "retry $s ($i)"
  done
  echo "FAILED $s"
}
export -f run
printf "%s\n" $SHOTS | xargs -P 3 -I{} bash -c 'run {}'
echo ALL DONE
