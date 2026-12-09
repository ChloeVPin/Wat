#!/usr/bin/env bash
# demo-setup.sh — build the playground used to record the wat demo video.
#
#   scripts/demo-setup.sh          quick, small junk folders (~50 MB)
#   scripts/demo-setup.sh --big    video-sized junk folders (~2.5 GB)
#
# Environment:
#   WAT_DEMO_DIR   where to build it   (default: ~/wat-demo)
#   WAT_DEMO_PORT  port to squat on    (default: 3000)
#
# Safe to run again: existing pieces are left alone. Undo with demo-reset.sh.
# Works on macOS and Linux. Needs node and git; ffmpeg is optional.
set -euo pipefail

DEMO_DIR=${WAT_DEMO_DIR:-"$HOME/wat-demo"}
PORT=${WAT_DEMO_PORT:-3000}
MARKER_TEXT="wat-demo playground"
BIG=0

usage() {
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case $arg in
    --big) BIG=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      echo "demo-setup: unknown argument: $arg" >&2
      exit 64
      ;;
  esac
done

say() { printf '  %s\n' "$*"; }
die() {
  echo "demo-setup: $*" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || die "node is required"
command -v git >/dev/null 2>&1 || die "git is required"
case $DEMO_DIR in
  /*) ;;
  *) die "WAT_DEMO_DIR must be an absolute path (got: $DEMO_DIR)" ;;
esac
case $PORT in
  '' | *[!0-9]*) die "WAT_DEMO_PORT must be a number (got: $PORT)" ;;
esac

# ---------------------------------------------------------------- helpers ----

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

# True if pid $1 is still the server we started in directory $2.
is_our_server() {
  kill -0 "$1" 2>/dev/null || return 1
  case $(pid_command "$1") in
    *server.js*) ;;
    *) return 1 ;;
  esac
  [ "$(pid_cwd "$1")" = "$2" ]
}

port_in_use() {
  node -e '
    const s = require("net").connect(Number(process.argv[1]), "127.0.0.1");
    s.on("connect", () => process.exit(0));
    s.on("error", () => process.exit(1));
    setTimeout(() => process.exit(1), 1000);
  ' "$1"
}

# touch -t timestamp for "N days ago", with BSD or GNU date.
stamp_days_ago() {
  if date -v-1d +%Y >/dev/null 2>&1; then
    date -v-"$1"d +%Y%m%d%H%M
  else
    date -d "$1 days ago" +%Y%m%d%H%M
  fi
}

# ------------------------------------------------------------ playground ----

prepare_dir() {
  if [ -e "$DEMO_DIR" ] && [ ! -f "$DEMO_DIR/.wat-demo" ]; then
    if [ ! -d "$DEMO_DIR" ] || [ -n "$(ls -A "$DEMO_DIR")" ]; then
      die "$DEMO_DIR exists and was not created by this script; refusing to touch it"
    fi
  fi
  mkdir -p "$DEMO_DIR"
  DEMO_DIR=$(cd "$DEMO_DIR" && pwd -P)
  if [ "$DEMO_DIR" = "/" ] || [ "$DEMO_DIR" = "$(cd "$HOME" && pwd -P)" ]; then
    die "refusing to use $DEMO_DIR as the demo directory"
  fi
  if [ ! -f "$DEMO_DIR/.wat-demo" ]; then
    printf '%s\ncreated by scripts/demo-setup.sh on %s\n' "$MARKER_TEXT" "$(date)" >"$DEMO_DIR/.wat-demo"
  fi
  touch "$DEMO_DIR/.pids"
}

setup_old_landing() {
  local dir=$DEMO_DIR/old-landing pid cwd cmd port rest i
  mkdir -p "$dir"
  cat >"$dir/package.json" <<'JSON'
{
  "name": "old-landing",
  "version": "0.3.1",
  "private": true,
  "scripts": { "start": "node server.js" }
}
JSON
  cat >"$dir/server.js" <<'JS'
// old-landing — the forgotten server that is still holding the port.
const http = require("http");

const port = Number(process.env.PORT) || 3000;
const page = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>old-landing</title></head>
  <body style="font-family: system-ui; margin: 4rem">
    <h1>old-landing</h1>
    <p>You forgot this was still running.</p>
  </body>
</html>
`;

http
  .createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page);
  })
  .listen(port, () => console.log(`old-landing listening on http://localhost:${port}`));
JS

  while IFS=$'\t' read -r pid cwd cmd port rest; do
    [ -n "$pid" ] || continue
    if [ "$cwd" = "$dir" ] && is_our_server "$pid" "$dir"; then
      say "old-landing: already running (pid $pid, port $port)"
      return 0
    fi
  done <"$DEMO_DIR/.pids"

  if port_in_use "$PORT"; then
    say "old-landing: NOT started — port $PORT is already taken by something else"
    say "             (free it, or pick another port with WAT_DEMO_PORT)"
    return 0
  fi

  pid=$(cd "$dir" && {
    PORT=$PORT nohup node server.js >>"$DEMO_DIR/.old-landing.log" 2>&1 </dev/null &
    echo $!
  })
  # Drop stale records for this folder, then record the new pid.
  { grep -vF "$(printf '\t%s\t' "$dir")" "$DEMO_DIR/.pids" || true; } >"$DEMO_DIR/.pids.tmp"
  printf '%s\t%s\t%s\t%s\n' "$pid" "$dir" "node server.js" "$PORT" >>"$DEMO_DIR/.pids.tmp"
  mv "$DEMO_DIR/.pids.tmp" "$DEMO_DIR/.pids"

  i=0
  until port_in_use "$PORT"; do
    i=$((i + 1))
    if [ "$i" -ge 20 ] || ! kill -0 "$pid" 2>/dev/null; then
      die "old-landing did not come up on port $PORT (see $DEMO_DIR/.old-landing.log)"
    fi
    sleep 0.2
  done
  say "old-landing: started (pid $pid, port $PORT)"
}

setup_new_app() {
  local dir=$DEMO_DIR/new-app
  mkdir -p "$dir"
  cat >"$dir/package.json" <<'JSON'
{
  "name": "new-app",
  "version": "0.1.0",
  "private": true,
  "scripts": { "dev": "node dev.js" }
}
JSON
  cat >"$dir/dev.js" <<'JS'
// new-app dev server. Fails the way a real one does when the port is taken.
const http = require("http");

const port = Number(process.env.PORT) || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><title>new-app</title><h1>new-app</h1>\n");
});

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE") throw err;
  // The genuine error object from Node, printed the way an uncaught one is.
  console.error(err);
  console.error(`\nNode.js ${process.version}`);
  process.exit(1);
});

console.log(`\n> new-app@0.1.0 starting dev server…\n`);
server.listen(port, () => {
  console.log(`  ▲ ready on http://localhost:${port}\n`);
});
JS
  say "new-app: ready (npm run dev)"
}

setup_api() {
  local repo=$DEMO_DIR/api remote=$DEMO_DIR/.remotes/api.git
  if [ -d "$repo/.git" ]; then
    say "api: repo already exists, left as is"
    return 0
  fi
  rm -rf "$repo" "$remote"
  mkdir -p "$repo/src/routes" "$DEMO_DIR/.remotes"

  git init -q --bare "$remote"
  git --git-dir="$remote" symbolic-ref HEAD refs/heads/main
  git -C "$repo" init -q
  git -C "$repo" symbolic-ref HEAD refs/heads/main
  git -C "$repo" config user.name "Demo Dev"
  git -C "$repo" config user.email "demo@example.com"
  # Keep the developer's global git setup (signing, hooks) out of the demo repo.
  git -C "$repo" config commit.gpgsign false
  git -C "$repo" config core.hooksPath .git/hooks
  git -C "$repo" config push.negotiate false
  git -C "$repo" remote add origin "$remote"

  commit_all() {
    git -C "$repo" add -A
    git -C "$repo" commit -q -m "$1"
  }

  # 1 ---------------------------------------------------------------------
  cat >"$repo/package.json" <<'JSON'
{
  "name": "api",
  "version": "0.1.0",
  "private": true,
  "scripts": { "start": "node src/server.js" }
}
JSON
  printf 'node_modules/\n' >"$repo/.gitignore"
  printf '# api\n\nSmall dependency-free HTTP API.\n\n    npm start\n' >"$repo/README.md"
  cat >"$repo/src/server.js" <<'JS'
const http = require("http");

const routes = {};

const server = http.createServer((req, res) => {
  const handler = routes[`${req.method} ${req.url.split("?")[0]}`];
  if (!handler) {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "not found" }));
  }
  handler(req, res);
});

server.listen(process.env.PORT || 4000, () => console.log("api up"));

module.exports = { routes };
JS
  commit_all "init: bare http server"

  # 2 ---------------------------------------------------------------------
  cat >"$repo/src/routes/health.js" <<'JS'
module.exports = (routes) => {
  routes["GET /health"] = (req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
  };
};
JS
  printf '\nrequire("./routes/health")(routes);\n' >>"$repo/src/server.js"
  commit_all "add /health endpoint"
  git -C "$repo" branch feature/health-check

  # 3 ---------------------------------------------------------------------
  cat >"$repo/src/store.js" <<'JS'
// In-memory store; good enough until there is a database.
const users = new Map([[1, { id: 1, name: "Ada" }]]);

module.exports = { users };
JS
  cat >"$repo/src/routes/users.js" <<'JS'
const { users } = require("../store");

module.exports = (routes) => {
  routes["GET /users"] = (req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify([...users.values()]));
  };
};
JS
  printf 'require("./routes/users")(routes);\n' >>"$repo/src/server.js"
  commit_all "add users route with in-memory store"
  git -C "$repo" branch feature/users

  # 4 ---------------------------------------------------------------------
  cat >"$repo/src/logger.js" <<'JS'
module.exports = (server) => {
  server.on("request", (req, res) => {
    const started = Date.now();
    res.on("finish", () => console.log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`));
  });
};
JS
  cat >>"$repo/src/server.js" <<'JS'

require("./logger")(server);
JS
  commit_all "log every request with status and timing"
  git -C "$repo" branch chore/request-logging

  # One branch that was never merged.
  git -C "$repo" checkout -q -b experiment/rate-limit
  cat >"$repo/src/rate-limit.js" <<'JS'
// WIP: naive fixed-window limiter. Not wired in yet.
const hits = new Map();

module.exports = (ip, limit = 60) => {
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  return n <= limit;
};

setInterval(() => hits.clear(), 60_000).unref();
JS
  commit_all "wip: naive rate limiter"
  git -C "$repo" checkout -q main

  git -C "$repo" push -q -u origin main

  # 5: the commit the demo undoes. Not pushed. ------------------------------
  cat >"$repo/src/routes/billing.js" <<'JS'
// Checkout: creates a payment intent for the cart total.
const SECRET = process.env.STRIPE_SECRET_KEY;

module.exports = (routes) => {
  routes["POST /checkout"] = (req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { amount = 0, currency = "usd" } = JSON.parse(body || "{}");
      if (!SECRET) {
        res.writeHead(500, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "billing not configured" }));
      }
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `pi_demo_${Date.now()}`, amount, currency, status: "requires_payment_method" }));
    });
  };
};
JS
  printf 'require("./routes/billing")(routes);\n' >>"$repo/src/server.js"
  # Obviously fake values: this file exists to be caught on camera.
  cat >"$repo/.env" <<'ENV'
STRIPE_SECRET_KEY=sk_test_FAKE_wat_demo_0000
DATABASE_URL=postgres://demo:demo@localhost:5432/demo
ENV
  git -C "$repo" add -A
  git -C "$repo" add -f .env
  git -C "$repo" commit -q -m "ship it"

  say "api: 5 commits on main (last one, \"ship it\", is unpushed and contains .env), 3 merged branches, 1 unmerged"
}

# Fill a directory with $2 KB of disposable random bytes, shaped like node_modules.
fill_dir() {
  local dir=$1 total_kb=$2 names i=0 count=8 per_kb name
  names="react react-dom next typescript esbuild lodash @babel/core webpack"
  per_kb=$((total_kb / count))
  [ "$per_kb" -ge 1 ] || per_kb=1
  for name in $names; do
    i=$((i + 1))
    mkdir -p "$dir/$name"
    printf '{ "name": "%s", "version": "%d.%d.0" }\n' "$name" "$((i + 10))" "$i" >"$dir/$name/package.json"
    head -c "$((per_kb * 1024))" /dev/urandom >"$dir/$name/index.js"
  done
}

# make_junk <name> <days-stale> <node_modules KB> <.next KB> <dist KB>
make_junk() {
  local name=$1 days=$2 nm=$3 next=$4 dist=$5 dir=$DEMO_DIR/junk/$1 mode=small scale=1
  if [ "$BIG" -eq 1 ]; then
    mode=big
    scale=50
  fi
  if [ -f "$dir/.wat-junk" ] && [ "$(cat "$dir/.wat-junk")" = "$mode" ]; then
    return 0
  fi
  rm -rf "$dir"
  mkdir -p "$dir/src"
  printf '{\n  "name": "%s",\n  "version": "0.0.1",\n  "private": true\n}\n' "$name" >"$dir/package.json"
  printf 'console.log("%s");\n' "$name" >"$dir/src/index.js"
  fill_dir "$dir/node_modules" "$((nm * scale))"
  if [ "$next" -gt 0 ]; then fill_dir "$dir/.next/cache" "$((next * scale))"; fi
  if [ "$dist" -gt 0 ]; then fill_dir "$dir/dist" "$((dist * scale))"; fi
  printf '%s\n' "$mode" >"$dir/.wat-junk"
  # Backdate so the project reads as untouched for $days days.
  find "$dir" -exec touch -t "$(stamp_days_ago "$days")" {} +
}

setup_junk() {
  mkdir -p "$DEMO_DIR/junk"
  #         name                 days  node_modules  .next   dist   (KB, x50 with --big)
  make_junk weather-widget        240       2400       900      0
  make_junk portfolio-2023        400       6200         0    300
  make_junk todo-app-final-v2      12       1800         0      0
  make_junk hackathon-bot         150       9500         0      0
  make_junk blog-rewrite           95       4100      2600      0
  make_junk client-dashboard        3      12800         0   1200
  make_junk threejs-experiments    60       7300         0      0
  say "junk: 7 projects in junk/ ($(du -sh "$DEMO_DIR/junk" | cut -f1) of random bytes; 4 are 90+ days stale)"
}

setup_clip() {
  command -v ffmpeg >/dev/null 2>&1 || return 0
  [ -f "$DEMO_DIR/demo.mp4" ] && return 0
  if ffmpeg -loglevel error -f lavfi -i "testsrc=duration=6:size=1280x720:rate=30" \
    -pix_fmt yuv420p -y "$DEMO_DIR/demo.mp4" </dev/null >/dev/null 2>&1; then
    say "clip: demo.mp4 (6s, 1280x720 test pattern)"
  else
    rm -f "$DEMO_DIR/demo.mp4"
  fi
}

recap() {
  local dev="npm run dev"
  if [ "$PORT" != 3000 ]; then dev="PORT=$PORT npm run dev"; fi
  cat <<RECAP

wat demo playground: $DEMO_DIR

running now
$(while IFS=$'\t' read -r pid cwd cmd port _; do
    [ -n "$pid" ] || continue
    if is_our_server "$pid" "$cwd"; then
      printf '  pid %s  %s  (in %s)  http://localhost:%s\n' "$pid" "$cmd" "${cwd##*/}" "$port"
    fi
  done <"$DEMO_DIR/.pids")

shots
  1  cd $DEMO_DIR/new-app && $dev
     wat
  2  cd ../api
     wat undo my last commit
  3  wat "what's eating my disk"

(quote any question with an apostrophe or the shell waits for the closing quote)
clean up: scripts/demo-reset.sh        start over: scripts/demo-reset.sh --again
RECAP
}

echo "setting up $DEMO_DIR"
prepare_dir
setup_old_landing
setup_new_app
setup_api
setup_junk
setup_clip
recap
