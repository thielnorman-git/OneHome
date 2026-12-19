import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { saveSettings } from '../configStore.js';
import { applyCleanupPurge, buildCleanupAudit } from '../cleanup.js';
import type { AppContext } from '../context.js';
import { getDataDir } from '../dataDir.js';
import { saveHubData } from '../hubStore.js';
import { computeStats } from '../lib/snapshotStats.js';
import type { SseClientEntry } from '../lib/sse.js';
import { logEvent } from '../logger.js';
import { isStrictAdminSession } from '../middleware/sessionGuards.js';
import {
  extractRequestSession,
  filterSnapshotForProfile,
  getAdminCookieToken,
  getDisplayDeviceToken,
  getProfileSessionToken,
  saveProfilesStore,
} from '../profileStore.js';
import {
  SERVER_STARTED_AT,
  getRunningCommit,
  readHostWatcherStatus,
  runGitCmd,
  toShortCommit,
} from '../systemUpdate.js';

interface Deps {
  sseClients: Set<SseClientEntry>;
  broadcastSnapshot: () => void;
  refreshHueLightsLive: () => Promise<unknown>;
  performFullRefresh: (force?: boolean) => Promise<void>;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  requireStepUp: (req: express.Request, res: express.Response) => boolean;
  /** Gracefully terminates the running server/container so Docker or systemd restarts it. */
  requestRestart?: () => void;
}

/** Health, in-app update, live stream, snapshot, scan and data cleanup. */
export function createSystemRouter(ctx: AppContext, deps: Deps) {
  const { state, sessionAuth } = ctx;
  const { sseClients, broadcastSnapshot, refreshHueLightsLive, performFullRefresh, requireAdminProfile, requireStepUp, requestRestart } = deps;
  const router = express.Router();

  // Resolve once at startup, before a later `git pull` can move HEAD under the running process
  void getRunningCommit();

  router.get('/api/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      mode: state.snapshot.mode,
      scanning: state.scanProgress.running,
      commit: await getRunningCommit(),
      startedAt: SERVER_STARTED_AT,
    });
  });

  router.post('/api/system/restart', (req, res) => {
    const session = extractRequestSession(
      req,
      state.hub.familyProfiles ?? [],
      sessionAuth
    );
    if (!isStrictAdminSession(session)) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur ein entsperrter Administrator darf den Server oder Container neu starten.',
      });
      return;
    }
    if (req.body?.confirm !== true) {
      res.status(400).json({
        ok: false,
        error: 'Neustart muss ausdrücklich bestätigt werden (confirm: true).',
      });
      return;
    }
    const isInsideDocker = fs.existsSync('/.dockerenv');
    const mode: 'container' | 'process' = isInsideDocker ? 'container' : 'process';
    const actor = session.profile?.displayName || 'Admin';
    logEvent('info', 'system', `Admin "${actor}" requested ${mode} restart`);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      restarting: true,
      mode,
      startedAt: SERVER_STARTED_AT,
      message: isInsideDocker
        ? 'OneHome-Container wird neu gestartet. Die Oberfläche verbindet sich automatisch wieder.'
        : 'OneHome-Server wird neu gestartet. Die Oberfläche verbindet sich automatisch wieder.',
    });

    // Test-only guard so API tests can verify auth & response without terminating the isolated server
    if (process.env.ONEHOME_DISABLE_PROCESS_EXIT === '1') return;

    const timer = setTimeout(() => {
      if (requestRestart) requestRestart();
      else process.exit(0);
    }, 350);
    timer.unref();
  });

  // Polled while an update runs. Unlike update-status it never contacts GitHub, and it works without
  // a session because admin sessions do not survive the restart.
  router.get('/api/system/update-progress', async (req, res) => {
    const session = extractRequestSession(
      req,
      state.hub.familyProfiles ?? [],
      sessionAuth
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      commit: await getRunningCommit(),
      startedAt: SERVER_STARTED_AT,
      ...readHostWatcherStatus(isStrictAdminSession(session)),
    });
  });

  router.get('/api/system/update-status', async (req, res) => {
    const session = extractRequestSession(
      req,
      state.hub.familyProfiles ?? [],
      sessionAuth
    );
    const canUpdate = isStrictAdminSession(session);
    const checkedAt = new Date().toISOString();
    const isInsideDocker = fs.existsSync('/.dockerenv');
    const scriptExists = fs.existsSync(path.resolve(process.cwd(), 'scripts', 'update-rpi.sh'));
    const executionMode: 'script' | 'host_trigger' =
      !isInsideDocker && scriptExists ? 'script' : 'host_trigger';
    const watcher = readHostWatcherStatus(canUpdate);

    const currentCommit = await getRunningCommit();
    const branch = (await runGitCmd(['rev-parse', '--abbrev-ref', 'HEAD'], 4000)) ?? 'main';
    // Tests and test instances point this at a local mock and then never contact GitHub
    const githubApiOverride = process.env.ONEHOME_GITHUB_API_BASE;
    let remoteCommit: string | undefined;
    let behindCount = 0;
    let latestMessage: string | undefined;
    let error: string | undefined;

    const fetched =
      !isInsideDocker && !githubApiOverride
        ? await runGitCmd(['fetch', 'origin', 'main', '--quiet'], 8000)
        : null;
    if (fetched !== null) {
      remoteCommit = toShortCommit(await runGitCmd(['rev-parse', 'origin/main'], 4000));
      const countRaw = await runGitCmd(['rev-list', '--count', 'HEAD..origin/main'], 4000);
      behindCount = countRaw ? Math.max(0, Number(countRaw) || 0) : 0;
      latestMessage = (await runGitCmd(['log', '-1', '--pretty=%s', 'origin/main'], 4000)) ?? undefined;
    } else {
      // GitHub public commits API (works cleanly inside Docker without .git directory)
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const githubApi = githubApiOverride || 'https://api.github.com';
        const ghRes = await fetch(`${githubApi}/repos/thielnorman-git/OneHome/commits/main`, {
          headers: { 'User-Agent': 'OneHome/2.0', Accept: 'application/vnd.github+json' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (ghRes.ok) {
          const ghJson = (await ghRes.json()) as { sha?: string; commit?: { message?: string } };
          if (ghJson.sha) {
            remoteCommit = ghJson.sha.slice(0, 7);
            latestMessage = ghJson.commit?.message?.split('\n')[0];
            if (currentCommit && currentCommit !== remoteCommit) {
              behindCount = 1;
            }
          }
        } else {
          error = `GitHub API HTTP ${ghRes.status}`;
        }
      } catch (err) {
        error = err instanceof Error ? err.message : 'GitHub nicht erreichbar';
      }
    }

    const updateAvailable =
      behindCount > 0 || Boolean(currentCommit && remoteCommit && currentCommit !== remoteCommit);

    res.json({
      ok: true,
      appName: 'OneHome',
      subtitle: '... just another Family Hub',
      branch,
      currentCommit,
      remoteCommit,
      behindCount,
      updateAvailable,
      latestMessage,
      canUpdate,
      executionMode,
      hostWatcherReady: watcher.hostWatcherReady,
      updatePending: watcher.updatePending,
      updateRunning: watcher.updateRunning,
      lastUpdateResult: watcher.lastUpdateResult,
      updateCommand: 'cd ~/OneHome && ./scripts/update-rpi.sh --prune',
      installWatcherCommand: 'cd ~/OneHome && ./scripts/install-host-updater.sh',
      checkedAt,
      ...(error ? { error } : {}),
    });
  });

  router.post('/api/system/update', async (req, res) => {
    const session = extractRequestSession(
      req,
      state.hub.familyProfiles ?? [],
      sessionAuth
    );
    if (!isStrictAdminSession(session)) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur ein entsperrter Administrator darf ein System-Update auslösen.',
      });
      return;
    }

    const isInsideDocker = fs.existsSync('/.dockerenv');
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'update-rpi.sh');
    const updateCommand = 'cd ~/OneHome && ./scripts/update-rpi.sh --prune';
    const installWatcherCommand = 'cd ~/OneHome && ./scripts/install-host-updater.sh';

    if (isInsideDocker || !fs.existsSync(scriptPath)) {
      const watcher = readHostWatcherStatus();
      const targetCommit =
        typeof req.body?.targetCommit === 'string' && req.body.targetCommit.trim()
          ? req.body.targetCommit.trim().slice(0, 40)
          : 'origin/main';
      try {
        const triggerPath = path.join(getDataDir(), '.update-requested');
        await fs.promises.mkdir(path.dirname(triggerPath), { recursive: true });
        await fs.promises.writeFile(
          triggerPath,
          JSON.stringify(
            {
              requestedAt: new Date().toISOString(),
              targetCommit,
              requestedBy: session.profile?.displayName || 'Admin',
              command: updateCommand,
            },
            null,
            2
          ),
          'utf8'
        );
        logEvent(
          'info',
          'system',
          `Admin queued Docker host update trigger (data/.update-requested, watcherReady=${watcher.hostWatcherReady})`
        );
        res.json({
          ok: true,
          status: watcher.hostWatcherReady ? 'started' : 'queued',
          started: watcher.hostWatcherReady,
          mode: 'host_trigger',
          hostWatcherReady: watcher.hostWatcherReady,
          updateCommand,
          installWatcherCommand,
          message: watcher.hostWatcherReady
            ? 'Host-Updater aktiv: System-Update wurde gestartet. OneHome baut neu und startet automatisch neu.'
            : 'Update-Anforderung gespeichert (data/.update-requested). Richte einmalig den Host-Updater auf dem Raspberry Pi ein, damit Updates künftig direkt per Klick starten.',
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Update-Trigger konnte nicht geschrieben werden.',
        });
      }
      return;
    }

    try {
      const child = spawn('bash', [scriptPath, '--prune'], {
        cwd: process.cwd(),
        env: { ...process.env, HTTPS: process.env.HTTPS || 'true' },
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      logEvent('info', 'system', 'Admin triggered OneHome system update (./scripts/update-rpi.sh --prune)');
      res.json({
        ok: true,
        status: 'started',
        started: true,
        mode: 'script',
        hostWatcherReady: true,
        updateCommand,
        installWatcherCommand,
        message: 'System-Update gestartet. OneHome wird neu gebaut und startet automatisch neu.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Update-Skript konnte nicht gestartet werden.',
      });
    }
  });

  router.get('/api/events', (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    const clientEntry: SseClientEntry = {
      res,
      profileToken: session.profile ? getProfileSessionToken(req) : '',
      adminToken: session.isAdmin ? getAdminCookieToken(req) : '',
      displayToken: session.familyDisplay ? getDisplayDeviceToken(req) : '',
    };
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const initialFiltered = filterSnapshotForProfile(
      state.snapshot,
      session.profile,
      session.isAdmin,
      { aliases: state.settings.dashboardPrefs?.roomNameAliases, roomless: state.settings.roomlessDeviceRooms },
      session.familyDisplay
    );
    res.write(`event: snapshot\ndata: ${JSON.stringify(initialFiltered)}\n\n`);
    sseClients.add(clientEntry);
    void refreshHueLightsLive();

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(clientEntry);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(clientEntry);
    });
  });

  router.get('/api/snapshot', (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    res.json(
      filterSnapshotForProfile(
        state.snapshot,
        session.profile,
        session.isAdmin,
        { aliases: state.settings.dashboardPrefs?.roomNameAliases, roomless: state.settings.roomlessDeviceRooms },
        session.familyDisplay
      )
    );
  });

  router.post('/api/scan', (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    void performFullRefresh();
    res.json({ started: true, scan: state.scanProgress });
  });

  router.get('/api/cleanup/audit', (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildCleanupAudit(state.settings, state.hub, state.snapshot));
  });

  router.post('/api/cleanup/purge', async (req, res) => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return;
    const body = (req.body ?? {}) as { itemIds?: string[]; category?: string };
    const currentAudit = buildCleanupAudit(state.settings, state.hub, state.snapshot);
    const targetIds =
      Array.isArray(body.itemIds) && body.itemIds.length > 0
        ? body.itemIds
        : body.category && body.category !== 'all'
          ? currentAudit.items.filter((it) => it.category === body.category).map((it) => it.id)
          : currentAudit.items.map((it) => it.id);

    const result = applyCleanupPurge({
      itemIds: targetIds,
      settings: state.settings,
      hub: state.hub,
      snapshot: state.snapshot,
    });

    if (result.settingsChanged) {
      state.settings = await saveSettings(result.nextSettings);
    }
    if (result.hubChanged) {
      const persistedProfiles = result.nextHub.familyProfiles
        ? await saveProfilesStore(result.nextHub.familyProfiles)
        : state.hub.familyProfiles;
      state.hub = await saveHubData({
        ...result.nextHub,
        familyProfiles: persistedProfiles,
      });
    }
    if (result.snapshotChanged) {
      state.snapshot = { ...result.nextSnapshot, stats: computeStats(result.nextSnapshot) };
      broadcastSnapshot();
    }

    const nextAudit = buildCleanupAudit(state.settings, state.hub, state.snapshot);
    res.json({
      ok: true,
      removedCount: result.removedCount,
      skippedProtected: result.skippedProtected,
      audit: nextAudit,
    });
  });

  return router;
}
