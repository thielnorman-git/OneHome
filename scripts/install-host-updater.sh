#!/usr/bin/env bash
# OneHome Host Update Watcher Installer (Raspberry Pi / Linux)
# Installs and starts a lightweight systemd service so clicking
# "System jetzt aktualisieren" in OneHome triggers HTTPS=true ./scripts/update-rpi.sh --prune on the host.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WATCHER_SCRIPT="${REPO_DIR}/scripts/host-update-watcher.sh"
RUN_USER="${SUDO_USER:-$(id -un)}"
SERVICE_NAME="onehome-updater.service"

chmod +x "${REPO_DIR}/scripts/update-rpi.sh" "${WATCHER_SCRIPT}"

if ! command -v systemctl >/dev/null 2>&1; then
  echo "⚠️  systemctl nicht gefunden. Starte den Watcher alternativ manuell im Hintergrund:"
  echo "    nohup ${WATCHER_SCRIPT} >/tmp/onehome-updater.log 2>&1 &"
  exit 1
fi

UNIT_CONTENT="[Unit]
Description=OneHome Host Update Watcher
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${REPO_DIR}
ExecStart=/usr/bin/env bash ${WATCHER_SCRIPT}
Restart=always
RestartSec=5
Environment=HTTPS=true

[Install]
WantedBy=multi-user.target
"

echo "==> Installiere systemd-Service /etc/systemd/system/${SERVICE_NAME} (User: ${RUN_USER})..."
printf '%s' "${UNIT_CONTENT}" | sudo tee "/etc/systemd/system/${SERVICE_NAME}" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now "${SERVICE_NAME}"

echo "✅ ${SERVICE_NAME} ist aktiv! In-App-Updates über das OneHome-Logo funktionieren jetzt automatisch."
sudo systemctl status "${SERVICE_NAME}" --no-pager -l | head -n 12 || true
