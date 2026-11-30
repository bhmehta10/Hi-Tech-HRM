#!/usr/bin/env bash
# Nightly database backup to backups/ on the server, keeping the last 14 days.
# Restore: gunzip -c backups/hrm-YYYY-MM-DD.sql.gz | docker compose exec -T db psql -U hrm -d hrm
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
chmod 700 backups
file="backups/hrm-$(date +%F).sql.gz"
docker compose exec -T db pg_dump -U hrm -d hrm --clean --if-exists | gzip > "$file.tmp"
mv "$file.tmp" "$file"
find backups -name 'hrm-*.sql.gz' -mtime +14 -delete
echo "$(date -Iseconds) backup $file ($(du -h "$file" | cut -f1))"
