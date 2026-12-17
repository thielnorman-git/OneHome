/** HTTP(S) server: certificate, listen with the start-up services, WebSocket upgrade and shutdown. */
import http from 'node:http';
import https from 'node:https';
import type { Duplex } from 'node:stream';
import type express from 'express';
import { shutdownAllCameraStreams, syncMotionDetectors } from '../cameras.js';
import type { AppContext } from '../context.js';
import { closeDatabases } from '../db/connection.js';
import { loadOrCreateHttpsCert } from '../httpsCert.js';
import { logEvent } from '../logger.js';
import { applyStoredBatteryResets } from '../batteryResets.js';
import { loadSmartHomeSeed } from './seedSmartHome.js';

interface Deps {
  port: number;
  rescheduleAutoScan: () => void;
  syncHueLiveMonitor: () => void;
  stopHueLiveMonitor: () => void;
  performFullRefresh: () => Promise<void>;
  startBringAutoSyncTimers: () => void;
  handleUpgrade: (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void;
}

export interface HttpServerHandle {
  shutdown: (exitCode?: number) => void;
}

export function startHttpServer(app: express.Express, ctx: AppContext, deps: Deps): HttpServerHandle {
  const { state, httpsEnabled: HTTPS_ENABLED } = ctx;
  const {
    port: PORT,
    rescheduleAutoScan,
    syncHueLiveMonitor,
    stopHueLiveMonitor,
    performFullRefresh,
    startBringAutoSyncTimers,
    handleUpgrade,
  } = deps;

  let httpServer: http.Server | https.Server;
  if (HTTPS_ENABLED) {
    const certInfo = loadOrCreateHttpsCert();
    httpServer = https.createServer({ key: certInfo.key, cert: certInfo.cert }, app);
    if (certInfo.generated) {
      console.log(
        `[HTTPS] Generated persistent self-signed certificate in ${certInfo.certPath} (SANs: ${certInfo.sans.join(', ')})`
      );
    } else {
      console.log(`[HTTPS] Loaded TLS certificate from ${certInfo.certPath}`);
    }
  } else {
    httpServer = http.createServer(app);
  }

  const activeScheme = HTTPS_ENABLED ? 'https' : 'http';
  httpServer.listen(PORT, () => {
    console.log(`OneHome API listening on ${activeScheme}://localhost:${PORT}`);
    logEvent('info', 'system', `OneHome API started on ${activeScheme}://localhost:${PORT}`);
    rescheduleAutoScan();
    syncHueLiveMonitor();
    syncMotionDetectors(state.settings.cameras, (ev) => {
      logEvent(
        'info',
        'cameras',
        `Motion detected on "${ev.cameraName}" (${ev.scorePct}%) -> saved ${ev.fileName}`
      );
    });
    // `ONEHOME_DISABLE_STARTUP_SCAN=1` is a test-only override: the LAN sweep stalls file writes for
    // several seconds right after startup and would probe the real network from an isolated instance.
    if (process.env.ONEHOME_DISABLE_STARTUP_SCAN !== '1') void performFullRefresh();
    else {
      // Without the sweep nothing fills the snapshot: show the Smart Home test data of this instance, if any
      const seed = loadSmartHomeSeed();
      if (seed) {
        state.snapshot = {
          ...state.snapshot,
          smartHome: applyStoredBatteryResets(seed.smartHome),
          hueScenes: seed.hueScenes,
        };
      }
    }
    // Periodic flag-based Bring! shopping list sync (every 60 seconds) — removes completed items & books into inventory
    startBringAutoSyncTimers();
  });

  httpServer.on('upgrade', handleUpgrade);

  let shuttingDown = false;
  const handleServerShutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopHueLiveMonitor();
    shutdownAllCameraStreams();
    closeDatabases();
    try {
      httpServer.close();
    } catch {
      // ignore close errors during shutdown
    }
    process.exit(exitCode);
  };
  process.once('SIGINT', () => handleServerShutdown(0));
  process.once('SIGTERM', () => handleServerShutdown(0));

  return { shutdown: handleServerShutdown };
}
