#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu droplet. Run as root: bash bootstrap.sh
set -euo pipefail

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

# 2 GB of swap so a memory spike slows the box down instead of freezing it.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

mkdir -p /opt/serendip/certs
chmod 700 /opt/serendip/certs
echo "Droplet ready. Next: /opt/serendip/.env and the two certificate files (see README)."
