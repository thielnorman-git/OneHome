#!/usr/bin/env bash
# OneHome Raspberry Pi Update Script (Docker & Node.js/systemd)
# Usage:
#   ./scripts/update-rpi.sh           # Standard update (git pull + rebuild + restart)
#   ./scripts/update-rpi.sh --backup  # Create data backup before updating
#   ./scripts/update-rpi.sh --prune   # Also remove old unused Docker images after update

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_DIR}"

DO_BACKUP=0
DO_PRUNE=0
for arg in "$@"; do
  case "$arg" in
    --backup) DO_BACKUP=1 ;;
    --prune) DO_PRUNE=1 ;;
    -h|--help)
      echo "Usage: $0 [--backup] [--prune]"
      exit 0
      ;;
  esac
done

echo "==> [1/4] Hole neuesten Stand von GitHub (origin/main)..."
git fetch origin main
LOCAL_REV="$(git rev-parse HEAD)"
REMOTE_REV="$(git rev-parse origin/main)"

if [ "${LOCAL_REV}" = "${REMOTE_REV}" ]; then
  echo "    Repository ist bereits aktuell ($(git rev-parse --short HEAD))."
else
  git pull --ff-only origin main
  echo "    Aktualisiert: ${LOCAL_REV:0:7} -> $(git rev-parse --short HEAD)"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if [ "${DO_BACKUP}" -eq 1 ]; then
    echo "==> [Backup] Sichere Docker-Volume nach ./backups/..."
    mkdir -p "${REPO_DIR}/backups"
    VOL_NAME="$(docker volume ls --format '{{.Name}}' | grep -E 'onehome_data$' | head -n 1 || true)"
    if [ -n "${VOL_NAME}" ]; then
      STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
      docker run --rm -v "${VOL_NAME}:/data" -v "${REPO_DIR}/backups:/backup" alpine \
        tar czf "/backup/onehome-data-${STAMP}.tar.gz" -C /data .
      echo "    Backup erstellt: backups/onehome-data-${STAMP}.tar.gz"
    else
      echo "    Hinweis: Kein Volume *onehome_data gefunden, Backup übersprungen."
    fi
  fi

  echo "==> [2/4] Baue & starte OneHome Container (Linux Host-Netzwerk)..."
  docker compose -f docker-compose.yml -f docker-compose.linux-host.yml up -d --build

  if [ "${DO_PRUNE}" -eq 1 ]; then
    echo "==> [3/4] Bereinige alte ungenutzte Docker-Images..."
    docker image prune -f
  else
    echo "==> [3/4] Container-Status:"
    docker compose ps
  fi
else
  echo "==> [2/4] Docker nicht gefunden – nutze lokales Node.js-Update..."
  if [ "${DO_BACKUP}" -eq 1 ] && [ -d "${REPO_DIR}/data" ]; then
    mkdir -p "${REPO_DIR}/backups"
    STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
    tar czf "${REPO_DIR}/backups/onehome-data-${STAMP}.tar.gz" -C "${REPO_DIR}/data" .
    echo "    Backup erstellt: backups/onehome-data-${STAMP}.tar.gz"
  fi
  npm ci
  npm run build
  echo "==> [3/4] Starte systemd-Dienst onehome neu..."
  if systemctl list-unit-files | grep -q '^onehome\.service'; then
    sudo systemctl restart onehome
  else
    echo "    Hinweis: Kein systemd-Dienst 'onehome' gefunden – starte manuell mit 'npm start'."
  fi
fi

echo "==> [4/4] Prüfe Erreichbarkeit (http://127.0.0.1:3100)..."
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3100/api/admin/auth/status >/dev/null 2>&1; then
    echo "✅ OneHome läuft & ist erreichbar! (Commit $(git rev-parse --short HEAD))"
    exit 0
  fi
  sleep 1
done

echo "⚠️  OneHome antwortet noch nicht auf Port 3100. Prüfe Logs mit: docker compose logs -f onehome"
exit 1
