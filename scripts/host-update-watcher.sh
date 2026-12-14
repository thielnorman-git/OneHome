#!/usr/bin/env bash
# OneHome Host Update Watcher (runs on Raspberry Pi host outside Docker)
# Watches for data/.update-requested (both host bind-mount and Docker volume /app/data),
# runs HTTPS=true ./scripts/update-rpi.sh --prune, and logs the result to .update-last-result.json.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CONTAINER_NAME="${ONEHOME_CONTAINER_NAME:-onehome-central}"
POLL_INTERVAL="${ONEHOME_WATCHER_INTERVAL:-5}"
HEARTBEAT_INTERVAL="${ONEHOME_HEARTBEAT_INTERVAL:-10}"
LOG_TAIL_LINES=20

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

remove_container_file() {
  local rel_path="$1"
  rm -f "${REPO_DIR}/data/${rel_path}" 2>/dev/null || true
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "${CONTAINER_NAME}"; then
    docker exec "${CONTAINER_NAME}" rm -f "/app/data/${rel_path}" 2>/dev/null || true
  fi
}

now_iso() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

# Last lines of a log file as the content of a JSON string (control characters removed, escaped)
json_log_tail() {
  tail -n "${LOG_TAIL_LINES}" "$1" \
    | sed -e 's/\x1b\[[0-9;]*[A-Za-z]//g' \
    | tr -d '\000-\010\013-\037' \
    | cut -c1-300 \
    | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/ /g' \
    | awk '{printf "%s\\n", $0}'
}

run_update() {
  local log_file heartbeat_pid done_iso commit_short result_json
  local exit_code=0
  log_file="$(mktemp)"

  # Keep both files fresh during the build, so the app keeps showing "update running"
  write_container_file ".update-running" "$(now_iso)"
  (
    while true; do
      sleep "${HEARTBEAT_INTERVAL}"
      write_container_file ".update-worker-ready" "$(now_iso)"
      write_container_file ".update-running" "$(now_iso)"
    done
  ) &
  heartbeat_pid=$!

  (
    cd "${REPO_DIR}"
    HTTPS=true ./scripts/update-rpi.sh --prune
  ) 2>&1 | tee "${log_file}" || exit_code=${PIPESTATUS[0]}

  kill "${heartbeat_pid}" 2>/dev/null || true
  wait "${heartbeat_pid}" 2>/dev/null || true

  done_iso="$(now_iso)"
  commit_short="$(git -C "${REPO_DIR}" rev-parse --short HEAD 2>/dev/null || echo unknown)"
  if [ "${exit_code}" -eq 0 ]; then
    result_json="{\"ok\":true,\"finishedAt\":\"${done_iso}\",\"commit\":\"${commit_short}\",\"exitCode\":0,\"message\":\"Update erfolgreich abgeschlossen (${commit_short}).\"}"
    echo "[onehome-updater] ${done_iso} Update succeeded (commit ${commit_short})"
  else
    result_json="{\"ok\":false,\"finishedAt\":\"${done_iso}\",\"commit\":\"${commit_short}\",\"exitCode\":${exit_code},\"message\":\"Update fehlgeschlagen (Exit-Code ${exit_code}).\",\"logTail\":\"$(json_log_tail "${log_file}")\"}"
    echo "[onehome-updater] ${done_iso} Update failed (exit ${exit_code})"
  fi
  rm -f "${log_file}"
  write_container_file ".update-last-result.json" "${result_json}"
  write_container_file ".update-worker-ready" "${done_iso}"
  remove_container_file ".update-running"
}

echo "[onehome-updater] Watching ${REPO_DIR} (container: ${CONTAINER_NAME}, interval: ${POLL_INTERVAL}s)"

while true; do
  NOW_ISO="$(now_iso)"
  write_container_file ".update-worker-ready" "${NOW_ISO}"

  if has_trigger; then
    echo "[onehome-updater] ${NOW_ISO} Update requested — running HTTPS=true ./scripts/update-rpi.sh --prune"
    write_container_file ".update-running" "${NOW_ISO}"
    clear_trigger
    run_update
  fi

  sleep "${POLL_INTERVAL}"
done
