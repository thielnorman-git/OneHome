#!/usr/bin/env bash
# OneHome Host Update Watcher Installer (Raspberry Pi / Linux systemd)
# Installs and starts `onehome-updater.service` so clicking "System jetzt aktualisieren"
# in the OneHome web UI safely rebuilds and restarts the Docker container with HTTPS=true.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WATCHER_SCRIPT="${REPO_DIR}/scripts/host-update-watcher.sh"
SERVICE_NAME="onehome-updater.service"
SERVICE_PATH="/etc/systemd/system/${SERVICE_NAME}"

chmod +x "${WATCHER_SCRIPT}" "${REPO_DIR}/scripts/update-rpi.sh"

if ! command -v systemctl >/dev/null 2>&1; then
  echo "❌ systemd (systemctl) wurde nicht gefunden. Starte den Watcher manuell mit:"
  echo "   nohup ${WATCHER_SCRIPT} >/var/log/onehome-updater.log 2>&1 &"
  exit 1
fi

echo "==> Installiere ${SERVICE_NAME} für ${REPO_DIR}..."

sudo tee "${SERVICE_PATH}" >/dev/null <<EOF
[Unit]
Description=OneHome Host Update Watcher (Docker HTTPS Rebuild)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_DIR}
ExecStart=/usr/bin/env bash ${WATCHER_SCRIPT}
Restart=always
RestartSec=5
Environment=HTTPS=true
Environment=HOME=${HOME}

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now "${SERVICE_NAME}"

echo "✅ ${SERVICE_NAME} wurde installiert und gestartet!"
echo "   Status prüfen: sudo systemctl status ${SERVICE_NAME} --no-pager"
echo "   Logs ansehen:  journalctl -u ${SERVICE_NAME} -f"
