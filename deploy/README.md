# Hosting Hi-Tech HRM on DigitalOcean

One small server in Bangalore runs everything: the database, the app, and Caddy, which gives
the portal HTTPS and leaves the biometric device on plain HTTP.

| What | Address | Notes |
|---|---|---|
| Web portal | `https://hrm.hitechchemicals.in/` | Let's Encrypt certificate, renewed automatically |
| Web portal (first-setup name) | `https://<ip-with-dashes>.sslip.io/` | Still works, for old bookmarks |
| eSSL device push | `http://<domain or IP>:80/iclock/*` | Plain HTTP, never redirected |
| Older device setting | `http://<domain or IP>:8081/iclock/*` | Same, devices only |
| Anything else on HTTP | redirected to HTTPS | |

No domain yet? The setup uses `<server-ip>.sslip.io` (for example `139-59-1-2.sslip.io`),
a free name that points at the server's IP, so HTTPS works from day one. You can switch to
your own domain at any time (see below).

Cost: about $6 a month for the server (1 GB RAM, 25 GB disk), plus $1.20 a month if you
turn on DigitalOcean's weekly droplet backups. The app also keeps 14 days of nightly
database backups on the server.

## First-time setup (about 15 minutes, mostly waiting)

1. **Create a DigitalOcean account** at <https://cloud.digitalocean.com/registrations/new>
   and add a card or UPI/PayPal for billing.
2. **Create the server**: green **Create** button → **Droplets**.
   - Region: **Bangalore (BLR1)**
   - Image: **Ubuntu 24.04 (LTS) x64**
   - Size: **Basic → Regular → $6/mo** (1 GB / 1 CPU)
   - Authentication: **Password**, choose a strong root password and keep it safe
   - **Advanced options → Add initialization scripts**: paste the whole of
     [`droplet-startup.sh`](droplet-startup.sh), and change `ADMIN_PASSWORD` on the first
     line to the password you want for the HR admin login.
   - Hostname: `hrm`, then **Create Droplet**.
3. **Wait about 10 minutes**, then open `https://<ip-with-dashes>.sslip.io/` (the droplet's
   IP with dots replaced by dashes) and sign in as `ADMIN` with the password you chose.
4. **Point the device at the server** (below), and add its serial number in **Setup**.

## Setting up the eSSL device (K21 Pro and similar)

On the device: **Menu → Comm. → Ethernet**

- DNS: `192.168.29.1` (the office router)

Then **Menu → Comm. → Cloud Server Setting** (called **ADMS** on some firmware):

| Setting | With the sslip.io name or your domain | With the bare IP |
|---|---|---|
| Enable Domain Name | **On** | Off |
| Server Address | `139-59-1-2.sslip.io` (your name) | `139.59.1.2` (your IP) |
| Server Port | `80` | `80` |
| Enable Proxy Server | Off | Off |
| HTTPS (if shown) | Off | Off |

Find the serial number under **Menu → System Info → Device Info** and add it in the portal
under **Setup → Biometric devices**. Within a minute the device shows as "last seen" and punches start
arriving. Older punches stored on the device are uploaded too; duplicates are ignored.

The bare IP is the most robust choice for the device, because it does not depend on DNS.
It changes only if the droplet is destroyed and recreated (a DigitalOcean Reserved IP, free
while attached, avoids that).

## Day-to-day

- **Updates are automatic.** Every 10 minutes the server checks the `main` branch on GitHub.
  When something new is merged it builds the new version and switches over only if the build
  succeeds. Log: `/var/log/hrm-update.log`.
  Check the timers with `systemctl list-timers 'hrm-*'`.
- **Backups**: nightly at 02:30 IST into `/opt/hrm/backups` (last 14 days kept).
  Log: `/var/log/hrm-backup.log`. These hold everything, including uploaded documents.
  The emailed nightly backup leaves uploaded documents out; **Email and backup > Download backup** has them.
- **Settings and passwords** live in `/opt/hrm/.env` on the server (never in GitHub).
- **First-login details** are saved in `/root/hrm-first-login.txt`.

Useful commands (DigitalOcean → droplet → **Console**, as root):

```bash
cd /opt/hrm
docker compose ps                    # is everything running?
docker compose logs -f app           # app log, including [iclock] lines from devices
docker compose logs -f caddy         # web server / certificate log
./deploy/deploy.sh                   # rebuild and restart now
./deploy/backup.sh                   # take a backup now
# restore a backup:
gunzip -c backups/hrm-2026-12-01.sql.gz | docker compose exec -T db psql -U hrm -d hrm
```

## The company web address

The portal is at **https://hrm.hitechchemicals.in/** (`PORTAL_DOMAIN` in `docker-compose.yml`).
It needs one **A record** in the hitechchemicals.in domain settings (kept at Wix):
host `hrm` → the droplet's IP. The first-setup sslip.io name keeps working alongside it.

To use a different name, add its A record, then put `PORTAL_DOMAIN="that.name"` in
`/opt/hrm/.env` and run `./deploy/deploy.sh`. Caddy fetches the certificate within a minute.

The device does not use either name: it keeps pushing to the bare IP, port 8081.

## Running somewhere else

`deploy/provision.sh` works on any fresh Ubuntu 22.04/24.04 server with a public IP, and
`docker compose up -d --build` with a filled-in `.env` works on any machine with Docker
(set `DOMAIN` to the name that reaches it).
