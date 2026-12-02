#!/usr/bin/env bash
# OneHome Raspberry Pi Headless Installer (Docker + Host-Netzwerk + Autostart)
# Usage on a fresh Raspberry Pi (64-bit OS Lite):
#   curl -fsSL https://raw.githubusercontent.com/thielnorman-git/OneHome/main/scripts/install-rpi.sh | bash

set -euo pipefail

INSTALL_DIR="${ONEHOME_DIR:-$HOME/OneHome}"
REPO_URL="${ONEHOME_REPO:-https://github.com/thielnorman-git/OneHome.git}"

echo "==> [1/5] Systempakete prüfen (git, curl)..."
sudo apt-get update -y
sudo apt-get install -y git curl ca-certificates

echo "==> [2/5] Docker & Docker Compose prüfen..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
sudo systemctl enable --now docker
if ! id -nG "$USER" | grep -qw docker; then
  sudo usermod -aG docker "$USER"
fi

echo "==> [3/5] OneHome Repository klonen/aktualisieren (${INSTALL_DIR})..."
if [ -d "${INSTALL_DIR}/.git" ]; then
  git -C "${INSTALL_DIR}" fetch origin main
  git -C "${INSTALL_DIR}" pull --ff-only origin main
else
  git clone "${REPO_URL}" "${INSTALL_DIR}"
fi

cd "${INSTALL_DIR}"

echo "==> [4/5] OneHome Container bauen & headless starten (Host-Netzwerk + Autostart)..."
if docker info >/dev/null 2>&1; then
  DOCKER_CMD=(docker)
else
  DOCKER_CMD=(sudo docker)
fi

"${DOCKER_CMD[@]}" compose -f docker-compose.yml -f docker-compose.linux-host.yml up -d --build

echo "==> [5/5] Prüfe Erreichbarkeit (http://127.0.0.1:3100)..."
for i in $(seq 1 25); do
  if curl -fsS http://127.0.0.1:3100/api/admin/auth/status >/dev/null 2>&1; then
    HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
    HOST_NAME="$(hostname 2>/dev/null || echo onehome)"
    echo ""
    echo "✅ OneHome läuft headless auf dem Raspberry Pi!"
    echo "   Im Heimnetz öffnen: http://${HOST_NAME}.local:3100"
    if [ -n "${HOST_IP}" ]; then
      echo "   Oder direkt per IP: http://${HOST_IP}:3100"
    fi
    echo "   Spätere Updates:    cd ${INSTALL_DIR} && ./scripts/update-rpi.sh --prune"
    exit 0
  fi
  sleep 1
done

echo "⚠️  OneHome antwortet noch nicht auf Port 3100. Prüfe Logs mit:"
echo "    cd ${INSTALL_DIR} && ${DOCKER_CMD[*]} compose logs -f onehome"
exit 1
