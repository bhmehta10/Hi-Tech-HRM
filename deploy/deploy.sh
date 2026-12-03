#!/usr/bin/env bash
# Build and (re)start the app from the code in this folder. Run on the server as root.
# The running app is replaced only after the new build succeeds.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Building"
docker compose build app

echo "==> Starting"
docker compose up -d --remove-orphans

echo "==> Waiting for the app"
for i in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q app)" 2>/dev/null || true)"
  [ "$status" = "healthy" ] && break
  sleep 5
done
[ "$status" = "healthy" ] || { echo "App did not become healthy; see: docker compose logs app" >&2; exit 1; }

# Default shift, leave types and the first admin login. Idempotent: existing rows are left alone.
docker compose exec -T app npx tsx prisma/seed.ts

# Caddy reads its settings file only when it starts; reload so a changed Caddyfile takes effect.
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --force >/dev/null 2>&1 || true

docker image prune -f >/dev/null
git rev-parse HEAD > .deployed-commit
echo "==> Deployed $(git rev-parse --short HEAD)"
