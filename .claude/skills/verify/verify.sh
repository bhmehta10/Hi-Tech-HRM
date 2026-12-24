#!/usr/bin/env bash
# Runs the HRM on a throwaway database and checks it in a real browser. See SKILL.md.
#   verify.sh         start, check, stop
#   verify.sh start   start and leave running      (SKIP_BUILD=1 reuses the last build)
#   verify.sh check   run the checks against the running app
#   verify.sh stop    stop and delete the dummy data
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here/../../.."

T=/tmp/hrm-verify            # fixed path: everything in here is disposable
PORT=4199
DB_PORT=5499

# Set here on purpose, so a real .env in the folder can never be used.
export DATABASE_URL="postgresql://hrm@127.0.0.1:$DB_PORT/hrm"
export SESSION_SECRET="dummy-secret-for-verify-only-0123456789abcdef"
export COOKIE_SECURE=false DEVICE_AUTO_REGISTER=false DISABLE_SCHEDULER=true DOMAIN=localhost
export ADMIN_CODE=ADMIN ADMIN_NAME="Dummy HR" ADMIN_PASSWORD="Dummy-Admin-1"
export TZ=Asia/Kolkata

pgbin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$pgbin" ] || pgbin="$(dirname "$(command -v initdb || echo /missing/initdb)")"
# PostgreSQL refuses to run as root, so use its own user when we are root.
pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }

stop() {
  [ -f "$T/app.pid" ] && kill "$(cat "$T/app.pid")" 2>/dev/null || true
  [ -d "$T/pg/data" ] && pg "$pgbin/pg_ctl -D $T/pg/data -m immediate stop" >/dev/null 2>&1 || true
  rm -rf "$T/pg" "$T/app.pid"
}

start() {
  [ -x "$pgbin/initdb" ] || { echo "PostgreSQL is not installed (need initdb)." >&2; exit 2; }
  [ -d node_modules ] || { echo "Run npm ci first." >&2; exit 2; }
  stop
  mkdir -p "$T/pg"; chmod 755 "$T"
  [ "$(id -u)" = 0 ] && chown postgres "$T/pg"

  echo "==> Database (temporary)"
  pg "$pgbin/initdb -D $T/pg/data -U hrm -A trust -E UTF8 --no-sync" >/dev/null
  pg "$pgbin/pg_ctl -D $T/pg/data -l $T/pg/log -w -o '-p $DB_PORT -k $T/pg -c listen_addresses=127.0.0.1 -c fsync=off' start" >/dev/null
  pg "$pgbin/createdb -h 127.0.0.1 -p $DB_PORT -U hrm hrm"
  npx prisma migrate deploy >"$T/migrate.log" 2>&1 || { cat "$T/migrate.log" >&2; exit 1; }
  npm run -s db:seed

  if [ -z "${SKIP_BUILD:-}" ] || [ ! -f .next/standalone/server.js ]; then
    echo "==> Build"
    npm run -s build >"$T/build.log" 2>&1 || { tail -40 "$T/build.log" >&2; exit 1; }
  fi
  # Same layout as the Dockerfile, so this runs what the server runs.
  rm -rf .next/standalone/.next/static .next/standalone/public .next/standalone/node_modules
  ln -s "$PWD/node_modules" .next/standalone/node_modules
  cp -r .next/static .next/standalone/.next/static
  cp -r public .next/standalone/public

  echo "==> App on http://127.0.0.1:$PORT"
  NODE_ENV=production PORT=$PORT HOSTNAME=127.0.0.1 nohup node .next/standalone/server.js >"$T/app.log" 2>&1 &
  echo $! >"$T/app.pid"
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login" 2>/dev/null && return 0
    kill -0 "$(cat "$T/app.pid")" 2>/dev/null || break
    sleep 0.5
  done
  echo "The app did not start:" >&2; tail -30 "$T/app.log" >&2; exit 1
}

check() {
  # Kept outside the repository so the live server image doesn't grow.
  [ -d "$T/tools/node_modules/playwright-core" ] || npm i --silent --no-save --prefix "$T/tools" playwright-core@1 >/dev/null
  rm -rf "$T/shots"; mkdir -p "$T/shots"
  VERIFY_URL="http://127.0.0.1:$PORT" VERIFY_TMP="$T" node "$here/checks.mjs"
}

case "${1:-all}" in
  start) start ;;
  check) check ;;
  stop)  stop ;;
  all)   trap stop EXIT; start; check ;;
  *)     echo "Use: verify.sh [start|check|stop]" >&2; exit 2 ;;
esac
