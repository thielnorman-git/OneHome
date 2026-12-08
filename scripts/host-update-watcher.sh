#!/usr/bin/env bash
# OneHome Host Update Watcher
# Watches OneHome's persistent data volume (Docker volume *onehome_data or ./data)
# for `.update-requested`, runs `HTTPS=true ./scripts/update-rpi.sh --prune` on the host,
# and records heartbeat + last update result for the in-app Update Modal.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
POLL_INTERVAL="${ONEHOME_WATCHER_INTERVAL:-5}"

resolve_data_dir() {
  if [ -n "${ONEHOME_DATA_DIR:-}" ] && [ -d "${ONEHOME_DATA_DIR}" ]; then
    echo "${ONEHOME_DATA_DIR}"
    return 0
  fi
  if command -v docker >/dev/null 2>&1; then
    local vol_name
    vol_name="$(docker volume ls --format '{{.Name}}' 2>/dev/null | grep -E 'onehome_data$' | head -n 1 || true)"
    if [ -n "${vol_name}" ]; then
      local mountpoint
      mountpoint="$(docker volume inspect --format '{{.Mountpoint}}' "${vol_name}" 2>/dev/null || true)"
      if [ -n "${mountpoint}" ] && [ -d "${mountpoint}" ]; then
        echo "${mountpoint}"
        return 0
      fi
    fi
  fi
  mkdir -p "${REPO_DIR}/data"
  echo "${REPO_DIR}/data"
}

write_heartbeat() {
  local data_dir="$1"
  local now_iso
  now_iso="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  printf '{"readyAt":"%s","pid":%d,"host":"%s"}\n' "${now_iso}" "$$" "$(hostname)" > "${data_dir}/.update-worker-ready"
}

write_result() {
  local data_dir="$1"
  local status="$2"
  local commit="$3"
  local exit_code="$4"
  local message="$5"
  local now_iso
  now_iso="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  # Escape double quotes and backslashes for valid JSON
  local safe_msg
  safe_msg="$(printf '%s' "${message}" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' ' | cut -c1-300)"
  printf '{"status":"%s","finishedAt":"%s","commit":"%s","exitCode":%d,"message":"%s"}\n' \
    "${status}" "${now_iso}" "${commit}" "${exit_code}" "${safe_msg}" > "${data_dir}/.update-last-result.json"
}

echo "[onehome-updater] Starting host update watcher for ${REPO_DIR} (interval: ${POLL_INTERVAL}s)"

while true; do
  DATA_DIR="$(resolve_data_dir)"
  write_heartbeat "${DATA_DIR}"

  TRIGGER_FILE="${DATA_DIR}/.update-requested"
  if [ -f "${TRIGGER_FILE}" ]; then
    echo "[onehome-updater] Trigger detected at ${TRIGGER_FILE} — starting update..."
    rm -f "${TRIGGER_FILE}"
    write_result "${DATA_DIR}" "running" "" 0 "System-Update wird auf dem Host ausgeführt..."

    cd "${REPO_DIR}"
    set +e
    UPDATE_OUT="$(HTTPS=true "${REPO_DIR}/scripts/update-rpi.sh" --prune 2>&1)"
    RC=$?
    set -e

    # Re-resolve data dir in case container/volume refreshed
    DATA_DIR="$(resolve_data_dir)"
    NEW_COMMIT="$(git -C "${REPO_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'unknown')"

    if [ "${RC}" -eq 0 ]; then
      echo "[onehome-updater] Update completed successfully (commit ${NEW_COMMIT})."
      write_result "${DATA_DIR}" "ok" "${NEW_COMMIT}" 0 "Update erfolgreich abgeschlossen (Commit ${NEW_COMMIT})."
    else
      LAST_LINE="$(printf '%s' "${UPDATE_OUT}" | tail -n 3 | tr '\n' ' ')"
      echo "[onehome-updater] Update failed (exit ${RC}): ${LAST_LINE}"
      write_result "${DATA_DIR}" "error" "${NEW_COMMIT}" "${RC}" "Update fehlgeschlagen (Exit ${RC}): ${LAST_LINE}"
    fi
    write_heartbeat "${DATA_DIR}"
  fi

  sleep "${POLL_INTERVAL}"
done
