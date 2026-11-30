#!/usr/bin/env bash
# Called by a systemd timer every 10 minutes: if the branch on GitHub has new commits, deploy them.
set -euo pipefail
cd "$(dirname "$0")/.."
exec 9>/var/lock/hrm-deploy.lock
flock -n 9 || exit 0

branch="$(cat .deploy-branch 2>/dev/null || echo main)"
git fetch -q origin "$branch"
remote="$(git rev-parse "origin/$branch")"
[ "$remote" = "$(cat .deployed-commit 2>/dev/null)" ] && exit 0

echo "$(date -Iseconds) updating to ${remote:0:7}"
git checkout -q -B "$branch" "$remote"
./deploy/deploy.sh
