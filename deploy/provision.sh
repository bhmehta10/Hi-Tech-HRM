#!/usr/bin/env bash
# One-shot setup of a fresh Ubuntu 24.04 server (e.g. a DigitalOcean droplet) for Hi-Tech HRM.
# Safe to run again: it keeps existing settings and data.
#
#   curl -fsSL https://raw.githubusercontent.com/bhmehta10/hi-tech-hrm/main/deploy/provision.sh | \
#     sudo bash -s -- [--domain hrm.example.com] [--branch main]
#
# Without --domain it uses <server-ip>.sslip.io, a free name that points at the server's IP,
# so HTTPS works before a domain is bought.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/bhmehta10/hi-tech-hrm.git}"
APP_DIR="${APP_DIR:-/opt/hrm}"
BRANCH="main"
DOMAIN=""
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --admin-password) ADMIN_PASSWORD="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
log() { echo "==> $*"; }

log "Time zone: Asia/Kolkata"
timedatectl set-timezone Asia/Kolkata || true

log "Installing Docker, git and firewall"
apt-get update -q
apt-get install -y -q ca-certificates curl git ufw unattended-upgrades
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

log "Swap (the 1 GB droplet needs it to build the app)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

log "Firewall: SSH, web (80, 443) and device port 8081"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443 >/dev/null
ufw allow 8081/tcp >/dev/null
ufw --force enable >/dev/null

log "Getting the app code ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch -q origin "$BRANCH"
  git -C "$APP_DIR" checkout -q -B "$BRANCH" "origin/$BRANCH"
else
  git clone -q --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

PUBLIC_IP="$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null \
  || curl -fsS --max-time 5 https://api.ipify.org)"

if [ ! -f .env ]; then
  log "Creating settings (.env) with new random passwords"
  [ -n "$DOMAIN" ] || DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  [ -n "$ADMIN_PASSWORD" ] || ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 14)"
  umask 077
  cat > .env <<ENV
# Created by deploy/provision.sh on $(date -Iseconds). Keep this file private.
DOMAIN="$DOMAIN"
SESSION_SECRET="$(openssl rand -hex 32)"
COOKIE_SECURE="true"
POSTGRES_PASSWORD="$(openssl rand -hex 24)"
ADMIN_CODE="ADMIN"
ADMIN_NAME="HR Admin"
ADMIN_PASSWORD="$ADMIN_PASSWORD"
DEVICE_AUTO_REGISTER="false"
ENV
else
  log "Keeping existing .env"
  if [ -n "$DOMAIN" ]; then sed -i "s|^DOMAIN=.*|DOMAIN=\"$DOMAIN\"|" .env; fi
fi
chmod 600 .env
echo "$BRANCH" > .deploy-branch

log "Installing nightly backup and automatic updates"
# systemd timers, not cron: cron refuses to run root's jobs while the root password is
# expired, which is the state of every new DigitalOcean droplet created with a password.
rm -f /etc/cron.d/hrm
unit() { # name, description, script, schedule lines
  cat > "/etc/systemd/system/$1.service" <<UNIT
[Unit]
Description=$2
After=docker.service network-online.target
[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=$APP_DIR/deploy/$3
StandardOutput=append:/var/log/$1.log
StandardError=append:/var/log/$1.log
UNIT
  cat > "/etc/systemd/system/$1.timer" <<UNIT
[Unit]
Description=$2
[Timer]
$4
Persistent=true
[Install]
WantedBy=timers.target
UNIT
}
unit hrm-backup "Hi-Tech HRM nightly database backup (02:30 IST)" backup.sh "OnCalendar=*-*-* 02:30:00"
unit hrm-update "Hi-Tech HRM update check (every 10 minutes)" auto-update.sh "OnBootSec=5min
OnUnitActiveSec=10min"
systemctl daemon-reload

log "Building and starting (first build takes about 5-10 minutes)"
"$APP_DIR/deploy/deploy.sh"

DOMAIN_NOW="$(grep '^DOMAIN=' .env | cut -d'"' -f2)"
ADMIN_NOW="$(grep '^ADMIN_PASSWORD=' .env | cut -d'"' -f2)"
cat > /root/hrm-first-login.txt <<INFO
Hi-Tech HRM is running.

  Portal:    https://$DOMAIN_NOW/
  Login:     ADMIN
  Password:  $ADMIN_NOW

Biometric device (Menu > Comm. > Cloud Server Setting / ADMS):
  Server address: $DOMAIN_NOW  (domain name ON, DNS 192.168.29.1)
             or:  $PUBLIC_IP    (domain name OFF)
  Server port:    80
  HTTPS / Proxy:  off
INFO
chmod 600 /root/hrm-first-login.txt
systemctl enable --now hrm-backup.timer hrm-update.timer >/dev/null 2>&1
log "Done."
cat /root/hrm-first-login.txt
