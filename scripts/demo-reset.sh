#!/usr/bin/env bash
# demo-reset.sh — tear down what demo-setup.sh built.
#
#   scripts/demo-reset.sh            stop the demo server, delete the playground
#   scripts/demo-reset.sh --again    ...then run demo-setup.sh again
#                                    (other arguments, e.g. --big, go to setup)
#
# Environment: WAT_DEMO_DIR (default: ~/wat-demo), same as demo-setup.sh.
#
# Careful by design: it only kills pids it recorded, and only if each one is
# still the same server in the same folder; it only deletes a directory that
# carries the .wat-demo marker written by demo-setup.sh.
set -euo pipefail

DEMO_DIR=${WAT_DEMO_DIR:-"$HOME/wat-demo"}
MARKER_TEXT="wat-demo playground"
AGAIN=0
SETUP_ARGS=()

for arg in "$@"; do
  case $arg in
    --again) AGAIN=1 ;;
    -h | --help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) SETUP_ARGS+=("$arg") ;;
  esac
done

say() { printf '  %s\n' "$*"; }
die() {
  echo "demo-reset: $*" >&2
  exit 1
}

if [ "$AGAIN" -eq 0 ] && [ "${#SETUP_ARGS[@]}" -gt 0 ]; then
  die "unknown argument: ${SETUP_ARGS[0]} (did you mean --again ${SETUP_ARGS[0]}?)"
fi
case $DEMO_DIR in
  /*) ;;
  *) die "WAT_DEMO_DIR must be an absolute path (got: $DEMO_DIR)" ;;
esac

# Working directory of a process, or nothing if it cannot be determined.
pid_cwd() {
  if [ -e "/proc/$1/cwd" ]; then
    readlink "/proc/$1/cwd" 2>/dev/null || true
  elif command -v lsof >/dev/null 2>&1; then
    lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'
  fi
}

pid_command() {
  ps -p "$1" -o command= 2>/dev/null || true
}

stop_recorded() {
  local pid cwd cmd port _rest actual_cwd actual_cmd i
  [ -f "$DEMO_DIR/.pids" ] || return 0
  while IFS=$'\t' read -r pid cwd cmd port _rest; do
    [ -n "$pid" ] || continue
    case $pid in
      *[!0-9]*) continue ;;
    esac
    if ! kill -0 "$pid" 2>/dev/null; then
      say "pid $pid ($cmd): already gone"
      continue
    fi
    actual_cmd=$(pid_command "$pid")
    actual_cwd=$(pid_cwd "$pid")
    case $actual_cmd in
      *server.js*) ;;
      *)
        say "pid $pid: now a different process ($actual_cmd) — left alone"
        continue
        ;;
    esac
    if [ -z "$actual_cwd" ] || [ "$actual_cwd" != "$cwd" ]; then
      say "pid $pid: can't confirm it runs in $cwd (found: ${actual_cwd:-unknown}) — left alone"
      continue
    fi
    kill "$pid" 2>/dev/null || true
    i=0
    while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 30 ]; do
      sleep 0.1
      i=$((i + 1))
    done
    if kill -0 "$pid" 2>/dev/null; then
      say "pid $pid ($cmd): did not stop after SIGTERM — stop it yourself"
    else
      say "pid $pid ($cmd, port $port): stopped"
    fi
  done <"$DEMO_DIR/.pids"
}

if [ -d "$DEMO_DIR" ]; then
  DEMO_DIR=$(cd "$DEMO_DIR" && pwd -P)
  if [ "$DEMO_DIR" = "/" ] || [ "$DEMO_DIR" = "$(cd "$HOME" && pwd -P)" ]; then
    die "refusing to delete $DEMO_DIR"
  fi
  if [ ! -f "$DEMO_DIR/.wat-demo" ] || [ "$(head -n 1 "$DEMO_DIR/.wat-demo")" != "$MARKER_TEXT" ]; then
    die "$DEMO_DIR has no .wat-demo marker from demo-setup.sh; refusing to delete it"
  fi
  echo "resetting $DEMO_DIR"
  stop_recorded
  rm -rf -- "$DEMO_DIR"
  say "removed $DEMO_DIR"
elif [ -e "$DEMO_DIR" ]; then
  die "$DEMO_DIR is not a directory"
else
  echo "nothing to reset: $DEMO_DIR does not exist"
fi

if [ "$AGAIN" -eq 1 ]; then
  exec "$(dirname "$0")/demo-setup.sh" ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"}
fi
