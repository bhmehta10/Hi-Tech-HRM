#!/bin/bash
# Paste this into DigitalOcean: Create Droplet > Advanced options > Add initialization scripts.
# It sets up everything on first boot (about 10 minutes). Progress: /var/log/hrm-setup.log
#
# Change the password on the next line to the one you want for the ADMIN login (8+ characters).
ADMIN_PASSWORD="change-me-please"
# If you have a domain, put it here (e.g. hrm.yourcompany.in), otherwise leave it empty.
DOMAIN=""

curl -fsSL https://raw.githubusercontent.com/bhmehta10/hi-tech-hrm/main/deploy/provision.sh -o /root/provision.sh
bash /root/provision.sh --admin-password "$ADMIN_PASSWORD" ${DOMAIN:+--domain "$DOMAIN"} > /var/log/hrm-setup.log 2>&1
