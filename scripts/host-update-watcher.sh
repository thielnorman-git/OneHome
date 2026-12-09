#!/usr/bin/env bash
# OneHome Host Update Watcher (runs on Raspberry Pi host outside Docker)
# Watches for data/.update-requested (both host bind-mount and Docker volume /app/data),
# runs HTTPS=true ./scripts/update-rpi.sh --prune, and logs the result to .update-last-result.json.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CONTAINER_NAME="${ONEHOME_CONTAINER_NAME:-onehome-central}"
POLL_INTERVAL="${ONEHOME_WATCHER_INTERVAL:-30}"

write_container_file() {
  local rel_path="$1"
  local content="$2"
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${CONTAINER_NAME}"; then
    printf '%s' "${content}" | docker exec -i "${CONTAINER_NAME}" sh -c "mkdir -p /app/data && cat > /app/data/${rel_path}" 2>/dev/null || true
  fi
  if [ -d "${REPO_DIR}/data" ]; then
    printf '%s' "${content}" > "${REPO_DIR}/data/${rel_path}" 2>/dev/null || true
  fi
}

has_trigger() {
  if [ -f "${REPO_DIR}/data/.update-requested" ]; then
    return 0
  fi
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${CONTAINER_NAME}"; then
    if docker exec "${CONTAINER_NAME}" test -f /app/data/.update-requested 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

clear_trigger() {
  rm -f "${REPO_DIR}/data/.update-requested" 2>/dev/null || true
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${CONTAINER_NAME}"; then
    docker exec "${CONTAINER_NAME}" rm -f /app/data/.update-requested 2>/dev/null || true
  fi
}

echo "[onehome-updater] Watching ${REPO_DIR} (container: ${CONTAINER_NAME}, interval: ${POLL_INTERVAL}s)"

while true; do
  NOW_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  write_container_file ".update-worker-ready" "${NOW_ISO}"

  if has_trigger; then
    echo "[onehome-updater] ${NOW_ISO} Update requested — running HTTPS=true ./scripts/update-rpi.sh --prune"
    clear_trigger

    EXIT_CODE=0
    (
      cd "${REPO_DIR}"
      HTTPS=true ./scripts/update-rpi.sh --prune
    ) || EXIT_CODE=$?

    DONE_ISO="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    COMMIT_SHORT="$(git -C "${REPO_DIR}" rev-parse --short HEAD 2>/dev/null || echo unknown)"
    if [ "${EXIT_CODE}" -eq 0 ]; then
      RESULT_JSON="{\"ok\":true,\"finishedAt\":\"${DONE_ISO}\",\"commit\":\"${COMMIT_SHORT}\",\"exitCode\":0,\"message\":\"Update erfolgreich abgeschlossen (${COMMIT_SHORT}).\"}"
      echo "[onehome-updater] ${DONE_ISO} Update succeeded (commit ${COMMIT_SHORT})"
    else
      RESULT_JSON="{\"ok\":false,\"finishedAt\":\"${DONE_ISO}\",\"commit\":\"${COMMIT_SHORT}\",\"exitCode\":${EXIT_CODE},\"message\":\"Update fehlgeschlagen (Exit-Code ${EXIT_CODE}).\"}"
      echo "[onehome-updater] ${DONE_ISO} Update failed (exit ${EXIT_CODE})"
    fi
    write_container_file ".update-last-result.json" "${RESULT_JSON}"
    write_container_file ".update-worker-ready" "${DONE_ISO}"
  fi

  sleep "${POLL_INTERVAL}"
done
