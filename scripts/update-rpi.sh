#!/usr/bin/env bash
# OneHome Raspberry Pi Update Script (Docker & Node.js/systemd)
# Usage:
#   ./scripts/update-rpi.sh           # Standard update (git pull + rebuild + restart with HTTPS=true)
#   ./scripts/update-rpi.sh --backup  # Create data backup before updating (OneHome is stopped while it
#                                     # is copied: onehome.db must not be copied while it is written)
#   ./scripts/update-rpi.sh --prune   # Also remove old unused Docker images after update

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_DIR}"

# Load optional .env file and default to HTTPS=true on Raspberry Pi
if [ -f "${REPO_DIR}/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "${REPO_DIR}/.env"
  set +a
fi

export HTTPS="${HTTPS:-true}"
export PORT="${PORT:-3100}"

DO_BACKUP=0
DO_PRUNE=0
for arg in "$@"; do
  case "$arg" in
    --backup) DO_BACKUP=1 ;;
    --prune) DO_PRUNE=1 ;;
    -h|--help)
      echo "Usage: $0 [--backup] [--prune]"
      echo "Environment: HTTPS=true (default), PORT=3100 (default)"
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

export BUILD_COMMIT="$(git rev-parse --short HEAD)"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.linux-host.yml)
  if [ "${DO_BACKUP}" -eq 1 ]; then
    mkdir -p "${REPO_DIR}/backups"
    VOL_NAME="$(docker volume ls --format '{{.Name}}' | grep -E 'onehome_data$' | head -n 1 || true)"
    if [ -n "${VOL_NAME}" ]; then
      echo "==> [Backup] Baue das neue Image vorab, damit OneHome nur für die Sicherung steht..."
      "${COMPOSE[@]}" build
      echo "==> [Backup] Stoppe OneHome und sichere das Docker-Volume nach ./backups/..."
      STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
      ARCHIVE="onehome-data-${STAMP}.tar.gz"
      "${COMPOSE[@]}" stop onehome
      # The archive holds passwords and tokens: owner-only, and owned by the user who runs the update
      if ! docker run --rm -v "${VOL_NAME}:/data:ro" -v "${REPO_DIR}/backups:/backup" alpine \
        sh -c "umask 077 && tar czf /backup/${ARCHIVE} -C /data . && chown $(id -u):$(id -g) /backup/${ARCHIVE}"; then
        echo "❌ Backup fehlgeschlagen. OneHome wird unverändert wieder gestartet, kein Update." >&2
        "${COMPOSE[@]}" start onehome
        exit 1
      fi
      echo "    Backup erstellt: backups/${ARCHIVE}"
    else
      echo "    Hinweis: Kein Volume *onehome_data gefunden, Backup übersprungen."
    fi
  fi

  echo "==> [2/4] Baue & starte OneHome Container (Linux Host-Netzwerk, HTTPS=${HTTPS}, Commit=${BUILD_COMMIT})..."
  HTTPS="${HTTPS}" PORT="${PORT}" BUILD_COMMIT="${BUILD_COMMIT}" \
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
  DATA_PATH="${ONEHOME_DATA_DIR:-${REPO_DIR}/data}"
  if [ "${DO_BACKUP}" -eq 1 ] && [ -d "${DATA_PATH}" ]; then
    HAS_SERVICE=0
    if systemctl list-unit-files 2>/dev/null | grep -q '^onehome\.service'; then
      HAS_SERVICE=1
      echo "==> [Backup] Stoppe den Dienst onehome für die Sicherung..."
      sudo systemctl stop onehome
    elif curl -kfsS "https://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1 ||
      curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      echo "❌ OneHome läuft noch (Port ${PORT}). Bitte zuerst stoppen, sonst ist die Sicherung unbrauchbar." >&2
      exit 1
    fi
    mkdir -p "${REPO_DIR}/backups"
    STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
    BACKUP_OK=1
    (umask 077 && tar czf "${REPO_DIR}/backups/onehome-data-${STAMP}.tar.gz" -C "${DATA_PATH}" .) || BACKUP_OK=0
    if [ "${HAS_SERVICE}" -eq 1 ]; then
      sudo systemctl start onehome
    fi
    if [ "${BACKUP_OK}" -ne 1 ]; then
      echo "❌ Backup fehlgeschlagen, kein Update." >&2
      exit 1
    fi
    echo "    Backup erstellt: backups/onehome-data-${STAMP}.tar.gz"
  fi
  npm ci
  npm run build
  echo "==> [3/4] Starte systemd-Dienst onehome neu..."
  if systemctl list-unit-files | grep -q '^onehome\.service'; then
    sudo systemctl restart onehome
  else
    echo "    Hinweis: Kein systemd-Dienst 'onehome' gefunden – starte manuell mit 'HTTPS=${HTTPS} npm start'."
  fi
fi

# Clean up optional in-app host trigger file if present
rm -f "${REPO_DIR}/data/.update-requested" 2>/dev/null || true

if [ "${HTTPS}" = "true" ]; then
  HEALTH_URL="https://127.0.0.1:${PORT}/api/health"
  CURL_FLAGS="-kfsS"
else
  HEALTH_URL="http://127.0.0.1:${PORT}/api/health"
  CURL_FLAGS="-fsS"
fi

# An answering server is not enough: the old container may still be running. Require the new commit.
EXPECTED_COMMIT="${BUILD_COMMIT:0:7}"
RESPONSE=""
echo "==> [4/4] Prüfe, ob der laufende Server Commit ${EXPECTED_COMMIT} meldet (${HEALTH_URL})..."
for i in $(seq 1 60); do
  RESPONSE="$(curl ${CURL_FLAGS} "${HEALTH_URL}" 2>/dev/null || true)"
  if [[ "${RESPONSE}" == *"\"commit\":\"${EXPECTED_COMMIT}\""* ]]; then
    echo "✅ OneHome läuft mit Commit ${EXPECTED_COMMIT}! (${HEALTH_URL})"
    exit 0
  fi
  sleep 1
done

if [ -n "${RESPONSE}" ]; then
  echo "⚠️  OneHome antwortet, läuft aber nicht mit Commit ${EXPECTED_COMMIT}. Antwort: ${RESPONSE}"
else
  echo "⚠️  OneHome antwortet nicht auf ${HEALTH_URL}."
fi
echo "    Prüfe Logs mit: docker compose logs -f onehome"
exit 1
